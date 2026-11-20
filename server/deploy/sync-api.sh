#!/usr/bin/env bash
# 把仓库 server/src 同步到线上 API：先在服务器 staging 目录做语法检查与测试，
# 通过后备份旧源码、整体替换、重启并校验健康检查，最后写入文件清单。
# 用法：OPENELF_API_HOST=root@1.2.3.4 ./deploy/sync-api.sh
set -euo pipefail
set -o pipefail

HOST=${OPENELF_API_HOST:?请先设置 OPENELF_API_HOST，例如 root@1.2.3.4}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
STAMP=$(date +%Y%m%d-%H%M%S)
STAGE=/opt/openelf-api-stage
BACKUP="/opt/openelf-api/backup/src-$STAMP"

echo "== 1/6 上传到 staging =="
ssh "$HOST" "rm -rf $STAGE && mkdir -p $STAGE && ln -s /opt/openelf-api/node_modules $STAGE/node_modules"
tar czf - -C "$ROOT" src test scripts package.json | ssh "$HOST" "tar xzf - -C $STAGE"
# macOS 打包会写入 AppleDouble（._*）元数据文件，避免被当成源码检查。
ssh "$HOST" "find $STAGE -name '._*' -delete"

echo "== 2/6 语法检查 =="
ssh "$HOST" "cd $STAGE && find src -name '*.js' -not -name '._*' -print0 | xargs -0 -n1 node --check && echo SYNTAX_OK"

echo "== 3/6 运行测试（独立测试库 openelf_test）=="
# 部署产物与仓库布局相关的测试（需要 app/、web/ 全仓库）在 CI 里跑，服务端发布闸门排除。
SKIP_TESTS="android_deploy.test.js apple_deploy.test.js captcha_deploy.test.js push_deploy.test.js video_cdn_deploy.test.js release_continuity.test.js"
FIND_ARGS=""
for name in $SKIP_TESTS; do FIND_ARGS="$FIND_ARGS -not -name $name"; done
ssh "$HOST" "cd $STAGE && DB_NAME=openelf_test node --env-file=/etc/openelf-api-test.env --test \$(find test -name '*.test.js' $FIND_ARGS | sort) > /tmp/openelf-api-test.log 2>&1; true"
ssh "$HOST" "grep -E '^# (tests|pass|fail)' /tmp/openelf-api-test.log"
if ! ssh "$HOST" "grep -qE '^# fail 0$' /tmp/openelf-api-test.log"; then
  echo "测试未全部通过，已停止发布。失败详情：/tmp/openelf-api-test.log"
  ssh "$HOST" "grep -E '^not ok' /tmp/openelf-api-test.log | head -20"
  exit 1
fi

echo "== 4/6 备份并替换 =="
ssh "$HOST" "mkdir -p $BACKUP && cp -a /opt/openelf-api/src $BACKUP/src && rsync -a --delete $STAGE/src/ /opt/openelf-api/src/ && echo DEPLOYED"

echo "== 5/6 重启并校验 =="
ssh "$HOST" "systemctl restart openelf-api && sleep 4 && systemctl is-active openelf-api && curl -fsS -o /dev/null -w 'health=%{http_code}\n' http://127.0.0.1:8787/api/v1/health"

echo "== 6/6 写入清单 =="
ssh "$HOST" "cd /opt/openelf-api && find src -name '*.js' -not -name '._*' | LC_ALL=C sort | xargs sha256sum > DEPLOYED.sha256 && date -Iseconds > DEPLOYED.at && wc -l DEPLOYED.sha256"
echo "完成：${STAMP}（旧源码备份在 ${BACKUP}/src）"

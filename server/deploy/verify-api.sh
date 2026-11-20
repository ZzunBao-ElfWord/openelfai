#!/usr/bin/env bash
# 校验线上 API 源码是否与仓库一致：比对 DEPLOYED.sha256 与本地 server/src。
# 用法：OPENELF_API_HOST=root@1.2.3.4 ./deploy/verify-api.sh
set -euo pipefail

HOST=${OPENELF_API_HOST:?请先设置 OPENELF_API_HOST，例如 root@1.2.3.4}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
LOCAL=$(mktemp)
REMOTE=$(mktemp)

( cd "$ROOT" && find src -name '*.js' -not -name '._*' | LC_ALL=C sort | xargs shasum -a 256 ) > "$LOCAL"
ssh "$HOST" "cat /opt/openelf-api/DEPLOYED.sha256" > "$REMOTE"

if diff -u "$REMOTE" "$LOCAL" > /tmp/openelf-api-drift.diff; then
  echo "线上与仓库一致（$(wc -l < "$LOCAL") 个文件）"
else
  echo "发现漂移，差异已写入 /tmp/openelf-api-drift.diff："
  head -40 /tmp/openelf-api-drift.diff
  exit 1
fi

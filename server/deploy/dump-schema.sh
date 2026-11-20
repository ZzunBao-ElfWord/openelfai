#!/usr/bin/env bash
# 从生产库导出表结构（不含任何业务数据）到 server/schema.sql。
# CI 用它在 MySQL 服务里初始化 openelf_test；生产表结构变更后需重新执行并提交。
# 用法：OPENELF_API_HOST=root@1.2.3.4 ./deploy/dump-schema.sh
set -euo pipefail

HOST=${OPENELF_API_HOST:?请先设置 OPENELF_API_HOST，例如 root@1.2.3.4}
TARGET=$(cd "$(dirname "$0")/.." && pwd)/schema.sql
ssh "$HOST" "mysqldump --no-data --skip-comments --skip-add-locks --skip-disable-keys openelf" > "$TARGET"
echo "已写入 $TARGET（$(grep -c 'CREATE TABLE' "$TARGET") 张表）"

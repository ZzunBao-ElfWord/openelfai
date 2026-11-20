#!/usr/bin/env bash
# 用生产库结构重建独立测试库 openelf_test（不含任何业务数据），供部署闸门跑集成测试。
# 用法：OPENELF_API_HOST=root@1.2.3.4 ./deploy/reset-test-db.sh
set -euo pipefail

HOST=${OPENELF_API_HOST:?请先设置 OPENELF_API_HOST，例如 root@1.2.3.4}
ssh "$HOST" "mysqldump --no-data --skip-comments openelf | mysql openelf_test"
ssh "$HOST" "mysql -N -e \"SELECT CONCAT('openelf_test tables: ', COUNT(*)) FROM information_schema.tables WHERE table_schema='openelf_test'\""
echo "注意：测试库结构已同步生产；测试账号请勿复用生产数据。"

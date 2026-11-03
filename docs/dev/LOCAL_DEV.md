# 本地开发环境（Windows）

> 目标：一条命令把 openelf-api、官网、管理后台拉起来，且**关掉终端不影响服务**。
> 脚本：`docs/dev/start-local.ps1`、`docs/dev/stop-local.ps1`。

---

## 1. 前置

| 组件 | 版本 | 说明 |
|---|---|---|
| Node.js | ≥ 20（CI 用 24） | `server/` 与 `web/` 都靠它 |
| MySQL | 5.7 或 8.x | 本地可用独立实例；表结构由 API 启动时自建 |
| Go | 1.23（仅改后台时需要） | 编 `admin/bff` 单二进制 |
| Flutter | 3.47.x（仅调 App 时需要） | `app/` |

---

## 2. 首次配置

### 2.1 server/.env.local

```powershell
cd server
Copy-Item .env.example .env.local
# 按需填写 DB_* / JWT_SECRET / SMS_CODE_PEPPER / REFRESH_TOKEN_PEPPER（后三个 ≥16 字符）
# 秘钥可用：node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

本地最小必填项：

```env
NODE_ENV=development
PORT=8787
DB_HOST=127.0.0.1
DB_PORT=3307            # 独立实例；用 3306 就改成 3306
DB_USER=openelf
DB_PASSWORD=<你的密码>
DB_NAME=openelf
JWT_SECRET=<32字节hex>
SMS_CODE_PEPPER=<32字节hex>
REFRESH_TOKEN_PEPPER=<32字节hex>
```

### 2.2 admin/.env

```powershell
cd admin
Copy-Item .env.example .env
# 关键：MYSQL_DSN、JWT_SECRET、BOOTSTRAP_ADMIN_USERNAME/PASSWORD
# 若要审核提现：WITHDRAW_REVIEW_TOKEN 必须与 server/.env.local 里的一致
```

### 2.3 管理后台二进制

```powershell
# 1) 先构建前端产物（BFF 用 go:embed 打包，必须存在）
npm ci --prefix admin/web
npm run build --prefix admin/web

# 2) 拷进内嵌目录再编译
mkdir -p admin/bff/internal/web/dist
cp -r admin/web/dist/. admin/bff/internal/web/dist/
cd admin/bff
go build -o <运行目录>\bin\openelf-admin.exe .\cmd\server
```

---

## 3. 启停

```powershell
# 启动（全部服务已在跑就跳过，幂等）
powershell -ExecutionPolicy Bypass -File docs\dev\start-local.ps1

# 若本地 MySQL 也要脚本托管（给了 ini 才会拉起）
powershell -ExecutionPolicy Bypass -File docs\dev\start-local.ps1 `
  -MysqlIni C:\mysql-data\my.ini -MysqlExe C:\mysql\bin\mysqld.exe

# 停止
powershell -ExecutionPolicy Bypass -File docs\dev\stop-local.ps1 `
  -MysqlAdmin C:\mysql\bin\mysqladmin.exe -MysqlRootPassword <root密码>
```

| 端口 | 服务 | 健康检查 |
|---|---|---|
| 8787 | openelf-api（Fastify） | `GET /api/v1/health/ready`（会真查 DB，503 表示不可用） |
| 3000 | 官网（Next.js dev） | `GET /` |
| 8094 | 管理后台（Go BFF） | `GET /api/v1/health` |

`-Root` 默认 `%LOCALAPPDATA%\openelf-dev`，日志在 `<Root>\logs`。

---

## 4. 三个必须知道的坑（都已在脚本里规避）

### 4.1 仓库路径含中文 → cmd 启动器失效

`C:\官网html\...` 这类路径在 `.cmd` 里 `cd /d` 会失真，典型症状：

```
node: .env.local: not found
```

原因：`cd` 没生效（工作目录还停在别处），相对路径自然找不到。
**做法**：脚本检测到非 ASCII 路径时，自动建 ASCII 联接 `C:\openelf_repo`，所有启动器都走联接。

### 4.2 `.cmd` 必须用 ANSI 编码写

cmd 按系统代码页读脚本文件；UTF-8 写的中文路径/参数会乱码。
脚本用 `Set-Content -Encoding Default`（即 ANSI）生成启动器，不要手工改成 UTF-8。

### 4.3 不要用 `Start-Process` 启动常驻服务

- 脚本会**一直挂着不退出**（子进程持有控制台句柄）；
- 结束外层 shell 时，子进程会被**连带杀掉**——表现为"服务莫名其妙没了"。

**做法**：`Win32_Process.Create('cmd.exe /c <启动器>')`，进程挂在 WMI 下，与终端无父子关系；脚本立即返回。

### 4.4 `.ps1` 必须带 BOM（Windows PowerShell 5.1）

PS 5.1 读取**无 BOM** 的 `.ps1` 时按系统 ANSI 代码页解码，中文注释/字符串会变成乱码，甚至引发
`Unexpected token '}'` 这类"看起来毫无道理"的语法错误。这两个脚本都以 **UTF-8 with BOM** 保存，请勿用会把 BOM 去掉的编辑器重存。

> 同理：`.cmd` 启动器必须 ANSI（见 4.2），`.ps1` 必须 UTF-8 BOM——两者相反，别搞混。

---

## 5. 排障

| 症状 | 先看 |
|---|---|
| API 起不来 | `<Root>\logs\api.err.log`；手动跑 `node --env-file=.env.local src/index.js` 看首行报错 |
| 8080/8787 端口被占 | `Get-NetTCPConnection -State Listen -LocalPort 8787` → `Get-Process -Id <pid>` |
| 后台 8094 起不来 | `admin.err.log`；多半是 `MYSQL_DSN` 连不上或 `JWT_SECRET` 为空 |
| 后台能登录但页面 404 | 编二进制前没把 `admin/web/dist` 拷进 `admin/bff/internal/web/dist` |
| 提现页报 `WITHDRAW_DISABLED` | `admin/.env` 的 `WITHDRAW_REVIEW_TOKEN` 为空，或与 server 侧不一致 |
| 登录一直 429 | 账号连续失败被锁（15 分钟），或触发 IP 限流；见 `admin_users.failed_attempts / locked_until` |

---

## 6. 为什么不用 docker-compose

仓库里没有本地 compose 文件：`deploy/litellm`、`deploy/langfuse` 是生产网关组件，不是开发依赖。
本地只要求一个 MySQL；用独立实例（而不是复用系统里已有的 3306）可以避免和别的项目抢库、也避免误删数据。

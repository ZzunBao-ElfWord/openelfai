<#
.SYNOPSIS
  OpenElf 本地开发环境一键启动（Windows / PowerShell 5.1+）。

.DESCRIPTION
  依次拉起：MySQL（可选）→ openelf-api(8787) → web(3000) → admin BFF(8094)。
  三个 Node/Go 服务都通过 Win32_Process + cmd 启动器拉起，**完全脱离当前终端**：
  关掉终端、甚至结束调用它的 shell，服务都不会被带走。

  两个必须知道的坑（踩过）：
  1) 仓库路径含中文时，cmd 的 `cd /d` 会失真（表现为 node: .env.local: not found）。
     所以这里会把路径映射成 ASCII 联接（默认 C:\openelf_repo）再启动。
  2) 用 Start-Process 启动时，脚本会一直挂着不退出，而且结束外层 shell 会把服务一起带走。
     所以统一用 Win32_Process.Create + cmd /c，脚本自身立即返回。

.PARAMETER Root
  运行目录（日志、后台二进制、启动器）。默认 %LOCALAPPDATA%\openelf-dev。

.PARAMETER MysqlIni
  可选：mysqld 的 my.ini 路径。给了才会尝试拉起 MySQL；不给则假定 MySQL 已在运行。

.PARAMETER MysqlExe
  可选：mysqld.exe 路径（与 MysqlIni 配套）。

.PARAMETER Link
  非 ASCII 仓库路径的 ASCII 联接路径，默认 C:\openelf_repo。

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File docs\dev\start-local.ps1
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File docs\dev\start-local.ps1 `
    -MysqlIni C:\mysql-data\my.ini -MysqlExe C:\mysql\bin\mysqld.exe
#>
param(
  [string]$Root = (Join-Path $env:LOCALAPPDATA 'openelf-dev'),
  [string]$MysqlIni = '',
  [string]$MysqlExe = '',
  [string]$Link = 'C:\openelf_repo'
)

$ErrorActionPreference = 'Continue'

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
}

function Wait-Port([int]$Port, [int]$Seconds) {
  for ($i = 0; $i -lt $Seconds; $i++) {
    if (Test-Port $Port) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

# 进程挂在 WMI 下，与当前控制台无父子关系
function Start-Detached([string]$CmdFile) {
  $null = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
    CommandLine      = 'cmd.exe /c "' + $CmdFile + '"'
    CurrentDirectory = (Split-Path $CmdFile -Parent)
  }
}

$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not (Test-Path (Join-Path $Repo 'server\package.json'))) {
  throw "定位到的仓库根目录不对：$Repo（应在 docs\dev 下运行本脚本）"
}

$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $Node) { throw '未找到 node，请先安装 Node.js 20+ 并加入 PATH' }

# 中文路径 → ASCII 联接
$Work = $Repo
if ($Repo -match '[^\x00-\x7F]') {
  if (-not (Test-Path $Link)) {
    cmd /c mklink /J $Link "$Repo" 2>&1 | Out-Null
  }
  if (-not (Test-Path $Link)) { throw "创建 ASCII 联接失败：$Link（需要管理员权限或换个 -Link 路径）" }
  $Work = $Link
}

foreach ($dir in @($Root, "$Root\bin", "$Root\logs")) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

# 启动器必须是 ANSI 编码：cmd 用系统代码页读脚本，UTF-8 会让中文/特殊字符失真
function New-Launcher([string]$Name, [string]$Body) {
  $path = Join-Path $Root "bin\$Name.cmd"
  Set-Content -Path $path -Value ("@echo off`r`n" + $Body) -Encoding Default
  return $path
}

$apiLauncher = New-Launcher 'run-api' @"
cd /d $Work\server
"$Node" --env-file=.env.local src\index.js >> "$Root\logs\api.out.log" 2>> "$Root\logs\api.err.log"
"@

$webLauncher = New-Launcher 'run-web' @"
cd /d $Work\web
"$Node" node_modules\next\dist\bin\next dev >> "$Root\logs\web.out.log" 2>> "$Root\logs\web.err.log"
"@

# 后台 BFF 的环境变量从 admin\.env 读（cmd 里逐行 set，避免再引一个 dotenv 依赖）
$adminEnv = Join-Path $Work 'admin\.env'
$adminExe = Join-Path $Root 'bin\openelf-admin.exe'
$adminLauncher = $null
if (Test-Path $adminEnv) {
  $lines = @('@echo off')
  foreach ($line in Get-Content $adminEnv -Encoding UTF8) {
    $t = $line.Trim()
    if (-not $t -or $t.StartsWith('#')) { continue }
    if ($t.IndexOf('=') -lt 1) { continue }
    $lines += 'set "' + $t + '"'
  }
  $lines += "cd /d $Work\admin"
  $lines += "`"$adminExe`" >> `"$Root\logs\admin.out.log`" 2>> `"$Root\logs\admin.err.log`""
  $adminLauncher = Join-Path $Root 'bin\run-admin.cmd'
  Set-Content -Path $adminLauncher -Value ($lines -join "`r`n") -Encoding Default
}

# 1) MySQL（可选，仅当显式给了 ini）
if ($MysqlIni -and $MysqlExe) {
  if (-not (Test-Port 3307)) {
    Write-Host '[1/4] 启动 MySQL (3307) ...'
    Start-Process -FilePath $MysqlExe -ArgumentList ("--defaults-file=" + $MysqlIni) -WindowStyle Hidden | Out-Null
    if (-not (Wait-Port 3307 60)) { Write-Host '  MySQL 启动失败，检查 ini 与 datadir'; exit 1 }
  } else { Write-Host '[1/4] MySQL 已在运行 (3307)' }
} else {
  Write-Host '[1/4] 跳过 MySQL 管理（假定已就绪，见 docs/dev/LOCAL_DEV.md）'
}

# 2) API
if (-not (Test-Port 8787)) {
  if (-not (Test-Path (Join-Path $Work 'server\.env.local'))) {
    Write-Host '  缺少 server\.env.local，请先按 docs/dev/LOCAL_DEV.md 生成'; exit 1
  }
  Write-Host '[2/4] 启动 openelf-api (8787) ...'
  Start-Detached $apiLauncher
  if (-not (Wait-Port 8787 60)) { Write-Host "  API 启动失败，看 $Root\logs\api.err.log"; exit 1 }
} else { Write-Host '[2/4] API 已在运行 (8787)' }

# 3) 官网
if (-not (Test-Port 3000)) {
  Write-Host '[3/4] 启动官网 web (3000) ...'
  Start-Detached $webLauncher
  if (-not (Wait-Port 3000 120)) { Write-Host "  官网启动失败，看 $Root\logs\web.err.log"; exit 1 }
} else { Write-Host '[3/4] 官网已在运行 (3000)' }

# 4) 管理后台（单二进制，前端已 go:embed）
if (-not (Test-Port 8094)) {
  if (-not $adminLauncher -or -not (Test-Path $adminExe)) {
    Write-Host "  跳过管理后台：缺 admin\.env 或 $adminExe（构建方式见 docs/dev/LOCAL_DEV.md）"
  } else {
    Write-Host '[4/4] 启动管理后台 BFF (8094) ...'
    Start-Detached $adminLauncher
    if (-not (Wait-Port 8094 45)) { Write-Host "  管理后台启动失败，看 $Root\logs\admin.err.log"; exit 1 }
  }
} else { Write-Host '[4/4] 管理后台已在运行 (8094)' }

Write-Host ''
Write-Host '本地环境就绪：'
Write-Host '  官网        http://127.0.0.1:3000'
Write-Host '  业务 API    http://127.0.0.1:8787/api/v1/health/ready'
Write-Host '  管理后台    http://127.0.0.1:8094'
Write-Host "  日志        $Root\logs"

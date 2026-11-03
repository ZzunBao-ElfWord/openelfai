<#
.SYNOPSIS
  停止 OpenElf 本地开发服务（按端口结束进程）。

.DESCRIPTION
  依次结束 8094 / 3000 / 8787 上的监听进程；MySQL 交给 mysqladmin 正常关闭（可选）。
  只结束"占着这些端口"的进程，不会误杀其它 node/MySQL 实例。

.PARAMETER MysqlAdmin
  可选：mysqladmin.exe 路径。给了才会关闭 3307 上的 MySQL。

.PARAMETER MysqlRootPassword
  MySQL root 密码（与 MysqlAdmin 配套使用）。
#>
param(
  [string]$MysqlAdmin = '',
  [string]$MysqlRootPassword = ''
)

$ErrorActionPreference = 'Continue'

foreach ($port in @(8094, 3000, 8787)) {
  $conn = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $conn) { continue }
  $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
  if ($proc) {
    Write-Host ("停止 {0} (pid {1}, port {2})" -f $proc.ProcessName, $proc.Id, $port)
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  }
}

if ($MysqlAdmin -and $MysqlRootPassword) {
  if (Get-NetTCPConnection -State Listen -LocalPort 3307 -ErrorAction SilentlyContinue) {
    & $MysqlAdmin -h 127.0.0.1 -P 3307 -u root "-p$MysqlRootPassword" shutdown 2>$null
    Write-Host 'MySQL (3307) 已关闭'
  }
} elseif (Get-NetTCPConnection -State Listen -LocalPort 3307 -ErrorAction SilentlyContinue) {
  Write-Host 'MySQL (3307) 仍在运行（未提供 MysqlAdmin/密码，未关闭）'
}

Write-Host '完成'

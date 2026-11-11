# 最新版网页发布（2026-11-11）

仅更新 /var/www/openelf-webapp 静态站点（对外域名 web.openelfai.com），不改 API、Nginx、订单、支付配置、密钥、环境文件或数据库。旧站点整目录备份，5 项公网文件哈希核对失败自动回滚。不会下单或付款。

本次包含：AI 形象 PFP 固定化（按 tokenId/serial 派生）、PFP 形象页、创作流程「发布到世界」开关（关闭只进作品，视频仍同步视频 Tab）、控制台移除「放去世界」。版本仍 1.0.4 Build22，未改移动端版本。

构建命令（app 目录）：

```bash
flutter build web --release --no-pub --pwa-strategy=none --dart-define=OPENELF_API_BASE=https://openelfai.com --dart-define=VIDEO_CDN_ENABLED=true
node server/deploy/web-20261111/package.cjs <新的输出 tar.gz 路径>
```

安装（包解压目录内，root）：

```bash
bash install.sh --check
bash install.sh --install
```

预检要求真实 API 路由返回 401 JSON 且网页验证码 enabled=true、mode=enforce，不通过即停止，不修改开关绕过。安装后核对 openelf-release.json 与 main.dart.js 哈希，并登录确认充值档位、余额与扫码入口；真实付款未验收。

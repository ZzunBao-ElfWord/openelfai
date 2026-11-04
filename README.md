# openelf · 开放精灵

> **ZzunBao-ElfWord** 产品矩阵 · 主 App

AI 网红创作平台 — 开放精灵主仓库。Flutter 跨端（Android · iOS · Web · Windows）。

本仓库同时包含 **pet-live** 子目录：抖音直播间 AI 桌宠（大肥鱼）实时互动场景。

## 产品矩阵

ZzunBao-ElfWord 旗下 6 个独立 GitHub 仓库：

| 仓库 | 中文名 | 定位 | 状态 |
|------|--------|------|------|
| [**openelf**](https://github.com/ZzunBao-ElfWord/openelf) | 开放精灵 | AI 网红创作平台主 App · Flutter · 含 pet-live 抖音直播场景 | ✅ 主开发 |
| [hualing](https://github.com/ZzunBao-ElfWord/hualing) | 画灵儿 | Pure-Dart 开源绘图引擎 · Pub.dev `fluera_canvas` | ✅ 开源已发布 |
| [koko](https://github.com/ZzunBao-ElfWord/koko) | 空空 | 空空主 App | 🚧 规划中 |
| [kongkongmusic](https://github.com/ZzunBao-ElfWord/kongkongmusic) | 空空音乐 | AI 音乐生成子项目 | 🚧 规划中 |
| [kongkonggames](https://github.com/ZzunBao-ElfWord/kongkonggames) | 空空电竞 | AI 电竞直播子项目 | 🚧 规划中 |
| [linkelf](https://github.com/ZzunBao-ElfWord/linkelf) | 链接精灵 | FISCO BCOS 联盟链能力层 · 多租户 · 区块链浏览器 | 🚧 规划中 |

## 技术栈

| 层 | 技术 | 说明 |
|----|------|------|
| 客户端 | Flutter (Dart 3.x) | Android · iOS · Web · Windows 同包 |
| 中转 API | Node.js (Fastify) | 鉴权 · 余额预授权 · 聊天补全 |
| 管理后台 | Go (gin) | admin/bff · 内部运营系统 |
| AI Agent | Python | agent/ 目录，工具调用与记忆 |
| 抖音直播 | Node.js (WebSocket) | pet-live/ · 弹幕监听 · Edge-TTS |
| 链上能力 | 链接精灵 linkelf | FISCO BCOS 3.7 · 7 合约 · 区块链浏览器 |
| 官网 | Next.js (静态导出) | openelfai/ · CDN 分发 |

## 仓库结构

```
openelf/
├── app/              # Flutter 主 App（AI 网红创作平台）
├── admin/            # Go 管理后台 BFF
│   └── bff/
├── agent/            # Python AI Agent
├── deploy/           # 部署脚本 + nginx conf
├── pet-live/         # 🆕 抖音直播间 AI 桌宠场景
│   ├── danmaku.mjs
│   ├── server.mjs
│   ├── scene.html
│   └── watchdog.mjs
└── AGENTS.md         # 业务连续性规范
```

## 开发规范

详细仓库协作规范见 [AGENTS.md](./AGENTS.md)。

## License

© 2026 ZzunBao-ElfWord · All Rights Reserved

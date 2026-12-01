# Antigravity Deck — 反重力多账号管理器（Windows 桌面版）

一款基于 **Electron + React + TypeScript** 构建的 Windows 桌面端 **Google Antigravity** 多账号切换与官方合规额度看板，专为同时管理多个个人/工作 Antigravity 账号（Antigravity CLI `agy` 与新版 Antigravity 2.6+ 客户端）而设计。

---

## ✨ 核心特性

- 🔐 **Windows 凭据管理器原生切换 + 写后回读校验**
  - 直接对接 Windows 凭据管理器（`advapi32.dll` `CredReadW` / `CredWriteW`），无损保存与还原 `zalando/go-keyring` 使用的 `gemini:antigravity` 原始凭据字节。
  - 每次切换前自动保留原凭据快照，写入后执行 **SHA-256 回读校验**；如遇写入异常自动回滚，杜绝错扣其他账号额度。
  - 所有本地保存的账号凭据使用 **Windows DPAPI（Electron `safeStorage`）** 加密，绝不以明文存储在磁盘。
- 📡 **官方合规实时额度同步（零轮询 · 零风控）**
  - 一键配置官方 Antigravity CLI 支持的 `~/.gemini/antigravity-cli/settings.json` **`statusLine` JSON 钩子**（安装前自动备份原配置，保留已有状态栏脚本，卸载时完整还原）。
  - 在你正常使用 `agy` 时被动接收官方推送的实时额度、订阅套餐（`Ultra` / `Pro` / `Starter` / `Enterprise`）、重置倒计时与估算费用，不在后台主动抓取或轮询 Google 接口。
  - 同时支持**手动导入官方终端 JSON 快照**（`agy -p "/usage" --output-format json` 与 `agy -p "/credits" --output-format json`），实时解析预览。
- 📊 **多账号额度对比看板 & 重置倒计时**
  - 横向对比所有账号的 **Gemini 5 小时窗口 / 周额度**、**Claude & GPT 5 小时窗口 / 周额度**、**Argon 专属周额度**与 **AI Credits 余额**。
  - 自动推荐当前余量最充足的账号，并按即将重置时间排序展示倒计时。
- 🧳 **口令加密迁移备份（scrypt + AES-256-GCM）**
  - 支持用自定义强口令将整个账号库加密导出为 `.agdeck.json` 文件，方便在新电脑一键解密恢复。
- 🎨 **精致原生 Windows 桌面体验**
  - 支持浅色暖白 / 深色石板灰 / 跟随系统主题切换，一键邮箱隐私打码（方便截图与录屏）。

---

## 📥 下载与安装（Windows .exe）

本仓库已内置 GitHub Actions 自动构建流程（[`.github/workflows/build-windows.yml`](./.github/workflows/build-windows.yml)）：

1. 打开仓库的 **Actions** 页面 → 选择最新的 **Build Windows Desktop App** 成功运行记录。
2. 在页面底部 **Artifacts** 下载 **`Antigravity-Deck-Windows-x64`**，解压即可获得：
   - `Antigravity-Deck-Setup-1.0.0-x64.exe`（Windows 安装向导版）
   - `Antigravity-Deck-Portable-1.0.0-x64.exe`（免安装绿色便携版，双击即用）
3. 当推送版本标签（例如 `git tag v1.0.0 && git push --tags`）时，会自动发布到仓库的 **Releases** 页面。

---

## 🛠️ 本地开发与打包

环境要求：Node.js 20+（推荐 22 LTS）。

```bash
# 1. 安装依赖
npm install

# 2. 启动桌面端开发模式（Vite + Electron 热更新）
npm run dev

# 3. 运行类型检查与单元测试
npm run typecheck
npm test

# 4. 在 Windows 上本地打包 .exe 安装包与便携版
npm run pack:win
```

打包产物将输出至 `release/` 目录。

---

## 🚀 快速使用指南

1. **保存第一个账号**：先在终端运行 `agy` 或打开 Antigravity 客户端正常登录你的 Google 账号；随后打开 **Antigravity Deck**，点击「**捕获 / 添加账号**」将当前系统凭据加密归档。
2. **添加更多账号**：在终端运行 `/logout` 登出并登录第二个账号，回到软件再次点击「**捕获 / 添加账号**」。
3. **开启自动额度同步**：前往左侧「**实时同步**」页面，点击「**一键启用 statusLine 实时同步**」。此后你在终端正常使用 `agy` 时，额度数据会自动同步到软件界面。
4. **一键切换账号**：在「**账号切换**」或「**额度对比**」页面点击目标账号的「**切换账号**」，若当前有打开的 `agy` 终端或 Antigravity 客户端窗口，重启该窗口即可立即生效。

---

## 🔒 安全与合规说明

- 所有敏感凭据仅保存在本机用户目录，并经由操作系统原生加密后端（Windows DPAPI）保护；导出备份强制使用 `scrypt + AES-256-GCM` 口令加密。
- 软件不会逆向私有 RPC、不会提取客户端内部密钥、不会代理转发 API 流量，也不会在后台循环调用 `agy -p` 轮询额度，完全遵循 Google Antigravity 官方 CLI 文档与使用规范。

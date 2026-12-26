# GitHubNote 0.1.1 · Windows x64

**Discover · Explore · Collect · Build**

用瀑布流发现 GitHub 开源项目。在同一窗口阅读 README、收藏项目、记下学习进度，也可以用自己的 AI 服务解读项目。界面沿用英文，首次启动默认深色，资料保存在这台电脑。

## 安装与首次使用

[下载 Windows x64 安装包](releases/v0.1.1/GitHubNote_0.1.1_x64-setup.exe?raw=true) · [查看 SHA-256 校验值](releases/v0.1.1/SHA256SUMS.txt)

1. 在安装包所在目录运行 `Get-FileHash .\GitHubNote_0.1.1_x64-setup.exe -Algorithm SHA256`，与上方的 SHA-256 校验值核对。本次 EXE **未签名**，请确认来源。
2. 运行安装向导。按当前 Windows 用户安装，若缺少 WebView2，安装程序需要联网下载运行时。
3. 启动后点 **Skip for now** 即可匿名浏览。点击卡片查看 README，在 **Notes** 保存笔记会同时收藏项目。按 **Ctrl+K** 搜索。
4. 在 **Settings → Backup & restore** 导出资料。普通卸载保留资料。JSON 含明文笔记与历史，请妥善保管。

GitHub 登录入口暂未启用。匿名访问受 GitHub 配额限制。AI 默认为本地 Mock，接入真实服务需自行配置密钥，连接测试和生成可能产生费用。没有云同步。

## 交付文档

[用户手册](docs/USER_GUIDE.md) · [架构](docs/ARCHITECTURE.md) · [数据库与 ER 图](docs/DATABASE.md) · [开发与复测](docs/DEVELOPMENT.md)

[测试报告](docs/TEST_REPORT.md) · [安全审查](docs/SECURITY_REVIEW.md) · [验收报告](docs/ACCEPTANCE.md) · [任务进度](PROGRESS.md) · [变更记录](CHANGELOG.md)

## MVP capabilities

- Mixed, measured-height masonry discovery feed with pagination, deduplication and explainable local recommendations.
- Real GitHub REST API search, categories, popular/active and latest channels.
- Keyword, language, stars, date and topic filters with sorting and Ctrl+K global search.
- Repository details, sanitized README rendering, language statistics and contributors.
- Local favorites, private notes, learning statuses, collections, custom ordering and browsing history.
- SQLite migrations, transactional writes, restart persistence, offline local data and GitHub rate-limit states.
- JSON backup, validation, restore preview and transactional restore. API keys are excluded.
- BYOK adapters for OpenAI, Gemini, Claude and OpenAI-compatible providers; keys use Windows Credential Manager.
- Local Mock AI provider for the complete analysis workflow without credentials or API cost.
- Anonymous access to all basic browsing functionality. No mandatory login, cloud backend or synchronization.

## Technology

Tauri 2.13 · Rust 1.101 stable-msvc · React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4 · SQLx 0.9 / SQLite · Zustand · TanStack Query · Zod · Motion · Lucide · Vitest · Playwright

Exact direct dependency versions are recorded in `package.json`, `src-tauri/Cargo.toml`, `package-lock.json` and `src-tauri/Cargo.lock`.

## Development

Prerequisites: Windows 11/10 x64, Node.js 22.20+, rustup stable-msvc, Visual Studio C++ workload and WebView2.

```powershell
npm ci
npm run dev
```

Run the desktop application:

```powershell
npm run tauri:dev
```

Run verification:

```powershell
npm run lint
npm test
npm run test:e2e
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build
```

The standard suites use fixtures or loopback servers. E2E uses installed Microsoft Edge (`channel: msedge`). The separate Windows installer check supports offline fixtures by default and an opt-in live GitHub run. No test requires a paid AI key.

Build the Windows x64 NSIS installer:

```powershell
npm run tauri:build -- --ci --bundles nsis -- --locked
```

The output is under `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. Release builds are unsigned unless a code-signing certificate is explicitly configured.

## Project map

- `src/components`: design system, navigation, cards and measured masonry.
- `src/features`: discovery, search, details, library, history, settings, onboarding and AI.
- `src/services`: GitHub client, DTO validation, cache, backup validation and application backend interface.
- `src-tauri/src`: SQLite repositories, credentials, AI adapters and Tauri commands.
- `src-tauri/migrations`: append-only database migrations.
- `tests`: Playwright E2E with mocked GitHub responses.
- `docs`: architecture, database, user, development, security and acceptance documentation.

## Security and privacy

No API key is stored in SQLite, localStorage, source code, backups or logs. AI is invoked only after explicit user action and a data-scope confirmation. README commands are never executed and repositories are never automatically cloned. External links are HTTPS-validated. Cache clearing does not remove favorites, notes or collections.

See `docs/SECURITY_REVIEW.md` and `docs/ACCEPTANCE.md` for verified results and limitations.

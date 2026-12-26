# 开发文档

## 环境

- Windows x64，Node.js ≥22.20，npm，rustup stable-x86_64-pc-windows-msvc。
- Visual Studio “使用 C++ 的桌面开发”工作负载与 Windows SDK。
- WebView2 Runtime，Playwright E2E 复用 Microsoft Edge。见 [Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/)。
- 本次验证用 Node 24.21.0、npm 11.19.0、Rust 与 Cargo 1.101.0 stable MSVC。使用 PowerShell 7，在项目根目录运行。不要用旧工具链的最低版本声明推断整个依赖树都能编译。

## 常用命令

```powershell
npm ci                         # 按 lockfile 安装
npm run dev                    # 仅浏览器开发壳，使用 WebBackend
npm run tauri:dev              # 真实桌面、SQLite、系统凭证
npm run lint                   # TypeScript strict + noUnused
npm test                       # Vitest / RTL，不访问真实网络
npm run test:e2e               # Playwright，拦截 GitHub 请求
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run build
npm run tauri:build -- --ci --bundles nsis -- --locked
```

## 开发壳与桌面的区别

浏览器开发壳的 `WebBackend` 只用于 UI 开发和自动化 E2E，数据保存在 `githubnote:web-dev-state`。它明确拒绝保存真实 AI Key，也不把 Mock 分析伪装成真实模型请求。生产 Windows 应用由 `isTauri()` 选择 `TauriBackend`，使用 SQLite 和 Windows Credential Manager。

## 添加数据库字段

1. 在 `src-tauri/migrations` 新增递增版本 SQL，不修改已经发布的迁移。保留 LF 换行，避免 SQLx 校验和随 Git 签出环境改变。
2. 更新 `models.rs` 和 Repository 方法，保留用户数据兼容性。
3. 添加迁移/重启集成测试，测试数据库放临时目录。
4. 如影响备份，递增备份版本并保留旧版读取策略。
5. 更新 `docs/DATABASE.md` 和 CHANGELOG。

## GitHub Client 规则

GitHubClient 使用 Zod 校验 DTO，默认 4 路并发、15 秒超时、5 分钟缓存，并支持 AbortSignal、指数退避和 ETag。主配额耗尽时等到重置。二级限流遵守 Retry-After，仅对不超过 8 秒的短暂停顿允许等待后重试一次。其他客户端错误直接展示。

## AI Provider

用户通过密码表单提交密钥。Rust 经 `keyring-core` 和 `windows-native-keyring-store` 写入 Windows 凭据管理器。读取凭证、附加敏感请求头和调用 HTTP 的代码在 Rust 层。测试厂商协议时只启动回环服务器。错误不回显响应正文，分析缓存按项目版本、服务、模型及 README 等信息区分。README 最多发送 60,000 个字符。

## 测试约定

- 不删除失败测试，不用宽松断言掩盖功能缺失。
- 所有网络单测通过注入 fetcher；E2E 通过 `page.route` 返回 API-shaped 数据。
- Rust 集成测试使用内存或临时 SQLite 文件，不接触用户数据库。
- 真实 AI 测试和费用必须由用户明确触发；CI 只使用 Mock。
- 发布前把实际命令、通过数量和未执行项写入测试/验收报告。

## 复测 Windows 安装包

构建后，在有 WebView2、Node 24 和交互式桌面的专用 Windows 用户下运行。脚本会安装和卸载当前用户版本，检查同名安装、进程、自启动项及资料库冲突。每次使用新名字，避免同时执行。安装包在 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。

```powershell
$name = 'qa-' + [guid]::NewGuid().ToString('N').Substring(0,12)
./scripts/verify-installer.ps1 -ProfileName $name
```

默认模式由 Playwright 拦截 GitHub 请求，用固定数据驱动安装版应用。增加 `-Live` 时允许匿名访问 GitHub。可以额外传 `-Baseline '完整路径\GitHubNote_0.1.0_x64-setup.exe'` 检查旧版安装和新版升级，仅使用已验证来源的本地基线包。该历史包不在源码归档中。

`native-smoke.ps1` 为子进程单独设置 WebView2 目录和本机调试端口，`native-smoke.mjs` 驱动页面并只读检查 QA SQLite。`backup-dialog.ps1` 用 PowerShell 7 的 UI Automation 操作目标进程的 Windows 文件选择框。浏览器端口只用于测试，生产启动无需开启。测试不使用默认资料库。普通卸载有意保留 `%LOCALAPPDATA%\com.githubnote.app\profiles\library-qa-…`，截图、测试 JSON 和 WebView2 临时文件存在已忽略的 `artifacts/checks/` 下。

## 依赖与发布检查

保留两个锁文件。更新依赖后重跑测试、目标依赖树和安全审计。已有 cargo-audit 时可使用以下命令。RustSec 或 npm 源不可用要记录为检查失败，换用可核验的源后复测。

```powershell
npm audit --registry=https://registry.npmjs.org --audit-level=low
cargo audit --file src-tauri/Cargo.lock
cargo tree --locked --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc --prefix none
```

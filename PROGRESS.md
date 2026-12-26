# GitHubNote 开发进度

接手时已有未提交的 0.1.0 实现、两个 lockfile 和 NSIS 产物，进度表滞后。以下以复核和本轮验证为准。按 000–015 顺序检查各模块，先跑分组测试，再执行全量测试、原生验收和发布核对。原有程序数据不作为测试素材。

## 已复核

- [x] 000 Windows x64 10.0.26300，WebView2 159.0.4402.78，VS Community 2026，stable MSVC Rust/Cargo 1.101.0，Node 24.21.0，npm 11.19.0，Git 2.56.0。核对 [Tauri 前置条件](https://v2.tauri.app/start/prerequisites/) 和 [GitHub 桌面设备授权](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)。尚无注册应用，登录保持关闭。
- [x] 001 现有 Tauri 2.13.1 + React + SQLx 架构和精确版本保留。npm ls、TypeScript、Vite、cargo metadata --locked 通过。Rust 格式差异和首包体积提示已在后续复测中解决。
- [x] 002 检查首启、主题和导航，修正写入竞态与首启错误提示。4 文件 19 测试通过。
- [x] 003 GitHub DTO、限流与错误处理共 28 项通过。原始字符串回退提示的失败已修复。
- [x] 004 瀑布流、频道及搜索 43 项和 Edge 三项通过。整页 60→90→120，修复多拉一页。
- [x] 005 搜索 12 项、星数范围和热门最新 Edge 2 项通过。
- [x] 006 详情、Markdown、链接及 GitHub 59 项通过，Vite 主包从 1113 KB 降至 763 KB。
- [x] 007 真实 Windows 临时数据库的外键、11 个业务表、迁移与中文空格路径重开通过。
- [x] 008 收藏夹、笔记、重启等 5 项 SQLite 与 34 项前端通过。
- [x] 009 历史缩限和去重真实 SQLite 测试及前端 16 项通过。修正两处写死旧版本的断言，核对完整版本与口号。
- [x] 010 SQLite 区间、预算和清理 3 项，缓存、限流及取消等前端 35 项通过。
- [x] 011 备份、设置前端 27 项及 SQLite 2 项通过，包括插入失败后事务回滚。
- [x] 012 Windows Credential Manager 独立账号写读删、备份和 SQLite/WAL 检查，以及设置 14 项通过。
- [x] 013 Rust 本地 HTTP、结构化解析与 Mock 缓存 12 项，前端 17 项通过。
- [x] 014 177 前端、17 Rust 单元、13 SQLite 集成、26 Edge 全量回归通过。修复初始高度与滚动检测竞态，增加分页重试回归，更新兴趣词隐私提示。最终入口脚本 764.64 kB。Clippy 严格检查通过。
- [x] 015 Windows x64 NSIS 通过干净中文空格目录安装、真实 GitHub 55→85、系统文件框备份恢复、退出、断网重启、卸载重装及 0.1.0 升级检查。详见 [验收报告](docs/ACCEPTANCE.md)。

## 未启用与未覆盖

- [ ] GitHub 登录需注册应用并验证授权流程。当前保留禁用入口，匿名浏览已验收。
- [ ] 真实付费模型的端到端验证需凭证和费用授权。已完成本地 Mock、回环协议测试和 Windows 凭据读写测试。
- [ ] 代码签名需证书。当前交付未签名安装包与 SHA-256 清单。
- [ ] 未在另一台 Windows 10 设备或无 WebView2 的系统上验证安装，未执行卸载时主动删除用户数据的选项。

范围外包括云同步、云端后端及其他平台客户端。详情见 [测试记录](docs/TEST_REPORT.md) 和 [安全审查](docs/SECURITY_REVIEW.md)。

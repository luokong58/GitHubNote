# GitHubNote 系统架构

```mermaid
flowchart LR
    UI["React · WebView2"] --> State["Zustand · TanStack Query"]
    State --> GitHub["GitHubClient · Zod"]
    GitHub -->|匿名 HTTPS| API["GitHub REST API"]
    GitHub --> Cache["HTTP 响应缓存"]
    Cache --> IPC["TauriBackend · IPC"]
    State --> IPC
    IPC --> Cmd["Rust commands"]
    Cmd --> Repo["Repository · SQLx"]
    Repo --> SQL[("本地 SQLite")]
    Cmd --> Adapter["AI 适配器"]
    Adapter --> Mock["本地 Mock"]
    Adapter --> Vault["Windows 凭据管理器"]
    Adapter -->|用户主动调用| AI["指定模型服务"]
    UI --> Picker["系统文件对话框"]
    Picker --> Backup["JSON 备份"]
```

## 技术决策

- **桌面**：Tauri 2，Windows x64，NSIS 安装包；窗口最小 1100×720。
- **前端**使用 React 19、TypeScript、Vite 和 Tailwind CSS 4。Radix Primitives 提供对话框及菜单，自有设计系统统一焦点、颜色、控件与动效。
- **状态与数据**：Zustand 管理导航和轻量偏好；TanStack Query 管理服务端状态、分页和失效；Zod 校验 API 与备份边界。
- **系统层**：Rust + SQLx SQLite。前端只调用应用服务/Tauri commands，不直接访问数据库。
- **凭证**：Rust 使用 keyring-core 与 windows-native-keyring-store。用户输入的密钥短暂存在密码表单与保存 IPC 中，请求结束后清除输入。已存密钥仅在 Rust 内部读取，界面收到配置状态与掩码。
- **网络**：统一 GitHub REST Client，支持 AbortSignal、超时、并发队列、ETag、缓存、指数退避和 RateLimit；测试注入 Mock fetch。
- **AI**：Provider Adapter，Rust 侧读取凭证和发起请求；Mock Provider 无密钥可测试。用户确认发送范围后显式触发。
- **测试**：Vitest + React Testing Library + Rust/SQLx 集成测试 + Playwright；真实网络不是测试前置条件。

## 模块边界

1. `src/services`：GitHub DTO/Client、应用后端接口、错误模型。
2. `src/features`：发现、搜索、详情、收藏、历史、设置、AI 功能模块。
3. `src/components`：设计系统、布局和仓库展示组件。
4. `src-tauri/src`：数据库、迁移、领域 Repository、备份、凭证和 AI adapters。
5. `src-tauri/migrations`：只新增、不修改已发布迁移。

## 数据流与失败处理

匿名发现页的首批请求分别取近期更新和近期活跃的高 Star 项目。随后交替取样，按每组查询单独记录下一页，跳过已耗尽的查询。响应先经 Zod 校验，再转换为本地 Repository。前 48 个项目排序按 ID 保持稳定，新数据刷新和后续分页独立更新。ResizeObserver 结合实际卡高按最短列放置，远离视口的卡片只保留占位。切换到详情时列表仍挂载。

网络状态、正文请求和离线库相互独立。GitHub 返回资源配额耗尽后，同类请求等到重置时刻。二级限流暂停全体请求。缓存优先，首批过期条目以 ETag 后台验证。收藏、历史和偏好查询在断网时仍可运行。真实 AI 仅由桌面命令发起，用户需要为当前服务、模型和数据范围逐次确认。

推荐分数综合兴趣、语言、最近更新时间、Star、描述、浏览和收藏行为。排序和已读降权在本地执行，兴趣词可参与 GitHub 查询。热门按活动时间筛选后用累计 Star 或 Fork 排序。最近创建按已加载结果排序。

登录按钮保留为禁用状态。启用前需注册 GitHub 应用，复核 [Device Flow](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#device-flow)、授权范围、撤销及令牌保存。参见 [GitHub REST 限流处理建议](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#handle-rate-limit-errors-appropriately)。

## 数据与安全

用户数据（收藏、收藏夹、笔记、历史、偏好）与可清理缓存分表。备份不包含密钥；恢复先校验并预览，再在事务内应用。外部 URL 仅允许 HTTPS，并交给系统安全打开。README 仅渲染 sanitized Markdown，不执行命令、不自动克隆。

# 数据库设计

SQLite 通过 SQLx 连接池访问，启用外键和 WAL。前端只调用 `AppBackend`/Tauri commands，没有 SQL 或数据库句柄。迁移由 `sqlx::migrate!` 执行，另有业务可读的 `schema_migrations` 版本表。

## ER 图

```mermaid
erDiagram
    REPOSITORIES ||--o| BOOKMARKS : "may be favorite"
    REPOSITORIES ||--o{ COLLECTION_ITEMS : "organized as"
    COLLECTIONS ||--o{ COLLECTION_ITEMS : contains
    REPOSITORIES ||--o| BROWSING_HISTORY : "may be viewed"
    REPOSITORIES ||--o{ AI_ANALYSIS_CACHE : "cached analysis"
    AI_PROVIDER_CONFIGS ||--o{ AI_ANALYSIS_CACHE : "logical provider"

    REPOSITORIES {
        INTEGER id PK
        TEXT full_name UK
        TEXT owner_login
        TEXT html_url
        TEXT language
        INTEGER stars
        INTEGER forks
        TEXT payload_json
        TEXT cached_at
    }
    BOOKMARKS {
        INTEGER repository_id PK,FK
        TEXT note
        TEXT status
        TEXT bookmarked_at
        TEXT updated_at
    }
    COLLECTIONS {
        INTEGER id PK
        TEXT name
        TEXT description
        TEXT created_at
        TEXT updated_at
    }
    COLLECTION_ITEMS {
        INTEGER collection_id PK,FK
        INTEGER repository_id PK,FK
        INTEGER position
        TEXT added_at
    }
    BROWSING_HISTORY {
        INTEGER repository_id PK,FK
        TEXT viewed_at
    }
    SEARCH_HISTORY {
        INTEGER id PK
        TEXT query
        TEXT filters_json
        TEXT searched_at
    }
    USER_PREFERENCES {
        TEXT key PK
        TEXT value_json
        TEXT updated_at
    }
    AI_PROVIDER_CONFIGS {
        TEXT id PK
        TEXT kind
        TEXT base_url
        TEXT model
        INTEGER enabled
    }
    AI_ANALYSIS_CACHE {
        TEXT cache_key PK
        INTEGER repository_id FK
        TEXT provider_id
        TEXT analysis_json
    }
    HTTP_CACHE {
        TEXT cache_key PK
        TEXT response_json
        TEXT etag
        TEXT updated_at
    }
    SCHEMA_MIGRATIONS {
        INTEGER version PK
        TEXT applied_at
    }
```

## 数据分类

- **用户数据**：bookmarks、collections、collection_items、browsing_history、search_history、user_preferences。
- **可恢复公开数据**：repositories 的 payload；但被收藏或历史引用的记录不会因缓存清理删除。
- **可清理缓存**：http_cache、ai_analysis_cache。桌面版的 GitHub 响应通过 IPC 存入 SQLite。浏览器测试壳使用内存缓存。HTTP 缓存默认预算 250 MiB，单条最多 8 MiB，超出预算优先清理较早使用的响应。
- **系统凭证**：完全不在这张数据库中，由 Windows Credential Manager 保管。

## 完整性策略

- `bookmarks.repository_id` 和 `collection_items.repository_id` 使用 RESTRICT，防止缓存清理误删用户内容。
- 删除 collection 只级联 collection_items，不级联 bookmark 或笔记。
- 学习状态限定为 `to_learn`、`learning`、`completed`；笔记最多 50,000 字符。
- 收藏切换、收藏夹添加/移动/排序、历史记录、恢复备份均在事务中执行。
- 索引覆盖收藏时间、收藏夹顺序、历史时间、搜索历史、语言和 AI 缓存查询。
- 浏览历史默认上限 500 条，可设范围为 1 到 5,000。仓库再次打开时更新同一条记录的时间。搜索历史去重后最多保留 50 条。

## 备份恢复

备份声明 `version: 1` 和 `app: GitHubNote`，不超过 25,000,000 字节。预览和写入前都会检查 RFC 3339 日期、记录数量、仓库 ID 与名称、GitHub 地址、笔记长度、状态、重复关系、位置及外键引用。恢复在单个事务内先删组织关系，再恢复仓库与用户记录。原仓库对应的 AI 缓存随外键级联删除。搜索记录、HTTP 缓存、服务商配置与系统凭证不参与替换。失败会回滚。

## 版本与路径

0.1.1 继续使用 0001_init.sql，通过 SQLx 自带的 _sqlx_migrations 管理校验和与版本。schema_migrations 记录业务版本 1。ER 图列出关键字段，完整约束见 [SQL](../src-tauri/migrations/0001_init.sql)。ai_analysis_cache.provider_id 是逻辑关系。collection_items 中的仓库同时属于收藏的约束由事务维护。

默认数据库为 `%LOCALAPPDATA%\com.githubnote.app\githubnote.db`。命名资料库位于该目录下的 `profiles\library-<name>\githubnote.db`。同一路径边界内的不同资料库共享 Windows 用户身份，不能用来隔离互不信任的用户。

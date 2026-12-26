# GitHubNote 用户手册

## 启动与匿名使用

运行发布目录中的 `GitHubNote_0.1.1_x64-setup.exe`，按安装向导完成当前用户安装。此版本未签名。请先用 PowerShell 的 `Get-FileHash -Algorithm SHA256` 核对随附清单，并确认文件来源。

首次启动点击 **Skip for now** 即可匿名浏览。也可选择兴趣后点 **Start exploring**。选中的兴趣可能作为公开仓库的搜索词发给 GitHub，排序在本地完成。在 **Settings → Appearance & interests** 可调整主题和兴趣。

## 发现项目

- **Discover**：混合热门与最近更新的真实 GitHub 项目，按兴趣、语言、更新时间、Star、描述、浏览和收藏行为评分。已浏览项目降权，同一 Owner 不会持续占据信息流。
- **频道**：All、AI、Agent、Python、C++、Web、DevTools、Robotics、Trending、Recently Updated。
- 向下滚动自动加载下一页。卡片高度不同，瀑布流按实际高度放入当前最短列。
- 卡片预览来自 GitHub OpenGraph；加载失败时使用统一的本地项目占位视觉，不伪造截图。

## 热门与最新

**Trending** 按所选周期内有活动的项目，以总 Star 或总 Fork 排名。没有历史快照时，界面不会把总 Star 说成增长量。

**Latest** 支持最近创建、最近更新、最近推送和日期正逆序。日期排序作用于已加载的结果，滚动加载新一页后会重新排序。

## 搜索

按 **Ctrl+K** 随时聚焦顶部搜索。搜索页支持关键词、语言、Star 最小/最大值、更新日期、创建日期、Topics、排序和顺序。多条件会组合到 GitHub 官方 `/search/repositories` 查询中。**Updated after** 按最近一次推送时间筛选，使用 `pushed:`。仓库描述等元数据的变更时间可能与推送时间不同。

## 项目详情

点击卡片查看介绍和 README，切换 **Overview** 查看语言统计、贡献者和日期。缺少订阅数时软件会向 GitHub 补查，未确认时显示横线。**Open on GitHub** 用系统浏览器打开仓库。README 中的外部图片会联系图片所在的服务器。软件不会执行 README 命令。

- **Save**：收藏或取消收藏。
- **Add to collection**：加入已有收藏夹，或新建收藏夹并加入。
- **Notes**：编辑私人笔记和学习状态；保存笔记时会自动收藏项目。
- **AI insights**：主动生成项目解读。

## 收藏与收藏夹

收藏页支持搜索项目和笔记、按收藏时间或 Star 排序、学习状态过滤、修改笔记和取消收藏。可将学习状态设为 **To Learn**、**Learning** 或 **Completed**。取消收藏会一并移除笔记和收藏夹里的关联。存在笔记时会先显示摘要并要求确认。

收藏夹支持创建、重命名、描述、删除、添加、移除、移动和上下调整顺序。删除收藏夹只删除组织关系，不删除仓库收藏或笔记；删除前会明确提示。

## 历史

打开项目即记录历史，重复打开会更新时间。历史按时间倒序，可再次打开或清空。清空历史不影响收藏和笔记。数量限制在 **Settings → Storage & history** 中设置。调低上限并确认后会立即删除较早的记录。

## AI BYOK

Settings → AI Providers 提供 Mock、OpenAI、Gemini、Claude 和 OpenAI-compatible Custom。

- Mock 在本地根据公开元数据生成确定性的结构化结果，不发送网络请求，也不代表完整源码语义审查。
- 选择服务商，核对地址，填写模型名和密钥，点击 **Save provider**。之后只显示配置状态与掩码。更换地址前先点 **Delete key** 并确认，再为新地址单独配置密钥。
- API Base URL 默认要求 HTTPS。只有 Custom 的本机回环地址可使用 HTTP。
- **Test connection** 和 **Generate analysis** 都是用户主动操作，可能产生 Provider 费用，请留意自己的套餐。
- 生成前会显示发送范围：仓库公开元数据和 README（最多 60,000 字符）。私人笔记、收藏、历史不会包含在内。
- AI 返回的安装命令不会被 GitHubNote 自动执行。

## 缓存、离线和限流

网络缓存优先用于快速展示；离线时，已缓存的公开资料及本地收藏、笔记、收藏夹、历史仍可使用。没有缓存的新内容会明确显示离线状态。

GitHub 返回限流时，软件显示重试时间。Settings → Storage & history 可清理网络和 AI 缓存，不影响收藏、笔记、收藏夹和历史。清理后需联网重新读取 README。

## 备份与恢复

Settings → Backup & restore：

1. **Export backup** 导出 JSON，包含收藏、笔记、收藏夹、顺序、浏览历史和偏好，不包含搜索记录、API Key、模型配置、README 和分析缓存。单个备份上限 25,000,000 字节。
2. **Restore backup** 选择 JSON，先验证应用、版本、记录数和字段限制并显示预览。
3. 确认后在一个 SQLite 事务中替换本地用户数据；AI Provider 配置和系统凭证不被替换。

恢复会替换当前的收藏、笔记、收藏夹、历史和偏好。建议在操作前另存一份当前备份。请妥善保管备份，私人笔记和历史会以 JSON 文本存在其中。

## 常见问题

- 首页为空时先检查网络与 **Settings** 中的 GitHub API 状态。首次联网前没有本地缓存。配额用完后等到提示的重置时间再试。
- 项目没有 README 或文件已移除时，可以用 **Open on GitHub** 查看仓库。曾经读取的正文只有在缓存仍保留时才能离线显示。
- 备份验证失败时，保留原文件，检查文件大小和版本，再选择由 GitHubNote 导出的完整 JSON。验证没有通过时当前资料不会被替换。
- 服务测试失败时核对模型名、地址和密钥。不要把密钥放进地址、模型名或笔记。

## 卸载数据策略

数据库默认位于 `%LOCALAPPDATA%\com.githubnote.app\githubnote.db`。普通卸载会保留资料，重装即可继续使用。若选中卸载向导的删除应用数据选项，数据库和缓存会被删除，操作前请导出并妥善保管备份。Windows 凭据管理器中的密钥另行保存，建议卸载前在设置中逐个删除。

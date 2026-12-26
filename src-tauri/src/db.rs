//! SQLite access for GitHubNote.
//!
//! The database is the single source of truth for local data. Every write that
//! touches more than one statement runs inside a transaction, schema changes go
//! through versioned migrations, and user content (favorites, notes, collections,
//! history, preferences) is kept strictly apart from disposable caches.

use std::{path::Path, time::Duration};

use sqlx::{
    sqlite::{
        SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteRow, SqliteSynchronous,
    },
    Row, Sqlite, SqlitePool, Transaction,
};
use time::{format_description::well_known::Rfc3339, macros::format_description, OffsetDateTime};

use crate::models::*;

/// Length of the search-history list kept per device.
pub const SEARCH_HISTORY_LIMIT: i64 = 50;
const MAX_CACHE_KEY_LENGTH: usize = 4096;
/// Single responses larger than this (a huge README) are served but never persisted.
const MAX_CACHE_ENTRY_BYTES: usize = 8 * 1024 * 1024;
const MAX_CACHE_EVICTIONS_PER_PUT: usize = 10_000;
const MAX_BACKUP_BYTES: usize = 25_000_000;

pub fn validate_profile(profile: &str) -> Result<(), String> {
    if profile.is_empty()
        || profile.len() > 48
        || !profile
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        return Err("Invalid library profile.".into());
    }
    Ok(())
}

#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
    profile: Option<String>,
}

/// All database errors surface as user-presentable strings; no error path may
/// leak SQL parameter values (notes, tokens are never stored here anyway).
pub(crate) fn translate<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

/// Fixed-width RFC 3339 timestamp so lexicographic order equals chronological order.
pub fn timestamp() -> String {
    OffsetDateTime::now_utc()
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:9]Z"
        ))
        .expect("fixed UTC date format")
}

/// Only RFC 3339 dates may be restored into ordered lists.
fn bounded_timestamp(value: String, field: &str) -> Result<String, String> {
    if value.len() > 64 || OffsetDateTime::parse(&value, &Rfc3339).is_err() {
        return Err(format!("The backup contains an invalid {field} timestamp."));
    }
    Ok(value)
}

impl Database {
    pub async fn connect(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| {
                format!("Cannot create the application data directory: {error}")
            })?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(SqliteSynchronous::Normal)
            .busy_timeout(Duration::from_secs(5));
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(options)
            .await
            .map_err(|error| format!("Cannot open the local database: {error}"))?;
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .map_err(|error| format!("Database migration failed: {error}"))?;
        Ok(Self {
            pool,
            profile: None,
        })
    }

    /// Keep named libraries' credentials separate from the default accounts.
    pub fn with_profile(mut self, profile: &str) -> Result<Self, String> {
        validate_profile(profile)?;
        self.profile = Some(profile.to_owned());
        Ok(self)
    }

    pub(crate) fn account(&self, id: &str) -> String {
        match &self.profile {
            None => id.to_string(),
            Some(profile) => format!("profile-{profile}-{id}"),
        }
    }

    /// Fresh throwaway database for integration tests and command-line diagnostics.
    pub async fn open_in_memory() -> Result<Self, String> {
        let options = SqliteConnectOptions::new()
            .filename(":memory:")
            .foreign_keys(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .map_err(translate)?;
        sqlx::migrate!("./migrations")
            .run(&pool)
            .await
            .map_err(translate)?;
        Ok(Self {
            pool,
            profile: Some(format!("memory-{}", std::process::id())),
        })
    }

    /// Version numbers recorded by the business-readable `schema_migrations` table.
    pub async fn schema_versions(&self) -> Result<Vec<i64>, String> {
        sqlx::query_scalar::<_, i64>("SELECT version FROM schema_migrations ORDER BY version")
            .fetch_all(&self.pool)
            .await
            .map_err(translate)
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    // ------------------------------------------------------------------ repository cache

    pub(crate) fn repository_from_row(row: &SqliteRow) -> Result<Repository, String> {
        let json: String = row.try_get("payload_json").map_err(translate)?;
        serde_json::from_str(&json)
            .map_err(|error| format!("A cached repository is unreadable: {error}"))
    }

    /// Inserts or refreshes the cached copy of a repository inside the caller's transaction.
    pub(crate) async fn upsert_repository_tx(
        &self,
        tx: &mut Transaction<'_, Sqlite>,
        repository: &Repository,
    ) -> Result<(), String> {
        let payload = serde_json::to_string(repository).map_err(translate)?;
        let topics = serde_json::to_string(&repository.topics).map_err(translate)?;
        sqlx::query(r#"INSERT INTO repositories
            (id, full_name, name, owner_login, owner_avatar_url, description, html_url, homepage, language, topics_json,
             stars, forks, watchers, open_issues, license, created_at, updated_at, pushed_at, default_branch, size, payload_json, cached_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
             full_name=excluded.full_name, name=excluded.name, owner_login=excluded.owner_login,
             owner_avatar_url=excluded.owner_avatar_url, description=excluded.description, html_url=excluded.html_url,
             homepage=excluded.homepage, language=excluded.language, topics_json=excluded.topics_json, stars=excluded.stars,
             forks=excluded.forks, watchers=excluded.watchers, open_issues=excluded.open_issues, license=excluded.license,
             created_at=excluded.created_at, updated_at=excluded.updated_at, pushed_at=excluded.pushed_at,
             default_branch=excluded.default_branch, size=excluded.size, payload_json=excluded.payload_json, cached_at=CURRENT_TIMESTAMP"#)
            .bind(repository.id).bind(&repository.full_name).bind(&repository.name).bind(&repository.owner)
            .bind(&repository.owner_avatar_url).bind(&repository.description).bind(&repository.html_url).bind(&repository.homepage)
            .bind(&repository.language).bind(topics).bind(repository.stars).bind(repository.forks).bind(repository.watchers)
            .bind(repository.open_issues).bind(&repository.license).bind(&repository.created_at).bind(&repository.updated_at)
            .bind(&repository.pushed_at).bind(&repository.default_branch).bind(repository.size).bind(payload)
            .execute(&mut **tx).await.map_err(|error| format!("Cannot cache the repository: {error}"))?;
        Ok(())
    }

    /// Validates and caches a repository the user interacted with without necessarily saving it.
    pub async fn remember_repository(&self, mut repository: Repository) -> Result<(), String> {
        repository.normalize()?;
        let mut tx = self.pool.begin().await.map_err(translate)?;
        self.upsert_repository_tx(&mut tx, &repository).await?;
        tx.commit().await.map_err(translate)
    }

    pub async fn find_repository(&self, full_name: &str) -> Result<Option<Repository>, String> {
        let json: Option<String> = sqlx::query_scalar(
            "SELECT payload_json FROM repositories WHERE full_name=? COLLATE NOCASE LIMIT 1",
        )
        .bind(full_name)
        .fetch_optional(&self.pool)
        .await
        .map_err(translate)?;
        json.map(|json| serde_json::from_str(&json).map_err(translate))
            .transpose()
    }

    // ------------------------------------------------------------------ preferences

    pub async fn get_preferences(&self) -> Result<UserPreferences, String> {
        let json: Option<String> =
            sqlx::query_scalar("SELECT value_json FROM user_preferences WHERE key='main'")
                .fetch_optional(&self.pool)
                .await
                .map_err(translate)?;
        match json {
            Some(json) => serde_json::from_str(&json)
                .map_err(|_| "Saved preferences are unreadable.".to_string()),
            None => Ok(UserPreferences::default()),
        }
    }

    pub async fn update_preferences(&self, mut preferences: UserPreferences) -> Result<(), String> {
        preferences.normalize()?;
        let json = serde_json::to_string(&preferences).map_err(translate)?;
        let mut tx = self.pool.begin().await.map_err(translate)?;
        sqlx::query("INSERT INTO user_preferences(key, value_json, updated_at) VALUES ('main', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
            .bind(json).bind(timestamp()).execute(&mut *tx).await.map_err(translate)?;
        sqlx::query("DELETE FROM browsing_history WHERE repository_id IN (SELECT repository_id FROM browsing_history ORDER BY viewed_at DESC, repository_id ASC LIMIT -1 OFFSET ?)")
            .bind(preferences.history_limit).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)
    }

    // ------------------------------------------------------------------ HTTP response cache

    fn validate_cache_key(key: &str) -> Result<(), String> {
        // Search qualifiers such as stars:10..100 are valid query values.
        let path = key.split('?').next().unwrap_or_default();
        if key.len() > MAX_CACHE_KEY_LENGTH
            || !path.starts_with('/')
            || path.starts_with("//")
            || path.split('/').any(|segment| matches!(segment, "." | ".."))
            || key.chars().any(char::is_control)
        {
            return Err("Invalid cache key.".into());
        }
        Ok(())
    }

    pub async fn cache_get(&self, key: &str) -> Result<Option<HttpCacheRecord>, String> {
        Self::validate_cache_key(key)?;
        let row: Option<SqliteRow> =
            sqlx::query("SELECT response_json, etag, updated_at FROM http_cache WHERE cache_key=?")
                .bind(key)
                .fetch_optional(&self.pool)
                .await
                .map_err(translate)?;
        row.map(|row| {
            Ok(HttpCacheRecord {
                response_json: row.try_get("response_json").map_err(translate)?,
                etag: row.try_get("etag").map_err(translate)?,
                updated_at: row.try_get("updated_at").map_err(translate)?,
            })
        })
        .transpose()
    }

    /// Stores a validated GitHub response, then prunes least-recently-used entries
    /// until the cache fits the user's configured budget.
    pub async fn cache_put(
        &self,
        key: &str,
        response_json: &str,
        etag: Option<&str>,
    ) -> Result<(), String> {
        let budget = self.get_preferences().await?.cache_budget_bytes();
        self.cache_put_within_budget(key, response_json, etag, budget)
            .await
    }

    /// `cache_put` with an explicit byte budget, so eviction can be tested without writing hundreds of megabytes.
    pub async fn cache_put_within_budget(
        &self,
        key: &str,
        response_json: &str,
        etag: Option<&str>,
        budget: i64,
    ) -> Result<(), String> {
        Self::validate_cache_key(key)?;
        if response_json.len() > MAX_CACHE_ENTRY_BYTES {
            return Ok(());
        }
        let etag = etag.filter(|etag| !etag.is_empty() && etag.len() <= 512);
        let mut tx = self.pool.begin().await.map_err(translate)?;
        sqlx::query("INSERT INTO http_cache(cache_key, response_json, etag, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET response_json=excluded.response_json, etag=excluded.etag, updated_at=excluded.updated_at")
            .bind(key).bind(response_json).bind(etag).bind(timestamp()).execute(&mut *tx).await.map_err(translate)?;
        // Evict strictly as many of the least-recently-used entries as the excess requires,
        // re-measuring after each deletion so a large insertion never empties the cache.
        for _ in 0..MAX_CACHE_EVICTIONS_PER_PUT {
            let total: i64 = sqlx::query_scalar(
                "SELECT COALESCE(SUM(LENGTH(CAST(response_json AS BLOB))), 0) FROM http_cache",
            )
            .fetch_one(&mut *tx)
            .await
            .map_err(translate)?;
            if total <= budget {
                break;
            }
            let removed = sqlx::query("DELETE FROM http_cache WHERE cache_key = (SELECT cache_key FROM http_cache ORDER BY updated_at ASC, cache_key ASC LIMIT 1)")
                .execute(&mut *tx).await.map_err(translate)?.rows_affected();
            if removed == 0 {
                break;
            }
        }
        tx.commit().await.map_err(translate)
    }

    /// Marks an entry as freshly validated (HTTP 304) without rewriting its payload.
    pub async fn cache_touch(&self, key: &str) -> Result<(), String> {
        Self::validate_cache_key(key)?;
        sqlx::query("UPDATE http_cache SET updated_at=? WHERE cache_key=?")
            .bind(timestamp())
            .bind(key)
            .execute(&self.pool)
            .await
            .map_err(translate)?;
        Ok(())
    }

    /// Drops every stored GitHub response. Returns how many were removed.
    pub async fn cache_clear(&self) -> Result<i64, String> {
        let removed = sqlx::query("DELETE FROM http_cache")
            .execute(&self.pool)
            .await
            .map_err(translate)?
            .rows_affected();
        Ok(removed as i64)
    }

    pub async fn cache_stats(&self) -> Result<CacheStats, String> {
        let (entries, bytes): (i64, i64) = sqlx::query_as("SELECT COUNT(*), COALESCE(SUM(LENGTH(CAST(response_json AS BLOB))), 0) FROM http_cache")
            .fetch_one(&self.pool).await.map_err(translate)?;
        Ok(CacheStats { entries, bytes })
    }

    // ------------------------------------------------------------------ AI providers and analysis cache

    pub async fn list_ai_providers(&self) -> Result<Vec<AiProviderConfig>, String> {
        let rows = sqlx::query("SELECT id, kind, name, base_url, model, enabled FROM ai_provider_configs ORDER BY CASE id WHEN 'mock' THEN 0 WHEN 'openai' THEN 1 WHEN 'gemini' THEN 2 WHEN 'claude' THEN 3 ELSE 4 END")
            .fetch_all(&self.pool).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                let id: String = row.try_get("id").map_err(translate)?;
                let secret = if id == "mock" {
                    None
                } else {
                    crate::credentials::get_secret(&self.account(&id))?
                };
                Ok(AiProviderConfig {
                    key_mask: secret.as_deref().map(crate::credentials::mask),
                    key_configured: secret.is_some(),
                    id,
                    kind: row.try_get("kind").map_err(translate)?,
                    name: row.try_get("name").map_err(translate)?,
                    base_url: row.try_get("base_url").map_err(translate)?,
                    model: row.try_get("model").map_err(translate)?,
                    enabled: row.try_get::<i64, _>("enabled").map_err(translate)? != 0,
                })
            })
            .collect()
    }

    pub async fn save_ai_provider(
        &self,
        config: AiProviderConfig,
        api_key: Option<String>,
    ) -> Result<(), String> {
        if config.id != config.kind
            || !["mock", "openai", "gemini", "claude", "custom"].contains(&config.kind.as_str())
        {
            return Err("Unsupported AI provider.".into());
        }
        if config.kind == "mock" {
            return Ok(());
        }
        crate::ai::validate_base_url(&config.base_url, &config.kind)?;
        let model = config.model.trim();
        if model.is_empty() || model.len() > 200 || model.chars().any(char::is_control) {
            return Err("A valid model name is required.".into());
        }
        let key = match api_key {
            Some(key) if key.trim().is_empty() => None,
            Some(key) => Some(key.trim().to_string()),
            None => None,
        };
        if key
            .as_ref()
            .is_some_and(|key| key.len() > 4096 || key.chars().any(char::is_control))
        {
            return Err("Invalid credential format.".into());
        }
        let account = self.account(&config.id);
        let mut tx = self.pool.begin().await.map_err(translate)?;
        let old_url: String =
            sqlx::query_scalar("SELECT base_url FROM ai_provider_configs WHERE id=? AND kind=?")
                .bind(&config.id)
                .bind(&config.kind)
                .fetch_one(&mut *tx)
                .await
                .map_err(translate)?;
        let old_key = crate::credentials::get_secret(&account)?;
        if old_key.is_some()
            && old_url.trim_end_matches('/') != config.base_url.trim().trim_end_matches('/')
        {
            return Err("Delete the saved key before changing its API base URL.".into());
        }
        for secret in old_key.iter().chain(key.iter()) {
            if config.base_url.contains(secret) || model.contains(secret) {
                return Err("Do not put the API key in the model or URL.".into());
            }
        }
        let result = sqlx::query("UPDATE ai_provider_configs SET base_url=?, model=?, enabled=?, updated_at=? WHERE id=? AND kind=?")
            .bind(config.base_url.trim()).bind(model).bind(config.enabled as i64).bind(timestamp()).bind(&config.id).bind(&config.kind)
            .execute(&mut *tx).await.map_err(translate)?;
        if result.rows_affected() == 0 {
            return Err("AI provider not found.".into());
        }
        if let Some(key) = &key {
            crate::credentials::set_secret(&account, key)?;
        }
        if let Err(error) = tx.commit().await {
            if key.is_some() {
                match old_key {
                    Some(old) => crate::credentials::set_secret(&account, &old)?,
                    None => crate::credentials::delete_secret(&account)?,
                }
            }
            return Err(translate(error));
        }
        Ok(())
    }

    /// Removes the stored key and disables the provider; its other settings are kept.
    pub async fn delete_ai_provider(&self, id: &str) -> Result<(), String> {
        if id == "mock" {
            return Ok(());
        }
        if !["openai", "gemini", "claude", "custom"].contains(&id) {
            return Err("Unsupported AI provider.".into());
        }
        crate::credentials::delete_secret(&self.account(id))?;
        sqlx::query("UPDATE ai_provider_configs SET enabled=0, updated_at=? WHERE id=?")
            .bind(timestamp())
            .bind(id)
            .execute(&self.pool)
            .await
            .map_err(translate)?;
        Ok(())
    }

    pub async fn provider_config(&self, id: &str) -> Result<AiProviderConfig, String> {
        self.list_ai_providers()
            .await?
            .into_iter()
            .find(|provider| provider.id == id)
            .ok_or_else(|| "AI provider not found.".to_string())
    }

    pub async fn get_cached_analysis(&self, key: &str) -> Result<Option<AiAnalysis>, String> {
        let json: Option<String> =
            sqlx::query_scalar("SELECT analysis_json FROM ai_analysis_cache WHERE cache_key=?")
                .bind(key)
                .fetch_optional(&self.pool)
                .await
                .map_err(translate)?;
        json.map(|json| {
            serde_json::from_str::<AiAnalysis>(&json)
                .map(|mut analysis| {
                    analysis.cached = true;
                    analysis
                })
                .map_err(translate)
        })
        .transpose()
    }

    pub async fn cache_analysis(
        &self,
        key: &str,
        repository_id: i64,
        provider_id: &str,
        analysis: &AiAnalysis,
    ) -> Result<(), String> {
        let json = serde_json::to_string(analysis).map_err(translate)?;
        sqlx::query("INSERT INTO ai_analysis_cache(cache_key, repository_id, provider_id, analysis_json, generated_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET analysis_json=excluded.analysis_json, generated_at=excluded.generated_at")
            .bind(key).bind(repository_id).bind(provider_id).bind(json).bind(timestamp()).execute(&self.pool).await.map_err(translate)?;
        Ok(())
    }

    /// Drops every disposable record. Anything referenced by a favorite, a collection or
    /// the history is user context and survives. Returns the number of cached responses removed.
    pub async fn clear_caches(&self) -> Result<i64, String> {
        let mut tx = self.pool.begin().await.map_err(translate)?;
        let responses = sqlx::query("DELETE FROM http_cache")
            .execute(&mut *tx)
            .await
            .map_err(translate)?
            .rows_affected() as i64;
        sqlx::query("DELETE FROM ai_analysis_cache")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query(
            r#"DELETE FROM repositories WHERE id NOT IN (SELECT repository_id FROM bookmarks)
            AND id NOT IN (SELECT repository_id FROM collection_items)
            AND id NOT IN (SELECT repository_id FROM browsing_history)"#,
        )
        .execute(&mut *tx)
        .await
        .map_err(translate)?;
        tx.commit().await.map_err(translate)?;
        Ok(responses)
    }

    // ------------------------------------------------------------------ backup and restore

    pub async fn export_backup(&self) -> Result<String, String> {
        let data = BackupData {
            version: 1,
            app: "GitHubNote".into(),
            exported_at: timestamp(),
            bookmarks: self.list_bookmarks("", "recent").await?,
            collections: self.list_collections().await?,
            collection_items: self.list_collection_item_records().await?,
            history: self.list_history().await?,
            preferences: Some(self.get_preferences().await?),
        };
        data.validate()?;
        let json = serde_json::to_string_pretty(&data).map_err(translate)?;
        if json.len() > MAX_BACKUP_BYTES {
            return Err("This library exceeds the 25 MB backup limit.".into());
        }
        Ok(json)
    }

    async fn list_collection_item_records(&self) -> Result<Vec<CollectionItem>, String> {
        let rows = sqlx::query("SELECT collection_id, repository_id, position FROM collection_items ORDER BY collection_id, position").fetch_all(&self.pool).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                Ok(CollectionItem {
                    collection_id: row.try_get("collection_id").map_err(translate)?,
                    repository_id: row.try_get("repository_id").map_err(translate)?,
                    position: row.try_get("position").map_err(translate)?,
                })
            })
            .collect()
    }

    /// Parses and validates a backup without touching the database.
    pub fn preview_backup(json: &str) -> Result<(BackupData, BackupPreview), String> {
        if json.len() > MAX_BACKUP_BYTES {
            return Err("Backup exceeds the 25 MB safety limit.".into());
        }
        let data: BackupData = serde_json::from_str(json)
            .map_err(|_| "This file is not a valid GitHubNote backup.".to_string())?;
        data.validate()?;
        let preview = BackupPreview {
            version: data.version,
            exported_at: data.exported_at.clone(),
            bookmarks: data.bookmarks.len(),
            collections: data.collections.len(),
            history: data.history.len(),
            preferences: data.preferences.is_some(),
            valid: true,
            errors: vec![],
        };
        Ok((data, preview))
    }

    /// Replaces the user's library with the backup in one transaction. If any statement
    /// fails the database is left exactly as it was.
    pub async fn restore_backup(&self, json: &str) -> Result<(), String> {
        let (data, _) = Self::preview_backup(json)?;
        let mut preferences = match data.preferences {
            Some(preferences) => preferences,
            None => self.get_preferences().await?,
        };
        preferences.normalize()?;
        let mut tx = self.pool.begin().await.map_err(translate)?;
        sqlx::query("DELETE FROM collection_items")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query("DELETE FROM collections")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query("DELETE FROM browsing_history")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query("DELETE FROM bookmarks")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query("DELETE FROM repositories")
            .execute(&mut *tx)
            .await
            .map_err(translate)?;

        for mut bookmark in data.bookmarks {
            bookmark.repository.normalize()?;
            self.upsert_repository_tx(&mut tx, &bookmark.repository)
                .await?;
            sqlx::query("INSERT INTO bookmarks(repository_id, note, status, bookmarked_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                .bind(bookmark.repository.id).bind(bookmark.note).bind(bookmark.status)
                .bind(bounded_timestamp(bookmark.bookmarked_at, "bookmarkedAt")?).bind(bounded_timestamp(bookmark.updated_at, "updatedAt")?)
                .execute(&mut *tx).await.map_err(|_| "The backup contains conflicting favorites.".to_string())?;
        }
        for mut entry in data.history {
            entry.repository.normalize()?;
            self.upsert_repository_tx(&mut tx, &entry.repository)
                .await?;
            sqlx::query("INSERT INTO browsing_history(repository_id, viewed_at) VALUES (?, ?)")
                .bind(entry.repository.id)
                .bind(bounded_timestamp(entry.viewed_at, "viewedAt")?)
                .execute(&mut *tx)
                .await
                .map_err(|_| "The backup contains duplicate history entries.".to_string())?;
        }
        for collection in data.collections {
            sqlx::query("INSERT INTO collections(id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                .bind(collection.id).bind(collection.name.trim()).bind(collection.description)
                .bind(bounded_timestamp(collection.created_at, "createdAt")?).bind(bounded_timestamp(collection.updated_at, "updatedAt")?)
                .execute(&mut *tx).await.map_err(|_| "The backup contains conflicting collections.".to_string())?;
        }
        for item in data.collection_items {
            sqlx::query("INSERT INTO collection_items(collection_id, repository_id, position, added_at) VALUES (?, ?, ?, ?)")
                .bind(item.collection_id).bind(item.repository_id).bind(item.position.max(0)).bind(timestamp())
                .execute(&mut *tx).await.map_err(|_| "The backup contains conflicting collection items.".to_string())?;
        }
        let preferences_json = serde_json::to_string(&preferences).map_err(translate)?;
        sqlx::query("INSERT INTO user_preferences(key, value_json, updated_at) VALUES ('main', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at")
            .bind(preferences_json).bind(timestamp()).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)
    }
}

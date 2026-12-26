//! Tauri commands: the only bridge between the webview and the system layer.
//!
//! Every command returns `Result<_, String>` so failures reach the UI as a
//! readable message. Credentials are read here and passed to the AI adapter;
//! they are never part of a response payload except as a masked hint.

use serde_json::Value;
use tauri::State;

use crate::{ai, db::Database, models::*};

/// README content sent to an AI provider is capped well above any real README.
const MAX_README_CHARS: usize = 400_000;

// ------------------------------------------------------------------ favorites and notes

#[tauri::command]
pub async fn list_bookmarks(
    db: State<'_, Database>,
    query: String,
    sort: String,
) -> Result<Vec<Bookmark>, String> {
    db.list_bookmarks(&query, &sort).await
}

#[tauri::command]
pub async fn toggle_bookmark(
    db: State<'_, Database>,
    repository: Repository,
    expected: Option<String>,
) -> Result<bool, String> {
    db.change_bookmark(repository, Some(expected)).await
}

#[tauri::command]
pub async fn save_note(
    db: State<'_, Database>,
    repository: Repository,
    note: String,
    status: String,
) -> Result<(), String> {
    db.save_note(repository, note, status).await
}

#[tauri::command]
pub async fn update_bookmark(
    db: State<'_, Database>,
    full_name: String,
    note: String,
    status: String,
) -> Result<(), String> {
    db.update_bookmark(&full_name, note, status).await
}

// ------------------------------------------------------------------ collections

#[tauri::command]
pub async fn list_collections(db: State<'_, Database>) -> Result<Vec<Collection>, String> {
    db.list_collections().await
}

#[tauri::command]
pub async fn create_collection(
    db: State<'_, Database>,
    name: String,
    description: String,
) -> Result<Collection, String> {
    db.create_collection(&name, &description).await
}

#[tauri::command]
pub async fn update_collection(
    db: State<'_, Database>,
    id: i64,
    name: String,
    description: String,
) -> Result<(), String> {
    db.update_collection(id, &name, &description).await
}

#[tauri::command]
pub async fn delete_collection(db: State<'_, Database>, id: i64) -> Result<(), String> {
    db.delete_collection(id).await
}

#[tauri::command]
pub async fn add_to_collection(
    db: State<'_, Database>,
    collection_id: i64,
    repository: Repository,
) -> Result<(), String> {
    db.add_to_collection(collection_id, repository).await
}

#[tauri::command]
pub async fn remove_from_collection(
    db: State<'_, Database>,
    collection_id: i64,
    repository_id: i64,
) -> Result<(), String> {
    db.remove_from_collection(collection_id, repository_id)
        .await
}

#[tauri::command]
pub async fn list_collection_items(
    db: State<'_, Database>,
    collection_id: i64,
) -> Result<Vec<Bookmark>, String> {
    db.list_collection_items(collection_id).await
}

#[tauri::command]
pub async fn list_memberships(
    db: State<'_, Database>,
    repository_id: i64,
) -> Result<Vec<CollectionMembership>, String> {
    db.list_memberships(repository_id).await
}

#[tauri::command]
pub async fn move_to_collection(
    db: State<'_, Database>,
    repository_id: i64,
    from_id: i64,
    to_id: i64,
) -> Result<(), String> {
    db.move_to_collection(repository_id, from_id, to_id).await
}

#[tauri::command]
pub async fn reorder_collection(
    db: State<'_, Database>,
    collection_id: i64,
    repository_ids: Vec<i64>,
) -> Result<(), String> {
    db.reorder_collection(collection_id, &repository_ids).await
}

// ------------------------------------------------------------------ history

#[tauri::command]
pub async fn record_history(db: State<'_, Database>, repository: Repository) -> Result<(), String> {
    db.record_history(repository).await
}

#[tauri::command]
pub async fn list_history(db: State<'_, Database>) -> Result<Vec<HistoryEntry>, String> {
    db.list_history().await
}

#[tauri::command]
pub async fn clear_history(db: State<'_, Database>) -> Result<(), String> {
    db.clear_history().await
}

#[tauri::command]
pub async fn record_search(
    db: State<'_, Database>,
    query: String,
    filters: Value,
) -> Result<(), String> {
    db.record_search(&query, &filters).await
}

#[tauri::command]
pub async fn list_searches(db: State<'_, Database>) -> Result<Vec<SearchEntry>, String> {
    db.list_searches().await
}

#[tauri::command]
pub async fn clear_searches(db: State<'_, Database>) -> Result<(), String> {
    db.clear_searches().await
}

// ------------------------------------------------------------------ preferences and caches

#[tauri::command]
pub async fn get_preferences(db: State<'_, Database>) -> Result<UserPreferences, String> {
    db.get_preferences().await
}

#[tauri::command]
pub async fn update_preferences(
    db: State<'_, Database>,
    preferences: UserPreferences,
) -> Result<(), String> {
    db.update_preferences(preferences).await
}

#[tauri::command]
pub async fn cache_get(
    db: State<'_, Database>,
    key: String,
) -> Result<Option<HttpCacheRecord>, String> {
    db.cache_get(&key).await
}

#[tauri::command]
pub async fn cache_put(
    db: State<'_, Database>,
    key: String,
    response_json: String,
    etag: Option<String>,
) -> Result<(), String> {
    db.cache_put(&key, &response_json, etag.as_deref()).await
}

#[tauri::command]
pub async fn cache_touch(db: State<'_, Database>, key: String) -> Result<(), String> {
    db.cache_touch(&key).await
}

#[tauri::command]
pub async fn cache_clear(db: State<'_, Database>) -> Result<i64, String> {
    db.cache_clear().await
}

#[tauri::command]
pub async fn cache_stats(db: State<'_, Database>) -> Result<CacheStats, String> {
    db.cache_stats().await
}

/// Removes disposable data only. Favorites, notes, collections, history and preferences survive.
#[tauri::command]
pub async fn clear_caches(db: State<'_, Database>) -> Result<i64, String> {
    db.clear_caches().await
}

// ------------------------------------------------------------------ AI providers

#[tauri::command]
pub async fn list_ai_providers(db: State<'_, Database>) -> Result<Vec<AiProviderConfig>, String> {
    db.list_ai_providers().await
}

#[tauri::command]
pub async fn save_ai_provider(
    db: State<'_, Database>,
    config: AiProviderConfig,
    api_key: Option<String>,
) -> Result<(), String> {
    db.save_ai_provider(config, api_key).await
}

#[tauri::command]
pub async fn delete_ai_provider(db: State<'_, Database>, id: String) -> Result<(), String> {
    db.delete_ai_provider(&id).await
}

/// Sends one minimal request so the user can confirm endpoint and key before relying on them.
#[tauri::command]
pub async fn test_ai_provider(db: State<'_, Database>, id: String) -> Result<bool, String> {
    ai::test_provider(&db, &id).await
}

#[tauri::command]
pub async fn analyze_repository(
    db: State<'_, Database>,
    repository: Repository,
    readme: Option<String>,
    provider_id: String,
) -> Result<AiAnalysis, String> {
    let readme: Option<String> =
        readme.map(|readme| readme.chars().take(MAX_README_CHARS).collect());
    ai::analyze(&db, repository, readme, &provider_id).await
}

// ------------------------------------------------------------------ backup and restore

#[tauri::command]
pub async fn export_backup(db: State<'_, Database>) -> Result<String, String> {
    db.export_backup().await
}

#[tauri::command]
pub fn preview_backup(json: String) -> Result<BackupPreview, String> {
    Database::preview_backup(&json).map(|(_, preview)| preview)
}

#[tauri::command]
pub async fn restore_backup(db: State<'_, Database>, json: String) -> Result<(), String> {
    db.restore_backup(&json).await
}

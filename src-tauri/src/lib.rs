//! GitHubNote desktop entry point.
//!
//! Startup order matters for data safety: the database is opened and migrated
//! before any command can run, and a migration failure aborts startup with a
//! clear message instead of silently resetting user data.

mod commands;
// Public so integration tests under `src-tauri/tests` can exercise the real
// database and adapters directly; the binary itself only calls `run`.
pub mod ai;
pub mod credentials;
pub mod db;
pub mod library;
pub mod models;

use tauri::Manager;

use crate::db::Database;

/// `%LOCALAPPDATA%\\com.githubnote.app` — the platform-standard per-user location.
/// Keeping everything under the bundle identifier means the installer's
/// "delete application data" option covers the database and WebView2 cache together,
/// while a normal uninstall leaves user data in place.
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let profile = std::env::args_os().skip(1).find_map(|arg| {
                arg.to_string_lossy()
                    .strip_prefix("--profile=")
                    .map(str::to_owned)
            });
            let mut root = app.path().app_local_data_dir()?;
            if let Some(name) = &profile {
                db::validate_profile(name)?;
                root = root.join("profiles").join(format!("library-{name}"));
            }
            let path = root.join("githubnote.db");
            let mut database =
                tauri::async_runtime::block_on(Database::connect(&path)).map_err(|error| {
                    format!(
                        "GitHubNote could not open its local database ({}): {error}",
                        path.display()
                    )
                })?;
            if let Some(name) = profile {
                database = database.with_profile(&name)?;
            }
            app.manage(database);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_bookmarks,
            commands::toggle_bookmark,
            commands::save_note,
            commands::update_bookmark,
            commands::list_collections,
            commands::create_collection,
            commands::update_collection,
            commands::delete_collection,
            commands::add_to_collection,
            commands::remove_from_collection,
            commands::list_collection_items,
            commands::list_memberships,
            commands::move_to_collection,
            commands::reorder_collection,
            commands::record_history,
            commands::list_history,
            commands::clear_history,
            commands::record_search,
            commands::list_searches,
            commands::clear_searches,
            commands::get_preferences,
            commands::update_preferences,
            commands::cache_get,
            commands::cache_put,
            commands::cache_touch,
            commands::cache_clear,
            commands::cache_stats,
            commands::clear_caches,
            commands::list_ai_providers,
            commands::save_ai_provider,
            commands::delete_ai_provider,
            commands::test_ai_provider,
            commands::analyze_repository,
            commands::export_backup,
            commands::preview_backup,
            commands::restore_backup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitHubNote");
}

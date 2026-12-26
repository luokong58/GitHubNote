//! SQLite integration tests.
//!
//! Every test opens its own throwaway database under a temporary directory, so the
//! suite never reads or writes the user's real library. These tests verify the
//! behaviour the product promises: restart persistence, transactional restores,
//! cache eviction that respects the configured budget, and the invariant that
//! deleting a collection never deletes a favorite.

use std::path::PathBuf;

use githubnote_lib::{ai, db::Database, models::*};
use serde_json::json;

fn repository(id: i64) -> Repository {
    Repository {
        id,
        name: format!("project-{id}"),
        full_name: format!("owner-{id}/project-{id}"),
        owner: format!("owner-{id}"),
        owner_avatar_url: format!("https://avatars.githubusercontent.com/u/{id}"),
        description: format!("A test repository number {id}"),
        html_url: format!("https://github.com/owner-{id}/project-{id}"),
        homepage: None,
        language: Some("Rust".into()),
        topics: vec!["sqlite".into(), "local-first".into()],
        stars: 1_000 + id,
        forks: 10 + id,
        watchers: 5,
        open_issues: 1,
        license: Some("MIT".into()),
        created_at: "2024-01-01T00:00:00Z".into(),
        updated_at: "2025-06-01T00:00:00Z".into(),
        pushed_at: "2025-06-01T00:00:00Z".into(),
        default_branch: "main".into(),
        size: 2_048,
    }
}

struct TempDatabase {
    _directory: tempfile::TempDir,
    path: PathBuf,
}

impl TempDatabase {
    fn new(tag: &str) -> Self {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("中文 资料").join(format!("{tag}.db"));
        Self {
            _directory: directory,
            path,
        }
    }

    async fn open(&self) -> Database {
        let profile = format!(
            "test-{}-{}",
            std::process::id(),
            self.path.file_stem().unwrap().to_string_lossy()
        );
        Database::connect(&self.path)
            .await
            .expect("database connection")
            .with_profile(&profile)
            .unwrap()
    }
}

#[tokio::test]
async fn migrations_apply_once_and_survive_reopen() {
    let temp = TempDatabase::new("migrations");
    let db = temp.open().await;
    assert_eq!(db.schema_versions().await.unwrap(), vec![1]);
    assert!(db.clone().with_profile("../escape").is_err());
    let foreign_keys: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(foreign_keys, 1);
    // Seeded provider catalogue exists on a brand-new database.
    let providers = db.list_ai_providers().await.unwrap();
    assert_eq!(providers.len(), 5);
    assert!(providers
        .iter()
        .any(|provider| provider.id == "mock" && provider.enabled));
    drop(db);
    let reopened = temp.open().await;
    assert_eq!(reopened.schema_versions().await.unwrap(), vec![1]);
    let tables: Vec<String> = sqlx::query_scalar(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .fetch_all(reopened.pool())
    .await
    .unwrap();
    for expected in [
        "bookmarks",
        "browsing_history",
        "collections",
        "collection_items",
        "repositories",
        "schema_migrations",
        "search_history",
        "user_preferences",
        "ai_analysis_cache",
        "ai_provider_configs",
        "http_cache",
    ] {
        assert!(
            tables.iter().any(|table| table == expected),
            "missing table {expected}"
        );
    }
}

#[tokio::test]
async fn favorites_notes_collections_and_history_survive_restart_and_cache_clear() {
    let temp = TempDatabase::new("library");
    let db = temp.open().await;
    assert!(db.toggle_bookmark(repository(1)).await.unwrap());
    db.update_bookmark(
        "owner-1/project-1",
        "Remember WAL mode".into(),
        "learning".into(),
    )
    .await
    .unwrap();
    let collection = db
        .create_collection("Databases", "Learning path")
        .await
        .unwrap();
    db.add_to_collection(collection.id, repository(1))
        .await
        .unwrap();
    db.record_history(repository(1)).await.unwrap();
    let cleared = db.clear_caches().await.unwrap();
    assert_eq!(cleared, 0);
    drop(db);

    let reopened = temp.open().await;
    let bookmarks = reopened.list_bookmarks("", "recent").await.unwrap();
    assert_eq!(bookmarks.len(), 1);
    assert_eq!(bookmarks[0].note, "Remember WAL mode");
    assert_eq!(bookmarks[0].status, "learning");

    // Deleting the collection keeps the favorite, its note and the history entry.
    reopened.delete_collection(collection.id).await.unwrap();
    assert_eq!(reopened.list_collections().await.unwrap().len(), 0);
    assert_eq!(
        reopened.list_bookmarks("", "recent").await.unwrap()[0].note,
        "Remember WAL mode"
    );
    assert_eq!(reopened.list_history().await.unwrap().len(), 1);
}

#[tokio::test]
async fn removing_a_favorite_drops_its_memberships_but_never_other_notes() {
    let temp = TempDatabase::new("membership");
    let db = temp.open().await;
    db.toggle_bookmark(repository(1)).await.unwrap();
    db.toggle_bookmark(repository(2)).await.unwrap();
    db.update_bookmark("owner-2/project-2", "keep me".into(), "completed".into())
        .await
        .unwrap();
    let collection = db.create_collection("Reading list", "").await.unwrap();
    db.add_to_collection(collection.id, repository(1))
        .await
        .unwrap();
    db.add_to_collection(collection.id, repository(2))
        .await
        .unwrap();
    assert_eq!(
        db.list_memberships(1).await.unwrap()[0].collection_name,
        "Reading list"
    );

    // Turning the favorite off removes it from every collection.
    assert!(!db.toggle_bookmark(repository(1)).await.unwrap());
    assert!(db.list_memberships(1).await.unwrap().is_empty());
    assert_eq!(
        db.list_collection_items(collection.id).await.unwrap().len(),
        1
    );
    assert!(db
        .list_bookmarks("", "recent")
        .await
        .unwrap()
        .iter()
        .all(|bookmark| bookmark.repository.id == 2));
    assert_eq!(
        db.list_bookmarks("", "recent").await.unwrap()[0].note,
        "keep me"
    );
}

#[tokio::test]
async fn save_note_is_atomic_and_stale_removal_cannot_destroy_a_new_note() {
    let db = Database::open_in_memory().await.unwrap();
    assert!(db
        .save_note(repository(1), "bad".into(), "invalid".into())
        .await
        .is_err());
    assert!(db.list_bookmarks("", "recent").await.unwrap().is_empty());
    db.save_note(repository(1), "first".into(), "learning".into())
        .await
        .unwrap();
    let original = db.list_bookmarks("", "recent").await.unwrap().remove(0);
    db.save_note(repository(1), "second".into(), "completed".into())
        .await
        .unwrap();
    assert!(db.change_bookmark(repository(1), Some(None)).await.is_err());
    assert!(db
        .change_bookmark(repository(1), Some(Some(original.updated_at)))
        .await
        .is_err());
    let new = db.list_bookmarks("", "recent").await.unwrap().remove(0);
    assert_eq!(new.note, "second");
    assert_eq!(original.bookmarked_at, new.bookmarked_at);
    assert!(!db
        .change_bookmark(repository(1), Some(Some(new.updated_at)))
        .await
        .unwrap());
}

#[tokio::test]
async fn collection_ordering_is_dense_and_validated() {
    let temp = TempDatabase::new("ordering");
    let db = temp.open().await;
    let first = db.create_collection("A", "").await.unwrap();
    let second = db.create_collection("B", "").await.unwrap();
    for id in 1..=4 {
        db.add_to_collection(first.id, repository(id))
            .await
            .unwrap();
    }
    async fn item_ids(db: &Database, collection_id: i64) -> Vec<i64> {
        db.list_collection_items(collection_id)
            .await
            .unwrap()
            .into_iter()
            .map(|bookmark| bookmark.repository.id)
            .collect()
    }
    assert_eq!(item_ids(&db, first.id).await, vec![1, 2, 3, 4]);

    db.reorder_collection(first.id, &[4, 2, 1, 3])
        .await
        .unwrap();
    assert_eq!(item_ids(&db, first.id).await, vec![4, 2, 1, 3]);

    // An order that drops or adds a project is rejected wholesale.
    assert!(db.reorder_collection(first.id, &[4, 2, 1]).await.is_err());
    assert!(db
        .reorder_collection(first.id, &[4, 2, 1, 3, 9])
        .await
        .is_err());
    assert_eq!(item_ids(&db, first.id).await, vec![4, 2, 1, 3]);

    // Removing an item re-indexes the rest so positions stay dense.
    db.remove_from_collection(first.id, 2).await.unwrap();
    assert_eq!(item_ids(&db, first.id).await, vec![4, 1, 3]);
    let positions: Vec<i64> = sqlx::query_scalar(
        "SELECT position FROM collection_items WHERE collection_id=? ORDER BY position",
    )
    .bind(first.id)
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(positions, vec![0, 1, 2]);

    db.move_to_collection(4, first.id, second.id).await.unwrap();
    assert_eq!(item_ids(&db, first.id).await, vec![1, 3]);
    assert_eq!(item_ids(&db, second.id).await, vec![4]);
    assert!(db.move_to_collection(3, first.id, 9_999).await.is_err());
    assert_eq!(item_ids(&db, first.id).await, vec![1, 3]);
}

#[tokio::test]
async fn history_is_limited_newest_first_and_search_history_dedupes() {
    let temp = TempDatabase::new("history");
    let db = temp.open().await;
    let preferences = UserPreferences {
        history_limit: 2,
        ..Default::default()
    };
    db.update_preferences(preferences).await.unwrap();
    for id in 1..=3 {
        db.record_history(repository(id)).await.unwrap();
    }
    let history = db.list_history().await.unwrap();
    assert_eq!(
        history
            .iter()
            .map(|entry| entry.repository.id)
            .collect::<Vec<_>>(),
        vec![3, 2]
    );
    db.record_history(repository(1)).await.unwrap();
    assert_eq!(db.list_history().await.unwrap()[0].repository.id, 1);
    let mut reduced = db.get_preferences().await.unwrap();
    reduced.history_limit = 1;
    db.update_preferences(reduced).await.unwrap();
    assert_eq!(db.list_history().await.unwrap().len(), 1);
    assert_eq!(db.list_history().await.unwrap()[0].repository.id, 1);
    db.clear_history().await.unwrap();
    assert!(db.list_history().await.unwrap().is_empty());

    db.record_search("local first", &json!({"language": "Rust"}))
        .await
        .unwrap();
    db.record_search("agents", &json!({})).await.unwrap();
    db.record_search("local first", &json!({"language": "Rust"}))
        .await
        .unwrap();
    let searches = db.list_searches().await.unwrap();
    assert_eq!(searches.len(), 2);
    assert_eq!(searches[0].query, "local first");
    assert_eq!(searches[0].filters["language"], "Rust");
    db.clear_searches().await.unwrap();
    assert!(db.list_searches().await.unwrap().is_empty());
}

#[tokio::test]
async fn desktop_cache_round_trips_star_ranges_but_refuses_traversal() {
    let temp = TempDatabase::new("ranges");
    let db = temp.open().await;
    let path = "/search/repositories?q=stars%3A91..123&page=1";
    db.cache_put(path, "{}", None).await.unwrap();
    assert_eq!(
        temp.open()
            .await
            .cache_get(path)
            .await
            .unwrap()
            .unwrap()
            .response_json,
        "{}"
    );
    assert!(db.cache_get("/repos/../user").await.is_err());
    assert_eq!(db.clear_caches().await.unwrap(), 1);
}

#[tokio::test]
async fn http_cache_evicts_least_recently_used_entries_to_honor_the_budget() {
    let temp = TempDatabase::new("cache");
    let db = temp.open().await;
    let entry = "x".repeat(1_000);
    for index in 0..5 {
        db.cache_put_within_budget(&format!("/page-{index}"), &entry, Some("\"etag\""), 2_500)
            .await
            .unwrap();
    }
    let stats = db.cache_stats().await.unwrap();
    assert!(
        stats.bytes <= 2_500,
        "cache exceeded its budget: {} bytes",
        stats.bytes
    );
    assert_eq!(stats.entries, 2);
    // The newest two survive; the oldest were evicted first.
    assert!(db.cache_get("/page-0").await.unwrap().is_none());
    assert!(db.cache_get("/page-4").await.unwrap().is_some());
    assert_eq!(
        db.cache_get("/page-4")
            .await
            .unwrap()
            .unwrap()
            .etag
            .as_deref(),
        Some("\"etag\"")
    );

    // A 304 touch refreshes recency, so a touched entry outlives a newer-but-stale one.
    db.cache_touch("/page-3").await.unwrap();
    db.cache_put_within_budget("/page-9", &entry, None, 2_500)
        .await
        .unwrap();
    assert!(db.cache_get("/page-4").await.unwrap().is_none());
    assert!(db.cache_get("/page-3").await.unwrap().is_some());

    assert!(db.cache_put("not-a-path", &entry, None).await.is_err());
    assert!(db.cache_get("../../etc/passwd").await.is_err());
    assert_eq!(db.cache_clear().await.unwrap(), 2);
    assert_eq!(db.cache_stats().await.unwrap().entries, 0);
}

#[tokio::test]
async fn backup_round_trip_restores_the_whole_library() {
    let temp = TempDatabase::new("backup");
    let db = temp.open().await;
    db.toggle_bookmark(repository(1)).await.unwrap();
    db.update_bookmark(
        "owner-1/project-1",
        "Private note".into(),
        "completed".into(),
    )
    .await
    .unwrap();
    let collection = db.create_collection("Ideas", "").await.unwrap();
    db.add_to_collection(collection.id, repository(1))
        .await
        .unwrap();
    db.record_history(repository(7)).await.unwrap();
    let backup = db.export_backup().await.unwrap();

    // API keys never appear in a backup, by construction: they are not in the database at all.
    assert!(!backup.contains("apiKey"));
    assert!(!backup.contains("api_key"));

    db.update_bookmark(
        "owner-1/project-1",
        "Changed afterwards".into(),
        "learning".into(),
    )
    .await
    .unwrap();
    db.delete_collection(collection.id).await.unwrap();
    let (_, preview) = Database::preview_backup(&backup).unwrap();
    assert_eq!(preview.bookmarks, 1);
    assert_eq!(preview.collections, 1);
    assert_eq!(preview.history, 1);
    db.restore_backup(&backup).await.unwrap();

    let restored = db.list_bookmarks("", "recent").await.unwrap();
    assert_eq!(restored[0].note, "Private note");
    assert_eq!(restored[0].status, "completed");
    assert_eq!(
        db.list_collection_items(collection.id).await.unwrap().len(),
        1
    );
    assert_eq!(db.list_history().await.unwrap().len(), 1);
}

#[tokio::test]
async fn invalid_backups_are_rejected_and_a_failed_restore_changes_nothing() {
    let temp = TempDatabase::new("restore");
    let db = temp.open().await;
    db.toggle_bookmark(repository(1)).await.unwrap();
    db.update_bookmark("owner-1/project-1", "Keep".into(), "to_learn".to_string())
        .await
        .unwrap();

    assert!(Database::preview_backup("not json").is_err());
    assert!(Database::preview_backup(r#"{"version":2,"app":"GitHubNote"}"#).is_err());
    assert!(db
        .restore_backup(r#"{"version":2,"app":"GitHubNote"}"#)
        .await
        .is_err());

    // Structurally valid envelope, but a collection item points at a repository that is not a favorite.
    let orphan = json!({
        "version": 1, "app": "GitHubNote", "exportedAt": "2026-01-01T00:00:00Z",
        "bookmarks": [], "collections": [{"id": 1, "name": "x", "description": "", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z", "itemCount": 1}],
        "collectionItems": [{"collectionId": 1, "repositoryId": 42, "position": 0}], "history": [], "preferences": null
    });
    assert!(db.restore_backup(&orphan.to_string()).await.is_err());
    assert_eq!(
        db.list_bookmarks("", "recent").await.unwrap()[0].note,
        "Keep"
    );

    // Two favorites claiming the same repository name with different ids collide on the unique index:
    // validation now detects it before a write, leaving the library untouched.
    let mut twin = repository(5);
    twin.full_name = "owner-1/project-1".into();
    let collision = json!({
        "version": 1, "app": "GitHubNote", "exportedAt": "2026-01-01T00:00:00Z",
        "bookmarks": [
            {"repository": repository(1), "note": "a", "status": "to_learn", "bookmarkedAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"},
            {"repository": twin, "note": "b", "status": "to_learn", "bookmarkedAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z"}
        ],
        "collections": [], "collectionItems": [], "history": [], "preferences": null
    });
    assert!(Database::preview_backup(&collision.to_string()).is_err());
    assert!(db.restore_backup(&collision.to_string()).await.is_err());
    // Independently force a real SQLite error after destructive statements inside the transaction.
    let valid = db.export_backup().await.unwrap();
    let mut bad: serde_json::Value = serde_json::from_str(&valid).unwrap();
    bad["history"] = json!([{"repository": repository(1), "viewedAt":"invalid"}]);
    assert!(Database::preview_backup(&bad.to_string()).is_err());
    sqlx::query("CREATE TRIGGER simulate_failure BEFORE INSERT ON bookmarks BEGIN SELECT RAISE(ABORT,'test rollback'); END")
        .execute(db.pool()).await.unwrap();
    assert!(db.restore_backup(&valid).await.is_err());
    assert_eq!(db.list_bookmarks("", "recent").await.unwrap().len(), 1);
    assert_eq!(
        db.list_bookmarks("", "recent").await.unwrap()[0].note,
        "Keep"
    );
}

#[tokio::test]
async fn invalid_repositories_and_fields_are_rejected_before_any_write() {
    let temp = TempDatabase::new("validation");
    let db = temp.open().await;
    let mut forged = repository(1);
    forged.html_url = "javascript:alert(1)".into();
    assert!(db.toggle_bookmark(forged).await.is_err());
    assert!(db.list_bookmarks("", "recent").await.unwrap().is_empty());

    db.toggle_bookmark(repository(2)).await.unwrap();
    assert!(db
        .update_bookmark("owner-2/project-2", "n".repeat(50_001), "learning".into())
        .await
        .is_err());
    assert!(db
        .update_bookmark("owner-2/project-2", "fine".into(), "done".into())
        .await
        .is_err());
    assert!(db
        .update_bookmark("owner-9/project-9", "fine".into(), "learning".into())
        .await
        .is_err());
    assert!(db.create_collection("   ", "").await.is_err());
    assert!(db.add_to_collection(999, repository(3)).await.is_err());
    // The rejected add must not have created a favorite as a side effect.
    assert_eq!(db.list_bookmarks("", "recent").await.unwrap().len(), 1);

    // Search text matches literally, including SQL LIKE wildcards.
    db.update_bookmark(
        "owner-2/project-2",
        "100% done _final_".into(),
        "learning".into(),
    )
    .await
    .unwrap();
    assert_eq!(db.list_bookmarks("100%", "recent").await.unwrap().len(), 1);
    assert_eq!(
        db.list_bookmarks("_final_", "recent").await.unwrap().len(),
        1
    );
    assert_eq!(db.list_bookmarks("%%", "recent").await.unwrap().len(), 0);
    assert_eq!(
        db.list_bookmarks("zzz-no-match", "recent")
            .await
            .unwrap()
            .len(),
        0
    );
}

#[tokio::test]
async fn mock_ai_analysis_round_trips_through_the_analysis_cache() {
    let temp = TempDatabase::new("mock-ai");
    let db = temp.open().await;
    let analysis = ai::analyze(&db, repository(3), Some("# Readme".into()), "mock")
        .await
        .unwrap();
    assert!(!analysis.cached);
    assert!(analysis.risks.iter().any(|risk| risk.contains("Mock")));
    assert!(analysis
        .installation
        .iter()
        .any(|step| step.contains("never executes")));
    let again = ai::analyze(&db, repository(3), Some("# Readme".into()), "mock")
        .await
        .unwrap();
    assert!(again.cached);
    assert!(ai::test_provider(&db, "mock").await.unwrap());
    // A real provider without a saved key fails clearly instead of pretending.
    assert!(ai::test_provider(&db, "openai")
        .await
        .unwrap_err()
        .contains("API key"));
    db.clear_caches().await.unwrap();
    let after_clear = ai::analyze(&db, repository(3), Some("# Readme".into()), "mock")
        .await
        .unwrap();
    assert!(!after_clear.cached);
}

#[tokio::test]
async fn provider_settings_persist_without_a_key_and_secrets_stay_out_of_sqlite() {
    let temp = TempDatabase::new("providers");
    let db = temp.open().await;
    let mut config = db.provider_config("openai").await.unwrap();
    config.base_url = "https://api.openai.com/v1".into();
    config.model = "gpt-4.1-mini".into();
    config.enabled = true;
    db.save_ai_provider(config.clone(), None).await.unwrap();
    let saved = db.provider_config("openai").await.unwrap();
    assert!(saved.enabled);
    assert!(!saved.key_configured);
    assert_eq!(saved.key_mask, None);

    // Secrets live in Windows Credential Manager only. Use a throwaway account for this
    // test run so a developer's real GitHubNote key is never touched, then remove it.
    let account = format!("zcode-test-{}", std::process::id());
    let secret = format!("zcode-test-secret-{}", std::process::id());
    let mut wrong = config.clone();
    wrong.kind = "custom".into();
    assert!(db
        .save_ai_provider(wrong, Some(secret.clone()))
        .await
        .is_err());
    db.save_ai_provider(config.clone(), Some(secret.clone()))
        .await
        .unwrap();
    let masked_provider = db.provider_config("openai").await.unwrap();
    assert!(masked_provider.key_configured);
    assert!(!serde_json::to_string(&masked_provider)
        .unwrap()
        .contains(&secret));
    assert!(!db.export_backup().await.unwrap().contains(&secret));
    let mut changed = config.clone();
    changed.base_url = "https://example.com/v1".into();
    assert!(db.save_ai_provider(changed, None).await.is_err());
    db.delete_ai_provider("openai").await.unwrap();
    assert!(!db.provider_config("openai").await.unwrap().key_configured);
    githubnote_lib::credentials::set_secret(&account, &secret).unwrap();
    assert_eq!(
        githubnote_lib::credentials::get_secret(&account)
            .unwrap()
            .as_deref(),
        Some(secret.as_str())
    );
    let masked = githubnote_lib::credentials::mask(&secret);
    assert!(masked.ends_with(&secret[secret.len() - 4..]));
    assert!(!masked.contains(&secret[4..secret.len() - 4]));
    for suffix in ["", "-wal", "-shm"] {
        let mut path = temp.path.clone().into_os_string();
        path.push(suffix);
        if let Ok(bytes) = std::fs::read(&path) {
            assert!(
                !bytes
                    .windows(secret.len())
                    .any(|window| window == secret.as_bytes()),
                "{suffix} contained the secret"
            );
        }
    }
    githubnote_lib::credentials::delete_secret(&account).unwrap();
    assert_eq!(
        githubnote_lib::credentials::get_secret(&account).unwrap(),
        None
    );
    githubnote_lib::credentials::delete_secret(&account).unwrap();

    config.model = "  ".into();
    assert!(db.save_ai_provider(config, None).await.is_err());
    config = db.provider_config("openai").await.unwrap();
    config.base_url = "http://insecure.example/v1".into();
    assert!(db.save_ai_provider(config, None).await.is_err());
}

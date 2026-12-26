//! User library: favorites, notes, collections, browsing history and search history.
//!
//! Invariants enforced here (and by foreign keys):
//! - A collection only ever contains repositories that are also favorites.
//! - Removing a favorite removes its collection memberships, never the reverse.
//! - Deleting a collection never deletes a favorite or a note.

use sqlx::{Row, Sqlite, Transaction};

use crate::{
    db::{timestamp, translate, Database},
    models::*,
};

const LEARNING_STATUSES: [&str; 3] = ["to_learn", "learning", "completed"];
const MAX_NOTE_CHARS: usize = 50_000;
const MAX_COLLECTION_NAME_CHARS: usize = 80;
const MAX_COLLECTION_DESCRIPTION_CHARS: usize = 300;
const MAX_SEARCH_QUERY_CHARS: usize = 500;

/// Escapes LIKE wildcards so user input is matched literally.
fn like_pattern(query: &str) -> String {
    let escaped: String = query
        .chars()
        .flat_map(|c| match c {
            '\\' | '%' | '_' => vec!['\\', c],
            other => vec![other],
        })
        .collect();
    format!("%{escaped}%")
}

fn validate_note(note: &str, status: &str) -> Result<(), String> {
    if note.chars().count() > MAX_NOTE_CHARS {
        return Err("Notes cannot exceed 50,000 characters.".into());
    }
    if !LEARNING_STATUSES.contains(&status) {
        return Err("Invalid learning status.".into());
    }
    Ok(())
}

fn validate_collection_fields(name: &str, description: &str) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_COLLECTION_NAME_CHARS {
        return Err("Collection name must be 1–80 characters.".into());
    }
    if description.chars().count() > MAX_COLLECTION_DESCRIPTION_CHARS {
        return Err("Collection description cannot exceed 300 characters.".into());
    }
    Ok(name.to_string())
}

fn bookmark_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<Bookmark, String> {
    Ok(Bookmark {
        repository: Database::repository_from_row(row)?,
        note: row.try_get("note").map_err(translate)?,
        status: row.try_get("status").map_err(translate)?,
        bookmarked_at: row.try_get("bookmarked_at").map_err(translate)?,
        updated_at: row.try_get("updated_at").map_err(translate)?,
    })
}

/// Re-indexes a collection's items to 0..n in their stored order so positions stay dense.
async fn normalize_positions(
    tx: &mut Transaction<'_, Sqlite>,
    collection_id: i64,
) -> Result<(), String> {
    let ids: Vec<i64> = sqlx::query_scalar("SELECT repository_id FROM collection_items WHERE collection_id=? ORDER BY position, added_at, repository_id")
        .bind(collection_id).fetch_all(&mut **tx).await.map_err(translate)?;
    for (position, repository_id) in ids.into_iter().enumerate() {
        sqlx::query(
            "UPDATE collection_items SET position=? WHERE collection_id=? AND repository_id=?",
        )
        .bind(position as i64)
        .bind(collection_id)
        .bind(repository_id)
        .execute(&mut **tx)
        .await
        .map_err(translate)?;
    }
    sqlx::query("UPDATE collections SET updated_at=? WHERE id=?")
        .bind(timestamp())
        .bind(collection_id)
        .execute(&mut **tx)
        .await
        .map_err(translate)?;
    Ok(())
}

impl Database {
    // ------------------------------------------------------------------ favorites and notes

    pub async fn list_bookmarks(&self, query: &str, sort: &str) -> Result<Vec<Bookmark>, String> {
        // SQL must stay a literal (sqlx refuses dynamic statements), so each sort order is its own query.
        macro_rules! bookmarks {
            ($order:literal, $needle:expr, $like:expr) => {
                sqlx::query(concat!(
                    "SELECT r.payload_json, b.note, b.status, b.bookmarked_at, b.updated_at
                     FROM bookmarks b JOIN repositories r ON r.id = b.repository_id
                     WHERE (? = '' OR r.full_name LIKE ? ESCAPE '\\' OR r.description LIKE ? ESCAPE '\\'
                            OR r.topics_json LIKE ? ESCAPE '\\' OR b.note LIKE ? ESCAPE '\\')
                     ORDER BY ",
                    $order
                ))
                .bind($needle).bind($like).bind($like).bind($like).bind($like)
                .fetch_all(self.pool()).await.map_err(translate)?
            };
        }
        let pattern = like_pattern(query.trim());
        let trimmed = query.trim();
        let rows = if sort == "stars" {
            bookmarks!(
                "r.stars DESC, b.bookmarked_at DESC, r.id ASC",
                trimmed,
                &pattern
            )
        } else {
            bookmarks!("b.bookmarked_at DESC, r.id ASC", trimmed, &pattern)
        };
        rows.iter().map(bookmark_from_row).collect()
    }

    /// Adds the repository to favorites and returns `true`, or removes it and returns `false`.
    pub async fn toggle_bookmark(&self, repository: Repository) -> Result<bool, String> {
        self.change_bookmark(repository, None).await
    }

    // An IPC caller may only remove the specific revision the reader saw.
    pub async fn change_bookmark(
        &self,
        mut repository: Repository,
        expected: Option<Option<String>>,
    ) -> Result<bool, String> {
        repository.normalize()?;
        let mut tx = self.pool().begin().await.map_err(translate)?;
        self.upsert_repository_tx(&mut tx, &repository).await?;
        let saved: Option<String> =
            sqlx::query_scalar("SELECT updated_at FROM bookmarks WHERE repository_id=?")
                .bind(repository.id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(translate)?;
        if expected.is_some_and(|version| version != saved) {
            return Err("This favorite changed. Review it before trying again.".into());
        }
        if saved.is_some() {
            let affected: Vec<i64> = sqlx::query_scalar(
                "SELECT collection_id FROM collection_items WHERE repository_id=?",
            )
            .bind(repository.id)
            .fetch_all(&mut *tx)
            .await
            .map_err(translate)?;
            sqlx::query("DELETE FROM collection_items WHERE repository_id=?")
                .bind(repository.id)
                .execute(&mut *tx)
                .await
                .map_err(translate)?;
            for id in affected {
                normalize_positions(&mut tx, id).await?;
            }
            sqlx::query("DELETE FROM bookmarks WHERE repository_id=?")
                .bind(repository.id)
                .execute(&mut *tx)
                .await
                .map_err(translate)?;
            tx.commit().await.map_err(translate)?;
            return Ok(false);
        }
        let now = timestamp();
        sqlx::query("INSERT INTO bookmarks(repository_id, note, status, bookmarked_at, updated_at) VALUES (?, '', 'to_learn', ?, ?)")
            .bind(repository.id).bind(&now).bind(now).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)?;
        Ok(true)
    }

    pub async fn save_note(
        &self,
        mut repository: Repository,
        note: String,
        status: String,
    ) -> Result<(), String> {
        validate_note(&note, &status)?;
        repository.normalize()?;
        let mut tx = self.pool().begin().await.map_err(translate)?;
        self.upsert_repository_tx(&mut tx, &repository).await?;
        let now = timestamp();
        sqlx::query("INSERT INTO bookmarks(repository_id,note,status,bookmarked_at,updated_at) VALUES(?,?,?,?,?)
            ON CONFLICT(repository_id) DO UPDATE SET note=excluded.note,status=excluded.status,updated_at=excluded.updated_at")
            .bind(repository.id).bind(note).bind(status).bind(&now).bind(&now).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)
    }

    pub async fn update_bookmark(
        &self,
        full_name: &str,
        note: String,
        status: String,
    ) -> Result<(), String> {
        validate_note(&note, &status)?;
        let result = sqlx::query("UPDATE bookmarks SET note=?, status=?, updated_at=? WHERE repository_id=(SELECT id FROM repositories WHERE full_name=? COLLATE NOCASE LIMIT 1)")
            .bind(note).bind(status).bind(timestamp()).bind(full_name.trim())
            .execute(self.pool()).await.map_err(translate)?;
        if result.rows_affected() == 0 {
            return Err("Bookmark this repository before adding notes.".into());
        }
        Ok(())
    }

    // ------------------------------------------------------------------ collections

    pub async fn list_collections(&self) -> Result<Vec<Collection>, String> {
        let rows = sqlx::query("SELECT c.id, c.name, c.description, c.created_at, c.updated_at, (SELECT COUNT(*) FROM collection_items i WHERE i.collection_id=c.id) AS item_count
            FROM collections c ORDER BY c.updated_at DESC, c.id DESC")
            .fetch_all(self.pool()).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                Ok(Collection {
                    id: row.try_get("id").map_err(translate)?,
                    name: row.try_get("name").map_err(translate)?,
                    description: row.try_get("description").map_err(translate)?,
                    created_at: row.try_get("created_at").map_err(translate)?,
                    updated_at: row.try_get("updated_at").map_err(translate)?,
                    item_count: row.try_get("item_count").map_err(translate)?,
                })
            })
            .collect()
    }

    pub async fn create_collection(
        &self,
        name: &str,
        description: &str,
    ) -> Result<Collection, String> {
        let name = validate_collection_fields(name, description)?;
        let description: String = description
            .chars()
            .take(MAX_COLLECTION_DESCRIPTION_CHARS)
            .collect();
        let now = timestamp();
        let id = sqlx::query("INSERT INTO collections(name, description, created_at, updated_at) VALUES (?, ?, ?, ?)")
            .bind(&name).bind(&description).bind(&now).bind(&now).execute(self.pool()).await.map_err(translate)?.last_insert_rowid();
        Ok(Collection {
            id,
            name,
            description,
            created_at: now.clone(),
            updated_at: now,
            item_count: 0,
        })
    }

    pub async fn update_collection(
        &self,
        id: i64,
        name: &str,
        description: &str,
    ) -> Result<(), String> {
        let name = validate_collection_fields(name, description)?;
        let description: String = description
            .chars()
            .take(MAX_COLLECTION_DESCRIPTION_CHARS)
            .collect();
        let result =
            sqlx::query("UPDATE collections SET name=?, description=?, updated_at=? WHERE id=?")
                .bind(name)
                .bind(description)
                .bind(timestamp())
                .bind(id)
                .execute(self.pool())
                .await
                .map_err(translate)?;
        if result.rows_affected() == 0 {
            return Err("Collection not found.".into());
        }
        Ok(())
    }

    /// Foreign keys cascade only to `collection_items`; bookmarks and notes are untouched.
    pub async fn delete_collection(&self, id: i64) -> Result<(), String> {
        let result = sqlx::query("DELETE FROM collections WHERE id=?")
            .bind(id)
            .execute(self.pool())
            .await
            .map_err(translate)?;
        if result.rows_affected() == 0 {
            return Err("Collection not found.".into());
        }
        Ok(())
    }

    /// Adds a repository to a collection. Favoriting it first is implied: a collection is a
    /// view over favorites, so the repository becomes a favorite when it is not one already.
    pub async fn add_to_collection(
        &self,
        collection_id: i64,
        mut repository: Repository,
    ) -> Result<(), String> {
        repository.normalize()?;
        let mut tx = self.pool().begin().await.map_err(translate)?;
        self.upsert_repository_tx(&mut tx, &repository).await?;
        let exists: Option<i64> = sqlx::query_scalar("SELECT id FROM collections WHERE id=?")
            .bind(collection_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(translate)?;
        if exists.is_none() {
            return Err("Collection not found.".into());
        }
        let now = timestamp();
        sqlx::query("INSERT INTO bookmarks(repository_id, note, status, bookmarked_at, updated_at) VALUES (?, '', 'to_learn', ?, ?) ON CONFLICT(repository_id) DO NOTHING")
            .bind(repository.id).bind(&now).bind(&now).execute(&mut *tx).await.map_err(translate)?;
        sqlx::query("INSERT INTO collection_items(collection_id, repository_id, position, added_at) VALUES (?, ?, 1000000, ?) ON CONFLICT(collection_id, repository_id) DO NOTHING")
            .bind(collection_id).bind(repository.id).bind(now).execute(&mut *tx).await.map_err(translate)?;
        normalize_positions(&mut tx, collection_id).await?;
        tx.commit().await.map_err(translate)
    }

    pub async fn remove_from_collection(
        &self,
        collection_id: i64,
        repository_id: i64,
    ) -> Result<(), String> {
        let mut tx = self.pool().begin().await.map_err(translate)?;
        sqlx::query("DELETE FROM collection_items WHERE collection_id=? AND repository_id=?")
            .bind(collection_id)
            .bind(repository_id)
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        normalize_positions(&mut tx, collection_id).await?;
        tx.commit().await.map_err(translate)
    }

    pub async fn list_collection_items(&self, collection_id: i64) -> Result<Vec<Bookmark>, String> {
        let rows = sqlx::query("SELECT r.payload_json, b.note, b.status, b.bookmarked_at, b.updated_at FROM collection_items i
            JOIN repositories r ON r.id = i.repository_id JOIN bookmarks b ON b.repository_id = r.id
            WHERE i.collection_id=? ORDER BY i.position, i.added_at, i.repository_id")
            .bind(collection_id).fetch_all(self.pool()).await.map_err(translate)?;
        rows.iter().map(bookmark_from_row).collect()
    }

    pub async fn list_memberships(
        &self,
        repository_id: i64,
    ) -> Result<Vec<CollectionMembership>, String> {
        let rows = sqlx::query("SELECT c.id, c.name FROM collection_items i JOIN collections c ON c.id = i.collection_id WHERE i.repository_id=? ORDER BY c.name COLLATE NOCASE")
            .bind(repository_id).fetch_all(self.pool()).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                Ok(CollectionMembership {
                    collection_id: row.try_get("id").map_err(translate)?,
                    collection_name: row.try_get("name").map_err(translate)?,
                })
            })
            .collect()
    }

    /// Moves one repository between collections, appending it to the destination.
    pub async fn move_to_collection(
        &self,
        repository_id: i64,
        from_id: i64,
        to_id: i64,
    ) -> Result<(), String> {
        if from_id == to_id {
            return Ok(());
        }
        let mut tx = self.pool().begin().await.map_err(translate)?;
        let destination: Option<i64> = sqlx::query_scalar("SELECT id FROM collections WHERE id=?")
            .bind(to_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(translate)?;
        if destination.is_none() {
            return Err("Collection not found.".into());
        }
        sqlx::query("INSERT INTO collection_items(collection_id, repository_id, position, added_at) SELECT ?, repository_id, 1000000, ? FROM collection_items WHERE collection_id=? AND repository_id=? ON CONFLICT(collection_id, repository_id) DO NOTHING")
            .bind(to_id).bind(timestamp()).bind(from_id).bind(repository_id).execute(&mut *tx).await.map_err(translate)?;
        sqlx::query("DELETE FROM collection_items WHERE collection_id=? AND repository_id=?")
            .bind(from_id)
            .bind(repository_id)
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        normalize_positions(&mut tx, from_id).await?;
        normalize_positions(&mut tx, to_id).await?;
        tx.commit().await.map_err(translate)
    }

    /// Applies an explicit ordering. The list must contain exactly the collection's current items.
    pub async fn reorder_collection(
        &self,
        collection_id: i64,
        repository_ids: &[i64],
    ) -> Result<(), String> {
        let mut tx = self.pool().begin().await.map_err(translate)?;
        let current: Vec<i64> =
            sqlx::query_scalar("SELECT repository_id FROM collection_items WHERE collection_id=?")
                .bind(collection_id)
                .fetch_all(&mut *tx)
                .await
                .map_err(translate)?;
        if current.is_empty() {
            return Err("Collection not found or empty.".into());
        }
        let mut requested = repository_ids.to_vec();
        let mut present = current.clone();
        requested.sort_unstable();
        present.sort_unstable();
        if requested != present {
            return Err(
                "The new order must contain every project in this collection exactly once.".into(),
            );
        }
        for (position, repository_id) in repository_ids.iter().enumerate() {
            sqlx::query(
                "UPDATE collection_items SET position=? WHERE collection_id=? AND repository_id=?",
            )
            .bind(position as i64)
            .bind(collection_id)
            .bind(repository_id)
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        }
        sqlx::query("UPDATE collections SET updated_at=? WHERE id=?")
            .bind(timestamp())
            .bind(collection_id)
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        tx.commit().await.map_err(translate)
    }

    // ------------------------------------------------------------------ browsing history

    pub async fn record_history(&self, mut repository: Repository) -> Result<(), String> {
        repository.normalize()?;
        let limit = self.get_preferences().await?.history_limit.clamp(1, 5000);
        let mut tx = self.pool().begin().await.map_err(translate)?;
        self.upsert_repository_tx(&mut tx, &repository).await?;
        sqlx::query("INSERT INTO browsing_history(repository_id, viewed_at) VALUES (?, ?) ON CONFLICT(repository_id) DO UPDATE SET viewed_at=excluded.viewed_at")
            .bind(repository.id).bind(timestamp()).execute(&mut *tx).await.map_err(translate)?;
        sqlx::query("DELETE FROM browsing_history WHERE repository_id NOT IN (SELECT repository_id FROM browsing_history ORDER BY viewed_at DESC, repository_id ASC LIMIT ?)")
            .bind(limit).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)
    }

    pub async fn list_history(&self) -> Result<Vec<HistoryEntry>, String> {
        let rows = sqlx::query("SELECT r.payload_json, h.viewed_at FROM browsing_history h JOIN repositories r ON r.id = h.repository_id ORDER BY h.viewed_at DESC, r.id ASC")
            .fetch_all(self.pool()).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                Ok(HistoryEntry {
                    repository: Database::repository_from_row(row)?,
                    viewed_at: row.try_get("viewed_at").map_err(translate)?,
                })
            })
            .collect()
    }

    /// Clears browsing history only; favorites, collections and notes are unaffected.
    pub async fn clear_history(&self) -> Result<(), String> {
        sqlx::query("DELETE FROM browsing_history")
            .execute(self.pool())
            .await
            .map_err(translate)?;
        Ok(())
    }

    // ------------------------------------------------------------------ search history

    /// Remembers a search at the top of the list, replacing an earlier identical entry.
    pub async fn record_search(
        &self,
        query: &str,
        filters: &serde_json::Value,
    ) -> Result<(), String> {
        let query = query.trim();
        if query.chars().count() > MAX_SEARCH_QUERY_CHARS {
            return Err("Search text is too long to remember.".into());
        }
        let filters_json = serde_json::to_string(filters).map_err(translate)?;
        if filters_json.len() > 10_000 {
            return Err("Search filters are too large to remember.".into());
        }
        let mut tx = self.pool().begin().await.map_err(translate)?;
        sqlx::query("DELETE FROM search_history WHERE query=? AND filters_json=?")
            .bind(query)
            .bind(&filters_json)
            .execute(&mut *tx)
            .await
            .map_err(translate)?;
        sqlx::query(
            "INSERT INTO search_history(query, filters_json, searched_at) VALUES (?, ?, ?)",
        )
        .bind(query)
        .bind(filters_json)
        .bind(timestamp())
        .execute(&mut *tx)
        .await
        .map_err(translate)?;
        sqlx::query("DELETE FROM search_history WHERE id NOT IN (SELECT id FROM search_history ORDER BY searched_at DESC, id DESC LIMIT ?)")
            .bind(crate::db::SEARCH_HISTORY_LIMIT).execute(&mut *tx).await.map_err(translate)?;
        tx.commit().await.map_err(translate)
    }

    pub async fn list_searches(&self) -> Result<Vec<SearchEntry>, String> {
        let rows = sqlx::query("SELECT id, query, filters_json, searched_at FROM search_history ORDER BY searched_at DESC, id DESC LIMIT ?")
            .bind(crate::db::SEARCH_HISTORY_LIMIT).fetch_all(self.pool()).await.map_err(translate)?;
        rows.iter()
            .map(|row| {
                let filters_json: String = row.try_get("filters_json").map_err(translate)?;
                Ok(SearchEntry {
                    id: row.try_get("id").map_err(translate)?,
                    query: row.try_get("query").map_err(translate)?,
                    filters: serde_json::from_str(&filters_json)
                        .unwrap_or(serde_json::Value::Object(Default::default())),
                    searched_at: row.try_get("searched_at").map_err(translate)?,
                })
            })
            .collect()
    }

    pub async fn clear_searches(&self) -> Result<(), String> {
        sqlx::query("DELETE FROM search_history")
            .execute(self.pool())
            .await
            .map_err(translate)?;
        Ok(())
    }
}

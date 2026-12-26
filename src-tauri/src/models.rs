use serde::{Deserialize, Serialize};

/// A GitHub repository as the frontend sends and receives it.
///
/// Everything in this structure arrives over IPC from the webview, so it is
/// validated before it is trusted with the database (see [`Repository::normalize`]).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub id: i64,
    pub name: String,
    pub full_name: String,
    pub owner: String,
    pub owner_avatar_url: String,
    pub description: String,
    pub html_url: String,
    pub homepage: Option<String>,
    pub language: Option<String>,
    pub topics: Vec<String>,
    pub stars: i64,
    pub forks: i64,
    pub watchers: i64,
    pub open_issues: i64,
    pub license: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub pushed_at: String,
    pub default_branch: String,
    pub size: i64,
}

impl Repository {
    /// Rejects structurally impossible repositories and bounds every free-text
    /// field, so a compromised frontend cannot turn the local cache into a dumping ground.
    pub fn normalize(&mut self) -> Result<(), String> {
        let invalid = || "The repository data received from GitHub is invalid.".to_string();
        if self.id <= 0 {
            return Err(invalid());
        }
        let mut parts = self.full_name.trim().splitn(2, '/');
        let owner = parts.next().unwrap_or_default().to_string();
        let name = parts.next().unwrap_or_default().to_string();
        let is_login = |value: &str| {
            !value.is_empty()
                && value.len() <= 100
                && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        };
        let is_name = |value: &str| {
            !value.is_empty()
                && value.len() <= 150
                && value
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        };
        if !is_login(&owner)
            || !is_name(&name)
            || matches!(name.as_str(), "." | "..")
            || !self
                .html_url
                .eq_ignore_ascii_case(&format!("https://github.com/{owner}/{name}"))
            || !is_https_url(&self.owner_avatar_url)
        {
            return Err(invalid());
        }
        if self
            .homepage
            .as_deref()
            .is_some_and(|url| !url.is_empty() && !is_https_url(url))
        {
            self.homepage = None;
        }
        self.owner = owner;
        self.name = name;
        self.full_name = self.full_name.trim().to_string();
        self.owner_avatar_url = truncate(std::mem::take(&mut self.owner_avatar_url), 2_000);
        self.html_url = truncate(std::mem::take(&mut self.html_url), 2_000);
        self.homepage = self
            .homepage
            .take()
            .filter(|url| !url.is_empty())
            .map(|url| truncate(url, 2_000));
        self.description = truncate(
            std::mem::take(&mut self.description).trim().to_string(),
            10_000,
        );
        self.language = self
            .language
            .take()
            .filter(|value| !value.trim().is_empty())
            .map(|value| truncate(value, 100));
        self.license = self
            .license
            .take()
            .filter(|value| !value.trim().is_empty())
            .map(|value| truncate(value, 200));
        self.topics = std::mem::take(&mut self.topics)
            .into_iter()
            .filter_map(|topic| {
                let topic = topic.trim().to_string();
                (topic.len() <= 100).then_some(topic)
            })
            .take(20)
            .collect();
        self.stars = self.stars.max(0);
        self.forks = self.forks.max(0);
        self.watchers = self.watchers.max(0);
        self.open_issues = self.open_issues.max(0);
        self.size = self.size.max(0);
        self.created_at = truncate(std::mem::take(&mut self.created_at), 40);
        self.updated_at = truncate(std::mem::take(&mut self.updated_at), 40);
        self.pushed_at = truncate(std::mem::take(&mut self.pushed_at), 40);
        self.default_branch = if self.default_branch.trim().is_empty() {
            "main".into()
        } else {
            truncate(std::mem::take(&mut self.default_branch), 255)
        };
        Ok(())
    }
}

fn truncate(value: String, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

fn is_https_url(value: &str) -> bool {
    match url::Url::parse(value) {
        Ok(url) => {
            url.scheme() == "https"
                && url.host_str().is_some()
                && url.username().is_empty()
                && url.password().is_none()
        }
        Err(_) => false,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub repository: Repository,
    pub note: String,
    pub status: String,
    pub bookmarked_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub description: String,
    pub created_at: String,
    pub updated_at: String,
    pub item_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionMembership {
    pub collection_id: i64,
    pub collection_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionItem {
    pub collection_id: i64,
    pub repository_id: i64,
    pub position: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub repository: Repository,
    pub viewed_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchEntry {
    pub id: i64,
    pub query: String,
    pub filters: serde_json::Value,
    pub searched_at: String,
}

/// One cached GitHub response as stored in the `http_cache` table.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpCacheRecord {
    pub response_json: String,
    pub etag: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub entries: i64,
    pub bytes: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPreferences {
    pub theme: String,
    pub interests: Vec<String>,
    pub sidebar_collapsed: bool,
    pub onboarding_complete: bool,
    pub history_limit: i64,
    pub cache_limit_mb: i64,
}

impl Default for UserPreferences {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            interests: vec![],
            sidebar_collapsed: false,
            onboarding_complete: false,
            history_limit: 500,
            cache_limit_mb: 250,
        }
    }
}

impl UserPreferences {
    pub fn normalize(&mut self) -> Result<(), String> {
        if !["dark", "light"].contains(&self.theme.as_str()) {
            return Err("Theme must be dark or light.".into());
        }
        if !(1..=5000).contains(&self.history_limit) {
            return Err("History limit must be between 1 and 5,000.".into());
        }
        if !(50..=10_000).contains(&self.cache_limit_mb) {
            return Err("Cache limit must be between 50 MB and 10 GB.".into());
        }
        let mut interests: Vec<String> = Vec::new();
        for interest in std::mem::take(&mut self.interests) {
            let interest = interest.trim().to_string();
            if interest.is_empty() || interest.len() > 40 || interests.contains(&interest) {
                continue;
            }
            interests.push(interest);
        }
        self.interests = interests.into_iter().take(30).collect();
        Ok(())
    }

    pub fn cache_budget_bytes(&self) -> i64 {
        self.cache_limit_mb.clamp(50, 10_000) * 1024 * 1024
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub key_configured: bool,
    pub key_mask: Option<String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiAnalysis {
    pub provider: String,
    pub model: String,
    pub summary: String,
    pub purpose: String,
    pub core_features: Vec<String>,
    pub tech_stack: Vec<String>,
    pub installation: Vec<String>,
    pub difficulty: String,
    pub audience: String,
    pub risks: Vec<String>,
    pub generated_at: String,
    pub cached: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupData {
    pub version: i64,
    pub app: String,
    pub exported_at: String,
    pub bookmarks: Vec<Bookmark>,
    pub collections: Vec<Collection>,
    pub collection_items: Vec<CollectionItem>,
    pub history: Vec<HistoryEntry>,
    pub preferences: Option<UserPreferences>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupPreview {
    pub version: i64,
    pub exported_at: String,
    pub bookmarks: usize,
    pub collections: usize,
    pub history: usize,
    pub preferences: bool,
    pub valid: bool,
    pub errors: Vec<String>,
}

impl BackupData {
    /// Validates a backup before anything is written. Every check maps to a constraint the
    /// database also enforces, so a restore can never half-apply on a constraint failure.
    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 || self.app != "GitHubNote" {
            return Err("Unsupported backup format or application.".into());
        }
        if self.bookmarks.len() > 100_000
            || self.collections.len() > 10_000
            || self.history.len() > 100_000
        {
            return Err("Backup exceeds safe record limits.".into());
        }
        let date = |s: &str| {
            time::OffsetDateTime::parse(s, &time::format_description::well_known::Rfc3339)
                .map(|_| ())
                .map_err(|_| "Invalid backup date.".to_string())
        };
        date(&self.exported_at)?;
        if let Some(mut preferences) = self.preferences.clone() {
            preferences.normalize()?;
        }
        let mut names = std::collections::HashMap::new();
        let mut ids = std::collections::HashMap::new();
        let mut check_repo = |repo: &Repository| -> Result<(), String> {
            repo.clone().normalize()?;
            date(&repo.created_at)?;
            date(&repo.updated_at)?;
            date(&repo.pushed_at)?;
            let name = repo.full_name.to_ascii_lowercase();
            if names
                .insert(name.clone(), repo.id)
                .is_some_and(|old| old != repo.id)
                || ids
                    .insert(repo.id, name.clone())
                    .is_some_and(|old| old != name)
            {
                return Err("Conflicting repository IDs or names.".into());
            }
            Ok(())
        };
        let mut visits = std::collections::HashSet::new();
        for visit in &self.history {
            if !visits.insert(visit.repository.id) {
                return Err("Duplicate history entry.".into());
            }
            check_repo(&visit.repository)?;
            date(&visit.viewed_at)?;
        }
        let mut bookmarked = std::collections::HashSet::with_capacity(self.bookmarks.len());
        for bookmark in &self.bookmarks {
            check_repo(&bookmark.repository)?;
            date(&bookmark.bookmarked_at)?;
            date(&bookmark.updated_at)?;
            if bookmark.note.chars().count() > 50_000 {
                return Err("A note exceeds the 50,000 character limit.".into());
            }
            if !["to_learn", "learning", "completed"].contains(&bookmark.status.as_str()) {
                return Err("A favorite has an unknown learning status.".into());
            }
            if !bookmarked.insert(bookmark.repository.id) {
                return Err("Backup contains the same favorite more than once.".into());
            }
        }
        let mut collection_ids = std::collections::HashSet::with_capacity(self.collections.len());
        for collection in &self.collections {
            date(&collection.created_at)?;
            date(&collection.updated_at)?;
            if collection.id <= 0 {
                return Err("Invalid collection ID.".into());
            }
            if collection.name.trim().is_empty()
                || collection.name.chars().count() > 80
                || collection.description.chars().count() > 300
            {
                return Err("A collection has invalid fields.".into());
            }
            if !collection_ids.insert(collection.id) {
                return Err("Backup contains the same collection more than once.".into());
            }
        }
        let mut memberships = std::collections::HashSet::new();
        let mut positions = std::collections::HashSet::new();
        for item in &self.collection_items {
            if item.position < 0
                || !memberships.insert((item.collection_id, item.repository_id))
                || !positions.insert((item.collection_id, item.position))
            {
                return Err("Invalid or duplicate collection membership or position.".into());
            }
        }
        if self.collection_items.iter().any(|item| {
            !bookmarked.contains(&item.repository_id)
                || !collection_ids.contains(&item.collection_id)
        }) {
            return Err(
                "Backup contains a collection item without its collection or favorite repository."
                    .into(),
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repository(id: i64) -> Repository {
        Repository {
            id,
            name: format!("project-{id}"),
            full_name: format!("owner/project-{id}"),
            owner: "owner".into(),
            owner_avatar_url: "https://avatars.githubusercontent.com/u/1".into(),
            description: "A test repository".into(),
            html_url: format!("https://github.com/owner/project-{id}"),
            homepage: None,
            language: Some("Rust".into()),
            topics: vec!["sqlite".into()],
            stars: 42 + id,
            forks: 4,
            watchers: 10,
            open_issues: 1,
            license: Some("MIT".into()),
            created_at: "2024-01-01T00:00:00Z".into(),
            updated_at: "2025-01-01T00:00:00Z".into(),
            pushed_at: "2025-01-01T00:00:00Z".into(),
            default_branch: "main".into(),
            size: 100,
        }
    }

    #[test]
    fn rejects_repositories_that_cannot_exist_on_github() {
        let mut bad_id = repository(0);
        assert!(bad_id.normalize().is_err());
        let mut bad_name = repository(1);
        bad_name.full_name = "owner/../../etc".into();
        assert!(bad_name.normalize().is_err());
        let mut bad_url = repository(2);
        bad_url.html_url = "javascript:alert(1)".into();
        assert!(bad_url.normalize().is_err());
    }

    #[test]
    fn bounds_free_text_and_drops_unsafe_optional_fields() {
        let mut repository = repository(3);
        repository.description = "x".repeat(20_000);
        repository.homepage = Some("http://insecure.example".into());
        repository.topics = (0..40).map(|index| format!("topic-{index}")).collect();
        repository.stars = -5;
        repository.normalize().unwrap();
        assert_eq!(repository.description.chars().count(), 10_000);
        assert_eq!(repository.homepage, None);
        assert_eq!(repository.topics.len(), 20);
        assert_eq!(repository.stars, 0);
    }

    #[test]
    fn preferences_reject_invalid_limits() {
        let mut preferences = UserPreferences {
            history_limit: 0,
            ..Default::default()
        };
        assert!(preferences.normalize().is_err());
        let mut preferences = UserPreferences {
            interests: vec![" rust ".into(), "rust".into(), "".into(), "python".into()],
            ..Default::default()
        };
        preferences.normalize().unwrap();
        assert_eq!(preferences.interests, vec!["rust", "python"]);
    }
}

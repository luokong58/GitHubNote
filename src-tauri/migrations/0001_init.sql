-- GitHubNote schema v1. User content is deliberately separate from disposable caches.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE repositories (
    id INTEGER PRIMARY KEY,
    full_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    owner_login TEXT NOT NULL,
    owner_avatar_url TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    html_url TEXT NOT NULL,
    homepage TEXT,
    language TEXT,
    topics_json TEXT NOT NULL DEFAULT '[]',
    stars INTEGER NOT NULL DEFAULT 0,
    forks INTEGER NOT NULL DEFAULT 0,
    watchers INTEGER NOT NULL DEFAULT 0,
    open_issues INTEGER NOT NULL DEFAULT 0,
    license TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    pushed_at TEXT NOT NULL,
    default_branch TEXT NOT NULL DEFAULT 'main',
    size INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    cached_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bookmarks (
    repository_id INTEGER PRIMARY KEY REFERENCES repositories(id) ON DELETE RESTRICT,
    note TEXT NOT NULL DEFAULT '' CHECK(length(note) <= 50000),
    status TEXT NOT NULL DEFAULT 'to_learn' CHECK(status IN ('to_learn', 'learning', 'completed')),
    bookmarked_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
    description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 300),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE collection_items (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    repository_id INTEGER NOT NULL REFERENCES repositories(id) ON DELETE RESTRICT,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    PRIMARY KEY(collection_id, repository_id)
);

CREATE TABLE browsing_history (
    repository_id INTEGER PRIMARY KEY REFERENCES repositories(id) ON DELETE RESTRICT,
    viewed_at TEXT NOT NULL
);

CREATE TABLE search_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    filters_json TEXT NOT NULL DEFAULT '{}',
    searched_at TEXT NOT NULL
);

CREATE TABLE user_preferences (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE ai_provider_configs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('mock', 'openai', 'gemini', 'claude', 'custom')),
    name TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE ai_analysis_cache (
    cache_key TEXT PRIMARY KEY,
    repository_id INTEGER REFERENCES repositories(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    analysis_json TEXT NOT NULL,
    generated_at TEXT NOT NULL
);

CREATE TABLE http_cache (
    cache_key TEXT PRIMARY KEY,
    response_json TEXT NOT NULL,
    etag TEXT,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO schema_migrations(version) VALUES (1);
INSERT OR IGNORE INTO ai_provider_configs(id, kind, name, base_url, model, enabled, updated_at) VALUES
('mock', 'mock', 'Mock Provider', '', 'mock-project-analyst', 1, CURRENT_TIMESTAMP),
('openai', 'openai', 'OpenAI', 'https://api.openai.com/v1', 'gpt-4.1-mini', 0, CURRENT_TIMESTAMP),
('gemini', 'gemini', 'Gemini', 'https://generativelanguage.googleapis.com/v1beta', 'gemini-2.5-flash', 0, CURRENT_TIMESTAMP),
('claude', 'claude', 'Claude', 'https://api.anthropic.com/v1', 'claude-sonnet-4-5', 0, CURRENT_TIMESTAMP),
('custom', 'custom', 'OpenAI Compatible', 'https://localhost/v1', 'your-model', 0, CURRENT_TIMESTAMP);

CREATE INDEX idx_repositories_full_name ON repositories(full_name);
CREATE INDEX idx_repositories_language ON repositories(language);
CREATE INDEX idx_bookmarks_updated ON bookmarks(updated_at DESC);
CREATE INDEX idx_collection_items_order ON collection_items(collection_id, position);
CREATE INDEX idx_history_viewed ON browsing_history(viewed_at DESC);
CREATE INDEX idx_search_history_date ON search_history(searched_at DESC);
CREATE INDEX idx_ai_cache_repo ON ai_analysis_cache(repository_id, provider_id);

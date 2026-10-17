-- Account-wide display name (optional). Never copied into groups on its own: it is only a default the person can use.
CREATE TABLE profiles (uid TEXT PRIMARY KEY, display_name TEXT NOT NULL, updated_at INTEGER NOT NULL);

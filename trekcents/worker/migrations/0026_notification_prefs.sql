-- Per-account push choices (Settings > Notifications; src/domain/notificationPrefs.ts). 1 = on, 0 = off. A row exists
-- only while at least one topic is off: turning everything back on deletes it. Deleted with the account (deleteAccount).
CREATE TABLE notification_prefs (
  uid TEXT PRIMARY KEY,
  expenses INTEGER NOT NULL DEFAULT 1,
  joined INTEGER NOT NULL DEFAULT 1,
  requests INTEGER NOT NULL DEFAULT 1,
  payments INTEGER NOT NULL DEFAULT 1,
  renamed INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

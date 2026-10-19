// On-device schema and migrations, versioned with PRAGMA user_version (ADR-001).
// Entity tables keep the last server-confirmed JSON and a pending local
// overlay side by side; the UI reads `local ?? server` (spec 6.1, AT-044).
import type { SqlDb } from './sql';

const MIGRATIONS: readonly string[] = [
  // v1
  `
  CREATE TABLE groups (
    group_id TEXT PRIMARY KEY NOT NULL,
    server_json TEXT NOT NULL,
    server_revision INTEGER NOT NULL
  );
  CREATE TABLE participants (
    group_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    server_json TEXT NOT NULL,
    server_revision INTEGER NOT NULL,
    PRIMARY KEY (group_id, participant_id)
  );
  CREATE TABLE expenses (
    group_id TEXT NOT NULL,
    expense_id TEXT NOT NULL,
    server_json TEXT,
    server_revision INTEGER,
    local_json TEXT,
    local_deleted INTEGER NOT NULL DEFAULT 0,
    local_uid TEXT,
    PRIMARY KEY (group_id, expense_id)
  );
  CREATE TABLE sync_outbox (
    local_sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    client_operation_id TEXT NOT NULL UNIQUE,
    uid TEXT NOT NULL,
    group_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    op_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    expected_revision INTEGER,
    state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0,
    last_error_code TEXT,
    last_error_message TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX sync_outbox_uid_state ON sync_outbox (uid, state, local_sequence);
  CREATE INDEX sync_outbox_entity ON sync_outbox (group_id, entity_type, entity_id, local_sequence);
  CREATE TABLE receipt_local (
    receipt_id TEXT PRIMARY KEY NOT NULL,
    uid TEXT NOT NULL,
    group_id TEXT NOT NULL,
    expense_id TEXT NOT NULL,
    local_uri TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sync_state (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  // v2 (T08): the upload queue for photos, and the server's receipt metadata.
  // A local row lives until the server says READY; its file until the row
  // is gone (src/data/receipts.ts sweeps unreferenced files).
  `
  ALTER TABLE receipt_local ADD COLUMN sha256 TEXT;
  ALTER TABLE receipt_local ADD COLUMN byte_size INTEGER;
  ALTER TABLE receipt_local ADD COLUMN state TEXT NOT NULL DEFAULT 'PENDING';
  ALTER TABLE receipt_local ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE receipt_local ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE receipt_local ADD COLUMN last_error_code TEXT;
  ALTER TABLE receipt_local ADD COLUMN last_error_message TEXT;
  ALTER TABLE receipt_local ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX receipt_local_uid_state ON receipt_local (uid, state, next_attempt_at);
  CREATE TABLE receipts (
    group_id TEXT NOT NULL,
    receipt_id TEXT NOT NULL,
    server_json TEXT NOT NULL,
    server_revision INTEGER NOT NULL,
    PRIMARY KEY (group_id, receipt_id)
  );
  `,
  // v3 (T09): which groups this phone shows, per account. Group listing is
  // denied by the rules, so Home is built from the user's own access docs
  // (src/data/listeners.ts) plus create/join results. REMOVED = the user took
  // it off this phone; a listener never brings it back, only a new join does.
  `
  CREATE TABLE memberships (
    uid TEXT NOT NULL,
    group_id TEXT NOT NULL,
    role TEXT NOT NULL,
    state TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (uid, group_id)
  );
  `,
  // v4 (T10): this account's unconfirmed participant changes (Add person,
  // rename, "Share earlier costs too"), shown over the server copy until the
  // outbox confirms them. Separate because a new person has no server row.
  `
  CREATE TABLE participant_local (
    uid TEXT NOT NULL,
    group_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    local_json TEXT NOT NULL,
    PRIMARY KEY (uid, group_id, participant_id)
  );
  `,
  // v5 (T10c): trip category/override caches and account-scoped overlays.
  `
  CREATE TABLE category_settings (
    group_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
    server_json TEXT NOT NULL, server_revision INTEGER NOT NULL,
    PRIMARY KEY (group_id, entity_type, entity_id)
  );
  CREATE TABLE category_local (
    uid TEXT NOT NULL, group_id TEXT NOT NULL, entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL, local_json TEXT NOT NULL,
    PRIMARY KEY (uid, group_id, entity_type, entity_id)
  );
  `,
  // v(next): newest-first ordering on Home and a per-phone Archive flag.
  // added_at is set when the group lands on this phone (never bumped by
  // listener updates); archived_at is local only and never synced.
  `
  ALTER TABLE memberships ADD COLUMN added_at INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE memberships ADD COLUMN archived_at INTEGER;
  UPDATE memberships SET added_at = updated_at;
  `,
  // Approval identity and cached outcomes survive restarts and either order of poll/send completion.
  `
  ALTER TABLE sync_outbox ADD COLUMN approval_request_id TEXT;
  CREATE TABLE request_results (
    group_id TEXT NOT NULL, request_id TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, doc_json TEXT NOT NULL,
    PRIMARY KEY (group_id, request_id)
  );
  CREATE INDEX request_results_entity ON request_results (group_id, entity_type, entity_id);
  `,
  // v8 (roadmap G): recurring-expense templates, server cache + account-scoped overlay like v5.
  `
  CREATE TABLE recurring (
    group_id TEXT NOT NULL, recurring_id TEXT NOT NULL,
    server_json TEXT NOT NULL, server_revision INTEGER NOT NULL,
    PRIMARY KEY (group_id, recurring_id)
  );
  CREATE TABLE recurring_local (
    uid TEXT NOT NULL, group_id TEXT NOT NULL, recurring_id TEXT NOT NULL, local_json TEXT NOT NULL,
    PRIMARY KEY (uid, group_id, recurring_id)
  );
  `,
  // v9 (identity isolation I9): which account the data belongs to, and an identity switch in progress. Never wiped.
  `
  CREATE TABLE profile (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // v10 (Capture Inbox, PR 02a): saved-for-later captures. Additive and self-contained: nothing references it, so
  // rollback = stop reading it. Files live in the app-private capture store, never in SQLite. DISCARDED rows are
  // deleted at once, so status here is INBOX | REVIEWING | COMMITTED. A replayed share maps to the same active row
  // through the partial unique index.
  `
  CREATE TABLE capture_drafts (
    capture_id TEXT PRIMARY KEY NOT NULL,
    schema_version INTEGER NOT NULL,
    owner_uid TEXT NOT NULL,
    source TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    image_ref TEXT,
    byte_size INTEGER NOT NULL DEFAULT 0,
    suggested_group_id TEXT,
    candidate_json TEXT,
    dedupe_key TEXT,
    committed_expense_id TEXT
  );
  CREATE INDEX capture_drafts_owner ON capture_drafts (owner_uid, status, created_at);
  CREATE UNIQUE INDEX capture_drafts_dedupe ON capture_drafts (owner_uid, dedupe_key)
    WHERE dedupe_key IS NOT NULL AND status IN ('INBOX', 'REVIEWING');
  `,
  // v11: pinned groups. Local only and never synced, like archived_at; rollback = stop reading it.
  `
  ALTER TABLE memberships ADD COLUMN pinned_at INTEGER;
  `,
];

export const DB_VERSION = MIGRATIONS.length;

export async function migrate(db: SqlDb): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
  const from = row?.user_version ?? 0;
  if (from > DB_VERSION) throw new Error(`Database v${from} is newer than app schema v${DB_VERSION}`);
  for (let v = from; v < DB_VERSION; v++) {
    await db.withExclusiveTransactionAsync(async (txn) => {
      await txn.execAsync(MIGRATIONS[v]);
      await txn.execAsync(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return DB_VERSION;
}

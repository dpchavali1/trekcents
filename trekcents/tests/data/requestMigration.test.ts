import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');

test('historical request outcomes backfill at each group’s next sequence without modifying pending requests', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`CREATE TABLE groups (group_id TEXT PRIMARY KEY, next_seq INTEGER NOT NULL);
      CREATE TABLE change_requests (request_id TEXT PRIMARY KEY, group_id TEXT, status TEXT, kind TEXT);
      CREATE TABLE changes (group_id TEXT, seq INTEGER, entity_type TEXT, entity_id TEXT, revision INTEGER, PRIMARY KEY (group_id, seq));
      INSERT INTO groups VALUES ('a', 5), ('b', 10);
      INSERT INTO changes VALUES ('a', 4, 'expense', 'old-a', 1), ('b', 9, 'expense', 'old-b', 1);
      INSERT INTO change_requests VALUES ('r1', 'a', 'approved', 'EXPENSE_UPDATE'), ('r2', 'a', 'stale', 'PARTICIPANT_CHANGE'),
        ('r3', 'b', 'rejected', 'EXPENSE_CREATE'), ('pending', 'b', 'pending', 'EXPENSE_DELETE'), ('unrelated', 'b', 'approved', 'OWNER_TRANSFER');`);
    db.exec(readFileSync(join(__dirname, '../../worker/migrations/0009_request_outcomes.sql'), 'utf8'));
    expect(db.prepare("SELECT group_id, seq, entity_id FROM changes WHERE entity_type='request' ORDER BY group_id, seq").all())
      .toEqual([{ group_id: 'a', seq: 5, entity_id: 'r1' }, { group_id: 'a', seq: 6, entity_id: 'r2' }, { group_id: 'b', seq: 10, entity_id: 'r3' }]);
    expect(db.prepare('SELECT group_id, next_seq FROM groups ORDER BY group_id').all())
      .toEqual([{ group_id: 'a', next_seq: 7 }, { group_id: 'b', next_seq: 11 }]);
    expect(db.prepare("SELECT status FROM change_requests WHERE request_id='pending'").get()?.status).toBe('pending');
  } finally { db.close(); }
});

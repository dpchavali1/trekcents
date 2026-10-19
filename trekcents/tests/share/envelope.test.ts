import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ENVELOPE_MAX_TTL_MS, MAX_PENDING_ENVELOPES, SNAPSHOT_HARD_AGE_MS, SNAPSHOT_SOFT_AGE_MS,
  buildSnapshot, envelopeToPayload, parseEnvelope, shouldRepublish, snapshotKey, snapshotState,
} from '../../src/share/envelope';
import { MAX_SHARED_TEXT_INPUT, validateSharedPayloads } from '../../src/share/sanitize';

const ID = '3f2b8c1e-9d4a-4e7b-8a61-0c5d2e9f7a10';
const NOW = 1_800_000_000_000;
const base = { schemaVersion: 1, candidateId: ID, uid: 'u1', targetGroupId: 'g1', sourceKind: 'TEXT', text: 'INR 1,850.00 spent at UBER', createdAt: NOW - 1000, expiresAt: NOW + ENVELOPE_MAX_TTL_MS - 1000 };
const parse = (o: unknown, id = ID, now = NOW) => parseEnvelope(JSON.stringify(o), id, now);

describe('pending envelope validation (spec 15, 34)', () => {
  test('a well-formed text envelope is accepted', () => {
    const r = parse(base);
    expect(r.ok && r.envelope.text).toBe(base.text);
  });
  test('unknown schema fails closed', () => {
    expect(parse({ ...base, schemaVersion: 3 })).toEqual({ ok: false, reason: 'SCHEMA' });
    expect(parse({ ...base, schemaVersion: undefined })).toEqual({ ok: false, reason: 'SCHEMA' });
  });
  test('expired envelope is rejected, never silently turned into an expense', () => {
    expect(parse(base, ID, base.expiresAt)).toEqual({ ok: false, reason: 'EXPIRED' });
  });
  test('a tampered envelope cannot extend its own life past 24 hours', () => {
    expect(parse({ ...base, expiresAt: base.createdAt + ENVELOPE_MAX_TTL_MS + 1 })).toEqual({ ok: false, reason: 'INVALID' });
    expect(parse({ ...base, expiresAt: base.createdAt })).toEqual({ ok: false, reason: 'INVALID' });
  });
  test('an envelope created in the future is rejected', () => {
    expect(parse({ ...base, createdAt: NOW + 3_600_000, expiresAt: NOW + 3_700_000 })).toEqual({ ok: false, reason: 'INVALID' });
  });
  test('file name and candidateId must agree (rename/replay tampering)', () => {
    expect(parse(base, '00000000-0000-4000-8000-000000000000')).toEqual({ ok: false, reason: 'INVALID' });
    expect(parse({ ...base, candidateId: '../../etc/passwd' }, '../../etc/passwd')).toEqual({ ok: false, reason: 'INVALID' });
  });
  test.each([
    ['not json', 'nope'],
    ['an array', '[]'],
    ['bad kind', JSON.stringify({ ...base, sourceKind: 'FILE' })],
    ['group id with path characters', JSON.stringify({ ...base, targetGroupId: '../x' })],
    ['empty uid', JSON.stringify({ ...base, uid: '' })],
    ['non-finite time', '{"schemaVersion":1,"createdAt":1e999}'],
  ])('rejects %s', (_n, json) => {
    expect(parseEnvelope(json, ID, NOW).ok).toBe(false);
  });
  test('text bounds and shape are enforced', () => {
    expect(parse({ ...base, text: 'x'.repeat(MAX_SHARED_TEXT_INPUT + 1) })).toEqual({ ok: false, reason: 'TOO_LARGE' });
    expect(parse({ ...base, text: '' }).ok).toBe(false);
    expect(parse({ ...base, attachmentRelativePath: `${ID}.jpg` }).ok).toBe(false);
    expect(parseEnvelope('x'.repeat(600_000), ID, NOW)).toEqual({ ok: false, reason: 'TOO_LARGE' });
  });
  test('an image envelope may only point at its own <id>.jpg', () => {
    const img = { ...base, sourceKind: 'IMAGE', text: undefined, attachmentRelativePath: `${ID}.jpg` };
    expect(parse(img).ok).toBe(true);
    expect(parse({ ...img, attachmentRelativePath: '../secret.jpg' }).ok).toBe(false);
    expect(parse({ ...img, attachmentRelativePath: '/etc/hosts' }).ok).toBe(false);
    expect(parse({ ...img, text: 'x' }).ok).toBe(false);
  });
  test('the envelope becomes the same payload shape Android supplies, and passes the shared validator', () => {
    const r = parse(base);
    if (!r.ok) throw new Error('unreachable');
    const payload = envelopeToPayload(r.envelope)!;
    expect(validateSharedPayloads([payload], [])).toMatchObject({ ok: true, kind: 'text' });
    const url = parse({ ...base, sourceKind: 'URL', text: 'https://example.com/r/1' });
    if (!url.ok) throw new Error('unreachable');
    expect(validateSharedPayloads([envelopeToPayload(url.envelope)!], [])).toMatchObject({ ok: true, kind: 'text', isUrl: true });
    const bad = parse({ ...base, sourceKind: 'URL', text: 'javascript:alert(1)' });
    if (!bad.ok) throw new Error('unreachable');
    expect(validateSharedPayloads([envelopeToPayload(bad.envelope)!], [])).toEqual({ ok: false, failure: 'UNSAFE' });
    const img = parse({ ...base, sourceKind: 'IMAGE', text: undefined, attachmentRelativePath: `${ID}.jpg` });
    if (!img.ok) throw new Error('unreachable');
    expect(envelopeToPayload(img.envelope)).toBeNull();
    const p = envelopeToPayload(img.envelope, 'file:///cache/share-inbox/x.jpg')!;
    expect(validateSharedPayloads([p], ['file:///cache/'])).toMatchObject({ ok: true, kind: 'image' });
  });
});

describe('group snapshot (spec 15, 16)', () => {
  const g = (o: object) => ({ groupId: 'g', name: 'Trip', currencyCode: 'INR', role: 'owner' as const, revoked: false, archived: false, ...o });
  test('lists only writable groups and nothing else about them', () => {
    const s = buildSnapshot('u1', [g({}), g({ groupId: 'v', role: 'viewer' }), g({ groupId: 'r', revoked: true }), g({ groupId: 'a', archived: true }), g({ groupId: 'e', role: 'editor' })], NOW)!;
    expect(s.groups.map((x) => x.groupId)).toEqual(['g', 'e']);
    expect(Object.keys(s).sort()).toEqual(['generatedAt', 'groups', 'schemaVersion', 'uidHash']);
    expect(Object.keys(s.groups[0]).sort()).toEqual(['archived', 'currencyCode', 'groupId', 'name', 'revoked', 'role']);
  });
  test('no snapshot when the account has no writable group or no uid', () => {
    expect(buildSnapshot('u1', [g({ role: 'viewer' })], NOW)).toBeNull();
    expect(buildSnapshot('', [g({})], NOW)).toBeNull();
  });
  test('freshness: fresh, stale, expired, wrong account', () => {
    const s = { uidHash: 'u1', generatedAt: NOW };
    expect(snapshotState(s, 'u1', NOW + 1000)).toBe('FRESH');
    expect(snapshotState(s, 'u1', NOW + SNAPSHOT_SOFT_AGE_MS)).toBe('STALE');
    expect(snapshotState(s, 'u1', NOW + SNAPSHOT_HARD_AGE_MS)).toBe('EXPIRED');
    expect(snapshotState(s, 'u2', NOW)).toBe('WRONG_ACCOUNT');
    expect(snapshotState(s, 'u1', NOW - 3_600_000)).toBe('EXPIRED');
  });
  test('republish only on change or when aging', () => {
    const s = buildSnapshot('u1', [g({})], NOW)!;
    const last = { key: snapshotKey(s), at: NOW };
    expect(shouldRepublish(null, s, NOW)).toBe(true);
    expect(shouldRepublish(last, s, NOW + 1000)).toBe(false);
    expect(shouldRepublish(last, buildSnapshot('u1', [g({ name: 'Other' })], NOW)!, NOW + 1000)).toBe(true);
    expect(shouldRepublish(last, s, NOW + SNAPSHOT_SOFT_AGE_MS / 2)).toBe(true);
  });
  test('the snapshot and envelope carry no auth secrets', () => {
    const s = JSON.stringify(buildSnapshot('u1', [g({})], NOW));
    expect(s).not.toMatch(/jwt|token|secret|bearer|receipt|balance/i);
  });
});

// The Swift extension re-implements the same limits; this keeps the two from drifting apart.
describe('Swift extension limits match the TypeScript contract', () => {
  const swift = readFileSync(join(__dirname, '../../plugins/share-extension/ShareStore.swift'), 'utf8');
  const num = (name: string) => Number(new RegExp(`${name} = ([0-9_ *]+)`).exec(swift)![1].replace(/_/g, '').split('*').reduce((a, b) => a * Number(b), 1));
  test('limits', () => {
    expect(num('maxText')).toBe(MAX_SHARED_TEXT_INPUT);
    expect(/ttlMs: Int64 = 24 \* 60 \* 60 \* 1000/.test(swift)).toBe(true);
    expect(ENVELOPE_MAX_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(/snapshotSoftAgeMs: Int64 = 24 \* 60 \* 60 \* 1000/.test(swift)).toBe(true);
    expect(/snapshotHardAgeMs: Int64 = 30 \* 24 \* 60 \* 60 \* 1000/.test(swift)).toBe(true);
    expect(SNAPSHOT_HARD_AGE_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(num('maxPending')).toBe(MAX_PENDING_ENVELOPES);
  });
  test('the extension never logs, prints, fetches or opens anything', () => {
    const all = ['ShareStore', 'ShareView', 'ShareViewController'].map((f) => readFileSync(join(__dirname, `../../plugins/share-extension/${f}.swift`), 'utf8')).join('\n');
    expect(all).not.toMatch(/\bprint\(|NSLog|os_log|Logger\(|URLSession|\.open\(|openURL|UIApplication|WKWebView|NSAttributedString|Authorization|deviceSecret/);
  });
});

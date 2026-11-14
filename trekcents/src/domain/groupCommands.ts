// Request contract for group, participant, access and invite commands
// (spec 3.1–3.5, 8.3). The app builds these and Cloud Functions re-validate
// them with the same parsers: no unknown fields, bounded strings, ISO codes.
import type { JoiningPolicy } from './allocate';
import { isCurrencyCode } from './currencies';
import { compareDates, isLocalDate, type LocalDate } from './dates';

export const LIMITS = {
  groupName: 60,
  description: 200,
  descriptionLines: 3, // a group description is a short note, not a document
  participantName: 40,
  // Spec asks for at least 20; leave headroom for big family trips.
  participants: 50,
} as const;

// Invites (spec 3.4): owners choose within the outer bounds; editors may
// invite but only within the tighter "limited" bounds (spec 3.5).
export const INVITE_LIMITS = {
  owner: { maxUses: 50, maxTtlHours: 30 * 24 },
  editor: { maxUses: 10, maxTtlHours: 7 * 24 },
  defaultUses: 10,
  defaultTtlHours: 7 * 24,
  /** An invite for one person links on join with no approval, so it is short-lived (max 72 hours, enforced by the Worker). */
  boundDefaultTtlHours: 24,
} as const;

export class ValidationError extends Error {
  constructor(readonly field: string) {
    super(`Invalid ${field}`);
  }
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

export type Rec = Record<string, unknown>;

export function record(v: unknown, keys: readonly string[], field = 'request'): Rec {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new ValidationError(field);
  for (const k of Object.keys(v)) if (!keys.includes(k)) throw new ValidationError(`${field}.${k}`);
  return v as Rec;
}

export function id(r: Rec, k: string): string {
  if (!isId(r[k])) throw new ValidationError(k);
  return r[k];
}

export function text(r: Rec, k: string, max: number): string {
  const v = r[k];
  if (typeof v !== 'string') throw new ValidationError(k);
  const t = v.trim();
  if (t.length < 1 || t.length > max) throw new ValidationError(k);
  return t;
}

// A group's "what is this for" note: up to 3 lines and 200 characters. Line endings become \n, control characters go,
// each line is trimmed and blank lines collapse. Empty after that means no description (null).
export function normalizeDescription(v: string): string | null {
  // eslint-disable-next-line no-control-regex
  const lines = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').split('\n').map((l) => l.trim());
  const kept = lines.filter((l, i) => l !== '' || (i > 0 && lines[i - 1] !== ''));
  const t = kept.join('\n').trim();
  return t === '' ? null : t;
}

// Whether a normalized description is within the limits (null, meaning none, always fits).
export function descriptionFits(t: string | null): boolean {
  return t === null || (t.length <= LIMITS.description && t.split('\n').length <= LIMITS.descriptionLines);
}

export function description(r: Rec, k: string): string | null {
  const v = r[k];
  if (v === null) return null;
  if (typeof v !== 'string') throw new ValidationError(k);
  const t = normalizeDescription(v);
  if (!descriptionFits(t)) throw new ValidationError(k);
  return t;
}

export function optional<T>(r: Rec, k: string, parse: (r: Rec, k: string) => T): T | undefined {
  return r[k] === undefined ? undefined : parse(r, k);
}

export function date(r: Rec, k: string): LocalDate {
  const v = r[k];
  if (typeof v !== 'string' || !isLocalDate(v)) throw new ValidationError(k);
  return v;
}

export function int(r: Rec, k: string, min: number, max: number): number {
  const v = r[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new ValidationError(k);
  return v;
}

export function oneOf<T extends string>(r: Rec, k: string, values: readonly T[]): T {
  if (!values.includes(r[k] as T)) throw new ValidationError(k);
  return r[k] as T;
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz.length <= 64;
  } catch {
    return false;
  }
}

// ---- Requests ----

export interface CreateGroupRequest {
  operationId: string;
  groupId: string;
  name: string;
  description?: string;
  groupCurrencyCode: string;
  accountingTimeZone: string;
  accountingStartDate: LocalDate;
  participants: { participantId: string; displayName: string }[];
  // The creator's own participant, if they are one (spec 3.1: "creator can
  // be participant or merely admin").
  creatorParticipantId?: string;
}

export function parseCreateGroup(v: unknown): CreateGroupRequest {
  const r = record(v, [
    'operationId', 'groupId', 'name', 'description', 'groupCurrencyCode',
    'accountingTimeZone', 'accountingStartDate', 'participants', 'creatorParticipantId',
  ]);
  const code = r.groupCurrencyCode;
  if (typeof code !== 'string' || !isCurrencyCode(code)) throw new ValidationError('groupCurrencyCode');
  const tz = r.accountingTimeZone;
  if (typeof tz !== 'string' || !isTimeZone(tz)) throw new ValidationError('accountingTimeZone');
  const list = r.participants;
  if (!Array.isArray(list) || list.length < 1 || list.length > LIMITS.participants) {
    throw new ValidationError('participants');
  }
  const participants = list.map((p, i) => {
    const pr = record(p, ['participantId', 'displayName'], `participants.${i}`);
    return { participantId: id(pr, 'participantId'), displayName: text(pr, 'displayName', LIMITS.participantName) };
  });
  const ids = new Set(participants.map((p) => p.participantId));
  if (ids.size !== participants.length) throw new ValidationError('participants');
  const creatorParticipantId = optional(r, 'creatorParticipantId', id);
  if (creatorParticipantId !== undefined && !ids.has(creatorParticipantId)) {
    throw new ValidationError('creatorParticipantId');
  }
  return {
    operationId: id(r, 'operationId'),
    groupId: id(r, 'groupId'),
    name: text(r, 'name', LIMITS.groupName),
    description: optional(r, 'description', (rr, k) => description(rr, k) ?? undefined),
    groupCurrencyCode: code,
    accountingTimeZone: tz,
    accountingStartDate: date(r, 'accountingStartDate'),
    participants,
    creatorParticipantId,
  };
}

export interface AddParticipantRequest {
  operationId: string;
  groupId: string;
  participantId: string;
  displayName: string;
  joiningPolicy: JoiningPolicy;
  // Ignored for RETROACTIVE: the server uses the group's accountingStartDate.
  effectiveFromDate: LocalDate;
}

const POLICIES: readonly JoiningPolicy[] = ['PROSPECTIVE', 'RETROACTIVE'];

export function parseAddParticipant(v: unknown): AddParticipantRequest {
  const r = record(v, ['operationId', 'groupId', 'participantId', 'displayName', 'joiningPolicy', 'effectiveFromDate']);
  return {
    operationId: id(r, 'operationId'),
    groupId: id(r, 'groupId'),
    participantId: id(r, 'participantId'),
    displayName: text(r, 'displayName', LIMITS.participantName),
    joiningPolicy: oneOf(r, 'joiningPolicy', POLICIES),
    effectiveFromDate: date(r, 'effectiveFromDate'),
  };
}

export interface UpdateParticipantRequest {
  operationId: string;
  groupId: string;
  participantId: string;
  expectedRevision: number;
  displayName?: string;
  joiningPolicy?: JoiningPolicy;
  effectiveFromDate?: LocalDate;
  // Owner-only; false takes the person out of new splits ("no longer sharing"). History is kept.
  isActive?: false;
}

export function parseUpdateParticipant(v: unknown): UpdateParticipantRequest {
  const r = record(v, [
    'operationId', 'groupId', 'participantId', 'expectedRevision', 'displayName', 'joiningPolicy', 'effectiveFromDate', 'isActive',
  ]);
  const req: UpdateParticipantRequest = {
    operationId: id(r, 'operationId'),
    groupId: id(r, 'groupId'),
    participantId: id(r, 'participantId'),
    expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER),
    displayName: optional(r, 'displayName', (rr, k) => text(rr, k, LIMITS.participantName)),
    joiningPolicy: optional(r, 'joiningPolicy', (rr, k) => oneOf(rr, k, POLICIES)),
    effectiveFromDate: optional(r, 'effectiveFromDate', date),
    isActive: optional(r, 'isActive', (rr, k) => { if (rr[k] !== false) throw new ValidationError(k); return false as const; }),
  };
  if (req.displayName === undefined && req.joiningPolicy === undefined && req.effectiveFromDate === undefined && req.isActive === undefined) {
    throw new ValidationError('request');
  }
  return req;
}

export interface RevokeAccessRequest {
  operationId: string;
  groupId: string;
  targetUid: string;
}

export function parseRevokeAccess(v: unknown): RevokeAccessRequest {
  const r = record(v, ['operationId', 'groupId', 'targetUid']);
  // Firebase uids are up to 128 chars; anything else is not a uid.
  if (typeof r.targetUid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(r.targetUid)) {
    throw new ValidationError('targetUid');
  }
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), targetUid: r.targetUid };
}

// "This is me": links the caller's account to one person, or unlinks it (participantId null).
export interface LinkSelfRequest {
  operationId: string;
  groupId: string;
  participantId: string | null;
}

export function parseLinkSelf(v: unknown): LinkSelfRequest {
  const r = record(v, ['operationId', 'groupId', 'participantId']);
  return {
    operationId: id(r, 'operationId'), groupId: id(r, 'groupId'),
    participantId: r.participantId === null ? null : id(r, 'participantId'),
  };
}

// Owner links (or unlinks, participantId null) another member to a person.
export interface SetLinkRequest {
  operationId: string;
  groupId: string;
  targetUid: string;
  participantId: string | null;
}

const uidOf = (r: Rec) => {
  if (typeof r.targetUid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(r.targetUid)) throw new ValidationError('targetUid');
  return r.targetUid;
};

export function parseSetLink(v: unknown): SetLinkRequest {
  const r = record(v, ['operationId', 'groupId', 'targetUid', 'participantId']);
  return {
    operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), targetUid: uidOf(r),
    participantId: r.participantId === null ? null : id(r, 'participantId'),
  };
}

// Owner answers a member's pending claim.
export interface ResolveClaimRequest {
  operationId: string;
  groupId: string;
  targetUid: string;
  approve: boolean;
}

export function parseResolveClaim(v: unknown): ResolveClaimRequest {
  const r = record(v, ['operationId', 'groupId', 'targetUid', 'approve']);
  if (typeof r.approve !== 'boolean') throw new ValidationError('approve');
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), targetUid: uidOf(r), approve: r.approve };
}

export function parseSetProfile(v: unknown): { displayName: string } {
  const r = record(v, ['displayName']);
  if (typeof r.displayName !== 'string') throw new ValidationError('displayName');
  const name = r.displayName.trim();
  if (name.length > LIMITS.participantName) throw new ValidationError('displayName');
  return { displayName: name };
}

export function parseSetClaimApproval(v: unknown): { groupId: string; enabled: boolean } {
  const r = record(v, ['groupId', 'enabled']);
  if (typeof r.enabled !== 'boolean') throw new ValidationError('enabled');
  return { groupId: id(r, 'groupId'), enabled: r.enabled };
}

export type InviteRole = 'editor' | 'viewer';

export interface CreateInviteRequest {
  groupId: string;
  role: InviteRole;
  maxUses: number;
  ttlHours: number;
  /** Bound invite: whoever redeems it is linked to this person (a trusted claim). */
  participantId?: string;
}

export function parseCreateInvite(v: unknown): CreateInviteRequest {
  const r = record(v, ['groupId', 'role', 'maxUses', 'ttlHours', 'participantId']);
  const o = INVITE_LIMITS.owner;
  return {
    ...(r.participantId !== undefined && { participantId: id(r, 'participantId') }),
    groupId: id(r, 'groupId'),
    // Spec 3.4: editor unless the issuer picks viewer. Never owner.
    role: r.role === undefined ? 'editor' : oneOf(r, 'role', ['editor', 'viewer'] as const),
    maxUses: r.maxUses === undefined ? INVITE_LIMITS.defaultUses : int(r, 'maxUses', 1, o.maxUses),
    ttlHours: r.ttlHours === undefined ? (r.participantId !== undefined ? INVITE_LIMITS.boundDefaultTtlHours : INVITE_LIMITS.defaultTtlHours)
      : int(r, 'ttlHours', 1, o.maxTtlHours),
  };
}

export interface RevokeInviteRequest {
  groupId: string;
  inviteId: string;
}

export function parseListInvites(v: unknown): { groupId: string } {
  const r = record(v, ['groupId']);
  return { groupId: id(r, 'groupId') };
}

export function parseRevokeInvite(v: unknown): RevokeInviteRequest {
  const r = record(v, ['groupId', 'inviteId']);
  return { groupId: id(r, 'groupId'), inviteId: id(r, 'inviteId') };
}

// Guest report links (read-only page for people without the app).
export const GUEST_LINK_LIMITS = { defaultTtlDays: 30, maxTtlDays: 30, maxActive: 5 } as const;

export function parseCreateGuestLink(v: unknown): { groupId: string; ttlDays: number } {
  const r = record(v, ['groupId', 'ttlDays']);
  return { groupId: id(r, 'groupId'), ttlDays: r.ttlDays === undefined ? GUEST_LINK_LIMITS.defaultTtlDays : int(r, 'ttlDays', 1, GUEST_LINK_LIMITS.maxTtlDays) };
}

export function parseRevokeGuestLink(v: unknown): { groupId: string; linkId: string } {
  const r = record(v, ['groupId', 'linkId']);
  return { groupId: id(r, 'groupId'), linkId: id(r, 'linkId') };
}

// 128-bit token, base64url without padding (22 chars).
export const INVITE_TOKEN = /^[A-Za-z0-9_-]{22}$/;

export function parseRedeemInvite(v: unknown): { token: string } {
  const r = record(v, ['token']);
  if (typeof r.token !== 'string' || !INVITE_TOKEN.test(r.token)) throw new ValidationError('token');
  return { token: r.token };
}

// V1 group codes (spec 3.4 last bullet, 9.1 step 7). The user must confirm
// that they understand the code gives editor access only.
export function parseRedeemLegacyCode(v: unknown): { code: string } {
  const r = record(v, ['code', 'confirmed']);
  if (r.confirmed !== true) throw new ValidationError('confirmed');
  const code = typeof r.code === 'string' ? r.code.trim().toUpperCase() : '';
  if (!/^[A-Z0-9]{8}$/.test(code)) throw new ValidationError('code');
  return { code };
}

// Where a participant's automatic sharing starts after this change.
export function nextEffectiveFrom(
  policy: JoiningPolicy,
  requested: LocalDate,
  accountingStartDate: LocalDate,
): LocalDate | null {
  if (policy === 'RETROACTIVE') return accountingStartDate;
  return compareDates(requested, accountingStartDate) < 0 ? null : requested;
}

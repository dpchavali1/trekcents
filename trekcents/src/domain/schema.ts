// V2 Firestore document shapes (spec 8.2, ADR-004). Shared by the app and,
// from T05, by Cloud Functions so both validate against one contract.
// Timestamps are typed loosely here; adapters convert Firestore Timestamps.
import type { Expense, Participant } from './allocate';
import type { LocalDate } from './dates';
import type { RecurringFields } from './recurringCommands';

export const SCHEMA_VERSION = 2 as const;
// Top-level collection for V2 groups; legacy V1 data stays in `groups`.
export const V2_GROUPS = 'v2groups';

type Ts = unknown;

export interface Revisioned {
  revision: number;
  updatedAt: Ts;
  updatedByUid: string;
}

export interface GroupDoc extends Revisioned {
  schemaVersion: typeof SCHEMA_VERSION;
  name: string;
  description?: string;
  groupCurrencyCode: string;
  currencyExponent: number;
  accountingTimeZone: string;
  accountingStartDate: LocalDate;
  createdAt: Ts;
  createdByUid: string;
  archivedAt?: Ts;
}

export interface ParticipantDoc extends Participant, Revisioned {
  addedAt: Ts;
  addedByUid: string;
  isActive: boolean;
  claimedByUid?: string;
}

export type Role = 'owner' | 'editor' | 'viewer';

export interface AccessDoc extends Revisioned {
  uid: string;
  role: Role;
  joinedAt: Ts;
  invitedByUid?: string;
  revokedAt?: Ts;
  linkedParticipantId?: string;
  /** A claim waiting for the owner's approval, or (with pendingProposedBy) an owner's proposal waiting for this member. */
  pendingParticipantId?: string;
  /** The owner who proposed pendingParticipantId; absent when it is the member's own claim. */
  pendingProposedBy?: string;
}

export type RateSource = 'SAME_CURRENCY' | 'MANUAL';
export type CategorySource = 'AUTO' | 'USER' | 'CUSTOM';

export interface ExpenseDoc extends Expense, Revisioned {
  groupId: string;
  schemaVersion: typeof SCHEMA_VERSION;
  description: string;
  originalCurrencyCode: string;
  originalAmountMinor: number;
  originalCurrencyExponent: number;
  rateToGroupCurrency: string; // exact decimal string, "1" when same currency
  rateSource: RateSource;
  rateEnteredAt: Ts;
  categoryId: string;
  categorySource: CategorySource;
  receiptId?: string;
  createdByUid: string;
  createdAt: Ts;
  clientOperationId: string;
}

export type ReceiptStatus = 'PENDING' | 'READY' | 'FAILED';

export interface ReceiptDoc extends Revisioned {
  receiptId: string;
  expenseId: string;
  storagePath: string;
  status: ReceiptStatus;
  contentType: 'image/jpeg';
  byteSize: number;
  sha256: string;
  createdAt: Ts;
  createdByUid: string;
  // Why it is FAILED (stable code, not user copy): SIZE | TYPE | HASH | EXPIRED.
  failureCode?: string | null;
}

export interface CategoryDoc extends Revisioned {
  categoryId: string;
  label: string;
  isBuiltIn: boolean;
  archivedAt?: Ts;
  createdByUid: string;
}

// A recurring-expense template (roadmap G). Its occurrences are ordinary expenses; see recurringCommands.ts.
export interface RecurringDoc extends RecurringFields, Revisioned {
  archivedAt?: Ts;
  createdByUid: string;
}

// Trip-scoped "this phrase means that category" mapping (spec 4.3).
export interface CategoryOverrideDoc extends Revisioned {
  cleared?: boolean; // tombstone keeps revision for safe concurrent clearing
  overrideId: string;
  phrase: string; // normalized
  categoryId: string | null; // null = "Keep in Other" suppression
}

export interface RatePreferenceDoc extends Revisioned {
  fromCurrencyCode: string;
  toGroupCurrencyCode: string;
  rateDecimalString: string;
}

export interface OperationDoc {
  operationId: string;
  uid: string;
  groupId: string;
  type: string;
  requestHash: string;
  resultRevision: number;
  completedAt: Ts;
  status: 'DONE' | 'CONFLICT' | 'REJECTED';
}

// Stored on success only; replays of a known operationId return `result`.
// Rejections are not stored, so a retry is re-evaluated (see docs/PROGRESS.md).
export interface StoredOperationDoc extends OperationDoc {
  result: unknown;
}

// invites/{inviteId}: server-only. The plain token is never stored (ADR-004 §6).
export interface InviteDoc {
  inviteId: string;
  tokenHash: string; // sha256 hex of the token
  role: 'editor' | 'viewer';
  createdByUid: string;
  createdAt: Ts;
  expiresAt: Ts;
  maxUses: number;
  uses: number;
  revokedAt?: Ts;
}

// legacyMap/{v1Code}: server-only (ADR-004 §7).
export interface LegacyMapDoc {
  groupId: string;
  revokedAt?: Ts;
}

export type AuditType =
  | 'CATEGORY_CREATED'
  | 'CATEGORY_RENAMED'
  | 'CATEGORY_ARCHIVED'
  | 'CATEGORY_OVERRIDE_CHANGED'
  | 'RECURRING_CREATED'
  | 'RECURRING_CHANGED'
  | 'RECURRING_ARCHIVED'
  | 'GROUP_CREATED'
  | 'GROUP_RENAMED'
  | 'GROUP_DESCRIPTION_CHANGED'
  | 'PARTICIPANT_ADDED'
  | 'PARTICIPANT_RENAMED'
  | 'PARTICIPANT_JOIN_CHANGED'
  | 'PARTICIPANT_REMOVED'
  | 'ACCESS_GRANTED'
  | 'ACCESS_REVOKED'
  | 'INVITE_CREATED'
  | 'INVITE_REVOKED'
  | 'GUEST_LINK_CREATED'
  | 'GUEST_LINK_REVOKED'
  | 'LEGACY_REDEEMED'
  | 'EXPENSE_CREATED'
  | 'EXPENSE_UPDATED'
  | 'EXPENSE_DELETED'
  | 'RECEIPT_READY'
  | 'RECEIPT_FAILED'
  | 'RECEIPT_PURGED';

// audit/{auditId}: server-only. Never holds invite tokens or legacy codes.
export interface AuditDoc {
  type: AuditType;
  actorUid: string;
  at: Ts;
  subjectId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

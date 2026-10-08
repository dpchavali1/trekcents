// V2 Firestore document shapes (spec 8.2, ADR-004). Shared by the app and,
// from T05, by Cloud Functions so both validate against one contract.
// Timestamps are typed loosely here; adapters convert Firestore Timestamps.
import type { Expense, Participant } from './allocate';
import type { LocalDate } from './dates';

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
}

export interface CategoryDoc extends Revisioned {
  categoryId: string;
  label: string;
  isBuiltIn: boolean;
  archivedAt?: Ts;
  createdByUid: string;
}

// Trip-scoped "this phrase means that category" mapping (spec 4.3).
export interface CategoryOverrideDoc extends Revisioned {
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

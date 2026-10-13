// Wire types for the read endpoints, shared by the mobile poller and the web
// client. Mutations are typed by the request/response of each domain command.
import type { Role } from './schema';

export type ApiErrorBody = { error: { status: string; message: string; details?: { code?: string; server?: unknown } } };

// GET /v1/me
export interface MeResponse { uid: string }

// GET /v1/me/groups — own access rows, including revoked ones.
export interface MyGroupRow { groupId: string; role: Role; revoked: boolean; members: number }

// GET /v1/groups/:id/changes?since=&limit=
// Removed entries are purged receipts only; expenses are tombstoned inside `doc`.
export interface FeedItem { seq: number; entityType: string; doc?: unknown; removed?: boolean; id?: string }
// entityType 'request': a payment request (EXPENSE_CREATE / EXPENSE_RESTORE) that closed without being applied. Approved
// requests never appear (the expense doc itself arrives). Older builds skip unknown entity types.
export interface RequestResolvedDoc { requestId: string; kind: string; expenseId: string | null; status: string; resolvedAt: number | null }
export interface FeedPage { items: FeedItem[]; nextSeq: number; hasMore: boolean }
export const FEED_PAGE_LIMIT = 200;

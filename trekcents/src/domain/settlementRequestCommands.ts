// Strict request parsing for in-app settlement requests (spec section 11.2), shared by the Worker and the clients.
// A request is informational: the amount is the sender's suggestion and never changes a balance.
import { int, id, record, ValidationError } from './groupCommands';
import { isCurrencyCode } from './currencies';

export const MAX_OPEN_REQUESTS_PER_GROUP = 50;
export const SETTLEMENT_REQUEST_STATUSES = ['OPEN', 'DISMISSED', 'SUPERSEDED'] as const;
export type SettlementRequestStatus = (typeof SETTLEMENT_REQUEST_STATUSES)[number];

export interface SettlementRequestView {
  requestId: string;
  groupId: string;
  fromParticipantId: string; // the person who owes
  toParticipantId: string; // the person asking to be paid
  amountMinor: number;
  currencyCode: string;
  status: SettlementRequestStatus;
  createdAt: number;
}
export interface SettlementRequestList { incoming: SettlementRequestView[]; sent: SettlementRequestView[] }

// The operation id doubles as the request id, so a retried send can only ever make one request.
export function parseCreateSettlementRequest(v: unknown) {
  const r = record(v, ['operationId', 'groupId', 'fromParticipantId', 'toParticipantId', 'amountMinor', 'currencyCode']);
  const currencyCode = r.currencyCode;
  if (typeof currencyCode !== 'string' || !isCurrencyCode(currencyCode)) throw new ValidationError('currencyCode');
  const fromParticipantId = id(r, 'fromParticipantId');
  const toParticipantId = id(r, 'toParticipantId');
  if (fromParticipantId === toParticipantId) throw new ValidationError('toParticipantId');
  return {
    operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), fromParticipantId, toParticipantId,
    amountMinor: int(r, 'amountMinor', 1, Number.MAX_SAFE_INTEGER), currencyCode,
  };
}

export function parseDismissSettlementRequest(v: unknown) {
  const r = record(v, ['operationId', 'groupId', 'requestId']);
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), requestId: id(r, 'requestId') };
}

export function parseListSettlementRequests(v: unknown): Record<string, never> {
  record(v ?? {}, []);
  return {};
}

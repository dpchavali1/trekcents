// In-app settlement requests (spec 11.2). Online-only and informational: a request never changes a balance, and acting on
// one opens the normal repayment flow for the person to confirm. Each call reports success only when the server answered.
import type { SettlementRequestList, SettlementRequestView } from '../domain/settlementRequestCommands';
import { isSample } from './sample';
import type { Call } from './expenseTransport';
import { runCloudCommand, type CloudResult, type SessionDeps } from './session';

export const SETTLEMENT_CALLABLES = {
  create: 'v2CreateSettlementRequest',
  dismiss: 'v2DismissSettlementRequest',
  list: 'v2ListSettlementRequests',
} as const;

export interface SettlementRequestInput {
  groupId: string; fromParticipantId: string; toParticipantId: string; amountMinor: number; currencyCode: string;
}

const notConfigured = { ok: false, code: 'NOT_CONFIGURED' } as const;
const invalid = { ok: false, code: 'INVALID_ARGUMENT' } as const;

export function createSettlementActions(d: { session: SessionDeps | null; call: Call | null; uuid: () => string }) {
  function run<T>(groupId: string | null, fn: (call: Call) => Promise<T>): Promise<CloudResult<T>> {
    const call = d.call;
    if (groupId && isSample(groupId)) return Promise.resolve(invalid);
    if (!call) return Promise.resolve(notConfigured);
    return runCloudCommand(d.session, () => fn(call));
  }
  return {
    // `operationId` is chosen by the caller and reused on retry, so a double tap or reconnect makes one request.
    sendSettlementRequest: (input: SettlementRequestInput, operationId: string = d.uuid()) =>
      run(input.groupId, async (call) => (await call(SETTLEMENT_CALLABLES.create, { operationId, ...input })) as { revision: number; doc: SettlementRequestView }),
    dismissSettlementRequest: (groupId: string, requestId: string) =>
      run(groupId, async (call) => { await call(SETTLEMENT_CALLABLES.dismiss, { operationId: d.uuid(), groupId, requestId }); }),
    listSettlementRequests: () => run(null, async (call) => (await call(SETTLEMENT_CALLABLES.list, {})) as SettlementRequestList),
  };
}

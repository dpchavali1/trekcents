// In-app settlement requests on the web (behind settlementRequests). Informational: sending, seeing and dismissing a request never
// changes a balance; "Record payment" opens the normal repayment confirmation. Nothing here records money.
import type { SettlementRequestList, SettlementRequestView } from '../../../src/domain/settlementRequestCommands';
import { call } from '../auth/api';
import { newId } from './api';

export const listSettlementRequests = () => call<SettlementRequestList>('v2ListSettlementRequests', {});
export const dismissSettlementRequest = (groupId: string, requestId: string) =>
  call<{ revision: number; doc: SettlementRequestView }>('v2DismissSettlementRequest', { operationId: newId(), groupId, requestId });
/** `operationId` is reused on retry, so a double click or reconnect makes one request. */
export const sendSettlementRequest = (operationId: string, r: { groupId: string; fromParticipantId: string; toParticipantId: string; amountMinor: number; currencyCode: string }) =>
  call<{ revision: number; doc: SettlementRequestView }>('v2CreateSettlementRequest', { operationId, ...r });

import { SAMPLE_GROUP } from '../../src/data/sample';
import { createSettlementActions } from '../../src/data/settlementActions';

const session = { currentUid: async () => 'u1', signInAnonymously: async () => 'u1' };
const input = { groupId: 'g1', fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 4250, currencyCode: 'USD' };

describe('settlement actions', () => {
  it('sends the request with the caller-supplied operation id so a retry is one request', async () => {
    const call = jest.fn(async () => ({ revision: 1, doc: { requestId: 'op-x' } }));
    const a = createSettlementActions({ session, call, uuid: () => 'fresh' });
    await a.sendSettlementRequest(input, 'op-x');
    await a.sendSettlementRequest(input, 'op-x');
    expect(call).toHaveBeenNthCalledWith(1, 'v2CreateSettlementRequest', { operationId: 'op-x', ...input });
    expect(call.mock.calls[1]).toEqual(call.mock.calls[0]);
  });
  it('never calls the server for samples or builds without a cloud', async () => {
    const call = jest.fn();
    const a = createSettlementActions({ session, call, uuid: () => 'x' });
    expect(await a.sendSettlementRequest({ ...input, groupId: SAMPLE_GROUP })).toMatchObject({ ok: false });
    expect(call).not.toHaveBeenCalled();
    expect(await createSettlementActions({ session, call: null, uuid: () => 'x' }).listSettlementRequests()).toEqual({ ok: false, code: 'NOT_CONFIGURED' });
  });
  it('reports a server refusal as a typed code, not a thrown error', async () => {
    const call = jest.fn(async () => { throw Object.assign(new Error('x'), { details: { code: 'NO_RECIPIENT' } }); });
    expect(await createSettlementActions({ session, call, uuid: () => 'x' }).sendSettlementRequest(input)).toEqual({ ok: false, code: 'NO_RECIPIENT' });
  });
});

import { parseCreateSettlementRequest, parseDismissSettlementRequest, parseListSettlementRequests } from '../../src/domain/settlementRequestCommands';
import { ValidationError } from '../../src/domain/groupCommands';

const ok = { operationId: 'op1', groupId: 'g1', fromParticipantId: 'pB', toParticipantId: 'pA', amountMinor: 4250, currencyCode: 'USD' };

describe('settlement request parsing', () => {
  it('accepts the exact shape', () => {
    expect(parseCreateSettlementRequest(ok)).toEqual(ok);
    expect(parseDismissSettlementRequest({ operationId: 'o', groupId: 'g', requestId: 'r' })).toEqual({ operationId: 'o', groupId: 'g', requestId: 'r' });
    expect(parseListSettlementRequests({})).toEqual({});
  });
  it.each([
    { amountMinor: 0 }, { amountMinor: -1 }, { amountMinor: 10.5 }, { amountMinor: '12' }, { currencyCode: 'usd' }, { currencyCode: 'ZZZ' },
    { toParticipantId: 'pB' }, { groupId: 'a b' }, { extra: true },
  ])('rejects %j', (bad) => {
    expect(() => parseCreateSettlementRequest({ ...ok, ...bad })).toThrow(ValidationError);
  });
  it('rejects unknown keys on dismiss and list', () => {
    expect(() => parseDismissSettlementRequest({ operationId: 'o', groupId: 'g', requestId: 'r', x: 1 })).toThrow(ValidationError);
    expect(() => parseListSettlementRequests({ groupId: 'g' })).toThrow(ValidationError);
  });
});

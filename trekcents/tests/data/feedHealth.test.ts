import { FeedHealth } from '../../src/data/feedHealth';

describe('incoming Worker feed freshness', () => {
  test('successful feed means applied incoming data, not outgoing upload success', () => {
    const status = new FeedHealth();
    const changed = jest.fn();
    const unsubscribe = status.subscribe(changed);
    expect(status.getListing()).toEqual({ at: null, failed: false });
    expect(status.getGroup('g1')).toEqual({ at: null, failed: false });
    status.succeeded(null, 1000);
    status.succeeded('g1', 1200);
    expect(status.getListing()).toEqual({ at: 1000, failed: false });
    expect(status.getGroup('g1')).toEqual({ at: 1200, failed: false });
    expect(status.getGroup('g2').at).toBeNull();
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  test('failed reads retain last success; group failures do not invalidate the membership list', () => {
    const status = new FeedHealth();
    status.succeeded(null, 1000);
    status.succeeded('g1', 1100);
    status.failed('g1');
    expect(status.getListing()).toEqual({ at: 1000, failed: false });
    expect(status.getGroup('g1')).toEqual({ at: 1100, failed: true });
    status.succeeded('g1', 1300);
    expect(status.getGroup('g1')).toEqual({ at: 1300, failed: false });
    status.failed(null);
    expect(status.getListing()).toEqual({ at: 1000, failed: true });
  });

  test('an invalid clock never announces a successful fetch', () => {
    const status = new FeedHealth();
    status.succeeded(null, Number.NaN);
    status.succeeded('g1', Infinity);
    expect(status.getListing().at).toBeNull();
    expect(status.getGroup('g1').at).toBeNull();
  });

  test('creating a tracker for another account never copies old timestamps', () => {
    const first = new FeedHealth();
    first.succeeded('same-group-id', 9999);
    const second = new FeedHealth();
    expect(second.getGroup('same-group-id')).toEqual({ at: null, failed: false });
  });
});

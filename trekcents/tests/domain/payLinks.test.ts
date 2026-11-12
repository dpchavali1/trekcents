import { methodsFor, normalizeHandle, payLink, payMethodOrder } from '../../src/domain/payLinks';

test('methods are ordered for the group currency: UPI first for rupees, Venmo first for dollars', () => {
  expect(payMethodOrder('INR')).toEqual(['upi', 'venmo', 'paypal']);
  expect(payMethodOrder('USD')).toEqual(['venmo', 'paypal', 'upi']);
  expect(payMethodOrder('EUR')).toEqual(['paypal', 'venmo', 'upi']);
  expect(payMethodOrder('AED')).toEqual(['venmo', 'paypal', 'upi']);
  expect(methodsFor({ upi: 'sam@okbank', paypal: 'samlee', venmo: 'samlee1' }, 'USD')).toEqual(['venmo', 'paypal']);
});

test('handles are cleaned up, and anything unusable is rejected', () => {
  expect(normalizeHandle('venmo', ' @Sam-Lee ')).toBe('Sam-Lee');
  expect(normalizeHandle('venmo', 'https://venmo.com/u/Sam-Lee?x=1')).toBe('Sam-Lee');
  expect(normalizeHandle('venmo', 'ab')).toBeNull();
  expect(normalizeHandle('paypal', 'https://paypal.me/samlee/10')).toBe('samlee');
  expect(normalizeHandle('paypal', 'sam lee')).toBeNull();
  expect(normalizeHandle('upi', 'sam.lee@okbank')).toBe('sam.lee@okbank');
  expect(normalizeHandle('upi', 'no-at-sign')).toBeNull();
});

test('a method is offered only for a currency it can settle', () => {
  const all = { venmo: 'samlee1', paypal: 'samlee', upi: 'sam@okbank' };
  expect(methodsFor(all, 'USD')).toEqual(['venmo', 'paypal']);
  expect(methodsFor(all, 'INR')).toEqual(['upi']);
  expect(methodsFor(all, 'AED')).toEqual([]);
  expect(methodsFor({}, 'USD')).toEqual([]);
});

test('links carry the amount in the currency\'s own decimals and escape the note', () => {
  expect(payLink('venmo', 'samlee1', 1250, 'USD', 'Trip & more', 'Sam')).toBe('https://venmo.com/samlee1?txn=pay&amount=12.50&note=Trip%20%26%20more');
  expect(payLink('paypal', 'samlee', 1250, 'EUR', 'Trip', 'Sam')).toBe('https://www.paypal.me/samlee/12.50EUR');
  expect(payLink('paypal', 'samlee', 1200, 'JPY', 'Trip', 'Sam')).toBe('https://www.paypal.me/samlee/1200JPY');
  expect(payLink('upi', 'sam@okbank', 50000, 'INR', 'Trip', 'Sam Lee')).toBe('upi://pay?pa=sam%40okbank&pn=Sam%20Lee&am=500.00&cu=INR&tn=Trip');
});

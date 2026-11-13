// "Pay me" links: the person owed money keeps their Venmo / PayPal.me / UPI handle on their own phone, and a
// reminder carries a tappable link that opens the payer's app with the amount filled in. MoniSplit never moves
// money and never stores or sends the handle anywhere except inside the message the person chooses to share.
import { minorToDecimalString } from './money';

export type PayMethod = 'venmo' | 'paypal' | 'upi';
export type PayHandles = Partial<Record<PayMethod, string>>;

export const PAY_METHODS: readonly PayMethod[] = ['venmo', 'paypal', 'upi'];

// Venmo only settles US dollars and UPI only rupees; PayPal.me accepts a currency suffix.
const METHOD_CURRENCY: Partial<Record<PayMethod, string>> = { venmo: 'USD', upi: 'INR' };
const PAYPAL_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'CHF', 'SGD', 'HKD', 'NZD', 'SEK', 'NOK', 'DKK', 'MXN', 'BRL', 'PLN', 'CZK', 'HUF', 'ILS', 'PHP', 'TWD', 'THB', 'MYR']);

const VENMO = /^[A-Za-z0-9_-]{5,30}$/;
const PAYPAL = /^[A-Za-z0-9]{1,20}$/;
const UPI = /^[A-Za-z0-9._-]{2,256}@[A-Za-z][A-Za-z0-9]{1,63}$/;

// Normalises what a person typed (a leading @, a pasted profile URL, stray spaces) and returns null when it is not a
// usable handle for that method.
export function normalizeHandle(method: PayMethod, raw: string): string | null {
  let v = raw.trim();
  if (method === 'venmo') v = v.replace(/^https?:\/\/(www\.)?venmo\.com\/(u\/)?/i, '').replace(/^@/, '');
  if (method === 'paypal') v = v.replace(/^https?:\/\/(www\.)?paypal\.me\//i, '').replace(/^@/, '');
  if (method !== 'upi') v = v.replace(/[/?#].*$/, '');
  const ok = method === 'venmo' ? VENMO.test(v) : method === 'paypal' ? PAYPAL.test(v) : UPI.test(v);
  return ok ? v : null;
}

const settles = (m: PayMethod, currencyCode: string) => {
  const only = METHOD_CURRENCY[m];
  return only ? only === currencyCode : PAYPAL_CURRENCIES.has(currencyCode);
};

// Every method, the ones that settle this currency first, and the method made for it ahead of PayPal (UPI for rupees,
// Venmo for dollars). Used to order the Payment details form and the pay lines in a reminder.
export function payMethodOrder(currencyCode: string): PayMethod[] {
  const rank = (m: PayMethod) => (METHOD_CURRENCY[m] === currencyCode ? 0 : settles(m, currencyCode) ? 1 : 2);
  return [...PAY_METHODS].sort((a, b) => rank(a) - rank(b));
}

// Methods that can settle this group's currency, for handles the person has saved, in payMethodOrder.
export function methodsFor(handles: PayHandles, currencyCode: string): PayMethod[] {
  return payMethodOrder(currencyCode).filter((m) => !!handles[m] && settles(m, currencyCode));
}

// Methods that can settle this currency at all (none for, say, dirhams), whatever the person has saved.
export const settlingMethods = (currencyCode: string): PayMethod[] => PAY_METHODS.filter((m) => settles(m, currencyCode));

export function payLink(method: PayMethod, handle: string, amountMinor: number, currencyCode: string, note: string, payeeName: string): string {
  const amount = minorToDecimalString(amountMinor, currencyCode);
  if (method === 'venmo') return `https://venmo.com/${handle}?txn=pay&amount=${amount}&note=${encodeURIComponent(note)}`;
  if (method === 'paypal') return `https://www.paypal.me/${handle}/${amount}${currencyCode}`;
  return `upi://pay?pa=${encodeURIComponent(handle)}&pn=${encodeURIComponent(payeeName)}&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`;
}

const LABEL: Record<PayMethod, string> = { venmo: 'Venmo', paypal: 'PayPal', upi: 'UPI' };
export const payMethodLabel = (m: PayMethod) => LABEL[m];

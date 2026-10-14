import { detectProfile } from '../../src/share/profiles';

describe('provider profiles', () => {
  test.each([
    ['Sent Rs.51.00 from XXXXXX1111 to SOMEONE on 30/04/2026 -Kotak', 'kotak'],
    ['Amazon Pay: You paid $12.34 to Example Store', 'amazonpay'],
    ['Apple Pay: You paid $12.34 at Example Cafe', 'applepay'],
    ['Apple Card: $12.34 at Example Cafe', 'applepay'],
    ['Google Wallet: Paid $12.34 at Example Shop', 'googlewallet'],
    ['Uber: Your trip total is $12.34', 'uber'],
    ['Your DoorDash order total $12.34', 'doordash'],
    ['Amazon.com order total $12.34', 'amazon'],
    ['Amazon Visa: You made a transaction of $30.00 with SHOP', undefined],
  ])('%s -> %s', (text, id) => {
    expect(detectProfile(text)?.id).toBe(id);
  });
  test('Amazon Pay is not mistaken for the generic Amazon merchant cue', () => {
    expect(detectProfile('Amazon Pay balance used at Amazon.com')?.id).toBe('amazonpay');
  });
  test('a bank profile still wins over a merchant cue', () => {
    expect(detectProfile('HDFC Bank: Rs 100 spent at UBER on 01-10-26')?.id).toBe('hdfc');
  });
  test('wallets are global: they carry no date order of their own', () => {
    for (const id of ['amazonpay', 'applepay', 'googlewallet']) {
      const p = detectProfile(id === 'amazonpay' ? 'Amazon Pay' : id === 'applepay' ? 'Apple Pay' : 'Google Wallet')!;
      expect(p.dayFirst).toBeUndefined();
      expect(p.global).toBe(true);
    }
  });
});

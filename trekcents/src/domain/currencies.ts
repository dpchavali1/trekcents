// ISO 4217 active currency codes and their minor-unit exponents.
// Versioned so stored expenses can record which table they were saved against.
// Fund/precious-metal codes (XAU, CLF, UYI, ...) are deliberately excluded.
// Source: SIX ISO 4217 list one, published 2026-09-17 (155 non-fund codes,
// verified exact match 2026-10-08). Re-verify on each bump.
export const CURRENCY_TABLE_VERSION = '2026-10';

const ZERO = 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF';
const THREE = 'BHD IQD JOD KWD LYD OMR TND';
const TWO =
  'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD ' +
  'CAD CDF CHF CNY COP CRC CUP CVE CZK DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS ' +
  'GIP GMD GTQ GYD HKD HNL HTG HUF IDR ILS INR IRR JMD KES KGS KHR KPW KYD KZT LAK LBP ' +
  'LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK ' +
  'NPR NZD PAB PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SBD SCR SDG SEK SGD SHP SLE SOS ' +
  'SRD SSP STN SVC SYP SZL THB TJS TMT TOP TRY TTD TWD TZS UAH USD UYU UZS VED VES WST ' +
  'XCD XCG YER ZAR ZMW ZWG';

const EXPONENTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries([
    ...ZERO.split(' ').map((c) => [c, 0] as const),
    ...TWO.split(' ').map((c) => [c, 2] as const),
    ...THREE.split(' ').map((c) => [c, 3] as const),
  ]),
);

// Shown first in the picker (spec 3.1).
export const PINNED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'] as const;

export function isCurrencyCode(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXPONENTS, code);
}

export function currencyExponent(code: string): number {
  if (!isCurrencyCode(code)) throw new Error('Unknown currency code: ' + code);
  return EXPONENTS[code];
}

export function allCurrencyCodes(): string[] {
  return Object.keys(EXPONENTS).sort();
}

// English currency names for the picker's search (spec 3.1, 5.1).
// Generated from Node 24's ICU data (Intl.DisplayNames 'en') for every code in
// ./currencies at CURRENCY_TABLE_VERSION; Hermes doesn't ship DisplayNames.
// ALIASES below are hand-added words people search for.
export const CURRENCY_NAMES: Readonly<Record<string, string>> = {
  AED: "United Arab Emirates Dirham", AFN: "Afghan Afghani", ALL: "Albanian Lek", AMD: "Armenian Dram",
  AOA: "Angolan Kwanza", ARS: "Argentine Peso", AUD: "Australian Dollar", AWG: "Aruban Florin",
  AZN: "Azerbaijani Manat", BAM: "Bosnia-Herzegovina Convertible Mark", BBD: "Barbadian Dollar",
  BDT: "Bangladeshi Taka", BHD: "Bahraini Dinar", BIF: "Burundian Franc", BMD: "Bermudan Dollar",
  BND: "Brunei Dollar", BOB: "Bolivian Boliviano", BRL: "Brazilian Real", BSD: "Bahamian Dollar",
  BTN: "Bhutanese Ngultrum", BWP: "Botswanan Pula", BYN: "Belarusian Ruble", BZD: "Belize Dollar",
  CAD: "Canadian Dollar", CDF: "Congolese Franc", CHF: "Swiss Franc", CLP: "Chilean Peso", CNY: "Chinese Yuan",
  COP: "Colombian Peso", CRC: "Costa Rican Colón", CUP: "Cuban Peso", CVE: "Cape Verdean Escudo",
  CZK: "Czech Koruna", DJF: "Djiboutian Franc", DKK: "Danish Krone", DOP: "Dominican Peso",
  DZD: "Algerian Dinar", EGP: "Egyptian Pound", ERN: "Eritrean Nakfa", ETB: "Ethiopian Birr", EUR: "Euro",
  FJD: "Fijian Dollar", FKP: "Falkland Islands Pound", GBP: "British Pound", GEL: "Georgian Lari",
  GHS: "Ghanaian Cedi", GIP: "Gibraltar Pound", GMD: "Gambian Dalasi", GNF: "Guinean Franc",
  GTQ: "Guatemalan Quetzal", GYD: "Guyanaese Dollar", HKD: "Hong Kong Dollar", HNL: "Honduran Lempira",
  HTG: "Haitian Gourde", HUF: "Hungarian Forint", IDR: "Indonesian Rupiah", ILS: "Israeli New Shekel",
  INR: "Indian Rupee", IQD: "Iraqi Dinar", IRR: "Iranian Rial", ISK: "Icelandic Króna", JMD: "Jamaican Dollar",
  JOD: "Jordanian Dinar", JPY: "Japanese Yen", KES: "Kenyan Shilling", KGS: "Kyrgyz Som",
  KHR: "Cambodian Riel", KMF: "Comorian Franc", KPW: "North Korean Won", KRW: "South Korean Won",
  KWD: "Kuwaiti Dinar", KYD: "Cayman Islands Dollar", KZT: "Kazakhstani Tenge", LAK: "Laotian Kip",
  LBP: "Lebanese Pound", LKR: "Sri Lankan Rupee", LRD: "Liberian Dollar", LSL: "Lesotho Loti",
  LYD: "Libyan Dinar", MAD: "Moroccan Dirham", MDL: "Moldovan Leu", MGA: "Malagasy Ariary",
  MKD: "Macedonian Denar", MMK: "Myanmar Kyat", MNT: "Mongolian Tugrik", MOP: "Macanese Pataca",
  MRU: "Mauritanian Ouguiya", MUR: "Mauritian Rupee", MVR: "Maldivian Rufiyaa", MWK: "Malawian Kwacha",
  MXN: "Mexican Peso", MYR: "Malaysian Ringgit", MZN: "Mozambican Metical", NAD: "Namibian Dollar",
  NGN: "Nigerian Naira", NIO: "Nicaraguan Córdoba", NOK: "Norwegian Krone", NPR: "Nepalese Rupee",
  NZD: "New Zealand Dollar", OMR: "Omani Rial", PAB: "Panamanian Balboa", PEN: "Peruvian Sol",
  PGK: "Papua New Guinean Kina", PHP: "Philippine Peso", PKR: "Pakistani Rupee", PLN: "Polish Zloty",
  PYG: "Paraguayan Guarani", QAR: "Qatari Riyal", RON: "Romanian Leu", RSD: "Serbian Dinar",
  RUB: "Russian Ruble", RWF: "Rwandan Franc", SAR: "Saudi Riyal", SBD: "Solomon Islands Dollar",
  SCR: "Seychellois Rupee", SDG: "Sudanese Pound", SEK: "Swedish Krona", SGD: "Singapore Dollar",
  SHP: "St. Helena Pound", SLE: "Sierra Leonean Leone", SOS: "Somali Shilling", SRD: "Surinamese Dollar",
  SSP: "South Sudanese Pound", STN: "São Tomé & Príncipe Dobra", SVC: "Salvadoran Colón", SYP: "Syrian Pound",
  SZL: "Swazi Lilangeni", THB: "Thai Baht", TJS: "Tajikistani Somoni", TMT: "Turkmenistani Manat",
  TND: "Tunisian Dinar", TOP: "Tongan Paʻanga", TRY: "Turkish Lira", TTD: "Trinidad & Tobago Dollar",
  TWD: "New Taiwan Dollar", TZS: "Tanzanian Shilling", UAH: "Ukrainian Hryvnia", UGX: "Ugandan Shilling",
  USD: "US Dollar", UYU: "Uruguayan Peso", UZS: "Uzbekistani Som", VED: "Bolívar Soberano",
  VES: "Venezuelan Bolívar", VND: "Vietnamese Dong", VUV: "Vanuatu Vatu", WST: "Samoan Tala",
  XAF: "Central African CFA Franc", XCD: "East Caribbean Dollar", XCG: "Caribbean guilder",
  XOF: "West African CFA Franc", XPF: "CFP Franc", YER: "Yemeni Rial", ZAR: "South African Rand",
  ZMW: "Zambian Kwacha", ZWG: "Zimbabwean Gold",
};

const ALIASES: Readonly<Record<string, string>> = {
  INR: 'rupee rupees rs india', USD: 'dollar america usa', EUR: 'euro europe', GBP: 'pound sterling uk britain',
  AED: 'dirham dubai uae', SGD: 'singapore', JPY: 'yen japan', THB: 'baht thailand', LKR: 'sri lanka',
  NPR: 'nepal', CAD: 'canada', AUD: 'australia', SAR: 'riyal saudi', MYR: 'ringgit malaysia',
};

// Pinned codes first when empty; otherwise code matches, then name/alias
// matches, each alphabetical. Deterministic for the same query.
export function searchCurrencies(query: string, codes: readonly string[], pinned: readonly string[]): string[] {
  const q = query.trim().toLowerCase();
  const sorted = [...codes].sort();
  if (!q) return [...pinned, ...sorted.filter((c) => !pinned.includes(c))];
  const byCode = sorted.filter((c) => c.toLowerCase().startsWith(q));
  const byName = sorted.filter(
    (c) => !byCode.includes(c) && `${CURRENCY_NAMES[c] ?? ''} ${ALIASES[c] ?? ''}`.toLowerCase().includes(q),
  );
  return [...byCode, ...byName];
}

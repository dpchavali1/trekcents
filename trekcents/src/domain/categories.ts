// Deterministic, explainable expense categories (spec 4.3).
// Precedence: explicit choice > trip override > curated phrase > ranked keywords > Other.
// Labels here are English defaults; T11 translates them by stable ID.

export const BUILT_IN_CATEGORIES = [
  { id: 'food', label: 'Food & drinks' },
  { id: 'travel', label: 'Travel' },
  { id: 'fuel', label: 'Fuel & tolls' },
  { id: 'stay', label: 'Stay & accommodation' },
  { id: 'groceries', label: 'Groceries & supplies' },
  { id: 'shopping', label: 'Shopping' },
  { id: 'entertainment', label: 'Entertainment & activities' },
  { id: 'medical', label: 'Medical' },
  { id: 'pooja', label: 'Pooja & temple' },
  { id: 'gifts', label: 'Gifts' },
  { id: 'events', label: 'Functions & events' },
  { id: 'utilities', label: 'Bills & utilities' },
  { id: 'tips', label: 'Tips & services' },
  { id: 'work', label: 'Work' },
  { id: 'other', label: 'Other' },
] as const;

export type BuiltInCategoryId = (typeof BUILT_IN_CATEGORIES)[number]['id'];
export const OTHER = 'other';
// A repayment between two people is stored as an expense with this category (never offered as a choice for spending).
export const SETTLEMENT_CATEGORY = 'settlement';

export interface Category {
  categoryId: string;
  label: string;
  isBuiltIn: boolean;
  archived?: boolean;
}

// Multi-word phrases beat single keywords; checked longest first.
const PHRASES: Record<string, BuiltInCategoryId> = {
  'birthday gift': 'gifts',
  'birthday party': 'events',
  'naming ceremony': 'events',
  'house warming': 'events',
  'birthday present': 'gifts',
  'wedding gift': 'gifts',
  'medical shop': 'medical',
  'medical store': 'medical',
  'first aid': 'medical',
  'guest house': 'stay',
  'check in': 'stay',
  'ice cream': 'food',
  'petrol pump': 'fuel',
  'fast tag': 'fuel',
  'bus ticket': 'travel',
  'train ticket': 'travel',
  'flight ticket': 'travel',
  'movie ticket': 'entertainment',
  'entry ticket': 'entertainment',
  'electricity bill': 'utilities',
  'water bill': 'utilities',
  'phone bill': 'utilities',
  'mobile recharge': 'utilities',
  'room service': 'stay',
  'hotel bill': 'stay',
  'super market': 'groceries',
  'office supplies': 'work',
};

// Whole-word keywords, matched with a light plural stem (s / es).
// Includes common transliterated trip words and a few Hindi/Telugu script terms.
const KEYWORDS: Record<Exclude<BuiltInCategoryId, 'other'>, string> = {
  food:
    'food meal meals breakfast lunch dinner tiffin tiffen snack tea chai coffee biryani dosa idli vada ' +
    'puri parota parotta paratha chapati roti curry juice lassi soda water drink drinks sweet sweets bakery ' +
    'restaurant canteen dhaba cafe mess thali sandwich noodles samosa pizza burger upma pongal sambar ' +
    // How people write meals in their own language (transliterated): Hindi, Telugu, Tamil, Kannada.
    'khana khaana nashta nasta naashta bhojan bhojanam bojanam bhojanalu bhojana annam saapadu sapadu oota ' +
    'chaat panipuri golgappa bhel pakoda pakora bajji poha khichdi rasam curd dahi perugu chutney ' +
    'laddu halwa payasam kheer jalebi kulfi falooda ' +
    'खाना नाश्ता चाय भोजन कॉफी कॉफ़ी భోజనం భోజనాలు అల్పాహారం అన్నం టిఫిన్ కాఫీ టీ',
  travel:
    'travel bus train flight cab taxi auto ola uber rapido metro ticket tickets fare ride ferry boat ' +
    'jeep car bike scooty ropeway porter transport ksrtc tsrtc apsrtc irctc tempo driver bata batta batha permit बस टैक्सी ट्रेन బస్సు ఆటో',
  fuel: 'petrol diesel fuel cng toll tolls fastag parking पेट्रोल डीजल పెట్రోల్ డీజిల్',
  stay: 'hotel resort lodge lodging room rooms stay dorm hostel homestay accommodation cottage airbnb booking bed extrabed होटल హోటల్',
  groceries: 'grocery groceries supermarket kirana vegetables vegetable provisions supplies milk rice dal atta किराना సరుకులు',
  shopping: 'shopping shop souvenir souvenirs clothes dress shirt saree dhoti bag shoes sandal chappal mall market',
  entertainment: 'movie movies cinema film show concert museum park zoo game games safari trek trekking activity activities',
  medical: 'medicine medicines tablet tablets pharmacy medical doctor clinic hospital bandage syrup dolo paracetamol दवा మందులు',
  pooja:
    'pooja puja temple darshan archana abhishekam prasad prasadam offering donation hundi dakshina ' +
    'camphor agarbatti incense flowers kumkum vibhuti vibuthi vibhuthi annadanam darshanam darsanam darshana dhoop sambrani mudupu mudupulu मंदिर पूजा గుడి పూజ',
  gifts: 'gift gifts present presents',
  events:
    'wedding marriage shaadi shadi mehendi mehndi haldi sangeet reception engagement function functions party ' +
    'catering caterer tent shamiana decoration decorations decor mandap pandal baraat photographer videographer ' +
    'invitation invitations housewarming gruhapravesam upanayanam seemantham namakaranam barasala शादी పెళ్లి పెళ్ళి',
  utilities: 'electricity internet wifi broadband recharge bill bills gas cylinder rent maintenance society newspaper cable dth',
  tips: 'tip tips service massage spa laundry porterage housekeeping guide maid cook bai dhobi ironing istri watchman',
  work: 'work office stationery printing xerox photocopy courier',
};

// Tie-break when two categories match the same number of words. Specific beats generic.
const PRIORITY: readonly string[] = [
  'medical', 'pooja', 'gifts', 'events', 'fuel', 'stay', 'groceries', 'travel', 'food',
  'entertainment', 'utilities', 'tips', 'work', 'shopping',
];

// Lower-case, NFKC, punctuation to spaces. Only ASCII/general punctuation is
// stripped so Devanagari/Telugu vowel signs stay attached to their letters.
export function normalize(text: string): string {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u0000-/:-@[-`{-\u007f -⁯।॥]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const tokens = (normalized: string) => (normalized ? normalized.split(' ') : []);

const containsPhrase = (haystack: string, phrase: string) => (' ' + haystack + ' ').includes(' ' + phrase + ' ');

const KEYWORD_INDEX = new Map<string, string>();
for (const [cat, words] of Object.entries(KEYWORDS)) {
  for (const w of words.split(' ')) {
    if (KEYWORD_INDEX.has(w)) throw new Error('Keyword "' + w + '" listed twice');
    KEYWORD_INDEX.set(w, cat);
  }
}

// Words that often mean something else in context count half: "hotel" is also a restaurant in Indian
// English, a "temple" dinner is still dinner, and "darshan tickets" are not travel. Checked against the
// keyword that matched, so "hotels" and "hotell" are weak too.
const WEAK_WORDS = new Set(['hotel', 'temple', 'ticket', 'tickets', 'service']);

interface KeywordMatch {
  category: string;
  weak: boolean;
}

const stemsOf = (token: string) => [
  token,
  ...(token.endsWith('es') ? [token.slice(0, -2)] : []),
  ...(token.endsWith('s') ? [token.slice(0, -1)] : []),
];

function exactCategory(token: string): KeywordMatch | undefined {
  for (const s of stemsOf(token)) {
    const category = KEYWORD_INDEX.get(s);
    if (category) return { category, weak: WEAK_WORDS.has(s) };
  }
  return undefined;
}

// Spelling tolerance for Latin-script words: doubled letters are ignored ("coffe", "acomodation") and,
// for words of 5+ letters, one wrong / missing / extra / swapped letter is allowed ("brekfast",
// "darshnan"). A typo that is one letter from keywords in two different categories is left unmatched.
const collapse = (w: string) => w.replace(/(.)\1+/g, '$1');
const LATIN_WORD = /^[a-z]+$/;
const FUZZY_MIN = 5;
// collapsed keyword -> category (null = two categories) and whether every keyword behind it is weak
const FUZZY_INDEX = new Map<string, { category: string | null; weak: boolean }>();
for (const [word, cat] of KEYWORD_INDEX) {
  if (!LATIN_WORD.test(word)) continue;
  const key = collapse(word);
  if (key.length < 4) continue;
  const prev = FUZZY_INDEX.get(key);
  FUZZY_INDEX.set(key, {
    category: prev && prev.category !== cat ? null : cat,
    weak: (prev?.weak ?? true) && WEAK_WORDS.has(word),
  });
}

// Optimal string alignment distance, capped: returns > max as soon as it is certain.
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
      row.push(d);
    }
    if (Math.min(...row) > 1) return false;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length] <= 1;
}

function fuzzyCategory(token: string): KeywordMatch | undefined {
  if (token.length < 4 || !LATIN_WORD.test(token)) return undefined;
  const stems = stemsOf(token).map(collapse).filter((s) => s.length >= 4);
  for (const s of stems) {
    const hit = FUZZY_INDEX.get(s);
    if (hit) return hit.category ? { category: hit.category, weak: hit.weak } : undefined;
  }
  const categories = new Set<string | null>();
  let weak = true;
  for (const s of stems) {
    if (s.length < FUZZY_MIN) continue;
    for (const [key, entry] of FUZZY_INDEX) {
      if (key.length >= FUZZY_MIN && withinOneEdit(s, key)) {
        categories.add(entry.category);
        weak &&= entry.weak;
      }
    }
  }
  const [only] = categories;
  return categories.size === 1 && only ? { category: only, weak } : undefined;
}

function keywordCategory(token: string): KeywordMatch | undefined {
  return exactCategory(token) ?? fuzzyCategory(token);
}

export type ClassificationSource = 'EXPLICIT' | 'OVERRIDE' | 'PHRASE' | 'KEYWORD' | 'FALLBACK';

export interface Classification {
  categoryId: string;
  source: ClassificationSource;
  // The words that decided it, for "why this category?" UI and tests.
  matched: string[];
}

// Trip-scoped phrase → category (null means "Keep in Other").
export interface CategoryOverride {
  phrase: string;
  categoryId: string | null;
}

export interface ClassifyContext {
  explicitCategoryId?: string;
  overrides?: readonly CategoryOverride[];
  categories?: readonly Category[]; // active custom + built-in categories for this group
}

function isActive(id: string, categories?: readonly Category[]): boolean {
  if (!categories) return BUILT_IN_CATEGORIES.some((c) => c.id === id);
  return categories.some((c) => c.categoryId === id && !c.archived);
}

export function classify(description: string, ctx: ClassifyContext = {}): Classification {
  if (ctx.explicitCategoryId && isActive(ctx.explicitCategoryId, ctx.categories)) {
    return { categoryId: ctx.explicitCategoryId, source: 'EXPLICIT', matched: [] };
  }
  const text = normalize(description);
  if (!text) return { categoryId: OTHER, source: 'FALLBACK', matched: [] };

  const overrides = [...(ctx.overrides ?? [])]
    .map((o) => ({ ...o, phrase: normalize(o.phrase) }))
    .filter((o) => o.phrase && (o.categoryId === null || isActive(o.categoryId, ctx.categories)))
    .sort((a, b) => b.phrase.length - a.phrase.length || (a.phrase < b.phrase ? -1 : 1));
  for (const o of overrides) {
    if (containsPhrase(text, o.phrase)) {
      return { categoryId: o.categoryId ?? OTHER, source: 'OVERRIDE', matched: [o.phrase] };
    }
  }

  const phrases = Object.keys(PHRASES).sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  for (const p of phrases) {
    if (containsPhrase(text, p)) return { categoryId: PHRASES[p], source: 'PHRASE', matched: [p] };
  }

  const hits = new Map<string, string[]>();
  const score = new Map<string, number>();
  for (const t of tokens(text)) {
    const match = keywordCategory(t);
    if (!match) continue;
    const cat = match.category;
    hits.set(cat, [...(hits.get(cat) ?? []), t]);
    score.set(cat, (score.get(cat) ?? 0) + (match.weak ? 0.5 : 1));
  }
  let best: string | null = null;
  for (const cat of hits.keys()) {
    if (
      best === null ||
      score.get(cat)! > score.get(best)! ||
      (score.get(cat) === score.get(best) && PRIORITY.indexOf(cat) < PRIORITY.indexOf(best))
    ) {
      best = cat;
    }
  }
  if (best) return { categoryId: best, source: 'KEYWORD', matched: hits.get(best)! };
  return { categoryId: OTHER, source: 'FALLBACK', matched: [] };
}

const STOP_WORDS = new Set(
  (
    'a an and the for of to in on at by with from my our your his her their this that these those ' +
    'some more misc extra paid pay payment bought buy got new old one two three day night today yesterday'
  ).split(' '),
);

// For an unmatched description, propose a trip category name from up to two
// salient words ("passport photos" → "Passport photos"). Null if nothing useful
// or the user already chose "Keep in Other" for this phrase.
export function suggestCustomCategory(
  description: string,
  ctx: Pick<ClassifyContext, 'overrides' | 'categories'> = {},
): string | null {
  if (classify(description, ctx).source !== 'FALLBACK') return null;
  const words = tokens(normalize(description)).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP_WORDS.has(w));
  if (!words.length) return null;
  const label = words.slice(0, 2).join(' ');
  const taken = (ctx.categories ?? []).some((c) => !c.archived && normalize(c.label) === label);
  if (taken) return null;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export const MAX_CUSTOM_CATEGORIES = 30;

// Archiving moves its expenses to Other; amounts never change (spec 4.3, AT-016).
export function reassignForArchive<T extends { expenseId: string; categoryId: string }>(
  expenses: readonly T[],
  archivedCategoryId: string,
): { expenseId: string; from: string; to: string }[] {
  if (archivedCategoryId === OTHER || BUILT_IN_CATEGORIES.some((c) => c.id === archivedCategoryId)) {
    throw new Error('Built-in categories cannot be archived');
  }
  return expenses
    .filter((e) => e.categoryId === archivedCategoryId)
    .map((e) => ({ expenseId: e.expenseId, from: archivedCategoryId, to: OTHER }));
}

export function builtInCategories(): Category[] {
  return BUILT_IN_CATEGORIES.map((c) => ({ categoryId: c.id, label: c.label, isBuiltIn: true }));
}

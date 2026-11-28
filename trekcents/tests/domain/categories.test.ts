import {
  builtInCategories,
  classify,
  normalize,
  reassignForArchive,
  suggestCustomCategory,
  type Category,
} from '../../src/domain/categories';
import { quickPicks, type QuickPickExpense } from '../../src/domain/quickpicks';

const cat = (s: string, ctx = {}) => classify(s, ctx).categoryId;

describe('classify', () => {
  test('AT-014: petrol, groceries, birthday gift, hotel', () => {
    expect(cat('petrol')).toBe('fuel');
    expect(cat('Groceries')).toBe('groceries');
    expect(cat('birthday gift for Amma')).toBe('gifts');
    expect(cat('Hotel')).toBe('stay');
  });
  test('spec 4.3 examples', () => {
    expect(cat('Resort booking')).toBe('stay');
    expect(cat('Lodge')).toBe('stay');
    expect(cat('Diesel')).toBe('fuel');
    expect(cat('Toll plaza')).toBe('fuel');
    expect(cat('Supermarket run')).toBe('groceries');
    expect(cat('Birthday present')).toBe('gifts');
    expect(cat('Restaurant')).toBe('food');
    expect(cat('Meals')).toBe('food');
    expect(cat('Medical shop')).toBe('medical');
    expect(cat('medicines')).toBe('medical');
  });
  test('transliterated and Indic-script trip words', () => {
    expect(cat('Tiffin at dhaba')).toBe('food');
    expect(cat('Tirumala darshan')).toBe('pooja');
    expect(cat('Auto to station')).toBe('travel');
    expect(cat('पेट्रोल')).toBe('fuel');
    expect(cat('चाय और नाश्ता')).toBe('food');
    expect(cat('హోటల్')).toBe('stay');
    expect(cat('గుడి')).toBe('pooja');
  });
  test('ties are broken by priority, counts beat priority', () => {
    expect(cat('hotel bill')).toBe('stay');
    expect(cat('dinner bill')).toBe('food');
    expect(cat('grocery shopping')).toBe('groceries');
    expect(cat('steel bottle')).toBe('other');
    expect(cat('lunch dinner and medicine')).toBe('food');
  });
  test('spelling slips: doubled letters ignored, one typo allowed in longer words', () => {
    expect(cat('Brekfast')).toBe('food');
    expect(cat('Coffe')).toBe('food');
    expect(cat('Acomodation and Tiruttani')).toBe('stay');
    expect(cat('Kanipakam Darshnan')).toBe('pooja');
    expect(cat('Drashana tickets')).toBe('pooja');
    expect(cat('Resturant')).toBe('food');
    expect(cat('Petrl')).toBe('fuel');
    expect(cat('Fod')).toBe('other'); // under 4 letters: exact only
    expect(cat('Price')).toBe('other'); // "rice" is too short to take typos
    expect(classify('Brekfast').matched).toEqual(['brekfast']);
  });
  test('meals written in Indian languages', () => {
    for (const d of ['Khana', 'Nasta', 'Bhojanam', 'bojanalu', 'Saapadu', 'Oota', 'Pani puri chaat', 'Mirchi bajji', 'భోజనాలు', 'అల్పాహారం', 'कॉफी']) {
      expect([d, cat(d)]).toEqual([d, 'food']);
    }
    expect(cat('Prasadam laddu')).toBe('pooja'); // temple prasadam stays pooja
  });
  test('functions, household help, flat bills, driver bata', () => {
    expect(cat('Mehendi decoration')).toBe('events');
    expect(cat('Shaadi catering')).toBe('events');
    expect(cat('Birthday party')).toBe('events');
    expect(cat('Wedding gift')).toBe('gifts'); // phrase still wins
    expect(cat('Gruhapravesam tent')).toBe('events');
    expect(cat('పెళ్లి')).toBe('events');
    expect(cat('Maid salary')).toBe('tips');
    expect(cat('Dhobi ironing')).toBe('tips');
    expect(cat('Society maintenance')).toBe('utilities');
    expect(cat('Newspaper')).toBe('utilities');
    expect(cat('Driver bata')).toBe('travel');
    expect(cat('Car Peemit Charges')).toBe('travel');
  });
  test('words seen on real trips', () => {
    expect(cat('Extra Bed')).toBe('stay');
    expect(cat('Extrabed')).toBe('stay');
    expect(cat('Water')).toBe('food');
    expect(cat('Massage')).toBe('tips');
    expect(cat('Sambrani Dhoop')).toBe('pooja');
    expect(cat('Vibuthi')).toBe('pooja');
    expect(cat('Mudupulu')).toBe('pooja');
    expect(cat('Darsanam tickets - Kanipackam')).toBe('pooja');
  });
  test('a misspelt or plural weak word stays weak', () => {
    expect(cat('Dinner at hotell')).toBe('food');
    expect(cat('Dinner at temmple')).toBe('food');
    expect(cat('Dinner at hotels')).toBe('food');
    expect(cat('Darshan tikets')).toBe('pooja');
    expect(cat('Hotell')).toBe('stay'); // alone it still decides
  });
  test('weak words (hotel, temple, ticket) lose to a clear word', () => {
    expect(cat('Meal at Subbayya gari hotel')).toBe('food');
    expect(cat('Dinner at Vellore Golden Temple')).toBe('food');
    expect(cat('Darshanam tickets')).toBe('pooja');
    expect(cat('Hotel room')).toBe('stay');
    expect(cat('Temple')).toBe('pooja');
    expect(cat('Tickets')).toBe('travel');
  });
  test('explainable: source and matched words', () => {
    expect(classify('Bus ticket to Goa')).toEqual({ categoryId: 'travel', source: 'PHRASE', matched: ['bus ticket'] });
    expect(classify('two Dinners!')).toEqual({ categoryId: 'food', source: 'KEYWORD', matched: ['dinners'] });
    expect(classify('')).toEqual({ categoryId: 'other', source: 'FALLBACK', matched: [] });
  });
  test('precedence: explicit > override > phrase > keyword', () => {
    const overrides = [{ phrase: 'Bus ticket', categoryId: 'work' }];
    expect(classify('bus ticket', { overrides }).source).toBe('OVERRIDE');
    expect(cat('bus ticket', { overrides })).toBe('work');
    expect(classify('bus ticket', { overrides, explicitCategoryId: 'gifts' }).source).toBe('EXPLICIT');
    // Overrides to an archived category are ignored.
    const categories: Category[] = [...builtInCategories(), { categoryId: 'c1', label: 'Visa', isBuiltIn: false, archived: true }];
    expect(cat('bus ticket', { overrides: [{ phrase: 'bus', categoryId: 'c1' }], categories })).toBe('travel');
  });
  test('words only match whole tokens', () => {
    expect(cat('Teak furniture')).toBe('other'); // not "tea"
    expect(cat('Autograph')).toBe('other'); // not "auto"
  });
  test('normalize keeps Indic vowel signs', () => {
    expect(normalize('  పెట్రోల్, Fuel!! ')).toBe('పెట్రోల్ fuel');
  });
});

describe('custom categories', () => {
  test('AT-015: unmatched "Passport photos" offers a category', () => {
    expect(suggestCustomCategory('Passport photos')).toBe('Passport photos');
    expect(suggestCustomCategory('paid for the 2 visa fees today')).toBe('Visa fees');
    expect(suggestCustomCategory('petrol')).toBeNull();
  });
  test('AT-015: Create remembers the trip choice', () => {
    const categories: Category[] = [...builtInCategories(), { categoryId: 'c1', label: 'Passport photos', isBuiltIn: false }];
    const overrides = [{ phrase: 'passport photos', categoryId: 'c1' }];
    expect(classify('Passport photos', { categories, overrides })).toEqual({
      categoryId: 'c1', source: 'OVERRIDE', matched: ['passport photos'],
    });
    expect(suggestCustomCategory('more passport photos', { categories, overrides })).toBeNull();
  });
  test('AT-015: Keep in Other suppresses the same suggestion for this trip', () => {
    const overrides = [{ phrase: 'passport photos', categoryId: null }];
    expect(cat('Passport photos', { overrides })).toBe('other');
    expect(suggestCustomCategory('Passport photos', { overrides })).toBeNull();
    expect(suggestCustomCategory('Visa fees', { overrides })).toBe('Visa fees');
  });
  test('AT-016: archive moves expenses to Other, rename keeps the ID', () => {
    const expenses = [
      { expenseId: 'e1', categoryId: 'c1', amountMinor: 500 },
      { expenseId: 'e2', categoryId: 'food', amountMinor: 900 },
      { expenseId: 'e3', categoryId: 'c1', amountMinor: 700 },
    ];
    expect(reassignForArchive(expenses, 'c1')).toEqual([
      { expenseId: 'e1', from: 'c1', to: 'other' },
      { expenseId: 'e3', from: 'c1', to: 'other' },
    ]);
    expect(() => reassignForArchive(expenses, 'food')).toThrow();
    const renamed: Category[] = [...builtInCategories(), { categoryId: 'c1', label: 'Visa photos', isBuiltIn: false }];
    expect(classify('x', { explicitCategoryId: 'c1', categories: renamed }).categoryId).toBe('c1');
  });
});

describe('quick picks', () => {
  const cats = builtInCategories();
  const e = (description: string, categoryId: string, recency: number): QuickPickExpense => ({ description, categoryId, recency });

  test('AT-017: empty group shows exactly four curated defaults', () => {
    const r = quickPicks([], cats);
    expect(r.visible.map((p) => p.label)).toEqual(['Dinner', 'Petrol', 'Travel', 'Hotel']);
    expect(r.more.length).toBe(cats.length - 4);
    expect(r.more.at(-1)!.categoryId).toBe('other');
  });
  test('AT-017: two recents, then popular categories, no duplicates', () => {
    const history = [
      e('Chai', 'food', 1), e('Cab to fort', 'travel', 2), e('chai', 'food', 3),
      e('Pooja flowers', 'pooja', 4), e('Darshan', 'pooja', 5), e('Petrol', 'fuel', 6),
    ];
    const r = quickPicks(history, cats);
    expect(r.visible).toEqual([
      { label: 'Petrol', categoryId: 'fuel', kind: 'RECENT' },
      { label: 'Darshan', categoryId: 'pooja', kind: 'RECENT' },
      { label: 'Food', categoryId: 'food', kind: 'CATEGORY' },
      { label: 'Travel', categoryId: 'travel', kind: 'CATEGORY' },
    ]);
    expect(r.visible).toHaveLength(4);
    const shown = new Set(r.visible.map((p) => p.categoryId));
    expect(r.more.every((p) => !shown.has(p.categoryId))).toBe(true);
    expect(r.more.length).toBe(cats.length - shown.size);
  });
  test('AT-017: recent duplicates collapse by normalized label', () => {
    const r = quickPicks([e('Chai ', 'food', 2), e('chai', 'food', 1)], cats);
    expect(r.visible.map((p) => p.label)).toEqual(['Chai', 'Petrol', 'Travel', 'Hotel']);
  });
  test('AT-017: deterministic regardless of input order', () => {
    const history = [e('A', 'food', 1), e('B', 'travel', 1), e('C', 'stay', 1), e('D', 'gifts', 1)];
    expect(quickPicks(history, cats)).toEqual(quickPicks([...history].reverse(), cats));
  });
  test('AT-018: a chip carries an editable description and its category', () => {
    const custom: Category[] = [...cats, { categoryId: 'c1', label: 'Visa fees', isBuiltIn: false }];
    const r = quickPicks([e('Visa fees', 'c1', 1), e('x', 'c1', 0)], custom);
    expect(r.visible[0]).toEqual({ label: 'Visa fees', categoryId: 'c1', kind: 'RECENT' });
    expect(classify(r.visible[0].label, { explicitCategoryId: r.visible[0].categoryId, categories: custom }).categoryId).toBe('c1');
  });
  test('Other and archived categories never become chips', () => {
    const custom: Category[] = [...cats, { categoryId: 'c1', label: 'Old', isBuiltIn: false, archived: true }];
    const r = quickPicks([e('misc', 'other', 9), e('Old thing', 'c1', 8)], custom);
    expect(r.visible.map((p) => p.categoryId)).toEqual(['food', 'fuel', 'travel', 'stay']);
    expect(r.more.some((p) => p.categoryId === 'c1')).toBe(false);
  });
});

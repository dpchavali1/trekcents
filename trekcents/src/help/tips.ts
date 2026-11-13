// Feature tips for the Home tip card: one new tip a day, so people find features they may not know about.
// Each tip points to a Help answer (`help` is a HelpEntry id in ./content) that has the full steps, and every
// line states something the app does today. Like the Help text, the copy is authored in all three languages
// here; Hindi and Telugu need a native-speaker review.
import { isEnabled, type Feature } from '../config/features';
import type { HelpLang } from './content';

type L = Record<HelpLang, string>;

export type Tip = { id: string; text: L; help: string; needs?: Feature[] };

const t = (id: string, help: string, text: L, needs?: Feature[]): Tip => ({ id, help, text, ...(needs ? { needs } : {}) });

// Shown in this order, most useful first. Add new tips at the end so people who have seen the earlier ones get the new one next.
export const TIPS: Tip[] = [
  t('share-text', 'share-text', {
    en: 'Paid for something? Share the bank or UPI message to MoniSplit and it fills in the expense for you.',
    hi: 'कुछ भुगतान किया? बैंक या UPI संदेश MoniSplit पर शेयर करें, खर्च अपने-आप भर जाएगा।',
    te: 'ఏదైనా చెల్లించారా? బ్యాంక్ లేదా UPI సందేశాన్ని MoniSplitకి షేర్ చేయండి, ఖర్చు దానంతట అదే నిండుతుంది.',
  }, ['smartParserV2']),
  t('advanced-splits', 'advanced-splits', {
    en: 'Not everyone should pay the same? Split by amount, percentage or shares.',
    hi: 'सबको बराबर नहीं देना? राशि, प्रतिशत या हिस्सों से बाँटें।',
    te: 'అందరూ సమానంగా చెల్లించకూడదా? మొత్తం, శాతం లేదా వాటాలతో విభజించండి.',
  }, ['advancedSplits']),
  t('itemize', 'itemize', {
    en: 'Everyone ordered something different? Split the bill item by item, with tax and tip.',
    hi: 'सबने अलग-अलग मँगाया? बिल को आइटम-दर-आइटम बाँटें, कर और टिप के साथ।',
    te: 'అందరూ వేర్వేరుగా ఆర్డర్ చేశారా? బిల్లును ఐటమ్ వారీగా, పన్ను, టిప్‌తో సహా విభజించండి.',
  }, ['advancedSplits', 'receiptItemization']),
  t('several-payers', 'several-payers', {
    en: 'Two people paid one bill? Choose Several people under Paid by.',
    hi: 'एक बिल दो लोगों ने भरा? “भुगतानकर्ता” में “कई लोग” चुनें।',
    te: 'ఒక బిల్లును ఇద్దరు చెల్లించారా? “చెల్లించినవారు”లో “చాలా మంది” ఎంచుకోండి.',
  }, ['advancedSplits', 'multiplePayers']),
  t('recurring', 'recurring', {
    en: 'Rent or bills every month? Set them up once as a recurring expense. You choose Add or Skip each time.',
    hi: 'हर महीने किराया या बिल? उन्हें एक बार आवर्ती खर्च के रूप में सेट करें। हर बार आप “जोड़ें” या “छोड़ें” चुनते हैं।',
    te: 'ప్రతి నెలా అద్దె లేదా బిల్లులా? వాటిని ఒకసారి పునరావృత ఖర్చుగా సెట్ చేయండి. ప్రతిసారి మీరు “జోడించండి” లేదా “దాటవేయండి” ఎంచుకుంటారు.',
  }, ['advancedSplits', 'recurringExpenses']),
  t('remind', 'remind', {
    en: 'Someone owes you? Tap Remind under Your payments in the group to send them a friendly message.',
    hi: 'किसी पर आपका बकाया है? समूह में “आपके भुगतान” के नीचे “याद दिलाएँ” टैप करके उन्हें एक विनम्र संदेश भेजें।',
    te: 'ఎవరైనా మీకు ఇవ్వాలా? గ్రూప్‌లో “మీ చెల్లింపులు” కింద “గుర్తు చేయండి” నొక్కి వారికి స్నేహపూర్వక సందేశం పంపండి.',
  }),
  t('repay', 'repay', {
    en: 'Paid someone back in cash or UPI? Tap Mark as paid so the group balances stay right.',
    hi: 'किसी को नकद या UPI से पैसे लौटाए? “चुका हुआ चिह्नित करें” टैप करें ताकि समूह का हिसाब सही रहे।',
    te: 'ఎవరికైనా నగదు లేదా UPIతో తిరిగి ఇచ్చారా? గ్రూప్ లెక్కలు సరిగ్గా ఉండేలా “చెల్లించినట్లు గుర్తించండి” నొక్కండి.',
  }),
  t('join-dates', 'join-dates', {
    en: 'Someone joined the group late? They only share costs from the day they joined.',
    hi: 'कोई समूह में देर से जुड़ा? वह सिर्फ़ जुड़ने के दिन से खर्च बाँटता है।',
    te: 'ఎవరైనా గ్రూప్‌లో ఆలస్యంగా చేరారా? వారు చేరిన రోజు నుండే ఖర్చులు పంచుకుంటారు.',
  }),
  t('share-several', 'share-several', {
    en: 'A screenshot with many payments? Share it and tick the ones to add, up to 20 at once.',
    hi: 'एक स्क्रीनशॉट में कई भुगतान? उसे शेयर करें और जोड़ने वाले चुनें, एक बार में 20 तक।',
    te: 'ఒక స్క్రీన్‌షాట్‌లో చాలా చెల్లింపులా? దాన్ని షేర్ చేసి, జోడించాల్సినవి ఎంచుకోండి, ఒకేసారి 20 వరకు.',
  }, ['multiTransactionScreenshot']),
  t('inbox', 'inbox', {
    en: 'Busy right now? When you share something, tap Save for later. It waits in your Inbox.',
    hi: 'अभी व्यस्त हैं? कुछ शेयर करते समय “बाद के लिए सहेजें” टैप करें। वह आपके इनबॉक्स में रहेगा।',
    te: 'ఇప్పుడు బిజీగా ఉన్నారా? ఏదైనా షేర్ చేసేటప్పుడు “తర్వాత కోసం సేవ్ చేయండి” నొక్కండి. అది మీ ఇన్‌బాక్స్‌లో ఉంటుంది.',
  }),
  t('search-filter', 'search-filter', {
    en: 'Looking for one expense? Open the group and search by name or amount.',
    hi: 'कोई एक खर्च ढूँढ रहे हैं? समूह खोलें और नाम या राशि से खोजें।',
    te: 'ఒక ఖర్చు కోసం వెతుకుతున్నారా? గ్రూప్ తెరిచి పేరు లేదా మొత్తంతో వెతకండి.',
  }, ['expenseSearch']),
  t('insights', 'insights', {
    en: 'Where did the money go? A group’s overview shows spending by category and by day.',
    hi: 'पैसा कहाँ गया? समूह का ओवरव्यू श्रेणी और दिन के हिसाब से खर्च दिखाता है।',
    te: 'డబ్బు ఎక్కడికి వెళ్లింది? గ్రూప్ ఓవర్‌వ్యూ వర్గం, రోజు వారీగా ఖర్చును చూపిస్తుంది.',
  }, ['groupInsights']),
  t('quick-actions', 'quick-actions', {
    en: 'In a hurry? Press and hold the MoniSplit icon to jump to Scan bill or Paste transaction.',
    hi: 'जल्दी में हैं? “बिल स्कैन करें” या “लेन-देन पेस्ट करें” पर सीधे जाने के लिए MoniSplit आइकन दबाकर रखें।',
    te: 'తొందరలో ఉన్నారా? “బిల్లు స్కాన్ చేయండి” లేదా “లావాదేవీని పేస్ట్ చేయండి”కి నేరుగా వెళ్లడానికి MoniSplit ఐకాన్‌ను నొక్కి పట్టుకోండి.',
  }),
  t('offline', 'offline', {
    en: 'No signal? Keep adding expenses. They upload by themselves when you are back online.',
    hi: 'सिग्नल नहीं है? खर्च जोड़ते रहें। ऑनलाइन होने पर वे अपने-आप अपलोड हो जाएँगे।',
    te: 'సిగ్నల్ లేదా? ఖర్చులు జోడిస్తూనే ఉండండి. ఆన్‌లైన్ రాగానే అవి వాటంతట అవే అప్‌లోడ్ అవుతాయి.',
  }),
  t('export', 'export', {
    en: 'Need a copy of all the expenses? In the group’s More menu, tap Share and export to get a CSV file.',
    hi: 'सभी खर्चों की कॉपी चाहिए? समूह के “और” मेन्यू में “साझा और निर्यात करें” टैप करके CSV फ़ाइल पाएँ।',
    te: 'అన్ని ఖర్చుల కాపీ కావాలా? గ్రూప్ “మరిన్ని” మెనూలో “పంచుకోండి మరియు ఎగుమతి చేయండి” నొక్కి CSV ఫైల్ పొందండి.',
  }),
  t('lock', 'lock', {
    en: 'Want to keep your groups private? In Settings, under Privacy and device, switch on App lock.',
    hi: 'अपने समूह निजी रखना चाहते हैं? “सेटिंग” में “गोपनीयता और डिवाइस” के नीचे “ऐप लॉक” चालू करें।',
    te: 'మీ గ్రూప్‌లను ప్రైవేట్‌గా ఉంచాలా? “సెట్టింగ్‌లు”లో “గోప్యత మరియు పరికరం” కింద “యాప్ లాక్” ఆన్ చేయండి.',
  }),
  t('use-web', 'use-web', {
    en: 'On a computer? You can use your groups at monisplit.com too.',
    hi: 'कंप्यूटर पर हैं? आप अपने समूह monisplit.com पर भी इस्तेमाल कर सकते हैं।',
    te: 'కంప్యూటర్‌లో ఉన్నారా? మీ గ్రూప్‌లను monisplit.comలో కూడా ఉపయోగించవచ్చు.',
  }),
  t('sample', 'sample', {
    en: 'Want to see everything MoniSplit can do? Try a sample group with made-up friends, then delete it.',
    hi: 'देखना चाहते हैं कि MoniSplit क्या-क्या कर सकता है? नकली दोस्तों वाला एक नमूना समूह आज़माएँ, फिर उसे हटा दें।',
    te: 'MoniSplit ఏమేం చేయగలదో చూడాలనుకుంటున్నారా? కల్పిత స్నేహితులతో ఒక నమూనా గ్రూప్ ప్రయత్నించి, తర్వాత తొలగించండి.',
  }, ['sampleGroup']),
];

export type TipState = { seen: string[]; lastDay: string | null; off: boolean };

export const EMPTY_TIP_STATE: TipState = { seen: [], lastDay: null, off: false };

/** Tips whose features are on, so a tip never points at a hidden feature. */
export function visibleTips(on: (f: Feature) => boolean = isEnabled): Tip[] {
  return TIPS.filter((x) => (x.needs ?? []).every(on));
}

/**
 * The tip to show today, or null. At most one new tip per day: once a tip is dismissed, the next one waits for
 * another day. A tip that was shown but not dismissed stays until it is. Nothing once every tip has been seen.
 */
export function tipForToday(state: TipState, today: string, tips: Tip[] = visibleTips()): Tip | null {
  if (state.off || state.lastDay === today) return null;
  return tips.find((x) => !state.seen.includes(x.id)) ?? null;
}

/** State after the person dismisses (or opens) a tip today. */
export function markTipSeen(state: TipState, id: string, today: string): TipState {
  return { ...state, seen: state.seen.includes(id) ? state.seen : [...state.seen, id], lastDay: today };
}

/** Parses stored state; anything unreadable starts fresh rather than failing. */
export function parseTipState(raw: string | null | undefined): TipState {
  if (!raw) return EMPTY_TIP_STATE;
  try {
    const v = JSON.parse(raw) as Partial<TipState>;
    return {
      seen: Array.isArray(v.seen) ? v.seen.filter((s): s is string => typeof s === 'string') : [],
      lastDay: typeof v.lastDay === 'string' ? v.lastDay : null,
      off: v.off === true,
    };
  } catch { return EMPTY_TIP_STATE; }
}

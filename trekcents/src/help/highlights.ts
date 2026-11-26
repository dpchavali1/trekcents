// Product highlights shared by the app ("What's new" card) and the web (landing tiles and "What's new").
// Every line states something the product does today; there are no numbers, ratings or testimonials, and
// nothing about bank connections (MoniSplit never connects to a bank or moves money). Like the Help text, the
// copy is authored in all three languages here. Hindi and Telugu need a native-speaker review.
import { isEnabled, type Feature } from '../config/features';
import type { HelpLang } from './content';

type L = Record<HelpLang, string>;

export type Highlight = { id: string; headline: L; proof: L; needs?: Feature[]; only?: 'app' | 'web' };

const h = (id: string, headline: L, proof: L, needs?: Feature[], only?: 'app' | 'web'): Highlight => ({ id, headline, proof, ...(needs ? { needs } : {}), ...(only ? { only } : {}) });

export const HIGHLIGHTS: Highlight[] = [
  h('share',
    { en: 'Share a bank text, skip the typing', hi: 'बैंक संदेश शेयर करें, टाइपिंग छोड़ें', te: 'బ్యాంక్ సందేశాన్ని షేర్ చేయండి, టైపింగ్ వద్దు' },
    { en: 'In the phone app, share a bank or UPI message or screenshot. On the web, paste the message into a group. It is read on your device, nothing is uploaded, and nothing is added until you confirm.',
      hi: 'फ़ोन ऐप में बैंक या UPI संदेश या स्क्रीनशॉट शेयर करें। वेब पर संदेश को समूह में पेस्ट करें। यह आपके डिवाइस पर पढ़ा जाता है, कुछ अपलोड नहीं होता, और आपकी पुष्टि तक कुछ नहीं जुड़ता।',
      te: 'ఫోన్ యాప్‌లో బ్యాంక్ లేదా UPI సందేశం, స్క్రీన్‌షాట్ షేర్ చేయండి. వెబ్‌లో సందేశాన్ని గ్రూప్‌లో పేస్ట్ చేయండి. ఇది మీ డివైస్‌లోనే చదవబడుతుంది, ఏదీ అప్‌లోడ్ కాదు, మీరు నిర్ధారించే వరకు ఏదీ జోడించబడదు.' },
    ['smartParserV2']),
  // Item reading is phone-only: the web reads only a bill photo's total (web/src/routes/ItemizeFields.tsx), so the proof says so.
  h('scan',
    { en: 'Snap the bill, split it item by item', hi: 'बिल की फ़ोटो लें, आइटम-दर-आइटम बाँटें', te: 'బిల్లు ఫోటో తీయండి, ఐటమ్ వారీగా పంచండి' },
    { en: 'In the phone app, tap Scan bill and take or pick a photo. MoniSplit reads the total and the items, you tick what is being shared, and tax and tip are split fairly. On the web, a bill photo fills in the total. The photo is read on your device.',
      hi: 'फ़ोन ऐप में “बिल स्कैन करें” दबाएँ और फ़ोटो लें या चुनें। MoniSplit कुल राशि और आइटम पढ़ता है, आप चुनते हैं कि क्या बाँटा जा रहा है, और कर व टिप सही ढंग से बँटते हैं। वेब पर बिल की फ़ोटो से कुल राशि भर जाती है। फ़ोटो आपके डिवाइस पर ही पढ़ी जाती है।',
      te: 'ఫోన్ యాప్‌లో “బిల్లు స్కాన్ చేయండి” నొక్కి ఫోటో తీయండి లేదా ఎంచుకోండి. MoniSplit మొత్తాన్ని, ఐటమ్‌లను చదువుతుంది, ఏవి పంచుకుంటున్నారో మీరు టిక్ చేస్తారు, పన్ను, టిప్ న్యాయంగా పంచబడతాయి. వెబ్‌లో బిల్లు ఫోటోతో మొత్తం నిండుతుంది. ఫోటో మీ డివైస్‌లోనే చదవబడుతుంది.' },
    ['receiptItemization', 'advancedSplits']),
  h('splits',
    { en: 'Split it the way it really happened', hi: 'जैसा हुआ, वैसा बाँटें', te: 'నిజంగా జరిగినట్లే విభజించండి' },
    { en: 'Exact amounts, percentages, shares, several people paying, or a receipt item by item with tax and tip.',
      hi: 'सटीक राशि, प्रतिशत, हिस्से, कई लोगों का भुगतान, या कर और टिप के साथ रसीद आइटम-दर-आइटम।',
      te: 'ఖచ్చితమైన మొత్తాలు, శాతాలు, వాటాలు, అనేకమంది చెల్లింపు, లేదా పన్ను, టిప్‌తో రసీదును ఐటమ్ వారీగా.' },
    ['advancedSplits']),
  h('offline',
    { en: 'Works when your signal does not', hi: 'सिग्नल न हो तब भी चलता है', te: 'సిగ్నల్ లేకపోయినా పనిచేస్తుంది' },
    { en: 'On the phone, expenses are saved first on the device and upload when you are back online.',
      hi: 'फ़ोन पर खर्च पहले डिवाइस में सहेजे जाते हैं और ऑनलाइन होने पर अपलोड होते हैं।',
      te: 'ఫోన్‌లో ఖర్చులు ముందు డివైస్‌లో సేవ్ అవుతాయి, ఆన్‌లైన్ రాగానే అప్‌లోడ్ అవుతాయి.' }),
  h('exact',
    { en: 'Math that always adds up', hi: 'हिसाब जो हमेशा मिलता है', te: 'ఎల్లప్పుడూ సరిపోయే లెక్క' },
    { en: 'Amounts are kept in whole paise or cents, so every split adds up to the total.',
      hi: 'राशि पूरे पैसे या सेंट में रखी जाती है, इसलिए हर बँटवारे का जोड़ कुल के बराबर रहता है।',
      te: 'మొత్తాలు పూర్తి పైసలు లేదా సెంట్లలో ఉంటాయి, కాబట్టి ప్రతి విభజన మొత్తానికి సమానం.' }),
  h('latecomers',
    { en: 'Latecomers do not pay for the past', hi: 'देर से जुड़ने वाले पुराने खर्च नहीं भरते', te: 'ఆలస్యంగా చేరినవారికి పాత ఖర్చులు పడవు' },
    { en: 'Everyone has a join date. By default people share costs from the day they joined, and you can include them earlier if you want.',
      hi: 'हर किसी की जुड़ने की तारीख होती है। सामान्यतः लोग जुड़ने के दिन से खर्च बाँटते हैं, और चाहें तो उन्हें पहले से शामिल कर सकते हैं।',
      te: 'ప్రతి ఒక్కరికీ చేరిన తేదీ ఉంటుంది. సాధారణంగా చేరిన రోజు నుండే ఖర్చులు పంచుకుంటారు; కావాలంటే ముందు నుండే చేర్చవచ్చు.' }),
  h('control',
    { en: 'Nothing happens without your yes', hi: 'आपकी हाँ के बिना कुछ नहीं होता', te: 'మీ అంగీకారం లేకుండా ఏదీ జరగదు' },
    { en: 'Shared items need your confirmation, recurring expenses wait for Add or Skip, and requests are reminders. MoniSplit never moves money.',
      hi: 'शेयर की गई चीज़ों को आपकी पुष्टि चाहिए, आवर्ती खर्च “जोड़ें” या “छोड़ें” का इंतज़ार करते हैं, और अनुरोध केवल याद दिलाते हैं। MoniSplit पैसे नहीं भेजता।',
      te: 'షేర్ చేసినవాటికి మీ నిర్ధారణ కావాలి, పునరావృత ఖర్చులు “జోడించండి” లేదా “దాటవేయండి” కోసం వేచి ఉంటాయి, అభ్యర్థనలు గుర్తుచేయడం మాత్రమే. MoniSplit డబ్బు కదపదు.' }),
];

/** Tiles to show now: any whose rollout flags are off are left out, so a tile never sells a hidden feature. */
export function visibleHighlights(on: (f: Feature) => boolean = isEnabled): Highlight[] {
  return HIGHLIGHTS.filter((x) => (x.needs ?? []).every(on));
}

// "What's new": bump the id when there is something new to say; a person who dismissed an older id sees it once.
export const WHATS_NEW_ID = '2026-11-scan-bill';

/** True when the card should show: an older release's card was the last one recorded. Nothing recorded means a
 * fresh install: everything is new to that person, so the card stays hidden (the store records the current id). */
export function shouldShowWhatsNew(seenId: string | null | undefined, current: string = WHATS_NEW_ID): boolean {
  return !!seenId && seenId !== current;
}

export const WHATS_NEW: Highlight[] = [
  h('wn-scan-items',
    { en: 'Scan a bill, tick what you shared', hi: 'बिल स्कैन करें, जो बाँटा उसे चुनें', te: 'బిల్లు స్కాన్ చేసి, పంచుకున్నవి టిక్ చేయండి' },
    { en: 'Tap Scan bill and take or pick a photo. Untick anything only you had, then split the rest item by item, with tax and tip shared fairly.',
      hi: '“बिल स्कैन करें” दबाएँ और फ़ोटो लें या चुनें। जो सिर्फ़ आपने लिया उसका निशान हटाएँ, फिर बाकी को आइटम-दर-आइटम बाँटें, कर और टिप सही ढंग से बँटते हैं।',
      te: '“బిల్లు స్కాన్ చేయండి” నొక్కి ఫోటో తీయండి లేదా ఎంచుకోండి. మీరు మాత్రమే తీసుకున్నవాటి టిక్ తీసేయండి, మిగతావి ఐటమ్ వారీగా పంచండి; పన్ను, టిప్ న్యాయంగా పంచబడతాయి.' },
    ['receiptItemization', 'advancedSplits'], 'app'),
  h('wn-owner-confirm',
    { en: 'No more stuck payments', hi: 'अब कोई भुगतान अटका नहीं रहेगा', te: 'ఇక చెల్లింపులు ఆగిపోవు' },
    { en: 'If the person you paid has not confirmed in 2 days, the group owner can confirm it for them.', hi: 'जिसे आपने पैसे दिए उसने 2 दिन में पुष्टि नहीं की, तो समूह का मालिक उसकी ओर से पुष्टि कर सकता है।', te: 'మీరు చెల్లించిన వ్యక్తి 2 రోజుల్లో నిర్ధారించకపోతే, గ్రూప్ యజమాని వారి తరఫున నిర్ధారించవచ్చు.' }),
  h('wn-view-only',
    { en: 'Show the group to anyone', hi: 'समूह किसी को भी दिखाएँ', te: 'గ్రూప్‌ను ఎవరికైనా చూపించండి' },
    { en: 'Share a view-only report link. It works for up to 30 days and you can revoke it any time.', hi: 'केवल-देखने वाला रिपोर्ट लिंक शेयर करें। यह 30 दिन तक चलता है और आप इसे कभी भी रद्द कर सकते हैं।', te: 'చూడటానికి మాత్రమే రిపోర్ట్ లింక్ షేర్ చేయండి. ఇది 30 రోజుల వరకు పనిచేస్తుంది, ఎప్పుడైనా రద్దు చేయవచ్చు.' },
    ['guestLinks']),
  h('wn-screenshots',
    { en: 'Several payments from one screenshot', hi: 'एक स्क्रीनशॉट से कई भुगतान', te: 'ఒక స్క్రీన్‌షాట్ నుండి అనేక చెల్లింపులు' },
    { en: 'Share a statement screenshot and pick which of up to 20 rows to add.', hi: 'स्टेटमेंट का स्क्रीनशॉट शेयर करें और 20 तक पंक्तियों में से चुनें कि कौन-सी जोड़नी हैं।', te: 'స్టేట్‌మెంట్ స్క్రీన్‌షాట్ షేర్ చేసి, 20 వరకు వరుసలలో ఏవి జోడించాలో ఎంచుకోండి.' },
    ['multiTransactionScreenshot'], 'app'),
  h('wn-splits',
    { en: 'More ways to split', hi: 'बाँटने के और तरीके', te: 'విభజించడానికి మరిన్ని మార్గాలు' },
    { en: 'By amount, percentage or shares, with several payers, or item by item from a receipt.', hi: 'राशि, प्रतिशत या हिस्सों से, कई भुगतानकर्ताओं के साथ, या रसीद से आइटम-दर-आइटम।', te: 'మొత్తం, శాతం లేదా వాటాలతో, అనేక చెల్లింపుదారులతో, లేదా రసీదు నుండి ఐటమ్ వారీగా.' },
    ['advancedSplits']),
  h('wn-recurring',
    { en: 'Recurring expenses', hi: 'आवर्ती खर्च', te: 'పునరావృత ఖర్చులు' },
    { en: 'Set up rent or bills once. You choose Add or Skip each time; nothing is created for you.', hi: 'किराया या बिल एक बार सेट करें। हर बार आप “जोड़ें” या “छोड़ें” चुनते हैं; आपके लिए कुछ नहीं बनता।', te: 'అద్దె లేదా బిల్లులను ఒకసారి సెట్ చేయండి. ప్రతిసారి మీరు “జోడించండి” లేదా “దాటవేయండి” ఎంచుకుంటారు; మీ కోసం ఏదీ సృష్టించబడదు.' },
    ['advancedSplits', 'recurringExpenses']),
  h('wn-requests',
    { en: 'Ask for a payment in the app', hi: 'ऐप में भुगतान माँगें', te: 'యాప్‌లో చెల్లింపు అడగండి' },
    { en: 'Send a gentle reminder with a notification. It never records a payment for anyone.', hi: 'सूचना के साथ विनम्र याद दिलाएँ। यह किसी की ओर से भुगतान दर्ज नहीं करता।', te: 'నోటిఫికేషన్‌తో మృదువుగా గుర్తు చేయండి. ఇది ఎవరి తరఫునా చెల్లింపును నమోదు చేయదు.' },
    ['settlementRequests']),
  h('wn-find',
    { en: 'Find an expense fast', hi: 'खर्च जल्दी खोजें', te: 'ఖర్చును త్వరగా కనుగొనండి' },
    { en: 'Search a group by name or amount and filter the list.', hi: 'समूह में नाम या राशि से खोजें और सूची फ़िल्टर करें।', te: 'గ్రూప్‌లో పేరు లేదా మొత్తంతో వెతికి, జాబితాను ఫిల్టర్ చేయండి.' }),
  h('wn-insights',
    { en: 'See where the money went', hi: 'देखें पैसा कहाँ गया', te: 'డబ్బు ఎక్కడికి వెళ్లిందో చూడండి' },
    { en: 'A group overview by category and by day, with the biggest expenses.', hi: 'श्रेणी और दिन के हिसाब से समूह का ओवरव्यू, सबसे बड़े खर्चों के साथ।', te: 'వర్గం, రోజు వారీగా గ్రూప్ ఓవర్‌వ్యూ, అతిపెద్ద ఖర్చులతో.' }, undefined, 'app'),
  h('wn-splitwise',
    { en: 'Bring a Splitwise group over', hi: 'Splitwise समूह यहाँ लाएँ', te: 'Splitwise గ్రూప్‌ను ఇక్కడికి తెండి' },
    { en: 'On the web, import one group CSV and review a summary before anything is added.', hi: 'वेब पर एक समूह की CSV आयात करें और कुछ जुड़ने से पहले सारांश देखें।', te: 'వెబ్‌లో ఒక గ్రూప్ CSV దిగుమతి చేసి, ఏదైనా జోడించే ముందు సారాంశం చూడండి.' }, ['splitwiseImport', 'advancedSplits'], 'web'),
];

export function visibleWhatsNew(platform: 'app' | 'web', on: (f: Feature) => boolean = isEnabled): Highlight[] {
  return WHATS_NEW.filter((x) => (!x.only || x.only === platform) && (x.needs ?? []).every(on));
}

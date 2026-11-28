// Guest report strings in Hindi and Telugu, keyed by the English text (the app's tr() convention). Entries the app
// already has are copied from src/i18n/resources.json (test/guest-report-i18n.test.ts keeps them identical); the rest
// are new to this page and await native review. The worker doesn't import the app's whole resource file, to keep its
// bundle small.
export const GUEST_STRINGS: Record<string, { hi: string; te: string }> = {
  "Group report": {"hi": "समूह रिपोर्ट", "te": "గ్రూప్ రిపోర్ట్"},
  "Summary": {"hi": "सारांश", "te": "సారాంశం"},
  "By person": {"hi": "व्यक्ति के अनुसार", "te": "వ్యక్తి వారీగా"},
  "Charts": {"hi": "चार्ट", "te": "చార్ట్‌లు"},
  "Expenses": {"hi": "खर्च", "te": "ఖర్చులు"},
  "Total spent": {"hi": "कुल खर्च", "te": "మొత్తం ఖర్చు"},
  "Name": {"hi": "नाम", "te": "పేరు"},
  "Paid": {"hi": "भुगतान", "te": "చెల్లించినది"},
  "Share": {"hi": "हिस्सा", "te": "వాటా"},
  "Balance": {"hi": "शेष", "te": "బ్యాలెన్స్"},
  "Who pays whom": {"hi": "कौन किसे देगा", "te": "ఎవరు ఎవరికి చెల్లించాలి"},
  "{0} pays {1}": {"hi": "{0}, {1} को देंगे", "te": "{0}, {1}కు చెల్లించాలి"},
  "Everyone is even. Nobody needs to pay anyone.": {"hi": "सभी का हिसाब बराबर है। कोई किसी को भुगतान नहीं करेगा।", "te": "అందరి లెక్కలు సరిపోయాయి. ఎవరూ ఎవరికీ చెల్లించాల్సిన అవసరం లేదు."},
  "Good to know": {"hi": "जानने लायक", "te": "తెలుసుకోవాల్సినవి"},
  "Not charged: {0}": {"hi": "इनसे नहीं लिया गया: {0}", "te": "వీరి వాటా లేదు: {0}"},
  "Every expense was split equally among everyone.": {"hi": "हर खर्च सबमें बराबर बँटा।", "te": "ప్రతి ఖర్చూ అందరి మధ్య సమానంగా పంచారు."},
  "Everything else ({0}) was split equally among everyone.": {"hi": "बाकी सब ({0}) सबमें बराबर बँटा।", "te": "మిగతావన్నీ ({0}) అందరి మధ్య సమానంగా పంచారు."},
  "{0} paid the most: {1} ({2} of the total)": {"hi": "{0} ने सबसे ज़्यादा भुगतान किया: {1} (कुल का {2})", "te": "{0} అత్యధికంగా చెల్లించారు: {1} (మొత్తంలో {2})"},
  "Paid nothing: {0}": {"hi": "कुछ भुगतान नहीं किया: {0}", "te": "ఏమీ చెల్లించలేదు: {0}"},
  "paid {0}": {"hi": "ने {0} चुकाए", "te": "{0} చెల్లించారు"},
  "How it adds up": {"hi": "हिसाब कैसे बना", "te": "లెక్క ఎలా వచ్చింది"},
  "Already paid back": {"hi": "पहले ही लौटाया", "te": "ఇప్పటికే తిరిగి ఇచ్చారు"},
  "Already received": {"hi": "पहले ही मिल चुका", "te": "ఇప్పటికే అందుకున్నారు"},
  "Payments": {"hi": "भुगतान", "te": "చెల్లింపులు"},
  "Payments sent {0}": {"hi": "भेजे गए भुगतान {0}", "te": "పంపిన చెల్లింపులు {0}"},
  "Payments received {0}": {"hi": "मिले भुगतान {0}", "te": "అందిన చెల్లింపులు {0}"},
  "{0} paid {1}": {"hi": "{0} ने {1} को चुकाया", "te": "{0} {1} కు చెల్లించారు"},
  "Payments between members. They are already counted in each balance.": {"hi": "सदस्यों के बीच हुए भुगतान। ये हर शेष राशि में पहले से जुड़े हैं।", "te": "సభ్యుల మధ్య జరిగిన చెల్లింపులు. ఇవి ఇప్పటికే ప్రతి బ్యాలెన్స్‌లో లెక్కించబడ్డాయి."},
  "Expenses {0} paid": {"hi": "{0} द्वारा चुकाए गए खर्च", "te": "{0} చెల్లించిన ఖర్చులు"},
  "Their share of each expense": {"hi": "हर खर्च में उनका हिस्सा", "te": "ప్రతి ఖర్చులో వారి వాటా"},
  "Where it went": {"hi": "कहाँ खर्च हुआ", "te": "ఎక్కడ ఖర్చయింది"},
  "Paid vs share": {"hi": "भुगतान बनाम हिस्सा", "te": "చెల్లించినది vs వాటా"},
  "Spending by day": {"hi": "दैनिक खर्च", "te": "రోజువారీ ఖర్చు"},
  "No expenses yet.": {"hi": "अभी कोई खर्च नहीं।", "te": "ఇంకా ఖర్చులు లేవు."},
  "All": {"hi": "सभी", "te": "అన్నీ"},
  "Split": {"hi": "बँटवारा", "te": "పంచడం"},
  "Total": {"hi": "कुल", "te": "మొత్తం"},
  "No description": {"hi": "कोई विवरण नहीं", "te": "వివరణ లేదు"},
  "Paid by {0}": {"hi": "{0} ने भुगतान किया", "te": "{0} చెల్లించారు"},
  "Shared by {0}": {"hi": "इनमें बँटा: {0}", "te": "వీరి మధ్య పంచారు: {0}"},
  "{0} each": {"hi": "हर एक का {0}", "te": "ఒక్కొక్కరికి {0}"},
  "Owes {0}": {"hi": "{0} देने हैं", "te": "{0} చెల్లించాలి"},
  "Gets back {0}": {"hi": "{0} वापस मिलेगा", "te": "{0} తిరిగి పొందుతారు"},
  "Settled": {"hi": "हिसाब बराबर", "te": "లెక్క సరిపోయింది"},
  "{0} (left)": {"hi": "{0} (छोड़ चुके)", "te": "{0} (వెళ్లిపోయారు)"},
  "{0} person": {"hi": "{0} व्यक्ति", "te": "{0} వ్యక్తి"},
  "{0} people": {"hi": "{0} लोग", "te": "{0} మంది"},
  "{0} expense": {"hi": "{0} खर्च", "te": "{0} ఖర్చు"},
  "{0} expenses": {"hi": "{0} खर्च", "te": "{0} ఖర్చులు"},
  "Food & drinks": {"hi": "खाना और पेय", "te": "ఆహారం మరియు పానీయాలు"},
  "Travel": {"hi": "यात्रा", "te": "ప్రయాణం"},
  "Fuel & tolls": {"hi": "ईंधन और टोल", "te": "ఇంధనం మరియు టోల్"},
  "Stay & accommodation": {"hi": "ठहरना और आवास", "te": "బస మరియు వసతి"},
  "Groceries & supplies": {"hi": "किराना और सामान", "te": "కిరాణా మరియు సరుకులు"},
  "Shopping": {"hi": "खरीदारी", "te": "కొనుగోళ్లు"},
  "Entertainment & activities": {"hi": "मनोरंजन और गतिविधियाँ", "te": "వినోదం మరియు కార్యకలాపాలు"},
  "Medical": {"hi": "चिकित्सा", "te": "వైద్యం"},
  "Pooja & temple": {"hi": "पूजा और मंदिर", "te": "పూజ మరియు ఆలయం"},
  "Gifts": {"hi": "उपहार", "te": "బహుమతులు"},
  "Functions & events": {"hi": "समारोह और कार्यक्रम", "te": "వేడుకలు మరియు కార్యక్రమాలు"},
  "Bills & utilities": {"hi": "बिल और सेवाएँ", "te": "బిల్లులు మరియు సేవలు"},
  "Tips & services": {"hi": "टिप और सेवाएँ", "te": "టిప్ మరియు సేవలు"},
  "Work": {"hi": "काम", "te": "పని"},
  "Other": {"hi": "अन्य", "te": "ఇతరం"},
  // New with the guest report localisation (not in the app):
  "Paid nothing.": {"hi": "कुछ भुगतान नहीं किया।", "te": "ఏమీ చెల్లించలేదు."},
  "No shares.": {"hi": "कोई हिस्सा नहीं।", "te": "వాటా లేదు."},
  "Report sections": {"hi": "रिपोर्ट के हिस्से", "te": "రిపోర్ట్ విభాగాలు"},
  "Shared group report · updated {0}": {"hi": "साझा समूह रिपोर्ट · अपडेट: {0}", "te": "షేర్ చేసిన గ్రూప్ రిపోర్ట్ · నవీకరణ: {0}"},
  "A read-only view shared by a group member. It is a snapshot of the group's shared expenses and cannot change anything. MoniSplit never moves money.": {"hi": "समूह के एक सदस्य द्वारा साझा किया गया केवल-देखने वाला पेज। यह समूह के साझा खर्चों की एक झलक है और इससे कुछ भी बदला नहीं जा सकता। MoniSplit कभी पैसे नहीं भेजता।", "te": "గ్రూప్ సభ్యుడు షేర్ చేసిన, చూడటానికి మాత్రమే ఉన్న పేజీ. ఇది గ్రూప్ షేర్డ్ ఖర్చుల స్నాప్‌షాట్, దీనితో ఏదీ మార్చలేరు. MoniSplit ఎప్పుడూ డబ్బు పంపదు."},
};

export type GuestLanguage = 'en' | 'hi' | 'te';

// The viewer's best supported language from Accept-Language (q-values honoured, ties in listed order), else English.
export function guestLanguage(acceptLanguage: string | null | undefined): GuestLanguage {
  let best: GuestLanguage = 'en', bestQ = 0;
  for (const part of (acceptLanguage ?? '').split(',').slice(0, 20)) {
    const [tag = '', ...params] = part.trim().toLowerCase().split(';');
    const base = tag.split('-')[0];
    if (base !== 'en' && base !== 'hi' && base !== 'te') continue;
    const qp = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    const q = qp ? Number(qp.slice(2)) : 1;
    if (Number.isFinite(q) && q > bestQ) { best = base; bestQ = q; }
  }
  return best;
}

// A translator for one language: the English key with {0}, {1}… filled in, or its Hindi/Telugu form.
export function guestTr(lang: GuestLanguage) {
  return (key: string, params: readonly (string | number)[] = []) => {
    const text = lang === 'en' ? key : GUEST_STRINGS[key]?.[lang] ?? key;
    return text.replace(/\{(\d+)\}/g, (m, i: string) => (params[Number(i)] != null ? String(params[Number(i)]) : m));
  };
}

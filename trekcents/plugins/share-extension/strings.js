// Share Extension UI strings. Keys are the English source text, which is also what SwiftUI looks up
// for `Text("...")` / `Button("...")` literals and what `NSLocalizedString` uses in the controller.
// The config plugin writes these to <ext>/<lang>.lproj/Localizable.strings; the system picks the
// language from the device settings. Keep every key identical across languages (a test enforces it).
module.exports.LANGUAGES = ['en', 'hi', 'te'];

module.exports.STRINGS = {
  en: {
    'Shared': 'Shared',
    'Group': 'Group',
    'Save to MoniSplit': 'Save to MoniSplit',
    'Cancel': 'Cancel',
    'Done': 'Done',
    'Shared image': 'Shared image',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'Your group list may be out of date. Open MoniSplit to refresh it.',
    'This item is too large to share to MoniSplit.': 'This item is too large to share to MoniSplit.',
    'Share one item at a time.': 'Share one item at a time.',
    "This item can't be used safely.": "This item can't be used safely.",
    'Several items are already waiting. Open MoniSplit to review them first.': 'Several items are already waiting. Open MoniSplit to review them first.',
    'Open MoniSplit once, then try again.': 'Open MoniSplit once, then try again.',
    "MoniSplit can't use this item.": "MoniSplit can't use this item.",
    'Group (optional)': 'Group (optional)',
    'No group yet': 'No group yet',
    'Saved for review in MoniSplit.': 'Saved for review in MoniSplit.',
    'It waits in your MoniSplit Inbox. Nothing is added until you review it.': 'It waits in your MoniSplit Inbox. Nothing is added until you review it.',
    'Open MoniSplit once to enable sharing.': 'Open MoniSplit once to enable sharing.',
    "MoniSplit couldn't save this. Check your free storage and try again.": "MoniSplit couldn't save this. Check your free storage and try again.",
  },
  hi: {
    'Shared': 'साझा किया गया',
    'Group': 'ग्रुप',
    'Save to MoniSplit': 'MoniSplit में सहेजें',
    'Cancel': 'रद्द करें',
    'Done': 'हो गया',
    'Shared image': 'साझा की गई छवि',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'आपकी ग्रुप सूची पुरानी हो सकती है। उसे ताज़ा करने के लिए MoniSplit खोलें।',
    'This item is too large to share to MoniSplit.': 'यह आइटम MoniSplit पर साझा करने के लिए बहुत बड़ा है।',
    'Share one item at a time.': 'एक बार में एक ही आइटम साझा करें।',
    "This item can't be used safely.": 'इस आइटम का सुरक्षित उपयोग नहीं किया जा सकता।',
    'Several items are already waiting. Open MoniSplit to review them first.': 'कई आइटम पहले से प्रतीक्षा में हैं। पहले उन्हें देखने के लिए MoniSplit खोलें।',
    'Open MoniSplit once, then try again.': 'एक बार MoniSplit खोलें, फिर दोबारा कोशिश करें।',
    "MoniSplit can't use this item.": 'MoniSplit इस आइटम का उपयोग नहीं कर सकता।',
    'Group (optional)': 'ग्रुप (वैकल्पिक)',
    'No group yet': 'अभी कोई ग्रुप नहीं',
    'Saved for review in MoniSplit.': 'MoniSplit में समीक्षा के लिए सहेजा गया।',
    'It waits in your MoniSplit Inbox. Nothing is added until you review it.': 'यह आपके MoniSplit इनबॉक्स में प्रतीक्षा करेगा। आपके देखने तक कुछ भी जोड़ा नहीं जाएगा।',
    'Open MoniSplit once to enable sharing.': 'साझा करना चालू करने के लिए एक बार MoniSplit खोलें।',
    "MoniSplit couldn't save this. Check your free storage and try again.": 'MoniSplit इसे सहेज नहीं सका। खाली स्टोरेज जाँचें और दोबारा कोशिश करें।',
  },
  te: {
    'Shared': 'షేర్ చేసినది',
    'Group': 'గ్రూప్',
    'Save to MoniSplit': 'MoniSplit లో సేవ్ చేయండి',
    'Cancel': 'రద్దు చేయండి',
    'Done': 'పూర్తయింది',
    'Shared image': 'షేర్ చేసిన చిత్రం',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'మీ గ్రూప్ జాబితా పాతదై ఉండవచ్చు. దాన్ని రిఫ్రెష్ చేయడానికి MoniSplit తెరవండి.',
    'This item is too large to share to MoniSplit.': 'ఈ అంశం MoniSplit కు షేర్ చేయడానికి చాలా పెద్దది.',
    'Share one item at a time.': 'ఒకసారి ఒక అంశాన్ని మాత్రమే షేర్ చేయండి.',
    "This item can't be used safely.": 'ఈ అంశాన్ని సురక్షితంగా ఉపయోగించలేము.',
    'Several items are already waiting. Open MoniSplit to review them first.': 'ఇప్పటికే చాలా అంశాలు వేచి ఉన్నాయి. ముందుగా వాటిని సమీక్షించడానికి MoniSplit తెరవండి.',
    'Open MoniSplit once, then try again.': 'ఒకసారి MoniSplit తెరిచి, మళ్లీ ప్రయత్నించండి.',
    "MoniSplit can't use this item.": 'MoniSplit ఈ అంశాన్ని ఉపయోగించలేదు.',
    'Group (optional)': 'గ్రూప్ (ఐచ్ఛికం)',
    'No group yet': 'ఇంకా గ్రూప్ లేదు',
    'Saved for review in MoniSplit.': 'MoniSplit లో సమీక్ష కోసం సేవ్ చేయబడింది.',
    'It waits in your MoniSplit Inbox. Nothing is added until you review it.': 'ఇది మీ MoniSplit ఇన్‌బాక్స్‌లో వేచి ఉంటుంది. మీరు సమీక్షించే వరకు ఏదీ జోడించబడదు.',
    'Open MoniSplit once to enable sharing.': 'షేరింగ్ ప్రారంభించడానికి ఒకసారి MoniSplit తెరవండి.',
    "MoniSplit couldn't save this. Check your free storage and try again.": 'MoniSplit దీన్ని సేవ్ చేయలేకపోయింది. ఖాళీ స్టోరేజ్ చూసి మళ్లీ ప్రయత్నించండి.',
  },
};

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

module.exports.toStringsFile = (lang) =>
  Object.entries(module.exports.STRINGS[lang]).map(([k, v]) => `"${esc(k)}" = "${esc(v)}";`).join('\n') + '\n';

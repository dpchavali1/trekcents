// Share Extension UI strings. Keys are the English source text, which is also what SwiftUI looks up
// for `Text("...")` / `Button("...")` literals and what `NSLocalizedString` uses in the controller.
// The config plugin writes these to <ext>/<lang>.lproj/Localizable.strings; the system picks the
// language from the device settings. Keep every key identical across languages (a test enforces it).
module.exports.LANGUAGES = ['en', 'hi', 'te'];

module.exports.STRINGS = {
  en: {
    'Shared': 'Shared',
    'Add to': 'Add to',
    'Group': 'Group',
    'Choose a group': 'Choose a group',
    'Save to MoniSplit': 'Save to MoniSplit',
    'Cancel': 'Cancel',
    'Done': 'Done',
    'Shared image': 'Shared image',
    'Saved. Open MoniSplit to review it before it becomes a group expense.': 'Saved. Open MoniSplit to review it before it becomes a group expense.',
    'Open MoniSplit, then create or join a group you can add expenses to.': 'Open MoniSplit, then create or join a group you can add expenses to.',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'Your group list may be out of date. Open MoniSplit to refresh it.',
    'Review in MoniSplit before it becomes a group expense.': 'Review in MoniSplit before it becomes a group expense.',
    'This item is too large to share to MoniSplit.': 'This item is too large to share to MoniSplit.',
    'Share one item at a time.': 'Share one item at a time.',
    "This item can't be used safely.": "This item can't be used safely.",
    'Several items are already waiting. Open MoniSplit to review them first.': 'Several items are already waiting. Open MoniSplit to review them first.',
    'Open MoniSplit once, then try again.': 'Open MoniSplit once, then try again.',
    "MoniSplit can't use this item.": "MoniSplit can't use this item.",
  },
  hi: {
    'Shared': 'साझा किया गया',
    'Add to': 'इसमें जोड़ें',
    'Group': 'ग्रुप',
    'Choose a group': 'ग्रुप चुनें',
    'Save to MoniSplit': 'MoniSplit में सहेजें',
    'Cancel': 'रद्द करें',
    'Done': 'हो गया',
    'Shared image': 'साझा की गई छवि',
    'Saved. Open MoniSplit to review it before it becomes a group expense.': 'सहेज लिया गया। ग्रुप खर्च बनने से पहले इसे देखने के लिए MoniSplit खोलें।',
    'Open MoniSplit, then create or join a group you can add expenses to.': 'MoniSplit खोलें, फिर ऐसा ग्रुप बनाएँ या उसमें शामिल हों जिसमें आप खर्च जोड़ सकें।',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'आपकी ग्रुप सूची पुरानी हो सकती है। उसे ताज़ा करने के लिए MoniSplit खोलें।',
    'Review in MoniSplit before it becomes a group expense.': 'ग्रुप खर्च बनने से पहले MoniSplit में इसकी समीक्षा करें।',
    'This item is too large to share to MoniSplit.': 'यह आइटम MoniSplit पर साझा करने के लिए बहुत बड़ा है।',
    'Share one item at a time.': 'एक बार में एक ही आइटम साझा करें।',
    "This item can't be used safely.": 'इस आइटम का सुरक्षित उपयोग नहीं किया जा सकता।',
    'Several items are already waiting. Open MoniSplit to review them first.': 'कई आइटम पहले से प्रतीक्षा में हैं। पहले उन्हें देखने के लिए MoniSplit खोलें।',
    'Open MoniSplit once, then try again.': 'एक बार MoniSplit खोलें, फिर दोबारा कोशिश करें।',
    "MoniSplit can't use this item.": 'MoniSplit इस आइटम का उपयोग नहीं कर सकता।',
  },
  te: {
    'Shared': 'షేర్ చేసినది',
    'Add to': 'దీనిలో చేర్చండి',
    'Group': 'గ్రూప్',
    'Choose a group': 'గ్రూప్‌ను ఎంచుకోండి',
    'Save to MoniSplit': 'MoniSplit లో సేవ్ చేయండి',
    'Cancel': 'రద్దు చేయండి',
    'Done': 'పూర్తయింది',
    'Shared image': 'షేర్ చేసిన చిత్రం',
    'Saved. Open MoniSplit to review it before it becomes a group expense.': 'సేవ్ చేయబడింది. ఇది గ్రూప్ ఖర్చుగా మారే ముందు సమీక్షించడానికి MoniSplit తెరవండి.',
    'Open MoniSplit, then create or join a group you can add expenses to.': 'MoniSplit తెరిచి, మీరు ఖర్చులు చేర్చగలిగే గ్రూప్‌ను సృష్టించండి లేదా అందులో చేరండి.',
    'Your group list may be out of date. Open MoniSplit to refresh it.': 'మీ గ్రూప్ జాబితా పాతదై ఉండవచ్చు. దాన్ని రిఫ్రెష్ చేయడానికి MoniSplit తెరవండి.',
    'Review in MoniSplit before it becomes a group expense.': 'గ్రూప్ ఖర్చుగా మారే ముందు MoniSplit లో సమీక్షించండి.',
    'This item is too large to share to MoniSplit.': 'ఈ అంశం MoniSplit కు షేర్ చేయడానికి చాలా పెద్దది.',
    'Share one item at a time.': 'ఒకసారి ఒక అంశాన్ని మాత్రమే షేర్ చేయండి.',
    "This item can't be used safely.": 'ఈ అంశాన్ని సురక్షితంగా ఉపయోగించలేము.',
    'Several items are already waiting. Open MoniSplit to review them first.': 'ఇప్పటికే చాలా అంశాలు వేచి ఉన్నాయి. ముందుగా వాటిని సమీక్షించడానికి MoniSplit తెరవండి.',
    'Open MoniSplit once, then try again.': 'ఒకసారి MoniSplit తెరిచి, మళ్లీ ప్రయత్నించండి.',
    "MoniSplit can't use this item.": 'MoniSplit ఈ అంశాన్ని ఉపయోగించలేదు.',
  },
};

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');

module.exports.toStringsFile = (lang) =>
  Object.entries(module.exports.STRINGS[lang]).map(([k, v]) => `"${esc(k)}" = "${esc(v)}";`).join('\n') + '\n';

// Help page content shared by the app (Settings > Help) and the web (/help).
// Each entry says where it applies; text is authored in all three languages
// here rather than in the translation tables, so a new scenario is one edit.
import { isEnabled, type Feature } from '../config/features';

export type HelpLang = 'en' | 'hi' | 'te';
export type HelpPlatform = 'app' | 'web';
type L = Record<HelpLang, string>;

// `needs` lists rollout flags that must all be on for the entry to show, so Help never describes a hidden feature.
export type HelpEntry = { id: string; on: 'both' | HelpPlatform; q: L; a: L; needs?: Feature[] };
export type HelpGroup = { id: string; title: L; entries: HelpEntry[] };

const e = (id: string, on: HelpEntry['on'], q: L, a: L, needs?: Feature[]): HelpEntry => (needs ? { id, on, q, a, needs } : { id, on, q, a });

export const HELP: HelpGroup[] = [
  {
    id: 'start',
    title: { en: 'Getting started', hi: 'शुरुआत', te: 'ప్రారంభం' },
    entries: [
      e('what', 'both',
        { en: 'What is MoniSplit?', hi: 'MoniSplit क्या है?', te: 'MoniSplit అంటే ఏమిటి?' },
        { en: 'MoniSplit keeps track of shared expenses for a trip, a home or any group. Everyone adds what they paid, and MoniSplit shows who owes whom. It never moves money itself.', hi: 'MoniSplit किसी यात्रा, घर या समूह के साझा खर्च का हिसाब रखता है। हर कोई अपना भुगतान जोड़ता है और MoniSplit दिखाता है कि किसे किसको कितना देना है। यह खुद पैसे नहीं भेजता।', te: 'MoniSplit ట్రిప్, ఇల్లు లేదా ఏ గ్రూప్ అయినా పంచుకున్న ఖర్చులను లెక్కిస్తుంది. ప్రతి ఒక్కరూ తాము చెల్లించినది జోడిస్తారు, ఎవరు ఎవరికి ఎంత ఇవ్వాలో MoniSplit చూపిస్తుంది. ఇది డబ్బును స్వయంగా పంపదు.' }),
      e('why', 'both',
        { en: 'What makes MoniSplit different?', hi: 'MoniSplit में खास क्या है?', te: 'MoniSplit ప్రత్యేకత ఏమిటి?' },
        { en: '• Your phone comes first: expenses are saved on the phone, work without internet, and upload when you are online.\n• Exact money: amounts are kept in whole paise or cents, so splits always add up to the total.\n• Fair to latecomers: people only share costs from the day they joined, unless you choose otherwise.\n• Changes need agreement: leaving, removal and (if the owner turns it on) edits and deletes ask the people affected to approve.\n• Private by design: shared messages and screenshots are read on your phone, and bill photos are shrunk with their location data removed.\n• Your language: English, Hindi and Telugu.\n\nMoniSplit keeps the record. It never moves money.',
          hi: '• फ़ोन पहले: खर्च फ़ोन में सहेजे जाते हैं, बिना इंटरनेट चलते हैं और ऑनलाइन होने पर अपलोड होते हैं।\n• सटीक हिसाब: राशि पूरे पैसे या सेंट में रखी जाती है, इसलिए बँटवारे का जोड़ हमेशा कुल के बराबर रहता है।\n• देर से जुड़ने वालों के साथ न्याय: लोग जुड़ने के दिन से ही खर्च बाँटते हैं, जब तक आप कुछ और न चुनें।\n• बदलाव के लिए सहमति: समूह छोड़ना, हटाना और (मालिक चालू करे तो) संपादन व हटाना प्रभावित लोगों से स्वीकृति माँगते हैं।\n• गोपनीयता पहले: शेयर किए संदेश और स्क्रीनशॉट आपके फ़ोन पर पढ़े जाते हैं, और बिल की फोटो छोटी करके लोकेशन डेटा हटाया जाता है।\n• आपकी भाषा: अंग्रेज़ी, हिंदी और तेलुगु।\n\nMoniSplit रिकॉर्ड रखता है। यह पैसे नहीं भेजता।',
          te: '• ముందు ఫోన్: ఖర్చులు ఫోన్‌లో సేవ్ అవుతాయి, ఇంటర్నెట్ లేకుండా పనిచేస్తాయి, ఆన్‌లైన్ రాగానే అప్‌లోడ్ అవుతాయి.\n• ఖచ్చితమైన లెక్క: మొత్తాలు పూర్తి పైసలు లేదా సెంట్లలో ఉంటాయి, కాబట్టి విభజన మొత్తం ఎల్లప్పుడూ కూడికకు సమానం.\n• ఆలస్యంగా చేరినవారికి న్యాయం: మీరు వేరేగా ఎంచుకుంటే తప్ప, చేరిన రోజు నుండే ఖర్చులు పంచుకుంటారు.\n• మార్పులకు అంగీకారం: గ్రూప్ వదలడం, తొలగింపు మరియు (యజమాని ఆన్ చేస్తే) సవరణలు, తొలగింపులు ప్రభావితమైనవారి ఆమోదం అడుగుతాయి.\n• గోప్యతకు ప్రాధాన్యం: షేర్ చేసిన సందేశాలు, స్క్రీన్‌షాట్లు మీ ఫోన్‌లోనే చదవబడతాయి; బిల్ ఫోటోలు చిన్నవి చేసి లొకేషన్ డేటా తొలగిస్తారు.\n• మీ భాషలో: ఇంగ్లీష్, హిందీ, తెలుగు.\n\nMoniSplit రికార్డు ఉంచుతుంది. డబ్బు కదపదు.' }),
      e('create', 'both',
        { en: 'How do I create a group?', hi: 'समूह कैसे बनाऊँ?', te: 'గ్రూప్‌ను ఎలా సృష్టించాలి?' },
        { en: 'On Home, choose Create a group, give it a name and a currency, and add the people who share the costs. You become the group owner.', hi: 'होम पर “समूह बनाएँ” चुनें, नाम और मुद्रा दें, और खर्च बाँटने वाले लोगों को जोड़ें। आप समूह के मालिक बन जाते हैं।', te: 'హోమ్‌లో “గ్రూప్ సృష్టించండి” ఎంచుకుని, పేరు మరియు కరెన్సీ ఇచ్చి, ఖర్చులు పంచుకునే వారిని జోడించండి. మీరు గ్రూప్ యజమాని అవుతారు.' }),
      e('sample', 'app',
        { en: 'Can I try the app without a real trip?', hi: 'क्या मैं असली यात्रा के बिना ऐप आज़मा सकता हूँ?', te: 'నిజమైన ట్రిప్ లేకుండా యాప్‌ను ప్రయత్నించవచ్చా?' },
        { en: 'Yes. When Home has no groups, choose “Try a sample trip locally”. It stays on this phone and you can remove it any time.', hi: 'हाँ। जब होम पर कोई समूह न हो, तो “नमूना यात्रा आज़माएँ” चुनें। यह इसी फ़ोन पर रहती है और आप इसे कभी भी हटा सकते हैं।', te: 'అవును. హోమ్‌లో గ్రూప్‌లు లేనప్పుడు “నమూనా ట్రిప్ ప్రయత్నించండి” ఎంచుకోండి. ఇది ఈ ఫోన్‌లోనే ఉంటుంది, ఎప్పుడైనా తొలగించవచ్చు.' }),
      e('signin', 'web',
        { en: 'How do I sign in on the web?', hi: 'वेब पर साइन इन कैसे करूँ?', te: 'వెబ్‌లో సైన్ ఇన్ ఎలా చేయాలి?' },
        { en: 'Choose Continue with Google, or enter your email and we send a 6-digit code to type in. There is no password.', hi: '“Google से जारी रखें” चुनें, या अपना ईमेल दें; हम 6 अंकों का कोड भेजेंगे। कोई पासवर्ड नहीं है।', te: '“Google తో కొనసాగండి” ఎంచుకోండి, లేదా ఇమెయిల్ ఇస్తే 6 అంకెల కోడ్ పంపుతాము. పాస్‌వర్డ్ అవసరం లేదు.' }),
    ],
  },
  {
    id: 'people',
    title: { en: 'People and invites', hi: 'लोग और आमंत्रण', te: 'వ్యక్తులు మరియు ఆహ్వానాలు' },
    entries: [
      e('invite', 'both',
        { en: 'How do I invite someone?', hi: 'किसी को आमंत्रित कैसे करूँ?', te: 'ఒకరిని ఎలా ఆహ్వానించాలి?' },
        { en: 'Open the group and share its invite link. The link opens MoniSplit (or the web page) where the person sees the group name, who invited them and when it expires before choosing Join.', hi: 'समूह खोलें और उसका आमंत्रण लिंक साझा करें। लिंक MoniSplit (या वेब पेज) खोलता है, जहाँ व्यक्ति जुड़ने से पहले समूह का नाम, आमंत्रित करने वाला और समाप्ति समय देखता है।', te: 'గ్రూప్‌ను తెరిచి దాని ఆహ్వాన లింక్‌ను షేర్ చేయండి. లింక్ MoniSplit (లేదా వెబ్ పేజీ) తెరుస్తుంది; చేరే ముందు వ్యక్తి గ్రూప్ పేరు, ఆహ్వానించినవారు, గడువు చూస్తారు.' }),
      e('join', 'both',
        { en: 'I received an invite link. What now?', hi: 'मुझे आमंत्रण लिंक मिला है। अब क्या करूँ?', te: 'నాకు ఆహ్వాన లింక్ వచ్చింది. ఇప్పుడు ఏమి చేయాలి?' },
        { en: 'Tap or open the link, check the group details, then choose Join. If the link has expired or been revoked, ask the group owner for a new one.', hi: 'लिंक खोलें, समूह का विवरण देखें, फिर “जुड़ें” चुनें। यदि लिंक समाप्त या रद्द हो गया है, तो समूह के मालिक से नया माँगें।', te: 'లింక్‌ను తెరిచి, గ్రూప్ వివరాలు చూసి, “చేరండి” ఎంచుకోండి. లింక్ గడువు ముగిసినా లేదా రద్దయినా, యజమానిని కొత్తది అడగండి.' }),
      e('add-person', 'both',
        { en: 'Can I add someone who has no account?', hi: 'क्या मैं बिना खाते वाले व्यक्ति को जोड़ सकता हूँ?', te: 'ఖాతా లేని వ్యక్తిని జోడించవచ్చా?' },
        { en: 'Yes. Add them by name and include them in expenses. If they join later with the invite link, they can claim that name.', hi: 'हाँ। नाम से जोड़ें और खर्चों में शामिल करें। यदि वे बाद में आमंत्रण लिंक से जुड़ते हैं, तो वे उस नाम पर दावा कर सकते हैं।', te: 'అవును. పేరుతో జోడించి ఖర్చులలో చేర్చండి. వారు తరువాత ఆహ్వాన లింక్‌తో చేరితే ఆ పేరును తమదిగా ఎంచుకోవచ్చు.' }),
      e('this-is-me', 'both',
        { en: 'What do “This is me” and “This isn’t me” do?', hi: '“यह मैं हूँ” और “यह मैं नहीं हूँ” क्या करते हैं?', te: '“ఇది నేనే”, “ఇది నేను కాదు” ఏమి చేస్తాయి?' },
        { en: 'In View people, “This is me” links your account to a name already in the group so your balance and expenses are yours. “This isn’t me” undoes a wrong link.', hi: '“लोग देखें” में “यह मैं हूँ” आपके खाते को समूह में पहले से मौजूद नाम से जोड़ता है ताकि शेष राशि और खर्च आपके हों। “यह मैं नहीं हूँ” गलत जुड़ाव हटाता है।', te: '“వ్యక్తులను చూడండి”లో “ఇది నేనే” మీ ఖాతాను గ్రూప్‌లోని పేరుకు లింక్ చేస్తుంది, తద్వారా బ్యాలెన్స్, ఖర్చులు మీవి అవుతాయి. “ఇది నేను కాదు” తప్పు లింక్‌ను తొలగిస్తుంది.' }),
      e('remove', 'both',
        { en: 'How does an owner remove a member?', hi: 'मालिक किसी सदस्य को कैसे हटाए?', te: 'యజమాని సభ్యుడిని ఎలా తొలగించాలి?' },
        { en: 'Open View people, find the member and choose Remove from group. It is only shown to the owner, and only for people who have joined with their own account. Their balance has to be zero first: choose Settle, Transfer or Write off, and everyone affected has 7 days to approve under Requests. What they added stays in the group’s history.', hi: '“लोग देखें” खोलें, सदस्य चुनें और “समूह से हटाएँ” दबाएँ। यह केवल मालिक को और केवल अपने खाते से जुड़े लोगों के लिए दिखता है। पहले उनकी शेष राशि शून्य होनी चाहिए: “चुकाएँ”, “स्थानांतरित करें” या “माफ़ करें” चुनें, और प्रभावित सभी के पास अनुरोध में स्वीकृति के लिए 7 दिन हैं। उनके जोड़े खर्च इतिहास में रहते हैं।', te: '“వ్యక్తులను చూడండి” తెరిచి, సభ్యుడిని ఎంచుకుని “గ్రూప్ నుండి తొలగించండి” నొక్కండి. ఇది యజమానికి మాత్రమే, తమ ఖాతాతో చేరిన వారికి మాత్రమే కనిపిస్తుంది. ముందు వారి బ్యాలెన్స్ సున్నా కావాలి: “సెటిల్”, “బదిలీ” లేదా “మాఫీ” ఎంచుకోండి; ప్రభావితమైన అందరికీ అభ్యర్థనలలో ఆమోదించడానికి 7 రోజులుంటాయి. వారు జోడించినవి చరిత్రలో ఉంటాయి.' }),
      e('leave', 'both',
        { en: 'How do I leave a group?', hi: 'समूह कैसे छोड़ूँ?', te: 'గ్రూప్‌ను ఎలా వదిలివేయాలి?' },
        { en: 'Open the group’s options and choose Leave group. Your balance has to be zero first: choose Settle, Transfer or Write off, and everyone affected must approve (7 days, under Requests). What you added stays in the group’s history. If you are the only owner, choose Make someone else owner first.', hi: 'समूह के विकल्प खोलें और “समूह छोड़ें” चुनें। पहले आपकी शेष राशि शून्य होनी चाहिए: “चुकाएँ”, “स्थानांतरित करें” या “माफ़ करें” चुनें, और प्रभावित सभी को स्वीकृति देनी होगी (7 दिन, अनुरोध में)। आपके जोड़े खर्च इतिहास में रहते हैं। यदि आप अकेले मालिक हैं, तो पहले “किसी और को मालिक बनाएँ” चुनें।', te: 'గ్రూప్ ఎంపికలను తెరిచి “గ్రూప్ వదిలివేయండి” ఎంచుకోండి. ముందు మీ బ్యాలెన్స్ సున్నా కావాలి: “సెటిల్”, “బదిలీ” లేదా “మాఫీ” ఎంచుకోండి; ప్రభావితమైన అందరూ ఆమోదించాలి (7 రోజులు, అభ్యర్థనలలో). మీరు జోడించినవి చరిత్రలో ఉంటాయి. మీరే ఏకైక యజమాని అయితే ముందు “మరొకరిని యజమానిగా చేయండి” ఎంచుకోండి.' }),
    ],
  },
  {
    id: 'expenses',
    title: { en: 'Expenses', hi: 'खर्च', te: 'ఖర్చులు' },
    entries: [
      e('add-expense', 'both',
        { en: 'How do I add an expense?', hi: 'खर्च कैसे जोड़ूँ?', te: 'ఖర్చును ఎలా జోడించాలి?' },
        { en: 'Open the group and choose Add expense. Enter the amount, who paid, who shared it (everyone, or only some people; the amount is split equally), then save.', hi: 'समूह खोलें और “खर्च जोड़ें” चुनें। राशि, भुगतान करने वाला, कौन-कौन बाँटेगा (सब लोग या कुछ लोग; राशि बराबर बँटती है) भरकर सहेजें।', te: 'గ్రూప్ తెరిచి “ఖర్చు చేర్చండి” ఎంచుకోండి. మొత్తం, ఎవరు చెల్లించారు, ఎవరెవరు పంచుకున్నారు (అందరూ లేదా కొందరు; మొత్తం సమానంగా విభజించబడుతుంది) నమోదు చేసి సేవ్ చేయండి.' }),
      e('currency', 'both',
        { en: 'Can I use different currencies?', hi: 'क्या मैं अलग-अलग मुद्राएँ उपयोग कर सकता हूँ?', te: 'వేర్వేరు కరెన్సీలు వాడవచ్చా?' },
        { en: 'Yes. Pick a currency on each expense. Totals stay in the currency they were entered in. The default for new groups can be changed in Settings; it does not change existing groups.', hi: 'हाँ। हर खर्च पर मुद्रा चुनें। कुल राशि उसी मुद्रा में रहती है जिसमें दर्ज हुई। नए समूहों की डिफ़ॉल्ट मुद्रा सेटिंग्स में बदली जा सकती है; इससे मौजूदा समूह नहीं बदलते।', te: 'అవును. ప్రతి ఖర్చుపై కరెన్సీ ఎంచుకోండి. మొత్తాలు నమోదు చేసిన కరెన్సీలోనే ఉంటాయి. కొత్త గ్రూప్‌ల డిఫాల్ట్‌ను సెట్టింగ్స్‌లో మార్చవచ్చు; ఇప్పటి గ్రూప్‌లు మారవు.' }),
      e('edit', 'both',
        { en: 'How do I edit, delete or restore an expense?', hi: 'खर्च को संपादित, हटाएँ या वापस कैसे लाऊँ?', te: 'ఖర్చును సవరించడం, తొలగించడం, తిరిగి తెచ్చుకోవడం ఎలా?' },
        { en: 'Tap the expense to edit or delete it. A deleted expense can be restored, and the expense history shows who changed what and when.', hi: 'खर्च पर टैप करके संपादित या हटाएँ। हटाया गया खर्च वापस लाया जा सकता है, और खर्च का इतिहास दिखाता है कि किसने क्या और कब बदला।', te: 'ఖర్చును నొక్కి సవరించండి లేదా తొలగించండి. తొలగించిన ఖర్చును తిరిగి తెచ్చుకోవచ్చు; చరిత్ర ఎవరు ఏమి ఎప్పుడు మార్చారో చూపిస్తుంది.' }),
      e('approval', 'both',
        { en: 'Why am I asked to approve or decline a change?', hi: 'मुझसे बदलाव स्वीकार या अस्वीकार करने को क्यों कहा गया?', te: 'మార్పును ఆమోదించమని లేదా తిరస్కరించమని ఎందుకు అడిగారు?' },
        { en: 'Leaving, removal, and (when the owner turns on “Approval for edits and deletes” in the group options) changing or deleting an expense all ask the people affected to agree first. Open Requests, review the details and approve or decline.', hi: 'समूह छोड़ना, हटाना, और (जब मालिक समूह विकल्पों में “संपादन और हटाने के लिए स्वीकृति” चालू करे) खर्च बदलना या हटाना, सभी में प्रभावित लोगों से पहले सहमति ली जाती है। अनुरोध खोलें, विवरण देखें और स्वीकार या अस्वीकार करें।', te: 'గ్రూప్ వదలడం, తొలగింపు, మరియు (యజమాని గ్రూప్ ఎంపికలలో “సవరణలు, తొలగింపులకు ఆమోదం” ఆన్ చేసినప్పుడు) ఖర్చును మార్చడం లేదా తొలగించడం — అన్నింటికీ ముందు ప్రభావితమైన వారి అంగీకారం అడుగుతారు. అభ్యర్థనలు తెరిచి వివరాలు చూసి ఆమోదించండి లేదా తిరస్కరించండి.' }),
    ],
  },
  {
    id: 'adding',
    title: { en: 'Ways to add an expense', hi: 'खर्च जोड़ने के तरीके', te: 'ఖర్చు జోడించే మార్గాలు' },
    entries: [
      e('ways', 'app',
        { en: 'What are all the ways to add to a group?', hi: 'समूह में जोड़ने के सभी तरीके क्या हैं?', te: 'గ్రూప్‌కు జోడించే అన్ని మార్గాలు ఏమిటి?' },
        { en: '1. Type it yourself: open the group and tap Add expense.\n2. Share it from another app: share a bank or UPI message, or a screenshot or photo of one, to MoniSplit.\n3. Record a payment between people: on the group, tap Mark as paid next to a suggested payment.\n\nYou can fix or delete an expense later by tapping it. Everything works without internet and uploads when you are back online.',
          hi: '1. खुद लिखें: समूह खोलें और “खर्च जोड़ें” दबाएँ।\n2. दूसरे ऐप से शेयर करें: बैंक या UPI संदेश, या उसका स्क्रीनशॉट या फोटो MoniSplit को शेयर करें।\n3. लोगों के बीच भुगतान दर्ज करें: समूह में सुझाए गए भुगतान के पास “चुका हुआ चिह्नित करें” दबाएँ।\n\nबाद में खर्च को दबाकर ठीक या हटा सकते हैं। सब कुछ इंटरनेट के बिना भी चलता है और ऑनलाइन आने पर अपलोड हो जाता है।',
          te: '1. మీరే నమోదు చేయండి: గ్రూప్ తెరిచి “ఖర్చు చేర్చండి” నొక్కండి.\n2. మరో యాప్ నుండి షేర్ చేయండి: బ్యాంక్ లేదా UPI సందేశాన్ని, లేదా దాని స్క్రీన్‌షాట్ / ఫోటోను MoniSplit కు షేర్ చేయండి.\n3. వ్యక్తుల మధ్య చెల్లింపును నమోదు చేయండి: గ్రూప్‌లో సూచించిన చెల్లింపు పక్కన “చెల్లించినట్లు గుర్తించండి” నొక్కండి.\n\nతర్వాత ఖర్చును నొక్కి సరిచేయవచ్చు లేదా తొలగించవచ్చు. ఇంటర్నెట్ లేకుండా కూడా పని చేస్తుంది, ఆన్‌లైన్ వచ్చాక అప్‌లోడ్ అవుతుంది.' }),
      e('add-manual', 'app',
        { en: 'Adding an expense by hand', hi: 'खर्च हाथ से जोड़ना', te: 'ఖర్చును చేతితో జోడించడం' },
        { en: '1. Open the group and tap Add expense.\n2. Type the amount and what it was for (or tap a suggestion).\n3. Check who paid, the category and the date.\n4. Split: by default everyone who has joined shares it equally. Tap Change to pick only some people (still split equally).\n5. Paid in another currency? Tap “Paid in another currency”, choose it and type the rate you were charged. Totals stay in the group currency.\n6. Optional: tap Add a bill photo to take a picture or choose one from your gallery.\n7. Save.',
          hi: '1. समूह खोलें और “खर्च जोड़ें” दबाएँ।\n2. राशि लिखें और किसलिए था (या कोई सुझाव दबाएँ)।\n3. देखें कि किसने भुगतान किया, श्रेणी और तारीख।\n4. बँटवारा: सामान्यतः जुड़े हुए सभी लोग बराबर बाँटते हैं। केवल कुछ लोगों को चुनने के लिए “बदलें” दबाएँ (तब भी बराबर बँटेगा)।\n5. किसी दूसरी मुद्रा में भुगतान किया? “दूसरी मुद्रा में भुगतान” दबाएँ, मुद्रा चुनें और जो दर लगी वह लिखें। कुल राशि समूह की मुद्रा में रहती है।\n6. वैकल्पिक: “बिल की फोटो जोड़ें” दबाकर फोटो लें या गैलरी से चुनें।\n7. सहेजें।',
          te: '1. గ్రూప్ తెరిచి “ఖర్చు చేర్చండి” నొక్కండి.\n2. మొత్తం, దేనికో టైప్ చేయండి (లేదా సూచనను నొక్కండి).\n3. ఎవరు చెల్లించారో, వర్గం, తేదీ చూడండి.\n4. విభజన: సాధారణంగా చేరిన అందరూ సమానంగా పంచుకుంటారు. కొందరినే ఎంచుకోవడానికి “మార్చండి” నొక్కండి (అప్పుడూ సమానంగానే).\n5. వేరే కరెన్సీలో చెల్లించారా? “ఇతర కరెన్సీలో చెల్లించారు” నొక్కి, కరెన్సీని ఎంచుకుని, మీకు వేసిన రేటును టైప్ చేయండి. మొత్తాలు గ్రూప్ కరెన్సీలోనే ఉంటాయి.\n6. ఐచ్ఛికం: “బిల్లు ఫోటో చేర్చండి” నొక్కి ఫోటో తీయండి లేదా గ్యాలరీ నుండి ఎంచుకోండి.\n7. సేవ్ చేయండి.' }),
      e('share-text', 'app',
        { en: 'Sharing a bank or UPI message to MoniSplit', hi: 'बैंक या UPI संदेश MoniSplit को शेयर करना', te: 'బ్యాంక్ లేదా UPI సందేశాన్ని MoniSplit కు షేర్ చేయడం' },
        { en: '1. In your messages or notifications app, select the text of the alert and tap Share.\n2. Choose MoniSplit.\n3. Pick the group (on iPhone you pick the group right in the share sheet and tap Save to MoniSplit, then open MoniSplit).\n4. MoniSplit shows what it understood. Check it, fix anything, then tap Add expense.\n\nNothing is added until you tap Add expense. You can only add to groups where you are allowed to add expenses.',
          hi: '1. अपने संदेश या नोटिफिकेशन में अलर्ट का टेक्स्ट चुनकर “शेयर” दबाएँ।\n2. MoniSplit चुनें।\n3. समूह चुनें (iPhone में समूह शेयर शीट में ही चुनकर “Save to MoniSplit” दबाएँ, फिर MoniSplit खोलें)।\n4. MoniSplit दिखाएगा कि उसने क्या समझा। जाँचें, ज़रूरत हो तो सुधारें, फिर “खर्च जोड़ें” दबाएँ।\n\n“खर्च जोड़ें” दबाने तक कुछ भी नहीं जुड़ता। आप केवल उन्हीं समूहों में जोड़ सकते हैं जहाँ आपको खर्च जोड़ने की अनुमति है।',
          te: '1. మీ సందేశాలు లేదా నోటిఫికేషన్లలో అలర్ట్ టెక్స్ట్‌ను ఎంచుకుని “షేర్” నొక్కండి.\n2. MoniSplit ఎంచుకోండి.\n3. గ్రూప్‌ను ఎంచుకోండి (iPhone లో షేర్ షీట్‌లోనే గ్రూప్‌ను ఎంచుకుని “Save to MoniSplit” నొక్కి, తర్వాత MoniSplit తెరవండి).\n4. MoniSplit తనకు అర్థమైనది చూపిస్తుంది. పరిశీలించి, అవసరమైతే సరిచేసి, “ఖర్చు చేర్చండి” నొక్కండి.\n\n“ఖర్చు చేర్చండి” నొక్కేవరకు ఏదీ జోడించబడదు. ఖర్చులు జోడించడానికి అనుమతి ఉన్న గ్రూప్‌లలో మాత్రమే జోడించగలరు.' }),
      e('share-image', 'app',
        { en: 'Sharing a screenshot or photo', hi: 'स्क्रीनशॉट या फोटो शेयर करना', te: 'స్క్రీన్‌షాట్ లేదా ఫోటోను షేర్ చేయడం' },
        { en: '1. Open the screenshot or photo, tap Share and choose MoniSplit (one JPEG or PNG image at a time).\n2. Pick the group.\n3. On Android, MoniSplit reads the text in the image on your phone and fills in what it finds (English text only). Check it, then tap Add expense.\n4. On iPhone, reading text from images is not available in every version yet. If the form opens blank, type the details or attach the image as a receipt.\n\nIf it cannot read the image you can still type the details yourself. You can keep the image as the bill photo; it is shrunk and its location data removed first.',
          hi: '1. स्क्रीनशॉट या फोटो खोलें, “शेयर” दबाएँ और MoniSplit चुनें (एक बार में एक JPEG या PNG इमेज)।\n2. समूह चुनें।\n3. Android पर MoniSplit आपके फोन पर ही इमेज का टेक्स्ट पढ़कर जो मिले वह भर देता है। जाँचें, फिर “खर्च जोड़ें” दबाएँ।\n4. iPhone पर इमेज से टेक्स्ट पढ़ना जोड़ा जा रहा है। तब तक इमेज से खाली फॉर्म खुलता है और आप उसे रसीद के रूप में जोड़ सकते हैं।\n\nइमेज न पढ़ी जा सके तो आप खुद विवरण लिख सकते हैं। आप इमेज को बिल की फोटो के रूप में रख सकते हैं; पहले उसे छोटा किया जाता है और लोकेशन डेटा हटाया जाता है।',
          te: '1. స్క్రీన్‌షాట్ లేదా ఫోటో తెరిచి, “షేర్” నొక్కి MoniSplit ఎంచుకోండి (ఒకసారి ఒక JPEG లేదా PNG చిత్రం).\n2. గ్రూప్‌ను ఎంచుకోండి.\n3. Android లో MoniSplit మీ ఫోన్‌లోనే చిత్రంలోని టెక్స్ట్‌ను చదివి దొరికినది నింపుతుంది. పరిశీలించి, “ఖర్చు చేర్చండి” నొక్కండి.\n4. iPhone లో చిత్రాల నుండి టెక్స్ట్ చదవడం జోడించబడుతోంది. అప్పటివరకు చిత్రంతో ఖాళీ ఫారం తెరుచుకుంటుంది, దాన్ని రసీదుగా జోడించవచ్చు.\n\nచిత్రాన్ని చదవలేకపోతే వివరాలను మీరే టైప్ చేయవచ్చు. చిత్రాన్ని బిల్ ఫోటోగా ఉంచవచ్చు; ముందుగా దాన్ని చిన్నదిగా చేసి లొకేషన్ డేటాను తొలగిస్తారు.' }),
      e('share-review', 'app',
        { en: 'What do I see after sharing?', hi: 'शेयर करने के बाद मुझे क्या दिखता है?', te: 'షేర్ చేసిన తర్వాత నాకు ఏమి కనిపిస్తుంది?' },
        { en: 'MoniSplit fills in the amount, what it was for, the date and who paid. Then:\n\n• One-tap card: if everything is clear and the currency matches the group\'s, you get an Add expense card. Tap Add expense to save, or Edit to change something first.\n• Several amounts: if the message mentions more than one amount, tap the one that was paid.\n• Assumed dollars: if the message only has a $ sign, MoniSplit says it assumed US dollars. Confirm the currency or change it.\n• Warnings: a notice appears if it looks pending, a fee, a transfer, a cash withdrawal, a subscription, a refund, a failed payment, money received or just a verification code. Add it only if it really is a shared expense.\n• Could not read it: you land on the normal form to type it yourself.\n\nYou can always tap Cancel. Nothing is added without your confirmation.',
          hi: 'MoniSplit राशि, किसलिए, तारीख और किसने भुगतान किया भर देता है। फिर:\n\n• एक-टैप कार्ड: सब कुछ साफ़ हो तो “खर्च जोड़ें” कार्ड मिलता है। सहेजने के लिए “खर्च जोड़ें” दबाएँ, या पहले कुछ बदलने के लिए “संपादित करें”।\n• कई राशियाँ: संदेश में एक से ज़्यादा राशि हों तो जो चुकाई गई वह दबाएँ।\n• मान लिए गए डॉलर: संदेश में केवल $ चिह्न हो तो MoniSplit बताता है कि उसने अमेरिकी डॉलर मान लिया। मुद्रा की पुष्टि करें या बदलें।\n• चेतावनियाँ: लंबित, शुल्क, ट्रांसफर, नकद निकासी, सब्सक्रिप्शन, रिफंड, असफल भुगतान, प्राप्त धन या केवल सत्यापन कोड जैसा दिखे तो सूचना आती है। इसे तभी जोड़ें जब यह सच में साझा खर्च हो।\n• पढ़ा न जा सके: आप सामान्य फॉर्म पर पहुँचते हैं और खुद लिख सकते हैं।\n\nआप कभी भी “रद्द करें” दबा सकते हैं। आपकी पुष्टि के बिना कुछ नहीं जुड़ता।',
          te: 'MoniSplit మొత్తం, దేనికి, తేదీ, ఎవరు చెల్లించారు అన్నవి నింపుతుంది. తర్వాత:\n\n• ఒక్క-ట్యాప్ కార్డ్: అంతా స్పష్టంగా ఉంటే “ఖర్చు చేర్చండి” కార్డ్ వస్తుంది. సేవ్ చేయడానికి “ఖర్చు చేర్చండి” నొక్కండి, లేదా ముందు మార్చడానికి “సవరించండి”.\n• అనేక మొత్తాలు: సందేశంలో ఒకటి కంటే ఎక్కువ మొత్తాలు ఉంటే, చెల్లించిన దాన్ని నొక్కండి.\n• ఊహించిన డాలర్లు: సందేశంలో $ గుర్తు మాత్రమే ఉంటే MoniSplit అమెరికన్ డాలర్లుగా ఊహించినట్లు చెబుతుంది. కరెన్సీని నిర్ధారించండి లేదా మార్చండి.\n• హెచ్చరికలు: పెండింగ్, ఫీజు, ట్రాన్స్‌ఫర్, నగదు ఉపసంహరణ, సబ్‌స్క్రిప్షన్, రీఫండ్, విఫల చెల్లింపు, వచ్చిన డబ్బు లేదా కేవలం ధృవీకరణ కోడ్ లాగా ఉంటే నోటీసు వస్తుంది. నిజంగా పంచుకున్న ఖర్చు అయితేనే జోడించండి.\n• చదవలేకపోతే: మామూలు ఫారంలోకి వెళ్తారు, మీరే టైప్ చేయవచ్చు.\n\nఎప్పుడైనా “రద్దు” నొక్కవచ్చు. మీ నిర్ధారణ లేకుండా ఏదీ జోడించబడదు.' }),
      e('share-duplicates', 'app',
        { en: 'What does “may already be there” mean?', hi: '“पहले से हो सकता है” का क्या मतलब है?', te: '“ఇప్పటికే ఉండవచ్చు” అంటే ఏమిటి?' },
        { en: 'Before you add a shared item, MoniSplit checks the group’s recent expenses. If one has the same amount (and a similar date or description), you see “This may already be in the group” or “very likely already in the group”.\n\nTap View existing to look, or Add anyway if it is a separate purchase. It is only a warning; the choice is yours.',
          hi: 'शेयर की गई चीज़ जोड़ने से पहले MoniSplit समूह के हाल के खर्च देखता है। किसी की राशि वही हो (और तारीख या विवरण मिलता-जुलता हो) तो “यह समूह में पहले से हो सकता है” या “बहुत संभव है कि पहले से है” दिखता है।\n\nदेखने के लिए “मौजूदा देखें” दबाएँ, या अलग खरीदारी हो तो “फिर भी जोड़ें”। यह केवल चेतावनी है; फैसला आपका है।',
          te: 'షేర్ చేసినదాన్ని జోడించే ముందు MoniSplit గ్రూప్‌లోని ఇటీవలి ఖర్చులను చూస్తుంది. ఒకదాని మొత్తం అదే ఉండి (తేదీ లేదా వివరణ దగ్గరగా ఉంటే) “ఇది గ్రూప్‌లో ఇప్పటికే ఉండవచ్చు” లేదా “ఇప్పటికే ఉండే అవకాశం ఎక్కువ” అని కనిపిస్తుంది.\n\nచూడటానికి “ఉన్నదాన్ని చూడండి” నొక్కండి, వేరే కొనుగోలు అయితే “అయినా జోడించండి”. ఇది హెచ్చరిక మాత్రమే; నిర్ణయం మీదే.' }),
      e('share-limits', 'app',
        { en: 'How long does a shared item wait? What about app lock?', hi: 'शेयर की गई चीज़ कितनी देर रुकती है? ऐप लॉक का क्या?', te: 'షేర్ చేసినది ఎంతసేపు ఉంటుంది? యాప్ లాక్ సంగతి?' },
        { en: 'For your privacy a shared item is kept briefly: 30 minutes on Android, up to 24 hours on iPhone until you open MoniSplit. If it expires, MoniSplit says so; just share it again.\n\nIf you use app lock, a shared item is not shown until you unlock MoniSplit. You can share one item at a time; if several are waiting, they open one by one.',
          hi: 'आपकी गोपनीयता के लिए शेयर की गई चीज़ केवल 30 मिनट रखी जाती है। समय निकल जाए तो MoniSplit बता देता है; बस दोबारा शेयर करें।\n\nऐप लॉक इस्तेमाल करते हैं तो MoniSplit अनलॉक करने तक शेयर की गई चीज़ नहीं दिखती। एक बार में एक चीज़ शेयर करें; कई इंतज़ार में हों तो वे एक-एक करके खुलती हैं।',
          te: 'మీ గోప్యత కోసం షేర్ చేసినది కేవలం 30 నిమిషాలే ఉంచబడుతుంది. గడువు ముగిస్తే MoniSplit చెబుతుంది; మళ్లీ షేర్ చేయండి.\n\nయాప్ లాక్ వాడితే, మీరు MoniSplit ను అన్‌లాక్ చేసే వరకు షేర్ చేసినది కనిపించదు. ఒకసారి ఒకదాన్ని షేర్ చేయండి; అనేకం వేచి ఉంటే అవి ఒక్కొక్కటిగా తెరుచుకుంటాయి.' }),
      e('share-several', 'app',
        { en: 'A screenshot with several expenses', hi: 'कई खर्चों वाला स्क्रीनशॉट', te: 'అనేక ఖర్చులున్న స్క్రీన్‌షాట్' },
        { en: 'If a screenshot or message lists several payments (up to 20), MoniSplit shows them as a list.\n1. Share the screenshot to MoniSplit and pick the group.\n2. Tick the payments you want. None are ticked to start with.\n3. Tap Add selected.\n4. Check and confirm each one in turn. Use Skip this one or Stop adding any time.\n\nNothing is saved until you confirm it. If a payment is already in the group, it is marked “May already be in this group”.',
          hi: 'अगर स्क्रीनशॉट या संदेश में कई भुगतान हों (अधिकतम 20), तो MoniSplit उन्हें सूची में दिखाता है।\n1. स्क्रीनशॉट MoniSplit को शेयर करें और समूह चुनें।\n2. जो भुगतान चाहिए उन पर टिक करें। शुरू में कोई चुना हुआ नहीं होता।\n3. “चुने हुए जोड़ें” दबाएँ।\n4. हर एक को बारी-बारी से जाँचें और पुष्ट करें। कभी भी “इसे छोड़ें” या “जोड़ना बंद करें” दबा सकते हैं।\n\nआपकी पुष्टि तक कुछ सहेजा नहीं जाता। कोई भुगतान समूह में पहले से हो तो उस पर “यह समूह में पहले से हो सकता है” लिखा आता है।',
          te: 'స్క్రీన్‌షాట్ లేదా సందేశంలో అనేక చెల్లింపులు ఉంటే (గరిష్ఠంగా 20), MoniSplit వాటిని జాబితాగా చూపిస్తుంది.\n1. స్క్రీన్‌షాట్‌ను MoniSplit కు షేర్ చేసి గ్రూప్‌ను ఎంచుకోండి.\n2. కావలసిన చెల్లింపులకు టిక్ చేయండి. మొదట ఏవీ టిక్ చేసి ఉండవు.\n3. “ఎంచుకున్నవి చేర్చండి” నొక్కండి.\n4. ఒక్కొక్కటిగా పరిశీలించి నిర్ధారించండి. ఎప్పుడైనా “దీన్ని వదిలేయండి” లేదా “చేర్చడం ఆపండి” నొక్కవచ్చు.\n\nమీ నిర్ధారణ వరకు ఏదీ సేవ్ కాదు. గ్రూప్‌లో ఇప్పటికే ఉన్న చెల్లింపుపై “ఇది గ్రూప్‌లో ఇప్పటికే ఉండవచ్చు” అని కనిపిస్తుంది.' },
        ['multiTransactionScreenshot']),
      e('share-privacy', 'app',
        { en: 'Privacy: what happens to what I share?', hi: 'गोपनीयता: जो मैं शेयर करता हूँ उसका क्या होता है?', te: 'గోప్యత: నేను షేర్ చేసినదానికి ఏమవుతుంది?' },
        { en: 'MoniSplit reads what you share on your phone and does not upload the message or the image. On iPhone the item waits in MoniSplit\'s private storage until you open the app. Only the cleaned-up expense you approve is saved to the group (and a bill photo only if you choose to keep it).',
          hi: 'आप जो शेयर करते हैं वह आपके फोन पर ही रहता है। MoniSplit उसे फोन पर ही पढ़ता है और संदेश या इमेज अपलोड नहीं करता। समूह में केवल वही साफ़ किया हुआ खर्च सहेजा जाता है जिसे आप मंज़ूर करें (और बिल की फोटो केवल तब जब आप उसे रखना चुनें)।',
          te: 'మీరు షేర్ చేసినది మీ ఫోన్‌లోనే ఉంటుంది. MoniSplit దాన్ని ఫోన్‌లోనే చదువుతుంది, సందేశాన్ని లేదా చిత్రాన్ని అప్‌లోడ్ చేయదు. మీరు ఆమోదించిన శుభ్రపరచిన ఖర్చు మాత్రమే గ్రూప్‌కు సేవ్ అవుతుంది (బిల్ ఫోటో మీరు ఉంచాలనుకుంటేనే).' }),
      e('share-tips', 'app',
        { en: 'Tips for better results', hi: 'बेहतर नतीजों के लिए सुझाव', te: 'మంచి ఫలితాల కోసం చిట్కాలు' },
        { en: '• Share the text of the alert rather than a photo of it; text is read more reliably.\n• Include the line with the amount and the merchant name.\n• For a screenshot, crop out everything else and keep it sharp and well lit.\n• Share one item at a time.\n• Always check the amount, who paid and the group before you tap Add expense.',
          hi: '• अलर्ट की फोटो के बजाय उसका टेक्स्ट शेयर करें; टेक्स्ट ज़्यादा भरोसेमंद ढंग से पढ़ा जाता है।\n• राशि और दुकान के नाम वाली पंक्ति शामिल करें।\n• स्क्रीनशॉट में बाकी सब कुछ काट दें और उसे साफ़ व रोशनी में रखें।\n• एक बार में एक चीज़ शेयर करें।\n• “खर्च जोड़ें” दबाने से पहले राशि, किसने भुगतान किया और समूह हमेशा जाँचें।',
          te: '• అలర్ట్ ఫోటోకు బదులు దాని టెక్స్ట్‌ను షేర్ చేయండి; టెక్స్ట్ మరింత నమ్మకంగా చదవబడుతుంది.\n• మొత్తం, వ్యాపారి పేరు ఉన్న లైన్‌ను చేర్చండి.\n• స్క్రీన్‌షాట్‌లో మిగతావన్నీ కత్తిరించి, స్పష్టంగా ఉంచండి.\n• ఒకసారి ఒకదాన్ని షేర్ చేయండి.\n• “ఖర్చు చేర్చండి” నొక్కే ముందు మొత్తం, ఎవరు చెల్లించారు, గ్రూప్‌ను ఎల్లప్పుడూ పరిశీలించండి.' }),
    ],
  },
  {
    id: 'splits',
    title: { en: 'Splitting in detail', hi: 'बँटवारा विस्तार से', te: 'విభజన వివరంగా' },
    entries: [
      e('join-dates', 'both',
        { en: 'What if someone joins the group later?', hi: 'कोई बाद में समूह में जुड़े तो क्या होगा?', te: 'ఎవరైనా తర్వాత గ్రూప్‌లో చేరితే ఏమవుతుంది?' },
        { en: 'Each person has a join date. An equal split includes everyone who had joined by the expense date, so people added later are not charged for earlier costs. You can choose to include them anyway when you add or edit an expense. On the phone, the group page lists people who joined later and offers Share earlier costs too.',
          hi: 'हर व्यक्ति की जुड़ने की तारीख होती है। बराबर बँटवारे में खर्च की तारीख तक जुड़ चुके लोग शामिल होते हैं, इसलिए बाद में जुड़े लोगों पर पुराने खर्च नहीं लगते। खर्च जोड़ते या बदलते समय आप उन्हें फिर भी शामिल कर सकते हैं। फ़ोन पर समूह पेज बाद में जुड़े लोगों को दिखाता है और “पहले के खर्च भी साझा करें” का विकल्प देता है।',
          te: 'ప్రతి వ్యక్తికి చేరిన తేదీ ఉంటుంది. సమాన విభజనలో ఖర్చు తేదీ నాటికి చేరినవారు ఉంటారు, కాబట్టి తర్వాత చేరినవారికి పాత ఖర్చులు పడవు. ఖర్చు జోడించేటప్పుడు లేదా సవరించేటప్పుడు వారిని అయినా చేర్చవచ్చు. ఫోన్‌లో గ్రూప్ పేజీ తర్వాత చేరినవారిని చూపి, “మునుపటి ఖర్చులు కూడా పంచుకోండి” ఎంపిక ఇస్తుంది.' }),
      e('advanced-splits', 'both',
        { en: 'Splitting by amount, percentage or shares', hi: 'राशि, प्रतिशत या हिस्सों से बँटवारा', te: 'మొత్తం, శాతం లేదా వాటాలతో విభజన' },
        { en: 'Not everyone shares equally. When adding or editing an expense, open the split options:\n1. By amount: type what each person owes. Together they must equal the total.\n2. By percentage: type each person’s percentage. They must add up to 100. Leave someone out with 0.\n3. By shares: type whole numbers. Someone with 2 shares pays twice as much as someone with 1. Leave someone out with 0.\n4. Check the totals shown, then save.\n\nMoniSplit works in whole minor units (paise, cents), so there are no rounding drifts. Any odd leftover paisa is given out in a fixed way and the parts always add up to the total.',
          hi: 'हर कोई बराबर नहीं बाँटता। खर्च जोड़ते या बदलते समय बँटवारे के विकल्प खोलें:\n1. राशि के अनुसार: हर व्यक्ति की देनदारी लिखें। कुल मिलाकर पूरी राशि के बराबर होनी चाहिए।\n2. प्रतिशत के अनुसार: हर व्यक्ति का प्रतिशत लिखें। जोड़ 100 होना चाहिए। किसी को बाहर रखने के लिए 0 लिखें।\n3. हिस्सों के अनुसार: पूर्ण संख्याएँ लिखें। 2 हिस्से वाला 1 हिस्से वाले से दोगुना देता है। किसी को बाहर रखने के लिए 0 लिखें।\n4. दिखाए गए जोड़ जाँचें, फिर सहेजें।\n\nMoniSplit सबसे छोटी इकाई (पैसे, सेंट) में हिसाब करता है, इसलिए पूर्णांकन की गड़बड़ी नहीं होती। बचा हुआ एक-दो पैसा तय तरीके से बाँटा जाता है और हिस्सों का जोड़ हमेशा कुल के बराबर रहता है।',
          te: 'అందరూ సమానంగా పంచుకోరు. ఖర్చు జోడించేటప్పుడు లేదా సవరించేటప్పుడు విభజన ఎంపికలు తెరవండి:\n1. మొత్తం ప్రకారం: ప్రతి వ్యక్తి ఇవ్వాల్సినది టైప్ చేయండి. అన్నీ కలిపి మొత్తానికి సమానం కావాలి.\n2. శాతం ప్రకారం: ప్రతి వ్యక్తి శాతం టైప్ చేయండి. మొత్తం 100 కావాలి. ఒకరిని మినహాయించడానికి 0 ఇవ్వండి.\n3. వాటాల ప్రకారం: పూర్ణ సంఖ్యలు టైప్ చేయండి. 2 వాటాలున్నవారు 1 వాటా ఉన్నవారికంటే రెట్టింపు ఇస్తారు. మినహాయించడానికి 0 ఇవ్వండి.\n4. చూపిన మొత్తాలను పరిశీలించి సేవ్ చేయండి.\n\nMoniSplit అతి చిన్న యూనిట్లలో (పైసలు, సెంట్లు) లెక్కిస్తుంది, కాబట్టి రౌండింగ్ తేడాలు రావు. మిగిలిన పైసా నిర్ణీత పద్ధతిలో పంచబడి, భాగాల మొత్తం ఎల్లప్పుడూ మొత్తానికి సమానమవుతుంది.' },
        ['advancedSplits']),
      e('several-payers', 'both',
        { en: 'Several people paid for one expense', hi: 'एक खर्च में कई लोगों ने भुगतान किया', te: 'ఒక ఖర్చును అనేకమంది చెల్లించారు' },
        { en: '1. Add an expense and, for Paid by, choose Several people.\n2. Type how much each person paid.\n3. Make sure the amounts add up to the total.\n4. Pick who shares the cost, then save.\n\nBalances count each payer for what they actually paid.',
          hi: '1. खर्च जोड़ें और “भुगतानकर्ता” में “कई लोग” चुनें।\n2. हर व्यक्ति ने कितना दिया, लिखें।\n3. जाँचें कि राशियों का जोड़ कुल के बराबर है।\n4. चुनें कि खर्च कौन बाँटेगा, फिर सहेजें।\n\nशेष राशि में हर भुगतानकर्ता को उतना ही गिना जाता है जितना उसने सच में दिया।',
          te: '1. ఖర్చు జోడించి, “చెల్లించినవారు”లో “చాలా మంది” ఎంచుకోండి.\n2. ప్రతి ఒక్కరూ ఎంత చెల్లించారో టైప్ చేయండి.\n3. మొత్తాలు కలిపితే మొత్తానికి సమానం కావాలి.\n4. ఖర్చును ఎవరు పంచుకుంటారో ఎంచుకుని సేవ్ చేయండి.\n\nబ్యాలెన్స్‌లో ప్రతి చెల్లింపుదారు నిజంగా చెల్లించినంత లెక్కిస్తారు.' },
        ['advancedSplits', 'multiplePayers']),
      e('itemize', 'both',
        { en: 'Splitting a receipt by item', hi: 'रसीद को आइटम के हिसाब से बाँटना', te: 'రసీదును ఐటమ్‌ల వారీగా విభజించడం' },
        { en: '1. In the split options choose By item.\n2. Add each item and pick who had it. An item can be shared by several people.\n3. Add tax, service charge, tip or a discount. They are shared in proportion to what each person had.\n4. Check that the items and charges match the receipt total, then save.\n\nOn the phone you can also tap Read items from the receipt photo; edit what it finds, because photos are not always read right. Item names stay on the device you saved from. Only what each person owes is saved to the group, so the details reopen for editing only on that device or browser. Everyone else sees the shares.',
          hi: '1. बँटवारे के विकल्पों में “आइटम के अनुसार” चुनें।\n2. हर आइटम जोड़ें और चुनें कि किसने लिया। एक आइटम कई लोग बाँट सकते हैं।\n3. टैक्स, सर्विस चार्ज, टिप या छूट जोड़ें। ये हर व्यक्ति के आइटम के अनुपात में बँटते हैं।\n4. जाँचें कि आइटम और शुल्क रसीद के कुल से मेल खाते हैं, फिर सहेजें।\n\nफ़ोन पर “रसीद की फोटो से आइटम पढ़ें” भी दबा सकते हैं; जो मिले उसे सुधारें, क्योंकि फोटो हमेशा सही नहीं पढ़ी जाती। आइटम के नाम उसी डिवाइस पर रहते हैं जहाँ से आपने सहेजा। समूह में केवल हर व्यक्ति की देनदारी सहेजी जाती है, इसलिए विवरण दोबारा संपादन के लिए सिर्फ़ उसी डिवाइस या ब्राउज़र पर खुलता है। बाकी सब हिस्से देखते हैं।',
          te: '1. విభజన ఎంపికలలో “ఐటమ్ ప్రకారం” ఎంచుకోండి.\n2. ప్రతి ఐటమ్‌ను జోడించి, ఎవరు తీసుకున్నారో ఎంచుకోండి. ఒక ఐటమ్‌ను అనేకమంది పంచుకోవచ్చు.\n3. పన్ను, సర్వీస్ ఛార్జ్, టిప్ లేదా డిస్కౌంట్ జోడించండి. ఇవి ప్రతి వ్యక్తి ఐటమ్‌ల నిష్పత్తిలో పంచబడతాయి.\n4. ఐటమ్‌లు, ఛార్జీలు రసీదు మొత్తానికి సరిపోతున్నాయో చూసి సేవ్ చేయండి.\n\nఫోన్‌లో “రసీదు ఫోటో నుండి ఐటమ్‌లను చదవండి” కూడా నొక్కవచ్చు; దొరికినదాన్ని సరిచూడండి, ఫోటోలు ఎల్లప్పుడూ సరిగా చదవబడవు. ఐటమ్ పేర్లు మీరు సేవ్ చేసిన డివైస్‌లోనే ఉంటాయి. గ్రూప్‌కు ప్రతి వ్యక్తి ఇవ్వాల్సినది మాత్రమే సేవ్ అవుతుంది, కాబట్టి వివరాలు ఆ డివైస్ లేదా బ్రౌజర్‌లో మాత్రమే మళ్లీ సవరణకు తెరుచుకుంటాయి. మిగతావారు వాటాలను చూస్తారు.' },
        ['advancedSplits', 'receiptItemization']),
    ],
  },
  {
    id: 'tools',
    title: { en: 'Find, repeat and remind', hi: 'खोजें, दोहराएँ और याद दिलाएँ', te: 'వెతకండి, పునరావృతం, గుర్తుచేయండి' },
    entries: [
      e('search-filter', 'both',
        { en: 'How do I find an expense?', hi: 'कोई खर्च कैसे खोजूँ?', te: 'ఒక ఖర్చును ఎలా కనుగొనాలి?' },
        { en: 'Open the group and type in Search by name or amount above the expense list. On the phone, tap Filters to narrow the list further, and Clear filters to start over. On the web, filters such as category and who paid sit beside the search box. Search only looks at what is already on your device, so it also works offline.',
          hi: 'समूह खोलें और खर्च सूची के ऊपर “नाम या राशि से खोजें” में लिखें। फ़ोन पर सूची और छोटी करने के लिए “फ़िल्टर” दबाएँ, और फिर से शुरू करने के लिए “फ़िल्टर हटाएँ”। वेब पर श्रेणी और भुगतानकर्ता जैसे फ़िल्टर खोज बॉक्स के पास हैं। खोज केवल आपके डिवाइस पर पहले से मौजूद डेटा में होती है, इसलिए ऑफ़लाइन भी चलती है।',
          te: 'గ్రూప్ తెరిచి, ఖర్చుల జాబితా పైన “పేరు లేదా మొత్తంతో వెతకండి”లో టైప్ చేయండి. ఫోన్‌లో జాబితాను మరింత తగ్గించడానికి “ఫిల్టర్లు” నొక్కండి; మళ్లీ మొదలుపెట్టడానికి “ఫిల్టర్లను తొలగించండి”. వెబ్‌లో వర్గం, చెల్లించినవారు వంటి ఫిల్టర్లు శోధన పెట్టె పక్కనే ఉంటాయి. శోధన మీ డివైస్‌లో ఇప్పటికే ఉన్న వాటిలోనే జరుగుతుంది, కాబట్టి ఆఫ్‌లైన్‌లో కూడా పనిచేస్తుంది.' }),
      e('merchant-memory', 'app',
        { en: 'Does MoniSplit remember my usual shops?', hi: 'क्या MoniSplit मेरी आम दुकानें याद रखता है?', te: 'MoniSplit నా తరచు వెళ్లే దుకాణాలను గుర్తుంచుకుంటుందా?' },
        { en: 'Yes, when you share a bank or UPI message. If you keep adding a shop to the same group, MoniSplit suggests that group next time. After you repeatedly accept the same category for a shop, it pre-fills that category, but only if the group has it. You can change anything before you add the expense.\n\nThe memory stays on this phone. It is not uploaded.',
          hi: 'हाँ, जब आप बैंक या UPI संदेश शेयर करते हैं। आप किसी दुकान को बार-बार एक ही समूह में जोड़ें तो अगली बार MoniSplit वही समूह सुझाता है। किसी दुकान की एक ही श्रेणी आप बार-बार मंज़ूर करें तो वह श्रेणी पहले से भर देता है, पर तभी जब समूह में वह श्रेणी हो। खर्च जोड़ने से पहले आप कुछ भी बदल सकते हैं।\n\nयह याददाश्त इसी फ़ोन पर रहती है। इसे अपलोड नहीं किया जाता।',
          te: 'అవును, మీరు బ్యాంక్ లేదా UPI సందేశాన్ని షేర్ చేసినప్పుడు. ఒక దుకాణాన్ని మీరు తరచు ఒకే గ్రూప్‌లో జోడిస్తే, తదుపరిసారి MoniSplit ఆ గ్రూప్‌ను సూచిస్తుంది. ఒక దుకాణానికి ఒకే వర్గాన్ని మీరు పదేపదే ఆమోదిస్తే ఆ వర్గాన్ని ముందే నింపుతుంది, కానీ గ్రూప్‌లో ఆ వర్గం ఉంటేనే. ఖర్చు జోడించే ముందు ఏదైనా మార్చవచ్చు.\n\nఈ జ్ఞాపకం ఈ ఫోన్‌లోనే ఉంటుంది. అప్‌లోడ్ చేయబడదు.' },
        ['merchantMemory']),
      e('insights', 'app',
        { en: 'Where did the money go?', hi: 'पैसा कहाँ गया?', te: 'డబ్బు ఎక్కడికి వెళ్లింది?' },
        { en: 'Open a group and look at its overview. Where it went shows spending by category, Spending by day shows each day, and Highlights shows the average per day, the average per person, the places where you spent more than once and the biggest expenses. Repayments and deleted expenses are left out. All of it is worked out on your phone from the group’s expenses.',
          hi: 'समूह खोलें और उसका ओवरव्यू देखें। “कहाँ खर्च हुआ” श्रेणी के हिसाब से खर्च दिखाता है, “दैनिक खर्च” हर दिन, और “मुख्य बातें” प्रति दिन और प्रति व्यक्ति औसत, जहाँ एक से ज़्यादा बार खर्च हुआ वे जगहें और सबसे बड़े खर्च। चुकौतियाँ और हटाए गए खर्च शामिल नहीं होते। यह सब आपके फ़ोन पर समूह के खर्चों से निकाला जाता है।',
          te: 'గ్రూప్ తెరిచి దాని ఓవర్‌వ్యూ చూడండి. “ఎక్కడ ఖర్చయింది” వర్గాల వారీగా ఖర్చును, “రోజువారీ ఖర్చు” ప్రతి రోజును, “ముఖ్యాంశాలు” రోజుకు, వ్యక్తికి సగటు, ఒకటికంటే ఎక్కువసార్లు ఖర్చు చేసిన చోట్లు, అతిపెద్ద ఖర్చులను చూపిస్తాయి. తిరిగి చెల్లింపులు, తొలగించిన ఖర్చులు చేర్చబడవు. ఇదంతా మీ ఫోన్‌లో గ్రూప్ ఖర్చుల నుండి లెక్కించబడుతుంది.' }),
      e('recurring', 'both',
        { en: 'Rent and bills that repeat', hi: 'किराया और बार-बार आने वाले बिल', te: 'అద్దె, మళ్లీ మళ్లీ వచ్చే బిల్లులు' },
        { en: '1. Phone: open the group, tap More, then Recurring expenses. Web: use Recurring expenses on the group page.\n2. Create one: give it a name, amount, category and how often it repeats (daily, weekly, monthly, last day of the month, or yearly).\n3. When one is due, it is listed with its date. Choose Add to open the expense for you to check and save, or Skip to pass on that date.\n4. Choose Stop to end the series. Saved expenses stay as they are.\n\nNothing is ever created for you in the background. A recurring expense has one payer and splits equally. Dates already due wait until you add or skip them.',
          hi: '1. फ़ोन: समूह खोलें, “और” दबाएँ, फिर “आवर्ती खर्च”। वेब: समूह पेज पर “आवर्ती खर्च” इस्तेमाल करें।\n2. नया बनाएँ: नाम, राशि, श्रेणी और कितनी बार दोहराना है (रोज़, हर हफ़्ते, हर महीने, महीने का आख़िरी दिन, या हर साल) चुनें।\n3. जब कोई देय हो, वह तारीख के साथ दिखता है। “जोड़ें” दबाएँ तो खर्च जाँचने और सहेजने के लिए खुलता है; उस तारीख को छोड़ने के लिए “छोड़ें”।\n4. श्रृंखला खत्म करने के लिए “रोकें” चुनें। सहेजे हुए खर्च वैसे ही रहते हैं।\n\nबैकग्राउंड में कभी कुछ अपने-आप नहीं बनता। आवर्ती खर्च में एक भुगतानकर्ता होता है और वह बराबर बँटता है। जो तारीखें देय हो चुकी हैं वे तब तक रुकी रहती हैं जब तक आप जोड़ें या छोड़ें।',
          te: '1. ఫోన్: గ్రూప్ తెరిచి, “మరిన్ని” నొక్కి, “పునరావృత ఖర్చులు” ఎంచుకోండి. వెబ్: గ్రూప్ పేజీలో “పునరావృత ఖర్చులు” వాడండి.\n2. కొత్తది సృష్టించండి: పేరు, మొత్తం, వర్గం, ఎంత తరచుగా (రోజూ, వారం, నెల, నెల చివరి రోజు, లేదా ఏడాది) ఇవ్వండి.\n3. ఒకటి గడువుకు వస్తే అది తేదీతో కనిపిస్తుంది. “జోడించండి” నొక్కితే ఖర్చు పరిశీలించి సేవ్ చేయడానికి తెరుచుకుంటుంది; ఆ తేదీని వదిలేయడానికి “దాటవేయండి”.\n4. సిరీస్ ముగించడానికి “ఆపండి” ఎంచుకోండి. సేవ్ చేసిన ఖర్చులు అలాగే ఉంటాయి.\n\nబ్యాక్‌గ్రౌండ్‌లో మీ కోసం ఏదీ ఎప్పుడూ సృష్టించబడదు. పునరావృత ఖర్చుకు ఒకే చెల్లింపుదారు ఉంటారు, సమానంగా విభజించబడుతుంది. గడువు వచ్చిన తేదీలు మీరు జోడించే లేదా వదిలేసే వరకు వేచి ఉంటాయి.' },
        ['recurringExpenses']),
      e('remind', 'both',
        { en: 'How do I remind someone to pay?', hi: 'किसी को भुगतान की याद कैसे दिलाऊँ?', te: 'చెల్లించమని ఒకరికి ఎలా గుర్తు చేయాలి?' },
        { en: 'Under Who pays whom (phone) or the suggested payments (web), next to a payment someone owes, tap Remind. The phone opens its share sheet with a ready message; on the web the message is shared or copied for you to paste. You choose the app and send it. MoniSplit sends nothing by itself and never moves money.',
          hi: '“कौन किसे देगा” (फ़ोन) या सुझाए गए भुगतान (वेब) में, जिस भुगतान का कोई देनदार है उसके पास “याद दिलाएँ” दबाएँ। फ़ोन शेयर शीट खोलता है जिसमें तैयार संदेश होता है; वेब पर संदेश शेयर या कॉपी होता है ताकि आप चिपका सकें। ऐप आप चुनते हैं और भेजते भी आप हैं। MoniSplit खुद कुछ नहीं भेजता और पैसे नहीं हिलाता।',
          te: '“ఎవరు ఎవరికి ఇవ్వాలి” (ఫోన్) లేదా సూచించిన చెల్లింపులు (వెబ్)లో, ఒకరు ఇవ్వాల్సిన చెల్లింపు పక్కన “గుర్తు చేయండి” నొక్కండి. ఫోన్ సిద్ధమైన సందేశంతో షేర్ షీట్ తెరుస్తుంది; వెబ్‌లో సందేశం షేర్ లేదా కాపీ అవుతుంది, మీరు పేస్ట్ చేయవచ్చు. యాప్‌ను మీరే ఎంచుకుని పంపుతారు. MoniSplit స్వయంగా ఏదీ పంపదు, డబ్బు కదపదు.' }),
      e('payment-request', 'both',
        { en: 'What is Request in app?', hi: '“ऐप में अनुरोध भेजें” क्या है?', te: '“యాప్‌లో అభ్యర్థన పంపండి” అంటే ఏమిటి?' },
        { en: 'If someone owes you, tap Request in app (on the web, Request payment) next to that payment. The other person gets a notification and sees the request in MoniSplit. It is a reminder only: nothing changes until a payment is actually recorded, and it never records one for them. They need the app on their phone and notifications turned on to be pinged. You can only send a request for a payment owed to you.',
          hi: 'अगर किसी पर आपका बकाया है, तो उस भुगतान के पास “ऐप में अनुरोध भेजें” दबाएँ (वेब पर “भुगतान का अनुरोध”)। दूसरे व्यक्ति को सूचना मिलती है और अनुरोध MoniSplit में दिखता है। यह केवल याद दिलाना है: जब तक भुगतान सच में दर्ज नहीं होता, कुछ नहीं बदलता, और यह उनकी ओर से कभी भुगतान दर्ज नहीं करता। सूचना पाने के लिए उनके फ़ोन में ऐप और सूचनाएँ चालू होनी चाहिए। आप केवल उसी भुगतान का अनुरोध भेज सकते हैं जो आपको मिलना है।',
          te: 'ఎవరైనా మీకు ఇవ్వాల్సి ఉంటే, ఆ చెల్లింపు పక్కన “యాప్‌లో అభ్యర్థన పంపండి” నొక్కండి. అవతలి వ్యక్తికి నోటిఫికేషన్ వచ్చి, అభ్యర్థన MoniSplit లో కనిపిస్తుంది. ఇది గుర్తుచేయడం మాత్రమే: చెల్లింపు నిజంగా నమోదయ్యే వరకు ఏదీ మారదు, వారి తరఫున అది ఎప్పుడూ చెల్లింపును నమోదు చేయదు. నోటిఫికేషన్ రావాలంటే వారి ఫోన్‌లో యాప్, నోటిఫికేషన్లు ఆన్‌లో ఉండాలి. మీకు రావాల్సిన చెల్లింపుకు మాత్రమే అభ్యర్థన పంపవచ్చు.' },
        ['settlementRequests']),
      e('splitwise-import', 'web',
        { en: 'Moving over from Splitwise', hi: 'Splitwise से आना', te: 'Splitwise నుండి మారడం' },
        { en: '1. In Splitwise, export one group as a CSV.\n2. Here, open the matching MoniSplit group and choose Import from Splitwise.\n3. Pick the CSV file. It is read in this browser; only the expenses you confirm are uploaded.\n4. Match each Splitwise person to a person in the group.\n5. Read the summary, then choose Import expenses.\n\nLimits: one group CSV at a time and the group must already exist with its people. Only expenses in the group’s currency are imported; other currencies are never converted. Payments between people and rows MoniSplit cannot split exactly (such as several payers) are skipped, and the summary counts them. Importing the same file twice is flagged as duplicates. Import is on the web only, not in the phone app.',
          hi: '1. Splitwise में एक समूह को CSV के रूप में एक्सपोर्ट करें।\n2. यहाँ मेल खाता MoniSplit समूह खोलें और “Splitwise से आयात करें” चुनें।\n3. CSV फ़ाइल चुनें। यह इसी ब्राउज़र में पढ़ी जाती है; केवल वही खर्च अपलोड होते हैं जिन्हें आप पुष्ट करें।\n4. हर Splitwise व्यक्ति को समूह के किसी व्यक्ति से मिलाएँ।\n5. सारांश पढ़ें, फिर “खर्च आयात करें” चुनें।\n\nसीमाएँ: एक बार में एक समूह की CSV, और समूह अपने लोगों के साथ पहले से बना होना चाहिए। केवल समूह की मुद्रा वाले खर्च आयात होते हैं; दूसरी मुद्राएँ कभी बदली नहीं जातीं। लोगों के बीच भुगतान और ऐसी पंक्तियाँ जिन्हें MoniSplit ठीक-ठीक नहीं बाँट सकता (जैसे कई भुगतानकर्ता) छोड़ दी जाती हैं, और सारांश उन्हें गिनता है। वही फ़ाइल दोबारा लेने पर दोहराव बताया जाता है। आयात केवल वेब पर है, फ़ोन ऐप में नहीं।',
          te: '1. Splitwise లో ఒక గ్రూప్‌ను CSV గా ఎగుమతి చేయండి.\n2. ఇక్కడ సరిపోయే MoniSplit గ్రూప్ తెరిచి “Splitwise నుండి దిగుమతి” ఎంచుకోండి.\n3. CSV ఫైల్ ఎంచుకోండి. ఇది ఈ బ్రౌజర్‌లోనే చదవబడుతుంది; మీరు నిర్ధారించిన ఖర్చులు మాత్రమే అప్‌లోడ్ అవుతాయి.\n4. ప్రతి Splitwise వ్యక్తిని గ్రూప్‌లోని వ్యక్తితో జతచేయండి.\n5. సారాంశం చదివి “ఖర్చులు దిగుమతి చేయండి” ఎంచుకోండి.\n\nపరిమితులు: ఒకసారి ఒక గ్రూప్ CSV మాత్రమే, గ్రూప్ ముందే వ్యక్తులతో ఉండాలి. గ్రూప్ కరెన్సీలోని ఖర్చులు మాత్రమే దిగుమతి అవుతాయి; ఇతర కరెన్సీలు ఎప్పుడూ మార్చబడవు. వ్యక్తుల మధ్య చెల్లింపులు, MoniSplit ఖచ్చితంగా పంచలేని వరుసలు (అనేక చెల్లింపుదారులు వంటివి) వదిలేయబడతాయి, సారాంశం వాటిని లెక్కిస్తుంది. అదే ఫైల్‌ను మళ్లీ ఎక్కిస్తే డూప్లికేట్‌గా చూపిస్తుంది. దిగుమతి వెబ్‌లో మాత్రమే, ఫోన్ యాప్‌లో లేదు.' },
        ['splitwiseImport', 'advancedSplits']),
    ],
  },
  {
    id: 'balances',
    title: { en: 'Balances and settling', hi: 'शेष राशि और हिसाब चुकाना', te: 'బ్యాలెన్స్‌లు మరియు సెటిల్మెంట్' },
    entries: [
      e('balances', 'both',
        { en: 'How do I see who owes whom?', hi: 'कौन किसे देता है, कैसे देखूँ?', te: 'ఎవరు ఎవరికి ఇవ్వాలో ఎలా చూడాలి?' },
        { en: 'The group page shows each person’s balance and a short list of suggested payments that settles everyone with the fewest transfers.', hi: 'समूह पेज हर व्यक्ति की शेष राशि और कम से कम लेन-देन में हिसाब चुकाने वाले सुझाए गए भुगतानों की सूची दिखाता है।', te: 'గ్రూప్ పేజీ ప్రతి వ్యక్తి బ్యాలెన్స్‌ను, తక్కువ బదిలీలతో అందరినీ సెటిల్ చేసే సూచించిన చెల్లింపుల జాబితాను చూపిస్తుంది.' }),
      e('repay', 'both',
        { en: 'How do I record a repayment?', hi: 'चुकाई गई राशि कैसे दर्ज करूँ?', te: 'తిరిగి చెల్లింపును ఎలా నమోదు చేయాలి?' },
        { en: 'Pay the person outside MoniSplit (cash, UPI, bank), then record the repayment from a suggested payment. MoniSplit only keeps the record; it does not transfer money.', hi: 'व्यक्ति को MoniSplit के बाहर (नकद, UPI, बैंक) भुगतान करें, फिर सुझाए गए भुगतान से चुकौती दर्ज करें। MoniSplit केवल रिकॉर्ड रखता है, पैसे नहीं भेजता।', te: 'MoniSplit బయట (నగదు, UPI, బ్యాంక్) చెల్లించి, సూచించిన చెల్లింపు నుండి తిరిగి చెల్లింపును నమోదు చేయండి. MoniSplit రికార్డు మాత్రమే ఉంచుతుంది; డబ్బు బదిలీ చేయదు.' }),
      e('export', 'both',
        { en: 'Can I get a copy of my expenses?', hi: 'क्या मुझे अपने खर्चों की प्रति मिल सकती है?', te: 'నా ఖర్చుల కాపీ పొందవచ్చా?' },
        { en: 'Open the group and choose Export (in the More menu on the phone) to get a CSV. A CSV is a readable copy, not a complete backup you can restore from.', hi: 'समूह खोलें और CSV के लिए Export चुनें (फ़ोन पर “और” मेनू में)। CSV पढ़ने योग्य प्रति है, पूर्ण बैकअप नहीं जिससे बहाल किया जा सके।', te: 'గ్రూప్ తెరిచి CSV కోసం Export ఎంచుకోండి (ఫోన్‌లో “మరిన్ని” మెనూలో). CSV చదవగలిగే కాపీ మాత్రమే, పునరుద్ధరించగల పూర్తి బ్యాకప్ కాదు.' }),
    ],
  },
  {
    id: 'phone',
    title: { en: 'On your phone', hi: 'आपके फ़ोन पर', te: 'మీ ఫోన్‌లో' },
    entries: [
      e('offline', 'app',
        { en: 'Does it work offline?', hi: 'क्या यह ऑफ़लाइन चलता है?', te: 'ఇది ఆఫ్‌లైన్‌లో పనిచేస్తుందా?' },
        { en: 'Yes. Everything is saved on the phone first and uploads when you are back online. Changes waiting to upload are lost if you reset the app or recover onto another account.', hi: 'हाँ। सब कुछ पहले फ़ोन में सहेजा जाता है और ऑनलाइन होने पर अपलोड होता है। ऐप रीसेट करने या दूसरे खाते से रिकवर करने पर अपलोड के लिए रुके बदलाव खो जाते हैं।', te: 'అవును. అంతా ముందు ఫోన్‌లో సేవ్ అవుతుంది, ఆన్‌లైన్‌లోకి రాగానే అప్‌లోడ్ అవుతుంది. యాప్‌ను రీసెట్ చేస్తే లేదా మరో ఖాతాతో రికవర్ చేస్తే అప్‌లోడ్ కాని మార్పులు పోతాయి.' }),
      e('remove-phone', 'app',
        { en: 'What does “Remove from this phone” do?', hi: '“इस फ़ोन से हटाएँ” क्या करता है?', te: '“ఈ ఫోన్ నుండి తొలగించండి” ఏమి చేస్తుంది?' },
        { en: 'It deletes the group’s copy on this phone only. Cloud groups are not deleted for others and can download again. It warns you first if changes have not uploaded.', hi: 'यह केवल इस फ़ोन से समूह की प्रति हटाता है। दूसरों के लिए क्लाउड समूह नहीं हटता और फिर डाउनलोड हो सकता है। अपलोड न हुए बदलाव हों तो पहले चेतावनी देता है।', te: 'ఇది ఈ ఫోన్‌లోని గ్రూప్ కాపీని మాత్రమే తొలగిస్తుంది. క్లౌడ్ గ్రూప్‌లు ఇతరులకు తొలగవు, మళ్లీ డౌన్‌లోడ్ కావచ్చు. అప్‌లోడ్ కాని మార్పులుంటే ముందు హెచ్చరిస్తుంది.' }),
      e('lock', 'app',
        { en: 'How do I lock the app?', hi: 'ऐप को लॉक कैसे करूँ?', te: 'యాప్‌ను ఎలా లాక్ చేయాలి?' },
        { en: 'Settings > Privacy and security > Turn on app lock. It asks for your fingerprint, face or screen lock when the app opens and after 30 seconds away.', hi: 'सेटिंग्स > गोपनीयता और सुरक्षा > “ऐप लॉक चालू करें”। ऐप खुलने पर और 30 सेकंड बाद लौटने पर यह फ़िंगरप्रिंट, चेहरा या स्क्रीन लॉक माँगता है।', te: 'సెట్టింగ్స్ > గోప్యత మరియు భద్రత > “యాప్ లాక్ ఆన్ చేయండి”. యాప్ తెరిచినప్పుడు, 30 సెకన్ల తర్వాత తిరిగి వచ్చినప్పుడు వేలిముద్ర, ముఖం లేదా స్క్రీన్ లాక్ అడుగుతుంది.' }),
      e('notify', 'app',
        { en: 'Why am I not getting notifications?', hi: 'मुझे सूचनाएँ क्यों नहीं मिल रहीं?', te: 'నాకు నోటిఫికేషన్లు ఎందుకు రావడం లేదు?' },
        { en: 'Alerts need the phone’s notification permission and a cloud connection. Check Settings > Notifications, which can open the device settings for you.', hi: 'अलर्ट के लिए फ़ोन की सूचना अनुमति और क्लाउड कनेक्शन चाहिए। सेटिंग्स > सूचनाएँ देखें; वहाँ से डिवाइस सेटिंग्स खुल सकती हैं।', te: 'అలర్ట్‌లకు ఫోన్ నోటిఫికేషన్ అనుమతి, క్లౌడ్ కనెక్షన్ కావాలి. సెట్టింగ్స్ > నోటిఫికేషన్లు చూడండి; అక్కడి నుండి డివైస్ సెట్టింగ్స్ తెరవవచ్చు.' }),
    ],
  },
  {
    id: 'account',
    title: { en: 'Account, web and recovery', hi: 'खाता, वेब और रिकवरी', te: 'ఖాతా, వెబ్ మరియు రికవరీ' },
    entries: [
      e('use-web', 'app',
        { en: 'How do I use my groups on the web?', hi: 'वेब पर अपने समूह कैसे उपयोग करूँ?', te: 'వెబ్‌లో నా గ్రూప్‌లను ఎలా వాడాలి?' },
        { en: 'Settings > Account and recovery > Use MoniSplit on the web shows an 8-digit code. Sign in on the web, open Link my phone and enter the code. This also protects your groups if you lose the phone.', hi: 'सेटिंग्स > खाता और रिकवरी > “वेब पर MoniSplit उपयोग करें” 8 अंकों का कोड दिखाता है। वेब पर साइन इन करें, “मेरा फ़ोन लिंक करें” खोलें और कोड डालें। इससे फ़ोन खोने पर भी समूह सुरक्षित रहते हैं।', te: 'సెట్టింగ్స్ > ఖాతా మరియు రికవరీ > “వెబ్‌లో MoniSplit వాడండి” 8 అంకెల కోడ్ చూపిస్తుంది. వెబ్‌లో సైన్ ఇన్ చేసి “నా ఫోన్‌ను లింక్ చేయండి” తెరిచి కోడ్ ఇవ్వండి. ఫోన్ పోయినా గ్రూప్‌లు సురక్షితంగా ఉంటాయి.' }),
      e('link-phone', 'web',
        { en: 'How do I link my phone?', hi: 'अपना फ़ोन कैसे लिंक करूँ?', te: 'నా ఫోన్‌ను ఎలా లింక్ చేయాలి?' },
        { en: 'On the phone open Settings > Account and recovery > Use MoniSplit on the web to get an 8-digit code, then enter it on the Link my phone page here. The code works once and expires quickly.', hi: 'फ़ोन पर सेटिंग्स > खाता और रिकवरी > “वेब पर MoniSplit उपयोग करें” से 8 अंकों का कोड लें, फिर यहाँ “मेरा फ़ोन लिंक करें” पेज पर डालें। कोड एक बार चलता है और जल्दी समाप्त हो जाता है।', te: 'ఫోన్‌లో సెట్టింగ్స్ > ఖాతా మరియు రికవరీ > “వెబ్‌లో MoniSplit వాడండి” నుండి 8 అంకెల కోడ్ తీసుకుని, ఇక్కడ “నా ఫోన్‌ను లింక్ చేయండి” పేజీలో ఇవ్వండి. కోడ్ ఒకసారి మాత్రమే పనిచేస్తుంది, త్వరగా ముగుస్తుంది.' }),
      e('recover', 'both',
        { en: 'I changed or lost my phone. How do I get my trips back?', hi: 'मेरा फ़ोन बदल गया या खो गया। मेरी यात्राएँ कैसे वापस पाऊँ?', te: 'నా ఫోన్ మారింది లేదా పోయింది. ట్రిప్‌లను ఎలా తిరిగి పొందాలి?' },
        { en: 'On the web, sign in and open Recover your trips on a new phone to get a code. On the new phone choose Settings > Account and recovery > Recover my trips and enter it within 5 minutes. This only works if you linked a web account earlier. Recovery replaces the trips on that phone.', hi: 'वेब पर साइन इन करके “नए फ़ोन पर यात्राएँ रिकवर करें” से कोड लें। नए फ़ोन पर सेटिंग्स > खाता और रिकवरी > “मेरी यात्राएँ रिकवर करें” में 5 मिनट के भीतर डालें। यह तभी काम करता है जब आपने पहले वेब खाता लिंक किया हो। रिकवरी उस फ़ोन की यात्राएँ बदल देती है।', te: 'వెబ్‌లో సైన్ ఇన్ చేసి “కొత్త ఫోన్‌లో ట్రిప్‌లను రికవర్ చేయండి” నుండి కోడ్ తీసుకోండి. కొత్త ఫోన్‌లో సెట్టింగ్స్ > ఖాతా మరియు రికవరీ > “నా ట్రిప్‌లను రికవర్ చేయండి”లో 5 నిమిషాల్లో ఇవ్వండి. ముందే వెబ్ ఖాతా లింక్ చేసి ఉంటేనే ఇది పనిచేస్తుంది. రికవరీ ఆ ఫోన్‌లోని ట్రిప్‌లను భర్తీ చేస్తుంది.' }),
      e('delete-account', 'both',
        { en: 'How do I delete my account?', hi: 'अपना खाता कैसे हटाऊँ?', te: 'నా ఖాతాను ఎలా తొలగించాలి?' },
        { en: 'Settle your balances and hand over any group you own first, then choose Delete my account (in Settings on the phone) and type DELETE. It removes you from every group, what you added stays under a generic name, and it cannot be undone.', hi: 'पहले अपना हिसाब चुकाएँ और अपना कोई भी समूह किसी और को सौंपें, फिर “मेरा खाता हटाएँ” चुनें (फ़ोन पर सेटिंग्स में) और DELETE लिखें। यह आपको हर समूह से हटाता है, आपके जोड़े खर्च सामान्य नाम से रहते हैं, और इसे पलटा नहीं जा सकता।', te: 'ముందు మీ లెక్కలు తీర్చి, మీ యాజమాన్యంలోని గ్రూప్‌లను అప్పగించండి; తర్వాత “నా ఖాతాను తొలగించండి” (ఫోన్‌లో సెట్టింగ్స్‌లో) ఎంచుకుని DELETE టైప్ చేయండి. ఇది అన్ని గ్రూప్‌ల నుండి తొలగిస్తుంది, మీరు జోడించినవి సాధారణ పేరుతో ఉంటాయి, వెనక్కి తీసుకోలేరు.' }),
    ],
  },
  {
    id: 'display',
    title: { en: 'Display and language', hi: 'डिस्प्ले और भाषा', te: 'డిస్‌ప్లే మరియు భాష' },
    entries: [
      e('look', 'both',
        { en: 'How do I change language, theme or text size?', hi: 'भाषा, थीम या अक्षरों का आकार कैसे बदलूँ?', te: 'భాష, థీమ్ లేదా అక్షర పరిమాణాన్ని ఎలా మార్చాలి?' },
        { en: 'Phone: Settings > Appearance and language (English, Hindi, Telugu; light, dark or system; text size). Web: use the language and theme menus and the A− / A+ buttons at the top of the page. The choice is remembered on that device.', hi: 'फ़ोन: सेटिंग्स > दिखावट और भाषा (अंग्रेज़ी, हिंदी, तेलुगु; लाइट, डार्क या सिस्टम; अक्षर आकार)। वेब: पेज के ऊपर भाषा और थीम मेनू तथा A− / A+ बटन। आपकी पसंद उसी डिवाइस पर याद रहती है।', te: 'ఫోన్: సెట్టింగ్స్ > రూపం మరియు భాష (ఇంగ్లీష్, హిందీ, తెలుగు; లైట్, డార్క్ లేదా సిస్టమ్; అక్షర పరిమాణం). వెబ్: పేజీ పైన భాష, థీమ్ మెనూలు, A− / A+ బటన్లు. మీ ఎంపిక ఆ డివైస్‌లో గుర్తుంటుంది.' }),
    ],
  },
];

export function helpFor(platform: HelpPlatform): HelpGroup[] {
  return HELP.map((g) => ({ ...g, entries: g.entries.filter((x) => (x.on === 'both' || x.on === platform) && (x.needs ?? []).every(isEnabled)) })).filter((g) => g.entries.length > 0);
}

// Entries whose question or answer contains every word typed, in the reader's
// language or in English (people often search the English word for a button).
export function searchHelp(groups: HelpGroup[], lang: HelpLang, query: string): { group: HelpGroup; entry: HelpEntry }[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: { group: HelpGroup; entry: HelpEntry }[] = [];
  for (const group of groups) for (const entry of group.entries) {
    const text = [entry.q[lang], entry.a[lang], entry.q.en, entry.a.en, group.title[lang]].join(' ').toLocaleLowerCase();
    if (words.every((w) => text.includes(w))) hits.push({ group, entry });
  }
  return hits;
}

// Splits an answer into numbered steps, bullets and plain paragraphs so each
// client can lay them out instead of showing one block of text.
export type AnswerBlock = { kind: 'step'; n: string; text: string } | { kind: 'bullet' | 'para'; text: string };
export function answerBlocks(answer: string): AnswerBlock[] {
  return answer.split('\n').map((l) => l.trim()).filter(Boolean).map((line): AnswerBlock => {
    const step = /^(\d+)\.\s+(.*)$/.exec(line);
    if (step) return { kind: 'step', n: step[1], text: step[2] };
    if (line.startsWith('• ')) return { kind: 'bullet', text: line.slice(2) };
    return { kind: 'para', text: line };
  });
}

// Narrated walkthroughs, shown at the top of Help. The files live in
// assets/tutorials (app, bundled) and web/public/tutorials (web, served).
export type HelpVideo = { id: string; title: L };
export const HELP_VIDEOS: HelpVideo[] = [
  { id: '1-open-group-who-pays-whom', title: { en: 'Open a group and see who pays whom', hi: 'समूह खोलें और देखें कि किसे किसको देना है', te: 'గ్రూప్ తెరిచి ఎవరు ఎవరికి ఇవ్వాలో చూడండి' } },
  { id: '2-view-people', title: { en: 'View the people in a group', hi: 'समूह के लोगों को देखें', te: 'గ్రూప్‌లోని వ్యక్తులను చూడండి' } },
  { id: '3-add-expense', title: { en: 'Add an expense', hi: 'खर्च जोड़ें', te: 'ఖర్చును జోడించండి' } },
  { id: '4-mark-payment-paid', title: { en: 'Mark a payment as paid', hi: 'भुगतान को चुकाया हुआ चिह्नित करें', te: 'చెల్లింపును చెల్లించినట్లు గుర్తించండి' } },
  { id: '5-group-activity', title: { en: 'See group activity', hi: 'समूह की गतिविधि देखें', te: 'గ్రూప్ కార్యకలాపాన్ని చూడండి' } },
  { id: '6-text-size-and-help', title: { en: 'Change text size and find Help', hi: 'अक्षर आकार बदलें और सहायता खोजें', te: 'అక్షర పరిమాణం మార్చండి, సహాయం కనుగొనండి' } },
];

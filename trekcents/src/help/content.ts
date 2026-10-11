// Help page content shared by the app (Settings > Help) and the web (/help).
// Each entry says where it applies; text is authored in all three languages
// here rather than in the translation tables, so a new scenario is one edit.
export type HelpLang = 'en' | 'hi' | 'te';
export type HelpPlatform = 'app' | 'web';
type L = Record<HelpLang, string>;

export type HelpEntry = { id: string; on: 'both' | HelpPlatform; q: L; a: L };
export type HelpGroup = { id: string; title: L; entries: HelpEntry[] };

const e = (id: string, on: HelpEntry['on'], q: L, a: L): HelpEntry => ({ id, on, q, a });

export const HELP: HelpGroup[] = [
  {
    id: 'start',
    title: { en: 'Getting started', hi: 'शुरुआत', te: 'ప్రారంభం' },
    entries: [
      e('what', 'both',
        { en: 'What is MoniSplit?', hi: 'MoniSplit क्या है?', te: 'MoniSplit అంటే ఏమిటి?' },
        { en: 'MoniSplit keeps track of shared expenses for a trip, a home or any group. Everyone adds what they paid, and MoniSplit shows who owes whom. It never moves money itself.', hi: 'MoniSplit किसी यात्रा, घर या समूह के साझा खर्च का हिसाब रखता है। हर कोई अपना भुगतान जोड़ता है और MoniSplit दिखाता है कि किसे किसको कितना देना है। यह खुद पैसे नहीं भेजता।', te: 'MoniSplit ట్రిప్, ఇల్లు లేదా ఏ గ్రూప్ అయినా పంచుకున్న ఖర్చులను లెక్కిస్తుంది. ప్రతి ఒక్కరూ తాము చెల్లించినది జోడిస్తారు, ఎవరు ఎవరికి ఎంత ఇవ్వాలో MoniSplit చూపిస్తుంది. ఇది డబ్బును స్వయంగా పంపదు.' }),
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
        { en: 'Open the group and choose Add expense. Enter the amount, who paid, who shared it and how to split it (equally or by custom amounts), then save.', hi: 'समूह खोलें और “खर्च जोड़ें” चुनें। राशि, भुगतान करने वाला, बाँटने वाले लोग और बँटवारे का तरीका (बराबर या अपनी राशि) भरकर सहेजें।', te: 'గ్రూప్ తెరిచి “ఖర్చు జోడించండి” ఎంచుకోండి. మొత్తం, ఎవరు చెల్లించారు, ఎవరు పంచుకున్నారు, ఎలా విభజించాలి (సమానంగా లేదా కస్టమ్) నమోదు చేసి సేవ్ చేయండి.' }),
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
  return HELP.map((g) => ({ ...g, entries: g.entries.filter((x) => x.on === 'both' || x.on === platform) })).filter((g) => g.entries.length > 0);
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

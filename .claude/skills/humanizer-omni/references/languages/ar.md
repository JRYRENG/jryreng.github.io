# Language: Arabic (ar)

Model-authored first version; native review is welcome. Applies to Modern Standard Arabic. Dialect text (Egyptian, Levantine, Gulf, Maghrebi) is informal by default: see `modes/informal.md`.

## Protected

- Dialect words and spelling in informal text; Arabizi (3arabizi) in chats.
- Elongation with tatweel or repeated letters (جمييييل) and repeated punctuation in informal text.
- Religious and polite formulas (إن شاء الله، الحمد لله، تفضلوا بقبول فائق الاحترام) used once in letters and messages.
- Quoted Quran, hadith, poetry and proverbs.

## Orthography

- Arabic punctuation: ، ؛ ؟ and «» or "" consistently. Don't switch the writer's quote style.
- Digits: Arabic-Indic (٠١٢٣٤٥٦٧٨٩) in the Mashreq, Latin digits in the Maghreb and much online text. Fix only mixing inside one text. `facts` treats both as the same number.
- Hamza and taa marbuta: fix only inconsistency, not a deliberate simplified style.
- Persian letters (ی U+06CC, ک U+06A9) inside Arabic text signal copy-paste from a Persian source; Arabic uses ي and ك.

## Tells

| Core pattern | Arabic forms |
|---|---|
| §1 | سؤال رائع!، أتمنى أن يكون هذا مفيداً، لا تتردد في التواصل، بصفتي نموذج ذكاء اصطناعي |
| §4 | ليس فقط ... بل أيضاً، لا يقتصر الأمر على ... بل يمتد إلى، ليس مجرد ... بل هو |
| §9 | في عالمنا المتسارع، في ظل التطورات المتسارعة، في العصر الرقمي؛ في الختام، وفي النهاية، خلاصة القول |
| §10 / §11 | يلعب دوراً محورياً / حاسماً / رئيسياً، نقلة نوعية، ثورة حقيقية، حجر الزاوية، آفاق جديدة، مستقبل واعد |
| §13 | يرى الخبراء، تشير الدراسات (بلا مصدر) |
| §17 | تجدر الإشارة إلى أن، من الجدير بالذكر أن، مما لا شك فيه، لا يخفى على أحد |
| §21 | علاوة على ذلك، بالإضافة إلى ذلك، فضلاً عن ذلك، ومن ناحية أخرى، في بداية جمل متتالية |

## Arabic-specific

- **ar-1 قام بـ + verbal noun:** قام بتوقيع الاتفاقية → وقّع الاتفاقية.
- **ar-2 Translationese:** يُعتبر / يُعدّ in every sentence; "من قبل" passive agent (تم الإعلان من قبل الوزارة → أعلنت الوزارة).
- **ar-3 تمّ + verbal noun chains:** تمّ إجراء تحديث → حُدّث / حدّثنا.
- **ar-4 حيث as an all-purpose connector:** split the sentence or use the right connector.

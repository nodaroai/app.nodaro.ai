import { isPercent, PLACEHOLDER, word, type ByLanguage, type Language } from "./parts.js"

/** Numbers of a text's own: in digits, in words, as a share, as about how many; and a count said as a percentage. Pure. */

const DIGIT = /\p{N}/u

/** Whom and what the numbers count: "no people", "several runs". */
const COUNTED: ByLanguage<string> = {
  en: "people|persons?|users?|customers?|accounts?|visitors?|members?|sign-?ups?|payments?|payers?|runs?|results?|visits?|failures?",
  he: "אנשים|משתמשים|לקוחות|חשבונות|מבקרים|מנויים|נרשמים|תשלומים|משלמים|הרצות|תוצאות|ביקורים|כישלונות|פעמים",
}

/** Numbers and shares in words, and about how many. */
const NUMBER_WORD: ByLanguage<RegExp> = {
  en: word(
    "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|millions?|billions?|dozens?|" +
      "half|halves|halved|thirds?|quarters?|twice|thrice|doubled?|doubles|doubling|tripled?|triples|most|majority|all|every|everyone|everybody|none|nobody|nearly|almost|both|" +
      `few|couples?|handful|several|many|hardly|barely|scarcely|single|lone|numerous|countless|multiple|plenty|lots|a lot|much of|minority|fraction|bulk|no (?:${COUNTED.en})`,
    "en",
  ),
  he: word(
    "אפס|אחד|אחת|שניים|שתיים|שני|שתי|שלושה|שלוש|ארבעה|ארבע|חמישה|חמש|שישה|שש|שבעה|שבע|שמונה|תשעה|תשע|עשרה|עשר|עשרות|עשרים|שלושים|ארבעים|חמישים|שישים|שבעים|שמונים|תשעים|מאה|מאתיים|מאות|אלף|אלפיים|אלפי|אלפים|מיליון|מיליוני|" +
      "חצי|חציים|חציין|חציו|מחצית|מחציתם|מחציתן|שליש|שלישם|רבע|רבעם|רבעים|רוב|רובם|רובן|רובו|מרבית|מרביתם|מרביתן|שניהם|שתיהן|שלושתם|שלושתן|כולם|כולן|כל|כמעט|" +
      "כפול|כפולה|פעמיים|הוכפל|הוכפלה|הוכפלו|הכפיל|הכפילה|הכפילו|שולש|שולשה|שולשו|שילש|שילשה|שילשו|" +
      `כמה|הרבה|רבים|רבות|מעט|מעטים|מעטות|קומץ|בודד|בודדת|בודדים|בודדות|יחיד|יחידה|יחידים|יחידות|בקושי|מיעוט|מיעוטם|אף|אפסי|אפסית|מספר (?:${COUNTED.he})|אין (?:${COUNTED.he})|לא (?:היו|היה|הייתה) (?:${COUNTED.he})`,
    "he",
  ),
}
/** "Three times as many": the word alone, since "according to" is the same with a letter before it. */
const TIMES: ByLanguage<RegExp> = { en: /\btimes as (many|much)\b/i, he: /(?<![א-ת])ו?(פי|איש לא)(?![א-ת])/ }
/** What holds one of those words and is no number; what everyone else did is one only beside their number. */
export const NO_NUMBER: ByLanguage<RegExp> = {
  en: /\bat all\b|\b(?:as|how) many\b|(?<=\{\w*others\w*\}(?:%| percent)? (?:of|among|for|with) )(?:(?:everyone|everybody) else|(?:all )?(?:the )?(?:others|rest)|other (?:people|sources))\b/gi,
  he: /(?<=\{\w*others\w*\}(?:%| אחוז) (?:אצל |בקרב |של )?)[בלמ]?כל (?:השאר|היתר|האחרים)(?![א-ת])|(?<![א-ת])כל כך(?![א-ת])|(?<![א-ת])בכל זאת(?![א-ת])/gi,
}

/** Why its own numbers, in digits or in words, may not be shown. */
export function amountProblem(text: string, lang: Language): string | null {
  if (DIGIT.test(text.replace(PLACEHOLDER, ""))) return "it has a number of its own"
  const plain = text.replace(NO_NUMBER[lang], " ").replace(PLACEHOLDER, " ")
  const said = plain.match(NUMBER_WORD[lang]) ?? text.replace(PLACEHOLDER, " ").match(TIMES[lang])
  return said ? `it says a number in words (${said[1] ?? ""})` : null
}

/** What makes a number a percentage, right after it. */
const PERCENT_AFTER: ByLanguage<RegExp> = { en: /^\s?(?:%|percent\b|per cent\b)/i, he: /^\s?(?:%|אחוז)/ }
/** A percentage with what makes it one. */
export const PERCENTAGE: ByLanguage<RegExp> = { en: /\{\w*percent\}\s?(?:%|percent\b|per cent\b)/gi, he: /\{\w*percent\}\s?(?:%|אחוז(?:ים)?(?![א-ת]))/gi }

/** A share is said as one, and a count is not. */
export function percentProblem(text: string, lang: Language): string | null {
  for (const m of text.matchAll(PLACEHOLDER)) {
    const said = PERCENT_AFTER[lang].test(text.slice(m.index + m[0].length))
    if (said !== isPercent(m[1] ?? "")) return said ? "it says a count as a percentage" : "it says a percentage as a count"
  }
  return null
}

import { placed, sentences, type ByLanguage, type Language } from "./parts.js"

/** A sentence has a number, or is a task: without one nobody could say whether it is so. Pure. */

/** A task says what to do, and claims nothing of anybody. */
export const TASK: ByLanguage<RegExp> = {
  en: /^(?:help|ask|check|fix|find|talk|contact|offer|send|write|look|reach|follow|show|give|invite|remind|explain|guide|understand|solve|resolve|review|learn|get|set|catch|track|call|tell|win|simplify|update|add|see|let|make|focus)\b/i,
  he: /^(?:(?:אפשר|כדאי|צריך) )?ל(?:עזור|תקן|בדוק|שאול|דבר|שלוח|פנות|הציע|הזמין|הזכיר|הסביר|הבין|ברר|גלות|מצוא|ראות|טפל|פתור|פשט|הראות|הוביל|לוות|התקשר|תת|חבר|החזיר|השיב|ענות|הוסיף|עדכן|המשיך|כתוב|שמור|עצור)(?![א-ת])/,
}
export const isTask = (sentence: string, lang: Language): boolean => TASK[lang].test(sentence.trim())

/** What our own sentences say of what follows. */
const FOLLOWS: ByLanguage<RegExp> = {
  en: /^(?:the|their|these) plans? (?:will )?ends? if (?:it is|they are) not fixed\.?$/i,
  he: /^אם לא מתקנים, המנו(?:י|יים) (?:נגמר|נגמרים|ייגמר|ייגמרו)\.?$/,
}
export function claimProblem(text: string, lang: Language): string | null {
  const bare = sentences(text).map((s) => s.trim()).filter((s) => s !== "" && placed(s).length === 0)
  return bare.every((s) => isTask(s, lang) || FOLLOWS[lang].test(s)) ? null : "it says something without a number"
}

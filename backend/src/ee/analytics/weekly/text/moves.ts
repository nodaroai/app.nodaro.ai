import { phrasesOf, type MeaningRules } from "./means.js"
import { isOfSomethingElse } from "./nouns.js"
import { lastWeeks, ofLastWeek, placed, sentences, spans, thisWeeks, without, word, type ByLanguage, type Language, type Placed, type Span } from "./parts.js"

/**
 * More, fewer, as many: only as this week's number and last week's say, right
 * before the one of them it leads to, of what they count and of nothing else. And
 * what two numbers never show: a record, better or worse, at least of what is an
 * exact number. Pure.
 */

/** What holds "up", "down" or "drop" and says no rise and no fall. */
const IDIOM: ByLanguage<RegExp> = {
  en: /\b(?:sign|follow|set|clean|open|show|end|start|check|wrap|bring|clear|use)(?:s|d|ed|ing|ning|ting)?[- ]ups?\b|\busing up\b|\b(?:give|gave|giving|make|made|come|came|write|wrote|catch)[- ]up\b|\b(?:track|write|wrote|note|drill|shut|turn)(?:s|d|ed|ing)?[- ]down\b/gi,
  he: /(?!)/g,
}
const UP: ByLanguage<RegExp> = {
  en: /\b(?:up|upward\w*|uptick|upturn|more|rise[sn]?|rose|rising|grew|grow[ns]?|growing|growth|increas\w*|higher|jump\w*|climb\w*|soar\w*|surg\w*|gain\w*|spik\w*|bigger|larger|greater|boost\w*|expand\w*|exceed\w*|surpass\w*|outpac\w*|outnumber\w*|overtak\w*|overtook|rebound\w*|recover\w*|multipl(?:y|ies|ied|ying)|quadrupl\w*|quintupl\w*|swell\w*|swoll\w*|balloon\w*|explod\w*|mount(?:s|ed|ing)|accelerat\w*|advanc(?:es?|ed|ing)|ascend\w*|strengthen\w*|widen\w*|pick(?:s|ed|ing) up|additional|extra|above|ahead of|beyond)\b/gi,
  he: word(
    "יותר|עלה|עלתה|עלו|עולה|עולים|עולות|עלייה|עליה|גדל|גדלה|גדלו|גדלים|גדלות|גידול|קפץ|קפצה|קפצו|קפיצה|צמח|צמחה|צמחו|צומח|צומחת|צומחים|צומחות|צמיחה|זינק|זינקה|זינקו|מזנק|מזנקים|זינוק|נסק|נסקה|נסקו|האמיר|האמירה|האמירו|" +
      "טיפס|טיפסה|טיפסו|מטפס|מטפסת|מטפסים|מטפסות|התגבר|התגברה|התגברו|מתגבר|מתגברת|מתגברים|מתגברות|התרבו|מתרבים|מתרבות|התרחב|התרחבה|התרחבו|התחזק|התחזקה|התחזקו|התאושש|התאוששה|התאוששו|התאוששות|מעל|" +
      "האיץ|האיצה|האיצו|מאיץ|מאיצה|מאיצים|האצה|התעצם|התעצמה|התעצמו|התנפח|התנפחה|התנפחו|הוסיף|הוסיפה|הוסיפו|נוסף|נוספה|נוספו|נוספים|נוספות|תוספת|הרקיע|הרקיעה|הרקיעו|התפוצץ|התפוצצה|התפוצצו|עקף|עקפה|עקפו",
    "he",
    "g",
  ),
}
const DOWN: ByLanguage<RegExp> = {
  en: /\b(?:down|downward\w*|downturn|downtick|fewer|less|fell|fallen|fall(?:s|ing)?|drop(?:s|ped|ping)?|decreas\w*|lower\w*|declin\w*|shrank|shrunk|shrink\w*|slump\w*|sank|slid|slid(?:e|es|ing)|plung\w*|tumbl\w*|dip(?:s|ped|ping)?|slip(?:s|ped|ping)?|smaller|reduc\w*|shortfall|weaken\w*|slow(?:s|ed|er|ing)|slowdown|below|contract(?:s|ed|ing)|collaps\w*|dwindl\w*|diminish\w*|evaporat\w*|erod\w*|erosion|taper\w*|wan(?:es|ed|ing)|subsid\w*|eas(?:es|ed|ing)|fad(?:es?|ed|ing)|cool(?:s|ed|ing)|lag(?:s|ged|ging)?|trail(?:s|ed|ing)|underperform\w*)\b/gi,
  he: word(
    "פחות|ירד|ירדה|ירדו|יורד|יורדת|יורדים|יורדות|ירידה|קטן|קטנה|קטנו|צנח|צנחה|צנחו|צונח|צונחת|צונחים|צניחה|נפל|נפלה|נפלו|נופל|נופלת|נופלים|נפילה|הצטמצם|הצטמצמה|הצטמצמו|מצטמצם|מצטמצמת|מצטמצמים|צמצום|התמעט|התמעטה|התמעטו|" +
      "מתמעט|מתמעטת|מתמעטים|מתמעטות|פחת|פחתה|פחתו|פוחת|פוחתת|פוחתים|פוחתות|נמוך|נמוכה|נמוכים|נמוכות|הידלדל|הידלדלה|הידלדלו|נשחק|נשחקה|נשחקו|דעך|דעכה|דעכו|דעיכה|נחלש|נחלשה|נחלשו|התכווץ|התכווצה|התכווצו|מתחת|" +
      "הואט|הואטה|הואטו|האט|האטה|האטו|התקרר|התקררה|התקררו|הצטנן|הצטננה|הצטננו|קרס|קרסה|קרסו|קריסה|נבלם|נבלמה|נבלמו|צלל|צללה|צללו|צלילה|התפוגג|התפוגגה|התפוגגו|פיגר|פיגרה|פיגרו|דלדול",
    "he",
    "g",
  ),
}
export const SAME: ByLanguage<RegExp> = {
  en: /\bas many\b|\b(?:the|about the|roughly the) same (?:number|amount|level|rate|pace|as)\b|\b(?:unchanged|unchanging|steady|steadily|flat|flatlin\w*|stable|stably|stabili[sz]\w*|constant|constantly|static|stagnat\w*|plateau\w*|identical|equal(?:s|led|ed|ly)?|similar|on (?:a )?par|in line with|level(?:l?ed)? off|(?:kept|keeps|keep|keeping) (?:pace|up)|no change|did not change|has not changed|have not changed)\b|\bheld (?:steady|firm|at)\b/gi,
  he: /כמו בשבוע|כמו לפני|אותו מספר|אותה כמות|אותו קצב|אותה רמה|(?:ללא|בלי|אין|לא היה) שינוי|לא השתנ(?:ה|תה|ו)(?![א-ת])|(?<![א-ת])[והבכלמש]{0,3}(?:יציב|יציבה|יציבים|יציבות|זהה|זהים|זהות|שווה|שווים|שוות|דומה|דומים|דומות|קבוע|קבועה|קבועים|קבועות|שמר על|שמרה על|שמרו על|התייצב|התייצבה|התייצבו|דרך במקום|דרכה במקום|דרכו במקום)(?![א-ת])/g,
}
/** Of all the weeks there were: two numbers show no record. */
const RECORD: ByLanguage<RegExp> = {
  en: /\b(?:record|records|record-\w+|peak(?:s|ed|ing)?|all[- ]time|highest|lowest|biggest|smallest|busiest|quietest|largest|strongest|weakest|rock bottom|never before|(?:than|as|since) ever)\b|\ba first\s*(?=[.,;:!?)]|$)/i,
  he: word("שיא|שיאי|שיאים|שיאו|פסגה|שפל|מעולם|אי פעם|מאז ומתמיד|הכי|הגבוה ביותר|הגבוהה ביותר|הנמוך ביותר|הנמוכה ביותר|הגדול ביותר|הגדולה ביותר|הקטן ביותר|הקטנה ביותר", "he"),
}
/** Whether a number is good is the reader's to say. */
const JUDGES: ByLanguage<RegExp> = {
  en: /\b(?:better|worse|best|worst|improv\w*|worsen\w*)\b/i,
  he: word("השתפר|השתפרה|השתפרו|השתפרות|הידרדר|הידרדרה|הידרדרו|הידרדרות|גרוע|גרועה|גרועים|גרועות|טוב יותר|טובה יותר|טובים יותר|טובות יותר|רע יותר|רעה יותר", "he"),
}
/** The numbers that are a least: "three times in a row or more", "more than 20 minutes". */
const THRESHOLD = "\\{(?:inARow|minutes|topInARow|topMinutes)\\}"
const MINUTES = "\\{(?:minutes|topMinutes)\\}"
export const AT_LEAST: ByLanguage<RegExp> = {
  en: new RegExp(`\\b(?:(?:more than|over) ${MINUTES}|at least ${THRESHOLD})|${THRESHOLD}(?: [a-z]+){0,4} or (?:more|longer)\\b`, "gi"),
  he: new RegExp(`(?<![א-ת])ו?(?:(?:יותר מ|מעל)[-־ ]?${MINUTES}|לפחות[-־ ]?${THRESHOLD})|${THRESHOLD}(?: [א-ת]+){0,4} או יותר(?![א-ת])`, "g"),
}
/** At least or at most, of any other number: each is exactly what it is. "More than" last week's is a comparison. */
const BOUND: ByLanguage<RegExp> = {
  en: /\b(?:at least|at most|or more|or fewer|or less|up to)\b|\b(?:over|under|above|below|beyond) \{|\b(?:more|fewer|less) than \{(?!\w*LastWeek\})/i,
  he: /(?<![א-ת])ו?(?:לפחות|לכל הפחות|לכל היותר|או יותר|או פחות)(?![א-ת])|(?<![א-ת])ו?(?:מעל|מתחת ל|עד)[-־ ]?\{|(?:יותר|פחות) מ[-־ ]?\{(?!\w*LastWeek\})/,
}
const ABOUT: ByLanguage<RegExp> = {
  en: /\b(?:about|around|roughly|approximately|some|close to|nearer) \{/i,
  he: /(?<![א-ת])ו?(?:כ[-־]|(?:בערך|סביב|בסביבות|קרוב ל)[-־ ]?)\{/,
}

/** Text in which what only looks like a rise or a fall is blank, and everything else is where it was. */
const plainOf = (text: string, lang: Language): string =>
  without(text, AT_LEAST[lang]).replace(IDIOM[lang], (found) => found.replace(/(?:ups?|down)$/i, (end) => " ".repeat(end.length)))

// ── Where it may stand ───────────────────────────────────────────────────────
interface Move extends Span {
  /** Up, down, or neither. */
  readonly way: 1 | -1 | 0
}

const movesOf = (plain: string, lang: Language): readonly Move[] => [
  ...spans(plain, UP[lang]).map((s): Move => ({ ...s, way: 1 })),
  ...spans(plain, DOWN[lang]).map((s): Move => ({ ...s, way: -1 })),
  ...spans(plain, SAME[lang]).map((s): Move => ({ ...s, way: 0 })),
]

/** What stands before a number something is compared with: "up from", "fewer than". */
const FROM: ByLanguage<RegExp> = {
  en: /\b(?:from|than|as|against|versus|with|compared to)\s*$/i,
  he: /(?<![א-ת])ו?(?:(?:לעומת|מול|אחרי|כמו)\s*|מ־|בהשוואה ל־)$/,
}
/** And before what it came to: "from last week's to this week's". */
const TO: ByLanguage<RegExp> = { en: /\bto\s*$/i, he: /(?<![א-ת])ל־$/ }
const DENIES: ByLanguage<RegExp> = { en: /(?:\b(?:not|no|never|without|nor)|n['’]t)(?: \w+){0,2} $/i, he: /(?<![א-ת])[ושה]?(?:לא|אין|בלי|ללא)(?: [א-ת]+){0,2} $/ }

/** Whether a move leads to one number of a pair as it should, with the other where it belongs. */
function leadsRight(sentence: string, move: Move, next: Placed, now: Placed, last: Placed, lang: Language): boolean {
  const from = FROM[lang].test(sentence.slice(0, next.from))
  if (next === last) return from && (now.to <= move.from || (now.from >= last.to && TO[lang].test(sentence.slice(last.to, now.from))))
  return !from && last.from >= now.to
}

// ── Of what it is said ───────────────────────────────────────────────────────
/** What each number of the week counts, in words. */
const SUBJECTS: Readonly<Record<string, ByLanguage<RegExp>>> = {
  signedUp: { en: /\bsign(?:s|ed|ing)?\b|\bjoin\w*|\bnew(?:comers)?\b/i, he: /נרשמ|הרשמ|חדשים|מצטרפ|הצטרפ/ },
  newPayers: { en: /\b(?:paid|pay|pays|paying|payments?|payers?)\b/i, he: /שילמ|משלמ|תשלומ|תשלום/ },
  runs: { en: /\b(?:runs?|ran|running)\b/i, he: /הרצ|הריצ/ },
  failedRuns: { en: /\bfail\w*/i, he: /נכשל|כישלו/ },
  active: { en: /\bactive\b/i, he: /פעיל/ },
  firstResult: { en: /\bresults?\b/i, he: /תוצאה|תוצאות/ },
}
/** And what no number of the week does. */
const OTHER_DOINGS: ByLanguage<RegExp> = {
  en: /\b(?:left|leave|leaves|leaving|stuck|stop\w*|return\w*|came|come|coming|made|make|making|opened|open|stayed|spent|ran out)\b/i,
  he: /עזב|עוזב|נתקע|הפסיק|חזר|חוזר|הגיע|מגיע|יצר|פתח|בילו|נגמר/,
}
/** What a word of a pair's own subject brings with it: failed runs are runs. */
const ALSO: Readonly<Record<string, readonly string[]>> = { failedRuns: ["runs"] }

const isOfTheWeek = (name: string): boolean => Object.hasOwn(SUBJECTS, name)
const otherSubjects = (name: string) => Object.entries(SUBJECTS).filter(([of]) => of !== name && !(ALSO[name] ?? []).includes(of))

/** Words that name nobody in particular. */
const BARE: ByLanguage<RegExp> = { en: /\b(?:the|a|an|only|and|but|also|now|then|people|this week|number)\b/gi, he: /(?<![א-ת])ו?ה?(?:רק|גם|אבל|אך|אנשים|שבוע|מספר)(?![א-ת])/g }

/** What leads to a number by a colon says what it counts: "Fewer people signed up: {signedUp}". */
function leadsFromAnother(sentence: string, said: string, move: Move, next: Placed, name: string, rules: MeaningRules): boolean {
  const colon = sentence.slice(move.to, next.from).lastIndexOf(":")
  if (colon < 0) return false
  const led = said.slice(0, move.to + colon)
  const label = led.slice(Math.max(...[",", "(", ";"].map((sign) => led.lastIndexOf(sign))) + 1)
  // "Fewer people: 40 people signed up" says no more than that there were.
  if (without(sentence.slice(0, move.to + colon).slice(led.length - label.length).replace(sentence.slice(move.from, move.to), ""), BARE[rules.lang]).trim() === "") return false
  return phrasesOf(name, rules).says.some((ways) => !ways[rules.lang].some((way) => label.search(way) >= 0))
}

/** "More people paid: {runs} runs" takes the way of one thing for another's. */
function isOfAnother(sentence: string, said: string, move: Move, next: Placed, name: string, rules: MeaningRules): boolean {
  const { numbers, lang } = rules
  if (leadsFromAnother(sentence, said, move, next, name, rules)) return true
  const before = [...placed(sentence)].reverse().find((p) => p.to <= move.from)
  if (isOfTheWeek(name)) {
    const clause = Math.max(...[",", "(", "–", "—"].map((sign) => sentence.slice(0, move.from).lastIndexOf(sign) + 1))
    const around = sentence.slice(Math.max(before?.to ?? 0, clause), next.from)
    return otherSubjects(name).some(([, said]) => said[lang].test(around)) || OTHER_DOINGS[lang].test(around)
  }
  const between = sentence.slice(move.to, next.from)
  if ((between.match(/[\p{L}-]+/gu) ?? []).some((word) => isOfSomethingElse(word, name, lang))) return true
  return otherSubjects(name).some(([of, said]) => Object.hasOwn(numbers, lastWeeks(of)) && said[lang].test(between))
}

function moveProblem(sentence: string, said: string, move: Move, rules: MeaningRules): string | null {
  const { numbers, lang } = rules
  const inIt = placed(sentence)
  const next = inIt.find((p) => p.from >= move.to)
  const name = thisWeeks(next?.name ?? "")
  const now = inIt.find((p) => p.name === name)
  const last = inIt.find((p) => p.name === lastWeeks(name))
  if (!next || !now || !last) return "it says more or less away from its numbers"
  if (DENIES[lang].test(sentence.slice(0, move.from))) return "it says more or less and that it is not so"
  if (!leadsRight(sentence, move, next, now, last, lang)) return "it says more or less the other way round"
  if (Math.sign((numbers[now.name] ?? 0) - (numbers[last.name] ?? 0)) !== move.way) return "it says more or less than the numbers do"
  return isOfAnother(sentence, said, move, next, name, rules) ? "it says more or less of something else" : null
}

/** `said`: the sentence as it is, where what only looks like a move is not blank. */
function sentenceProblem(sentence: string, said: string, rules: MeaningRules): string | null {
  const moves = movesOf(sentence, rules.lang)
  if (moves.length === 0) return null
  const names = new Set(placed(sentence).map((p) => p.name))
  const pairs = [...names].filter((n) => !ofLastWeek(n) && names.has(lastWeeks(n)))
  if (pairs.length === 0) return "it says more or less without both numbers"
  if (moves.length > pairs.length) return "it says more or less more often than its numbers do"
  return moves.map((m) => moveProblem(sentence, said, m, rules)).find((p) => p !== null) ?? null
}

export function comparisonProblem(text: string, rules: MeaningRules): string | null {
  const { lang } = rules
  const plain = plainOf(text, lang)
  if (JUDGES[lang].test(plain)) return "it says better or worse"
  if (BOUND[lang].test(plain)) return "it says at least or at most"
  if (ABOUT[lang].test(plain)) return "it says about how many"
  if (RECORD[lang].test(plain)) return "it says a record"
  const said = sentences(text)
  return sentences(plain).map((s, i) => sentenceProblem(s, said[i] ?? s, rules)).find((p) => p !== null) ?? null
}

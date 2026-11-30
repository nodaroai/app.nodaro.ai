import type { FindingKind, Pattern } from "../findings.js"
import type { ByLanguage, Language } from "./parts.js"

/**
 * What may be said of each number, and nothing else: that a finding's people did what it is about, that somebody who
 * did not come back did not. Each line is a way to say it; a denial is said only where it is in one. `like` is what a
 * model is given of them. Pure.
 */

export type Ways = ByLanguage<readonly RegExp[]>
export type Like = ByLanguage<readonly string[]>

export interface Phrases {
  /** Of each of these one way is said of it. */
  readonly says: readonly Ways[]
  /** And these may be said beside them. */
  readonly may?: readonly Ways[]
  readonly like: Like
}

/** "They were", "they have": said only with what may be said of them. */
const WITH: ByLanguage<string> = {
  en: "(?:(?:they|is|are|was|were|be|been|being|has|have|had|do|does|did) )*",
  he: "(?:[ושהכ]{0,3}(?:היו|היה|הייתה|הם|הן|הוא|היא) )*",
}
/** A way as whole words, in Hebrew with what may be joined before the first. */
const way = (source: string, lang: Language): RegExp =>
  lang === "en" ? new RegExp(`\\b${WITH.en}(?:${source})\\b`, "gi") : new RegExp(`(?<![א-ת])${WITH.he}[ושהכבלמ]{0,4}(?:${source})(?![א-ת])`, "g")
const ways = (en: readonly string[], he: readonly string[]): Ways => ({ en: en.map((s) => way(s, "en")), he: he.map((s) => way(s, "he")) })
const either = (...all: readonly Ways[]): Ways => ({ en: all.flatMap((w) => w.en), he: all.flatMap((w) => w.he) })
const like = (en: readonly string[], he: readonly string[]): Like => ({ en, he })

// ── Ways to say one thing ────────────────────────────────────────────────────
const NOT = "(?:(?:did|do|does|have|has|had|were|was|are|is)(?: not|n['’]t)|never)"
const A_RESULT = "(?:anything|something|a (?:first )?result|(?:the|their) first results?|results)"
const THE_PAYMENT = "(?:the|their|a) (?:payments?|checkouts?)"

/** No result, whatever they ran. */
const MADE_NOTHING = ways(
  [
    "(?:make|makes|made|making|create|created|creating|get|got|getting|reach|reached) nothing(?: at all)?",
    `${NOT} (?:make|made|create|created|get|got|reach|reached) ${A_RESULT}`,
    `without (?:making|creating|getting|reaching) ${A_RESULT}`,
    "nothing came out of it",
    "(?:(?:get|gets|got|getting|are|were|is|was|been|be) )?stuck",
    "stop(?:s|ped|ping)? (?:(?:at|in|on) (?:the|their) first steps?|before (?:the|their) first results?)",
    `before (?:they (?:made|make|got|get|reached|reach)|making|getting|reaching|creating) ${A_RESULT}`,
    "before (?:the|their|a) first result",
  ],
  [
    "לא (?:יצרו|יצר|יצרה|קיבלו|קיבל) (?:כלום|דבר|שום דבר|משהו)",
    "לא (?:נוצר|נוצרה|נוצרו|יצא|יצאה|יצאו)(?: (?:להם|מזה|ממנה))? (?:כלום|דבר|משהו|תוצאה|תוצאות)",
    "לא (?:הגיעו|הגיע|הגיעה) לתוצאה(?: ה?ראשונה)?",
    "לא (?:קיבלו|קיבל) תוצאה(?: ה?ראשונה)?",
    "בלי (?:ליצור|לקבל) (?:כלום|דבר|משהו|תוצאה)",
    "בלי להגיע לתוצאה(?: ה?ראשונה)?",
    "נתקע(?:ו|ה|ת|ים|ות)?",
    "תקוע(?:ה|ים|ות)?",
    "נעצר(?:ו|ה|ים|ות)? (?:לפני התוצאה הראשונה|בצעדים הראשונים)",
    "לפני ש(?:נוצר|נוצרה|יצרו) (?:משהו|תוצאה)",
    "לפני ה?תוצאה(?: ה?ראשונה)?",
  ],
)
/** Nor did they run anything: not so of whoever ran what failed. */
const RAN_NOTHING = ways(
  ["(?:run|ran|running|do|did|doing) nothing(?: at all)?", `${NOT} (?:run|ran) (?:anything|something)`, "without (?:running|doing) anything"],
  ["לא (?:הריצו|הריץ|הריצה|עשו|עשה) (?:כלום|דבר|שום דבר|משהו)", "בלי (?:להריץ|לעשות) (?:כלום|דבר|משהו)"],
)
const SOMETHING = ways(
  ["(?:make|makes|made|making|create|created|get|got|getting|reach|reached) (?:something|things|a (?:first )?result|(?:the|their) first results?|results)"],
  ["(?:יצרו|יצר|יצרה|עשו) (?:משהו|דברים)", "(?:קיבלו|קיבל|יצרו) תוצאה(?: ה?ראשונה)?", "(?:הגיעו|הגיע|הגיעה) לתוצאה(?: ה?ראשונה)?"],
)
const NOT_BACK = ways(
  [`${NOT}(?: (?:come|came|been|be|get|got))? back(?: yet)?`, `${NOT} return(?:ed)?(?: yet)?`, "without (?:coming back|returning)"],
  ["(?:לא|טרם) (?:חזרו|חזר|חזרה)", "בלי לחזור"],
)
const BACK = ways(["(?:come|came|coming) back", "return(?:s|ed|ing)?"], ["חזרו|חזר|חזרה|חוזרים"])
export const SIGNED_UP = ways(
  ["sign(?:s|ed|ing)? up", "sign-?ups?", "join(?:s|ed|ing)?", "newcomers?", "new"],
  ["נרשמ(?:ו|ים|ות|ה|ת)", "נרשם", "הרשמ(?:ה|ות)", "הצטרפ(?:ו|ה|ות)", "הצטרף", "מצטרפ(?:ים|ות)", "(?<!מ)חדש(?:ים|ות|ה)?"],
)
const CAME = ways(["(?:come|comes|came|coming)(?: from)?"], ["הגיעו|מגיע(?:ים|ות|ה)?|באו"])
const FIRST_RESULT = ways(
  ["(?:(?:get|got|getting|reach|reached|reaching|make|made|had|have|has) )?(?:a|the|their) first results?", "first results?"],
  ["(?:(?:הגיעו|הגיע|הגיעה|להגיע|קיבלו|לקבל|יצרו|ליצור) )?(?:את )?ל?ה?תוצאה ה?ראשונה", "תוצאות ה?ראשונות"],
)
const PAYING = ways(
  ["pay(?:s|ing)?", "(?:has|have|had|with) (?:a|an|the|their) (?:paid |active )?(?:plan|subscription)s?", "(?:paid )?plans?", "subscriptions?"],
  ["משלמ(?:ים|ות|ת)", "משלם", "מנוי(?:ים)?(?: בתשלום)?", "תוכני(?:ת|ות)(?: בתשלום)?"],
)
/** Whoever pays, and nobody else. */
const CUSTOMERS = ways(["customers?"], ["לקוח(?:ה|ות)?"])
const RUNS = ways(["runs?", "ran"], ["הרצ(?:ה|ות)", "הריצו"])
const RAN_SOMETHING = ways(["ran something"], ["הריצו משהו"])
const FAILED = ways(
  ["(?:kept|keep|keeps) failing", "fail(?:s|ed|ing)?", "failures?", "(?:hit|hits|hitting|got|had) (?:errors?|problems?|issues?)"],
  ["נכשל(?:ו|ה|ים|ות|ת)?", "כישלון", "כישלונות"],
)
/** What failed, as a thing to look at. */
const FAILED_THINGS = ways(["failed (?:runs?|attempts?)", "failures?", "runs?"], ["(?:ה?הרצות|ה?ניסיונות)(?: ש?נכשלו)?", "כישלונות"])
const ERRORS = ways(["errors?", "problems?", "issues?", "attempts?"], ["שגיא(?:ה|ות)", "תקל(?:ה|ות)", "בעיות", "ניסיונות"])
/** Not once alone. */
const KEPT_ON = ways(["(?:kept|keep|keeps) failing", "again and again", "in a row"], ["שוב ושוב", "רצף"])
const TIMES = ways(["times", "failures?"], ["פעמים", "כישלונות"])
const IN_A_ROW = ways(["in a row"], ["רצף"])
const OPENED_EDITOR = ways(["open(?:s|ed|ing)? (?:the|an|our) editor"], ["פתחו את העורך"])
/** "For a long time": how long, where no number says it. */
export const FOR_LONG = ways(["for a long time"], ["הרבה זמן"])
const STAYED = either(FOR_LONG, ways(["(?:stay|stays|stayed|staying|spend|spent|spending|worked|working)"], ["(?:היו|עבדו) באתר", "בילו", "נשארו"]))
const ON_SITE = ways(["(?:on|in) (?:the|our) (?:site|app)"], ["באתר"])

// ── The numbers of any text ──────────────────────────────────────────────────
export const OF_NUMBER: Readonly<Record<string, Phrases>> = {
  signedUp: { says: [SIGNED_UP], like: like(["signed up", "joined", "sign-ups"], ["נרשמו", "הצטרפו", "הרשמות"]) },
  firstResult: { says: [FIRST_RESULT], like: like(["got their first result"], ["הגיעו לתוצאה ראשונה"]) },
  newPayers: {
    says: [ways(["(?:pay|paid|paying|payments?) for the first time", "first payments?", "new paying"], ["(?:שילמו|שילם|שילמה) לראשונה", "תשלום ראשון", "תשלומים ראשונים", "משלמים חדשים"])],
    may: [CUSTOMERS],
    like: like(["paid for the first time"], ["שילמו לראשונה"]),
  },
  active: { says: [ways(["active", "used (?:the|our) (?:app|product)"], ["פעיל(?:ים|ות|ה)?", "השתמשו במוצר"])], like: like(["were active", "used the app"], ["היו פעילים", "השתמשו במוצר"]) },
  paying: { says: [PAYING], may: [CUSTOMERS], like: like(["paying customers"], ["לקוחות משלמים"]) },
  runs: { says: [RUNS], like: like(["runs"], ["הרצות"]) },
  failedRuns: { says: [FAILED, RUNS], like: like(["runs failed", "failed runs"], ["הרצות נכשלו"]) },
  inARow: { says: [IN_A_ROW], may: [TIMES, FAILED, ways(["had"], [])], like: like(["times in a row", "times in a row or more"], ["פעמים ברצף", "פעמים ברצף או יותר"]) },
  minutes: { says: [ways(["minutes?"], ["דקות"])], like: like(["minutes"], ["דקות"]) },
  notBack: { says: [NOT_BACK], like: like(["did not come back", "have not returned"], ["לא חזרו"]) },
  made: { says: [SOMETHING], like: like(["made something", "got a result"], ["יצרו משהו", "הגיעו לתוצאה"]) },
  madePercent: { says: [SOMETHING], like: like(["made something"], ["יצרו משהו"]) },
  othersMadePercent: { says: [SOMETHING], like: like(["of everyone else"], ["אצל כל השאר"]) },
  percent: { says: [MADE_NOTHING], like: like(["made nothing"], ["לא יצרו כלום"]) },
}

/** Of a number nobody knows, nothing; and of people who are of no finding, nothing but how many. */
export const OF_NOTHING: Phrases = { says: [ways([], [])], like: like([], []) }
export const OF_NOBODY: Phrases = { says: [], like: like([], []) }

/** Of a source it is how many came from there: that they signed up need not be said. */
export const OF_A_SOURCE: Phrases = { says: [], may: [SIGNED_UP, CAME], like: like(["people who came from"], ["אנשים שהגיעו"]) }

// ── The people of a finding ──────────────────────────────────────────────────
/** They came as far as paying: who did not pay is everybody else too. */
const GOT_THERE = ways(["checkouts?", "(?:payment|checkout) pages?", "finish(?:ed|ing)?", "complet(?:e|ed|ing)"], ["(?:את )?דף התשלום", "סיימו|סיים|לסיים", "השלימו|להשלים", "הושלם|הושלמו"])

export const OF_KIND: Readonly<Record<FindingKind, Phrases>> = {
  "payment-failed": {
    says: [ways(
      ["(?:payments?|cards?)(?: (?:that|which))?(?: (?:have|has|had))? failed", "failed (?:payments?|cards?)", `(?:payments?|cards?)(?: (?:that|which))? ${NOT} (?:go|gone) through`],
      ["(?:תשלום|תשלומים)(?: (?:שלהם|שלהן|שלו|שלה))? ש?(?:נכשלו|נכשל|לא עברו|לא עבר)"],
    )],
    may: [CUSTOMERS, ways(
      ["(?:the|their|these) (?:plans?|subscriptions?) (?:will )?ends? if (?:it is|they are) not fixed"],
      ["מנוי(?:ים)? (?:ייגמרו|ייגמר|נגמרים|נגמר) אם (?:זה|הם) לא (?:יתוקן|יתוקנו)", "אם לא מתקנים, ה?מנוי(?:ים)? (?:נגמרים|נגמר|ייגמרו|ייגמר)"],
    )],
    like: like(["payments did not go through", "payments failed"], ["תשלומים לא עברו", "שהתשלום שלהם נכשל"]),
  },
  "paying-at-risk": {
    says: [PAYING, ways(
      ["(?:may|might|could) (?:be leaving|leave|stop)", "(?:(?:became|become) )?likely to (?:leave|stop)", "(?:at )?(?:a )?high risk(?: of leaving)?", "(?:at )?risk of leaving"],
      ["עלול(?:ה|ים|ות)? (?:לעזוב|להיגמר|להפסיק)", "סיכון (?:גבוה(?: לעזוב| לעזיבה)?|לעזוב|לעזיבה)"],
    )],
    may: [CUSTOMERS, ways([], ["עברו|עבר"])],
    like: like(["paying customers became likely to leave", "paying customers may leave"], ["עברו לסיכון גבוה", "עלולים לעזוב"]),
  },
  checkout: {
    says: [ways(
      [
        `${NOT} (?:pay|paid|finish(?:ed)?|complete(?:d)?)(?: (?:paying|it|${THE_PAYMENT}))?`, `without (?:paying|finishing|completing)(?: (?:paying|it|${THE_PAYMENT}))?`,
        "(?:payments?|checkouts?) (?:that )?(?:was|were) not (?:finished|completed)",
      ],
      ["לא (?:שילמו|שילם|שילמה|סיימו|סיים|השלימו)(?: (?:לשלם|את התשלום))?", "(?:ה?תשלום )?לא (?:הושלם|הושלמו)", "בלי (?:לשלם|לסיים לשלם|לסיים את התשלום|להשלים את התשלום)"],
    ), GOT_THERE],
    may: [ways(
      ["(?:open(?:s|ed|ing)?|reach(?:ed)?|visited|(?:got|came|went) to|started|began)"],
      ["פתחו|פתח|פתחה", "הגיעו|הגיע"],
    )],
    like: like(["opened the payment page and did not pay", "did not finish paying"], ["פתחו את דף התשלום ולא שילמו", "לא סיימו לשלם"]),
  },
  "failed-in-a-row": { says: [FAILED, KEPT_ON], may: [RAN_SOMETHING, ERRORS, ways(["runs?"], ["הרצ(?:ה|ות)"])], like: like(["kept failing", "failed again and again"], ["נכשלו שוב ושוב"]) },
  "source-stuck": { says: [MADE_NOTHING], may: [SIGNED_UP, CAME], like: like(["made nothing", "got stuck", "came from"], ["לא יצרו כלום", "נתקעו", "הגיעו"]) },
  "nothing-made": { says: [MADE_NOTHING, SIGNED_UP], like: like(["new people made nothing", "people who signed up made nothing"], ["נרשמו ולא יצרו כלום", "חדשים לא יצרו כלום"]) },
  "out-of-credits": {
    says: [ways(
      [
        "(?:ran|run|running) out of (?:(?:the|their) )?credits", "(?:ran|run|running) out", "used up (?:the|their) (?:last )?credits", "used (?:the|their) last credits", "out of credits",
        "(?:has|have|had|with) no credits(?: left)?",
      ],
      ["נגמר(?:ו|ה|ים)?(?: (?:להם|להן))?", "השתמשו בקרדיטים האחרונים(?: שלהם)?", "ניצלו את הקרדיטים האחרונים(?: שלהם)?"],
    )],
    may: [ways(["(?:has|have|had|with) no paid (?:plan|subscription)s?", "(?:do|does|did) not have a paid (?:plan|subscription)", "without a paid plan"], ["ה?קרדיטים(?: האחרונים)?", "אין להם (?:מנוי|תוכנית) בתשלום", "בלי (?:מנוי|תוכנית) בתשלום"])],
    like: like(["ran out of credits", "have no paid plan"], ["נגמרו להם הקרדיטים", "אין להם מנוי בתשלום"]),
  },
  "long-visits": { says: [STAYED, MADE_NOTHING], may: [ON_SITE], like: like(["stayed over {minutes} minutes and made nothing"], ["היו באתר יותר מ־{minutes} דקות ולא יצרו כלום"]) },
  left: {
    says: [either(
      NOT_BACK,
      ways(
        ["left", "leav(?:e|es|ing)", "stop(?:s|ped|ping)? (?:coming|using (?:the|our) (?:app|product)|making things)", "(?:did|made|ran|doing|making) nothing(?: at all)? for a month"],
        ["עזב(?:ו|ה)?", "עוזב(?:ים|ות|ת)?", "הפסיק(?:ו|ה)? (?:לבוא|להשתמש במוצר|ליצור)", "לא (?:עשו|יצרו|הריצו) כלום במשך חודש"],
      ),
    )],
    may: [ways(["used to (?:make (?:things|something)|come)"], ["יצרו דברים(?: בעבר)?"])],
    like: like(["left", "stopped coming", "did nothing for a month", "used to make things"], ["עזבו", "הפסיקו לבוא", "לא עשו כלום במשך חודש", "יצרו דברים בעבר"]),
  },
}

/** What a task may say besides: what it is to come to. `says`: enough to say whom it is about. */
interface OfTask {
  readonly says?: Ways
  readonly may?: readonly Ways[]
}
const START: OfTask = { may: [FIRST_RESULT, ways(["first steps?", "make something", "get started", "new", "newcomers"], ["ליצור משהו"])] }

export const OF_TASK: Readonly<Record<FindingKind, OfTask>> = {
  "payment-failed": {
    says: ways(["fix (?:the|their|a) (?:payments?|cards?)"], ["לתקן (?:את )?ה?(?:תשלום|תשלומים)"]),
    may: [CUSTOMERS, ways(["payments?", "cards?", "plans?", "pay"], ["תשלום|תשלומים", "כרטיס", "מנוי(?:ים)?", "לשלם"])],
  },
  "paying-at-risk": { may: [CUSTOMERS, ways(["stay", "paying"], ["להישאר"])] },
  checkout: {
    says: ways([`(?:finish|complete)(?: (?:paying|${THE_PAYMENT}))`, "what stopped them(?: from paying)?"], ["לסיים (?:לשלם|את התשלום)", "להשלים את התשלום"]),
    may: [ways(["pay", "payments?", "checkouts?", "plans?"], ["לשלם", "תשלום"])],
  },
  "failed-in-a-row": { may: [FAILED_THINGS, ERRORS, ways(["ran"], ["הריצו"])] },
  "source-stuck": START,
  "nothing-made": START,
  "out-of-credits": { says: ways(["credits?"], ["קרדיטים"]), may: [ways(["(?:paid )?plans?", "subscriptions?"], ["מנוי(?:ים)?(?: בתשלום)?", "תוכנית"])] },
  "long-visits": { may: [FIRST_RESULT] },
  left: { says: ways(["back"], ["להחזיר", "לחזור"]), may: [ways(["win", "return", "stopped"], [])] },
}

/** The people of a group. */
export const OF_GROUP: Readonly<Record<Pattern, Phrases>> = {
  "never-opened-editor": {
    says: [ways([`${NOT} open(?:ed)? (?:the|an|our) editor`, "without opening (?:the|an|our) editor"], ["לא (?:פתחו|פתח|פתחה) את העורך", "בלי לפתוח את העורך"])],
    like: like(["never opened the editor"], ["לא פתחו את העורך"]),
  },
  "opened-no-run": { says: [OPENED_EDITOR, either(MADE_NOTHING, RAN_NOTHING)], like: like(["opened the editor and ran nothing"], ["פתחו את העורך ולא הריצו כלום"]) },
  "runs-failed": { says: [FAILED], may: [RAN_SOMETHING, RUNS, ways(["it"], [])], like: like(["ran something, and it failed"], ["הריצו, וההרצה נכשלה"]) },
  "run-not-ended": { says: [MADE_NOTHING], may: [RAN_SOMETHING, RUNS], like: like(["ran something, and nothing came out of it"], ["הריצו, ולא יצאה תוצאה"]) },
  "in-editor": { says: [ways(["in (?:the|an|our) editor"], ["עורך"])], may: [STAYED], like: like(["were in the editor"], ["היו בעורך"]) },
  elsewhere: { says: [ways(["pages?"], ["דפים", "דף"])], may: [STAYED], like: like(["were on pages"], ["היו בדפים"]) },
  "not-back": { says: [NOT_BACK], like: like(["did not come back"], ["לא חזרו"]) },
  "back-no-run": { says: [BACK], may: [MADE_NOTHING, RAN_NOTHING], like: like(["came back and ran nothing"], ["חזרו, ולא הריצו כלום"]) },
  "tried-again": { says: [ways(["(?:try|tries|tried|trying) again"], ["ניסו שוב"])], like: like(["tried again"], ["ניסו שוב"]) },
}

/** What any sentence may say. */
export const ANYWHERE = ways(
  ["(?:the|our) main thing", "the number of", "(?:there|it|that)(?= +\\{)", "there (?:is|are|was|were)(?= +\\{)", "(?:it|that) (?:is|was)(?= +\\{)"],
  ["ה?דבר (?:העיקרי|החשוב)", "לפי המספרים", "מספר", "כאלה|כאלו", "(?:היו|היה|הייתה)(?= +[בלמ]?־?\\{)"],
)
/** And any task. */
export const ANY_TASK = ways(["the list says agreed to marketing emails", "what made(?= (?:the )?\\{)"], ["ברשימה כתוב שאישרו דיוור"])

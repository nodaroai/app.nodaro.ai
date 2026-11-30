import { ownName, type ByLanguage, type Language } from "./parts.js"

/** The things that are counted, by what they are called, and which of them each number counts. Pure. */

type Counted = "people" | "runs" | "minutes" | "payments" | "other"

const list = (words: string): readonly string[] => words.trim().split(/\s+/)
const nouns = (byKind: Readonly<Record<Counted, string>>): ReadonlyMap<string, Counted> =>
  new Map((Object.entries(byKind) as [Counted, string][]).flatMap(([kind, words]) => list(words).map((w) => [w, kind] as const)))

const NOUNS: ByLanguage<ReadonlyMap<string, Counted>> = {
  en: nouns({
    people: "people person customer customers account accounts user users visitor visitors member members newcomer newcomers sign-up sign-ups signup signups",
    runs: "run runs attempt attempts try tries failure failures error errors time times",
    minutes: "minute minutes",
    payments: "payment payments",
    other: "result results visit visits credit credits plan plans subscription subscriptions step steps page pages link links source sources email emails message messages problem problems issue issues question questions group groups thing things",
  }),
  he: nouns({
    people: "אנשים לקוח לקוחות משתמש משתמשים חשבון חשבונות מבקר מבקרים מנוי מנויים נרשם נרשמים",
    runs: "הרצה הרצות ניסיון ניסיונות כישלון כישלונות שגיאה שגיאות תקלה תקלות פעם פעמים",
    minutes: "דקה דקות",
    payments: "תשלום תשלומים",
    other: "תוצאה תוצאות ביקור ביקורים קרדיט קרדיטים תוכנית תוכניות צעד צעדים שלב שלבים דף דפים קישור קישורים מקור מקורות הודעה הודעות בעיה בעיות שאלה שאלות קבוצה קבוצות דברים",
  }),
}

/** How often, which is said of people. */
const TIMES: ReadonlySet<string> = new Set(["time", "times", "failure", "failures", "try", "tries", "פעם", "פעמים", "כישלון", "כישלונות"])

/** What each number counts; people, where it is not here. */
const COUNTS: Readonly<Record<string, readonly Counted[]>> = {
  people: ["people", "payments"], runs: ["runs"], failedRuns: ["runs"], inARow: ["runs"], minutes: ["minutes"],
}

/** What a word is the name of, in Hebrew also with "the" joined to it. */
const countedBy = (noun: string, lang: Language): Counted | undefined => NOUNS[lang].get(noun) ?? (lang === "he" ? NOUNS.he.get(noun.replace(/^ה/, "")) : undefined)

/** Whether words name people beside a number of runs, or runs and nobody beside a number of people. */
export function namesOthers(words: string, name: string, lang: Language): boolean {
  const named = new Set((words.match(/[\p{L}-]+/gu) ?? []).flatMap((w) => (TIMES.has(w.toLowerCase()) ? [] : [countedBy(w.toLowerCase(), lang)])))
  const counts = COUNTS[ownName(name)] ?? ["people"]
  return counts.includes("runs") ? named.has("people") : counts.includes("people") && named.has("runs") && !named.has("people") && !named.has("payments")
}

/** Whether a word is the name of something a number does not count. */
export function isOfSomethingElse(noun: string, name: string, lang: Language): boolean {
  const counted = countedBy(noun.toLowerCase(), lang)
  return counted !== undefined && !(COUNTS[ownName(name)] ?? ["people"]).includes(counted)
}

import type { Words } from "@/ee/components/admin/numbers/language"
import type { PriceChangeSource } from "@/ee/lib/price-sheet-types"
import { amount } from "./logic"

/**
 * What the price sheet says, in Hebrew and in English (the admin's two
 * languages). Pure. No supplier is named here.
 */

export const TITLE: Words = { he: "מחירון", en: "Price list" }

export const SUBTITLE: Words = {
  he: "המחיר שהלקוח משלם על כל בקשה. כל שינוי נרשם, ואפשר להחזיר אותו בלחיצה.",
  en: "What the customer pays for each request. Every change is recorded, and can be undone with one click.",
}

/** The link to the Models table, where a model is switched on or off and limited to a plan. */
export const TABLE_LINK: Words = { he: "כל המודלים: הפעלה והגבלה למנוי", en: "All models: on, off and plan limits" }

export const NO_DATA: Words = { he: "אין נתון", en: "No data" }

export const credits = (n: number): Words => ({ he: `${amount(n)} קרדיטים`, en: `${amount(n)} credits` })

/** Credits, or "No data" where there is no figure: never 0 in its place. */
export const creditsOrNone = (n: number | null): Words => (n === null ? NO_DATA : credits(n))

export const FILTERS = {
  search: { he: "חיפוש", en: "Search" },
  searchPlaceholder: { he: "שם מודל", en: "Model name" },
  type: { he: "סוג", en: "Type" },
  all: { he: "הכול", en: "All" },
  video: { he: "וידאו", en: "Video" },
  image: { he: "תמונות", en: "Images" },
} as const satisfies Readonly<Record<string, Words>>

export const shownOf = (shown: number, all: number): Words => ({
  he: `מוצגים ${amount(shown)} מתוך ${amount(all)} מחירים.`,
  en: `Showing ${amount(shown)} of ${amount(all)} prices.`,
})

export const COLUMNS = {
  price: { he: "מחיר", en: "Price" },
  customer: { he: "הלקוח משלם", en: "Customer pays" },
  state: { he: "מצב", en: "State" },
  floor: { he: "רצפת המחיר", en: "Price floor" },
  mark: { he: "סימון", en: "Mark" },
  action: { he: "פעולה", en: "Action" },
} as const satisfies Readonly<Record<string, Words>>

export const LIST_LABEL: Words = { he: "המחירים", en: "The prices" }
export const OPEN: Words = { he: "פתיחה", en: "Open" }
export const OPENED: Words = { he: "פתוח למטה", en: "Open below" }
export const NO_ROWS: Words = { he: "אין מחירים שמתאימים לסינון.", en: "No prices match the filter." }

/** Under the list: where the floor comes from. */
export const LIST_NOTE: Words = {
  he: "רצפת המחיר מגיעה מהתוסף שמותקן בשרת, בקרדיטים כמו המחיר. כשאין תוסף, או שהוא לא מסר רצפה למחיר, מוצג \"אין נתון\".",
  en: "The price floor comes from the plugin installed on the server, in credits like the price. Where there is no plugin, or it gave no floor for a price, it says \"No data\".",
}

/** The base price, beside what the customer pays, where the two differ. */
export const inPanel = (n: number): Words => ({ he: `המחיר בלוח: ${amount(n)}`, en: `Price in the panel: ${amount(n)}` })

export const STATE = {
  locked: { he: "נעול", en: "Locked" },
  systemSets: { he: "המערכת קובעת", en: "Set by the system" },
} as const satisfies Readonly<Record<string, Words>>

/** A model on the alternate route: what is charged is the route's price, not the row's. Saving the row is never refused. */
export const ROUTED: Words = { he: "מנותב: המחיר נקבע במסלול", en: "Routed: the route sets the price" }

export const MARK_SHORT = {
  below: { he: "מתחת לרצפה", en: "Below the floor" },
  above: { he: "מעל הרצפה", en: "Above the floor" },
  none: NO_DATA,
} as const satisfies Readonly<Record<string, Words>>

const CATEGORY_WORDS: Readonly<Record<string, Words>> = {
  video: { he: "וידאו", en: "video" },
  image: { he: "תמונה", en: "image" },
  audio: { he: "אודיו", en: "audio" },
  music: { he: "מוזיקה", en: "music" },
  text: { he: "טקסט", en: "text" },
  processing: { he: "עיבוד", en: "processing" },
  utility: { he: "כלי עזר", en: "utility" },
  other: { he: "אחר", en: "other" },
}

/** A category's word; one with no words of its own is said as the price list keeps it. */
export const categoryWords = (category: string): Words => CATEGORY_WORDS[category] ?? { he: category, en: category }

export const EDITOR = {
  heading: { he: "המחיר ללקוח", en: "Customer price" },
  label: { he: "המחיר", en: "Price" },
  unit: { he: "קרדיטים", en: "credits" },
  save: { he: "שמירה", en: "Save" },
  saving: { he: "שומר…", en: "Saving…" },
  saved: { he: "שמור", en: "Saved" },
  notSaved: { he: "עוד לא נשמר", en: "Not saved yet" },
  savedNow: { he: "המחיר נשמר.", en: "The price was saved." },
  notAPrice: { he: "המחיר הוא מספר שלם של קרדיטים, 0 או יותר.", en: "A price is a whole number of credits, 0 or more." },
  note: {
    he: "מקלידים מחיר ורואים מיד את הסימון למטה. שום דבר לא נשמר עד שלוחצים \"שמירה\". שמירה נרשמת בהיסטוריה ונועלת את המחיר.",
    en: "Type a price and see the mark below at once. Nothing is saved until you press \"Save\". A save is recorded in the history and locks the price.",
  },
  lockedChip: { he: "נעול: עדכון של המערכת לא ידרוס", en: "Locked: a system update will not overwrite it" },
  freeChip: { he: "המערכת קובעת", en: "Set by the system" },
  freeText: {
    he: "עדכון של המערכת יכול לשנות את המחיר הזה. שמירה של מחיר אחר כאן נועלת אותו.",
    en: "A system update may change this price. Saving another price here locks it.",
  },
  unlock: { he: "חזור למחיר שהמערכת קובעת", en: "Go back to the price the system sets" },
  unlocking: { he: "חוזר…", en: "Going back…" },
  unlockedKept: {
    he: "הנעילה הוסרה. המערכת לא קובעת מחיר לשורה הזו, ולכן המחיר נשאר כמו שהוא.",
    en: "Unlocked. The system sets no price for this row, so the price stays as it is.",
  },
} as const satisfies Readonly<Record<string, Words>>

/** What the customer pays at the saved price. */
export const chargedNow = (n: number | null): Words => ({
  he: `הלקוח משלם היום: ${n === null ? NO_DATA.he : `${amount(n)} קרדיטים`}`,
  en: `The customer pays today: ${n === null ? NO_DATA.en : `${amount(n)} credits`}`,
})

export const lockedText = (seeded: number | null): Words => ({
  he: `המחיר הזה נקבע כאן, בלוח. המערכת קובעת היום: ${seeded === null ? `${NO_DATA.he}.` : `${amount(seeded)} קרדיטים.`}`,
  en: `This price was set here, in the panel. The system sets today: ${seeded === null ? `${NO_DATA.en}.` : `${amount(seeded)} credits.`}`,
})

export const unlockedTo = (n: number): Words => ({
  he: `הנעילה הוסרה, והמחיר חזר ל-${amount(n)} קרדיטים.`,
  en: `Unlocked: the price is back to ${amount(n)} credits.`,
})

export const FLOOR = {
  heading: { he: "הרצפה ליד המחיר", en: "The floor beside the price" },
  sub: { he: "מסמנים כשהמחיר שהקלדת מתחת לרצפת המחיר.", en: "Marked when the price you typed is below the price floor." },
  typed: { he: "המחיר שהקלדת", en: "The price you typed" },
  charged: { he: "הלקוח משלם במחיר השמור", en: "The customer pays at the saved price" },
  floor: { he: "רצפת המחיר", en: "Price floor" },
  belowTitle: { he: "המחיר מתחת לרצפה", en: "The price is below the floor" },
  aboveTitle: { he: "המחיר מעל הרצפה", en: "The price is above the floor" },
  noneTitle: { he: "אין נתון על רצפת המחיר", en: "No data on the price floor" },
  noneText: { he: "לא נמסרה רצפה למחיר הזה, ולכן אין סימון.", en: "No floor was given for this price, so there is no mark." },
  atFloor: { he: "המחיר שווה לרצפה.", en: "The price equals the floor." },
  onlyMark: { he: "זה רק סימון. השמירה עוברת כמו שהקלדת.", en: "This is only a mark. The save goes through as you typed it." },
  routedMark: {
    he: "מנותב: הסימון משווה את המחיר שהמסלול גובה לרצפה, ולא את המחיר שהקלדת.",
    en: "Routed: the mark weighs the price the route charges against the floor, not the price you typed.",
  },
} as const satisfies Readonly<Record<string, Words>>

export const belowBy = (gap: number): Words => ({ he: `חסרים ${amount(gap)} קרדיטים עד הרצפה.`, en: `${amount(gap)} credits short of the floor.` })
export const aboveBy = (gap: number): Words => ({ he: `${amount(gap)} קרדיטים מעל הרצפה.`, en: `${amount(gap)} credits above the floor.` })

/** What a price buys: said by its category. */
export type Yielded = "video" | "image" | "other"

const SUCH: Readonly<Record<Yielded, Words>> = {
  video: { he: "סרטונים כאלה", en: "such videos" },
  image: { he: "תמונות כאלה", en: "such images" },
  other: { he: "תוצאות כאלה", en: "such results" },
}

const NOUN: Readonly<Record<Yielded, Words>> = {
  video: { he: "סרטונים", en: "videos" },
  image: { he: "תמונות", en: "images" },
  other: { he: "תוצאות", en: "results" },
}

export const plansHeading = (what: Yielded): Words => ({
  he: `כמה ${SUCH[what].he} נותנים הקרדיטים החודשיים של כל מנוי`,
  en: `How many ${SUCH[what].en} each plan’s monthly credits give`,
})

export const planCount = (n: number, what: Yielded): Words => ({ he: `${amount(n)} ${NOUN[what].he}`, en: `${amount(n)} ${NOUN[what].en}` })
export const planCredits = (n: number): Words => ({ he: `${amount(n)} קרדיטים בחודש`, en: `${amount(n)} credits a month` })

export const PLANS = {
  sub: {
    he: "לפי המחיר השמור שהלקוח משלם, מעוגל כלפי מטה. מנוי חודשי ומנוי שנתי נותנים אותם קרדיטים בחודש.",
    en: "At the saved price the customer pays, rounded down. Monthly and yearly plans give the same credits each month.",
  },
  fromTiers: {
    he: "התוכניות שבמכירה לא נקראו עכשיו, ולכן אלה הקרדיטים של דרגות המנוי.",
    en: "The plans on sale could not be read just now, so these are the plan tiers’ credits.",
  },
  draftPending: { he: "הספירה למחיר שהקלדת תופיע אחרי השמירה.", en: "The count for the price you typed shows once it is saved." },
  free: { he: "חינם", en: "Free" },
  none: { he: "אין מנויים בתשלום להציג.", en: "There are no paid plans to show." },
} as const satisfies Readonly<Record<string, Words>>

const PLAN_NAMES: Readonly<Record<string, Words>> = {
  basic: { he: "בייסיק", en: "Basic" },
  standard: { he: "סטנדרט", en: "Standard" },
  pro: { he: "פרו", en: "Pro" },
  business: { he: "ביזנס", en: "Business" },
}

/** A plan's name: its own words where it has them, else as the server names it. */
export const planName = (id: string, name: string): Words => PLAN_NAMES[id] ?? { he: name, en: name }

export const HISTORY = {
  heading: { he: "היסטוריה של המחיר", en: "Price history" },
  sub: {
    he: "כל שינוי: מי, מתי, ממה למה. \"החזר\" מחזיר רק את מה שהשינוי הזה שינה, וכל דבר רק אם הוא עדיין כמו שהשינוי השאיר אותו. מה ששונה אחריו, כמו כיבוי של המודל או הגבלה למנוי, נשאר כמו שהוא.",
    en: "Every change: who, when, from what to what. \"Undo\" puts back only what that change moved, and each part only while it is still as the change left it. What changed since, such as the model switched off or limited to a plan, stays as it is.",
  },
  label: { he: "השינויים במחיר", en: "Changes to the price" },
  when: { he: "מתי", en: "When" },
  who: { he: "מי", en: "Who" },
  from: { he: "ממה", en: "From" },
  to: { he: "למה", en: "To" },
  how: { he: "איך", en: "How" },
  action: { he: "פעולה", en: "Action" },
  system: { he: "המערכת", en: "The system" },
  admin: { he: "מנהל", en: "An admin" },
  revert: { he: "החזר", en: "Undo" },
  reverting: { he: "מחזיר…", en: "Undoing…" },
  isCurrent: { he: "המחיר כבר כזה", en: "Already at this price" },
  changedSince: { he: "המחיר שונה שוב מאז", en: "The price changed again since" },
  undone: { he: "השינוי הוחזר.", en: "The change was undone." },
  recreated: {
    he: "המחיר הזה נמחק בינתיים, ולכן הוא נוצר מחדש עם הערכים שהיו לו לפני השינוי.",
    en: "This price had been deleted since, so it was created again with the values it had before the change.",
  },
  nothingUndone: { he: "לא הוחזר כלום: מה שהשינוי שינה שונה שוב מאז.", en: "Nothing was undone: what the change moved has changed again since." },
  createdMeanwhile: {
    he: "המחיר הזה כבר נוצר מחדש בינתיים, ולכן לא שונה דבר.",
    en: "This price was created again meanwhile, so nothing was changed.",
  },
  nothingToUndo: {
    he: "אין מה להחזיר: השינוי הזה לא שינה שום דבר שהחזרה מחזירה.",
    en: "Nothing to undo: this change moved nothing an undo puts back.",
  },
  deleted: { he: "נמחק", en: "Deleted" },
  note: {
    he: "החזרה היא שינוי חדש: גם היא נרשמת כאן, ואפשר להחזיר גם אותה. החזרה נועלת את המחיר, כמו כל שמירה.",
    en: "An undo is a new change: it is recorded here too, and can itself be undone. An undo locks the price, like any save.",
  },
  none: { he: "אין עדיין שינויים במחיר הזה.", en: "No changes to this price yet." },
  notReady: {
    he: "ההיסטוריה עוד לא זמינה במסד הנתונים הזה. היא תתחיל אחרי העדכון הבא.",
    en: "The history is not in this database yet. It starts after the next release.",
  },
  more: { he: "הצגת שינויים קודמים", en: "Show earlier changes" },
} as const satisfies Readonly<Record<string, Words>>

export const HOW: Readonly<Record<PriceChangeSource, Words>> = {
  admin: { he: "שינוי בלוח", en: "Changed in the panel" },
  revert: { he: "החזרה", en: "Undo" },
  seed: { he: "עדכון של המערכת", en: "System update" },
  unlock: { he: "חזרה למחיר של המערכת", en: "Back to the system price" },
  system: { he: "שינוי אחר של המערכת", en: "Other system change" },
}

export const revertName = (n: number): Words => ({ he: `החזרת המחיר ל-${amount(n)} קרדיטים`, en: `Undo: put the price back to ${amount(n)} credits` })

/** The undo of a change that cleared a lock: it locks the price again. */
export const relockName: Words = { he: "החזרת הנעילה של המחיר", en: "Undo: lock the price again" }

/** A column an undo left as it is, by name. */
const COLUMN_WORDS: Readonly<Record<string, Words>> = {
  credit_cost: { he: "המחיר", en: "the price" },
  is_enabled: { he: "ההפעלה של המודל", en: "the model's on/off switch" },
  tier_restriction: { he: "ההגבלה למנוי", en: "the plan limit" },
  admin_locked: { he: "הנעילה", en: "the lock" },
}

/** What an undo put back, and what it left because it changed again since the change. */
export function keptWords(kept: readonly string[]): Words {
  const names = kept.map((column) => COLUMN_WORDS[column] ?? { he: column, en: column })
  // "מהמחיר ומההגבלה למנוי", "the price and the plan limit": the last one joined with "and".
  const joined = (parts: readonly string[], comma: string, and: string): string =>
    parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(comma)}${and}${parts[parts.length - 1]}`
  const he = joined(names.map((n) => `מ${n.he}`), ", ", " ו")
  const en = joined(names.map((n) => n.en), ", ", " and ")
  return {
    he: `השינוי הוחזר, חוץ ${he}: ${names.length === 1 ? "הוא שונה שוב אחרי השינוי הזה, ולכן לא הוחזר" : "הם שונו שוב אחרי השינוי הזה, ולכן לא הוחזרו"}.`,
    en: `The change was undone, but for ${en}: changed again since that change, ${names.length === 1 ? "it stays" : "they stay"} as now.`,
  }
}

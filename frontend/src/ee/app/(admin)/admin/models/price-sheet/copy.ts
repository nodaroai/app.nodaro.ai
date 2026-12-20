import type { Words } from "@/ee/components/admin/numbers/language"
import type { PriceChangeSource } from "@/ee/lib/price-sheet-types"
import { amount, type PriceUnit } from "./logic"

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

/** Credits, or "No data" where there is no figure (none, or none sent): never 0 in its place. */
export const creditsOrNone = (n: number | null | undefined): Words => (n == null ? NO_DATA : credits(n))

/** What one price buys, after the credits: "per 10 seconds", "per image", "per 1,000 characters". */
export function unitWords(unit: PriceUnit): Words {
  if (unit.kind === "image") return { he: "לתמונה", en: "per image" }
  if (unit.kind === "characters") return { he: `לכל ${amount(unit.n)} תווים`, en: `per ${amount(unit.n)} characters` }
  if (unit.kind === "minutes") return unit.n === 1 ? { he: "לדקה", en: "per minute" } : { he: `ל-${amount(unit.n)} דקות`, en: `per ${amount(unit.n)} minutes` }
  return unit.n === 1 ? { he: "לשנייה", en: "per second" } : { he: `ל-${amount(unit.n)} שניות`, en: `per ${amount(unit.n)} seconds` }
}

const after = (words: Words, unit: PriceUnit | null): Words => {
  if (unit === null) return words
  const said = unitWords(unit)
  return { he: `${words.he} ${said.he}`, en: `${words.en} ${said.en}` }
}

/** The credits with what one price buys: "620 credits per 10 seconds"; the credits alone where that is not known. */
export const creditsFor = (n: number, unit: PriceUnit | null): Words => after(credits(n), unit)

/** A video's seconds in the request of a price: "10 seconds". */
export const secondsWords = (n: number): Words => (n === 1 ? { he: "שנייה אחת", en: "1 second" } : { he: `${amount(n)} שניות`, en: `${amount(n)} seconds` })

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
  /** A price the platform sets, in the sheet in charged prices: it cannot be changed here. */
  fixed: { he: "אי אפשר לשנות כאן", en: "Cannot be changed here" },
} as const satisfies Readonly<Record<string, Words>>

/** The open price, where the platform sets it (the sheet in charged prices). Names no route and no supplier. */
export const FIXED_PRICE: Words = {
  he: "המחיר הזה נקבע בפלטפורמה, ואי אפשר לשנות אותו כאן.",
  en: "This price is set by the platform and cannot be changed here.",
}

/** A charged price typed that no saved price is charged exactly. */
export const notChargeable = (n: number): Words => ({
  he: `אי אפשר לגבות מחיר של ${amount(n)} קרדיטים בדיוק.`,
  en: `A price of exactly ${amount(n)} credits cannot be charged.`,
})

/** Before the nearest prices that can be charged, offered as buttons: one of them, or two. */
export const nearestLead = (count: number): Words =>
  count === 1 ? { he: "המחיר הקרוב שאפשר לגבות:", en: "The nearest price that can be charged:" } : { he: "המחירים הקרובים שאפשר לגבות:", en: "The nearest prices that can be charged:" }

/** A nearest price's button, for a screen reader: it puts that price in the box. */
export const pickNearest = (n: number): Words => ({ he: `הכנסת ${amount(n)} קרדיטים לתיבה`, en: `Put ${amount(n)} credits in the box` })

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
  save: { he: "שמירה", en: "Save" },
  saving: { he: "שומר…", en: "Saving…" },
  saved: { he: "שמור", en: "Saved" },
  notSaved: { he: "עוד לא נשמר", en: "Not saved yet" },
  savedNow: { he: "המחיר נשמר.", en: "The price was saved." },
  note: {
    he: "מקלידים מחיר ורואים מיד את הסימון ואת המנויים למטה. שום דבר לא נשמר עד שלוחצים \"שמירה\". שמירה נרשמת בהיסטוריה ונועלת את המחיר.",
    en: "Type a price and see the mark and the plans below at once. Nothing is saved until you press \"Save\". A save is recorded in the history and locks the price.",
  },
  /** The note where nothing is marked beside the price (a deployment that hides its provider details). */
  plainNote: {
    he: "מקלידים מחיר ורואים מיד את המנויים למטה. שום דבר לא נשמר עד שלוחצים \"שמירה\". שמירה נרשמת בהיסטוריה ונועלת את המחיר.",
    en: "Type a price and see the plans below at once. Nothing is saved until you press \"Save\". A save is recorded in the history and locks the price.",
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

/** After the price box: "credits per 10 seconds"; "credits" alone where what one price buys is not known. */
export const boxUnit = (unit: PriceUnit | null): Words => after({ he: "קרדיטים", en: "credits" }, unit)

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
    he: "מנותב: הסימון משווה את המחיר שהמסלול גובה, ולא את המחיר שהקלדת.",
    en: "Routed: the mark weighs the price the route charges, not the price you typed.",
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

/** One of them, said as a word: "one video", not "1 videos". */
const ONE: Readonly<Record<Yielded, Words>> = {
  video: { he: "סרטון אחד", en: "one video" },
  image: { he: "תמונה אחת", en: "one image" },
  other: { he: "תוצאה אחת", en: "one result" },
}

export const planCount = (n: number, what: Yielded): Words =>
  n === 1 ? ONE[what] : { he: `${amount(n)} ${NOUN[what].he}`, en: `${amount(n)} ${NOUN[what].en}` }
export const planCredits = (n: number): Words => ({ he: `${amount(n)} קרדיטים בחודש`, en: `${amount(n)} credits a month` })

/** Beside a plan's count at a price typed: its count at the saved price ("No data" where there is none). */
export const planBefore = (n: number | null): Words => ({
  he: `במחיר השמור: ${n === null ? NO_DATA.he : amount(n)}`,
  en: `At the saved price: ${n === null ? NO_DATA.en : amount(n)}`,
})

export const PLANS = {
  sub: {
    he: "לפי המחיר שבתיבה למעלה, מעוגל כלפי מטה. מנוי חודשי ומנוי שנתי נותנים אותם קרדיטים בחודש.",
    en: "By the price in the box above, rounded down. Monthly and yearly plans give the same credits each month.",
  },
  /** For a price with no box (one the platform sets). */
  subSaved: {
    he: "לפי המחיר שלמעלה, מעוגל כלפי מטה. מנוי חודשי ומנוי שנתי נותנים אותם קרדיטים בחודש.",
    en: "By the price above, rounded down. Monthly and yearly plans give the same credits each month.",
  },
  fromTiers: {
    he: "התוכניות שבמכירה לא נקראו עכשיו, ולכן אלה הקרדיטים של דרגות המנוי.",
    en: "The plans on sale could not be read just now, so these are the plan tiers’ credits.",
  },
  none: { he: "אין מנויים בתשלום להציג.", en: "There are no paid plans to show." },
} as const satisfies Readonly<Record<string, Words>>

const PLAN_NAMES: Readonly<Record<string, Words>> = {
  basic: { he: "בייסיק", en: "Basic" },
  starter: { he: "סטארטר", en: "Starter" },
  standard: { he: "סטנדרט", en: "Standard" },
  pro: { he: "פרו", en: "Pro" },
  business: { he: "ביזנס", en: "Business" },
}

/** A plan's name: its own words where it has them, else as the server names it. */
export const planName = (id: string, name: string): Words => PLAN_NAMES[id] ?? { he: name, en: name }

export const HISTORY = {
  heading: { he: "היסטוריה של המחיר", en: "Price history" },
  sub: {
    he: "כל שינוי: מי, מתי, ממה למה. \"החזר\" מחזיר את המחיר למה שהיה לפני השינוי.",
    en: "Every change: who, when, from what to what. \"Undo\" puts the price back to what it was before that change.",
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
  /** When: a change of the last minute. */
  now: { he: "עכשיו", en: "Just now" },
  revert: { he: "החזר", en: "Undo" },
  reverting: { he: "מחזיר…", en: "Undoing…" },
  isCurrent: { he: "המחיר כבר כזה", en: "Already at this price" },
  /** The price was changed by somebody else between this screen's read and the press of "Undo". */
  changedMeanwhile: {
    he: "המחיר שונה בינתיים, ולכן לא הוחזר. המסך מציג עכשיו את המחיר העדכני.",
    en: "The price changed meanwhile, so it was not put back. The screen now shows the current price.",
  },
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
  /** The sheet in charged prices: each price of a change is what it charges today. */
  atToday: {
    he: "כל מחיר כאן מוצג לפי מה שהוא גובה היום, ולא לפי מה שנגבה בזמן השינוי.",
    en: "Each price here is what it charges today, not what was charged at the time of the change.",
  },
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

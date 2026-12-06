import type { PricingPageKind, PricingPageLocale } from "@nodaro/shared/pricing-page"
import type { Words } from "@/ee/components/admin/numbers/language"
import type { PageUnavailable, RowProblem } from "@/ee/lib/pricing-page-admin-types"

/** Admin → Pricing page's words, in English and in Hebrew. */

export const TITLE: Words = { en: "Pricing page content", he: "תוכן דף המחירים" }
export const SUBTITLE: Words = {
  en: "Which models appear in the pricing block, in what order, and how they are written.",
  he: "אילו מודלים מופיעים בבלוק המחירים, באיזה סדר, ואיך הם כתובים.",
}
export const CONTROLS: Words = {
  en: "This is the one place for the content of the pricing block. What is saved here shows wherever the block is shown, in the same design.",
  he: "זה המקום האחד לתוכן של בלוק המחירים. מה שנשמר כאן מופיע בכל מקום שבו הבלוק מוצג, באותו עיצוב.",
}
export const PRICES_FROM: Words = { en: "Credit prices are never typed here: they are read from Admin → Models.", he: "המחירים בקרדיטים לא נכתבים כאן: הם נקראים מ-Admin → Models." }
export const TO_MODELS: Words = { en: "To Admin → Models", he: "ל-Admin → Models" }

export const ROWS_H: Words = { en: "The list on every card, in order", he: "הרשימה שמופיעה בכל כרטיס, לפי הסדר" }
export const ROWS_SUB: Words = {
  en: "On a plan card the first shown row is the big number and the next four show at first; the rest open under \"More models\". A pack card shows the first four. A hidden row does not show on the cards.",
  he: "בכרטיס מנוי השורה המוצגת הראשונה היא המספר הגדול, וארבע השורות הבאות גלויות; השאר נפתחות תחת \"עוד מודלים\". בכרטיס חבילה מוצגות ארבע הראשונות. שורה מוסתרת לא מופיעה בכרטיסים.",
}
export const LIVE_LINE: Words = {
  en: "The credits and the figures for each plan are read from the system: when a model's price changes in Admin → Models, they change here and on the page by themselves.",
  he: "הקרדיטים והמספרים לכל תוכנית נקראים מהמערכת: כשהמחיר של מודל משתנה ב-Admin → Models, הם משתנים כאן ובדף לבד.",
}
export const ROWS_TABLE: Words = { en: "The rows on the cards", he: "השורות שבכרטיסים" }
export const DIVIDER: Words = { en: "↑ Shown at first on every plan card · ↓ Under \"More models\"", he: "↑ מוצג בהתחלה בכל כרטיס מנוי · ↓ תחת \"עוד מודלים\"" }
export const COL = {
  shown: { en: "Shown", he: "מוצג" },
  order: { en: "Order", he: "סדר" },
  model: { en: "Model and the request it is priced at", he: "מודל והבקשה שלפיה מתומחר" },
  text: { en: "How it is written", he: "איך זה כתוב" },
  live: { en: "Credits today (from the system)", he: "קרדיטים היום (מהמערכת)" },
  remove: { en: "Remove", he: "הסרה" },
} as const satisfies Record<string, Words>

export const SHOWN: Words = { en: "Shown", he: "מוצג" }
export const HIDDEN: Words = { en: "Hidden", he: "מוסתר" }
export const HEADLINE: Words = { en: "The card's big number", he: "המספר הגדול בכרטיס" }
export const REQUEST_LABEL: Words = { en: "The request it is priced at", he: "הבקשה שלפיה מתומחר" }
export const NAME_LABEL: Words = { en: "Display name", he: "שם לתצוגה" }
export const NOTE_LABEL: Words = { en: "Short note (optional)", he: "הערה קצרה (לא חובה)" }
export const NOTE_PH: Words = { en: "e.g. with sound", he: "למשל: עם סאונד" }
export const LANGS_HELP: Words = {
  en: "Empty: the name and note above. Write here only for a language that needs other wording.",
  he: "ריק: השם וההערה שלמעלה. כתבו כאן רק לשפה שבה צריך נוסח אחר.",
}
export const READ_ONLY: Words = { en: "Read only", he: "לקריאה בלבד" }
export const NOT_PRICED_NOW: Words = { en: "Cannot be priced right now", he: "לא ניתן לתמחר עכשיו" }
export const NO_ROWS: Words = { en: "No rows. The block will show the plans with no models.", he: "אין שורות. הבלוק יציג את התוכניות בלי מודלים." }
export const NONE_SHOWN: Words = { en: "No row is shown: the block will show the plans with no models.", he: "אף שורה לא מוצגת: הבלוק יציג את התוכניות בלי מודלים." }

export const ADD: Words = { en: "Add a model", he: "הוספת מודל" }
export const PICKER_H: Words = { en: "Pick a model from the system", he: "בחירת מודל מהמערכת" }
export const PICKER_SUB: Words = {
  en: "Every model now in the price list. A new model shows here as soon as it is priced.",
  he: "כל המודלים שנמצאים עכשיו במחירון. מודל חדש מופיע כאן מיד כשיש לו מחיר.",
}
export const CLOSE: Words = { en: "Close", he: "סגירה" }
export const SEARCH: Words = { en: "Search", he: "חיפוש" }
export const SEARCH_PH: Words = { en: "Model name", he: "שם מודל" }
export const ADD_ONE: Words = { en: "Add", he: "הוספה" }
export const IN_TABLE: Words = { en: "Already in the list", he: "כבר ברשימה" }
export const NO_PICK: Words = { en: "No model by that name in the system.", he: "אין מודל בשם הזה במערכת." }

export const PROBLEM: Readonly<Record<RowProblem, Words>> = {
  "no-model": { en: "Left off the page: this model is no longer in the system.", he: "לא מוצג בדף: המודל כבר לא במערכת." },
  "no-request": { en: "Left off the page: this request is no longer in the price list. Pick another.", he: "לא מוצג בדף: הבקשה כבר לא במחירון. בחרו אחרת." },
  "not-priced": { en: "Left off the page: this request cannot be priced right now.", he: "לא מוצג בדף: אי אפשר לתמחר את הבקשה עכשיו." },
  "switched-off": { en: "Left off the page: this request is switched off in the price list.", he: "לא מוצג בדף: הבקשה כבויה במחירון." },
  unreadable: { en: "Left off the page: the page cannot word this request (a format or a count of input images). Pick another.", he: "לא מוצג בדף: הדף לא יכול לנסח את הבקשה הזו (פורמט או מספר תמונות קלט). בחרו אחרת." },
}

export const KIND: Readonly<Record<PricingPageKind, Words>> = {
  video: { en: "Video", he: "וידאו" },
  image: { en: "Image", he: "תמונה" },
  voice: { en: "Voice", he: "קריינות" },
  music: { en: "Music", he: "מוזיקה" },
  other: { en: "Other", he: "אחר" },
}

export const LOCALE_NAMES: Readonly<Record<PricingPageLocale, Words>> = {
  en: { en: "English", he: "אנגלית" },
  de: { en: "German", he: "גרמנית" },
  es: { en: "Spanish", he: "ספרדית" },
  he: { en: "Hebrew", he: "עברית" },
  ja: { en: "Japanese", he: "יפנית" },
  ko: { en: "Korean", he: "קוריאנית" },
  "pt-BR": { en: "Portuguese (Brazil)", he: "פורטוגזית (ברזיל)" },
}

export const STRUCK_H: Words = { en: "Struck prices", he: "מחירים מחוקים" }
export const STRUCK_SUB: Words = {
  en: "Every field is optional. A price written here shows struck through beside the actual price, only when it is higher. An empty field on yearly billing: the monthly price shows struck through.",
  he: "כל השדות אופציונליים. מחיר שנכתב כאן מוצג מחוק ליד המחיר בפועל, רק כשהוא גבוה ממנו. שדה ריק בתשלום שנתי: מוצג מחוק המחיר בתשלום חודשי.",
}
export const PLANS_H: Words = { en: "Plans", he: "מנויים" }
export const PACKS_H: Words = { en: "Credit packs", he: "חבילות קרדיטים" }
export const STRUCK_MONTHLY: Words = { en: "Struck, monthly billing", he: "מחוק, בתשלום חודשי" }
export const STRUCK_YEARLY: Words = { en: "Struck, yearly billing (a month)", he: "מחוק, בתשלום שנתי (לחודש)" }
export const STRUCK: Words = { en: "Struck", he: "מחוק" }
export const LABEL: Words = { en: "Label (optional)", he: "תווית (לא חובה)" }
export const ON_PAGE: Words = { en: "How it will look", he: "כך זה ייראה בדף" }
export const EMPTY: Words = { en: "Empty", he: "ריק" }
export const NOT_SHOWN: Words = { en: "Not shown on the page: needs a number above the actual price", he: "לא יוצג בדף: צריך מספר גבוה מהמחיר בפועל" }
export const MONTHLY: Words = { en: "Monthly", he: "חודשי" }
export const YEARLY: Words = { en: "Yearly", he: "שנתי" }
export const PER_MONTH: Words = { en: "/ mo", he: "לחודש" }

export const TABLE_H: Words = { en: "Hidden in the full table", he: "מוסתרים בטבלה המלאה" }
export const TABLE_SUB: Words = {
  en: "The full table lists every active model. A model listed here is left out of it.",
  he: "הטבלה המלאה מציגה כל מודל פעיל. מודל שרשום כאן לא מופיע בה.",
}
export const HIDE_A_MODEL: Words = { en: "Hide a model", he: "הסתרת מודל" }
export const SHOW_AGAIN: Words = { en: "Show again", he: "להציג שוב" }
export const NONE_HIDDEN: Words = { en: "No model is hidden.", he: "אף מודל לא מוסתר." }

export const PICK_H: Words = { en: "The recommended plan", he: "המנוי המומלץ" }
export const PICK_SUB: Words = { en: "Marked \"Our pick\" on the page, with the one filled button.", he: "מסומן \"המומלץ שלנו\" בדף, עם הכפתור הצבוע היחיד." }

export const START_H: Words = { en: "Starting values of \"What do you make?\"", he: "ערכי ההתחלה של \"מה אתם יוצרים\"" }
export const START_SUB: Words = {
  en: "The page starts on the median number of images and videos that customers on an active paid plan (not a trial) generated in the last 30 days, counting only generations they started themselves (no upscale or other processing). While fewer than 30 such customers can say, it starts on the values below.",
  he: "הדף מתחיל מהחציון של מספר התמונות והסרטונים שלקוחות עם מנוי פעיל בתשלום (לא בתקופת ניסיון) יצרו ב-30 הימים האחרונים, ורק יצירות שהם הפעילו בעצמם (בלי הגדלה או עיבוד אחר). כל עוד יש פחות מ-30 לקוחות כאלה, הוא מתחיל מהערכים שלמטה.",
}
export const MAKES: Words = { en: "What they make", he: "מה יוצרים" }
export const MAKES_OPTIONS = {
  image: { en: "Images", he: "תמונות" },
  video: { en: "Videos", he: "סרטונים" },
  both: { en: "Both", he: "גם וגם" },
} as const satisfies Record<string, Words>
export const IMAGES_MONTH: Words = { en: "Images a month", he: "תמונות בחודש" }
export const VIDEOS_MONTH: Words = { en: "Videos a month", he: "סרטונים בחודש" }
export const START_NOW = { usage: { en: "Today the page starts on the customers' usage.", he: "היום הדף מתחיל מהשימוש של הלקוחות." }, admin: { en: "Today the page starts on these values.", he: "היום הדף מתחיל מהערכים האלה." } } as const

export const SAVE: Words = { en: "Save", he: "שמירה" }
export const SAVING: Words = { en: "Saving…", he: "שומר…" }
export const UNSAVED: Words = { en: "Unsaved changes", he: "יש שינויים שלא נשמרו" }
export const SAVED_NOW: Words = { en: "Saved. The pages update within a few minutes.", he: "נשמר. הדפים מתעדכנים תוך כמה דקות." }
export const NEVER_SAVED: Words = { en: "Not saved yet: the page shows the defaults.", he: "עוד לא נשמר: הדף מציג את ברירות המחדל." }
export const shownIn = (env: string): Words => ({ en: `This content is shown in the environment: ${env}`, he: `התוכן הזה מוצג בסביבה: ${env}` })
export const replacedWords = (who: string, when: string): Words => ({
  en: `This save replaced one by ${who} from ${when}. The earlier one is kept in the history.`,
  he: `השמירה החליפה שמירה של ${who} משעה ${when}. הקודמת נשמרת ביומן.`,
})
export const pickerShown = (shown: number, all: number): Words => ({ en: `Showing ${shown} of ${all}. Search to narrow it down.`, he: `מוצגים ${shown} מתוך ${all}. חפשו כדי לצמצם.` })
export const DEFAULT_CONTENT: Words = { en: "Default, not saved yet", he: "ברירת מחדל, עוד לא נשמרה" }
export const lastSaved = (when: string, who: string): Words => ({ en: `Last saved: ${when} · ${who}`, he: `נשמר לאחרונה: ${when} · ${who}` })
export const SOMEONE: Words = { en: "an admin", he: "מנהל" }

export const HISTORY_H: Words = { en: "Saves", he: "שמירות" }
export const HISTORY_EMPTY: Words = { en: "No save yet.", he: "עוד אין שמירות." }

export const UNAVAILABLE: Readonly<Record<PageUnavailable, Words>> = {
  stripe_not_configured: { en: "The page cannot be made here: this deployment takes no card payments. The content can still be edited and saved.", he: "אי אפשר להציג את הדף כאן: הסביבה הזו לא מקבלת תשלום בכרטיס. עדיין אפשר לערוך ולשמור את התוכן." },
  plan_prices_unavailable: { en: "The plan prices cannot be read right now, so the figures are missing. The content can still be edited and saved.", he: "אי אפשר לקרוא עכשיו את מחירי המנויים, ולכן חסרים המספרים. עדיין אפשר לערוך ולשמור את התוכן." },
  price_list_unavailable: { en: "The price list cannot be read right now, so the figures are missing. The content can still be edited and saved.", he: "אי אפשר לקרוא עכשיו את המחירון, ולכן חסרים המספרים. עדיין אפשר לערוך ולשמור את התוכן." },
}

export const NOTES_H: Words = { en: "How this screen works", he: "איך המסך עובד" }
export const NOTES: readonly Words[] = [
  { en: "This screen sets only what appears and how it is written. Every price and count is read from the system.", he: "המסך קובע רק מה מופיע ואיך הוא כתוב. כל מחיר ומספר נקרא מהמערכת." },
  { en: "\"About N on each plan\": the plan's monthly credits divided by the price per result, rounded down.", he: "\"בערך N בכל תוכנית\": הקרדיטים של התוכנית לחודש, חלקי המחיר לתוצאה, מעוגל כלפי מטה." },
  { en: "A name and a note are written once for all languages. A language given other wording under \"Languages\" gets its own.", he: "שם והערה נכתבים פעם אחת לכל השפות. שפה שכתוב לה נוסח אחר תחת \"שפות\" מקבלת את הנוסח שלה." },
  { en: "If a model leaves the system, or its request is no longer in the price list, the row is marked here and the page skips it until you pick another.", he: "אם מודל יוצא מהמערכת, או שהבקשה שלו כבר לא במחירון, השורה מסומנת כאן, והדף מדלג עליה עד שתבחרו אחרת." },
  { en: "Saving is never blocked, even when no row is shown.", he: "השמירה אף פעם לא נחסמת, גם כשאין אף שורה מוצגת." },
  { en: "Every save is logged with the time and who saved.", he: "כל שמירה נרשמת עם השעה ועם מי ששמר." },
]

export const upAria = (name: string): Words => ({ en: `Move ${name} up`, he: `העלאה של ${name}` })
export const downAria = (name: string): Words => ({ en: `Move ${name} down`, he: `הורדה של ${name}` })
export const removeAria = (name: string): Words => ({ en: `Remove ${name}`, he: `הסרת ${name}` })
export const shownAria = (name: string): Words => ({ en: `Shown on the cards: ${name}`, he: `מוצג בכרטיסים: ${name}` })
export const addAria = (name: string): Words => ({ en: `Add ${name}`, he: `הוספת ${name}` })
export const showAgainAria = (name: string): Words => ({ en: `Show ${name} in the full table again`, he: `להציג שוב את ${name} בטבלה המלאה` })
export const hideAria = (name: string): Words => ({ en: `Hide ${name} in the full table`, he: `להסתיר את ${name} בטבלה המלאה` })
export const nameIn = (lang: Words): Words => ({ en: `Name in ${lang.en}`, he: `שם ב${lang.he}` })
export const noteIn = (lang: Words): Words => ({ en: `Note in ${lang.en}`, he: `הערה ב${lang.he}` })
export const labelIn = (lang: Words, of: string): Words => ({ en: `Label in ${lang.en}, ${of}`, he: `תווית ב${lang.he}, ${of}` })
export const langsButton = (n: number): Words =>
  n === 0 ? { en: "Languages", he: "שפות" } : n === 1 ? { en: "Languages (1 differs)", he: "שפות (שפה אחת שונה)" } : { en: `Languages (${n} differ)`, he: `שפות (${n} שונות)` }
export const labelsButton = (n: number): Words =>
  n === 0 ? { en: "Labels", he: "תוויות" } : { en: `Labels (${n} written)`, he: `תוויות (${n} כתובות)` }
export const creditsPer = (n: string): Words => ({ en: `${n} credits per result`, he: `${n} קרדיטים לתוצאה` })
export const packCredits = (n: string): Words => ({ en: `${n} credits`, he: `${n} קרדיטים` })
export const struckMonthlyAria = (plan: string): Words => ({ en: `Struck price, monthly billing, ${plan}`, he: `מחיר מחוק בתשלום חודשי, ${plan}` })
export const struckYearlyAria = (plan: string): Words => ({ en: `Struck price a month, yearly billing, ${plan}`, he: `מחיר מחוק לחודש בתשלום שנתי, ${plan}` })
export const struckPackAria = (pack: string): Words => ({ en: `Struck price, pack ${pack}`, he: `מחיר מחוק, חבילת ${pack}` })

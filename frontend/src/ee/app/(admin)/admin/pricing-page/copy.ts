import type { PricingPageKind, PricingPageLocale } from "@nodaro/shared/pricing-page"
import type { Words } from "@/ee/components/admin/numbers/language"
import type { PageUnavailable, RowProblem } from "@/ee/lib/pricing-page-admin-types"

/**
 * Admin → Pricing page's words, in English and in Hebrew: the approved
 * drawing's own (decided on 6 December 2026: the drawing decides). The words
 * of states the drawing does not show (a missing figure, an error, the
 * environment, a save made meanwhile) and of the parts it does not have are
 * the screen's own.
 */

export const TITLE: Words = { en: "Pricing page content", he: "תוכן דף המחירים" }
export const SUBTITLE: Words = {
  en: "Which models appear in the pricing block, in what order, and how they are written.",
  he: "אילו מודלים מופיעים בבלוק המחירים, באיזה סדר, ואיך הם כתובים.",
}
export const CONTROLS: Words = {
  en: "This is the one place for the content of the pricing block. What is saved here shows on both pages, nodaro.ai/pricing and the app’s /pricing page, and both show it in the same design.",
  he: "זה המקום האחד לתוכן של בלוק המחירים. מה שנשמר כאן מופיע בשני הדפים, nodaro.ai/pricing ודף /pricing באפליקציה, ושניהם מציגים אותו באותו עיצוב.",
}
export const PRICES_FROM: Words = { en: "Credit prices are never typed here: they are read from Admin → Models.", he: "המחירים בקרדיטים לא נכתבים כאן: הם נקראים מ-Admin → Models." }
export const TO_MODELS: Words = { en: "To Admin → Models", he: "ל-Admin → Models" }

export const ROWS_H: Words = { en: "The list on every card, in order", he: "הרשימה שמופיעה בכל כרטיס, לפי הסדר" }
export const ROWS_SUB: Words = {
  en: "This is exactly the list on the plan and pack cards, in the same order on every card: the first four shown rows are visible, the rest open under \"More models\". A hidden row does not show on the cards. Any model in the system can be added.",
  he: "זו בדיוק הרשימה שבכרטיסי המנויים והחבילות, באותו סדר בכל הכרטיסים: ארבע השורות המוצגות הראשונות גלויות, והשאר נפתחות תחת \"עוד מודלים\". שורה מוסתרת לא מופיעה בכרטיסים. אפשר להוסיף כל מודל שנמצא במערכת.",
}
export const LIVE_LINE: Words = {
  en: "The credits and the figures for each plan are read from the system. When a model’s price changes in Admin → Models, they change here and in the block by themselves.",
  he: "הקרדיטים והמספרים לכל תוכנית נקראים מהמערכת. כשהמחיר של מודל משתנה ב-Admin → Models, הם משתנים כאן ובבלוק לבד.",
}
export const ROWS_TABLE: Words = { en: "The rows on the cards", he: "השורות שבכרטיסים" }
export const DIVIDER_ABOVE: Words = { en: "↑ Shown at first on every card (the first four rows)", he: "↑ מוצג בהתחלה בכל כרטיס (ארבע השורות הראשונות)" }
export const DIVIDER_BELOW: Words = { en: "↓ Under \"More models\"", he: "↓ תחת \"עוד מודלים\"" }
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
export const NOTE_PH: Words = { en: "e.g. with sound", he: "למשל: with sound" }
export const LANGS_HELP: Words = {
  en: "Empty: the name and note above. Write here only for a language that needs other wording.",
  he: "ריק: השם וההערה שלמעלה. כתוב כאן רק לשפה שבה צריך נוסח אחר.",
}
export const READ_ONLY: Words = { en: "Read only", he: "לקריאה בלבד" }
export const NOT_PRICED_NOW: Words = { en: "Cannot be priced right now", he: "לא ניתן לתמחר עכשיו" }
export const NO_ROWS: Words = { en: "No rows. The block will show the plans with no models.", he: "אין שורות. הבלוק יציג את התוכניות בלי מודלים." }
export const NONE_SHOWN: Words = { en: "No row is shown: the block will show the plans with no models.", he: "אף שורה לא מוצגת: הבלוק יציג את התוכניות בלי מודלים." }

export const ADD: Words = { en: "Add a model", he: "הוספת מודל" }
export const PICKER_H: Words = { en: "Pick a model from the system", he: "בחירת מודל מהמערכת" }
export const PICKER_SUB: Words = {
  en: "Every model now in Admin → Models. A new model shows here as soon as it is added there.",
  he: "כל המודלים שנמצאים עכשיו ב-Admin → Models. מודל חדש מופיע כאן מיד אחרי שהוא נוסף שם.",
}
export const CLOSE: Words = { en: "Close", he: "סגירה" }
export const SEARCH: Words = { en: "Search", he: "חיפוש" }
export const SEARCH_PH: Words = { en: "Model name", he: "שם מודל" }
export const ADD_ONE: Words = { en: "Add", he: "הוספה" }
export const IN_TABLE: Words = { en: "Already in the table", he: "כבר בטבלה" }
export const requestCount = (n: number): Words =>
  n === 1 ? { en: "1 request in the price list", he: "בקשה אחת במחירון" } : { en: `${n} requests in the price list`, he: `${n} בקשות במחירון` }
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

/** The languages as the screen lists them: the drawing's order and names. */
export const SCREEN_LOCALES: readonly PricingPageLocale[] = ["he", "en", "de", "es", "ja", "ko", "pt-BR"]
/** Each kind's chip, in the drawing's tones: image blue, video amber, the rest grey. */
export const KIND_TONE: Readonly<Record<PricingPageKind, string>> = {
  image: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
  video: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  voice: "bg-muted text-foreground",
  music: "bg-muted text-foreground",
  other: "bg-muted text-foreground",
}

export const LOCALE_NAMES: Readonly<Record<PricingPageLocale, Words>> = {
  he: { en: "Hebrew", he: "עברית" },
  en: { en: "English", he: "אנגלית" },
  de: { en: "German", he: "גרמנית" },
  es: { en: "Spanish", he: "ספרדית" },
  ja: { en: "Japanese", he: "יפנית" },
  ko: { en: "Korean", he: "קוריאנית" },
  "pt-BR": { en: "Portuguese", he: "פורטוגזית" },
}

export const STRUCK_H: Words = { en: "Struck prices", he: "מחירים מחוקים" }
export const STRUCK_SUB: Words = {
  en: "Every field is optional. A price written here shows struck through beside the actual price, on the plan cards and the packs. An empty field: no struck price, except on yearly billing, where the monthly-billing price shows struck through.",
  he: "כל השדות אופציונליים. מחיר שנכתב כאן מוצג מחוק ליד המחיר בפועל, בכרטיסי המנויים ובחבילות. שדה ריק: אין מחיר מחוק, חוץ מהתשלום השנתי, שבו מוצג מחוק המחיר בתשלום חודשי.",
}
export const PLANS_H: Words = { en: "Plans", he: "מנויים" }
export const PACKS_H: Words = { en: "Credit packs", he: "חבילות קרדיטים" }
export const STRUCK_MONTHLY: Words = { en: "Struck, monthly billing", he: "מחוק, בתשלום חודשי" }
export const STRUCK_YEARLY: Words = { en: "Struck, yearly billing", he: "מחוק, בתשלום שנתי" }
export const PLAN_ACTUAL: Words = { en: "Plan, and its actual price", he: "מנוי, והמחיר בפועל" }
export const PACK: Words = { en: "Pack", he: "חבילה" }
export const STRUCK: Words = { en: "Struck", he: "מחוק" }
export const LABEL: Words = { en: "Label (optional)", he: "תווית (לא חובה)" }
export const ON_PAGE: Words = { en: "How it will look", he: "כך זה ייראה בדף" }
export const EMPTY: Words = { en: "Empty", he: "ריק" }
export const NOT_SHOWN: Words = { en: "Not shown on the page: needs a number above the actual price", he: "לא יוצג בדף: צריך מספר גבוה מהמחיר בפועל" }
export const SHOWN_STRUCK: Words = { en: "Shown struck through beside the actual price", he: "מוצג מחוק ליד המחיר בפועל" }
export const yearlyEmptyHint = (monthly: string): Words => ({ en: `Empty: ${monthly}, the monthly-billing price, shows struck through`, he: `ריק: מוצג מחוק ${monthly}, המחיר בתשלום חודשי` })
export const LABEL_PH: Words = { en: "e.g. Launch price", he: "למשל: מחיר השקה" }
export const LABEL_HINT: Words = { en: "Shows beside a struck price written here. Each language has its own label.", he: "מופיעה ליד מחיר מחוק שנכתב כאן. לכל שפה תווית משלה." }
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
/** "Last saved", the moment worded per language (`savedWhen`, logic.ts). */
export const lastSaved = (when: Words, who: string): Words => ({ en: `Last saved: ${when.en} · ${who}`, he: `נשמר לאחרונה: ${when.he} · ${who}` })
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
  { en: "This screen sets only what appears and how it is written. There is one design, and both pages show the same block.", he: "המסך קובע רק מה מופיע ואיך הוא כתוב. העיצוב אחד, ושני הדפים מציגים את אותו בלוק." },
  { en: "\"About N on each plan\": the plan’s monthly credits divided by the price per result, rounded down.", he: "\"בערך N בכל תוכנית\": הקרדיטים של התוכנית לחודש, חלקי המחיר לתוצאה, מעוגל כלפי מטה." },
  { en: "A name and a note are written once for all languages. A language given other wording under \"Languages\" gets its own.", he: "שם והערה נכתבים פעם אחת לכל השפות. שפה שכתוב לה נוסח אחר תחת \"שפות\" מקבלת את הנוסח שלה." },
  { en: "If a model leaves the system, or its request is no longer in the price list, the row is marked here and the block skips it until you pick another.", he: "אם מודל יוצא מהמערכת, או שהבקשה שלו כבר לא במחירון, השורה מסומנת כאן, והבלוק מדלג עליה עד שתבחר אחרת." },
  { en: "Saving is never blocked, even when no row is shown.", he: "השמירה אף פעם לא נחסמת, גם כשאין אף שורה מוצגת." },
  { en: "Every save is logged with the time and who saved.", he: "כל שמירה נרשמת עם השעה ועם מי ששמר." },
]

export const upAria = (name: string): Words => ({ en: `Move ${name} up`, he: `העלאה של ${name}` })
export const downAria = (name: string): Words => ({ en: `Move ${name} down`, he: `הורדה של ${name}` })
export const removeAria = (name: string): Words => ({ en: `Remove ${name}`, he: `הסרת ${name}` })
export const shownAria = (name: string): Words => ({ en: `Shown in the block: ${name}`, he: `מוצג בבלוק: ${name}` })
export const addAria = (name: string): Words => ({ en: `Add ${name}`, he: `הוספת ${name}` })
export const showAgainAria = (name: string): Words => ({ en: `Show ${name} in the full table again`, he: `להציג שוב את ${name} בטבלה המלאה` })
export const hideAria = (name: string): Words => ({ en: `Hide ${name} in the full table`, he: `להסתיר את ${name} בטבלה המלאה` })
export const nameIn = (lang: Words): Words => ({ en: `Name in ${lang.en}`, he: `שם ב${lang.he}` })
export const noteIn = (lang: Words): Words => ({ en: `Note in ${lang.en}`, he: `הערה ב${lang.he}` })
export const labelAria = (of: string): Words => ({ en: `Label, ${of}`, he: `תווית, ${of}` })
export const langsButton = (n: number): Words =>
  n === 0 ? { en: "Languages", he: "שפות" } : n === 1 ? { en: "Languages (1 differs)", he: "שפות (שפה אחת שונה)" } : { en: `Languages (${n} differ)`, he: `שפות (${n} שונות)` }
export const creditsPer = (n: string): Words => ({ en: `${n} credits per result`, he: `${n} קרדיטים לתוצאה` })
export const packCredits = (n: string): Words => ({ en: `${n} credits`, he: `${n} קרדיטים` })
export const struckMonthlyAria = (plan: string): Words => ({ en: `Struck price, monthly billing, ${plan}`, he: `מחיר מחוק בתשלום חודשי, ${plan}` })
export const struckYearlyAria = (plan: string): Words => ({ en: `Struck price, yearly billing, ${plan}`, he: `מחיר מחוק בתשלום שנתי, ${plan}` })
export const struckPackAria = (pack: string): Words => ({ en: `Struck price, pack ${pack}`, he: `מחיר מחוק, חבילת ${pack}` })

export const CMP = {
  heading: { en: "Comparison with other makers", he: "השוואה ליצרנים אחרים" },
  sub: {
    en: "Regular monthly prices only, never a sale. Shown once every field here is filled, the date is a day, and at least one row is marked for the strip.",
    he: "רק מחירים חודשיים רגילים, אף פעם לא מבצע. ההשוואה מוצגת כשכל השדות כאן מלאים, התאריך הוא יום אמיתי, ולפחות שורה אחת מסומנת לרצועה.",
  },
  on: { en: "Shown on the page now", he: "מוצגת בדף עכשיו" },
  off: { en: "Not shown: something is missing", he: "לא מוצגת: משהו חסר" },
  ours: { en: "Our name", he: "השם שלנו" },
  unit: { en: "Counted in (a model on the cards)", he: "נספר לפי (מודל מהכרטיסים)" },
  plan: { en: "Our plan", he: "התוכנית שלנו" },
  checkedAt: { en: "Prices checked on", he: "המחירים נבדקו ב-" },
  method: { en: "How we compared (https link)", he: "איך השווינו (קישור https)" },
  choose: { en: "Choose", he: "בחירה" },
  rivals: { en: "Other makers’ plans", he: "התוכניות של האחרים" },
  maker: { en: "Maker", he: "יצרן" },
  theirPlan: { en: "Plan", he: "תוכנית" },
  price: { en: "Price a month", he: "מחיר לחודש" },
  logo: { en: "Logo address (https)", he: "כתובת הלוגו (https)" },
  results: { en: "Results a month", he: "תוצאות בחודש" },
  band: { en: "In the strip", he: "ברצועה" },
  lacking: { en: "Plans of theirs without this model", he: "תוכניות שלהם בלי המודל הזה" },
  lackingSub: { en: "Written on our card: included here, not in theirs.", he: "נכתב בכרטיס שלנו: כלול אצלנו, ולא אצלם." },
  add: { en: "Add a row", he: "הוספת שורה" },
  remove: { en: "Remove", he: "הסרה" },
} as const satisfies Readonly<Record<string, Words>>

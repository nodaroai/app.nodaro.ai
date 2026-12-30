import type { Words } from "@/ee/components/admin/numbers/language"
import type { ErasurePlanKind, ErasureRefusalCode, ErasureResult } from "@/ee/hooks/queries/use-admin-erasure"

/** The labels of "Delete account permanently", in English and Hebrew (the page's own language switch). */
export const W = {
  open: { en: "Delete account permanently…", he: "מחיקת החשבון לצמיתות…" },
  explain: {
    en: "Erases the account and everything it holds, for good (a data erasure request). This cannot be undone.",
    he: "מוחק את החשבון וכל מה שיש בו, לצמיתות (בקשת מחיקת מידע). אי אפשר לבטל.",
  },
  title: { en: "Delete this account permanently", he: "מחיקת החשבון לצמיתות" },
  loading: { en: "Reading everything the account holds…", he: "קורא את כל מה שיש בחשבון…" },
  loadFailed: { en: "What the account holds could not be read. Nothing was deleted.", he: "לא ניתן היה לקרוא את מה שיש בחשבון. שום דבר לא נמחק." },
  tryAgain: { en: "Try again", he: "לנסות שוב" },
  refused: { en: "This account cannot be deleted now:", he: "אי אפשר למחוק את החשבון כרגע:" },
  alreadyErased: { en: "This account was already erased. Nothing of it is left.", he: "החשבון כבר נמחק. לא נשאר ממנו דבר." },
  removed: { en: "Will be deleted", he: "יימחק" },
  kept: { en: "Kept, and why", he: "נשמר, ולמה" },
  files: { en: "Stored files", he: "קבצים שמורים" },
  elsewhere: { en: "Copies elsewhere", he: "עותקים במקומות אחרים" },
  manual: { en: "Not erasable from here: do these by hand", he: "לא ניתן למחוק מכאן: לעשות ידנית" },
  rows: { en: "rows", he: "שורות" },
  confirmEmail: { en: "Type the account's email to confirm", he: "הקלידו את כתובת המייל של החשבון לאישור" },
  confirmId: { en: "This account has no email. Type its id to confirm", he: "לחשבון אין מייל. הקלידו את המזהה שלו לאישור" },
  erase: { en: "Delete permanently", he: "מחיקה לצמיתות" },
  cancel: { en: "Cancel", he: "ביטול" },
  close: { en: "Close", he: "סגירה" },
  done: { en: "Done", he: "בוצע" },
  problems: { en: "Problems", he: "בעיות" },
  backToUsers: { en: "Back to users", he: "חזרה למשתמשים" },
  paidKept: {
    en: "They paid: their payment records stay as tax law requires. Stripe keeps its own customer, charges and invoices.",
    he: "הם שילמו: רשומות התשלום נשמרות כפי שדורש חוק המס. Stripe שומרת את הלקוח, החיובים והחשבוניות שלה.",
  },
  stripeDeleted: { en: "Their Stripe customer is deleted (they never paid).", he: "הלקוח שלהם ב-Stripe יימחק (הם מעולם לא שילמו)." },
  loops: { en: "Their Loops contact is deleted.", he: "איש הקשר שלהם ב-Loops יימחק." },
} as const satisfies Record<string, Words>

export const REFUSAL_WORDS: Record<ErasureRefusalCode, Words> = {
  cannot_erase_self: { en: "You cannot delete your own account.", he: "אי אפשר למחוק את החשבון של עצמך." },
  target_is_admin: { en: "Admins cannot be deleted. Change the role first.", he: "אי אפשר למחוק מנהלים. שנו קודם את התפקיד." },
  target_protected: { en: "The platform owner and operators cannot be deleted.", he: "אי אפשר למחוק את בעלי הפלטפורמה והמפעילים." },
  payer_account_protected: { en: "This deployment's billing account cannot be deleted.", he: "אי אפשר למחוק את חשבון החיוב של ההתקנה." },
  confirmation_mismatch: { en: "The email you typed is not this account's email.", he: "המייל שהוקלד אינו המייל של החשבון." },
  legal_hold: {
    en: "The account holds files that are evidence of a complaint or under a restriction. Close the case or lift the restriction first.",
    he: "בחשבון יש קבצים שהם ראיה בתלונה או תחת הגבלה. סגרו קודם את התיק או הסירו את ההגבלה.",
  },
  live_subscription: { en: "The account has a live subscription. Cancel it in billing first.", he: "לחשבון יש מנוי פעיל. בטלו אותו קודם בחיוב." },
  blocked_by_rows: {
    en: "Something still points at this account that the erase cannot remove by itself:",
    he: "יש עדיין נתונים שמצביעים על החשבון והמחיקה לא יכולה להסיר אותם בעצמה:",
  },
  inventory_unreadable: {
    en: "What the database holds for this account could not be read in full, so nothing is deleted:",
    he: "לא ניתן היה לקרוא במלואו את מה שיש במסד הנתונים לחשבון, ולכן שום דבר לא נמחק:",
  },
}

export const STATUS_WORDS: Record<ErasureResult["status"], Words> = {
  erased: { en: "The account and everything it held are deleted.", he: "החשבון וכל מה שהיה בו נמחקו." },
  erased_with_problems: {
    en: "The account is deleted, but the check after found something (below).",
    he: "החשבון נמחק, אבל הבדיקה שאחרי מצאה משהו (למטה).",
  },
  stopped: {
    en: "Stopped before the account was deleted. Sign-in is blocked; run it again to carry on.",
    he: "נעצר לפני שהחשבון נמחק. הכניסה חסומה; הריצו שוב כדי להמשיך.",
  },
  refused: { en: "Not deleted.", he: "לא נמחק." },
  already_erased: { en: "This account was already erased. Nothing of it is left.", he: "החשבון כבר נמחק. לא נשאר ממנו דבר." },
}

/** Plans whose rows are removed; the rest are kept (unlinked, scrubbed or retained) or refuse. */
export const REMOVED_KINDS: ReadonlySet<ErasurePlanKind> = new Set(["cascade", "delete_first", "sweep_after", "expected_gone"])
export const KEPT_KINDS: ReadonlySet<ErasurePlanKind> = new Set(["unlinked", "unlink_first", "scrub_first", "retained"])

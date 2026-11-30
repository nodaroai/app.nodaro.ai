import { UNKNOWN_TOUCH_KEY } from "../../journey/touch-source.js"
import type { Words } from "../models/health.js"
import { isHiddenTag, isPlainWord } from "../plain-words.js"

/**
 * How a source, a page, a kind of run and a kind of failure read in the weekly
 * summary, in English and in Hebrew. The keys are the journey's
 * (journey/touch-source.ts): "ai-assistant:chatgpt", "direct", "unknown". A tag
 * that is not a plain word is never said. Pure.
 */

const CHANNELS: Readonly<Record<string, Words>> = {
  direct: { en: "Direct", he: "כניסה ישירה" },
  "organic-search": { en: "Organic search", he: "חיפוש" },
  "paid-search": { en: "Paid search", he: "פרסום בחיפוש" },
  "organic-social": { en: "Organic social", he: "רשתות חברתיות" },
  "paid-social": { en: "Paid social", he: "פרסום ברשתות חברתיות" },
  "organic-video": { en: "Organic video", he: "סרטונים" },
  "paid-video": { en: "Paid video", he: "פרסום בסרטונים" },
  display: { en: "Display ads", he: "מודעות באתרים" },
  email: { en: "Email", he: "דואר אלקטרוני" },
  affiliates: { en: "Affiliates", he: "שותפים" },
  referral: { en: "Referral", he: "קישור מאתר אחר" },
  "ai-assistant": { en: "AI assistants", he: "עוזרי בינה מלאכותית" },
  "paid-other": { en: "Other paid", he: "פרסום אחר" },
  unassigned: { en: "Unassigned", he: "לא משויך" },
}

const UNKNOWN: Words = { en: "Unknown (before tracking)", he: "לא ידוע (לפני המעקב)" }
const ANOTHER: Words = { en: "Another source", he: "מקור אחר" }

/** The words of a key, by its own names only. */
const wordsOf = (table: Readonly<Record<string, Words>>, key: string): Words | null => (Object.hasOwn(table, key) ? (table[key] ?? null) : null)

const SOURCES: Readonly<Record<string, Words>> = {
  google: { en: "Google", he: "גוגל" },
  bing: { en: "Bing", he: "בינג" },
  yahoo: { en: "Yahoo", he: "יאהו" },
  duckduckgo: { en: "DuckDuckGo", he: "דאק־דאק־גו" },
  chatgpt: { en: "ChatGPT", he: "צ׳אט ג׳י־פי־טי" },
  claude: { en: "Claude", he: "קלוד" },
  gemini: { en: "Gemini", he: "ג׳מיני" },
  perplexity: { en: "Perplexity", he: "פרפלקסיטי" },
  copilot: { en: "Copilot", he: "קופיילוט" },
  deepseek: { en: "DeepSeek", he: "דיפסיק" },
  grok: { en: "Grok", he: "גרוק" },
  "meta-ai": { en: "Meta AI", he: "הבינה של מטא" },
  facebook: { en: "Facebook", he: "פייסבוק" },
  instagram: { en: "Instagram", he: "אינסטגרם" },
  linkedin: { en: "LinkedIn", he: "לינקדאין" },
  tiktok: { en: "TikTok", he: "טיקטוק" },
  reddit: { en: "Reddit", he: "רדיט" },
  x: { en: "X", he: "איקס" },
  twitter: { en: "X", he: "איקס" },
  youtube: { en: "YouTube", he: "יוטיוב" },
}

function sourceName(source: string): Words {
  const known = wordsOf(SOURCES, source)
  if (known) return known
  // A host stays a host; a tag gets a capital.
  const plain = source.includes(".") ? source : source.charAt(0).toUpperCase() + source.slice(1)
  return { en: plain, he: plain }
}

const HEBREW_FIRST = /^[\u0590-\u05FF]/

/** A letter joined to a Hebrew word ("מגוגל"), and apart from a name in other letters ("מ־example.com"). */
export const joined = (letter: string, name: string): string => (HEBREW_FIRST.test(name) ? `${letter}${name}` : `${letter}־${name}`)

/** "ChatGPT", "Google search", "Google ads", "Direct"; the same in Hebrew. */
export function sourceWords(key: string): Words {
  if (key === UNKNOWN_TOUCH_KEY) return UNKNOWN
  const at = key.indexOf(":")
  const channel = at < 0 ? key : key.slice(0, at)
  if (at < 0) return wordsOf(CHANNELS, channel) ?? (isPlainWord(channel) ? { en: channel, he: channel } : ANOTHER)
  const tag = key.slice(at + 1)
  if (!isPlainWord(tag) || isHiddenTag(tag)) return ANOTHER
  const name = sourceName(tag)
  switch (channel) {
    case "organic-search":
      return { en: `${name.en} search`, he: `חיפוש ${joined("ב", name.he)}` }
    case "paid-search":
    case "paid-social":
    case "paid-video":
    case "paid-other":
      return { en: `${name.en} ads`, he: `פרסום ${joined("ב", name.he)}` }
    default:
      return name
  }
}

/** A kind of failure, said to somebody who is not a developer. */
export const FAILURE_WORDS: Readonly<Record<string, Words>> = {
  content_policy: { en: "The content was refused", he: "התוכן נדחה" },
  platform_capacity: { en: "Our account at the provider ran out", he: "נגמרה היתרה שלנו אצל הספק" },
  validation: { en: "The provider did not accept what we sent", he: "הספק לא קיבל את מה ששלחנו" },
  rate_limited: { en: "Too many requests at once", he: "יותר מדי בקשות בבת אחת" },
  timeout: { en: "No result came in time", he: "לא הגיעה תוצאה בזמן" },
  post_processing: { en: "Our own processing failed", he: "העיבוד אצלנו נכשל" },
  provider_error: { en: "The provider failed", he: "הספק נכשל" },
  unknown: { en: "Not known", he: "לא ידוע" },
}

export const failureWords = (kind: string | null): Words => wordsOf(FAILURE_WORDS, kind ?? "unknown") ?? FAILURE_WORDS.unknown!

/** "generate-video" as "Generate video": the kind of run as it is called in the code, readable. */
export function kindWords(kind: string): string {
  const plain = kind.replace(/[-_]+/g, " ").trim()
  return plain === "" ? kind : plain.charAt(0).toUpperCase() + plain.slice(1)
}

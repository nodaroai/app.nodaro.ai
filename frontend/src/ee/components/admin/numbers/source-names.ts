import { channelLabel } from "@/ee/components/admin/journey/channels"
import { sourceShortLabel, touchOfKey } from "@/ee/components/admin/journey/sources"
import type { Lang, Words } from "./language"

/**
 * A source's name in both languages. English is the journey screens' own
 * (journey/sources.ts), so a source never has two names; Hebrew mirrors
 * backend/src/ee/analytics/weekly/names.ts.
 */

const CHANNELS_HE: Readonly<Record<string, string>> = {
  direct: "כניסה ישירה",
  "organic-search": "חיפוש",
  "paid-search": "פרסום בחיפוש",
  "organic-social": "רשתות חברתיות",
  "paid-social": "פרסום ברשתות חברתיות",
  "organic-video": "סרטונים",
  "paid-video": "פרסום בסרטונים",
  display: "מודעות באתרים",
  email: "דואר אלקטרוני",
  affiliates: "שותפים",
  referral: "קישור מאתר אחר",
  "ai-assistant": "עוזרי בינה מלאכותית",
  "paid-other": "פרסום אחר",
  unassigned: "לא משויך",
  unknown: "לא ידוע (לפני המעקב)",
}

const SOURCES_HE: Readonly<Record<string, string>> = {
  google: "גוגל",
  bing: "בינג",
  yahoo: "יאהו",
  duckduckgo: "דאק־דאק־גו",
  chatgpt: "צ׳אט ג׳י־פי־טי",
  claude: "קלוד",
  gemini: "ג׳מיני",
  perplexity: "פרפלקסיטי",
  copilot: "קופיילוט",
  deepseek: "דיפסיק",
  grok: "גרוק",
  "meta-ai": "הבינה של מטא",
  facebook: "פייסבוק",
  instagram: "אינסטגרם",
  linkedin: "לינקדאין",
  tiktok: "טיקטוק",
  reddit: "רדיט",
  x: "איקס",
  twitter: "איקס",
  youtube: "יוטיוב",
}

/** A name of the table's own: a tag somebody wrote may be the name of something every object has. */
const named = (names: Readonly<Record<string, string>>, key: string): string => (Object.hasOwn(names, key) ? (names[key] ?? key) : key)

/** A letter joined to a Hebrew word ("בגוגל"), and apart from a name in other letters ("ב־example.com"). */
const joined = (letter: string, name: string): string => (/^[\u0590-\u05FF]/.test(name) ? `${letter}${name}` : `${letter}\u05BE${name}`)

function hebrew(key: string): string {
  const at = key.indexOf(":")
  if (at < 0) return named(CHANNELS_HE, key)
  const channel = key.slice(0, at)
  const source = key.slice(at + 1)
  const name = named(SOURCES_HE, source)
  switch (channel) {
    case "organic-search":
      return `חיפוש ${joined("ב", name)}`
    case "paid-search":
    case "paid-social":
    case "paid-video":
    case "paid-other":
      return `פרסום ${joined("ב", name)}`
    default:
      return name
  }
}

/** A campaign's tag that is not one plain word is not passed on; a few letters tell two of them apart (backend/src/ee/analytics/plain-words.ts). */
const HIDDEN_TAG = /^other(?:-([0-9a-f]{6}))?$/

function hiddenTag(key: string): Words | null {
  const touch = touchOfKey(key)
  const hidden = touch?.source ? HIDDEN_TAG.exec(touch.source) : null
  if (!touch || !hidden) return null
  const which = hidden[1] ? ` ${hidden[1]}` : ""
  return { en: `${channelLabel(touch.channel)}, hidden tag${which}`, he: `${named(CHANNELS_HE, touch.channel)}, תג מוסתר${which}` }
}

export const sourceWords = (key: string): Words => hiddenTag(key) ?? { en: sourceShortLabel(key), he: hebrew(key) }
export const sourceNameIn = (key: string, lang: Lang): string => sourceWords(key)[lang]

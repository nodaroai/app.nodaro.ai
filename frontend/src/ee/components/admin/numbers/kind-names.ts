// @registry-lookup the editor's label of the one node type a run names
import { nodeTypeDefaultLabel } from "@/components/editor/config-panel-label"
import { localizeNodeLabel } from "@/lib/i18n/labels"
import type { Lang, Words } from "./language"

/**
 * A kind of run in both languages. English is the server's; Hebrew is what the
 * editor calls the same node, so a node never has two names.
 */

/** A name as the code has it, and how it reads in English. */
export interface Called {
  readonly name: string
  readonly label: string
}

/** What is no node of the editor's: a job by another name than its node's, and what is run as one. */
const NO_NODE_HE: Readonly<Record<string, string>> = {
  other: "רכיב אחר",
  unknown: "רכיב לא ידוע",
  run: "רכיב לא ידוע",
  component: "מודול",
  "use-case": "כלי לפרק שלם",
  "copilot-turn": "הודעה לעוזר שבעורך",
  "pipeline-call": "סרט",
  "workflow-execution": "תהליך עבודה",
  "video-director": "בימוי וידאו",
  "ai-writer": "כתיבת טקסטים",
  "image-to-image": "עריכת תמונה",
  "edit-image": "עיבוד תמונה",
  "generate-character": "יצירת דמות",
  "generate-character-asset": "תמונה של דמות",
  "generate-character-motion": "תנועה של דמות",
  "generate-face": "יצירת פנים",
  "generate-object": "יצירת אובייקט",
  "generate-object-asset": "תמונה של אובייקט",
  "generate-object-motion": "תנועה של אובייקט",
  "generate-creature": "יצירת יצור",
  "generate-creature-asset": "תמונה של יצור",
  "generate-creature-motion": "תנועה של יצור",
  "generate-location": "יצירת מיקום",
  "generate-location-asset": "תמונה של מיקום",
  "generate-location-motion": "תנועה במיקום",
  "generate-surround-continuation": "המשך סצנה מסביב",
  "motion-graphics-lottie": "גרפיקת תנועה",
  "voiced-video": "וידאו עם קול",
  "voice-clone": "שכפול קול",
  "speech-to-text": "תמלול",
  "generate-dialogue": "טקסט לדיאלוג",
  "extract-youtube-audio": "אודיו מסרטון ביוטיוב",
  "mask-erase": "מחיקה לפי מסכה",
  "mask-outline": "קו מתאר של מסכה",
  "video-face-mesh": "רשת פנים בווידאו",
  "llm-structured": "תשובה מובנית ממודל שפה",
  render: "רינדור וידאו",
  "scene-render-child": "רינדור של סצנה",
}

/** A model is called the same in every language; only what is no model has words. */
const NO_MODEL: Readonly<Record<string, Words>> = {
  unknown: { en: "not known", he: "לא ידוע" },
  other: { en: "another model", he: "מודל אחר" },
}

export const modelIn = (name: string, lang: Lang): string => (Object.hasOwn(NO_MODEL, name) ? (NO_MODEL[name]?.[lang] ?? name) : name)

const HEBREW = /[\u0590-\u05FF]/

export function kindIn({ name, label }: Called, lang: Lang): string {
  if (lang === "en") return label
  const own = Object.hasOwn(NO_NODE_HE, name) ? NO_NODE_HE[name] : undefined
  if (own !== undefined) return own
  const known = localizeNodeLabel(nodeTypeDefaultLabel(name), "he")
  return HEBREW.test(known) ? known : label
}

/** A sentence of the server's that names a kind of run, with the name in the sentence's language. */
export const sentenceIn = (words: Words, ran: Called | null, lang: Lang): string =>
  ran ? words[lang].replace(ran.label, () => kindIn(ran, lang)) : words[lang]

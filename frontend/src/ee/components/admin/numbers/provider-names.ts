import type { Words } from "./language"

/** The providers a run's cost is filed under (backend migration 870), as an invoice names them. */
export const PROVIDER_LANES = ["kie", "fal", "replicate", "elevenlabs", "anthropic", "google", "heygen", "text-models", "alternate", "own"] as const

const asItIs = (name: string): Words => ({ en: name, he: name })

const NAMES: Readonly<Record<string, Words>> = {
  kie: asItIs("KIE"),
  fal: asItIs("fal"),
  replicate: asItIs("Replicate"),
  elevenlabs: asItIs("ElevenLabs"),
  anthropic: asItIs("Anthropic"),
  google: asItIs("Google"),
  heygen: asItIs("HeyGen"),
  "text-models": { en: "Text models, provider not recorded", he: "מודלי שפה שהספק שלהם לא נרשם" },
  alternate: { en: "The alternate route", he: "המסלול החלופי" },
  own: { en: "Our own models", he: "המודלים שלנו" },
  unknown: { en: "Not known", he: "לא ידוע" },
}

export const providerWords = (lane: string): Words => (Object.hasOwn(NAMES, lane) ? (NAMES[lane] ?? asItIs(lane)) : asItIs(lane))

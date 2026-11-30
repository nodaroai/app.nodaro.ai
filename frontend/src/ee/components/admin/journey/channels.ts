/**
 * The acquisition channels as the admin reads them. The slugs are the
 * server's (backend/src/ee/journey/channel.ts); an unknown slug shows as
 * itself, and a missing one (an account from before tracking) as "Unknown".
 */

export const CHANNEL_LABELS: Readonly<Record<string, string>> = {
  direct: "Direct",
  "organic-search": "Organic search",
  "paid-search": "Paid search",
  "organic-social": "Organic social",
  "paid-social": "Paid social",
  "organic-video": "Organic video",
  "paid-video": "Paid video",
  display: "Display ads",
  email: "Email",
  affiliates: "Affiliates",
  referral: "Referral",
  "ai-assistant": "AI assistants",
  "paid-other": "Other paid",
  unassigned: "Unassigned",
}

export const UNKNOWN_CHANNEL_LABEL = "Unknown (before tracking)"

/** The users filter value for accounts with no first touch (from before tracking). */
export const FIRST_TOUCH_UNKNOWN = "none"

export function channelLabel(channel: string | null | undefined): string {
  if (!channel) return UNKNOWN_CHANNEL_LABEL
  return CHANNEL_LABELS[channel] ?? channel
}

const SOURCE_NAMES: Readonly<Record<string, string>> = {
  chatgpt: "ChatGPT",
  deepseek: "DeepSeek",
  "meta-ai": "Meta AI",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  tiktok: "TikTok",
  duckduckgo: "DuckDuckGo",
}

/** A source slug as a name: "chatgpt" reads "ChatGPT", a host stays a host. */
export function sourceName(source: string): string {
  // A tag somebody wrote may be the name of something every object has ("constructor").
  if (Object.hasOwn(SOURCE_NAMES, source)) return SOURCE_NAMES[source] ?? source
  return source.includes(".") ? source : source.charAt(0).toUpperCase() + source.slice(1)
}

/** How an arrival reads in a sentence: "a Google ad", "an answer in ChatGPT". */
export function arrivalPhrase(channel: string, source: string | null): string {
  const named = source ? sourceName(source) : null
  switch (channel) {
    case "paid-search":
      return named ? `a ${named} ad` : "a search ad"
    case "organic-search":
      return named ? `a ${named} search` : "a search engine"
    case "ai-assistant":
      return named ? `an answer in ${named}` : "an AI assistant"
    case "organic-social":
    case "paid-social":
      return named ? `${named}${channel === "paid-social" ? " ads" : ""}` : "social media"
    case "direct":
      return "typing the address"
    case "email":
      return "an email"
    case "referral":
      return named ? `a link on ${named}` : "a link on another site"
    default:
      return named ?? channelLabel(channel).toLowerCase()
  }
}

/** The funnel's channel chips: one chip may stand for several slugs. */
export const FUNNEL_CHANNEL_CHIPS: ReadonlyArray<{ readonly id: string; readonly label: string; readonly channels: readonly string[] }> = [
  { id: "all", label: "All", channels: [] },
  { id: "organic-search", label: "Organic search", channels: ["organic-search"] },
  { id: "paid-search", label: "Paid search", channels: ["paid-search"] },
  { id: "ai-assistant", label: "AI assistants", channels: ["ai-assistant"] },
  { id: "social", label: "Social", channels: ["organic-social", "paid-social"] },
  { id: "video", label: "Video", channels: ["organic-video", "paid-video"] },
  { id: "referral", label: "Referral", channels: ["referral"] },
  { id: "email", label: "Email", channels: ["email"] },
  { id: "direct", label: "Direct", channels: ["direct"] },
]

const CHIP_TONES: Readonly<Record<string, string>> = {
  "paid-search": "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700/60",
  "organic-search": "bg-green-100 text-green-800 border-green-300 dark:bg-green-900/30 dark:text-green-200 dark:border-green-700/60",
  "ai-assistant": "bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-900/30 dark:text-purple-200 dark:border-purple-700/60",
  "organic-social": "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-700/60",
  "paid-social": "bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-700/60",
  referral: "bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-900/30 dark:text-blue-200 dark:border-blue-700/60",
  email: "bg-pink-100 text-pink-800 border-pink-300 dark:bg-pink-900/30 dark:text-pink-200 dark:border-pink-700/60",
}
const NEUTRAL_TONE = "bg-muted text-muted-foreground border-border"

export function channelTone(channel: string | null | undefined): string {
  return (channel && CHIP_TONES[channel]) || NEUTRAL_TONE
}

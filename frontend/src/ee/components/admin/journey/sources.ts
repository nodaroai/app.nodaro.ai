import { channelLabel, sourceName, UNKNOWN_CHANNEL_LABEL } from "./channels"

/**
 * One look per source, used everywhere a source shows (the rows, the "Where
 * they came from" chips and bar, the worth table). A source key is the
 * server's (backend/src/ee/journey/touch-source.ts): "ai-assistant:chatgpt",
 * "paid-search:google", "direct", "unknown".
 *
 * The colour is a marker (a dot, a bar segment), never the text colour: the
 * label stays in the theme's foreground, so it reads in light and dark alike.
 * "Unknown (before tracking)" is no source: grey, outlined dashed.
 */

export const UNKNOWN_SOURCE_KEY = "unknown"

/** The neutral marker of a source with no colour of its own. */
export const NEUTRAL_SOURCE_COLOR = "#94a3b8"
export const UNKNOWN_SOURCE_COLOR = "#a1a1aa"

const SOURCE_STYLES: Readonly<Record<string, { readonly short: string; readonly color: string }>> = {
  "ai-assistant:chatgpt": { short: "ChatGPT", color: "#ef4444" },
  "ai-assistant:claude": { short: "Claude", color: "#3b82f6" },
  "ai-assistant:gemini": { short: "Gemini", color: "#a855f7" },
  "ai-assistant:perplexity": { short: "Perplexity", color: "#14b8a6" },
  "organic-search:google": { short: "Google search", color: "#22c55e" },
  "paid-search:google": { short: "Google Ads", color: "#f59e0b" },
  direct: { short: "Direct", color: "#7c8db5" },
}

export interface SourceTouch {
  readonly channel: string
  readonly source: string | null
}

/** The key of a touch, as the server builds it. */
export function sourceKeyOf(touch: SourceTouch | null | undefined): string {
  if (!touch) return UNKNOWN_SOURCE_KEY
  return touch.source ? `${touch.channel}:${touch.source}` : touch.channel
}

/** A key back into its channel and source ("referral:app:com.x" keeps the whole source). */
export function touchOfKey(key: string): SourceTouch | null {
  if (key === UNKNOWN_SOURCE_KEY) return null
  const at = key.indexOf(":")
  return at < 0 ? { channel: key, source: null } : { channel: key.slice(0, at), source: key.slice(at + 1) }
}

export function isUnknownSource(key: string): boolean {
  return key === UNKNOWN_SOURCE_KEY
}

export function sourceColor(key: string): string {
  if (isUnknownSource(key)) return UNKNOWN_SOURCE_COLOR
  return SOURCE_STYLES[key]?.color ?? NEUTRAL_SOURCE_COLOR
}

/** The short name, for a chip: "ChatGPT", "Bing search", "Facebook ads", "Referral". */
export function sourceShortLabel(key: string): string {
  if (isUnknownSource(key)) return UNKNOWN_CHANNEL_LABEL
  const known = SOURCE_STYLES[key]
  if (known) return known.short
  const touch = touchOfKey(key)
  if (!touch) return UNKNOWN_CHANNEL_LABEL
  if (!touch.source) return channelLabel(touch.channel)
  const name = sourceName(touch.source)
  switch (touch.channel) {
    case "organic-search":
      return `${name} search`
    case "paid-search":
    case "paid-social":
    case "paid-video":
    case "paid-other":
      return `${name} ads`
    default:
      return name
  }
}

/** The full name, for a row and a tooltip: "AI assistants · ChatGPT". */
export function sourceFullLabel(key: string): string {
  if (isUnknownSource(key)) return UNKNOWN_CHANNEL_LABEL
  const touch = touchOfKey(key)
  if (!touch) return UNKNOWN_CHANNEL_LABEL
  if (!touch.source) return channelLabel(touch.channel)
  return `${channelLabel(touch.channel)} · ${sourceName(touch.source)}`
}

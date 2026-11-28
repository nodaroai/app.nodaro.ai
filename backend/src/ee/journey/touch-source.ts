import { channelOf, type Channel } from "./channel.js"

/**
 * An account's first touch as the admin reads it: a channel and, where one is
 * known, the source within it (ChatGPT within AI assistants, Google within
 * organic search). Pure: no I/O.
 *
 * profiles.first_touch_channel holds two grammars. Since the journey
 * (migration 795) it is a channel slug written from the account's first visit
 * (ee/journey/store.ts), and the visit holds the source. Before it, POST
 * /v1/profile/attribution stored what the browser reported, mostly a referrer
 * host turned into a slug ("chatgpt-com", "perplexity-ai") or a tag
 * ("producthunt"). An old slug is turned back into a host and run through the
 * same classifier as a visit (channel.ts), so "chatgpt-com" reads AI
 * assistants · ChatGPT like a visit from chatgpt.com does.
 */

/** Every channel slug channelOf can return; typed so a new channel must be added here. */
const CHANNEL_SLUGS: Readonly<Record<Channel, true>> = {
  direct: true,
  "organic-search": true,
  "paid-search": true,
  "organic-social": true,
  "paid-social": true,
  "organic-video": true,
  "paid-video": true,
  display: true,
  email: true,
  affiliates: true,
  referral: true,
  "ai-assistant": true,
  "paid-other": true,
  unassigned: true,
}

export const UNKNOWN_TOUCH_KEY = "unknown"

const MAX_SOURCE_LENGTH = 60

export interface TouchSource {
  readonly channel: string
  readonly source: string | null
}

/** The profile's slug and the account's first visit, as the journey RPCs return them. */
export interface TouchFacts {
  readonly slug: string | null
  readonly visit_channel?: string | null
  readonly visit_source?: string | null
}

export function isChannelSlug(value: string): value is Channel {
  return Object.prototype.hasOwnProperty.call(CHANNEL_SLUGS, value)
}

function bounded(source: string | null): string | null {
  return source ? source.slice(0, MAX_SOURCE_LENGTH) : null
}

/** An old attribution slug ("chatgpt-com") classified the way a visit from that host would be. */
export function touchOfLegacySlug(slug: string): TouchSource {
  const host = slug.replace(/-/g, ".")
  const viaHost = channelOf({ referrerHost: host })
  if (viaHost.channel !== "referral") return { channel: viaHost.channel, source: bounded(viaHost.source) }
  // A tag rather than a host ("producthunt" matches the host lists already; a medium-less tag lands here).
  const viaTag = channelOf({ utmSource: slug })
  if (viaTag.channel !== "unassigned") return { channel: viaTag.channel, source: bounded(viaTag.source) }
  return { channel: "referral", source: bounded(host) }
}

/** The account's first touch, or null for an account from before tracking. */
export function touchOf(facts: TouchFacts): TouchSource | null {
  const slug = (facts.slug ?? "").trim().toLowerCase()
  if (!slug) return null
  if (!isChannelSlug(slug)) return touchOfLegacySlug(slug)
  if (slug === "direct") return { channel: "direct", source: null }
  // The source is the first visit's only when that visit is the one the slug was written from.
  const source = facts.visit_channel === slug ? bounded(facts.visit_source ?? null) : null
  return { channel: slug, source }
}

/** One key per source, shared by the counts, the filter and the rows: "ai-assistant:chatgpt", "direct", "unknown". */
export function touchKey(touch: TouchSource | null): string {
  if (!touch) return UNKNOWN_TOUCH_KEY
  return touch.source ? `${touch.channel}:${touch.source}` : touch.channel
}

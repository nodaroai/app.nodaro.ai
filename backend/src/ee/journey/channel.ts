/**
 * The channel a visit arrived from, worked out on the server from what the
 * landing page saw: the UTM tags, an ad click id, and the referrer's host.
 * Pure: no I/O.
 *
 * Follows GA4's default channel grouping, so the admin's numbers and GA's
 * agree, with one channel GA does not have yet: AI assistants (ChatGPT,
 * Perplexity, Gemini, Claude, Copilot and the like), which GA files under
 * Referral. Order matters and mirrors GA's: tagged paid traffic first, then
 * the referrer.
 *
 * Slugs use the grammar of profiles.first_touch_channel (migration 270).
 */

import { isOwnSite } from "./own-sites.js"

export type Channel =
  | "direct"
  | "organic-search"
  | "paid-search"
  | "organic-social"
  | "paid-social"
  | "organic-video"
  | "paid-video"
  | "display"
  | "email"
  | "affiliates"
  | "referral"
  | "ai-assistant"
  | "paid-other"
  | "unassigned"

export type ClickIdKind = "gclid" | "gbraid" | "wbraid" | "fbclid" | "msclkid" | "ttclid" | "li_fat_id"

export interface ArrivalFacts {
  readonly utmSource?: string | null
  readonly utmMedium?: string | null
  readonly utmCampaign?: string | null
  readonly clickIdKind?: ClickIdKind | null
  /** The referrer's host, lower case, without "www.". Null for none. */
  readonly referrerHost?: string | null
}

export interface ChannelResult {
  readonly channel: Channel
  /** A short name of where it came from: google, chatgpt, facebook, a host. */
  readonly source: string | null
}

const AI_ASSISTANTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$|^openai$|^chatgpt(\.com)?$/, "chatgpt"],
  [/(^|\.)perplexity\.ai$|^perplexity$/, "perplexity"],
  [/^gemini\.google\.com$|^bard\.google\.com$|^gemini$/, "gemini"],
  [/(^|\.)claude\.ai$|^claude$/, "claude"],
  [/^copilot\.microsoft\.com$|(^|\.)copilot\.cloud\.microsoft$|^copilot$/, "copilot"],
  [/(^|\.)deepseek\.com$|^deepseek$/, "deepseek"],
  [/(^|\.)grok\.com$|^grok$/, "grok"],
  [/(^|\.)meta\.ai$/, "meta-ai"],
  [/(^|\.)you\.com$/, "you"],
  [/(^|\.)phind\.com$/, "phind"],
  [/(^|\.)mistral\.ai$|^chat\.mistral\.ai$/, "mistral"],
]

const SEARCH_ENGINES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)google\.[a-z.]+$|^google$/, "google"],
  [/(^|\.)bing\.com$|^bing$/, "bing"],
  [/(^|\.)duckduckgo\.com$|^duckduckgo$/, "duckduckgo"],
  [/(^|\.)yahoo\.[a-z.]+$|^yahoo$/, "yahoo"],
  [/(^|\.)yandex\.[a-z.]+$|^yandex$/, "yandex"],
  [/(^|\.)baidu\.com$|^baidu$/, "baidu"],
  [/(^|\.)ecosia\.org$|^ecosia$/, "ecosia"],
  [/^search\.brave\.com$|^brave$/, "brave"],
  [/(^|\.)naver\.com$|^naver$/, "naver"],
]

const VIDEO_SITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)youtube\.com$|^youtu\.be$|^youtube$/, "youtube"],
  [/(^|\.)vimeo\.com$|^vimeo$/, "vimeo"],
  [/(^|\.)twitch\.tv$|^twitch$/, "twitch"],
]

const SOCIAL_SITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/(^|\.)facebook\.com$|^fb\.me$|^l\.facebook\.com$|^facebook$|^fb$/, "facebook"],
  [/(^|\.)instagram\.com$|^instagram$|^ig$/, "instagram"],
  [/^t\.co$|(^|\.)twitter\.com$|^x\.com$|^twitter$|^x$/, "x"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$|^linkedin$/, "linkedin"],
  [/(^|\.)reddit\.com$|^reddit$/, "reddit"],
  [/(^|\.)tiktok\.com$|^tiktok$/, "tiktok"],
  [/(^|\.)pinterest\.[a-z.]+$|^pinterest$/, "pinterest"],
  [/(^|\.)threads\.net$|^threads$/, "threads"],
  [/(^|\.)discord\.com$|^discord(app)?\.(com|gg)$|^discord$/, "discord"],
  [/(^|\.)t\.me$|(^|\.)telegram\.org$|^telegram$/, "telegram"],
  [/(^|\.)whatsapp\.com$|^wa\.me$|^whatsapp$/, "whatsapp"],
  [/(^|\.)producthunt\.com$|^producthunt$/, "producthunt"],
  [/^news\.ycombinator\.com$|^hackernews$/, "hackernews"],
]

const PAID_MEDIUM = /^(.*cp.*|ppc|retargeting|paid.*)$/
const SOCIAL_MEDIUM = /^(social|social-network|social-media|sm|social network|social media)$/
const VIDEO_MEDIUM = /^(.*video.*)$/
const DISPLAY_MEDIUM = /^(display|banner|expandable|interstitial|cpm)$/
const EMAIL_MEDIUM = /^(email|e-mail|e_mail|e mail|newsletter)$/
const AFFILIATE_MEDIUM = /^affiliate$/
const REFERRAL_MEDIUM = /^(referral|app|link)$/
const ORGANIC_MEDIUM = /^organic$/

function match(list: ReadonlyArray<readonly [RegExp, string]>, value: string | null): string | null {
  // An Android app other than Google's search app (`app:<package>`, referrerHostOf) is no site of these lists.
  if (!value || value.startsWith("app:")) return null
  for (const [re, name] of list) if (re.test(value)) return name
  return null
}

function clean(value: string | null | undefined): string | null {
  const v = (value ?? "").trim().toLowerCase()
  return v ? v : null
}

/** The host of a referrer URL in the form `channelOf` takes, or null. */
export function referrerHostOf(referrer: string | null | undefined): string | null {
  if (!referrer) return null
  try {
    const url = new URL(referrer)
    const host = url.hostname.toLowerCase()
    // An Android app names itself by its package (`android-app://com.google.android.gm`):
    // Google's search app is a search; any other app (Gmail, a chat app) is a referral from that app.
    if (url.protocol === "android-app:") return host === "com.google.android.googlequicksearchbox" ? "google.com" : host ? `app:${host}`.slice(0, 100) : null
    if (url.protocol !== "https:" && url.protocol !== "http:") return null
    return host.startsWith("www.") ? host.slice(4) : host || null
  } catch {
    return null
  }
}

/**
 * An address under nodaro.ai: the pages a visit saw are kept for these
 * (`ownPageOf`), so a new site is recorded from its first day. Whether a visitor
 * who comes from one is already here is the narrower `isOwnSite` (own-sites.ts).
 */
export function isOwnHost(host: string | null): boolean {
  return host !== null && (host === "nodaro.ai" || host.endsWith(".nodaro.ai"))
}

export function channelOf(facts: ArrivalFacts): ChannelResult {
  const utmSource = clean(facts.utmSource)
  const medium = clean(facts.utmMedium)
  const campaign = clean(facts.utmCampaign)
  // One of our sites linking to another (the site to the app) is no arrival.
  const referrer = isOwnSite(clean(facts.referrerHost)) ? null : clean(facts.referrerHost)
  const source = utmSource ?? referrer
  const kind = facts.clickIdKind ?? null

  // An ad click id is paid traffic whatever the tags say (GA's auto-tagging).
  if (kind === "gclid" || kind === "gbraid" || kind === "wbraid") {
    return { channel: match(VIDEO_SITES, source) ? "paid-video" : "paid-search", source: utmSource ?? "google" }
  }
  if (kind === "msclkid") return { channel: "paid-search", source: utmSource ?? "bing" }
  if (kind === "ttclid") return { channel: "paid-social", source: utmSource ?? "tiktok" }
  if (kind === "li_fat_id") return { channel: "paid-social", source: utmSource ?? "linkedin" }

  const ai = match(AI_ASSISTANTS, utmSource) ?? match(AI_ASSISTANTS, referrer)
  const search = match(SEARCH_ENGINES, source)
  const social = match(SOCIAL_SITES, source)
  const video = match(VIDEO_SITES, source)
  const named = ai ?? search ?? video ?? social ?? source

  if (medium) {
    if (PAID_MEDIUM.test(medium) || (campaign !== null && /cross-network/.test(campaign))) {
      if (search) return { channel: "paid-search", source: search }
      if (video || VIDEO_MEDIUM.test(medium)) return { channel: "paid-video", source: named }
      if (social || kind === "fbclid") return { channel: "paid-social", source: social ?? "facebook" }
      return { channel: "paid-other", source: named }
    }
    if (DISPLAY_MEDIUM.test(medium)) return { channel: "display", source: named }
    if (EMAIL_MEDIUM.test(medium) || (utmSource !== null && EMAIL_MEDIUM.test(utmSource))) return { channel: "email", source: named }
    if (AFFILIATE_MEDIUM.test(medium)) return { channel: "affiliates", source: named }
    if (ai) return { channel: "ai-assistant", source: ai }
    if (SOCIAL_MEDIUM.test(medium) || social) return { channel: video ? "organic-video" : "organic-social", source: named }
    if (VIDEO_MEDIUM.test(medium) || video) return { channel: "organic-video", source: named }
    if (ORGANIC_MEDIUM.test(medium) || search) return { channel: "organic-search", source: named }
    if (REFERRAL_MEDIUM.test(medium)) return { channel: "referral", source: named }
    return { channel: "unassigned", source: named }
  }

  if (ai) return { channel: "ai-assistant", source: ai }
  if (kind === "fbclid") return { channel: "organic-social", source: "facebook" }
  if (search) return { channel: "organic-search", source: search }
  if (video) return { channel: "organic-video", source: video }
  if (social) return { channel: "organic-social", source: social }
  if (utmSource) return { channel: "unassigned", source: named }
  if (referrer) return { channel: "referral", source: referrer }
  return { channel: "direct", source: null }
}

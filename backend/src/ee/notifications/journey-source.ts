import { supabase } from "../../lib/supabase.js"

/**
 * The line that says where an account came from, for the signup and payment
 * alerts: its first visit's channel, source, campaign and landing page, and
 * its last touch when that differs. Null when the account has no visit on
 * record (it signed up before the journey was kept, or allowed no analytics).
 * Never throws.
 */

interface FirstVisit {
  readonly channel: string
  readonly source: string | null
  readonly utm_campaign: string | null
  readonly utm_term: string | null
  readonly site: string
  readonly landing_path: string
}

const CHANNEL_NAMES: Readonly<Record<string, string>> = {
  direct: "Direct",
  "organic-search": "Organic search",
  "paid-search": "Paid search",
  "organic-social": "Organic social",
  "paid-social": "Paid social",
  "organic-video": "Organic video",
  "paid-video": "Paid video",
  display: "Display",
  email: "Email",
  affiliates: "Affiliates",
  referral: "Referral",
  "ai-assistant": "AI assistant",
  "paid-other": "Paid other",
  unassigned: "Unassigned",
}

export function channelName(slug: string | null | undefined): string {
  // Only a known channel is printed: the touch columns can be written by their owner (migration 270), so anything else is "Other", never its text.
  if (!slug) return "Unknown"
  return Object.prototype.hasOwnProperty.call(CHANNEL_NAMES, slug) ? (CHANNEL_NAMES[slug] as string) : "Other"
}

/** Slack mrkdwn treats these as markup; a visitor's own tags must not be. */
function plain(value: string): string {
  return value.replace(/[<>&*_~`|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
}

export function formatSourceLine(first: FirstVisit, lastTouch: string | null): string {
  const parts = [
    channelName(first.channel),
    first.source ? plain(first.source) : null,
    first.utm_campaign ? `campaign "${plain(first.utm_campaign)}"` : null,
    first.utm_term ? `searched "${plain(first.utm_term)}"` : null,
    `landed on ${plain(first.site + first.landing_path)}`,
  ].filter((p): p is string => p !== null)
  const last = lastTouch && lastTouch !== first.channel ? ` · last touch: ${channelName(lastTouch)}` : ""
  return `Source: ${parts.join(" · ")}${last}`
}

export async function sourceLineFor(userId: string): Promise<string | null> {
  try {
    const [{ data: visits }, { data: profile }] = await Promise.all([
      supabase
        .from("visitor_sessions")
        .select("channel, source, utm_campaign, utm_term, site, landing_path")
        .eq("user_id", userId)
        .order("started_at", { ascending: true })
        .limit(1),
      supabase.from("profiles").select("first_touch_channel, last_touch_channel").eq("id", userId).maybeSingle(),
    ])
    const first = (visits?.[0] as FirstVisit | undefined) ?? null
    const p = profile as { first_touch_channel?: string | null; last_touch_channel?: string | null } | null
    if (first) return formatSourceLine(first, p?.last_touch_channel ?? null)
    if (p?.first_touch_channel) return `Source: ${channelName(p.first_touch_channel)}`
    return null
  } catch {
    return null
  }
}

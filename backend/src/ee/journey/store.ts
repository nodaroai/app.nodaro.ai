import { supabase } from "../../lib/supabase.js"
import type { Arrival } from "./arrival.js"

/**
 * The journey tables (migration 795), written with the service role. Every
 * write here is analytics: a failure is logged by the caller and never fails
 * the request that caused it.
 */

export type JourneyEventName =
  | "signup"
  | "login"
  | "credits_claimed"
  | "first_generation"
  | "checkout_started"
  | "paid"
  | "onboarding_answer"
  | "pricing_opened"

/** The steps that happen once per account: a second one is ignored. */
const ONCE: ReadonlySet<JourneyEventName> = new Set(["signup", "credits_claimed", "first_generation"])

export interface SessionWrite {
  readonly sessionId: string
  readonly visitorId: string
  readonly userId: string | null
  readonly arrival: Arrival | null
  readonly country: string | null
  readonly device: string | null
  readonly pageviews: number
  /** The site of the batch's first page, for a visit whose arrival was lost. */
  readonly site?: string | null
  readonly at: string
}

/**
 * The visit's row: created on its first page (with how it arrived), and on
 * every later batch only its last-seen time, its page count and its account.
 * A visit whose first batch was lost is created from a later one, filed
 * "unassigned" since its arrival is not known.
 *
 * A browser already linked to an account (it signed in before) files its new
 * visits under that account, so the visits after signup, and the one before
 * a payment, are the account's too.
 *
 * Answers the account the visit is filed under, or `rejected` when the visit
 * belongs to another browser (its pages must not be written).
 */
export async function upsertSession(w: SessionWrite): Promise<{ readonly rejected: boolean; readonly userId: string | null }> {
  const { data: existing, error: readError } = await supabase
    .from("visitor_sessions")
    .select("id, pageview_count, user_id, visitor_id, last_seen_at")
    .eq("id", w.sessionId)
    .maybeSingle()
  if (readError) throw new Error(readError.message)
  if (existing) {
    // A session id is the browser's: another visitor sending it is ignored.
    if (existing.visitor_id !== w.visitorId) return { rejected: true, userId: null }
    const userId = (existing.user_id as string | null) ?? w.userId ?? (await linkedAccountOf(w.visitorId))
    const lastSeen = Date.parse(String(existing.last_seen_at ?? ""))
    const { error } = await supabase
      .from("visitor_sessions")
      .update({
        // Never backwards, whatever the browser's clock says.
        ...(Number.isFinite(lastSeen) && Date.parse(w.at) <= lastSeen ? {} : { last_seen_at: w.at }),
        pageview_count: (existing.pageview_count ?? 0) + w.pageviews,
        ...(userId && !existing.user_id ? { user_id: userId } : {}),
      })
      .eq("id", w.sessionId)
    if (error) throw new Error(error.message)
    return { rejected: false, userId }
  }
  const userId = w.userId ?? (await linkedAccountOf(w.visitorId))
  const a = w.arrival
  const { error } = await supabase.from("visitor_sessions").insert({
    id: w.sessionId,
    visitor_id: w.visitorId,
    user_id: userId,
    started_at: w.at,
    last_seen_at: w.at,
    site: a?.site ?? w.site ?? "unknown",
    landing_path: a?.landingPath ?? "/",
    referrer_host: a?.referrerHost ?? null,
    utm_source: a?.utmSource ?? null,
    utm_medium: a?.utmMedium ?? null,
    utm_campaign: a?.utmCampaign ?? null,
    utm_term: a?.utmTerm ?? null,
    utm_content: a?.utmContent ?? null,
    gclid: a?.gclid ?? null,
    click_id_kind: a?.clickIdKind ?? null,
    channel: a?.channel ?? "unassigned",
    source: a?.source ?? null,
    country: w.country,
    device: w.device,
    pageview_count: w.pageviews,
  })
  // Two batches of a new visit racing: the second one only counts its pages.
  if (error && error.code === "23505") return upsertSession(w)
  if (error) throw new Error(error.message)
  return { rejected: false, userId }
}

/**
 * A heartbeat: the browser is still in use on this visit. Moves the visit's
 * last-seen time forward to the last real interaction and nothing else; a
 * visit not recorded yet, or one of another browser, is left alone.
 */
export async function touchSession(sessionId: string, visitorId: string, at: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("visitor_sessions")
    .update({ last_seen_at: at })
    .eq("id", sessionId)
    .eq("visitor_id", visitorId)
    .lt("last_seen_at", at)
    .select("id")
  if (error) throw new Error(error.message)
  return (data?.length ?? 0) > 0
}

/** The account a browser's latest linked visit belongs to, if any. */
async function linkedAccountOf(visitorId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("visitor_sessions")
    .select("user_id")
    .eq("visitor_id", visitorId)
    .not("user_id", "is", null)
    .order("started_at", { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  return ((data?.[0] as { user_id?: string } | undefined)?.user_id as string | undefined) ?? null
}

export interface PageviewWrite {
  readonly site: string
  readonly path: string
  readonly title: string | null
  readonly at: string
}

export async function insertPageviews(sessionId: string, visitorId: string, userId: string | null, rows: readonly PageviewWrite[]): Promise<void> {
  if (rows.length === 0) return
  const { error } = await supabase.from("pageviews").insert(
    rows.map((r) => ({ session_id: sessionId, visitor_id: visitorId, user_id: userId, at: r.at, site: r.site, path: r.path, title: r.title })),
  )
  if (error) throw new Error(error.message)
}

/** Any visit of this browser is stored. */
export async function hasVisits(visitorId: string): Promise<boolean> {
  const { data, error } = await supabase.from("visitor_sessions").select("id").eq("visitor_id", visitorId).limit(1)
  if (error) throw new Error(error.message)
  return (data?.length ?? 0) > 0
}

/** Moves a browser's earlier visits to its account; returns how many visits moved. */
export async function linkVisitor(visitorId: string, userId: string): Promise<number> {
  const { data, error } = await supabase.rpc("link_visitor_to_user", { p_visitor_id: visitorId, p_user_id: userId })
  if (error) throw new Error(error.message)
  return typeof data === "number" ? data : 0
}

/**
 * The account's first and last touch, from its visits: the first visit ever,
 * and the last visit before its first payment (or the latest, until it pays).
 * First touch is written once (as POST /v1/profile/attribution does); last
 * touch follows the visits until the first payment.
 */
export async function refreshTouches(userId: string): Promise<void> {
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("first_touch_channel")
    .eq("id", userId)
    .maybeSingle()
  if (profileError) throw new Error(profileError.message)
  const { data: paid } = await supabase
    .from("journey_events")
    .select("at")
    .eq("user_id", userId)
    .eq("name", "paid")
    .order("at", { ascending: true })
    .limit(1)
  const paidAt = paid?.[0]?.at as string | undefined

  if (!profile?.first_touch_channel) {
    const { data: first } = await supabase
      .from("visitor_sessions")
      .select("channel, started_at")
      .eq("user_id", userId)
      .order("started_at", { ascending: true })
      .limit(1)
    const row = first?.[0]
    if (row) {
      await supabase
        .from("profiles")
        .update({ first_touch_channel: row.channel, first_touch_at: row.started_at })
        .eq("id", userId)
        .is("first_touch_channel", null)
    }
  }

  let lastQuery = supabase
    .from("visitor_sessions")
    .select("channel, started_at")
    .eq("user_id", userId)
    // A return visit typed in by hand says nothing new: GA's last non-direct click.
    .neq("channel", "direct")
    .order("started_at", { ascending: false })
    .limit(1)
  if (paidAt) lastQuery = lastQuery.lte("started_at", paidAt)
  const { data: last } = await lastQuery
  const lastRow = last?.[0]
  if (lastRow) {
    await supabase.from("profiles").update({ last_touch_channel: lastRow.channel, last_touch_at: lastRow.started_at }).eq("id", userId)
  }
}

/** The account's latest visit, which a server-side step is filed under. */
async function latestSessionOf(userId: string): Promise<{ id: string; visitor_id: string } | null> {
  const { data } = await supabase
    .from("visitor_sessions")
    .select("id, visitor_id")
    .eq("user_id", userId)
    .order("last_seen_at", { ascending: false })
    .limit(1)
  return (data?.[0] as { id: string; visitor_id: string } | undefined) ?? null
}

export async function recordJourneyEvent(
  userId: string,
  name: JourneyEventName,
  props: Readonly<Record<string, string | number | boolean | null>> = {},
  opts: { readonly onceKey?: string; readonly at?: string } = {},
): Promise<boolean> {
  const session = await latestSessionOf(userId)
  const onceKey = opts.onceKey ?? (ONCE.has(name) ? `${name}:${userId}` : null)
  const { error } = await supabase.from("journey_events").insert({
    user_id: userId,
    visitor_id: session?.visitor_id ?? null,
    session_id: session?.id ?? null,
    name,
    props,
    once_key: onceKey,
    ...(opts.at ? { at: opts.at } : {}),
  })
  if (error && error.code === "23505") return false
  if (error) throw new Error(error.message)
  return true
}

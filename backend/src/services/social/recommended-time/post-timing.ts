import { z } from "zod"
import { socialPostTimesReady } from "../../../lib/social-post-times-column.js"
import { supabase } from "../../../lib/supabase.js"
import { FIRST_COMMENT_ACTION } from "../actions.js"
import type { ScheduledPostDraft, ScheduledProblem } from "../schedule-post.js"
import { COUNTRY_TIME_ZONES, isCountry } from "./countries.js"
import { keepsDistance, recommend, recommendDays, slotAt, slotName, SPACING_MS, type Recommendation, type RecommendInput } from "./recommend.js"
import { SLOT_TABLE_VERSION } from "./slots.js"

/** How a scheduled post's time was chosen, and who it was chosen for. */
export const countrySchema = z.string().refine(isCountry, "Not a country code")
export const timingFields = {
  timeChoice: z.enum(["now", "usual", "manual", "recommended_48h", "recommended_week"]).optional(),
  audienceCountry: countrySchema.optional(),
}
export interface TimingInput {
  /** `recommended_48h` is the recommended time itself, `recommended_week` the one of another day. */
  readonly timeChoice?: "now" | "usual" | "manual" | "recommended_48h" | "recommended_week"
  readonly audienceCountry?: string
}

const isRecommended = (choice: string | null | undefined): choice is "recommended_48h" | "recommended_week" =>
  choice === "recommended_48h" || choice === "recommended_week"

export interface TimingColumns {
  readonly audience_country: string | null
  readonly audience_timezone: string | null
  readonly recommended_slot: string | null
  readonly slot_table_version: string | null
  readonly time_choice: string | null
}

type ScheduledPostDraftLike = Pick<ScheduledPostDraft, "connection_id" | "action" | "scheduled_at"> & { readonly status: string }

const momentOf = (time: string | null): number | null => (time ? new Date(time).getTime() : null)

const TAKEN: ScheduledProblem = {
  status: 409,
  code: "time_taken",
  message: "This recommended time has passed or is too close to another post of this account. Ask for a new one.",
}

/** A recommended time that is already behind: the answer is a new one, not a malformed request. */
export const passedProblem = (scheduledAt: string | null, input: TimingInput, now = new Date()): ScheduledProblem | null =>
  isRecommended(input.timeChoice) && scheduledAt !== null && new Date(scheduledAt) <= now ? TAKEN : null

const networkOf = (platform: string): string => (platform === "instagram-standalone" ? "instagram" : platform)
const formatOf = (platform: string, action: string) => (platform === "youtube" ? (action === "upload-short" ? "short" : "long") : undefined)

/** When the account's posts go out, or went out, close enough to matter from `now` on. A draft never goes out. */
async function occupiedTimes(userId: string, connectionId: string, now: Date, exceptPost?: string): Promise<Date[]> {
  const query = supabase
    .from("scheduled_posts")
    .select("id, scheduled_at")
    .eq("user_id", userId)
    .eq("connection_id", connectionId)
    .in("status", ["queued", "publishing", "published"])
    .neq("action", FIRST_COMMENT_ACTION)
    .gte("scheduled_at", new Date(now.getTime() - SPACING_MS).toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(1000)
  const { data, error } = await query
  if (error) throw new Error(`could not read the account's posts: ${error.message}`)
  return ((data ?? []) as Array<{ id: string; scheduled_at: string }>).filter((post) => post.id !== exceptPost).map((post) => new Date(post.scheduled_at))
}

export interface TimeRequest {
  readonly userId: string
  readonly connectionId: string
  readonly platform: string
  readonly action: string
  readonly country: string
  /** A saved post being changed: its own time is not in its way. */
  readonly postId?: string
}

/** The recommended time for one account's next post, or null when the week has none. */
export async function recommendFor(request: TimeRequest, now = new Date()): Promise<(Recommendation & { readonly timeZone: string; readonly days: readonly Date[] }) | null> {
  const timeZone = COUNTRY_TIME_ZONES[request.country]!
  const input: RecommendInput = {
    network: networkOf(request.platform),
    format: formatOf(request.platform, request.action),
    timeZone,
    now,
    occupied: await occupiedTimes(request.userId, request.connectionId, now, request.postId),
  }
  const found = recommend(input)
  return found && { ...found, timeZone, days: recommendDays(input, found.at) }
}

async function savedAudience(userId: string, connectionId: string | null): Promise<string | null> {
  if (!connectionId) return null
  const { data, error } = await supabase.from("social_connections").select("audience_country").eq("user_id", userId).eq("id", connectionId).maybeSingle()
  if (error) throw new Error(`could not read the account's audience: ${error.message}`)
  return (data as { audience_country?: string | null } | null)?.audience_country ?? null
}

/**
 * What is kept about a post's time. A recommended time is judged again here,
 * so one that passed or was taken since it was shown is never saved. A time
 * the person chose is never refused for being close to another post.
 */
export async function timingOf(
  post: ScheduledPostDraft,
  input: TimingInput,
  who: {
    readonly userId: string
    readonly postId?: string
    /** Times of the account's other posts that are being saved together with this one. */
    readonly alongside?: readonly Date[]
  },
): Promise<{ readonly columns: Partial<TimingColumns> } | { readonly problem: ScheduledProblem }> {
  const recommended = isRecommended(input.timeChoice) && post.scheduled_at !== null
  if (recommended && !input.audienceCountry) {
    return { problem: { status: 400, code: "validation_error", message: "audienceCountry is required with a recommended time" } }
  }
  const ready = socialPostTimesReady()
  if (!recommended && !ready) return { columns: {} }

  const country = input.audienceCountry ?? (await savedAudience(who.userId, post.connection_id))
  const timeZone = country ? (COUNTRY_TIME_ZONES[country] ?? null) : null
  let slot: string | null = null
  if (recommended) {
    const at = new Date(post.scheduled_at!)
    const found = slotAt(at, networkOf(post.platform), formatOf(post.platform, post.action), timeZone!)
    if (!found) return { problem: TAKEN }
    if (post.status === "queued") {
      const saved = await occupiedTimes(who.userId, post.connection_id!, new Date(), who.postId)
      if (!keepsDistance(at, [...saved, ...(who.alongside ?? [])])) return { problem: TAKEN }
    }
    slot = slotName(found)
  }
  if (!ready) return { columns: {} }
  return {
    columns: {
      audience_country: country,
      audience_timezone: timeZone,
      recommended_slot: slot,
      slot_table_version: slot ? SLOT_TABLE_VERSION : null,
      time_choice: post.scheduled_at ? (input.timeChoice ?? "manual") : null,
    },
  }
}

/** What a saved post knows about its time; both absent until the columns exist. */
export interface KnownTiming {
  readonly time_choice?: string | null
  readonly audience_country?: string | null
}

/**
 * What an edit changes about a post's time. Nothing, while the time, the
 * account and the kind of post stay. A recommended draft that is now scheduled
 * is judged first, since drafts are not; unless the person chose that very
 * time themselves, which is never refused.
 */
export async function timingOfEdit(
  before: ScheduledPostDraftLike & KnownTiming,
  after: ScheduledPostDraft,
  patch: TimingInput,
  who: { readonly userId: string; readonly postId: string },
): Promise<{ readonly columns: Partial<TimingColumns> } | { readonly problem: ScheduledProblem }> {
  const sameAccount = after.connection_id === before.connection_id
  const own = { audienceCountry: patch.audienceCountry ?? (sameAccount ? (before.audience_country ?? undefined) : undefined) }
  const chosen = { ...own, timeChoice: patch.timeChoice ?? ("manual" as const) }
  const moved = momentOf(after.scheduled_at) !== momentOf(before.scheduled_at)
  if (isRecommended(patch.timeChoice)) return timingOf(after, patch, who)
  if (moved || !sameAccount || after.action !== before.action) return timingOf(after, chosen, who)

  const scheduling = before.status === "draft" && after.status === "queued"
  if (!scheduling || !isRecommended(before.time_choice) || !before.audience_country) return { columns: {} }
  const judged = await timingOf(after, { timeChoice: before.time_choice, audienceCountry: before.audience_country }, who)
  return "problem" in judged && patch.timeChoice ? timingOf(after, chosen, who) : judged
}

/** The audience chosen for a recommended time is the account's from now on. The post is saved either way. */
export async function rememberAudience(userId: string, posts: ReadonlyArray<TimingInput & { readonly connectionId: string | null }>): Promise<void> {
  if (!socialPostTimesReady()) return
  const chosen = posts.filter((post) => isRecommended(post.timeChoice) && post.audienceCountry && post.connectionId)
  await Promise.all(
    chosen.map(async ({ connectionId, audienceCountry }) => {
      const { error } = await supabase
        .from("social_connections")
        .update({ audience_country: audienceCountry, audience_timezone: COUNTRY_TIME_ZONES[audienceCountry!] })
        .eq("user_id", userId)
        .eq("id", connectionId)
      if (error) console.warn(`[social] could not remember an account's audience: ${error.message}`)
    }),
  )
}

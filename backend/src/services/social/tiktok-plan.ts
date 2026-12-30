import { resolveEffectiveTier } from "@nodaro/shared/credits"
import type { BillingContext } from "../../lib/billing-context.js"
import { hasCredits } from "../../lib/config.js"
import { payerCoverage } from "../../lib/deployment-payer.js"
import { r2KeyFromOurUrl } from "../../lib/storage.js"
import { supabase } from "../../lib/supabase.js"
import { NotPublishedError } from "./providers/types.js"

/**
 * TikTok does not allow an app to put its name or logo on a posted video, and
 * videos made on the free plan carry ours. So a free account does not post to
 * TikTok, and neither does a marked video made before its owner upgraded.
 */

const FREE_PLAN =
  "Posting to TikTok needs a paid plan: videos made on the free plan carry a Nodaro mark, which TikTok does not allow. Upgrade to post to TikTok."
const MARKED_PICTURE =
  "One of these pictures carries a Nodaro mark from the free plan, which TikTok does not allow. Make it again, then post it."
const MARKED_VIDEO =
  "This video, or one it was made from, carries a Nodaro mark from the free plan, which TikTok does not allow. Make it again from the start, then post it."

/** A job's file: `videos/<job id>.mp4`, `videos/<job id>-<what>.<ext>`, `images/<job id>.png`. */
const JOB_FILE_KEY = /^(videos|images)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=[.-])/i
/** The name `jobsSeenIn` gives a picture its job shows in full. */
const SHOWN = "shown"
/** Inputs a picture is seen through in the video. Elsewhere a picture is only a reference. */
const FRAME_FIELD = /^(shown|imageUrl|(start|first|end|last)FrameUrl)$/
/** Videos a model only looks at: they are not in what it makes. */
const REFERENCE_FIELD = /^referenceVideoUrls?$/
/** How far back a video's making is read, and how many jobs per step. */
const MAX_STEPS_BACK = 6
const MAX_JOBS_PER_STEP = 50

const unreadable = () => new NotPublishedError("Could not check your plan. Nothing was posted. Try again in a minute.")

async function isFreeAccount(userId: string): Promise<boolean> {
  // Where the instance pays for everyone, each person's own row says "free".
  if (payerCoverage()) return false
  const { data, error } = await supabase
    .from("profiles")
    .select("tier, subscription_tier, lifetime_topup_credits")
    .eq("id", userId)
    .maybeSingle()
  if (error) throw unreadable()
  const profile = data as { tier?: string | null; subscription_tier?: string | null; lifetime_topup_credits?: number | null } | null
  return resolveEffectiveTier({
    tier: profile?.tier ?? null,
    subscription_tier: profile?.subscription_tier ?? null,
    lifetime_topup_credits: profile?.lifetime_topup_credits ?? 0,
  }) === "free"
}

/** The job that made this file of ours, or null. */
function jobOfFile(url: string, field?: string): string | null {
  const stored = r2KeyFromOurUrl(url)
  if (!stored) return null
  let key = stored
  try {
    key = decodeURIComponent(stored)
  } catch {
    // Not percent-encoded: the key is as stored.
  }
  const match = JOB_FILE_KEY.exec(key)
  if (!match) return null
  const seen = match[1]!.toLowerCase() === "videos" || (field !== undefined && FRAME_FIELD.test(field))
  return seen ? match[2]!.toLowerCase() : null
}

/** The jobs whose pictures are seen in what this input makes. */
function jobsSeenIn(value: unknown, field?: string): string[] {
  if (field !== undefined && REFERENCE_FIELD.test(field)) return []
  if (typeof value === "string") {
    const jobId = jobOfFile(value, field)
    return jobId ? [jobId] : []
  }
  if (Array.isArray(value)) return value.flatMap((item) => jobsSeenIn(item, field))
  if (!value || typeof value !== "object") return []
  const { type, mediaType } = value as { type?: unknown; mediaType?: unknown }
  // A slideshow shows its `imageUrls` (another job only refers to them), and a
  // render shows each picture on its timeline.
  const shows = (key: string) =>
    (type === "slideshow" && key === "imageUrls") ||
    ((type === "image" || mediaType === "image") && (key === "src" || key === "url"))
  return Object.entries(value).flatMap(([key, item]) => jobsSeenIn(item, shows(key) ? SHOWN : key))
}

/**
 * Whether this video, or a video or frame it was made from, was made on the
 * free plan. Editing keeps the mark in the picture, so the new file's own job
 * is not enough.
 */
async function isMarked(firstJobs: readonly string[]): Promise<boolean> {
  const seen = new Set<string>()
  let jobIds = [...new Set(firstJobs)]
  for (let step = 0; step < MAX_STEPS_BACK && jobIds.length > 0; step += 1) {
    jobIds.forEach((id) => seen.add(id))
    const { data, error } = await supabase
      .from("jobs") // tenant-scope-ignore: the mark is on the file, whoever made it; only a yes or no leaves here
      .select("should_watermark, input_data")
      .in("id", jobIds)
    if (error) throw unreadable()
    const jobs = (data ?? []) as Array<{ should_watermark?: boolean | null; input_data?: unknown }>
    if (jobs.some((job) => job.should_watermark === true)) return true
    const sources = new Set(jobs.flatMap((job) => jobsSeenIn(job.input_data)))
    jobIds = [...sources].filter((id) => !seen.has(id)).slice(0, MAX_JOBS_PER_STEP)
  }
  return false
}

/**
 * Why this account may not post this video to TikTok, or null. Without a
 * `mediaUrl` only the account is judged; with `accountChecked` only the video.
 * Throws `NotPublishedError` when the answer cannot be read: a post is never
 * sent on a guess.
 */
export async function tiktokPlanProblem(input: {
  readonly userId: string
  readonly billingContext?: BillingContext
  readonly mediaUrl?: string
  /** A picture post's pictures, in place of a video. */
  readonly pictureUrls?: readonly string[]
  /** The account was judged when the post was scheduled, under the payer of that request. */
  readonly accountChecked?: boolean
}): Promise<string | null> {
  if (!hasCredits()) return null
  // A workspace or a deployment that pays never marks its videos.
  const personal = !input.accountChecked && (!input.billingContext || input.billingContext.payer === "user")
  if (personal && (await isFreeAccount(input.userId))) return FREE_PLAN
  const { pictureUrls = [] } = input
  if (pictureUrls.length > 0) {
    return (await isMarked(pictureUrls.flatMap((url) => jobsSeenIn(url, SHOWN)))) ? MARKED_PICTURE : null
  }
  if (input.mediaUrl && (await isMarked(jobsSeenIn(input.mediaUrl)))) return MARKED_VIDEO
  return null
}

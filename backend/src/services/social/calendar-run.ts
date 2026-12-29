import type { SocialCalendarAccount, SocialCalendarRunBody } from "@nodaro/render-rules"
import { DeterministicJobError } from "../../lib/deterministic-job-error.js"
import { socialCalendarExists } from "../../lib/social-calendar-column.js"
import { supabase } from "../../lib/supabase.js"
import { probeVideoOverlayBaseSource } from "../../providers/video/ffmpeg-utils.js"
import {
  calendarAction,
  calendarFile,
  calendarMoments,
  calendarNetwork,
  calendarPayload,
  draftReason,
  validTimeZone,
  type CalendarFile,
  type DraftReason,
  type UsualHour,
} from "./calendar-plan.js"
import { ownMediaRefs, scheduledPostProblem, thumbnailProblem, type ScheduledPostDraft } from "./schedule-post.js"

/**
 * One run of the Calendar step: a post for each chosen account, saved together.
 *
 * - A post waits as a draft unless the step schedules by itself and nothing
 *   about the post needs a person.
 * - The database puts the posts on the calendar in one step (social_calendar_place,
 *   migration 999018): it replaces the step's earlier posts that nobody touched,
 *   gives each post its account's next free moment, and saves nothing twice.
 */

export interface CalendarRunSource {
  readonly jobId: string
  readonly userId: string
  readonly workflowId: string | null
  readonly nodeId: string | null
  /** The run this job belongs to: a list of videos is many jobs of one run, which must not replace each other. */
  readonly runId: string
  /** When that run started. A newer run's posts are never replaced by an older one's. */
  readonly runAt: string
}

export interface CalendarRunPost {
  readonly accountId: string
  readonly name: string
  readonly platform: string
  readonly status: "draft" | "queued"
  readonly scheduledAt: string | null
  readonly file: "tall" | "wide" | "video" | "picture" | "text"
  readonly waits?: DraftReason | "needs-changes"
}

export interface CalendarRunResult {
  readonly version: 1
  readonly posts: readonly CalendarRunPost[]
  readonly skipped: ReadonlyArray<{ readonly accountId: string; readonly name: string; readonly reason: "gone" | "network" | "file" }>
}

interface AccountRow {
  readonly id: string
  readonly platform: string
  readonly display_name: string | null
  readonly platform_username: string | null
  readonly reconnect_needed: boolean | null
  readonly posting_hours: UsualHour[] | null
}

async function measured(url: string): Promise<CalendarFile> {
  const { width, height, sar } = await probeVideoOverlayBaseSource(url)
  return { type: "video", url, shape: height > width * sar ? "tall" : "wide" }
}

const nameOf = (account: AccountRow): string => account.display_name ?? account.platform_username ?? ""

async function accountsOf(userId: string, ids: readonly string[]): Promise<AccountRow[]> {
  const { data, error } = await supabase
    .from("social_connections")
    .select("id, platform, display_name, platform_username, reconnect_needed, posting_hours")
    .eq("user_id", userId)
    .in("id", [...ids])
  if (error) throw new Error(`social-calendar: could not read the accounts: ${error.message}`)
  return (data ?? []) as AccountRow[]
}

interface PlannedPost {
  readonly row: Omit<ScheduledPostDraft, "scheduled_at"> & { readonly slots: readonly string[] | null }
  readonly shown: Omit<CalendarRunPost, "status" | "scheduledAt">
}

async function planPost(body: SocialCalendarRunBody, asked: SocialCalendarAccount, account: AccountRow, file: CalendarFile | null, userId: string): Promise<PlannedPost> {
  const { platform } = account
  // Without the person's clock an hour would be a guess: a person looks first.
  const noClock = asked.when !== "now" && !body.timeZone ? ("no-clock" as const) : null
  const reason = body.mode === "auto" ? (draftReason(platform, body.text, account.reconnect_needed === true, asked.settings) ?? noClock) : null
  const media = file ? await ownMediaRefs(userId, [{ type: file.type, url: file.url }]) : []
  if (!Array.isArray(media)) throw new DeterministicJobError("A connected file is not in your library. Upload it first.")
  if (platform === "youtube" && (await thumbnailProblem(userId, asked.settings?.thumbnailUrl))) {
    throw new DeterministicJobError("The YouTube thumbnail is not in your library. Upload it first.")
  }
  const clock = { zone: validTimeZone(body.timeZone), now: Date.now() }
  const rowAs = (status: "draft" | "queued"): PlannedPost["row"] => ({
    connection_id: account.id,
    platform,
    action: calendarAction(platform, file),
    payload: calendarPayload(platform, body.text, asked.settings),
    media,
    slots: calendarMoments(asked.when, status === "queued", account.posting_hours, clock),
    status,
  })
  const wanted = rowAs(body.mode === "auto" && !reason ? "queued" : "draft")
  const problem = wanted.status === "queued" ? await scheduledPostProblem({ ...wanted, scheduled_at: wanted.slots?.[0] ?? null }, { userId }) : null
  if (problem && problem.status >= 500) throw new Error(problem.message)
  const waits = reason ?? (problem ? ("needs-changes" as const) : null)
  return {
    row: problem ? rowAs("draft") : wanted,
    shown: {
      accountId: account.id,
      name: nameOf(account),
      platform,
      file: file ? (file.type === "photo" ? "picture" : (file.shape ?? "video")) : "text",
      ...(waits ? { waits } : {}),
    },
  }
}

interface Placed {
  readonly outcome: "saved" | "stopped" | "superseded"
  readonly posts: ReadonlyArray<{ readonly connection_id: string | null; readonly scheduled_at: string | null; readonly status: string }>
}

async function place(source: CalendarRunSource, rows: ReadonlyArray<PlannedPost["row"]>): Promise<Placed> {
  const { data, error } = await supabase.rpc("social_calendar_place", {
    p_user_id: source.userId,
    p_job_id: source.jobId,
    p_workflow_id: source.workflowId,
    p_node_id: source.nodeId,
    p_run_id: source.runId,
    p_run_at: source.runAt,
    p_posts: rows,
  })
  if (error) throw new Error(`social-calendar: could not save the posts: ${error.message}`)
  return data as Placed
}

/** What the run put on the calendar, or null when its job was stopped before anything was saved. */
export async function runSocialCalendar(body: SocialCalendarRunBody, source: CalendarRunSource): Promise<CalendarRunResult | null> {
  if (!(await socialCalendarExists())) throw new DeterministicJobError("The calendar is not available yet. Please try again later.")

  const { userId } = source
  const [accounts, videos] = await Promise.all([accountsOf(userId, body.accounts.map((account) => account.id)), Promise.all(body.videos.map(measured))])
  const byId = new Map(accounts.map((account) => [account.id, account]))
  const files: CalendarFile[] = [...videos, ...(body.imageUrl ? [{ type: "photo" as const, url: body.imageUrl }] : [])]

  const skipped: Array<CalendarRunResult["skipped"][number]> = []
  const chosen = body.accounts.flatMap((asked) => {
    const account = byId.get(asked.id)
    const rules = account && calendarNetwork(account.platform)
    const file = rules ? calendarFile(rules, files, asked.shape) : null
    // A file was connected and this network takes none of its kind, or it needs one.
    const reason = !account ? ("gone" as const) : !rules ? ("network" as const) : !file && (files.length > 0 || !rules.textAlone) ? ("file" as const) : null
    if (!reason) return [{ asked, account: account!, file }]
    skipped.push({ accountId: asked.id, name: account ? nameOf(account) : "", reason })
    return []
  })
  if (chosen.length === 0) throw new DeterministicJobError("None of the chosen accounts can publish this. Check the accounts and what is connected.")

  const planned = await Promise.all(chosen.map(({ asked, account, file }) => planPost(body, asked, account, file, userId)))
  const placed = await place(source, planned.map(({ row }) => row))
  if (placed.outcome === "stopped") return null
  if (placed.outcome === "superseded") throw new DeterministicJobError("A newer run of this step is already on the calendar, so this one added nothing.")

  // As saved: a job run again reports the posts it made the first time.
  const posts = planned.flatMap(({ shown }) => {
    const saved = placed.posts.find((post) => post.connection_id === shown.accountId)
    if (!saved) return []
    const { waits, ...post } = shown
    const status = saved.status === "draft" ? ("draft" as const) : ("queued" as const)
    return [{ ...post, status, scheduledAt: saved.scheduled_at && new Date(saved.scheduled_at).toISOString(), ...(status === "draft" && waits ? { waits } : {}) }]
  })
  return { version: 1, posts, skipped }
}

/** The job was stopped after its posts were saved: take back those nobody touched. */
export async function withdrawSocialCalendar(jobId: string, userId: string): Promise<void> {
  const read = await supabase.from("scheduled_posts").select("id, created_at, updated_at").eq("user_id", userId).eq("group_id", jobId).in("status", ["draft", "queued"])
  if (read.error) throw new Error(`social-calendar: could not read the posts: ${read.error.message}`)
  const rows = (read.data ?? []) as Array<{ id: string; created_at: string; updated_at: string }>
  const results = await Promise.all(
    rows
      .filter((row) => row.created_at === row.updated_at)
      // Repeats what was read, so a post approved or claimed meanwhile stays.
      .map((row) => supabase.from("scheduled_posts").delete().eq("id", row.id).eq("updated_at", row.updated_at).in("status", ["draft", "queued"])),
  )
  const failed = results.find((result) => result.error)
  if (failed?.error) throw new Error(`social-calendar: could not take back a post: ${failed.error.message}`)
}

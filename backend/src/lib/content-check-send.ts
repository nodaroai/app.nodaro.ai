/**
 * The content check's request hook at a supplier's send point
 * (docs/design/content-check.md): what a send to a checked supplier calls
 * right before the request goes out.
 *
 * Every send states what it sends ({@link SupplierSendCheck}): the input
 * fields to check (its free texts, its input pictures, its input videos), or
 * that it is exempt and why. The check is built from the request that is
 * really about to go out, and the texts it answers are the texts that go out,
 * in the same fields. A block stops the send with
 * {@link ContentCheckBlockedError}: a final refusal the worker fails and
 * refunds, and never a reason to try another supplier.
 *
 * Inert unless a checker is registered: the first test asks the registry (no
 * I/O). Only when the request hook and the supplier's switch are on is the
 * job's row read for its owner, and the rest of the seam loaded.
 */
import { CONTENT_CHECK_BLOCK_REASON, getContentChecker, type ContentCheckItem, type ContentCheckSupplier } from "./content-check.js"
import { JobBlockedError } from "./job-policy.js"
import { getJobId, getJobUserId, throwIfJobCancelled } from "./job-cancellation.js"
import type { ReconcileOpts } from "../providers/provider.interface.js"

/**
 * A request the content check stopped before it was sent. A `JobBlockedError`
 * (final, so a worker fails the job and returns its credits, with a
 * policy-block hint naming the request), carrying the block's own sentence.
 */
export class ContentCheckBlockedError extends JobBlockedError {
  readonly contentCheckBlocked = true as const
  constructor(message: string) {
    super({ code: "job_blocked", policyId: CONTENT_CHECK_BLOCK_REASON, message })
    this.name = "ContentCheckBlockedError"
  }
}

/** Whether `err`, or anything on its `cause` chain, is a content-check block (across a lost prototype too). */
export function isContentCheckBlocked(err: unknown): boolean {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && cur !== null && typeof cur === "object"; depth++) {
    if ((cur as { contentCheckBlocked?: unknown }).contentCheckBlocked === true) return true
    cur = (cur as { cause?: unknown }).cause
  }
  return false
}

/**
 * A routed run's final error for a content-check block: the block itself
 * (final and refunded, with its own sentence), marked as a routed failure so
 * every lane that reads that marker ends the run instead of trying anything
 * else. Never counted toward a route's failure alert: the request's content is
 * not a fault of the route.
 */
export function routedContentCheckBlock(err: unknown): ContentCheckBlockedError & { readonly routedFailure: true } {
  const message = err instanceof Error ? err.message : String(err)
  return Object.assign(new ContentCheckBlockedError(message), { routedFailure: true as const })
}

/** The input fields a send checks, by key. A key that is absent, empty or of another type is skipped. */
export interface SendCheckFields {
  /** Free text: a string. */
  readonly texts?: readonly string[]
  /** An input picture: an address, or a list of them. */
  readonly images?: readonly string[]
  /** An input video: an address, or a list of them. */
  readonly videos?: readonly string[]
}

/**
 * What a send declares about its request: the fields to check, or that it is
 * exempt. The reason is public text: neutral, like "makes no picture".
 */
export type SupplierSendCheck =
  | { readonly check: SendCheckFields; readonly model?: string }
  | { readonly exempt: string }

/** The job a provider send names in its options (a routed video's or image's job), else null: the running job's context answers then. */
export function sendJobIdOf(reconcileOpts: ReconcileOpts | undefined): string | null {
  return reconcileOpts?.routeJob?.jobId ?? reconcileOpts?.imageRouteJob?.jobId ?? null
}

/** Who the send is for, where the send point knows. */
export interface SendCheckContext {
  /** The job the send is for. Absent: the running job's (its context), else none. */
  readonly jobId?: string | null
  readonly jobType?: string | null
  readonly model?: string | null
  /** What the send makes, where the send point knows; else its model's kind in the catalog. An answered text is fitted and guarded as that kind's prompts are. */
  readonly kind?: "image" | "video" | "audio" | null
}

/** One text item's place in the request: the field it came from. */
interface TextSlot {
  readonly key: string
}

const isUrl = (v: unknown): v is string => typeof v === "string" && /^https?:\/\//i.test(v.trim())

/** The items a declaration reads from `input`, and where each text goes back. Addresses are listed once. */
export function sendCheckItems(input: Readonly<Record<string, unknown>>, fields: SendCheckFields): { items: ContentCheckItem[]; slots: TextSlot[] } {
  const items: ContentCheckItem[] = []
  const slots: TextSlot[] = []
  for (const key of fields.texts ?? []) {
    const text = input[key]
    if (typeof text !== "string" || text.trim() === "") continue
    items.push({ kind: "text", role: key, text })
    slots.push({ key })
  }
  const seen = new Set<string>()
  const addresses = (kind: "image" | "video", keys: readonly string[] | undefined) => {
    for (const key of keys ?? []) {
      const value = input[key]
      for (const url of Array.isArray(value) ? value : [value]) {
        if (!isUrl(url) || seen.has(url)) continue
        seen.add(url)
        items.push({ kind, role: key, url })
      }
    }
  }
  addresses("image", fields.images)
  addresses("video", fields.videos)
  return { items, slots }
}

/** The job's owner and type: the running job's context first, else its row. Null when neither is known. */
async function jobIdentity(jobId: string | null, known: { jobType?: string | null }): Promise<{ userId: string | null; jobType: string | null }> {
  const contextUser = jobId !== null && getJobId() === jobId ? getJobUserId() ?? null : null
  if (!jobId || (contextUser && known.jobType)) return { userId: contextUser, jobType: known.jobType ?? null }
  try {
    const { supabase } = await import("./supabase.js")
    // trash-read: the job a send is for, deleted or not.
    const { data } = await supabase.from("jobs").select("user_id, job_type").eq("id", jobId).maybeSingle()
    const row = (data as { user_id?: unknown; job_type?: unknown } | null) ?? null
    return {
      userId: contextUser ?? (typeof row?.user_id === "string" ? row.user_id : null),
      jobType: known.jobType ?? (typeof row?.job_type === "string" ? row.job_type : null),
    }
  } catch {
    return { userId: contextUser, jobType: known.jobType ?? null }
  }
}

/**
 * Checks a request about to be sent to `supplier` and answers the request to
 * send: `input` itself when nothing changes (exempt, the check off, or the
 * same texts), else a copy with the answered texts in their own fields, each
 * fitted to the send as its own text is. Throws
 * {@link ContentCheckBlockedError} when the check blocks the request, and the
 * content guard's `JobBlockedError` when it refuses the answered texts.
 * Every items-and-texts send point (the supplier clients, the alternate
 * route's checked send) runs through here.
 */
export async function checkSupplierSend<T extends Record<string, unknown>>(
  supplier: ContentCheckSupplier,
  input: T,
  declared: SupplierSendCheck,
  context: SendCheckContext = {},
): Promise<T> {
  if ("exempt" in declared || !getContentChecker()) return input
  const { contentCheckActive, checkSupplierRequest } = await import("./content-check-run.js")
  if (!(await contentCheckActive("request", supplier))) return input
  const { items, slots } = sendCheckItems(input, declared.check)
  if (items.length === 0) return input
  const jobId = context.jobId ?? getJobId() ?? null
  const { userId, jobType } = await jobIdentity(jobId, { jobType: context.jobType ?? null })
  const outcome = await checkSupplierRequest({
    supplier,
    jobId,
    userId,
    model: declared.model ?? context.model ?? null,
    jobType,
    items,
    kind: context.kind ?? null,
    textFields: slots.map((slot) => slot.key),
  })
  if (outcome.block) throw new ContentCheckBlockedError(outcome.block.message)
  // A job that ended while its request was checked is not sent.
  await throwIfJobCancelled()
  let sent: T = input
  slots.forEach((slot, i) => {
    const text = outcome.texts[i]
    if (typeof text === "string" && text !== input[slot.key]) sent = { ...sent, [slot.key]: text }
  })
  return sent
}

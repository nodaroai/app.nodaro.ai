/**
 * The content check's result hook (docs/design/content-check.md): what the
 * completion funnel (`markJobCompletedDetailed`, workers/shared.ts) asks before
 * a job's result is published, ahead of the job-policy gate.
 *
 * It looks at a result only of a job whose request was checked: one row of
 * the request hook in `content_checks` for this install, read by job id (the
 * table's job index), names the supplier, model and job type the result is
 * checked under. A job whose request no supplier's check saw is not looked
 * at, and neither is a result with no picture or video in it. Only the
 * suppliers whose results are checked count (`CONTENT_CHECK_RESULT_SUPPLIERS`):
 * the default provider's request checks (`kie`, decided 2026-12-10) are never
 * read here, so a result of the default provider is never checked, blocked,
 * kept or refunded by the check. A job whose
 * request this process checked but whose record is missing (its write failed)
 * is logged.
 *
 * What it looks at: each picture the job stored (every variant of a set), or
 * its video. Never a thumbnail in a picture's place.
 *
 * A 3D model (decided 2026-12-27) is not something a checker can open, and it
 * is never handed one as if it were a picture. A model result is named as one
 * (`resultIsModel3d`): the check does not answer for it, says so in the log
 * for a job whose request it did check, and the completion goes on to the
 * job-policy gate, whose context states `mediaKind: "model3d"`, so the rule a
 * deployment registered there allows, holds or blocks it knowing what it is.
 *
 * A pass, a would-block, a would-rewrite or a skip lets the completion go on.
 * A block fails the job as the job-policy gate's own block does: the files it
 * stored are deleted (`applyContentCheckResultBlock`, lib/job-policy-gate.ts).
 * Its credits are given back, unless the block keeps its charge (decided
 * 2026-12-09: `enforce`, a deployment with credits, the check's own answer):
 * then it is settled as its completion would have been, from the completion's
 * own funnel and settlement inputs (`ResultCheckContext`), never above that.
 *
 * Inert unless a checker is registered and the result hook is on: the first
 * test asks the registry (no I/O), and the funnel imports this module only
 * past it. Never throws: a failure of its own (the lookup included) lets the
 * completion go on, logged; a checker that fails is the run's to decide.
 */
import { CONTENT_CHECK_RESULT_SUPPLIERS, getContentChecker, isResultCheckedSupplier, type ContentCheckItem, type ContentCheckResultSupplier } from "./content-check.js"
import type { HeldCommitReplay } from "./job-policy.js"
import type { FinalizedSettle } from "./finalized-settle.js"

/** What a completion does after the result hook. */
export type ContentCheckResultOutcome = "continue" | "blocked"

/**
 * What the completion knows that a kept charge is settled with: which funnel
 * completes the job (`finalize` carries the settlement inputs of its own
 * commit) and those inputs. A direct completion carries none.
 */
export interface ResultCheckContext {
  readonly funnel?: "finalize" | "direct"
  readonly commitReplay?: HeldCommitReplay
  /** The completion funnel's own step-5 settle (handed in: this module never imports the funnel). Absent: nothing is kept. */
  readonly settle?: FinalizedSettle
}

const isUrl = (v: unknown): v is string => typeof v === "string" && /^https?:\/\//i.test(v.trim())

/**
 * The items a completion's output shows: its video, else each picture it
 * stored (`imageUrls`, the set's every variant, else the one `imageUrl`).
 * Empty for an output with neither (sound, text, data).
 */
export function resultCheckItems(outputData: unknown): ContentCheckItem[] {
  if (!outputData || typeof outputData !== "object") return []
  const output = outputData as Record<string, unknown>
  if (isUrl(output.videoUrl)) return [{ kind: "video", role: "videoUrl", url: output.videoUrl }]
  const set = Array.isArray(output.imageUrls) ? output.imageUrls.filter(isUrl) : []
  const pictures = set.length > 0 ? set : isUrl(output.imageUrl) ? [output.imageUrl] : []
  return [...new Set(pictures)].map((url, i) => ({ kind: "image" as const, role: set.length > 0 ? `imageUrls.${i}` : "imageUrl", url }))
}

/** Whether a completion's output is a 3D model: it names the model's file on one of its two link fields (`Model3dJobOutput`). */
export function resultIsModel3d(outputData: unknown): boolean {
  if (!outputData || typeof outputData !== "object") return false
  const output = outputData as Record<string, unknown>
  return isUrl(output.modelUrl) || isUrl(output.modelArchiveUrl)
}

/** What the job's checked request recorded: the supplier, model, type and owner its result is checked under. */
interface CheckedRequest {
  readonly supplier: ContentCheckResultSupplier
  readonly model: string | null
  readonly jobType: string | null
  readonly userId: string | null
}

interface RequestRowFilter {
  eq(column: string, value: string): RequestRowFilter
  in(column: "supplier", values: readonly string[]): RequestRowFilter
  limit(n: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>
}
interface RequestRowTable {
  select(columns: string): RequestRowFilter
}

/** How many of a job's result rows one read takes (one answered check is enough to stand). */
const RESULT_ROWS_READ = 20

/**
 * The job's request-hook row in this install; "none" when there is none,
 * "unreadable" when it cannot be read (logged), "checked" when its result was
 * checked already and that check answered without blocking (a completion
 * delivered again is not checked again). A result whose earlier check blocked,
 * or could not answer, is checked again: a block that did not land is applied
 * by the next one.
 */
async function checkedRequestOf(jobId: string): Promise<CheckedRequest | "none" | "unreadable" | "checked"> {
  const [{ supabase }, { getRuntimeEnv }] = await Promise.all([import("./supabase.js"), import("./runtime-env.js")])
  const table = supabase.from("content_checks" as "assets") as unknown as RequestRowTable
  const rowsOf = (hook: "request" | "result", columns: string) =>
    table.select(columns).eq("job_id", jobId).eq("hook", hook).eq("runtime_env", getRuntimeEnv())
  // Only a request check of a supplier whose results are checked: the default provider's
  // (`kie`, never result-checked) is never the row that stands for the job's request.
  const { data, error } = await rowsOf("request", "supplier, model, job_type, user_id").in("supplier", CONTENT_CHECK_RESULT_SUPPLIERS).limit(1)
  if (error) {
    console.warn(`[content-check] the result check of job ${jobId} could not read its request's check: ${error.message}`)
    return "unreadable"
  }
  const row = (data?.[0] as { supplier?: unknown; model?: unknown; job_type?: unknown; user_id?: unknown } | undefined) ?? null
  if (!row || !isResultCheckedSupplier(row.supplier)) return "none"
  // Unreadable earlier results: the check runs (a second record is the lesser fault).
  const earlier = await rowsOf("result", "decision, check_error").limit(RESULT_ROWS_READ)
  const results = (earlier.error ? [] : (earlier.data ?? [])) as Array<{ decision?: unknown; check_error?: unknown }>
  if (results.length > 0 && results.every((r) => r.decision !== "blocked" && r.check_error == null)) return "checked"
  return {
    supplier: row.supplier,
    model: typeof row.model === "string" ? row.model : null,
    jobType: typeof row.job_type === "string" ? row.job_type : null,
    userId: typeof row.user_id === "string" ? row.user_id : null,
  }
}

/**
 * The result hook for a completion about to publish `fields` (the stamped
 * completion columns, `output_data` among them). "blocked" when the check
 * blocked the result and the job was failed for it; "continue" otherwise.
 */
export async function checkJobResult(jobId: string, fields: Record<string, unknown>, ctx: ResultCheckContext = {}): Promise<ContentCheckResultOutcome> {
  if (!getContentChecker()) return "continue"
  try {
    const { contentCheckActive, runContentCheck, requestCheckedHere } = await import("./content-check-run.js")
    if (!(await contentCheckActive("result"))) return "continue"
    const items = resultCheckItems(fields.output_data)
    const model3d = resultIsModel3d(fields.output_data)
    if (items.length === 0 && !model3d) return "continue"
    const request = await checkedRequestOf(jobId)
    if (items.length === 0) {
      // A 3D model and nothing the check can open. Said only where the check would have answered for the result.
      if (typeof request === "object") {
        console.error(`[content-check] job ${jobId}: its result is a 3D model, which the content check cannot open; it is not checked, and the deployment's result policy decides on it (mediaKind "model3d")`)
      }
      return "continue"
    }
    if (request === "none" && requestCheckedHere(jobId)) {
      console.error(`[content-check] job ${jobId}: its request was checked in this process, but no record of that check was found; its result is not checked`)
    }
    if (request === "none" || request === "unreadable" || request === "checked") return "continue"
    const outcome = await runContentCheck({ hook: "result", jobId, ...request, items })
    if (!outcome.block) return "continue"
    const { applyContentCheckResultBlock } = await import("./job-policy-gate.js")
    return (await applyContentCheckResultBlock(jobId, fields, outcome.block, { ...ctx, checkId: outcome.checkId })) === "blocked" ? "blocked" : "continue"
  } catch (err) {
    // A cancel or stop surfacing here: the completion's own CAS meets the ended row.
    console.error(`[content-check] the result check of job ${jobId} did not run: ${err instanceof Error ? err.message : String(err)}`)
    return "continue"
  }
}

/**
 * The routes that answer with their result itself: they do the work while the
 * request is open, and keep its result as their job's output.
 *
 * A repeat of such a call (the server has seen its `Idempotency-Key`) is
 * answered like a repeat of any other: `{ jobId, deduped: true }`, the job the
 * first copy started. Its caller asked for the result, so the client core
 * reads that job until the result is there and answers with it, in the shape
 * the route itself answers in ({@link repeatOf}).
 *
 * The platform holds the list, and each shape, to its routes
 * (`backend/src/__tests__/sdk-idempotent-routes.test.ts` and
 * `backend/src/__tests__/sdk-result-routes.test.ts`).
 */
import { JobFailedError, JobHeldError } from "./errors.js"
import { fieldsOf } from "./idempotency.js"
import type { JobStatus } from "./resources/jobs.js"
import { routeMatcher } from "./route-match.js"

type Fields = Readonly<Record<string, unknown>>

export interface ResultRoute {
  /** The route's answer, from the output its job keeps. Absent where the two have the same fields. */
  readonly answer?: (output: Fields) => Fields
  /** The requests it queues instead: one is answered with its job's id, as on any other route, and so is its repeat. */
  readonly queued?: (body: Fields) => boolean
}

const SAME_FIELDS: ResultRoute = {}
const PICKERS: ResultRoute = { answer: ({ json }) => ({ pickerJson: json }) }
const SCRAPE: ResultRoute = { queued: (body) => body.respondAsync === true }

export const RESULT_ROUTES: Readonly<Record<string, ResultRoute>> = Object.freeze({
  "POST /v1/3d-title/generate": SAME_FIELDS,
  "POST /v1/after-effects/generate": SAME_FIELDS,
  "POST /v1/ai-writer/generate": SAME_FIELDS,
  "POST /v1/describe-to-picker": PICKERS,
  "POST /v1/image-critic": SAME_FIELDS,
  "POST /v1/image-overlay/suggest-placement": SAME_FIELDS,
  "POST /v1/image-to-text/describe": SAME_FIELDS,
  "POST /v1/llm-chat/generate": SAME_FIELDS,
  "POST /v1/llm-suggest-description": SAME_FIELDS,
  "POST /v1/llm/structured": {
    answer: ({ inputTokens, outputTokens, ...rest }) => ({ ...rest, usage: { inputTokens, outputTokens } }),
  },
  "POST /v1/lottie-overlay/generate": SAME_FIELDS,
  "POST /v1/meta-ads-scrape": SCRAPE,
  "POST /v1/motion-graphics/generate": { queued: (body) => body.engine === "lottie" },
  "POST /v1/prompt-helper/wizard": SAME_FIELDS,
  "POST /v1/qa-check": SAME_FIELDS,
  "POST /v1/scene-graph/generate": SAME_FIELDS,
  "POST /v1/social/publish": { answer: (output) => ({ success: true, ...output }) },
  "POST /v1/suno/style-boost": SAME_FIELDS,
  "POST /v1/suno/voice/generate": SAME_FIELDS,
  "POST /v1/telegram-channel/fetch": {
    answer: ({ json, listResults: _listResults, ...rest }) => ({ ...rest, posts: json }),
  },
  "POST /v1/text-to-picker": PICKERS,
  "POST /v1/web-scrape": SCRAPE,
})

/** The wait between two reads of a repeat's job. */
export const RESULT_READ_WAIT_MS = 2_000

/** What `GET /v1/jobs/:id/status` says of a job, as far as a repeat reads it. */
export interface JobState {
  readonly status: JobStatus
  readonly output_data?: unknown
  readonly error_message?: string | null
}

/** A repeat of a call that answers with its result. */
export interface Repeat {
  /** The job the first copy started. */
  readonly jobId: string
  /** The call's answer from a read of that job; undefined while there is none yet. Throws once the job will give none. */
  readonly answerFrom: (job: JobState) => Fields | undefined
}

const routes = Object.entries(RESULT_ROUTES).map(([route, shape]) => ({ matches: routeMatcher([route]), shape }))

/**
 * The repeat `answer` tells of, on a route that answers with its result.
 * Undefined for any other route, a request the route queues, and any answer
 * but the bare `{ jobId, deduped: true }`: one with more in it already is the
 * result.
 */
export function repeatOf(method: string, path: string, body: unknown, answer: unknown): Repeat | undefined {
  const { jobId, deduped, ...more } = fieldsOf(answer)
  if (deduped !== true || typeof jobId !== "string" || Object.keys(more).length > 0) return undefined
  const shape = routes.find((route) => route.matches(method, path))?.shape
  if (!shape || shape.queued?.(fieldsOf(body))) return undefined
  return { jobId, answerFrom: (job) => answerFrom(jobId, shape, job) }
}

/**
 * A route records what came of the work first and ends its job after that,
 * and a job it could not settle stays open with its result on it. So a result
 * that is there counts whatever the status says, and so does a failure (the
 * `error` a route keeps in place of a result).
 */
function answerFrom(jobId: string, shape: ResultRoute, job: JobState): Fields | undefined {
  const { status } = job
  if (status === "pending_review") throw new JobHeldError("The job of this request is awaiting review", jobId)
  const output = fieldsOf(job.output_data)
  const failure = status !== "completed" && typeof output.error === "string" ? output.error : undefined
  if (status === "failed" || status === "cancelled" || failure !== undefined) {
    const message = job.error_message ?? failure ?? `The job of this request ${status === "cancelled" ? "was cancelled" : "failed"}`
    throw new JobFailedError(message, jobId, status === "cancelled" ? "cancelled" : "failed")
  }
  if (Object.keys(output).length > 0) return { ...(shape.answer?.(output) ?? output), jobId, deduped: true }
  return status === "completed" ? { jobId, deduped: true } : undefined
}

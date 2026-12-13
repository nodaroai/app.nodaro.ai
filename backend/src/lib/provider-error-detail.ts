/**
 * The single write-side chokepoint for `jobs.error_detail` (migration 367,
 * spec 2026-09-01-app-reports-triage-design.md §6.1-6.2).
 *
 * A provider's raw error is diagnostic gold (the KIE failCode/failMsg, the
 * echoed field name of a rejected parameter) and a leak hazard (KIE echoes
 * request URLs, result JSON carries output media URLs, moderation messages
 * quote the prompt). This helper keeps the text and the URL HOST — the host
 * is the signal (R2 vs CDN vs provider) — and drops everything after it,
 * strips bearer/secret query values, then caps the length. Every writer of
 * error_detail MUST go through here; a writer that stores raw text is a bug.
 *
 * Deliberately light (no KieError import, only dependency-free modules): it is
 * called from the worker, the reconcile writers and the plugin toolkit, and
 * duck-types the `{ internalDetails: string }` shape that KieError carries.
 */
import { ERROR_DETAIL_MAX } from "./error-detail-max.js"
import { adminOnlyDetail } from "./admin-only-detail.js"
import { isProgramFailureText, stackHeadOf } from "./network-errors.js"
import { engineFailureWords, pluginEngineFailureIn } from "./plugin-engine-failure.js"

export { ERROR_DETAIL_MAX }

const URL_RE = /https?:\/\/[^\s"'<>]+/gi
const BEARER_RE = /\bbearer\s+[A-Za-z0-9._~+/=-]+/gi
const SECRET_QUERY_RE = /([?&](?:(?:x-amz-|x-goog-)?signature|sig|token|access_token|api_key|apikey|key)=)[^&\s"'<>]+/gi

/**
 * The redaction alone — each link cut to its host, bearer tokens and secret
 * query values replaced — with no whitespace folding and no length cap. For a
 * writer that builds a longer detail before it reaches the column (the ffmpeg
 * failure detail, `providers/video/ffmpeg-failure-detail.ts`); the column's
 * own writer still runs {@link redactProviderDetail} over it.
 */
export function redactDetailText(raw: string): string {
  let s = raw.replace(URL_RE, (u) => {
    try {
      return `${new URL(u).host}/…`
    } catch {
      return "<url>"
    }
  })
  s = s.replace(BEARER_RE, "Bearer <redacted>")
  return s.replace(SECRET_QUERY_RE, "$1<redacted>")
}

export function redactProviderDetail(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null
  let s = redactDetailText(raw)
  s = s.replace(/\s+/g, " ").trim()
  if (s.length === 0) return null
  return s.length > ERROR_DETAIL_MAX ? s.slice(0, ERROR_DETAIL_MAX) : s
}

/** The redacted detail for a thrown error, or null when the error carries no
 *  provider text (a plain Error, a string, undefined). Read from the first
 *  error on the `cause` chain that carries one, so a caller that wraps a
 *  provider error does not lose its detail.
 *
 *  An error with no such text whose message is the JavaScript engine's own
 *  (`isProgramFailureText`: a bug of ours, which the person reads as a plain
 *  sentence) answers its name, message and first stack lines instead, marked
 *  as kept for admins (`adminOnlyDetail`): where it was thrown, for the people
 *  who fix it, never for the job's owner.
 *
 *  A failure thrown out of a private plugin's ENGINE function
 *  (lib/plugin-engine-failure.ts: a built-in step called the engine in its own
 *  job) is the engine's own, written for operators: its detail is marked as
 *  kept for admins too, whichever link of the chain carries it, and an engine
 *  error with no `internalDetails` answers its own name and message that way,
 *  so admins still read what the engine said. */
export function providerDetailOf(err: unknown): string | null {
  const engineFailure = pluginEngineFailureIn(err)
  let cur: unknown = err
  for (let depth = 0; cur && typeof cur === "object" && depth < 8; depth++) {
    const details = (cur as { internalDetails?: unknown }).internalDetails
    if (typeof details === "string") {
      const redacted = redactProviderDetail(details)
      return engineFailure ? adminOnlyDetail(redacted) : redacted
    }
    cur = (cur as { cause?: unknown }).cause
  }
  if (engineFailure) {
    const words = engineFailureWords(engineFailure)
    if (words !== null) return adminOnlyDetail(redactProviderDetail(words))
  }
  return programFailureDetailOf(err)
}

/** {@link providerDetailOf}'s answer for an engine error of ours: its name, message and first stack lines, marked as kept for admins. Null for any other value. */
function programFailureDetailOf(err: unknown): string | null {
  if (!(err instanceof Error) || !isProgramFailureText(err.message)) return null
  const head = `${err.name}: ${err.message}`
  const stack = stackHeadOf(err)
  // A stack's first line is already the name and message.
  const text = stack === undefined ? head : stack.startsWith(head) ? stack : `${head} | ${stack}`
  return adminOnlyDetail(redactProviderDetail(text))
}

/**
 * One line, at failure time, from a path that otherwise says nothing.
 *
 * WHY THIS EXISTS (spec §11.3, log pull 2026-09-02): nine G1 rows — six from a
 * single ~7-minute burst, one user, all gpt-image-2 — produced NO log line at
 * all while the same deployment logged other traffic in the window.
 * `lib/reconcile/kie.ts` had zero `console.*` calls, and `bump-attempts.ts`
 * logged only at exhaustion, so a job the cron failed left no trace anywhere
 * and the raw provider text was unrecoverable even from historical logs.
 *
 * ONE line on purpose: Railway log filters match single lines, so an
 * id-filtered search must surface the actual error rather than a bare prefix
 * (same rationale as workers/video-worker.ts's single-line failure log).
 * Redaction happens HERE so no call site can forget it; it is idempotent on
 * text a writer already passed through `redactProviderDetail`/`providerDetailOf`.
 */
export function logProviderFailure(
  scope: string,
  jobId: string,
  userMessage: string,
  detail: string | null | undefined,
): void {
  const redacted = redactProviderDetail(detail) ?? "<none>"
  console.error(
    `[${scope}] job ${jobId} failed: ${userMessage.slice(0, 200)} | provider: ${redacted}`,
  )
}

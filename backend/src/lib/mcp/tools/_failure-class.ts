/**
 * Which class of failure a stored error text describes. Pure and
 * dependency-free, so a reader that only needs the class (the analytics
 * warehouse) does not load the tools that also word it (diagnose.ts).
 */

export type FailureClass =
  | "content_policy"
  | "validation"
  | "rate_limited"
  | "timeout"
  | "post_processing"
  | "provider_error"
  | "unknown"

/**
 * Best-effort, heuristic classification of a failure from its persisted error
 * string. The worker stores the raw `error.message` (not the error type), so a
 * post-delivery failure is recognized only by message keywords — treat the
 * class as a hint, not a guarantee. Post-processing keywords are checked
 * before validation on purpose: "ffmpeg failed: invalid codec" is a
 * post-processing failure even though it contains "invalid".
 */
export function failureClassOf(message: string | null | undefined): FailureClass {
  const m = (message ?? "").toLowerCase().trim()
  if (!m) return "unknown"
  if (/moderat|nsfw|safety|sensitive|content policy|flagged|prohibited|copyright/.test(m))
    return "content_policy"
  if (
    /rate.?limit|too many requests|\b429\b|quota|insufficient.*(balance|credit)|out of credit/.test(
      m,
    )
  )
    return "rate_limited"
  if (/timed out|timeout|etimedout|econnreset|econnrefused|socket hang|network/.test(m))
    return "timeout"
  if (/ffmpeg|transcode|watermark|\br2\b|\bmux\b|stitch|re-?encode|post-?process|upload|concat/.test(m))
    return "post_processing"
  if (/\b(invalid|required|missing|unsupported|must be|bad request|validation|not allowed)\b|\b400\b/.test(m))
    return "validation"
  return "provider_error"
}

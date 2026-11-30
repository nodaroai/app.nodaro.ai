import { failureClassOf } from "../../../lib/mcp/tools/_failure-class.js"
import { isContentRejection, isPlatformCapacityOutage } from "../../../lib/mcp/tools/_job-error.js"

/**
 * Which kind of failure a failed run was. Worked out from the stored error
 * text, which stays in the app database: the warehouse holds only the kind.
 */
export const FAILURE_KINDS = [
  "content_policy",
  "platform_capacity",
  "validation",
  "rate_limited",
  "timeout",
  "post_processing",
  "provider_error",
  "unknown",
] as const

export type FailureKind = (typeof FAILURE_KINDS)[number]

/** Null for a run that did not fail. */
export function failureKindOf(status: unknown, errorMessage: unknown): FailureKind | null {
  if (status !== "failed") return null
  const text = typeof errorMessage === "string" ? errorMessage : null
  if (isContentRejection(text)) return "content_policy"
  if (isPlatformCapacityOutage(text)) return "platform_capacity"
  return failureClassOf(text)
}

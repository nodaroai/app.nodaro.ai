/**
 * What kind of failure ended a run: one neutral class, read off the thrown
 * error.
 *
 * A provider client marks its errors with `failureClass` where it builds them
 * (providers/kie/client.ts `createSanitizedError`), from what it knows at that
 * moment: the provider's status, its words, whether a task existed. This
 * module adds what the platform itself knows (a cancel, a stop, a step after
 * delivery, the payer's credits or a policy, a deterministic refusal of our
 * own) and reads the rest from the error, so no caller re-derives a class from
 * a message.
 *
 * Only "provider" is a fault of the provider's own: a task it failed for no
 * reason of the content or the request, a 5xx, a rate limit, its account's
 * balance or key, media it could not load, a refusal with no reason given.
 * Everything not marked reads "unknown": an unclassified error is never
 * counted against a provider.
 */
import { JobCancelledError, JobStopRequestedError } from "./job-cancellation.js"
import { isDrainAbortError } from "./worker-drain.js"
import { isPostProcessingError } from "./post-processing-error.js"
import { isDeterministicJobError } from "./deterministic-job-error.js"
import { creditsHintOf, inputUnusableHintOf, jobBlockHintOf, queueTimeoutHintOf } from "./safety-block.js"

export const RUN_FAILURE_CLASSES = [
  /** Refused for what it would make or was given (a content-policy block). */
  "content",
  /** The request as sent cannot run (a setting, a size, a length, an input refused). */
  "request",
  /** The payer's credits, a policy block, or a wait of ours for a slot. */
  "payer",
  /** Cancelled, stopped, or handed back by a worker shutting down. */
  "stopped",
  /** The provider delivered; a step of ours after it failed. */
  "after-delivery",
  /** The provider's own fault. The only class reported to a route service. */
  "provider",
  /** Nothing to say yet: a create answer lost, a task that may still be running. */
  "in-provider",
  /** Not classified. */
  "unknown",
] as const

export type RunFailureClass = (typeof RUN_FAILURE_CLASSES)[number]

const CLASSES: ReadonlySet<string> = new Set(RUN_FAILURE_CLASSES)

/** The own property a thrown error carries its class in (on it or on its `cause` chain). */
export const FAILURE_CLASS_PROPERTY = "failureClass"

/** The class of a failure's thrown value. Pure; never throws. */
export function runFailureClassOf(err: unknown): RunFailureClass {
  try {
    if (err instanceof JobCancelledError || err instanceof JobStopRequestedError || isDrainAbortError(err)) return "stopped"
    if (isPostProcessingError(err)) return "after-delivery"
    if (chainHas(err, (e) => e.contentPolicy === true)) return "content"
    if (creditsHintOf(err) || queueTimeoutHintOf(err) || jobBlockHintOf(err)) return "payer"
    // A provider call that failed in the network (`ProviderTransportError`,
    // by its mark) is never the request's fault, though a send that may have
    // reached the provider is deterministic (not run again): its own class
    // ("in-provider" for that send) or nothing to say.
    if (chainHas(err, (e) => e.providerTransport === true)) return markedClassOf(err) ?? "unknown"
    if (
      isDeterministicJobError(err) ||
      inputUnusableHintOf(err) ||
      chainHas(err, (e) => e.requestRefused === true || e.inputVideoRefused === true || e.inputImageRefused === true)
    ) return "request"
    return markedClassOf(err) ?? "unknown"
  } catch {
    return "unknown"
  }
}

/** The first valid class an error (or its cause chain) carries. */
function markedClassOf(err: unknown): RunFailureClass | undefined {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    const cls = (cur as Record<string, unknown>)[FAILURE_CLASS_PROPERTY]
    if (typeof cls === "string" && CLASSES.has(cls)) return cls as RunFailureClass
    cur = (cur as { cause?: unknown }).cause
  }
  return undefined
}

function chainHas(err: unknown, test: (e: Record<string, unknown>) => boolean): boolean {
  let cur: unknown = err
  for (let depth = 0; depth < 8 && typeof cur === "object" && cur !== null; depth++) {
    if (test(cur as Record<string, unknown>)) return true
    cur = (cur as { cause?: unknown }).cause
  }
  return false
}

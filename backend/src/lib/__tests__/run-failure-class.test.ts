import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { KIE_API_KEY: "test-key", NODE_ENV: "test" },
  hasCredits: () => true,
}))

import { createSanitizedError, createUpstreamFailureError } from "../../providers/kie/client.js"
import { runFailureClassOf, RUN_FAILURE_CLASSES, type RunFailureClass } from "../run-failure-class.js"
import { PostProcessingError } from "../post-processing-error.js"
import { DeterministicJobError } from "../deterministic-job-error.js"
import { JobCancelledError, JobStopRequestedError } from "../job-cancellation.js"

/**
 * The class each failure reads as. The messages are the provider's own words
 * already used by the client's tests (providers/kie/__tests__/client*.test.ts),
 * built through the same two constructors every throw site uses. Only
 * "provider" is ever reported to a route service (lib/platform-run-watch.ts).
 */
const TABLE: ReadonlyArray<[string, () => unknown, RunFailureClass]> = [
  // A task the provider failed, naming no fault of the content or the request.
  ["a failed task, generic words, 500", () => createUpstreamFailureError("task failed: [500] Generation failed. Please try again later.", "Generation", { upstreamStatus: 500 }), "provider"],
  ["a failed task, unmapped words", () => createSanitizedError("some unmapped provider complaint", "Generation", true), "provider"],
  ["a failed task, file processing 500", () => createSanitizedError("task failed: [500] File processing failed", "Generation", true), "provider"],
  ["a refusal with no reason (4xx, catch-all words)", () => createSanitizedError("task failed: [500] Generation failed. Please try again later.", "Generation", true, false, { upstreamStatus: 400 }), "provider"],
  ["the provider could not load the media", () => createSanitizedError("task failed: [400] upload failed", "Generation", true, false, { upstreamStatus: 400 }), "provider"],
  ["the provider's own task timeout (524 on the task)", () => createUpstreamFailureError("task failed: gateway timeout", "Generation", { taskCode: 524 }), "provider"],
  ["a create call answered 5xx", () => createSanitizedError("createTask failed: 503 - Service Unavailable", "Generation", false, false, { upstreamStatus: 503 }), "provider"],
  ["a rate limit", () => createSanitizedError("createTask failed: 429 - rate limit reached", "Generation", false, false, { upstreamStatus: 429 }), "provider"],
  ["the provider account's balance", () => createSanitizedError("Insufficient balance for this request", "Generation"), "provider"],
  ["the provider key", () => createSanitizedError("api_key invalid", "Generation"), "provider"],
  // The content.
  ["a copyright refusal", () => createUpstreamFailureError("task failed: The content may be related to copyright restrictions", "Generation"), "content"],
  ["a safety refusal", () => createUpstreamFailureError("task failed: [400] The generated images appear to be unsafe. Try modifying the prompts.", "Generation"), "content"],
  ["a weak content signal", () => createSanitizedError("Your input was rejected. Please try again.", "Generation", true), "content"],
  // The request.
  ["an aspect ratio refused", () => createSanitizedError("task failed: [400] Invalid aspect_ratio value: 3:2", "Generation", true, false, { upstreamStatus: "400" }), "request"],
  ["a setting refused (400)", () => createSanitizedError("task failed: [400] Invalid duration", "Generation", true, false, { upstreamStatus: 400 }), "request"],
  ["a file over the limit", () => createSanitizedError("Video duration exceeds 30s", "Video generation"), "request"],
  ["a prompt over the limit", () => createSanitizedError("The text length cannot exceed the maximum limit", "Generation"), "request"],
  ["a deterministic refusal of ours", () => new DeterministicJobError("window out of range"), "request"],
  // Neither side can say yet: the task may still be running.
  ["our poll gave up waiting", () => createSanitizedError("task timed out after 60 attempts", "Generation"), "in-provider"],
  ["a create call that timed out (524 on the call)", () => createSanitizedError("createTask failed: 524 - gateway timeout", "Generation", false, false, { upstreamStatus: 524 }), "in-provider"],
  // The payer or a policy.
  ["a credits refusal", () => Object.assign(new Error("not enough credits"), { failureHint: { kind: "credits", code: "insufficient_credits" } }), "payer"],
  ["a wait for a slot that ran out", () => Object.assign(new Error("waited too long"), { failureHint: { kind: "queue-timeout", reason: "timeout", waitedMinutes: 30 } }), "payer"],
  // Ended by someone.
  ["a cancel", () => new JobCancelledError("job-1"), "stopped"],
  ["a stop", () => new JobStopRequestedError("job-1"), "stopped"],
  // After the provider delivered.
  ["a step after delivery", () => new PostProcessingError("upload failed", { cause: createSanitizedError("some unmapped provider complaint", "Generation", true) }), "after-delivery"],
  // Not classified.
  ["a plain error", () => new Error("something broke"), "unknown"],
  ["a string", () => "boom", "unknown"],
  ["nothing", () => undefined, "unknown"],
  ["an invalid class on an error", () => Object.assign(new Error("x"), { failureClass: "supplier" }), "unknown"],
]

describe("runFailureClassOf", () => {
  it.each(TABLE)("%s", (_name, make, expected) => {
    expect(runFailureClassOf(make())).toBe(expected)
  })

  it("reads the class an error carries anywhere on its cause chain", () => {
    const wrapped = new Error("a plugin step failed", { cause: createSanitizedError("some unmapped provider complaint", "Generation", true) })
    expect(runFailureClassOf(wrapped)).toBe("provider")
  })

  it("never throws, whatever it is given", () => {
    const hostile = new Proxy({}, { get() { throw new Error("no") } })
    expect(runFailureClassOf(hostile)).toBe("unknown")
  })

  it("lists every class once", () => {
    expect(new Set(RUN_FAILURE_CLASSES).size).toBe(RUN_FAILURE_CLASSES.length)
    expect(RUN_FAILURE_CLASSES).toContain("provider")
  })
})

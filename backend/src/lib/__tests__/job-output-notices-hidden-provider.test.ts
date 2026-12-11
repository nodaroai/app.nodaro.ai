/**
 * The notices beside a job's result in its `output_data`, as a served job
 * answer gives them (lib/public-job-data.ts `jobOutputShown`), where the
 * deployment hides its provider details (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts). A result cut short (`partial`) and one that came
 * back as it went in (`unchanged`) tell their reader why in a `message`: it
 * reads without the provider's names, as the recorded failure (`error`) does.
 * Their reason, lengths and counts are kept, and no result is read (a model's
 * text, a caption, a transcript, a link). With the variable unset (or off) the
 * output is the very object it was. (The task beside a result is served as
 * `providerTaskId` alone: provider-meta-shown.test.ts.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { jobOutputShown, maskTrendRunError, redactRecordedJobEvent } from "../public-job-data.js"

const NAMES = /\b(?:kie|replicate|fal)\b/i

/** A result cut short: what was delivered of the whole, and why the rest was not. */
const partialOutput = () => ({
  videoUrl: "https://cdn.example/videos/job-1.mp4",
  providerTaskId: "task-123",
  partial: {
    deliveredSec: 48.25,
    sourceSec: 120,
    parts: { delivered: 2, planned: 5 },
    reason: "part_failed",
    message: "KIE stopped on the third part: we remade the first 0:48 of 2:00.",
  },
})

const partialOutputShown = () => ({
  ...partialOutput(),
  partial: { ...partialOutput().partial, message: "The provider stopped on the third part: we remade the first 0:48 of 2:00." },
})

/** A result that came back as it went in, and the sentence that says why. */
const unchangedOutput = () => ({
  videoUrl: "https://cdn.example/videos/job-2.mp4",
  unchanged: { message: "Replicate refused the face, so we couldn't put you in this video.", detail: "Refused by fal: code 422" },
})

const unchangedOutputShown = () => ({
  videoUrl: "https://cdn.example/videos/job-2.mp4",
  unchanged: { message: "The provider refused the face, so we couldn't put you in this video.", detail: "Refused by the provider: code 422" },
})

/** Results a model made: they may hold the same words, and are served as made. */
const RESULTS = {
  generatedText: "KIE and Replicate are companies.",
  captions: [{ start: 0, end: 1.2, text: "Replicate this move" }],
  transcript: "fal is a word here",
}

function hide(): void {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("jobOutputShown: a result's notices", () => {
  it.each(["", "false", "0"])("HIDE_PROVIDER_DETAILS=%j: the very output it was given, names and all", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    for (const output of [partialOutput(), unchangedOutput(), { ...unchangedOutput(), ...RESULTS, error: "KIE returned 500" }]) {
      const before = JSON.stringify(output)
      expect(jobOutputShown(output)).toBe(output)
      expect(JSON.stringify(output)).toBe(before)
    }
  })

  it("hidden: a partial result's message names no provider; its lengths, parts and reason are kept", () => {
    hide()
    expect(jobOutputShown(partialOutput())).toStrictEqual(partialOutputShown())
  })

  it("hidden: an unchanged result's sentences name no provider", () => {
    hide()
    expect(jobOutputShown(unchangedOutput())).toStrictEqual(unchangedOutputShown())
  })

  it("hidden: the failure and both notices together, every other key as it came and in its place", () => {
    hide()
    const output = { ...RESULTS, error: { code: "llm_error", message: "KIE returned 500" }, ...partialOutput(), ...unchangedOutput() }
    const shown = jobOutputShown(output)
    expect(Object.keys(shown)).toEqual(Object.keys(output))
    expect(shown.error).toStrictEqual({ code: "llm_error", message: "The provider returned 500" })
    expect(shown.partial).toStrictEqual(partialOutputShown().partial)
    expect(shown.unchanged).toStrictEqual(unchangedOutputShown().unchanged)
    for (const [key, value] of Object.entries(RESULTS)) expect(shown[key as keyof typeof shown]).toBe(value)
    expect(shown.videoUrl).toBe(output.videoUrl)
  })

  it("hidden: a result is never read, and an output with nothing to change is the very object", () => {
    hide()
    const results = { ...RESULTS }
    expect(jobOutputShown(results)).toBe(results)
    const plain = { ...partialOutput(), partial: { ...partialOutput().partial, message: "We remade the first 0:48 of 2:00." }, unchanged: { message: "We couldn't put you in this video." } }
    expect(jobOutputShown(plain)).toBe(plain)
    const flagged = { videoUrl: "v", unchanged: true }
    expect(jobOutputShown(flagged)).toBe(flagged)
    const odd = { partial: "KIE", unchanged: ["Replicate"] }
    expect(jobOutputShown(odd)).toBe(odd)
  })

  it("hidden: never changes the output it was given", () => {
    hide()
    const output = { ...partialOutput(), ...unchangedOutput() }
    jobOutputShown(output)
    expect(output).toStrictEqual({ ...partialOutput(), ...unchangedOutput() })
  })
})

describe("maskTrendRunError (every job read) carries the notices", () => {
  const row = () => ({ id: "job-1", status: "completed", job_type: "cast-swap", input_data: { type: "cast-swap" }, output_data: { ...partialOutput(), ...RESULTS }, error_message: null })

  it("unset: the row's output is the very object it was", () => {
    for (const isAdmin of [false, true]) {
      const read = row()
      expect(maskTrendRunError(read, isAdmin).output_data).toBe(read.output_data)
    }
  })

  it.each([
    ["the owner", false],
    ["an admin", true],
  ])("hidden: %s reads the partial result's message without the provider's name, the results as made", (_who, isAdmin) => {
    hide()
    const read = row()
    const shown = maskTrendRunError(read, isAdmin)
    expect(shown.output_data).toStrictEqual({ ...partialOutputShown(), ...RESULTS })
    expect(JSON.stringify(shown.output_data.partial)).not.toMatch(NAMES)
    expect(read).toStrictEqual(row())
  })
})

describe("redactRecordedJobEvent (a webhook body recorded earlier) carries the notices", () => {
  const recorded = (output: Record<string, unknown>) =>
    JSON.stringify({ type: "job.completed", data: { job: { id: "job-1", status: "completed", output_data: output } } })

  it("unset: the very text it was given, byte for byte", () => {
    const body = recorded({ ...partialOutput(), ...RESULTS })
    expect(redactRecordedJobEvent(body)).toBe(body)
  })

  it("hidden: the partial result's message names no provider, the results as made", () => {
    hide()
    const shown = JSON.parse(redactRecordedJobEvent(recorded({ ...partialOutput(), ...RESULTS })))
    expect(shown.data.job.output_data).toStrictEqual({ ...partialOutputShown(), ...RESULTS })
    expect(shown.type).toBe("job.completed")
  })

  it("hidden: a body with nothing to change, or one that is not an event, is the very text", () => {
    hide()
    const plain = recorded({ videoUrl: "https://cdn.example/videos/job-3.mp4" })
    expect(redactRecordedJobEvent(plain)).toBe(plain)
    expect(redactRecordedJobEvent("not json")).toBe("not json")
    const ping = JSON.stringify({ type: "ping" })
    expect(redactRecordedJobEvent(ping)).toBe(ping)
  })
})

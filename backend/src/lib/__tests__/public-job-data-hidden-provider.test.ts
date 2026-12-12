/**
 * A job's `output_data` in a served job answer on a deployment that hides its
 * provider details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): the
 * failure a synchronous route records there (`error`) names no provider, for
 * every reader, admins included, as the row's `error_message` does. A result
 * (a model's text, a link) is never read, and the task a caller hands back to
 * continue a result is served as `providerTaskId` alone, never under
 * `kieTaskId`, which names the provider (lib/provider-meta-shown.ts). With the
 * variable unset the output is the very object it was.
 *
 * Covered: `jobOutputShown`, `maskTrendRunError` (which every job read
 * applies) and the MCP job envelope (`jobView`).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { jobOutputShown, maskTrendRunError, maskTrendRunErrors } from "../public-job-data.js"
import { jobView } from "../mcp/tools/_job-view.js"

const NAMES = /\b(?:kie|replicate|fal)\b/i

/** What a failed synchronous LLM route records, beside the task ids a video job keeps. */
const failedOutput = () => ({
  error: "KIE returned 500: the model is overloaded",
  providerTaskId: "task-123",
  kieTaskId: "task-123",
})

const failedOutputShown = () => ({
  error: "The provider returned 500: the model is overloaded",
  providerTaskId: "task-123",
})

const failedRow = () => ({
  id: "11111111-1111-4111-8111-111111111111",
  status: "failed",
  job_type: "llm-chat",
  input_data: { type: "llm-chat" },
  output_data: failedOutput(),
  error_message: "KIE returned 500: the model is overloaded",
  error_hint: null,
})

function hide(): void {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("jobOutputShown", () => {
  it("unset: the very output it was given, a failure naming a provider included", () => {
    const output = failedOutput()
    expect(jobOutputShown(output)).toBe(output)
    const coded = { error: { code: "llm_error", message: "Replicate timed out" } }
    expect(jobOutputShown(coded)).toBe(coded)
  })

  it("hidden: the recorded failure names no provider; the task is providerTaskId alone", () => {
    hide()
    const shown = jobOutputShown(failedOutput())
    expect(shown).toStrictEqual(failedOutputShown())
    expect(shown).not.toHaveProperty("kieTaskId")
  })

  it("hidden: an error object's message is shown the same way, its code kept", () => {
    hide()
    expect(jobOutputShown({ error: { code: "llm_error", message: "Replicate timed out" } })).toEqual({
      error: { code: "llm_error", message: "The provider timed out" },
    })
  })

  it("hidden: a result is never read, and an output with nothing to change is the very object", () => {
    hide()
    const answer = { generatedText: "KIE and Replicate are companies.", providerTaskId: "t-1" }
    expect(jobOutputShown(answer)).toBe(answer)
    // Only the key that names the provider changes: the text is served as made.
    expect(jobOutputShown({ generatedText: "KIE and Replicate are companies.", kieTaskId: "t-1" })).toStrictEqual(answer)
    const plain = { error: "The model is overloaded" }
    expect(jobOutputShown(plain)).toBe(plain)
    for (const value of [null, undefined, "KIE", ["KIE"]]) expect(jobOutputShown(value)).toBe(value)
  })

  it("hidden: never changes the output it was given", () => {
    hide()
    const output = failedOutput()
    jobOutputShown(output)
    expect(output).toEqual(failedOutput())
  })
})

describe("maskTrendRunError (every job read)", () => {
  it("unset: the row's output is the very object it was", () => {
    for (const isAdmin of [false, true]) {
      const row = failedRow()
      expect(maskTrendRunError(row, isAdmin).output_data).toBe(row.output_data)
    }
  })

  it.each([
    ["the owner", false],
    ["an admin", true],
  ])("hidden: %s reads the output's failure without the provider's name", (_who, isAdmin) => {
    hide()
    const row = failedRow()
    const shown = maskTrendRunError(row, isAdmin)
    expect(shown.output_data).toEqual(failedOutputShown())
    expect(shown.error_message).toBe("The provider returned 500: the model is overloaded")
    expect(JSON.stringify(shown)).not.toMatch(NAMES)
    expect(row).toEqual(failedRow())
  })

  it("hidden: a list reads the same, and a row without output keeps none", () => {
    hide()
    const rows: Array<Record<string, unknown>> = [failedRow(), { id: "j2", status: "completed" }]
    const [listed, bare] = maskTrendRunErrors(rows, false)
    expect(listed!.output_data).toEqual(failedOutputShown())
    expect(bare).toEqual({ id: "j2", status: "completed" })
  })

  // An Extend Video or a Video Upscale stores the task it continues from in its input, under a key named for one provider.
  const continuingRow = () => ({ id: "j3", status: "completed", input_data: { type: "extend-video", kieTaskId: "t-src", prompt: "KIE" }, output_data: null })

  it("unset: the input that continues a task is the very object it was", () => {
    for (const isAdmin of [false, true]) {
      const row = continuingRow()
      expect(maskTrendRunError(row, isAdmin).input_data).toBe(row.input_data)
    }
  })

  it.each([
    ["the owner", false],
    ["an admin", true],
  ])("hidden: %s reads the task an input continues from as providerTaskId alone, the rest as stored", (_who, isAdmin) => {
    hide()
    const row = continuingRow()
    const shown = maskTrendRunError(row, isAdmin)
    expect(shown.input_data).toStrictEqual({ type: "extend-video", prompt: "KIE", providerTaskId: "t-src" })
    expect(row).toEqual(continuingRow())
  })
})

describe("jobView (the MCP job envelope)", () => {
  it("unset: outputData as the row holds it", () => {
    const view = jobView(failedRow())
    expect(view.outputData).toEqual(failedOutput())
  })

  it("hidden: outputData's failure names no provider, the task is providerTaskId alone", () => {
    hide()
    const view = jobView(failedRow())
    expect(view.outputData).toEqual(failedOutputShown())
    expect(view.errorMessage).toBe("The provider returned 500: the model is overloaded")
  })
})

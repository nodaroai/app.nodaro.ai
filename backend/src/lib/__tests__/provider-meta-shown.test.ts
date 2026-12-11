/**
 * The task a job's result carries, as a served copy gives it, where the
 * deployment hides its provider details (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts). The worker stores the task twice, as
 * `providerTaskId` and as `kieTaskId`, beside `fallbackUsed` (one provider's
 * backup-model flag): a served copy carries the task as `providerTaskId` alone
 * (filled from `kieTaskId` where an output has only that) and neither of the
 * keys that name the provider. With the variable unset (or off) every copy is
 * the very object it was.
 *
 * Covered: `providerMetaShown` and `nodeStateProviderMetaShown`
 * (lib/provider-meta-shown.ts), and the served copies built on them: every job
 * read (`maskTrendRunError`), a webhook body recorded earlier
 * (`redactRecordedJobEvent`) and a run's node states over REST, the stream and
 * a published app (`runStatesProviderWords`, `withoutNodeStateProviderWords`,
 * `appRunViewStates`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nodeStateProviderMetaShown, providerMetaShown } from "../provider-meta-shown.js"
import { jobOutputShown, maskTrendRunError, maskTrendRunErrors, redactRecordedJobEvent } from "../public-job-data.js"
import { runStatesProviderWords, withoutNodeStateProviderWords } from "../provider-words.js"
import { appRunViewStates } from "../app-run-states.js"

/** A video job's result as the worker stores it (workers/shared.ts `buildProviderMeta`). */
const storedOutput = () => ({
  videoUrl: "https://cdn.example/videos/job-1.mp4",
  thumbnailUrl: "https://cdn.example/thumbs/job-1.jpg",
  providerTaskId: "task-1",
  kieTaskId: "task-1",
  fallbackUsed: true,
  seed: 42,
  providerMs: 81_000,
})

/** The same result as a served copy gives it where the details are hidden. */
const shownOutput = () => ({
  videoUrl: "https://cdn.example/videos/job-1.mp4",
  thumbnailUrl: "https://cdn.example/thumbs/job-1.jpg",
  providerTaskId: "task-1",
  seed: 42,
  providerMs: 81_000,
})

/** A result written before `providerTaskId` existed, or by a writer that sets only `kieTaskId` (an Extend Video's). */
const olderOutput = () => ({ videoUrl: "https://cdn.example/videos/job-2.mp4", thumbnailUrl: "https://cdn.example/thumbs/job-2.jpg", kieTaskId: "task-2" })

const PROVIDER_KEYS = /"(?:kieTaskId|fallbackUsed)"/

function hide(): void {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("providerMetaShown", () => {
  it.each(["", "false", "0"])("HIDE_PROVIDER_DETAILS=%j: the very value it was given", (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    for (const output of [storedOutput(), olderOutput(), { fallbackUsed: true }]) {
      const before = JSON.stringify(output)
      expect(providerMetaShown(output)).toBe(output)
      expect(JSON.stringify(output)).toBe(before)
    }
  })

  it("hidden: the task as providerTaskId alone, no fallbackUsed; every other key as it came", () => {
    hide()
    const shown = providerMetaShown(storedOutput())
    expect(shown).toStrictEqual(shownOutput())
    expect(Object.keys(shown)).toEqual(Object.keys(shownOutput()))
  })

  it("hidden: an output with only kieTaskId serves its value as providerTaskId", () => {
    hide()
    expect(providerMetaShown(olderOutput())).toStrictEqual({
      videoUrl: "https://cdn.example/videos/job-2.mp4",
      thumbnailUrl: "https://cdn.example/thumbs/job-2.jpg",
      providerTaskId: "task-2",
    })
  })

  it("hidden: a stored providerTaskId wins over kieTaskId; an empty one is filled", () => {
    hide()
    expect(providerMetaShown({ providerTaskId: "task-a", kieTaskId: "task-b" })).toStrictEqual({ providerTaskId: "task-a" })
    expect(providerMetaShown({ providerTaskId: "", kieTaskId: "task-b" })).toStrictEqual({ providerTaskId: "task-b" })
  })

  it("hidden: fallbackUsed alone is dropped; a kieTaskId that is not a task is dropped and fills nothing", () => {
    hide()
    expect(providerMetaShown({ imageUrl: "i", fallbackUsed: true })).toStrictEqual({ imageUrl: "i" })
    expect(providerMetaShown({ imageUrl: "i", kieTaskId: "" })).toStrictEqual({ imageUrl: "i" })
    expect(providerMetaShown({ imageUrl: "i", kieTaskId: null })).toStrictEqual({ imageUrl: "i" })
  })

  it("hidden: a value with neither key, or not an object, is the very value", () => {
    hide()
    const plain = { videoUrl: "v", providerTaskId: "task-1", seed: 1 }
    expect(providerMetaShown(plain)).toBe(plain)
    for (const value of [null, undefined, "kieTaskId", 7, [{ kieTaskId: "t" }]]) expect(providerMetaShown(value)).toBe(value)
  })

  it("hidden: never changes the object it was given", () => {
    hide()
    const output = storedOutput()
    providerMetaShown(output)
    expect(output).toStrictEqual(storedOutput())
  })
})

describe("a long-video run's checkpoint and price breakdown", () => {
  /** A finished long-video job's output as stored: its checkpoint carries the price before the markup, the route and each part's provider task and link. */
  const longVideoOutput = () => ({
    videoUrl: "https://cdn.example/videos/job-9.mp4",
    pro: {
      version: 1,
      routeToken: "tok",
      pricing: { mode: "multi", reserveBase: 400, feeBase: 20, noRefPerSec: 9, refPerSec: 11 },
      plan: { globalStyle: "warm", segments: [{ prompt: "a beach", duration: 8, refImageIndices: [] }] },
      segments: [
        { status: "done", taskId: "task-a", routeSend: 2, providerUrl: "https://provider.example/a.mp4", r2Url: "https://cdn.example/videos/job-9-seg1.mp4", duration: 8, actualSec: 8.04, anchorPsnrDb: 31 },
        { status: "pending", duration: 8 },
      ],
      deliveredSegments: 1,
      stopped: true,
      stoppedAtSegment: 1,
      requestedDurationSec: 16,
      someLaterField: { provider: "x" },
    },
    proPricing: { reserveBase: 400 },
  })

  it("unset: the very output", () => {
    const output = longVideoOutput()
    expect(providerMetaShown(output)).toBe(output)
    expect(jobOutputShown(output)).toBe(output)
  })

  it("hidden: no price breakdown, and the checkpoint keeps only what a reader shows", () => {
    hide()
    expect(providerMetaShown(longVideoOutput())).toStrictEqual({
      videoUrl: "https://cdn.example/videos/job-9.mp4",
      pro: {
        version: 1,
        plan: { globalStyle: "warm", segments: [{ prompt: "a beach", duration: 8, refImageIndices: [] }] },
        segments: [
          { status: "done", r2Url: "https://cdn.example/videos/job-9-seg1.mp4", duration: 8, actualSec: 8.04 },
          { status: "pending", duration: 8 },
        ],
        deliveredSegments: 1,
        stopped: true,
        stoppedAtSegment: 1,
        requestedDurationSec: 16,
      },
    })
  })

  it("hidden: what the editor reads to continue a stopped run is all still there", () => {
    hide()
    const pro = (jobOutputShown(longVideoOutput()) as { pro: Record<string, unknown> }).pro
    expect(pro.stopped).toBe(true)
    expect(pro.stoppedAtSegment).toBe(1)
    expect(pro.deliveredSegments).toBe(1)
    expect((pro.plan as { segments: unknown[] }).segments).toHaveLength(1)
  })

  it("hidden: a run's input loses its price breakdown the same way, and never changes what it was given", () => {
    hide()
    const input = { type: "generate-video-pro", prompt: "a beach", proPricing: { reserveBase: 400 } }
    expect(providerMetaShown(input)).toStrictEqual({ type: "generate-video-pro", prompt: "a beach" })
    expect(input.proPricing).toEqual({ reserveBase: 400 })
    const output = longVideoOutput()
    providerMetaShown(output)
    expect(output).toStrictEqual(longVideoOutput())
  })
})

describe("nodeStateProviderMetaShown", () => {
  /** A node state whose output copies its job's result and whose inputs carry its upstream's task (an Extend Video's). */
  const state = () => ({
    status: "completed",
    nodeType: "extend-video",
    jobId: "job-3",
    inputs: { prompt: "keep going", kieTaskId: "task-up" },
    output: { videoUrl: "https://cdn.example/videos/job-3.mp4", kieTaskId: "task-3" },
  })

  it("unset: the very state", () => {
    const s = state()
    expect(nodeStateProviderMetaShown(s)).toBe(s)
  })

  it("hidden: the output's and the inputs' task as providerTaskId; every other field as it came", () => {
    hide()
    const s = state()
    const shown = nodeStateProviderMetaShown(s)
    expect(shown).toStrictEqual({
      status: "completed",
      nodeType: "extend-video",
      jobId: "job-3",
      inputs: { prompt: "keep going", providerTaskId: "task-up" },
      output: { videoUrl: "https://cdn.example/videos/job-3.mp4", providerTaskId: "task-3" },
    })
    expect(s).toStrictEqual(state())
  })

  it("hidden: a state with nothing to change, or no state at all, is the very value", () => {
    hide()
    const plain = { status: "completed", output: { text: "kieTaskId is a word here" } }
    expect(nodeStateProviderMetaShown(plain)).toBe(plain)
    const failed = { status: "failed", error: "Generation failed" }
    expect(nodeStateProviderMetaShown(failed)).toBe(failed)
    expect(nodeStateProviderMetaShown(null)).toBeNull()
  })
})

describe("a served job output (jobOutputShown, every job read)", () => {
  const row = () => ({ id: "job-1", status: "completed", job_type: "image-to-video", input_data: { type: "image-to-video" }, output_data: storedOutput(), error_message: null })

  it("unset: the very output, for the owner and an admin", () => {
    const output = storedOutput()
    expect(jobOutputShown(output)).toBe(output)
    for (const isAdmin of [false, true]) {
      const read = row()
      expect(maskTrendRunError(read, isAdmin).output_data).toBe(read.output_data)
    }
  })

  it.each([
    ["the owner", false],
    ["an admin", true],
  ])("hidden: %s reads the task as providerTaskId alone, in a read and a list", (_who, isAdmin) => {
    hide()
    const read = row()
    const shown = maskTrendRunError(read, isAdmin)
    expect(shown.output_data).toStrictEqual(shownOutput())
    expect(JSON.stringify(shown)).not.toMatch(PROVIDER_KEYS)
    const [listed, older] = maskTrendRunErrors([row(), { ...row(), id: "job-2", output_data: olderOutput() }], isAdmin)
    expect(listed!.output_data).toStrictEqual(shownOutput())
    expect(older!.output_data).toStrictEqual(providerMetaShown(olderOutput()))
    expect((older!.output_data as Record<string, unknown>).providerTaskId).toBe("task-2")
    expect(read).toStrictEqual(row())
  })
})

describe("a webhook body recorded earlier (redactRecordedJobEvent)", () => {
  const recorded = (output: Record<string, unknown>) =>
    JSON.stringify({ id: "d1", type: "job.completed", data: { job: { id: "job-1", status: "completed", output_data: output } } })

  it("unset: the very text, byte for byte", () => {
    for (const output of [storedOutput(), olderOutput()]) {
      const body = recorded(output)
      expect(redactRecordedJobEvent(body)).toBe(body)
    }
  })

  it("hidden: a body recorded before the details were hidden serves its task as providerTaskId alone", () => {
    hide()
    const shown = JSON.parse(redactRecordedJobEvent(recorded(storedOutput())))
    expect(shown.data.job.output_data).toStrictEqual(shownOutput())
    expect(shown).toMatchObject({ id: "d1", type: "job.completed", data: { job: { id: "job-1", status: "completed" } } })
    const older = JSON.parse(redactRecordedJobEvent(recorded(olderOutput())))
    expect(older.data.job.output_data.providerTaskId).toBe("task-2")
    expect(redactRecordedJobEvent(recorded(olderOutput()))).not.toMatch(PROVIDER_KEYS)
  })

  it("hidden: a body recorded while they were hidden is the very text", () => {
    hide()
    const body = recorded(shownOutput())
    expect(redactRecordedJobEvent(body)).toBe(body)
  })
})

describe("a run's node states (REST, the stream, a published app)", () => {
  /** A generation, an Extend Video after it (its inputs carry the generation's task), and a fan-out node: its first row's output, its rows' stamps. */
  const runStates = () => ({
    gen: { status: "completed", nodeType: "generate-video", jobId: "job-1", output: { videoUrl: "https://cdn.example/v1.mp4", kieTaskId: "task-1" } },
    ext: {
      status: "completed",
      nodeType: "extend-video",
      jobId: "job-2",
      inputs: { videoUrl: "https://cdn.example/v1.mp4", kieTaskId: "task-1" },
      output: { videoUrl: "https://cdn.example/v2.mp4", kieTaskId: "task-2" },
    },
    batch: {
      status: "completed",
      nodeType: "generate-image",
      jobIds: ["job-3", "job-4"],
      output: {
        imageUrl: "https://cdn.example/i3.png",
        kieTaskId: "task-3",
        listResults: ["https://cdn.example/i3.png", "https://cdn.example/i4.png"],
        listResultStamps: [{ jobId: "job-3" }, { jobId: "job-4" }],
      },
    },
    text: { status: "completed", nodeType: "llm-chat", output: { text: "done" } },
  })

  const READERS = [
    { isAdmin: true, canRead: true },
    { isAdmin: false, canRead: true },
    { isAdmin: false, canRead: false },
  ]

  it("unset: a reader who sees everything gets the very states, and every state keeps its output", () => {
    const states = runStates()
    expect(runStatesProviderWords(states, { isAdmin: true, canRead: true })).toBe(states)
    expect(withoutNodeStateProviderWords(states)).toBe(states)
    expect(appRunViewStates(states, [], null)).toBe(states)
  })

  it("hidden: every reader gets each task as providerTaskId alone, a fan-out's rows as they came", () => {
    hide()
    const states = runStates()
    for (const reader of READERS) {
      const shown = runStatesProviderWords(states, reader) as ReturnType<typeof runStates>
      expect(shown.gen.output).toStrictEqual({ videoUrl: "https://cdn.example/v1.mp4", providerTaskId: "task-1" })
      expect(shown.ext.inputs).toStrictEqual({ videoUrl: "https://cdn.example/v1.mp4", providerTaskId: "task-1" })
      expect(shown.ext.output).toStrictEqual({ videoUrl: "https://cdn.example/v2.mp4", providerTaskId: "task-2" })
      expect(shown.batch.output).toStrictEqual({
        imageUrl: "https://cdn.example/i3.png",
        listResults: ["https://cdn.example/i3.png", "https://cdn.example/i4.png"],
        listResultStamps: [{ jobId: "job-3" }, { jobId: "job-4" }],
        providerTaskId: "task-3",
      })
      expect(shown.batch.output.listResultStamps).toBe(states.batch.output.listResultStamps)
      expect(shown.text).toBe(states.text)
      expect(Object.keys(shown)).toEqual(["gen", "ext", "batch", "text"])
      expect(JSON.stringify(shown)).not.toMatch(PROVIDER_KEYS)
    }
    expect(states).toStrictEqual(runStates())
  })

  it("hidden: a published app's runner reads them the same way (appRunViewStates)", () => {
    hide()
    const shown = appRunViewStates(runStates(), [], null) as ReturnType<typeof runStates>
    expect(shown.ext.output).toStrictEqual({ videoUrl: "https://cdn.example/v2.mp4", providerTaskId: "task-2" })
    expect(JSON.stringify(shown)).not.toMatch(PROVIDER_KEYS)
  })

  it("hidden: states with nothing to change are the very object", () => {
    hide()
    const plain = { text: runStates().text }
    expect(withoutNodeStateProviderWords(plain)).toBe(plain)
  })
})

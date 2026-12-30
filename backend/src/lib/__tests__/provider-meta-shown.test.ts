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
 * `appRunViewStates`). And the task withheld from a reader who is not the
 * job's owner (an admin reading another person's job or run):
 * `withoutRunMeta`, `jobRowRunMetaShownTo`, `nodeStatesRunMetaShownTo`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { jobRowRunMetaShownTo, nodeStateProviderMetaShown, nodeStatesRunMetaShownTo, providerMetaShown, withoutRunMeta } from "../provider-meta-shown.js"
import { jobOutputShown, maskTrendRunError, maskTrendRunErrors, redactRecordedJobEvent } from "../public-job-data.js"
import { runStatesProviderWords, withoutNodeStateProviderWords } from "../provider-words.js"
import { appRunViewStates } from "../app-run-states.js"
import { formatExecutionResult, summarizeNodeStates } from "../execution-result.js"
import { collectComponentOutputs } from "../../routes/_collect-component-outputs.js"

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

describe("the task withheld from a reader who is not the job's owner", () => {
  const OWNER = "00000000-0000-4000-8000-000000000001"
  const ADMIN = "00000000-0000-4000-8000-0000000000ad"
  const TASK_KEYS = /providerTaskId|kieTaskId|fallbackUsed/

  /** An Extend Video's row as a job read serves it where the details are hidden: its request continues task-src, its result is task-1. */
  const servedRow = () => ({
    id: "job-1",
    user_id: OWNER,
    status: "completed",
    input_data: { type: "extend-video", prompt: "keep going", providerTaskId: "task-src" },
    output_data: { videoUrl: "https://cdn.example/v.mp4", providerTaskId: "task-1", seed: 7 },
  })

  describe("withoutRunMeta", () => {
    it("drops the task under either name and the backup-model flag, every other key in its place", () => {
      expect(withoutRunMeta(storedOutput())).toStrictEqual({
        videoUrl: "https://cdn.example/videos/job-1.mp4",
        thumbnailUrl: "https://cdn.example/thumbs/job-1.jpg",
        seed: 42,
        providerMs: 81_000,
      })
    })

    it("a value with none of them, or not an object, is the very value; never changes what it was given", () => {
      const plain = { videoUrl: "v", seed: 1 }
      expect(withoutRunMeta(plain)).toBe(plain)
      for (const value of [null, undefined, "providerTaskId", 7, [{ providerTaskId: "t" }]]) expect(withoutRunMeta(value)).toBe(value)
      const output = storedOutput()
      withoutRunMeta(output)
      expect(output).toStrictEqual(storedOutput())
    })

    it("asks nothing of the setting: the caller decides when", () => {
      expect(withoutRunMeta({ providerTaskId: "t", imageUrl: "i" })).toStrictEqual({ imageUrl: "i" })
    })
  })

  describe("jobRowRunMetaShownTo", () => {
    it.each(["", "false", "0"])("HIDE_PROVIDER_DETAILS=%j: the very row, for its owner and for anyone else", (value) => {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
      for (const reader of [OWNER, ADMIN, null, undefined]) {
        const row = servedRow()
        expect(jobRowRunMetaShownTo(row, row.user_id, reader)).toBe(row)
      }
    })

    it("hidden: the job's owner keeps its task, the very row", () => {
      hide()
      const row = servedRow()
      expect(jobRowRunMetaShownTo(row, OWNER, OWNER)).toBe(row)
    })

    it("hidden: anyone else (an admin) reads the request and the result without it, every other key in its place", () => {
      hide()
      const row = servedRow()
      const shown = jobRowRunMetaShownTo(row, OWNER, ADMIN)
      expect(shown).toStrictEqual({
        id: "job-1",
        user_id: OWNER,
        status: "completed",
        input_data: { type: "extend-video", prompt: "keep going" },
        output_data: { videoUrl: "https://cdn.example/v.mp4", seed: 7 },
      })
      expect(Object.keys(shown)).toEqual(Object.keys(servedRow()))
      expect(JSON.stringify(shown)).not.toMatch(TASK_KEYS)
      expect(row).toStrictEqual(servedRow())
    })

    it("hidden: a stored row that still carries kieTaskId and fallbackUsed loses them too", () => {
      hide()
      const shown = jobRowRunMetaShownTo({ output_data: storedOutput(), input_data: { kieTaskId: "task-src" } }, OWNER, ADMIN)
      expect(JSON.stringify(shown)).not.toMatch(TASK_KEYS)
    })

    it("hidden: a job whose owner is not known is no reader's own", () => {
      hide()
      for (const owner of [null, undefined, ""]) {
        expect(JSON.stringify(jobRowRunMetaShownTo(servedRow(), owner, ADMIN))).not.toMatch(TASK_KEYS)
        expect(JSON.stringify(jobRowRunMetaShownTo(servedRow(), owner, owner))).not.toMatch(TASK_KEYS)
      }
    })

    it("hidden: a row whose parts carry no task, a lean row with no input, or no row at all, is the very value", () => {
      hide()
      const plain = { id: "job-2", input_data: { prompt: "p" }, output_data: { imageUrl: "i" } }
      expect(jobRowRunMetaShownTo(plain, OWNER, ADMIN)).toBe(plain)
      const lean = { id: "job-3", status: "completed", output_data: { imageUrl: "i", providerTaskId: "t" } }
      expect(jobRowRunMetaShownTo(lean, OWNER, ADMIN)).toStrictEqual({ id: "job-3", status: "completed", output_data: { imageUrl: "i" } })
      expect(jobRowRunMetaShownTo(null, OWNER, ADMIN)).toBeNull()
    })
  })

  describe("nodeStatesRunMetaShownTo", () => {
    /** A run's node states as a run read serves them where the details are hidden. */
    const servedStates = () => ({
      gen: { status: "completed", nodeType: "generate-video", jobId: "job-1", output: { videoUrl: "https://cdn.example/v1.mp4", providerTaskId: "task-1" } },
      ext: {
        status: "completed",
        nodeType: "extend-video",
        jobId: "job-2",
        inputs: { videoUrl: "https://cdn.example/v1.mp4", providerTaskId: "task-1" },
        output: { videoUrl: "https://cdn.example/v2.mp4", providerTaskId: "task-2" },
      },
      text: { status: "completed", nodeType: "llm-chat", output: { text: "done" } },
      failed: { status: "failed", error: "Generation failed" },
    })

    it("unset: the very states, for anyone", () => {
      const states = servedStates()
      expect(nodeStatesRunMetaShownTo(states, OWNER, ADMIN)).toBe(states)
    })

    it("hidden: the run's owner keeps each task, the very states", () => {
      hide()
      const states = servedStates()
      expect(nodeStatesRunMetaShownTo(states, OWNER, OWNER)).toBe(states)
    })

    it("hidden: anyone else reads no state with a task; a state without one is the very state", () => {
      hide()
      const states = servedStates()
      const shown = nodeStatesRunMetaShownTo(states, OWNER, ADMIN) as ReturnType<typeof servedStates>
      expect(shown.gen.output).toStrictEqual({ videoUrl: "https://cdn.example/v1.mp4" })
      expect(shown.ext.inputs).toStrictEqual({ videoUrl: "https://cdn.example/v1.mp4" })
      expect(shown.ext.output).toStrictEqual({ videoUrl: "https://cdn.example/v2.mp4" })
      expect(shown.text).toBe(states.text)
      expect(shown.failed).toBe(states.failed)
      expect(Object.keys(shown)).toEqual(["gen", "ext", "text", "failed"])
      expect(JSON.stringify(shown)).not.toMatch(TASK_KEYS)
      expect(states).toStrictEqual(servedStates())
    })

    it("hidden: states with no task, or no states at all, are the very value", () => {
      hide()
      const plain = { text: servedStates().text }
      expect(nodeStatesRunMetaShownTo(plain, OWNER, ADMIN)).toBe(plain)
      expect(nodeStatesRunMetaShownTo(null, OWNER, ADMIN)).toBeNull()
    })
  })
})

describe("the tasks of a run's results (a node that ran once for each row of a list)", () => {
  const OWNER = "00000000-0000-4000-8000-000000000001"
  const ADMIN = "00000000-0000-4000-8000-0000000000ad"
  const url = (n: number) => `https://cdn.example/v${n}.mp4`

  /** As the orchestrator stores it: the first result's task beside each result's own; the second row failed. `later` is a key that nobody has written yet. */
  const batch = () => ({
    videoUrl: url(1),
    kieTaskId: "task-1",
    listResults: [url(1), "", url(3)],
    listResultStamps: [{ jobId: "job-1" }, {}, { jobId: "job-3" }],
    listResultTasks: [{ kieTaskId: "task-1", fallbackUsed: true }, null, { kieTaskId: "task-3" }],
    listResultLater: [{ width: 1, kieTaskId: "task-1" }, null, { width: 3, fallbackUsed: false }],
  })
  const states = () => ({
    batch: { status: "completed", nodeType: "generate-video", output: batch() },
    next: { status: "completed", nodeType: "extend-video", inputs: batch(), output: { videoUrl: url(4) } },
  })
  const parts = (shown: unknown) => {
    const { batch: made, next } = shown as ReturnType<typeof states>
    return [made.output, next.inputs]
  }

  it("unset: the owner, another person and an admin read the very states", () => {
    const stored = states()
    const shown = runStatesProviderWords(stored, { isAdmin: true, canRead: true })
    expect(shown).toBe(stored)
    for (const reader of [OWNER, ADMIN]) expect(nodeStatesRunMetaShownTo(shown, OWNER, reader)).toBe(stored)
    expect(providerMetaShown(stored.batch.output)).toBe(stored.batch.output)
  })

  it("hidden: the owner reads each result's task under its public name, in its place", () => {
    hide()
    const stored = states()
    const shown = nodeStatesRunMetaShownTo(runStatesProviderWords(stored, { isAdmin: false, canRead: true }), OWNER, OWNER)
    for (const part of parts(shown)) {
      expect(part).toStrictEqual({
        videoUrl: url(1),
        providerTaskId: "task-1",
        listResults: [url(1), "", url(3)],
        listResultStamps: [{ jobId: "job-1" }, {}, { jobId: "job-3" }],
        listResultTasks: [{ providerTaskId: "task-1" }, null, { providerTaskId: "task-3" }],
        listResultLater: [{ width: 1, providerTaskId: "task-1" }, null, { width: 3 }],
      })
    }
    expect(JSON.stringify(shown)).not.toMatch(PROVIDER_KEYS)
    // What a run itself reads is the stored output.
    expect(stored).toStrictEqual(states())
  })

  it("hidden: another person and an admin read no task of any result, nor that there are any", () => {
    hide()
    for (const reader of [{ isAdmin: true, canRead: true }, { isAdmin: false, canRead: false }]) {
      const shown = nodeStatesRunMetaShownTo(runStatesProviderWords(states(), reader), OWNER, ADMIN)
      for (const part of parts(shown)) {
        expect(part).toStrictEqual({
          videoUrl: url(1),
          listResults: [url(1), "", url(3)],
          listResultStamps: [{ jobId: "job-1" }, {}, { jobId: "job-3" }],
          listResultLater: [{ width: 1 }, null, { width: 3 }],
        })
      }
    }
    // The tasks alone, with nothing else to tell of one.
    expect(withoutRunMeta({ videoUrl: url(1), listResultTasks: [{ sunoTaskId: "s" }, null] })).toStrictEqual({ videoUrl: url(1) })
  })

  it("hidden: a job's output and a published app's run read the same way", () => {
    hide()
    for (const shown of [jobOutputShown(batch()), appRunViewStates(states(), [], null)]) expect(JSON.stringify(shown)).not.toMatch(PROVIDER_KEYS)
    const row = jobRowRunMetaShownTo({ output_data: batch() }, OWNER, ADMIN)
    expect(JSON.stringify(row)).not.toMatch(/providerTaskId|kieTaskId|fallbackUsed|listResultTasks/)
  })

  it.each([false, true])("what an API token, a webhook, an MCP client and a component's caller read of a run names no task (hidden: %j)", (hidden) => {
    if (hidden) hide()
    const nodes = [{ id: "batch", type: "generate-video", data: {} }]
    const nodeStates = states() as unknown as Parameters<typeof summarizeNodeStates>[0]
    const component = { inputs: [], outputs: [{ id: "batch", type: "video", fieldKey: "videoUrl" }] } as unknown as Parameters<typeof collectComponentOutputs>[0]
    const read = [
      formatExecutionResult("run", { status: "completed", node_states: nodeStates }, nodes),
      summarizeNodeStates(nodeStates, nodes),
      collectComponentOutputs(component, nodeStates as unknown as Parameters<typeof collectComponentOutputs>[1], nodes, []),
    ]
    for (const shown of read) {
      expect(JSON.stringify(shown)).toContain(url(1))
      expect(JSON.stringify(shown)).not.toMatch(/task-[13]|TaskId|fallbackUsed|listResultTasks/)
    }
  })
})

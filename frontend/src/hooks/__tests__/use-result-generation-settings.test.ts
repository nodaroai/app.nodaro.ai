import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createElement, type ReactNode } from "react"
import {
  buildAppliedConfigPatch,
  selectSettings,
  useResultGenerationSettings,
  useResultJobInput,
  useResultJobOutput,
  type ResultGenerationSettings,
} from "@/hooks/use-result-generation-settings"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { applyVideoAudioToggle } from "@nodaro/shared/models"
import type { Job } from "@/lib/api"
import { workflowNode } from "@/test-utils/typed-mocks"

const mockGetJobStatus = vi.fn()
vi.mock("@/lib/api", () => ({
  getJobStatus: (...args: unknown[]) => mockGetJobStatus(...args),
}))

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return createElement(QueryClientProvider, { client: qc }, children)
}

const FULL: ResultGenerationSettings = {
  provider: "nano-banana-pro",
  aspectRatio: "16:9",
  resolution: "2K",
  quality: "high",
  seed: 12345,
  renderingSpeed: "TURBO",
  styleType: "GENERAL",
  expandPrompt: true,
  prompt: "a red fox in snow",
  negativePrompt: "blurry, low quality",
}

describe("buildAppliedConfigPatch", () => {
  it("config-only: restores generation params, clears providers, omits prompt/negative", () => {
    const patch = buildAppliedConfigPatch(FULL, { includePrompt: false })
    expect(patch).toEqual({
      providers: undefined,
      provider: "nano-banana-pro",
      aspectRatio: "16:9",
      resolution: "2K",
      quality: "high",
      seed: 12345,
      renderingSpeed: "TURBO",
      styleType: "GENERAL",
      expandPrompt: true,
    })
    expect("prompt" in patch).toBe(false)
    expect("negativePrompt" in patch).toBe(false)
  })

  it("config + prompt: also restores prompt and negative prompt", () => {
    const patch = buildAppliedConfigPatch(FULL, { includePrompt: true })
    expect(patch.prompt).toBe("a red fox in snow")
    expect(patch.negativePrompt).toBe("blurry, low quality")
    expect(patch.provider).toBe("nano-banana-pro")
  })

  it("always clears providers so a stale multi-provider cohort can't win", () => {
    const patch = buildAppliedConfigPatch(FULL, { includePrompt: false })
    expect("providers" in patch).toBe(true)
    expect(patch.providers).toBeUndefined()
  })

  it("omits fields the job didn't record (e.g. provider without a resolution lever)", () => {
    const minimal: ResultGenerationSettings = { provider: "flux", aspectRatio: "1:1" }
    const patch = buildAppliedConfigPatch(minimal, { includePrompt: false })
    expect(patch).toEqual({ providers: undefined, provider: "flux", aspectRatio: "1:1" })
    expect("resolution" in patch).toBe(false)
    expect("quality" in patch).toBe(false)
  })

  it("config + prompt with no recorded prompt → clears to empty strings", () => {
    const noPrompt: ResultGenerationSettings = { provider: "flux" }
    const patch = buildAppliedConfigPatch(noPrompt, { includePrompt: true })
    expect(patch.prompt).toBe("")
    expect(patch.negativePrompt).toBe("")
  })

  // --- Video-specific fields (additive; image jobs simply don't record them) ---

  it("video: restores duration / videoSize / generateAudio when present", () => {
    const v: ResultGenerationSettings = {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      resolution: "1080p",
      duration: 5,
      videoSize: "high",
      generateAudio: true,
    }
    const patch = buildAppliedConfigPatch(v, { includePrompt: false })
    expect(patch.duration).toBe(5)
    expect(patch.videoSize).toBe("high")
    expect(patch.generateAudio).toBe(true)
  })

  it("video: restores generateAudio === false (a meaningful value, not 'absent')", () => {
    const v: ResultGenerationSettings = { provider: "veo3", generateAudio: false }
    const patch = buildAppliedConfigPatch(v, { includePrompt: false })
    expect("generateAudio" in patch).toBe(true)
    expect(patch.generateAudio).toBe(false)
  })

  it("video: omits duration / videoSize / generateAudio the job didn't record", () => {
    const v: ResultGenerationSettings = { provider: "kling", aspectRatio: "16:9" }
    const patch = buildAppliedConfigPatch(v, { includePrompt: false })
    expect("duration" in patch).toBe(false)
    expect("videoSize" in patch).toBe(false)
    expect("generateAudio" in patch).toBe(false)
  })
})

describe("selectSettings — video fields", () => {
  function jobWith(input: Record<string, unknown>): Job {
    return { input_data: input } as unknown as Job
  }

  it("extracts duration (number), videoSize (string), generateAudio (boolean)", () => {
    const s = selectSettings(
      jobWith({
        provider: "kling-3.0",
        aspectRatio: "16:9",
        resolution: "1080p",
        duration: 5,
        videoSize: "high",
        generateAudio: true,
      }),
    )
    expect(s.duration).toBe(5)
    expect(s.videoSize).toBe("high")
    expect(s.generateAudio).toBe(true)
  })

  it("preserves generateAudio === false (not coerced away)", () => {
    const s = selectSettings(jobWith({ provider: "veo3", generateAudio: false }))
    expect(s.generateAudio).toBe(false)
  })

  it("omits duration when it isn't a number", () => {
    const s = selectSettings(jobWith({ provider: "kling", duration: "5" }))
    expect(s.duration).toBeUndefined()
  })
})

describe("Apply settings — a Kling result's size, sound and length", () => {
  const applied = (input: Record<string, unknown>) =>
    buildAppliedConfigPatch(selectSettings({ input_data: input } as unknown as Job), { includePrompt: false })
  const SHOTS = [{ prompt: "a", duration: 5 }, { prompt: "b", duration: 6 }]

  // What a run recorded, and the price of the clip it made. A job says a size
  // and a sound only when its node had them set.
  const RESULTS: Array<[string, Record<string, unknown>, string]> = [
    ["an untouched Kling 3.0 node", { provider: "kling-3.0", aspectRatio: "16:9", duration: 5 }, "kling-3.0:5s:1080p:audio"],
    ["a silent 720p Kling 3.0 node", { provider: "kling-3.0", duration: 3, mode: "std", sound: false }, "kling-3.0:3s:720p"],
    ["a Kling 3.0 node sized by its resolution", { provider: "kling-3.0", duration: 8, resolution: "720P" }, "kling-3.0:8s:720p:audio"],
    ["a Kling 3.0 node with multi-shot on and no shots", { provider: "kling-3.0", duration: 4, sound: false, multiShot: true, shots: [] }, "kling-3.0:4s:1080p:audio"],
    ["a Kling 3.0 run that recorded no length", { provider: "kling-3.0" }, "kling-3.0:5s:1080p:audio"],
    ["an untouched Kling 2.6 node", { provider: "kling", aspectRatio: "16:9", duration: 5 }, "kling:5s"],
    ["a Kling 2.6 node with sound", { provider: "kling", duration: 10, sound: true }, "kling:10s:audio"],
  ]
  const NODES: Array<Record<string, unknown>> = [
    { provider: "kling-3.0", duration: 10, mode: "4K", sound: false },
    { provider: "kling-3.0", duration: 10, kling3Mode: "4K", kling3Sound: false, resolution: "1080P" },
    { provider: "kling-3.0", duration: 5, multiShot: true, shots: SHOTS },
    { provider: "kling", duration: 5, sound: true },
    { provider: "kling", duration: 5, kling3Sound: true },
    { provider: "seedance-2-5", duration: 5, resolution: "480p" },
  ]
  it.each(RESULTS)("the result of %s: a node it is applied to runs that clip again, whatever the node was set to", (_name, input, creditId) => {
    for (const before of NODES) {
      const node = workflowNode("v", "generate-video", { ...before, ...applied(input) })
      expect(getModelIdentifier(node, [], [node]), JSON.stringify(before)).toBe(creditId)
    }
  })

  it("Kling 3.0: the size it rendered comes back in the setting a run reads first, the older names emptied", () => {
    expect(applied({ provider: "kling-3.0", mode: "std", resolution: "1080P", sound: false })).toStrictEqual({
      providers: undefined, provider: "kling-3.0", duration: 5, mode: "std", kling3Mode: undefined, resolution: "720P", sound: false, kling3Sound: undefined, multiShot: false, referenceTaskType: undefined,
    })
    // 4K is a mode only: the resolution stays the one recorded.
    expect(applied({ provider: "kling-3.0", mode: "4K", resolution: "1080P" })).toMatchObject({ mode: "4K", resolution: "1080P" })
    expect(applied({ provider: "kling-3.0", resolution: "720P" })).toMatchObject({ mode: "std", resolution: "720P" })
  })

  it("a multi-shot result: the length its shots add up to, with sound; the node's own multi-shot settings are left alone", () => {
    const patch = applied({ provider: "kling-3.0", duration: 4, sound: false, multiShot: true, shots: SHOTS })
    expect(patch).toMatchObject({ mode: "pro", duration: 11, sound: true })
    expect(["multiShot" in patch, "shots" in patch]).toEqual([false, false])
  })

  it("a Kling 3.0 result that was not multi-shot turns multi-shot off, and the node keeps its shots", () => {
    const patch = applied({ provider: "kling-3.0", duration: 5 })
    expect([patch.multiShot, "shots" in patch]).toEqual([false, false])
  })

  it("Kling 2.6: its sound comes back; another model's `sound` and `mode` are left alone", () => {
    expect(applied({ provider: "kling", sound: true })).toMatchObject({ sound: true, kling3Sound: undefined })
    const other = applied({ provider: "kling-turbo", mode: "std", sound: true, multiShot: true, resolution: "1080p" })
    expect([other.resolution, "mode" in other, "sound" in other, "multiShot" in other]).toEqual(["1080p", false, false, false])
  })
})

describe("Apply settings — the sound of a model that has it unless it is turned off", () => {
  type Sound = { sound?: boolean; kling3Sound?: boolean; generateAudio?: boolean }
  /** The switch the model is sent: undefined leaves its own default, on. */
  const runsWithSound = (provider: string, { sound, kling3Sound, generateAudio }: Sound) => {
    const body: Record<string, unknown> = {}
    applyVideoAudioToggle(body, provider, { sound: sound ?? kling3Sound, generateAudio })
    return Object.values(body)[0] !== false
  }
  const RECORDED: Sound[] = [{ generateAudio: true }, { generateAudio: false }, { sound: true }, { sound: false }, { generateAudio: true, sound: false }, { generateAudio: false, sound: true }, {}]
  const LEFT: Sound[] = [{}, { sound: true }, { sound: false }, { kling3Sound: true }, { kling3Sound: false }, { generateAudio: true }, { generateAudio: false }]

  it.each(["seedance-2-fast", "seedance-2-5", "wan-3", "happywan-prime", "vidu-q4", "magi-2", "pixverse-v7", "kling-4-5-preview", "kling-3-omni", "pixverse-v6-max"])("%s: the node makes the sound the result was made with, whatever it was set to", (provider) => {
    const wrong: string[] = []
    for (const recorded of RECORDED) for (const left of LEFT) {
      const settings = selectSettings({ input_data: { provider, ...recorded } } as unknown as Job)
      const node: Sound = { ...left, ...buildAppliedConfigPatch(settings, { includePrompt: false }) }
      const ran = runsWithSound(provider, recorded)
      if (runsWithSound(provider, node) !== ran) wrong.push(`${JSON.stringify(recorded)} onto ${JSON.stringify(left)}`)
      if (settings.generateAudio !== undefined && settings.generateAudio !== ran) wrong.push(`${JSON.stringify(recorded)} is shown as ${settings.generateAudio}`)
    }
    expect(wrong).toEqual([])
  })
})

describe("Apply settings — Seedance 2.5 reference task type", () => {
  // Applying a past video result reproduces that run: the task type it
  // declared comes back with the ratio and length it ran at, and a run of a
  // model that takes the field but declared none sets the node back to Auto
  // (the key removed). Anything else gets no such key at all.
  const applied = (input: Record<string, unknown>) =>
    buildAppliedConfigPatch(selectSettings({ input_data: input } as unknown as Job), { includePrompt: false })

  /** These runs asked for no sound and had the model's own: the node is left asking for none, under any name. */
  const ASKED_NO_SOUND = { providers: undefined, generateAudio: undefined, sound: undefined, kling3Sound: undefined }

  it("a declared Edit comes back with the ratio and length it ran at", () => {
    expect(applied({ provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "720p", duration: -1, referenceTaskType: "edit" })).toStrictEqual({
      ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "720p", duration: -1, referenceTaskType: "edit",
    })
    expect(applied({ provider: "seedance-2-5", aspectRatio: "adaptive", duration: 8, referenceTaskType: "extend" })).toStrictEqual({
      ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "adaptive", duration: 8, referenceTaskType: "extend",
    })
  })

  it("a run of a model that takes it and declared none sets the node back to Auto (the key removed)", () => {
    for (const recorded of [undefined, "auto", "Edit"]) {
      const patch = applied({ provider: "seedance-2-5", aspectRatio: "16:9", duration: 5, referenceTaskType: recorded })
      expect(patch, String(recorded)).toStrictEqual({ ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "16:9", duration: 5, referenceTaskType: undefined })
      expect(patch).toHaveProperty("referenceTaskType")
    }
  })

  it("a result of a model that does not take it clears the node's choice (the key removed)", () => {
    // The node moves onto that model: a choice left on it would come back,
    // unseen, on a switch back to Seedance 2.5.
    expect(applied({ provider: "nano-banana-pro", aspectRatio: "1:1", referenceTaskType: "edit" })).toStrictEqual({
      providers: undefined, provider: "nano-banana-pro", aspectRatio: "1:1", referenceTaskType: undefined,
    })
    const kling = applied({ provider: "kling-3.0", aspectRatio: "16:9", duration: 5, referenceTaskType: "edit" })
    expect(kling).toStrictEqual({
      providers: undefined, provider: "kling-3.0", aspectRatio: "16:9", duration: 5, referenceTaskType: undefined,
      // The model's own size and sound, which this run rendered.
      mode: "pro", kling3Mode: undefined, resolution: "1080P", sound: true, kling3Sound: undefined, multiShot: false,
    })
    expect(kling).toHaveProperty("referenceTaskType")
  })

  it("a result with no model recorded leaves the node's choice alone", () => {
    expect(applied({ aspectRatio: "16:9" })).not.toHaveProperty("referenceTaskType")
  })

  it("a draft result restores its choice like any other result", () => {
    // A draft declares as any other run does, so what it recorded is the
    // node's choice: a declared type comes back with the ratio and length it
    // ran at, and none sets the node back to Auto (the key removed). The
    // draft flag itself is never re-applied.
    expect(applied({ provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "480p", duration: -1, draft: true, referenceTaskType: "edit" })).toStrictEqual({
      ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "480p", duration: -1, referenceTaskType: "edit",
    })
    expect(applied({ provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "480p", duration: 8, draft: true, referenceTaskType: "extend" })).toStrictEqual({
      ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "adaptive", resolution: "480p", duration: 8, referenceTaskType: "extend",
    })
    for (const recorded of [undefined, "auto"]) {
      const patch = applied({ provider: "seedance-2-5", aspectRatio: "16:9", resolution: "480p", duration: 5, draft: true, referenceTaskType: recorded })
      expect(patch, String(recorded)).toStrictEqual({ ...ASKED_NO_SOUND, provider: "seedance-2-5", aspectRatio: "16:9", resolution: "480p", duration: 5, referenceTaskType: undefined })
      expect(patch).toHaveProperty("referenceTaskType")
    }
  })

  it("a draft result's patch is the patch of the same result without Draft, whole", () => {
    for (const recorded of [undefined, "auto", "reference", "edit", "extend"]) {
      const input = { provider: "seedance-2-5", aspectRatio: "16:9", resolution: "480p", duration: 5, referenceTaskType: recorded }
      expect(applied({ ...input, draft: true }), String(recorded)).toStrictEqual(applied(input))
    }
  })
})

describe("useResultGenerationSettings — backend-id guard", () => {
  beforeEach(() => vi.clearAllMocks())

  // A Filerobot-edited / locally-created result carries a synthetic id like
  // `image-edit-<ts>` that is NOT a backend job. Fetching it 404-spams the
  // console (the reported bug). The hook must stay disabled for non-UUID ids.
  it("does NOT fetch for a synthetic (non-UUID) job id", async () => {
    renderHook(() => useResultGenerationSettings("image-edit-1781549390289"), { wrapper })
    await new Promise((r) => setTimeout(r, 0))
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })

  it("does NOT fetch when the job id is undefined", async () => {
    renderHook(() => useResultGenerationSettings(undefined), { wrapper })
    await new Promise((r) => setTimeout(r, 0))
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })

  it("DOES fetch for a real UUID job id", async () => {
    mockGetJobStatus.mockResolvedValue({ input_data: {} } as Job)
    renderHook(() => useResultGenerationSettings("f96a99d2-bc45-4bc5-8196-cd7927ff845b"), { wrapper })
    await waitFor(() =>
      expect(mockGetJobStatus).toHaveBeenCalledWith("f96a99d2-bc45-4bc5-8196-cd7927ff845b"),
    )
  })
})

describe("useResultJobInput — one reading of the job that made a result", () => {
  beforeEach(() => vi.clearAllMocks())
  const JOB = "f96a99d2-bc45-4bc5-8196-cd7927ff845b"
  const namesOf = (input: Readonly<Record<string, unknown>>) => input.objects as string[] | undefined

  it("reads the job's recorded input through the caller's select", async () => {
    mockGetJobStatus.mockResolvedValue({ input_data: { objects: ["the mug", "the laptop"] } } as unknown as Job)
    const { result } = renderHook(() => useResultJobInput(JOB, namesOf), { wrapper })
    await waitFor(() => expect(result.current).toEqual(["the mug", "the laptop"]))
    expect(mockGetJobStatus).toHaveBeenCalledWith(JOB)
  })

  it("is undefined, and asks nothing, for a synthetic or missing job id", async () => {
    for (const id of ["image-edit-1781549390289", undefined]) {
      const { result } = renderHook(() => useResultJobInput(id, namesOf), { wrapper })
      await new Promise((r) => setTimeout(r, 0))
      expect(result.current).toBeUndefined()
    }
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })
})

describe("useResultJobOutput — what the job that made a result recorded about its run", () => {
  beforeEach(() => vi.clearAllMocks())
  const JOB = "0b8f7c52-5d0e-4c55-9a4b-3f6f2b2c9e11"
  const returnedOf = (output: Readonly<Record<string, unknown>>) => output.objectsReturned as number | undefined
  const namesOf = (input: Readonly<Record<string, unknown>>) => input.objects as string[] | undefined

  it("reads the job's recorded output through the caller's select, from the same one lookup as its input", async () => {
    mockGetJobStatus.mockResolvedValue({ input_data: { objects: ["a", "b"] }, output_data: { objectsReturned: 4 } } as unknown as Job)
    const { result } = renderHook(() => ({ names: useResultJobInput(JOB, namesOf), returned: useResultJobOutput(JOB, returnedOf) }), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ names: ["a", "b"], returned: 4 }))
    expect(mockGetJobStatus).toHaveBeenCalledTimes(1)
  })

  it("is undefined, and asks nothing, for a synthetic or missing job id", async () => {
    for (const id of ["image-edit-1781549390289", undefined]) {
      const { result } = renderHook(() => useResultJobOutput(id, returnedOf), { wrapper })
      await new Promise((r) => setTimeout(r, 0))
      expect(result.current).toBeUndefined()
    }
    expect(mockGetJobStatus).not.toHaveBeenCalled()
  })
})

// @test-units-by-name looks up only the budgeted job names it names (BUDGETED_JOB_NAMES)
// The job-budget registry is read by the WORKFLOW ENGINE (node-executor sizes a
// node's ceilings from it) and by the reconcile sweeps — so the budget it
// reaches must stay a pure leaf. `apply-edl.ts` itself pulls `child_process`,
// the R2 client and `config` through `ffmpeg-utils.ts`; if the registry ever
// reached it again, every importer of the engine would load the ffmpeg runtime
// (and the engine's tests, which mock only their own boundaries, would start
// needing ffmpeg-shaped mocks). Every heavy module below throws on load: the
// registry and the budget leaf must import cleanly anyway.
import { describe, it, expect, vi } from "vitest"

vi.mock("node:child_process", () => {
  throw new Error("the job-budget leaf must not load child_process")
})
vi.mock("../../providers/video/ffmpeg-utils.js", () => {
  throw new Error("the job-budget leaf must not load ffmpeg-utils")
})
vi.mock("../../providers/video/apply-edl.js", () => {
  throw new Error("the job-budget leaf must not load the apply-edl renderer")
})
vi.mock("../../providers/video/split-media.js", () => {
  throw new Error("the job-budget leaf must not load the split-media runtime")
})
vi.mock("../storage.js", () => {
  throw new Error("the job-budget leaf must not load storage")
})
vi.mock("../supabase.js", () => {
  throw new Error("the job-budget leaf must not load supabase")
})
vi.mock("../config.js", () => {
  throw new Error("the job-budget leaf must not load config")
})
// Speaker Frames' runtime: the detector (onnxruntime, the decode) and the media proxy.
vi.mock("onnxruntime-node", () => {
  throw new Error("the job-budget leaf must not load onnxruntime")
})
vi.mock("../../services/face-detect/detect-faces.js", () => {
  throw new Error("the job-budget leaf must not load the face detector")
})
vi.mock("../../services/face-detect/yunet-session.js", () => {
  throw new Error("the job-budget leaf must not load the detector session")
})
vi.mock("../../services/media-proxy.js", () => {
  throw new Error("the job-budget leaf must not load the media proxy")
})
vi.mock("../../services/video-proxy-encode.js", () => {
  throw new Error("the job-budget leaf must not load the proxy encode")
})

describe("job-budget import graph", () => {
  it("the registry and the apply-edl budget leaf load without the ffmpeg runtime, storage, supabase or config", async () => {
    const registry = await import("../job-budget.js")
    const leaf = await import("../../providers/video/apply-edl-budget.js")
    const timeouts = await import("../../providers/video/ffmpeg-timeouts.js")
    expect(typeof registry.declaredJobBudgetMs).toBe("function")
    expect(typeof leaf.applyEdlRenderBudgetMs).toBe("function")
    expect(timeouts.DEFAULT_FFMPEG_TIMEOUT_MS).toBe(10 * 60 * 1000)
  })
})

// audio-sync's runtime (`audio-sync.ts`) pulls ffmpeg-utils and the media
// proxy; the mocks above throw on either, so the registry importing it at all
// would fail this load.
describe("the audio-sync budget leaf", () => {
  it("the registry reaches audio-sync's budget without loading its ffmpeg runtime", async () => {
    const leaf = await import("../../providers/audio/audio-sync-budget.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.audioSyncJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("audio-sync")
  })
})

// Speaker Map's runtime (`speaker-map.ts`) pulls ffmpeg-utils and the media
// proxy; the mocks above throw on either. The registry composes the unit's
// budget.ts, which re-exports this leaf, so loading the registry proves both.
describe("the speaker-map budget leaf", () => {
  it("the registry reaches speaker-map's budget (its unit's budget.ts) without loading its ffmpeg runtime or the media proxy", async () => {
    const leaf = await import("../../providers/audio/speaker-map-budget.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.speakerMapJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("speaker-map")
  })
})

// Speaker View's renderer is the EDL timeline (`edl-timeline.ts`, which pulls
// ffmpeg-utils): its budget must reach the registry through the pure leaf only.
describe("the speaker-view budget leaf", () => {
  it("the registry reaches speaker-view's budget without loading the timeline runtime", async () => {
    const leaf = await import("../../providers/video/speaker-view-budget.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.speakerViewJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("speaker-view")
  })
})

// Speaker Frames' handler is the private plugin's; its runtime is the media
// proxy and the face detector (onnxruntime-node). The mocks above throw on any
// of them: the registry reaches its budget through the pure leaf only.
describe("the speaker-frames budget leaf", () => {
  it("the registry reaches speaker-frames' budget without loading the proxy, the detector or onnxruntime", async () => {
    const leaf = await import("../../providers/video/speaker-frames-budget.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.speakerFramesJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("speaker-frames")
  })
})

// Split into Chunks' runtime (`split-media.ts`) pulls ffmpeg-utils; its plan
// and budget are a pure leaf the registry reaches on its own.
describe("the split-media budget leaf", () => {
  it("the registry reaches split-media's budget without loading its ffmpeg runtime", async () => {
    const leaf = await import("../../providers/video/split-media-plan.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.splitMediaJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("split-media")
  })
})

// Video Upscale's budget (a route-made draft's 4K finish) is the leaf the
// route's read loop shares; the mocks above throw on storage, supabase, config
// and ffmpeg, so the registry reaching it proves it pure.
describe("the route-finish budget leaf", () => {
  it("the registry reaches Video Upscale's budget without loading storage, supabase, config or ffmpeg", async () => {
    const leaf = await import("../route-finish-budget.js")
    const registry = await import("../job-budget.js")
    expect(typeof leaf.videoUpscaleJobBudgetMs).toBe("function")
    expect(registry.BUDGETED_JOB_NAMES).toContain("video-upscale")
  })
})

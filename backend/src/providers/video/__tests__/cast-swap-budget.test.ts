// cast-swap's declared budget: a fixed bound per run shape — a full clip, or a
// 4-second preview (`preview: true`). Its handler is a private plugin's, so the
// video worker's heartbeat reads this through the registry (`lib/job-budget.ts`).
import { describe, it, expect } from "vitest"
import {
  CAST_SWAP_ENGINE_TAKE_MS,
  CAST_SWAP_FACE_CHECK_LADDER_MS,
  CAST_SWAP_FULL_BUDGET_MS,
  CAST_SWAP_LONG_CLIP_MS,
  CAST_SWAP_MASK_ALWAYS_BUDGET_MS,
  CAST_SWAP_MASK_AUTO_BUDGET_MS,
  CAST_SWAP_PRECISE_UPSCALE_MAX_WAIT_MS,
  CAST_SWAP_PRECISE_UPSCALE_WAIT_MS,
  CAST_SWAP_PREVIEW_BUDGET_MS,
  CAST_SWAP_PREVIEW_SOUNDLESS_RETRY_MS,
  CAST_SWAP_SOUNDLESS_RETRY_MS,
  castSwapJobBudgetMs,
} from "../cast-swap-budget.js"
import { declaredJobBudgetMs, nodeCeilings } from "../../../lib/job-budget.js"
import { NODE_TIMEOUT_MS } from "../../../services/workflow-engine/types.js"

const MINUTE = 60_000
/** The face check's ladder: two more 90-minute engine runs (2026-11-23). */
const LADDER = 180 * MINUTE
/** The soundless retry on a run of the whole clip (decided 2026-11-29): one more take's 90 minutes and the copies' 10. */
const RETRY = 100 * MINUTE
/** A full clip: its run (120) and the soundless retry. */
const FULL = 120 * MINUTE + RETRY
/** A preview: its run (30) and one more preview-length take (30). */
const PREVIEW = 60 * MINUTE
/** The masked bounds (the plugin's `maskedHeartbeatMaxMs`) plus the Precise upscale's 15 minutes (2026-11-22),
 *  the face check's ladder (2026-11-23) and the soundless retry (2026-11-29). */
const ALWAYS = 165 * MINUTE + LADDER + RETRY
const AUTO = 255 * MINUTE + LADDER + RETRY

describe("cast-swap job budget", () => {
  it("budget is 220 min, 60 min for a preview", () => {
    expect(CAST_SWAP_FULL_BUDGET_MS).toBe(220 * MINUTE)
    expect(CAST_SWAP_PREVIEW_BUDGET_MS).toBe(60 * MINUTE)
    expect(castSwapJobBudgetMs({ videoUrl: "https://x.test/clip.mp4" })).toBe(FULL)
    expect(castSwapJobBudgetMs({ preview: false })).toBe(FULL)
    expect(castSwapJobBudgetMs({ preview: true, previewStart: 3 })).toBe(PREVIEW)
  })

  it("only `preview === true` is a preview; a non-object payload reads as a full run", () => {
    expect(castSwapJobBudgetMs({ preview: "true" })).toBe(FULL)
    expect(castSwapJobBudgetMs({ preview: 1 })).toBe(FULL)
    expect(castSwapJobBudgetMs(null)).toBe(FULL)
    expect(castSwapJobBudgetMs(undefined)).toBe(FULL)
    expect(castSwapJobBudgetMs("cast-swap")).toBe(FULL)
  })

  it("face masking off or absent leaves the budget exactly as it was", () => {
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "off" } })).toBe(FULL)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "off" }, preview: true })).toBe(PREVIEW)
    expect(castSwapJobBudgetMs({ videoUrl: "https://x.test/clip.mp4" })).toBe(FULL)
    expect(castSwapJobBudgetMs({ preview: true })).toBe(PREVIEW)
  })

  it("face masking \"always\" is 445 min, \"auto\" 535 min (each with the Precise upscale's 15, the face check's ladder of 180 and the soundless retry's 100)", () => {
    expect(CAST_SWAP_MASK_ALWAYS_BUDGET_MS).toBe(ALWAYS)
    expect(CAST_SWAP_MASK_AUTO_BUDGET_MS).toBe(AUTO)
    expect(ALWAYS).toBe(445 * MINUTE)
    expect(AUTO).toBe(535 * MINUTE)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" } })).toBe(ALWAYS)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "auto", padding: 0.2 } })).toBe(AUTO)
  })

  it("a masked preview takes the masking bound — its mask jobs and retry child run all the same", () => {
    expect(castSwapJobBudgetMs({ preview: true, faceMasking: { mode: "always" } })).toBe(ALWAYS)
    expect(castSwapJobBudgetMs({ preview: true, faceMasking: { mode: "auto" } })).toBe(AUTO)
  })

  it("an unreadable faceMasking reads as off", () => {
    for (const faceMasking of [null, "always", "auto", 1, true, [], {}, { mode: "ALWAYS" }, { mode: 1 }, { mode: null }, { mode: "sometimes" }]) {
      expect(castSwapJobBudgetMs({ faceMasking })).toBe(FULL)
      expect(castSwapJobBudgetMs({ faceMasking, preview: true })).toBe(PREVIEW)
    }
  })

  it("a trend run's saved input_data (`__faceMasking`) is read when `faceMasking` is absent", () => {
    expect(castSwapJobBudgetMs({ __faceMasking: { mode: "always" } })).toBe(ALWAYS)
    expect(castSwapJobBudgetMs({ __faceMasking: { mode: "auto" }, preview: true })).toBe(AUTO)
    expect(castSwapJobBudgetMs({ __faceMasking: { mode: "off" } })).toBe(FULL)
    expect(castSwapJobBudgetMs({ __faceMasking: "auto", preview: true })).toBe(PREVIEW)
    // `faceMasking` present wins, even when it reads as off.
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "off" }, __faceMasking: { mode: "auto" } })).toBe(FULL)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" }, __faceMasking: { mode: "auto" } })).toBe(ALWAYS)
    expect(declaredJobBudgetMs("cast-swap", { __faceMasking: { mode: "auto" } })).toBe(AUTO)
  })

  it("a depth-reference run takes the \"auto\" bound — it may edit again after a refusal (mask, then a second edit)", () => {
    // A direct Motion run.
    expect(castSwapJobBudgetMs({ style: "motion" })).toBe(AUTO)
    expect(castSwapJobBudgetMs({ style: "motion", preview: true })).toBe(AUTO)
    expect(declaredJobBudgetMs("cast-swap", { style: "motion" })).toBe(AUTO)
    expect(castSwapJobBudgetMs({ style: "motion", faceMasking: { mode: "always" } })).toBe(AUTO)
    // A Precise run with an art style that the route makes the Flex way keeps its style: its Full depth (or, on the
    // original path, its style-only mark) gives it the Flex run's bound, as `style: "motion"` gave it before.
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always", source: "full-depth" } })).toBe(AUTO)
    expect(castSwapJobBudgetMs({ styleOnly: "original", promptStyle: "flexible" })).toBe(castSwapJobBudgetMs({ style: "motion", styleOnly: "original" }))
    expect(castSwapJobBudgetMs({ styleOnly: "original" })).toBe(AUTO)
    // A full-depth trend run: the queue payload, and its saved input_data.
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always", source: "full-depth" } })).toBe(AUTO)
    expect(castSwapJobBudgetMs({ __faceMasking: { mode: "always", source: "full-depth" }, preview: true })).toBe(AUTO)
    expect(declaredJobBudgetMs("cast-swap-full-quality", { __faceMasking: { mode: "always", source: "full-depth" } })).toBe(AUTO)
  })

  it("a faces or keep-people trend run keeps its mode's bound", () => {
    for (const source of ["faces", "keep-people", undefined, "FULL-DEPTH", 1]) {
      expect(castSwapJobBudgetMs({ faceMasking: { mode: "always", source } })).toBe(ALWAYS)
      expect(castSwapJobBudgetMs({ __faceMasking: { mode: "always", source } })).toBe(ALWAYS)
    }
    // `faceMasking` present wins over the saved one.
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" }, __faceMasking: { mode: "always", source: "full-depth" } })).toBe(ALWAYS)
  })

  it("Precise (or no style, or an unreadable one) leaves the budget exactly as it was", () => {
    for (const style of ["precise", undefined, "MOTION", 1, null, {}]) {
      expect(castSwapJobBudgetMs({ style })).toBe(FULL)
      expect(castSwapJobBudgetMs({ style, preview: true })).toBe(PREVIEW)
      expect(castSwapJobBudgetMs({ style, faceMasking: { mode: "always" } })).toBe(ALWAYS)
      expect(castSwapJobBudgetMs({ style, faceMasking: { mode: "auto" } })).toBe(AUTO)
    }
  })

  it("the Full Quality redo and the registry read face masking too", () => {
    expect(declaredJobBudgetMs("cast-swap", { faceMasking: { mode: "always" } })).toBe(ALWAYS)
    expect(declaredJobBudgetMs("cast-swap-full-quality", { faceMasking: { mode: "auto" } })).toBe(AUTO)
  })

  it("a full clip exceeds the 90-minute default — the reason it declares one at all", () => {
    expect(CAST_SWAP_FULL_BUDGET_MS).toBeGreaterThan(NODE_TIMEOUT_MS)
  })

  it("a full clip's bound covers the default heartbeat plus the Precise upscale's wait", () => {
    expect(CAST_SWAP_PRECISE_UPSCALE_WAIT_MS).toBe(15 * MINUTE)
    expect(CAST_SWAP_FULL_BUDGET_MS).toBeGreaterThanOrEqual(NODE_TIMEOUT_MS + CAST_SWAP_PRECISE_UPSCALE_WAIT_MS)
    expect(CAST_SWAP_FACE_CHECK_LADDER_MS).toBe(LADDER)
    expect(CAST_SWAP_MASK_ALWAYS_BUDGET_MS).toBe(150 * MINUTE + LADDER + CAST_SWAP_SOUNDLESS_RETRY_MS + CAST_SWAP_PRECISE_UPSCALE_WAIT_MS)
    expect(CAST_SWAP_MASK_AUTO_BUDGET_MS).toBe(240 * MINUTE + LADDER + CAST_SWAP_SOUNDLESS_RETRY_MS + CAST_SWAP_PRECISE_UPSCALE_WAIT_MS)
  })

  it("a run naming a target but recording no wait adds the engine's 45-minute cap to the preview and full-clip bounds and the masked ones", () => {
    for (const t of ["720p", "1080p", "4k"]) {
      expect(castSwapJobBudgetMs({ preview: true, preciseUpscale: t })).toBe(PREVIEW + 45 * MINUTE)
      expect(castSwapJobBudgetMs({ preciseUpscale: t })).toBe(FULL + 45 * MINUTE)
      expect(castSwapJobBudgetMs({ preview: true, __castSwapPreciseUpscale: t })).toBe(PREVIEW + 45 * MINUTE)
      expect(declaredJobBudgetMs("cast-swap-full-quality", { __castSwapPreciseUpscale: t })).toBe(FULL + 45 * MINUTE)
      expect(castSwapJobBudgetMs({ preciseUpscale: t, faceMasking: { mode: "always" } })).toBe(195 * MINUTE + LADDER + RETRY)
      expect(castSwapJobBudgetMs({ preciseUpscale: t, faceMasking: { mode: "auto" } })).toBe(285 * MINUTE + LADDER + RETRY)
    }
  })

  it("a recorded wait (queued or stored) is rounded up to whole minutes, at most 45, on every bound", () => {
    // 21.2 minutes waits 22 one-minute slices.
    const wait = 21.2 * MINUTE
    const rounded = 22 * MINUTE
    for (const rec of [{ preciseUpscaleWaitMs: wait }, { __castSwapUpscaleWaitMs: wait }]) {
      expect(castSwapJobBudgetMs({ preview: true, preciseUpscale: "4k", ...rec })).toBe(PREVIEW + rounded)
      expect(castSwapJobBudgetMs({ ...rec })).toBe(FULL + rounded)
      expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" }, ...rec })).toBe(150 * MINUTE + LADDER + RETRY + rounded)
      expect(castSwapJobBudgetMs({ faceMasking: { mode: "auto" }, ...rec })).toBe(240 * MINUTE + LADDER + RETRY + rounded)
      expect(castSwapJobBudgetMs({ style: "motion", ...rec })).toBe(240 * MINUTE + LADDER + RETRY + rounded)
      expect(declaredJobBudgetMs("cast-swap-full-quality", { __castSwapPreciseUpscale: "4k", ...rec })).toBe(FULL + rounded)
    }
    // A whole-minute wait is kept as it is; the queued wait wins over the stored one; past the cap it counts 45 min.
    expect(castSwapJobBudgetMs({ preciseUpscaleWaitMs: 10 * MINUTE, __castSwapUpscaleWaitMs: 30 * MINUTE })).toBe(FULL + 10 * MINUTE)
    expect(castSwapJobBudgetMs({ preciseUpscaleWaitMs: 90 * MINUTE })).toBe(FULL + CAST_SWAP_PRECISE_UPSCALE_MAX_WAIT_MS)
    expect(CAST_SWAP_PRECISE_UPSCALE_MAX_WAIT_MS).toBe(45 * MINUTE)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "auto" }, __castSwapUpscaleWaitMs: 2 * 60 * MINUTE })).toBe(285 * MINUTE + LADDER + RETRY)
  })

  it("a wait that is not a positive number is no recorded wait", () => {
    for (const v of [0, -5, "600000", null, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(castSwapJobBudgetMs({ preciseUpscaleWaitMs: v })).toBe(FULL)
      expect(castSwapJobBudgetMs({ preview: true, preciseUpscale: "1080p", __castSwapUpscaleWaitMs: v })).toBe(PREVIEW + 45 * MINUTE)
      expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" }, preciseUpscaleWaitMs: v })).toBe(ALWAYS)
    }
  })

  it("a run without the step, or with a value that is no Topaz target, keeps the preview and full-clip bounds exactly", () => {
    for (const v of [undefined, null, "off", "8k", true, 1080, {}]) {
      expect(castSwapJobBudgetMs({ preview: true, preciseUpscale: v })).toBe(PREVIEW)
      expect(castSwapJobBudgetMs({ preciseUpscale: v, __castSwapPreciseUpscale: v })).toBe(FULL)
      // A masked run keeps the flat 15 minutes.
      expect(castSwapJobBudgetMs({ preciseUpscale: v, faceMasking: { mode: "always" } })).toBe(ALWAYS)
    }
  })

  it("is registered under its job name", () => {
    expect(declaredJobBudgetMs("cast-swap", {})).toBe(FULL)
    expect(declaredJobBudgetMs("cast-swap", { preview: true })).toBe(PREVIEW)
  })

  it("the Full Quality redo (`cast-swap-full-quality`) declares the same full-clip bound", () => {
    expect(declaredJobBudgetMs("cast-swap-full-quality", {})).toBe(FULL)
    expect(declaredJobBudgetMs("cast-swap-full-quality", { fullQualityOf: "job-1" })).toBe(FULL)
  })
})

/**
 * The soundless retry (decided 2026-11-29): a take refused for its sound is sent once more in the same job without
 * the sound, before any masked retry. The engine grows its keep-alive by one more take's wait and the copies of the
 * videos when it sends it; whether it may is decided in the engine, so every bound allows for it.
 */
describe("cast-swap job budget: the soundless retry", () => {
  it("is one engine take (90 min) and the copies' ffmpeg step (10 min), the engine's own addition; the face check's ladder is two takes", () => {
    expect(CAST_SWAP_ENGINE_TAKE_MS).toBe(90 * MINUTE)
    expect(CAST_SWAP_SOUNDLESS_RETRY_MS).toBe(CAST_SWAP_ENGINE_TAKE_MS + 10 * MINUTE)
    expect(CAST_SWAP_SOUNDLESS_RETRY_MS).toBe(RETRY)
    expect(CAST_SWAP_FACE_CHECK_LADDER_MS).toBe(2 * CAST_SWAP_ENGINE_TAKE_MS)
  })

  it("every run of the whole clip carries it once: full, masked, a depth reference, a Full Quality redo, an unreadable payload", () => {
    expect(CAST_SWAP_FULL_BUDGET_MS).toBe(120 * MINUTE + CAST_SWAP_SOUNDLESS_RETRY_MS)
    expect(castSwapJobBudgetMs(null)).toBe(120 * MINUTE + CAST_SWAP_SOUNDLESS_RETRY_MS)
    expect(declaredJobBudgetMs("cast-swap-full-quality", {})).toBe(120 * MINUTE + CAST_SWAP_SOUNDLESS_RETRY_MS)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "always" } })).toBe(165 * MINUTE + LADDER + CAST_SWAP_SOUNDLESS_RETRY_MS)
    expect(castSwapJobBudgetMs({ faceMasking: { mode: "auto" } })).toBe(255 * MINUTE + LADDER + CAST_SWAP_SOUNDLESS_RETRY_MS)
    expect(castSwapJobBudgetMs({ style: "motion" })).toBe(255 * MINUTE + LADDER + CAST_SWAP_SOUNDLESS_RETRY_MS)
  })

  it("a workflow node running a full clip holds its take, the retried take and the copies, with the fit's room kept", () => {
    const { processingMs, pollAbsoluteMs } = nodeCeilings(declaredJobBudgetMs("cast-swap", {}))
    expect(processingMs).toBe(FULL)
    expect(processingMs).toBeGreaterThanOrEqual(2 * CAST_SWAP_ENGINE_TAKE_MS + 10 * MINUTE + (120 * MINUTE - CAST_SWAP_ENGINE_TAKE_MS))
    expect(pollAbsoluteMs).toBeGreaterThanOrEqual(processingMs)
  })

  it("an unmasked preview adds one more preview-length take, never a whole clip's wait: 90-minute clocks without the upscale step", () => {
    expect(CAST_SWAP_PREVIEW_SOUNDLESS_RETRY_MS).toBe(30 * MINUTE)
    expect(CAST_SWAP_PREVIEW_BUDGET_MS).toBe(2 * 30 * MINUTE)
    expect(CAST_SWAP_PREVIEW_BUDGET_MS).toBeLessThan(120 * MINUTE)
    // Every reader floors a budget at the default, so a preview's node and heartbeat stay at 90 minutes.
    expect(CAST_SWAP_PREVIEW_BUDGET_MS).toBeLessThanOrEqual(NODE_TIMEOUT_MS)
    expect(nodeCeilings(declaredJobBudgetMs("cast-swap", { preview: true })).processingMs).toBe(NODE_TIMEOUT_MS)
    // With the upscale step its wait still comes on top: at most 105 minutes (it was 75, read as 90).
    expect(nodeCeilings(declaredJobBudgetMs("cast-swap", { preview: true, preciseUpscale: "4k" })).processingMs).toBe(105 * MINUTE)
  })
})

/**
 * A long clip (decided 2026-11-25 and 2026-11-27): a source of 30 s to 2 minutes the engine runs in parts and joins,
 * its plan queued as `longClip` and stored hidden as `__longClip`. Its job takes its run shape's bound plus the plan
 * over the whole clip (10 + 6 min) and the join (15 min); the parts run at once, so one run's bound covers them.
 */
describe("cast-swap job budget: a long clip", () => {
  /** The route's plan of a 2-minute source at 24 fps: 5 parts of 24 s. */
  const PLAN = { v: 1, sourceSec: 120, videoSec: 120, fps: 24, byFrame: true, parts: [0, 1, 2, 3, 4].map((k) => ({ startFrame: k * 576, frames: 576, startSec: k * 24, sec: 24 })) }
  /** A 31 s source: 2 parts. */
  const SHORT_PLAN = { v: 1, sourceSec: 31, videoSec: 31, fps: 25, byFrame: true, parts: [{ startFrame: 0, frames: 388 }, { startFrame: 388, frames: 387 }] }

  it("adds 31 minutes: the plan over the whole clip and the join", () => {
    expect(CAST_SWAP_LONG_CLIP_MS).toBe(31 * MINUTE)
  })

  it("adds them to the bound its run shape takes, the slowest part being one run's bound whatever the part count", () => {
    for (const plan of [PLAN, SHORT_PLAN]) {
      expect(castSwapJobBudgetMs({ longClip: plan })).toBe(FULL + 31 * MINUTE)
      expect(castSwapJobBudgetMs({ longClip: plan, faceMasking: { mode: "always" } })).toBe(ALWAYS + 31 * MINUTE)
      expect(castSwapJobBudgetMs({ longClip: plan, faceMasking: { mode: "auto" } })).toBe(AUTO + 31 * MINUTE)
    }
  })

  it("holds one part's soundless retry once, however many parts: they run at once (251 min against the engine's ~215)", () => {
    // The engine's worst long clip: the plan (16), a take (90), its retried take (90), the join (15) and the fit.
    const engineWorst = 16 * MINUTE + 2 * CAST_SWAP_ENGINE_TAKE_MS + 15 * MINUTE + 4 * MINUTE
    expect(castSwapJobBudgetMs({ longClip: PLAN })).toBe(251 * MINUTE)
    expect(castSwapJobBudgetMs({ longClip: PLAN })).toBeGreaterThanOrEqual(engineWorst)
    expect(castSwapJobBudgetMs({ longClip: PLAN })).toBe(castSwapJobBudgetMs({ longClip: SHORT_PLAN }))
    expect(castSwapJobBudgetMs({ longClip: PLAN })).toBe(castSwapJobBudgetMs({})! + CAST_SWAP_LONG_CLIP_MS)
  })

  it("keeps the one upscale of the joined take: the wait the route recorded, else the cap for a named target", () => {
    expect(castSwapJobBudgetMs({ longClip: PLAN, preciseUpscale: "4k", preciseUpscaleWaitMs: 44 * MINUTE + 1 })).toBe(FULL + (45 + 31) * MINUTE)
    expect(castSwapJobBudgetMs({ longClip: PLAN, preciseUpscale: "1080p" })).toBe(FULL + (45 + 31) * MINUTE)
    expect(castSwapJobBudgetMs({ __longClip: PLAN, __castSwapPreciseUpscale: "1080p", __castSwapUpscaleWaitMs: 20 * MINUTE })).toBe(FULL + (20 + 31) * MINUTE)
  })

  it("reads the stored plan (`__longClip`) when the queued one is absent, as a row reader passes input_data", () => {
    expect(castSwapJobBudgetMs({ __longClip: PLAN })).toBe(FULL + 31 * MINUTE)
    expect(declaredJobBudgetMs("cast-swap", { __longClip: PLAN, faceMasking: { mode: "always" } })).toBe(ALWAYS + 31 * MINUTE)
    expect(declaredJobBudgetMs("cast-swap", { longClip: PLAN })).toBe(FULL + 31 * MINUTE)
  })

  it("a preview or a plan the engine would not make adds nothing: the bound is exactly today's", () => {
    expect(castSwapJobBudgetMs({ longClip: PLAN, preview: true })).toBe(PREVIEW)
    const broken: unknown[] = [
      null,
      "plan",
      [],
      {},
      { ...PLAN, v: 2 },
      { ...PLAN, sourceSec: 0 },
      { ...PLAN, videoSec: "120" },
      { ...PLAN, fps: Number.NaN },
      { ...PLAN, byFrame: "yes" },
      { ...PLAN, parts: PLAN.parts.slice(0, 1) },
      { ...PLAN, parts: "5" },
      { ...PLAN, parts: [PLAN.parts[0], { startFrame: 600, frames: 576 }] },
      { ...PLAN, parts: [PLAN.parts[0], { startFrame: 576, frames: 0 }] },
      { ...PLAN, parts: [PLAN.parts[0], null] },
    ]
    for (const plan of broken) {
      expect(castSwapJobBudgetMs({ longClip: plan }), JSON.stringify(plan)).toBe(FULL)
      expect(castSwapJobBudgetMs({ __longClip: plan, faceMasking: { mode: "always" } }), JSON.stringify(plan)).toBe(ALWAYS)
    }
    // A queued key that is present decides, as `faceMasking` does over `__faceMasking`.
    expect(castSwapJobBudgetMs({ longClip: null, __longClip: PLAN })).toBe(FULL)
  })
})

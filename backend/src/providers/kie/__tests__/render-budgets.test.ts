// @test-watches backend/src/providers/kie/video.ts
/**
 * Each KIE video model may declare its own poll budget as data
 * (`renderBudget` on its KieModelConfig), from a measured render. These hold
 * the declarations to the rule long-render.ts applies: one budget per model
 * across both video maps, only where a runner reads it, and every model
 * without one on today's standard ceiling and reconcile kind.
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { isVeoProvider } from "@nodaro/shared/models"
import * as kieModels from "../models.js"
import { KIE_TEXT_TO_VIDEO_MODELS, KIE_VIDEO_MODELS, type KieModelConfig } from "../models.js"
import { isLongKieVideoRender, kieRenderBudget, longRenderPollAttempts } from "../long-render.js"
import { MAX_POLL_ATTEMPTS_VIDEO, pollDelay } from "../poll-delay.js"
import { providerKindForVideoModel } from "../../../lib/reconcile/provider-kind.js"
import { STALE_THRESHOLD_MS } from "../../../lib/reconcile/types.js"

const VIDEO_MAPS = { KIE_VIDEO_MODELS, KIE_TEXT_TO_VIDEO_MODELS } as const
const videoKeys = [...new Set([...Object.keys(KIE_VIDEO_MODELS), ...Object.keys(KIE_TEXT_TO_VIDEO_MODELS)])].sort()
const waitedMs = (attempts: number) => Array.from({ length: attempts }, (_, i) => pollDelay(i + 1)).reduce((a, b) => a + b, 0)

/** Runs these lanes send through their own pollers (kling3-client, runVeoTask, runway-client), which do not read a render budget. */
const OWN_POLLER = (key: string) => key === "kling-3.0" || isVeoProvider(key) || key.startsWith("runway")

describe("KIE video render budgets (renderBudget)", () => {
  it("are declared on the models with a measured render, and no other", () => {
    expect(videoKeys.filter((k) => kieRenderBudget(k))).toEqual(["happywan", "happywan-prime", "kling-4", "kling-4-keyframes", "magi-2", "seedance-2-5"])
  })

  it("a model in both video maps declares the same budget in each", () => {
    for (const key of videoKeys) {
      const i2v = KIE_VIDEO_MODELS[key]
      const t2v = KIE_TEXT_TO_VIDEO_MODELS[key]
      if (i2v && t2v) expect(i2v.renderBudget, key).toEqual(t2v.renderBudget)
    }
  })

  it("are declared only on image- and text-to-video models whose runner reads them", () => {
    for (const [name, map] of Object.entries(kieModels)) {
      if (!name.startsWith("KIE_") || !name.endsWith("_MODELS") || typeof map !== "object" || map === null) continue
      for (const [key, cfg] of Object.entries(map as Record<string, KieModelConfig>)) {
        if (!cfg || typeof cfg !== "object" || !("renderBudget" in cfg) || !cfg.renderBudget) continue
        expect(name in VIDEO_MAPS, `${name}.${key}`).toBe(true)
        expect(OWN_POLLER(key), `${key} polls through its own client`).toBe(false)
      }
    }
  })

  it("each budget is a positive measure with its evidence", () => {
    for (const key of videoKeys) {
      const budget = kieRenderBudget(key)
      if (!budget) continue
      expect(budget.secPerOutputSec, key).toBeGreaterThan(0)
      expect(budget.margin, key).toBeGreaterThanOrEqual(1)
      expect(budget.measured.trim().length, key).toBeGreaterThan(0)
    }
  })

  it("the long kind's staleness threshold is above every budget's longest poll", () => {
    for (const key of videoKeys) {
      if (!kieRenderBudget(key)) continue
      const longest = longRenderPollAttempts(key, { resolution: "4k", dynamic_range: "hdr", duration: 0 }, MAX_POLL_ATTEMPTS_VIDEO)
      expect(STALE_THRESHOLD_MS["kie-long-video"], key).toBeGreaterThan(waitedMs(longest))
    }
  })

  it("a model without one keeps the standard ceiling and its own kind at every size and length", () => {
    for (const key of videoKeys) {
      if (kieRenderBudget(key)) continue
      for (const run of [{ resolution: "4k", dynamic_range: "hdr", duration: 30 }, { resolution: "1080p", duration: 0 }, {}]) {
        expect(longRenderPollAttempts(key, run, MAX_POLL_ATTEMPTS_VIDEO), key).toBe(MAX_POLL_ATTEMPTS_VIDEO)
      }
      expect(isLongKieVideoRender(key, "4k", 30, "hdr"), key).toBe(false)
      expect(providerKindForVideoModel(key, { resolution: "4k", dynamicRange: "hdr", duration: 30 }), key).not.toBe("kie-long-video")
    }
  })

  it("Kling 4.0 Flash (720p only, no HDR) is not covered", () => {
    expect(providerKindForVideoModel("kling-4-flash", { resolution: "4k", dynamicRange: "hdr", duration: 20 })).toBe("kie-standard")
  })

  it("Kling 4.0 at 4K or in HDR is a long render at every length; at 720p / 1080p SDR it is not", () => {
    for (const model of ["kling-4", "kling-4-keyframes"]) {
      expect(providerKindForVideoModel(model, { resolution: "4k", duration: 3 })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "4K" })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "1080p", dynamicRange: "hdr" })).toBe("kie-long-video")
      expect(providerKindForVideoModel(model, { resolution: "1080p", duration: 30 })).toBe("kie-standard")
      expect(providerKindForVideoModel(model, { resolution: "2160p" })).toBe("kie-standard")
      expect(providerKindForVideoModel(model)).toBe("kie-standard")
    }
  })
})

/**
 * HappyWan and HappyWan Prime (decided 2026-12-10): a 45 s 1080p run took 885 s
 * from its creation to its completion on staging, past the standard ceiling.
 */
describe("HappyWan's render budget", () => {
  const MEASURED_45S_MS = 885_000
  const polledMs = (model: string, input: Record<string, unknown>) => waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO))

  it.each(["happywan", "happywan-prime"])("%s: a 45 s run is polled for at least twice the measured render, at every size", (model) => {
    for (const resolution of ["480P", "720P", "1080P"]) {
      expect(polledMs(model, { resolution, duration: 45 }), resolution).toBeGreaterThanOrEqual(2 * MEASURED_45S_MS)
    }
  })

  it.each(["happywan", "happywan-prime"])("%s: an Auto run (duration -1) is polled as the model's longest clip, 45 s", (model) => {
    const longest = polledMs(model, { resolution: "1080P", duration: 45 })
    expect(polledMs(model, { resolution: "1080P", duration: -1 })).toBe(longest)
    // A reference run at Auto is not an edit.
    expect(polledMs(model, { resolution: "1080P", duration: -1, reference_task_type: "reference" })).toBe(longest)
  })

  it.each(["happywan", "happywan-prime"])("%s: a short run keeps the standard ceiling and kind", (model) => {
    expect(longRenderPollAttempts(model, { resolution: "1080P", duration: 5 }, MAX_POLL_ATTEMPTS_VIDEO)).toBe(MAX_POLL_ATTEMPTS_VIDEO)
    expect(longRenderPollAttempts(model, {}, MAX_POLL_ATTEMPTS_VIDEO)).toBe(MAX_POLL_ATTEMPTS_VIDEO)
    expect(providerKindForVideoModel(model, { resolution: "1080p", duration: 28 })).toBe("kie-standard")
    expect(providerKindForVideoModel(model, { resolution: "1080p" })).toBe("kie-standard")
  })

  it.each(["happywan", "happywan-prime"])("%s: a run past the standard ceiling, an Auto run and an edit are recorded as long renders", (model) => {
    for (const duration of [29, 45, -1]) {
      expect(providerKindForVideoModel(model, { resolution: "480p", duration }), String(duration)).toBe("kie-long-video")
    }
  })

  it("the reconcile threshold of a long render is past the longest poll plus a stored preview's encode", () => {
    expect(STALE_THRESHOLD_MS["kie-long-video"] - polledMs("happywan", { resolution: "1080P", duration: 45 })).toBeGreaterThanOrEqual(30 * 60_000)
  })
})

/**
 * A HappyWan edit (a Video to Video edit: the request declares
 * `reference_task_type: "edit"` and sends `duration: -1`, the clip's own
 * length) renders far slower than a generation of the same length. Measured
 * edits: 4 to 6 s clips took 5.6 to 19.9 min, a 40 s clip 29.9 min (regular);
 * a 6 s clip 5.1 min (Prime). An edit waits what it waited before edits had a
 * curve of their own, or 1.5 times the longest render measured for its length
 * if that is longer (flat up to 6 s, straight to 40 s and on the same slope
 * past it; Prime's measures are the regular ones scaled by its 6 s edit,
 * 5.1 / 19.9), never past the long kind's staleness threshold less the 30
 * minutes the reconcile keeps to deliver a late finish.
 */
describe("HappyWan's edit budget", () => {
  const MIN = 60_000
  /** What the reconcile keeps after the longest poll: the window to deliver a late finish before the job is failed and refunded. */
  const RECOVERY_WINDOW_MS = 30 * MIN
  const CAP_MS = STALE_THRESHOLD_MS["kie-long-video"] - RECOVERY_WINDOW_MS
  /** The longest wait the poll grid gives at or under `ms`. */
  const gridUnder = (ms: number) => {
    let attempts = 0
    while (waitedMs(attempts + 1) <= ms) attempts++
    return waitedMs(attempts)
  }
  const polledMs = (model: string, input: Record<string, unknown>) => waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO))
  /** The longest regular edit measured for `sec` of clip, in ms. */
  const regularMeasuredMs = (sec: number) => (sec <= 6 ? 19.9 * MIN : 19.9 * MIN + (sec - 6) * (10 * MIN / 34))
  const measuredMs = (model: string, sec: number) => (model === "happywan" ? regularMeasuredMs(sec) : regularMeasuredMs(sec) * (5.1 / 19.9))
  /** The edit's body as HappyWan's request carries it, with the clip's length known (or not) to the poll. */
  const editInput = { resolution: "1080P", duration: -1, aspect_ratio: "adaptive", reference_task_type: "edit" }
  const editPolledMs = (model: string, clipSec: number | undefined) =>
    waitedMs(longRenderPollAttempts(model, editInput, MAX_POLL_ATTEMPTS_VIDEO, clipSec === undefined ? {} : { referenceVideoSec: [clipSec] }))

  /**
   * What each HappyWan edit waited before edits had a curve of their own, read
   * from long-render.ts before the change (both models had the same budget):
   * by how the edit is declared, then by `duration` (rows: -1, 0, 6, 15, 30,
   * 40, 45, none sent), then by the clip lengths the poll was told (columns:
   * none, 6, 20, 40, 45, unknown). `reference_task_type` (HappyWan's own
   * request) was not read as an edit then; the routed key and the edit
   * context were.
   */
  const DURATIONS = [-1, 0, 6, 15, 30, 40, 45, undefined] as const
  const CLIPS = [undefined, [6], [20], [40], [45], [null]] as const
  const MARKERS: Record<string, { input: Record<string, unknown>; ctx: { edit?: boolean } }> = {
    reference_task_type: { input: { reference_task_type: "edit" }, ctx: {} },
    omni_reference_task_type: { input: { omni_reference_task_type: "edit" }, ctx: {} },
    "edit context": { input: {}, ctx: { edit: true } },
  }
  const A = 1_802_000
  const S = 1_132_000
  const READ_AS_EDIT = [[A, S, S, 1_602_000, A, A], [A, S, S, 1_602_000, A, A], [S, S, S, S, S, S], [S, S, S, S, S, S], Array(6).fill(1_202_000), Array(6).fill(1_602_000), Array(6).fill(A), [S, S, S, S, S, S]]
  const BEFORE: Record<string, number[][]> = {
    reference_task_type: [Array(6).fill(A), Array(6).fill(A), Array(6).fill(S), Array(6).fill(S), Array(6).fill(1_202_000), Array(6).fill(1_602_000), Array(6).fill(A), Array(6).fill(S)],
    omni_reference_task_type: READ_AS_EDIT,
    "edit context": READ_AS_EDIT,
  }
  const everyEdit = function* () {
    for (const model of ["happywan", "happywan-prime"]) {
      for (const [marker, { input: mark, ctx }] of Object.entries(MARKERS)) {
        for (const [di, duration] of DURATIONS.entries()) {
          for (const [ci, clips] of CLIPS.entries()) {
            const input = { resolution: "1080P", ...(duration === undefined ? {} : { duration }), ...mark }
            const context = { ...ctx, ...(clips === undefined ? {} : { referenceVideoSec: [...clips] }) }
            yield { key: `${model} | ${marker} | duration ${String(duration)} | clips ${clips === undefined ? "none" : String(clips[0])}`, model, input, context, before: BEFORE[marker]![di]![ci]! }
          }
        }
      }
    }
  }

  it("no edit of either model waits less than it did before, at any length, clip or declaration", () => {
    let compared = 0
    for (const { key, model, input, context, before } of everyEdit()) {
      expect(waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO, context)), key).toBeGreaterThanOrEqual(before)
      compared += 1
    }
    expect(compared).toBe(288)
  })

  it("every edit of either model leaves the reconcile 30 minutes after its poll to deliver a late finish", () => {
    for (const { key, model, input, context } of everyEdit()) {
      expect(STALE_THRESHOLD_MS["kie-long-video"] - waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO, context)), key).toBeGreaterThanOrEqual(30 * 60_000)
    }
    for (const model of ["happywan", "happywan-prime"]) {
      for (let sec = 1; sec <= 45; sec++) expect(STALE_THRESHOLD_MS["kie-long-video"] - editPolledMs(model, sec), `${model} ${sec} s`).toBeGreaterThanOrEqual(30 * 60_000)
    }
  })

  it("the edit is read under the key HappyWan's request carries (`reference_task_type`), and under the routed body's", () => {
    // Read as an edit, a 40 s clip is polled on the edit curve, past a generation of the model's longest clip.
    expect(editPolledMs("happywan", 40)).toBeGreaterThan(polledMs("happywan", { resolution: "1080P", duration: -1 }))
    const routedKey = { resolution: "1080P", duration: -1, omni_reference_task_type: "edit" }
    expect(waitedMs(longRenderPollAttempts("happywan", routedKey, MAX_POLL_ATTEMPTS_VIDEO, { referenceVideoSec: [40] }))).toBe(editPolledMs("happywan", 40))
  })

  it("HappyWan: a 6 s edit waits what it waits today (30 min), a 40 s and a 45 s edit 44.87 min", () => {
    expect(editPolledMs("happywan", 6)).toBe(1_802_000)
    expect(editPolledMs("happywan", 40)).toBe(2_692_000)
    expect(editPolledMs("happywan", 45)).toBe(2_692_000)
    expect(editPolledMs("happywan", 45)).toBe(gridUnder(CAP_MS))
  })

  it("HappyWan Prime: a 6 s and a 45 s edit wait what they wait today (30 min)", () => {
    expect(editPolledMs("happywan-prime", 6)).toBe(1_802_000)
    expect(editPolledMs("happywan-prime", 45)).toBe(1_802_000)
  })

  it.each(["happywan", "happywan-prime"])("%s: no edit of 1 to 45 s is cut off before 1.5 × the longest render measured for its length, up to the cap", (model) => {
    // Every measured render (up to 40 s) is inside the cap.
    expect(1.5 * measuredMs(model, 40)).toBeLessThanOrEqual(CAP_MS)
    for (let sec = 1; sec <= 45; sec++) {
      for (const clip of [sec, sec - 0.4]) {
        // Fractional clip lengths are sized on the next whole second.
        const full = 1.5 * measuredMs(model, clip)
        expect(editPolledMs(model, clip), `${clip} s`).toBeGreaterThanOrEqual(full <= CAP_MS ? full : gridUnder(CAP_MS))
      }
    }
  })

  it.each(["happywan", "happywan-prime"])("%s: an edit is never polled for less than a generation of the same length", (model) => {
    for (let sec = 1; sec <= 45; sec++) expect(editPolledMs(model, sec), `${sec} s`).toBeGreaterThanOrEqual(polledMs(model, { resolution: "1080P", duration: sec }))
  })

  it.each(["happywan", "happywan-prime"])("%s: an edit whose clip length is unknown is sized as the model's longest clip, 45 s", (model) => {
    expect(editPolledMs(model, undefined)).toBe(editPolledMs(model, 45))
    expect(waitedMs(longRenderPollAttempts(model, editInput, MAX_POLL_ATTEMPTS_VIDEO, { referenceVideoSec: [null] }))).toBe(editPolledMs(model, 45))
  })

  it("an edit is recorded as a long render", () => {
    for (const model of ["happywan", "happywan-prime"]) expect(providerKindForVideoModel(model, { resolution: "1080p", duration: -1 })).toBe("kie-long-video")
  })

  it("every budget's longest edit poll is below the long kind's staleness threshold", () => {
    for (const key of videoKeys) {
      if (!kieRenderBudget(key)) continue
      const longest = longRenderPollAttempts(key, { resolution: "4k", dynamic_range: "hdr", duration: -1, reference_task_type: "edit" }, MAX_POLL_ATTEMPTS_VIDEO, { edit: true })
      expect(STALE_THRESHOLD_MS["kie-long-video"], key).toBeGreaterThan(waitedMs(longest))
    }
  })
})

/**
 * HappyWan Prime at 4K (decided 2026-12-19): 4K renders take about twice its
 * other sizes, so a 4K run is polled at its own rate (47 s a second of output,
 * twice over), never past the cap the edits keep (the long kind's staleness
 * less the reconcile's 30-minute recovery window), and never for less than
 * the generation sizing. HappyWan, and Prime below 4K, are unchanged.
 */
describe("HappyWan Prime's 4K budget", () => {
  const MIN = 60_000
  const CAP_MS = STALE_THRESHOLD_MS["kie-long-video"] - 30 * MIN
  const polledMs = (model: string, input: Record<string, unknown>) => waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO))
  /** The longest wait the poll grid gives at or under `ms`. */
  const gridUnder = (ms: number) => {
    let attempts = 0
    while (waitedMs(attempts + 1) <= ms) attempts++
    return waitedMs(attempts)
  }

  it("declares its 4K rate, measured", () => {
    expect(kieRenderBudget("happywan-prime")?.fourK).toMatchObject({ secPerOutputSec: 47, margin: 2 })
    expect(kieRenderBudget("happywan")?.fourK).toBeUndefined()
  })

  it("a 4K run waits twice its 4K measure, up to the cap", () => {
    for (const sec of [2, 5, 12, 15, 20, 29, 45]) {
      const wanted = sec * 47 * 2 * 1000
      const waited = polledMs("happywan-prime", { resolution: "4K", duration: sec })
      const generation = polledMs("happywan-prime", { resolution: "1080P", duration: sec })
      // At least the 4K measure twice over (or all the cap allows), never less than the generation sizing,
      // and past the cap only where the generation sizing itself is.
      expect(waited, `${sec} s`).toBeGreaterThanOrEqual(Math.min(wanted, gridUnder(CAP_MS)))
      expect(waited, `${sec} s`).toBeGreaterThanOrEqual(generation)
      expect(waited, `${sec} s`).toBeLessThanOrEqual(Math.max(CAP_MS, generation))
    }
    // An Auto run is sized at its longest, 45 s: the cap.
    expect(polledMs("happywan-prime", { resolution: "4K", duration: -1 })).toBe(polledMs("happywan-prime", { resolution: "4K", duration: 45 }))
  })

  it("reads every 4K spelling, and changes no other size or model", () => {
    const at4k = polledMs("happywan-prime", { resolution: "4K", duration: 15 })
    for (const spelling of ["4k", "2160p", "UHD"]) expect(polledMs("happywan-prime", { resolution: spelling, duration: 15 }), spelling).toBe(at4k)
    expect(at4k).toBeGreaterThan(polledMs("happywan-prime", { resolution: "1080P", duration: 15 }))
    expect(polledMs("happywan", { resolution: "4K", duration: 15 })).toBe(polledMs("happywan", { resolution: "1080P", duration: 15 }))
  })

  it("a 4K run past the standard ceiling is recorded as a long render, and its wait leaves the recovery window", () => {
    expect(isLongKieVideoRender("happywan-prime", "4K", 15, "sdr")).toBe(true)
    expect(isLongKieVideoRender("happywan-prime", "4K", 5, "sdr")).toBe(false)
    expect(providerKindForVideoModel("happywan-prime", { resolution: "4K", duration: 15 })).toBe("kie-long-video")
    expect(STALE_THRESHOLD_MS["kie-long-video"] - polledMs("happywan-prime", { resolution: "4K", duration: 45 })).toBeGreaterThanOrEqual(30 * MIN)
  })
})

/**
 * Every wait that is not a HappyWan edit is what it was before the edit had a
 * budget of its own, to the millisecond: read from long-render.ts before the
 * change, across the models with a budget (and two without), sizes, lengths,
 * task types and edit contexts. Entries not listed waited the standard
 * ceiling (1 132 000 ms); long renders not listed were not long. HappyWan
 * Prime at 4K (decided 2026-12-19) waits at its own 4K rate: listed apart.
 */
describe("every wait but a HappyWan edit's is unchanged", () => {
  const INPUTS: Record<string, Record<string, unknown>> = {
    fourK15: { resolution: "4k", duration: 15 },
    fourKEditOmni: { resolution: "4k", duration: -1, omni_reference_task_type: "edit" },
    hdr10: { resolution: "1080p", dynamic_range: "hdr", duration: 10 },
    p1080x30: { resolution: "1080p", duration: 30 },
    p1080x45: { resolution: "1080P", duration: 45 },
    p1080auto: { resolution: "1080p", duration: -1 },
    p720ref10: { resolution: "720p", duration: 10, reference_task_type: "reference" },
    p720extend8: { resolution: "720p", duration: 8, reference_task_type: "extend" },
    p480x5: { resolution: "480p", duration: 5 },
    none: {},
    // HappyWan's edit key, on every model: no budget without an edit curve reads it.
    p1080autoRefEdit: { resolution: "1080p", duration: -1, reference_task_type: "edit" },
    fourKAutoRefEdit: { resolution: "4k", duration: -1, reference_task_type: "edit" },
  }
  const CONTEXTS: Record<string, { referenceVideoSec?: number[]; edit?: boolean }> = {
    none: {}, clip6: { referenceVideoSec: [6] }, clip6edit: { referenceVideoSec: [6], edit: true }, clip40edit: { referenceVideoSec: [40], edit: true },
  }
  const MODELS = ["seedance-2-5", "kling-4", "kling-4-keyframes", "magi-2", "happywan", "happywan-prime", "wan-3", "seedance-2"]
  const BEFORE: Record<string, number> = {
    "seedance-2-5|fourK15|none": 1682000, "seedance-2-5|fourK15|clip6": 1682000, "seedance-2-5|fourK15|clip6edit": 1682000, "seedance-2-5|fourK15|clip40edit": 1682000,
    "seedance-2-5|fourKEditOmni|none": 3362000, "seedance-2-5|fourKEditOmni|clip40edit": 3362000,
    "kling-4|fourK15|none": 1352000, "kling-4|fourK15|clip6": 1352000, "kling-4|fourK15|clip6edit": 1352000, "kling-4|fourK15|clip40edit": 1352000,
    "kling-4|fourKEditOmni|none": 2702000, "kling-4|fourKEditOmni|clip40edit": 2702000,
    "kling-4-keyframes|fourK15|none": 1352000, "kling-4-keyframes|fourK15|clip6": 1352000, "kling-4-keyframes|fourK15|clip6edit": 1352000, "kling-4-keyframes|fourK15|clip40edit": 1352000,
    "kling-4-keyframes|fourKEditOmni|none": 2702000, "kling-4-keyframes|fourKEditOmni|clip40edit": 2702000,
    "magi-2|fourK15|none": 1382000, "magi-2|fourK15|clip6": 1382000, "magi-2|fourK15|clip6edit": 1382000, "magi-2|fourK15|clip40edit": 1382000,
    "magi-2|fourKEditOmni|none": 2762000, "magi-2|fourKEditOmni|clip40edit": 2762000,
    "magi-2|p1080x30|none": 2762000, "magi-2|p1080x30|clip6": 2762000, "magi-2|p1080x30|clip6edit": 2762000, "magi-2|p1080x30|clip40edit": 2762000,
    "magi-2|p1080x45|none": 4142000, "magi-2|p1080x45|clip6": 4142000, "magi-2|p1080x45|clip6edit": 4142000, "magi-2|p1080x45|clip40edit": 4142000,
    "magi-2|p1080auto|none": 2762000, "magi-2|p1080auto|clip6": 2762000, "magi-2|p1080auto|clip40edit": 2762000,
    "happywan|fourKEditOmni|none": 1802000, "happywan|fourKEditOmni|clip40edit": 1602000,
    "happywan|p1080x30|none": 1202000, "happywan|p1080x30|clip6": 1202000, "happywan|p1080x30|clip6edit": 1202000, "happywan|p1080x30|clip40edit": 1202000,
    "happywan|p1080x45|none": 1802000, "happywan|p1080x45|clip6": 1802000, "happywan|p1080x45|clip6edit": 1802000, "happywan|p1080x45|clip40edit": 1802000,
    "happywan|p1080auto|none": 1802000, "happywan|p1080auto|clip6": 1802000, "happywan|p1080auto|clip40edit": 1602000,
    "happywan-prime|fourKEditOmni|none": 1802000, "happywan-prime|fourKEditOmni|clip40edit": 1602000,
    "happywan-prime|p1080x30|none": 1202000, "happywan-prime|p1080x30|clip6": 1202000, "happywan-prime|p1080x30|clip6edit": 1202000, "happywan-prime|p1080x30|clip40edit": 1202000,
    "happywan-prime|p1080x45|none": 1802000, "happywan-prime|p1080x45|clip6": 1802000, "happywan-prime|p1080x45|clip6edit": 1802000, "happywan-prime|p1080x45|clip40edit": 1802000,
    "happywan-prime|p1080auto|none": 1802000, "happywan-prime|p1080auto|clip6": 1802000, "happywan-prime|p1080auto|clip40edit": 1602000,
    "seedance-2-5|fourKAutoRefEdit|none": 3362000, "seedance-2-5|fourKAutoRefEdit|clip6": 3362000, "seedance-2-5|fourKAutoRefEdit|clip40edit": 3362000,
    "kling-4|fourKAutoRefEdit|none": 2702000, "kling-4|fourKAutoRefEdit|clip6": 2702000, "kling-4|fourKAutoRefEdit|clip40edit": 2702000,
    "kling-4-keyframes|fourKAutoRefEdit|none": 2702000, "kling-4-keyframes|fourKAutoRefEdit|clip6": 2702000, "kling-4-keyframes|fourKAutoRefEdit|clip40edit": 2702000,
    "magi-2|p1080autoRefEdit|none": 2762000, "magi-2|p1080autoRefEdit|clip6": 2762000, "magi-2|p1080autoRefEdit|clip40edit": 2762000,
    "magi-2|fourKAutoRefEdit|none": 2762000, "magi-2|fourKAutoRefEdit|clip6": 2762000, "magi-2|fourKAutoRefEdit|clip40edit": 2762000,
    // HappyWan Prime at 4K (decided 2026-12-19): 15 s × 47 s a second × 2, past the standard ceiling.
    "happywan-prime|fourK15|none": 1412000, "happywan-prime|fourK15|clip6": 1412000,
  }
  const LONG_BEFORE = new Set([
    ...["seedance-2-5", "kling-4", "kling-4-keyframes"].flatMap((m) => ["-1", "5", "15", "29", "30", "45", "undefined"].map((d) => `${m}|4k|${d}`)),
    ...["magi-2"].flatMap((m) => ["-1", "15", "29", "30", "45"].flatMap((d) => ["480p", "1080p", "4k"].map((r) => `${m}|${r}|${d}`))),
    ...["happywan", "happywan-prime"].flatMap((m) => ["-1", "29", "30", "45"].flatMap((d) => ["480p", "1080p", "4k"].map((r) => `${m}|${r}|${d}`))),
    // HappyWan Prime at 4K (decided 2026-12-19): a 15 s run outlasts the standard ceiling at its 4K rate.
    "happywan-prime|4k|15",
  ])
  const isHappyWanEdit = (model: string, input: Record<string, unknown>, ctx: { edit?: boolean }) =>
    model.startsWith("happywan") && (ctx.edit === true || input.omni_reference_task_type === "edit" || input.reference_task_type === "edit")

  it("each model's wait, at every size, length, task type and context that is not a HappyWan edit", () => {
    let compared = 0
    for (const model of MODELS) {
      for (const [ik, input] of Object.entries(INPUTS)) {
        for (const [ck, ctx] of Object.entries(CONTEXTS)) {
          if (isHappyWanEdit(model, input, ctx)) continue
          const key = `${model}|${ik}|${ck}`
          expect(waitedMs(longRenderPollAttempts(model, input, MAX_POLL_ATTEMPTS_VIDEO, ctx)), key).toBe(BEFORE[key] ?? 1_132_000)
          compared += 1
        }
      }
    }
    expect(compared).toBe(324)
  })

  it("which runs are recorded as long renders", () => {
    for (const model of MODELS) {
      for (const d of [-1, 5, 15, 29, 30, 45, undefined]) {
        for (const r of ["480p", "1080p", "4k"]) {
          const key = `${model}|${r}|${String(d)}`
          expect(isLongKieVideoRender(model, r, d, "sdr"), key).toBe(LONG_BEFORE.has(key))
        }
      }
    }
  })
})

describe("every image- and text-to-video send in video.ts is polled on its model's budget", () => {
  it("passes no raw standard ceiling to a task before the video-to-video lane", () => {
    const src = readFileSync(join(__dirname, "..", "video.ts"), "utf8")
    const generation = src.slice(0, src.indexOf("  async videoToVideo("))
    const allowed = [
      /^\s+MAX_POLL_ATTEMPTS_VIDEO,$/m, // the import
      /return longRenderPollAttempts\(provider, input, MAX_POLL_ATTEMPTS_VIDEO, /,
      /return longRenderPollAttempts\(modelKey, input, MAX_POLL_ATTEMPTS_VIDEO\)/,
    ]
    let rest = generation
    for (const re of allowed) rest = rest.replace(re, "")
    expect(rest).not.toContain("MAX_POLL_ATTEMPTS_VIDEO")
  })
})

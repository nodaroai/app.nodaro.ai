/**
 * A wired canvas motion picker on a VIDEO consumer honours its own hint mode.
 *
 * The direction registry renders every motion row as `term (hint)` (camera
 * motion with its concise `videoHint`), whatever the mode. The canvas Camera
 * Motion / Action FX / Temporal / Loop Subject picker nodes reach a video prompt
 * through `getParameterPromptHint(node, ctx, { surface: "video" })`, which both
 * DAG engines call for a video consumer:
 *  - `compact` → the registry's fragment, so a compact wired picker and a
 *    stored `direction.<field>` word a pick identically;
 *  - `full` (and no mode) → the picker's full text, exactly what it sent
 *    before (the approved camera paragraphs included).
 * Every non-video call is held to what it was.
 */
import { afterEach, describe, expect, it } from "vitest"
import { CAMERA_MOTION_IDS, getCameraMotionPromptHint, getCameraMotionTerm, getCameraMotionVideoHint, renderCameraMotionVideoHints } from "../camera-motions.js"
import { ACTION_FX } from "../action-fx.js"
import { TEMPORALS } from "../temporal.js"
import { LOOP_SUBJECTS } from "../loop-subject.js"
import { renderDirectionHints } from "../direction-registry.js"
import { getParameterPromptHint, VIDEO_TERM_WITH_HINT_PICKER_TYPES } from "../parameter-prompt-hint.js"
import { registerCatalogPack, resetCatalogPacks } from "../catalog-packs.js"
import { getPickerCatalog } from "../picker-catalogs.js"

const VIDEO = { surface: "video" } as const
const MODES = ["full", "compact", undefined] as const

/** The registry's rendering of one direction bag, as one wired picker joins it. */
const viaRegistry = (direction: Record<string, unknown>): string =>
  renderDirectionHints(direction, { surface: "video" }).join(", ")

/** What a wired picker in `hintMode` must read on a video consumer. */
const expectedOnVideo = (
  node: { id: string; type: string; data: Record<string, unknown> },
  hintMode: (typeof MODES)[number],
  direction: Record<string, unknown>,
): string => (hintMode === "compact" ? viaRegistry(direction) : getParameterPromptHint(node))

describe("canvas picker on a video consumer: compact = the direction registry, full = unchanged", () => {
  it("camera motion: every id, in every hint mode", () => {
    let checked = 0
    for (const id of CAMERA_MOTION_IDS) {
      for (const hintMode of MODES) {
        const node = { id: "n", type: "camera-motion", data: { cameraMotion: id, ...(hintMode ? { hintMode } : {}) } }
        const expected = expectedOnVideo(node, hintMode, { cameraMotion: id })
        expect(getParameterPromptHint(node, undefined, VIDEO), `${id}/${hintMode}`).toBe(expected)
        expect(getParameterPromptHint(node, { nodes: [node as never], edges: [] }, VIDEO), `${id}/${hintMode}/ctx`).toBe(expected)
      }
      if (viaRegistry({ cameraMotion: id })) checked++
    }
    expect(checked).toBeGreaterThan(60)
  })

  it("action FX: every id alone, and a multi-pick with the same cap and dedupe", () => {
    for (const fx of ACTION_FX) {
      for (const hintMode of MODES) {
        const node = { id: "n", type: "action-fx", data: { actionFx: fx.id, ...(hintMode ? { hintMode } : {}) } }
        expect(getParameterPromptHint(node, undefined, VIDEO), fx.id).toBe(expectedOnVideo(node, hintMode, { actionFx: fx.id }))
      }
    }
    const picks = [ACTION_FX[0]!.id, ACTION_FX[0]!.id, ACTION_FX[1]!.id, ACTION_FX[2]!.id]
    const multi = getParameterPromptHint({ id: "n", type: "action-fx", data: { actionFx: picks, hintMode: "compact" } }, undefined, VIDEO)
    expect(multi).toBe(viaRegistry({ actionFx: picks }))
    expect(multi.split(" (").length - 1).toBe(2)
  })

  it("temporal: every id in its own category, and all four categories in registry order", () => {
    const field = { speed: "temporalSpeed", freeze: "temporalFreeze", direction: "temporalDirection", shutter: "temporalShutter" } as const
    for (const t of TEMPORALS) {
      const key = field[t.category]
      for (const hintMode of MODES) {
        const node = { id: "n", type: "temporal", data: { [key]: t.id, ...(hintMode ? { hintMode } : {}) } }
        expect(getParameterPromptHint(node, undefined, VIDEO), t.id).toBe(expectedOnVideo(node, hintMode, { [key]: t.id }))
      }
    }
    const firstOf = (cat: keyof typeof field) => TEMPORALS.find((t) => t.category === cat)!.id
    const all = {
      temporalShutter: firstOf("shutter"),
      temporalDirection: firstOf("direction"),
      temporalFreeze: firstOf("freeze"),
      temporalSpeed: firstOf("speed"),
    }
    const out = getParameterPromptHint({ id: "n", type: "temporal", data: { ...all, hintMode: "compact" } }, undefined, VIDEO)
    expect(out).toBe(viaRegistry(all))
    expect(out.split(" (").length - 1).toBe(4)
  })

  it("loop subject: every id, in every hint mode", () => {
    for (const s of LOOP_SUBJECTS) {
      for (const hintMode of MODES) {
        const node = { id: "n", type: "loop-subject", data: { loopSubject: s.id, ...(hintMode ? { hintMode } : {}) } }
        expect(getParameterPromptHint(node, undefined, VIDEO), s.id).toBe(expectedOnVideo(node, hintMode, { loopSubject: s.id }))
      }
    }
  })

  it("a full Camera Motion picker on video sends the full approved paragraph, not the condensed videoHint", () => {
    for (const id of ["crane-up", "handheld", "aerial"]) {
      const out = getParameterPromptHint({ id: "n", type: "camera-motion", data: { cameraMotion: id, hintMode: "full" } }, undefined, VIDEO)
      expect(out, id).toBe(getCameraMotionPromptHint(id))
      expect(out, id).not.toContain(getCameraMotionVideoHint(id))
    }
  })

  it("camera motion keeps its start/end clauses after the `term (hint)` base", () => {
    const motion = { id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in", hintMode: "compact" } }
    const start = { id: "s", type: "framing", data: { shotSize: "wide-shot" } }
    const end = { id: "e", type: "framing", data: { shotSize: "close-up" } }
    const ctx = {
      nodes: [motion, start, end],
      edges: [
        { id: "e1", source: "s", target: "cm", targetHandle: "startState" },
        { id: "e2", source: "e", target: "cm", targetHandle: "endState" },
      ],
    }
    const out = getParameterPromptHint(motion, ctx as never, VIDEO)
    const base = renderCameraMotionVideoHints(["dolly-in"])[0]!
    expect(out.startsWith(`${base}, beginning with `)).toBe(true)
    expect(out).toContain(", ending with ")
    expect(out.indexOf("beginning with")).toBeLessThan(out.indexOf("ending with"))
  })

  it("wraps the fragment in the node's own pre/post text", () => {
    const node = { id: "n", type: "loop-subject", data: { loopSubject: LOOP_SUBJECTS[0]!.id, hintMode: "compact", preText: "before", postText: "after" } }
    expect(getParameterPromptHint(node, undefined, VIDEO)).toBe(`before, ${viaRegistry({ loopSubject: LOOP_SUBJECTS[0]!.id })}, after`)
  })
})

describe("every other call is unchanged", () => {
  const samples = [
    { id: "n", type: "camera-motion", data: { cameraMotion: "crane-up" } },
    { id: "n", type: "camera-motion", data: { cameraMotion: "crane-up", hintMode: "compact" } },
    { id: "n", type: "action-fx", data: { actionFx: ["avalanche", "tornado"] } },
    { id: "n", type: "temporal", data: { temporalSpeed: "slow-motion", temporalFreeze: "bullet-time" } },
    { id: "n", type: "loop-subject", data: { loopSubject: "ocean-waves", hintMode: "compact" } },
    { id: "n", type: "character-fx", data: { characterFx: "werewolf" } },
    { id: "n", type: "setting", data: { setting: "forest", hintMode: "compact" } },
  ]
  it("an image surface reads exactly what no surface reads", () => {
    for (const node of samples) {
      expect(getParameterPromptHint(node, undefined, { surface: "image" })).toBe(getParameterPromptHint(node))
    }
  })

  it("non-motion pickers ignore the video surface for this rule (Character FX and look pickers keep their mode)", () => {
    for (const node of samples.slice(5)) {
      expect(getParameterPromptHint(node, undefined, VIDEO)).toBe(getParameterPromptHint(node))
    }
  })

  it("a FULL (or mode-less) motion picker on a video consumer sends its full text unchanged", () => {
    for (const node of samples.slice(0, 5)) {
      if ((node.data as { hintMode?: string }).hintMode === "compact") continue
      expect(getParameterPromptHint(node, undefined, VIDEO)).toBe(getParameterPromptHint(node))
    }
  })

  it("the video surface changes only the COMPACT motion pickers (non-vacuity)", () => {
    for (const node of samples.slice(0, 5)) {
      const compact = { ...node, data: { ...node.data, hintMode: "compact" } }
      expect(getParameterPromptHint(compact, undefined, VIDEO)).not.toBe(getParameterPromptHint(compact))
    }
  })
})

describe("only the picker wired into the consumer reads `term (hint)`", () => {
  it("a compact motion picker nested in a full camera move's start state keeps its own text", () => {
    const motion = { id: "cm", type: "camera-motion", data: { cameraMotion: "dolly-in" } }
    const start = { id: "t", type: "temporal", data: { temporalSpeed: "slow-motion", hintMode: "compact" } }
    const ctx = { nodes: [motion, start], edges: [{ id: "e1", source: "t", target: "cm", targetHandle: "startState" }] }
    expect(getParameterPromptHint(motion, ctx as never, VIDEO)).toBe(getParameterPromptHint(motion, ctx as never))
  })

  it("the set of pickers that read differently on video is exactly the four motion pickers", () => {
    expect([...VIDEO_TERM_WITH_HINT_PICKER_TYPES].sort()).toEqual(["action-fx", "camera-motion", "loop-subject", "temporal"])
  })
})

describe("a catalog pack that rewrites a camera hint owns its words on video too", () => {
  afterEach(() => resetCatalogPacks())

  it("drops the authored videoHint once the stock paragraph is rewritten", () => {
    const base = getPickerCatalog("camera-motion")!
    registerCatalogPack({
      id: "cm-rewrite",
      catalogId: base.catalogId,
      mode: "replace",
      catalog: {
        ...base,
        options: base.options!.map((o) => (o.id === "crane-up" ? { ...o, promptHint: "curated crane text" } : o)),
      },
    })
    expect(getCameraMotionVideoHint("crane-up")).toBe("curated crane text")
    expect(renderCameraMotionVideoHints(["crane-up"])).toEqual([`${getCameraMotionTerm("crane-up")} (curated crane text)`])
  })
})

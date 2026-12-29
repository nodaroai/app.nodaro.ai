import { describe, it, expect } from "vitest"
import { buildVideoCreditModelIdentifier } from "../credit-identifiers.js"
import { normalizeVideoRequestParams } from "../model-catalog.js"
import { resolveVideoProviderForMode } from "../model-constants.js"
import { freeVideoLock, FREE_VIDEO_LIMITS_DEFAULTS } from "../free-video-limits.js"
import { uiDurationFill, uiResolutionFill } from "../video-ui-defaults.js"
import { seedanceDraftFinalizeCreditId } from "../seedance-draft.js"
import { MODEL_CATALOG } from "../model-catalog.js"
import {
  GVP_SUPPORTED_PROVIDERS, KLING_45_PREVIEW_REFERENCE_PROMPT_MAX, VIDEO_REF_LIMITS_BY_PROVIDER, getMaxVideoPromptChars, getMaxVideoPromptCharsForRun, countVideoReferencePictureWires, wiredAssetCarriesPicture,
  resolveVideoModeForInputs, videoProviderAppendsFrames, videoProviderRefModeFrameSeats, videoProviderRefsReplaceStartFrame,
  videoProviderRunsFromReferences, videoProviderTakesReferenceDelivery, videoReferencesOverLimitProblem,
} from "../model-constants.js"

const provider = "kling-4-5-preview"
describe("Kling 4.5 Preview", () => {
  it.each(["image-to-video", "text-to-video"] as const)("prices all whole lengths in %s", lane => {
    expect(uiDurationFill(provider)).toBe(5)
    expect(uiResolutionFill(provider)).toBe("1080p")
    expect(buildVideoCreditModelIdentifier(provider)).toBe(provider + ":5s:1080p")
    for (const resolution of ["480p", "1080p"]) {
      for (let n = 3; n <= 45; n++) {
        expect(buildVideoCreditModelIdentifier(provider, n, true, lane, undefined, resolution)).toBe(`${provider}:${n}s:${resolution}`)
      }
    }
  })

  it("resolves the frame spelling to the same tier, including free access", () => {
    const alias = provider + "-i2i"
    expect(resolveVideoProviderForMode(alias, "image-to-video")).toBe(provider)
    const request = { provider: alias, duration: 4, resolution: "480p" }
    expect(freeVideoLock(request, FREE_VIDEO_LIMITS_DEFAULTS)).toBeNull()
    expect(freeVideoLock({ ...request, duration: 5 }, { enabled: true, maxSeconds: 10 })).toMatchObject({ kind: "duration" })
    expect(freeVideoLock({ ...request, resolution: "1080p" }, FREE_VIDEO_LIMITS_DEFAULTS)).toMatchObject({ kind: "resolution" })
  })

  it("locks a draft to 480p and prices the full take without the Seedance cap", () => {
    expect(normalizeVideoRequestParams(provider, { draft: true, resolution: "1080p" }).resolution).toBe("480p")
    expect(seedanceDraftFinalizeCreditId(45, false, provider)).toBe(provider + "-hd:45s")
  })

  // Reference pictures (decided 2026-12-27): up to 9, on the model's reference request.
  it("takes up to 9 reference pictures and runs from them alone", () => {
    expect(MODEL_CATALOG[provider]?.features).toEqual(expect.arrayContaining(["reference-image", "reference-to-video", "end-frame", "audio"]))
    expect(VIDEO_REF_LIMITS_BY_PROVIDER[provider]).toEqual({ images: 9 })
    expect(videoProviderRunsFromReferences(provider)).toBe(true)
    expect(videoProviderRefsReplaceStartFrame(provider)).toBe(true)
    // Pictures with no start frame stay on the text lane, which carries them.
    expect(resolveVideoModeForInputs(provider, { hasStartFrame: false, hasImageRefs: true })).toBe("text-to-video")
    expect(resolveVideoModeForInputs(provider, { hasStartFrame: true, hasImageRefs: true })).toBe("image-to-video")
  })

  it("seats a start and an end frame after the pictures, in the one list", () => {
    expect(videoProviderAppendsFrames(provider)).toBe(true)
    expect(videoProviderRefModeFrameSeats(provider, { hasStartFrame: true, hasEndFrame: true })).toBe(2)
    expect(videoProviderRefModeFrameSeats(provider, { hasStartFrame: true, hasEndFrame: false })).toBe(1)
  })

  it("offers no reference delivery of a lone frame: a frame alone stays the exact-frame request", () => {
    expect(videoProviderTakesReferenceDelivery(provider)).toBe(false)
  })

  it("keeps the first pictures of a longer list instead of refusing the request", () => {
    expect(videoReferencesOverLimitProblem(provider, { images: 12, videos: 0, audio: 0, frames: 1 })).toBeUndefined()
  })

  it("keeps the model's prompt length, and names the shorter one of a run with pictures", () => {
    expect(getMaxVideoPromptChars(provider)).toBe(30000)
    expect(KLING_45_PREVIEW_REFERENCE_PROMPT_MAX).toBe(20000)
    expect(getMaxVideoPromptCharsForRun(provider, 0)).toBe(30000)
    expect(getMaxVideoPromptCharsForRun(provider, 1)).toBe(20000)
    // Every other model's limit does not move with its pictures.
    expect(getMaxVideoPromptCharsForRun("kling-4-flash", 3)).toBe(getMaxVideoPromptChars("kling-4-flash"))
  })

  it("stays out of Generate Video Pro, whose segments chain on exact frames", () => {
    expect(GVP_SUPPORTED_PROVIDERS as readonly string[]).not.toContain(provider)
    expect(MODEL_CATALOG[provider]?.gvpExcluded).toMatch(/exact/)
  })

  it("counts the wires that bring the run a reference picture: the reference handles and each asset", () => {
    const wire = (targetHandle: string, target = "vid") => ({ target, targetHandle })
    const edges = [wire("imageReferences"), wire("references"), wire("assets"), wire("assets"), wire("startFrame"), wire("endFrame"), wire("videoReferences"), wire("assets", "other")]
    expect(countVideoReferencePictureWires(provider, edges, "vid")).toBe(4)
    expect(countVideoReferencePictureWires(provider, [wire("assets")], "vid")).toBe(1)
    expect(countVideoReferencePictureWires(provider, [wire("startFrame")], "vid")).toBe(0)
    expect(countVideoReferencePictureWires(provider, undefined, "vid")).toBe(0)
    // A keyframes model's image references are its in-between frames, and a model that takes no reference picture attaches none: an asset adds nothing.
    expect(countVideoReferencePictureWires("kling-4-keyframes", edges, "vid")).toBe(2)
    expect(countVideoReferencePictureWires("hailuo-2.3", edges, "vid")).toBe(2)
  })

  it("with the graph's nodes, counts an asset only when it carries a picture: one with none yet attaches nothing to the run", () => {
    const asset = (source: string) => ({ source, target: "vid", targetHandle: "assets" })
    const edges = [{ source: "pic", target: "vid", targetHandle: "imageReferences" }, asset("starred"), asset("generated"), asset("sourced"), asset("empty"), asset("blank"), asset("gone")]
    const nodes = [
      { id: "pic", data: {} },
      { id: "starred", data: { defaultAssetUrl: "https://cdn.example/a.png" } },
      { id: "generated", data: { generatedResults: [{ url: "https://cdn.example/b.png" }] } },
      { id: "sourced", data: { sourceImageUrl: "https://cdn.example/c.png" } },
      { id: "empty", data: { characterName: "Maya" } },
      { id: "blank", data: { sourceImageUrl: "" } },
    ]
    // The reference handle's wire always counts; three assets carry a picture; one with none, one blank and one whose node is not in the graph do not.
    expect(countVideoReferencePictureWires(provider, edges, "vid", nodes)).toBe(4)
    expect(countVideoReferencePictureWires(provider, [asset("empty")], "vid", nodes)).toBe(0)
    // An asset the run makes first (it is among the nodes the run executes) will carry a picture by then.
    expect(countVideoReferencePictureWires(provider, [asset("empty")], "vid", nodes, new Set(["empty"]))).toBe(1)
    expect(countVideoReferencePictureWires(provider, [asset("gone")], "vid", nodes, new Set(["gone"]))).toBe(0)
    // Without the nodes, the plain wire count stands.
    expect(countVideoReferencePictureWires(provider, edges, "vid")).toBe(7)
    expect(wiredAssetCarriesPicture({ referenceImageUrl: "https://cdn.example/d.png" })).toBe(true)
    expect(wiredAssetCarriesPicture({ label: "x" })).toBe(false)
    expect(wiredAssetCarriesPicture(undefined)).toBe(false)
  })
})

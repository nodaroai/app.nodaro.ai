import { describe, it, expect } from "vitest"
import { MODEL_CATALOG, VIDEO_DURATION_AUTO, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import {
  FREE_OPEN_VIDEO_MODELS,
  FREE_VIDEO_LIMITS_DEFAULTS,
  freeVideoModelRefusal,
  freeVideoRefusal,
  freeVideoRequestForJob,
  freeVideoRequestOf,
  isVideoModelId,
  lowestResolution,
  resolutionHeight,
} from "../free-video-limits.js"
import { parseFreeVideoMaxSeconds } from "../../lib/free-video-config.js"
import { IMAGE_TO_VIDEO_PROVIDERS, TEXT_TO_VIDEO_PROVIDERS, VIDEO_GEN_PROVIDERS } from "@nodaro/shared/models"
import { FREE_BLOCKED_VIDEO_MODELS, freeVideoLock, freeVideoModelLock } from "@nodaro/render-rules"

const ON = FREE_VIDEO_LIMITS_DEFAULTS
const videos = Object.values(MODEL_CATALOG as Record<string, ModelCatalogEntry>).filter((e) => e.kind === "video")

describe("free-credit video limits — blocked models", () => {
  it("every Kling model but Kling 4.0 Flash, and Seedance 2.5 (and its HD finalizer and extend, not its Flash tier), is refused, whatever the settings", () => {
    const blocked = videos.filter((e) => (e.series === "Kling" && e.id !== "kling-4-flash" && e.id !== "kling-4-5-preview" && e.id !== "kling-4-5-preview-hd") || e.id === "seedance-2-5" || (e.id.startsWith("seedance-2-5-") && e.id !== "seedance-2-5-flash"))
    // The catalog's own Kling series: generation, motion transfer and lip-sync.
    expect(blocked.map((e) => e.id)).toEqual(expect.arrayContaining(["kling", "kling-3.0", "kling-3-omni", "kling-3.0-motion", "kling-avatar", "seedance-2-5", "seedance-2-5-hd", "seedance-2-5-extend", "seedance-2-5-flash-extend"]))
    for (const e of blocked) {
      expect(freeVideoRefusal({ provider: e.id, duration: 3, resolution: lowestResolution(e) }, ON), e.id).not.toBeNull()
    }
  })

  it("a new Kling SKU is covered by its series, with no list to edit", () => {
    const kling = videos.filter((e) => e.series === "Kling")
    expect(kling.length).toBeGreaterThan(5)
  })

  it("the open list is exactly Kling 4.0 Flash, Seedance 2.5 Flash, Seedance 2.6 Flash and Kling 4.5 Preview", () => {
    // Seedance 2.6 Flash: open like 2.5 Flash, Seedance 2.6 locked like 2.5 (decided 2026-12-21).
    expect(FREE_OPEN_VIDEO_MODELS).toEqual(["kling-4-flash", "seedance-2-5-flash", "seedance-2-6-flash", "kling-4-5-preview"])
  })

  it("Seedance 2.5 Flash is open (decided 2026-11-16) while Seedance 2.5, its HD finalizer and its extend stay locked", () => {
    expect(freeVideoModelRefusal("seedance-2-5-flash", ON)).toBeNull()
    for (const id of ["seedance-2-5", "seedance-2-5-hd", "seedance-2-5-extend", "seedance-2-5-flash-extend"]) {
      expect(freeVideoModelRefusal(id, ON), id).not.toBeNull()
      expect(freeVideoRefusal({ provider: id, duration: 4, resolution: "480p" }, ON), id).not.toBeNull()
    }
    // The opening is exact: the one other catalog id that starts with it,
    // Seedance 2.5 Flash Extend, does not ride it — it stays locked.
    expect(videos.filter((e) => e.id.startsWith("seedance-2-5-flash")).map((e) => e.id)).toEqual(["seedance-2-5-flash", "seedance-2-5-flash-extend"])
    expect(FREE_OPEN_VIDEO_MODELS).not.toContain("seedance-2-5-flash-extend")
  })

  // Decided 2026-11-16: extending stays paid-only on every model. Seedance 2.5
  // Flash Extend is locked twice over, each reason on its own: it is an
  // extend model, and its id is a `seedance-2-5-…` variant that no exact
  // open id names.
  it("Seedance 2.5 Flash Extend is locked as an extension, at its cheapest run too", () => {
    expect(freeVideoModelRefusal("seedance-2-5-flash-extend", ON)).not.toBeNull()
    expect(freeVideoModelLock("seedance-2-5-flash-extend", ON)).toMatchObject({ kind: "extend" })
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash-extend", duration: 4, resolution: "480p", extend: true }, ON)).not.toBeNull()
    expect(freeVideoLock({ provider: "seedance-2-5-flash-extend", duration: 4, resolution: "480p" }, ON)).not.toBeNull()
    // Its id alone, without the extend mode, would still be a blocked variant.
    expect(MODEL_CATALOG["seedance-2-5-flash-extend"]!.modes).toEqual(["extend"])
    expect(FREE_BLOCKED_VIDEO_MODELS.some((id) => "seedance-2-5-flash-extend".startsWith(`${id}-`))).toBe(true)
  })

  // Decided 2026-12-21: as on 2.5, Seedance 2.6 is locked and its Flash tier is open within the limits,
  // at its own lowest resolution (720p, read from the catalog, never a fixed 480p); its extend stays locked.
  it("Seedance 2.6 Flash is open at 4 s and 720p, its lowest resolution, while Seedance 2.6 and Seedance 2.6 Flash Extend stay locked", () => {
    expect(lowestResolution(MODEL_CATALOG["seedance-2-6-flash"]!)).toBe("720p")
    expect(freeVideoModelRefusal("seedance-2-6-flash", ON)).toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-6-flash", duration: 4, resolution: "720p" }, ON)).toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-6-flash", duration: 8, resolution: "720p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-6-flash", duration: 4, resolution: "1080p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-6-flash", duration: VIDEO_DURATION_AUTO, resolution: "720p" }, ON)).not.toBeNull()
    expect(FREE_BLOCKED_VIDEO_MODELS).toContain("seedance-2-6")
    expect(freeVideoModelRefusal("seedance-2-6", ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-6", duration: 4, resolution: "720p" }, ON)).not.toBeNull()
    expect(freeVideoModelRefusal("seedance-2-6-flash-extend", ON)).not.toBeNull()
    expect(freeVideoModelLock("seedance-2-6-flash-extend", ON)).toMatchObject({ kind: "extend" })
  })

  it("Seedance 2.5 Flash runs on free credits within the limits: 4 s at 480p, its lowest resolution", () => {
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", duration: 4, resolution: "480p" }, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestOf({ provider: "seedance-2-5-flash", duration: 4, resolution: "480p" })!, ON)).toBeNull()
    // 720p, longer than 4 s, Auto length, or no length named (its default is 8 s) are refused.
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", duration: 4, resolution: "720p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", duration: 5, resolution: "480p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", duration: VIDEO_DURATION_AUTO, resolution: "480p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", resolution: "480p" }, ON)).not.toBeNull()
    // An omitted resolution is its billed default, 720p — refused too.
    expect(freeVideoRefusal({ provider: "seedance-2-5-flash", duration: 4 }, ON)).not.toBeNull()
  })

  it("MAGI-2 is open by the default rule (decided 2026-11-26): 4 s at 1080p, its only resolution", () => {
    expect(FREE_OPEN_VIDEO_MODELS).not.toContain("magi-2")
    expect(freeVideoModelRefusal("magi-2", ON)).toBeNull()
    expect(freeVideoRefusal({ provider: "magi-2", duration: 4, resolution: "1080p" }, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestOf({ provider: "magi-2", duration: 4, resolution: "1080p" })!, ON)).toBeNull()
    // An omitted resolution is its one tier, 1080p — open too.
    expect(freeVideoRefusal({ provider: "magi-2", duration: 4 }, ON)).toBeNull()
    // Longer than 4 s, Auto length, or no length named (its default is 5 s) are refused.
    expect(freeVideoRefusal({ provider: "magi-2", duration: 5, resolution: "1080p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "magi-2", duration: VIDEO_DURATION_AUTO, resolution: "1080p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "magi-2", resolution: "1080p" }, ON)).not.toBeNull()
  })

  it("Kling 4.0 Flash remains open by exact id", () => {
    expect(freeVideoModelRefusal("kling-4-flash", ON)).toBeNull()
    for (const id of ["kling-4", "kling-4-keyframes", "kling-3.0", "kling"]) {
      expect(freeVideoModelRefusal(id, ON), id).not.toBeNull()
    }
    // Exact ids: no catalog model rides the exception by prefix.
    expect(videos.filter((e) => e.id.startsWith("kling-4-flash")).map((e) => e.id)).toEqual(["kling-4-flash"])
  })

  it("Kling 4.0 Flash runs on free credits within the limits: 3-4 s at 720p, its only resolution", () => {
    expect(freeVideoRefusal({ provider: "kling-4-flash", duration: 3, resolution: "720p" }, ON)).toBeNull()
    expect(freeVideoRefusal({ provider: "kling-4-flash", duration: 4, resolution: "720p" }, ON)).toBeNull()
    // An omitted resolution is its billed default, 720p.
    expect(freeVideoRefusal({ provider: "kling-4-flash", duration: 4 }, ON)).toBeNull()
    // Past 4 s, or with no length named (its default is 5 s), it is refused like any open model.
    expect(freeVideoRefusal({ provider: "kling-4-flash", duration: 5, resolution: "720p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "kling-4-flash", resolution: "720p" }, ON)).not.toBeNull()
    // The workflow lane reads the same rule from the node payload.
    expect(freeVideoRefusal(freeVideoRequestOf({ provider: "kling-4-flash", duration: 4, resolution: "720p" })!, ON)).toBeNull()
  })

  it("PixVerse V6 Max is open like any non-Kling model, within the limits: 1-4 s at 360p, audio on or off", () => {
    const provider = "pixverse-v6-max"
    // Nothing to open: it is in no paid-only series or list.
    expect(FREE_OPEN_VIDEO_MODELS).not.toContain(provider)
    expect(freeVideoModelRefusal(provider, ON)).toBeNull()
    for (const duration of [1, 2, 3, 4]) {
      expect(freeVideoRefusal({ provider, duration, resolution: "360p" }, ON), `${duration}s`).toBeNull()
    }
    // Above its lowest quality, past 4 s, with no length named (5 s default), or Auto: refused.
    for (const resolution of ["540p", "720p", "1080p"]) {
      expect(freeVideoRefusal({ provider, duration: 3, resolution }, ON), resolution).not.toBeNull()
    }
    expect(freeVideoRefusal({ provider, duration: 5, resolution: "360p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider, resolution: "360p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider, duration: VIDEO_DURATION_AUTO, resolution: "360p" }, ON)).not.toBeNull()
    // An omitted resolution is its billed default, 720p.
    expect(freeVideoRefusal({ provider, duration: 4 }, ON)).not.toBeNull()
    // The workflow lane reads the same rule from the node payload.
    expect(freeVideoRefusal(freeVideoRequestOf({ provider, duration: 4, resolution: "360p" })!, ON)).toBeNull()
  })

  it("a length of 0 or below that is not Auto is the model's default, as pricing reads it — refused when the default is over the limit", () => {
    // Flash renders (and bills) its 5 s default for these; Seedance 2 Fast its 8 s.
    for (const duration of [0, "0", -2, "-3", -0.5]) {
      expect(freeVideoRefusal({ provider: "kling-4-flash", duration, resolution: "720p" }, ON), `kling-4-flash ${duration}`).not.toBeNull()
      expect(freeVideoRefusal({ provider: "seedance-2-fast", duration, resolution: "480p" }, ON), `seedance-2-fast ${duration}`).not.toBeNull()
    }
    // The workflow lane: a node payload written with duration 0.
    expect(freeVideoRefusal(freeVideoRequestOf({ provider: "kling-4-flash", duration: 0, resolution: "720p" })!, ON)).not.toBeNull()
    // A legitimate short Flash clip is still allowed.
    for (const duration of [3, 4, "4"]) {
      expect(freeVideoRefusal({ provider: "kling-4-flash", duration, resolution: "720p" }, ON), `kling-4-flash ${duration}`).toBeNull()
    }
  })

  it("the trigger case: two 7-second 1080p Kling 3.0 clips", () => {
    expect(freeVideoRefusal({ provider: "kling-3.0", duration: 7, resolution: "1080P" }, ON)?.reason).toBe("free_video")
  })
})

describe("free-credit video limits — length and resolution", () => {
  it("the default video node (Seedance 2 Fast, 4 s, the 480p the routes fill) runs", () => {
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: 4, resolution: "480p" }, ON)).toBeNull()
  })

  it("an omitted resolution on Seedance 2, 2 Fast or 2 Mini is the 720p it renders: refused, and told to set 480p, which runs", () => {
    for (const provider of ["seedance-2", "seedance-2-fast", "seedance-2-mini"]) {
      expect(freeVideoLock({ provider, duration: 4 }, ON), provider).toEqual(freeVideoLock({ provider, duration: 4, resolution: "720p" }, ON))
      expect(freeVideoRefusal({ provider, duration: 4 }, ON)?.error, provider).toContain("set the resolution to 480p")
      expect(freeVideoRefusal({ provider, duration: 4, resolution: "480p" }, ON), provider).toBeNull()
    }
  })

  it("a run with no resolution setting is judged the same, and is not asked to set one", () => {
    for (const provider of ["seedance-2", "seedance-2-fast", "seedance-2-mini", "wan-3"]) {
      const run = { provider, duration: 4, resolution: "720p", resolutionFixed: true }
      expect(freeVideoLock(run, ON), provider).toEqual(freeVideoLock({ provider, duration: 4, resolution: "720p" }, ON))
      const error = freeVideoRefusal(run, ON)?.error
      expect(error, provider).toContain("runs at 480p only, and this clip has no resolution setting.")
      expect(error, provider).not.toContain("set the resolution")
    }
    // Any other refusal reads as it always did.
    expect(freeVideoRefusal({ provider: "seedance-2", duration: 8, resolution: "720p", resolutionFixed: true }, ON)).toEqual(freeVideoRefusal({ provider: "seedance-2", duration: 8, resolution: "720p" }, ON))
  })

  it("longer than 4 s, Auto, or above the lowest resolution is refused", () => {
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: 5, resolution: "480p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: "8", resolution: "480p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: VIDEO_DURATION_AUTO, resolution: "480p" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: 4, resolution: "720p" }, ON)).not.toBeNull()
  })

  it("an omitted resolution with a DECLARED default is that default: wan-3 bills 720p, so it must be asked for at 480p", () => {
    expect(freeVideoRefusal({ provider: "wan-3", duration: 4 }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "wan-3", duration: 4, resolution: "480p" }, ON)).toBeNull()
  })

  it("Grok Imagine Video 1.5: an unset resolution is its declared 480p and runs; 720p and 1080p stay locked", () => {
    const provider = "grok-imagine-video-1.5"
    expect(freeVideoRefusal({ provider, duration: 4 }, ON)).toBeNull()
    expect(freeVideoRefusal({ provider, duration: 4, resolution: "480p" }, ON)).toBeNull()
    for (const resolution of ["720p", "1080p"]) {
      expect(freeVideoRefusal({ provider, duration: 4, resolution }, ON), resolution).not.toBeNull()
    }
    // A paid account is not judged, whatever it asks.
    for (const resolution of [undefined, "480p", "720p", "1080p"]) {
      expect(freeVideoRefusal({ provider, duration: 15, resolution }, { enabled: false, maxSeconds: 4 }), String(resolution)).toBeNull()
    }
  })

  it("a model whose shortest clip is over the limit is not available at all", () => {
    expect(freeVideoRefusal({ provider: "minimax", duration: 5 }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "hailuo-2.3", duration: 6, resolution: "768P" }, ON)).not.toBeNull()
  })

  it("an omitted duration is the model's default", () => {
    // MiniMax H3's catalog default is longer than 4 s.
    expect(freeVideoRefusal({ provider: "minimax-h3", resolution: "768P" }, ON)).not.toBeNull()
    expect(freeVideoRefusal({ provider: "minimax-h3", duration: 4, resolution: "768P" }, ON)).toBeNull()
  })

  it("lowest is ordered by height, not by catalog order (MiniMax H3 lists 2K first)", () => {
    expect(lowestResolution(MODEL_CATALOG["minimax-h3"] as ModelCatalogEntry)).toBe("768P")
    expect(freeVideoRefusal({ provider: "minimax-h3", duration: 4, resolution: "2K" }, ON)).not.toBeNull()
  })

  it("Hailuo's high size is refused", () => {
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: 4, resolution: "480p", videoSize: "high" }, ON)).not.toBeNull()
  })

  it("every generation model the rule leaves open has a lowest resolution it can read", () => {
    for (const e of videos) {
      if (!e.modes.some((m) => m === "i2v" || m === "t2v") || !e.resolutions?.length) continue
      expect(lowestResolution(e), e.id).not.toBeNull()
    }
  })

  it("Grok Imagine's text-to-video id (\"grok\", the catalog's IMAGE model) is judged as its video twin", () => {
    expect(freeVideoRefusal({ provider: "grok", duration: 6 }, ON)).not.toBeNull()
    expect(freeVideoRequestOf({ provider: "grok", duration: 10 })?.provider).toBe("grok")
  })

  it("every video id a request may name resolves to a catalog video model (no unseen alias)", () => {
    const ids = [...VIDEO_GEN_PROVIDERS, ...TEXT_TO_VIDEO_PROVIDERS, ...IMAGE_TO_VIDEO_PROVIDERS]
    for (const id of new Set(ids)) expect(freeVideoRequestOf({ provider: id }), id).toBeDefined()
  })

  it("video extension is refused: 4 s at 480p must not become 15 s at 1080p", () => {
    const extenders = videos.filter((e) => e.modes.includes("extend"))
    expect(extenders.map((e) => e.id)).toEqual(expect.arrayContaining(["seedance-2-5-extend", "seedance-2-0-extend"]))
    for (const e of extenders) expect(freeVideoRefusal({ provider: e.id, duration: 4, resolution: "480p" }, ON), e.id).not.toBeNull()
  })

  it("video upscaling is refused: a free user may not turn a 480p clip into 4K", () => {
    const upscalers = videos.filter((e) => e.modes.includes("video-upscale"))
    expect(upscalers.map((e) => e.id)).toEqual(expect.arrayContaining(["veo-1080p", "veo-4k", "topaz-video"]))
    for (const e of upscalers) expect(freeVideoRefusal({ provider: e.id }, ON), e.id).not.toBeNull()
  })

  it("other video lanes (extend, lip-sync, v2v) are not length-limited — only the blocked models", () => {
    const lanes = videos.filter((e) => !e.modes.some((m) => m === "i2v" || m === "t2v" || m === "video-upscale" || m === "extend") && e.series !== "Kling" && !e.id.startsWith("seedance-2-5"))
    expect(lanes.length).toBeGreaterThan(0)
    for (const e of lanes) expect(freeVideoRefusal({ provider: e.id, duration: 30, resolution: "4k" }, ON), e.id).toBeNull()
  })
})

describe("free-credit video limits — knobs and inputs", () => {
  it("off means nothing is refused", () => {
    expect(freeVideoRefusal({ provider: "kling-3.0", duration: 10 }, { enabled: false, maxSeconds: 4 })).toBeNull()
  })

  it("the length limit follows the setting", () => {
    expect(freeVideoRefusal({ provider: "seedance-2-fast", duration: 6, resolution: "480p" }, { enabled: true, maxSeconds: 6 })).toBeNull()
    expect(parseFreeVideoMaxSeconds(6)).toBe(6)
    expect(parseFreeVideoMaxSeconds(0)).toBe(4)
    expect(parseFreeVideoMaxSeconds("6")).toBe(4)
    expect(parseFreeVideoMaxSeconds(4.5)).toBe(4)
  })

  it("a non-video provider is not this rule's business", () => {
    expect(freeVideoRefusal({ provider: "flux", duration: 30 }, ON)).toBeNull()
    expect(freeVideoRequestOf({ provider: "flux" })).toBeUndefined()
    expect(freeVideoRequestOf({ prompt: "x" })).toBeUndefined()
    expect(freeVideoRequestOf({ provider: "seedance-2-fast", duration: 4, resolution: "480p" })).toEqual({
      provider: "seedance-2-fast", duration: 4, resolution: "480p", videoSize: null,
      referenceRun: { lane: "image-to-video", referenceImageCount: 0, generationType: undefined, hasStartFrame: false },
    })
  })

  it("resolution heights", () => {
    expect(resolutionHeight("480p")).toBe(480)
    expect(resolutionHeight("768P")).toBe(768)
    expect(resolutionHeight("2K")).toBe(1440)
    expect(resolutionHeight("4k")).toBe(2160)
    expect(Number.isNaN(resolutionHeight("high"))).toBe(true)
  })
})

describe("free-credit video limits — only video lanes are judged", () => {
  it("a music job whose provider is \"minimax\" is not a Hailuo video", () => {
    expect(freeVideoRequestForJob("generate-music", "generate-music", { provider: "minimax", duration: 60 })).toBeUndefined()
  })

  it("an image job on \"grok\" is not Grok Imagine video", () => {
    expect(isVideoModelId("grok")).toBe(false)
    expect(freeVideoRequestForJob("generate-image", "grok", { provider: "grok" })).toBeUndefined()
  })

  it("a video job is judged, including Grok's text-to-video id", () => {
    expect(freeVideoRequestForJob("text-to-video", "grok:6s", { provider: "grok", duration: 6 })?.provider).toBe("grok")
    expect(freeVideoRequestForJob("generate-video-pro", "generate-video-pro", { provider: "seedance-2", duration: 30 })?.duration).toBe(30)
  })

  // LTX 2.3 Pro extends under its GENERATION model's id (`ltx-2.3-pro`), so its
  // catalog entry cannot say the run is an extension. The job's lane says it:
  // an Extend Video job carries the extension mark and is refused with the
  // lock VEO and Runway get — never judged by the generation model's lengths
  // and resolutions, which let it through once the length setting reaches 6 s.
  // The workflow lane (node-executor) and the pipeline lane both read this.
  it("an Extend Video job is an extension whatever model its provider names (LTX 2.3 Pro)", () => {
    const ltx = freeVideoRequestForJob("extend-video", "ltx-2.3-pro-extend:per-second", { provider: "ltx-2.3-pro", duration: 6, resolution: "1080p" })
    expect(ltx?.extend).toBe(true)
    for (const limits of [ON, { enabled: true, maxSeconds: 10 }]) {
      expect(freeVideoRefusal(ltx!, limits)?.error, String(limits.maxSeconds)).toMatch(/^Extending video is not available on free credits/)
    }
    expect(freeVideoRefusal(ltx!, { enabled: false, maxSeconds: 4 })).toBeNull()
    for (const provider of ["veo-extend", "runway-extend", "seedance-2-5-extend", "seedance-2-0-extend"]) {
      const job = freeVideoRequestForJob("extend-video", provider, { provider })
      expect(freeVideoRefusal(job!, ON)?.error, provider).toMatch(/^Extending video is not available on free credits/)
    }
  })

  // Defence in depth: an Extend Video job whose provider no catalog entry
  // knows (a retired id that slipped past normalization, a provider added to
  // the lane before the catalog) is still an extension, refused by its id.
  it("an Extend Video job is refused even when its provider names no catalog model (label = the provider id)", () => {
    for (const provider of ["seedance-2-extend", "no-such-extend"]) {
      const job = freeVideoRequestForJob("extend-video", `${provider}:8s:720p`, { provider, duration: 8, resolution: "720p" })
      expect(job, provider).toMatchObject({ provider, duration: 8, resolution: "720p", extend: true })
      expect(freeVideoLock(job!, ON), provider).toEqual({ kind: "extend", label: provider })
      expect(freeVideoRefusal(job!, ON)?.error, provider).toMatch(/^Extending video is not available on free credits/)
      expect(freeVideoRefusal(job!, { enabled: false, maxSeconds: 4 }), provider).toBeNull()
    }
    // A payload that names no provider is judged by the id it reserves under.
    const unnamed = freeVideoRequestForJob("extend-video", "veo-extend:quality", {})
    expect(unnamed).toMatchObject({ provider: "veo-extend", extend: true })
    expect(freeVideoRefusal(unnamed!, ON)?.error).toMatch(/^Extending video is not available on free credits/)
    // Any other job naming no catalog model is still no video request.
    expect(freeVideoRequestForJob("generate-video", "no-such-model:8s", { provider: "no-such-model" })).toBeUndefined()
  })

  it("LTX 2.3 Pro generation is still judged as generation (the extension mark rides the Extend Video lane only)", () => {
    const gen = freeVideoRequestForJob("generate-video", "ltx-2.3-pro:1080p:6s", { provider: "ltx-2.3-pro", duration: 6, resolution: "1080p" })
    expect(gen?.extend).toBeUndefined()
    expect(freeVideoRefusal(gen!, { enabled: true, maxSeconds: 10 })).toBeNull()
  })
})

it("allows PixVerse V7 on free credits only at 480p within four seconds", () => {
  const provider = "pixverse-v7"
  const limits = { enabled: true, maxSeconds: 4 }
  for (const duration of [3, 4]) expect(freeVideoRefusal({ provider, duration, resolution: "480p" }, limits)).toBeNull()
  for (const resolution of ["720p", "1080p", "2k"]) expect(freeVideoRefusal({ provider, duration: 3, resolution }, limits)).not.toBeNull()
  expect(freeVideoRefusal({ provider, duration: 5, resolution: "480p" }, limits)).not.toBeNull()
})

it.each(["text-to-video", "image-to-video"])("opens only short 480p Kling Preview generation on %s", job => {
  const provider = "kling-4-5-preview"
  const request = (duration: number, resolution: string) => freeVideoRequestForJob(job, provider, { provider, duration, resolution })!
  for (const duration of [3, 4]) expect(freeVideoRefusal(request(duration, "480p"), ON)).toBeNull()
  expect(freeVideoRefusal(request(5, "480p"), ON)).not.toBeNull()
  expect(freeVideoRefusal(request(4, "1080p"), ON)).not.toBeNull()
  expect(freeVideoModelRefusal("kling-4-5-preview-hd", ON)).not.toBeNull()
})

// A run is judged on the length it delivers (decided 2026-12-25): VEO 3.1 Lite
// renders a reference run at 8 s whatever length is asked, so on free credits
// (4 s at most) such a run is refused with the same sentence a 6 s request
// gets, and a run with no references is judged as it always was.
describe("free-credit video limits: a reference run is judged on the length it delivers", () => {
  const veo = { provider: "veo3_lite", duration: 4, resolution: "720p" }
  const pictures = { referenceImageUrls: ["https://r2/r1.png"] }

  it("refuses a body or payload that sends reference pictures, on either lane", () => {
    const longer = freeVideoRefusal(freeVideoRequestOf({ ...veo, duration: 6 })!, ON)
    expect(longer).not.toBeNull()
    for (const [job, raw] of [
      ["image-to-video", { ...veo, ...pictures }],
      ["image-to-video", { ...veo, ...pictures, imageUrl: "https://img/start.png" }],
      ["image-to-video", { ...veo, imageUrl: "https://img/start.png", generationType: "REFERENCE_2_VIDEO" }],
      ["text-to-video", { ...veo, ...pictures }],
    ] as const) {
      expect(freeVideoRefusal(freeVideoRequestForJob(job, "veo3_lite", raw)!, ON), JSON.stringify(raw)).toEqual(longer)
    }
    expect(freeVideoRefusal(freeVideoRequestOf({ ...veo, ...pictures })!, ON)).toEqual(longer)
  })

  it("lets the same request through with no references, and a reference run where the limit allows its length", () => {
    expect(freeVideoRefusal(freeVideoRequestOf(veo)!, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestForJob("image-to-video", "veo3_lite", { ...veo, imageUrl: "https://img/start.png" })!, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestForJob("text-to-video", "veo3_lite", veo)!, ON)).toBeNull()
    // The text lane reads its pictures alone: a declared mode with none is a plain run there.
    expect(freeVideoRefusal(freeVideoRequestForJob("text-to-video", "veo3_lite", { ...veo, generationType: "REFERENCE_2_VIDEO" })!, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestOf({ ...veo, ...pictures })!, { enabled: true, maxSeconds: 8 })).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestOf({ ...veo, ...pictures })!, { enabled: false, maxSeconds: 4 })).toBeNull()
  })

  it("changes nothing for a model that renders the length asked", () => {
    const flash = { provider: "kling-4-flash", duration: 4, resolution: "720p" }
    expect(freeVideoRefusal(freeVideoRequestOf(flash)!, ON)).toBeNull()
    expect(freeVideoRefusal(freeVideoRequestOf({ ...flash, ...pictures })!, ON)).toBeNull()
  })
})


/**
 * Every video producer has a length rule (decided 2026-10-07), so a listing can
 * price a length-priced step on any chain of them and never quote below the
 * charge. A node that delivers a video and has no rule fails here, and so does
 * a rule that cannot bound its output without being named in
 * `UNBOUNDED_LENGTH_REASONS` — the list of what the listing still cannot bound,
 * which may only shrink.
 *
 * The rules are checked against the functions each node's own run prices with
 * (generate-video-pro's clamp, the lip-sync audio cap, the cinematic clamp, ...).
 *
 * The pro pricing's `model_pricing` lookups MISS here, so each price is the
 * STATIC_CREDIT_COSTS row (as in generate-video-pro-credits.test.ts). Without
 * this, every distinct id waited about 7 s for the test setup's unreachable
 * Supabase URL to fail before falling back to that same row.
 */
import { afterEach, describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("../supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: () => Promise.resolve({ data: null, error: { code: "PGRST116" } }),
        }),
      }),
    }),
  },
}))
import {
  AI_AVATAR_MAX_AUDIO_SEC,
  AI_AVATAR_MAX_DURATION_SEC,
  CINEMATIC_MAX_DURATION_SEC,
  VIDEO_SFX_PRICING,
  VIDEO_UTIL_PRICING,
  clampCinematicDuration,
  estimateScriptDurationSec,
  getLipSyncMaxAudioSeconds,
  ltxExtendDurationSec,
} from "@nodaro/shared/credits"
import {
  DYNAMIC_PRODUCER_TYPES,
  VIDEO_PRODUCER_TYPES,
  RENDER_NODE_TYPE_IDS,
  isRenderNodeType,
} from "@nodaro/shared/nodes"
import {
  MODEL_CATALOG,
} from "@nodaro/shared/model-catalog"
import {
  PRO3D_RENDER_LIMITS,
} from "@nodaro/shared/scene3d"
import {
  DYNAMIC_VIDEO_OUTPUT_TYPES,
  PASS_THROUGH_VIDEO_TYPES,
  SLIDESHOW_MAX_IMAGES,
  longestCatalogVideoSec,
  motionTransferCeilingSec,
  UNBOUNDED_LENGTH_REASONS,
  VIDEO_OUTPUT_LENGTH_RULES,
  floorLength,
  usecaseLength,
  videoOutputLength,
  type InputLength,
  type WireInput,
  type WireLength,
} from "../video-output-length.js"
import { USE_CASE_SPECS, editPlanRenderEstimateLength, renderLengthSec, TRAILER_MAX_SEC, usecaseTypeOfBuilder } from "@nodaro/render-rules"
import { generateVideoProClampedSec, generateVideoProLengthSec } from "../generate-video-pro-length.js"
import { tailRecipeSeconds } from "../extend-recipe.js"
import { adoptUgcClipModels, clearUgcClipCeiling } from "../private-plugins/ugc-clip-ceiling-registry.js"
import { pixverseExtendSeconds } from "../extend-native.js"
import { computeGenerateVideoProPricing } from "../../ee/billing/video-pro-run-pricing.js"
import { probeDataOf } from "./helpers/unbounded-length-probe.js"

const fixed = (sec: number): InputLength => ({ fixedSec: sec, perEpisodeSec: 0 })
const episode: InputLength = { fixedSec: 0, perEpisodeSec: 60 }
const wire = (kind: WireInput["kind"], length: WireLength, handle: string | null = null, sourceId = `${kind}-${handle ?? "w"}`): WireInput => ({ sourceId, handle, kind, length })
const video = (length: WireLength, handle = "video") => wire("video", length, handle)
const audio = (length: WireLength, handle = "audio") => wire("audio", length, handle)
const run = (type: string, inputs: WireInput[], data: Record<string, unknown> = {}) => videoOutputLength({ id: "n", type, data }, inputs)

describe("every video producer has a length rule", () => {
  const delivering = [...new Set([...VIDEO_PRODUCER_TYPES, ...DYNAMIC_VIDEO_OUTPUT_TYPES])]

  it.each(delivering)("%s", (type) => {
    expect(VIDEO_OUTPUT_LENGTH_RULES[type], `${type} has no length rule in video-output-length.ts`).toBeDefined()
  })

  it("no rule names a node that delivers no video", () => {
    for (const type of Object.keys(VIDEO_OUTPUT_LENGTH_RULES)) expect(delivering, type).toContain(type)
  })

  it("a render is read as a render, and only a render", () => {
    for (const [type, rule] of Object.entries(VIDEO_OUTPUT_LENGTH_RULES)) expect(rule.via === "render", type).toBe(isRenderNodeType(type))
  })

  it("the dynamic steps the registry lists are the dynamic producers the platform has", () => {
    for (const type of DYNAMIC_VIDEO_OUTPUT_TYPES) expect(DYNAMIC_PRODUCER_TYPES.has(type) || VIDEO_PRODUCER_TYPES.has(type), type).toBe(true)
  })
})

describe("a render's length is the EDL's, for every render the registry holds", () => {
  it.each(RENDER_NODE_TYPE_IDS)("%s is read off the render's own estimate, and is not an unbounded producer", (type) => {
    expect(VIDEO_OUTPUT_LENGTH_RULES[type]?.via, `${type} must be via "render" (the EDL length, or its per-minute episode rule)`).toBe("render")
    expect(UNBOUNDED_LENGTH_REASONS[type], `${type} is a render: its length is bounded`).toBeUndefined()
  })

  it("Speaker View (C3.2) has the very rule Apply EDL has, so a render added to the registry cannot drift from it", () => {
    expect(VIDEO_OUTPUT_LENGTH_RULES["speaker-view"]).toEqual(VIDEO_OUTPUT_LENGTH_RULES["apply-edl"])
    expect(VIDEO_PRODUCER_TYPES.has("speaker-view")).toBe(true)
    expect(DYNAMIC_VIDEO_OUTPUT_TYPES).toContain("speaker-view")
  })
})

describe("what the listing cannot bound is named, and only that", () => {
  // Fully known inputs on every handle a producer reads; and the same with the
  // audio's length unknown (a generated or wired-in audio has none before the run).
  const handles = ["video", "in", "media"]
  const knownInputs = [...handles.map((h) => video(fixed(30), h)), audio(fixed(20), "audio")]
  const audioUnknown = [...handles.map((h) => video(fixed(30), h)), audio(undefined, "audio")]
  // Each type is probed on the data a saved node of it may carry (helpers/unbounded-length-probe.ts),
  // never only on its default, so a change of default does not flip the answer.
  const unboundedBy = (inputs: WireInput[]) =>
    Object.entries(VIDEO_OUTPUT_LENGTH_RULES)
      .filter(([, rule]) => rule.via === "rule")
      .filter(([type]) => probeDataOf(type).some((data) => run(type, inputs, data) === "unknown"))
      .map(([type]) => type)

  it("the producers that can return unknown are exactly UNBOUNDED_LENGTH_REASONS", () => {
    const named = Object.keys(UNBOUNDED_LENGTH_REASONS).filter((t) => VIDEO_OUTPUT_LENGTH_RULES[t]?.via === "rule")
    const found = [...new Set([...unboundedBy(knownInputs), ...unboundedBy(audioUnknown)])]
    expect(found.sort()).toEqual(named.sort())
  })

  it("pins the burn-down list (it only shrinks: delete an entry when its rule gets a bound)", () => {
    expect(Object.keys(UNBOUNDED_LENGTH_REASONS).sort()).toEqual(
      [
        "assemble-narrated-video",
        "extend-video",
        "gif-to-video",
        "list",
        "manual-edit",
        "merge-video-audio",
        "reduce",
        "render-video",
        "slideshow",
        "still-to-video",
        "sub-workflow",
        "suno-music-video",
        "youtube-video",
      ].sort(),
    )
  })
})

describe("the floor: never below the length the next step's run reads", () => {
  it("lifts a fixed length to the estimators' fallback when the node carries no duration", () => {
    expect(floorLength(fixed(3), {})).toEqual(fixed(VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS))
  })
  it("reads the node's own configured duration", () => {
    expect(floorLength(fixed(3), { duration: 12 })).toEqual(fixed(12))
  })
  it("leaves a longer length and a per-minute length alone", () => {
    expect(floorLength(fixed(30), {})).toEqual(fixed(30))
    expect(floorLength(episode, {})).toEqual(episode)
    expect(floorLength("unknown", {})).toBe("unknown")
  })
})

describe("steps that keep their input's length", () => {
  it.each(PASS_THROUGH_VIDEO_TYPES)("%s passes a fixed length and a per-minute length through", (type) => {
    expect(run(type, [video(fixed(90))])).toEqual(fixed(90))
    expect(run(type, [video(episode)])).toEqual(episode)
    expect(run(type, [video("unknown")])).toBe("unknown")
    expect(run(type, [])).toBe("unknown")
  })

  it("the dual-mode steps keep a video or an audio", () => {
    for (const type of ["adjust-volume", "voice-changer", "voice-changer-pro", "dubbing"]) {
      expect(run(type, [wire("video", fixed(40), "in")]), type).toEqual(fixed(40))
      expect(run(type, [wire("audio", fixed(40), "in")]), type).toEqual(fixed(40))
    }
  })

  it("Mask Composite follows its foreground, or its background with a pixelate / blur fill (a wired foreground is then ignored)", () => {
    const wires = [video(fixed(20)), video(fixed(70), "background-video"), video(fixed(20), "mask-video")]
    expect(run("mask-composite", wires)).toEqual(fixed(20))
    expect(run("mask-composite", wires, { fill: "video" })).toEqual(fixed(20))
    expect(run("mask-composite", wires, { fill: "pixelate" })).toEqual(fixed(70))
    expect(run("mask-composite", wires, { fill: "blur" })).toEqual(fixed(70))
    expect(run("mask-composite", [video(fixed(20))], { fill: "blur" })).toBe("unknown")
  })

  it("Edit Video Pro adds a stitch seam to its source", () => {
    expect(run("edit-video-pro", [video(fixed(60))])).toEqual(fixed(61))
    expect(run("edit-video-pro", [video(episode)])).toEqual({ fixedSec: 1, perEpisodeSec: 60 })
  })
})

describe("generate-video-pro: the clamp its pricing applies", () => {
  const providers = ["seedance-2", "seedance-2-fast", "veo3", "kling-3-omni"].filter((p) => MODEL_CATALOG[p]?.durations?.length)
  it.each(providers)("%s: the helper's clamp is the pricing's clampedDurationSec", async (provider) => {
    for (const duration of [undefined, 1, 4, 8, 12, 15, 16, 30, 61, 200]) {
      let pricing
      try {
        pricing = await computeGenerateVideoProPricing({ provider, resolution: "720p", durationSec: duration ?? 8 })
      } catch {
        continue // a provider the pro engine cannot price at this shape: no run to follow
      }
      expect(generateVideoProClampedSec(provider, duration), `${provider} @ ${duration}`).toBe(pricing.clampedDurationSec)
      expect(generateVideoProLengthSec(provider, duration), `${provider} @ ${duration}`).toBeGreaterThanOrEqual(pricing.clampedDurationSec)
    }
  }, 120_000)

  it("lists the configured duration, and a stitched clip one second over", () => {
    expect(run("generate-video-pro", [], { provider: "seedance-2", duration: 10 })).toEqual(fixed(10))
    expect(run("generate-video-pro", [], { provider: "seedance-2", duration: 40 })).toEqual(fixed(41))
  })

  it("an unset duration is the run's 8 seconds", () => {
    expect(run("generate-video-pro", [], { provider: "seedance-2" })).toEqual(fixed(8))
    // A length another node gives arrives as text, read as the run reads it.
    expect(run("generate-video-pro", [], { provider: "seedance-2", duration: "10 seconds" })).toEqual(fixed(10))
  })
})

describe("Cinematic Avatar", () => {
  it("lists the clamped duration", () => {
    expect(run("cinematic-avatar", [], { duration: 6 })).toEqual(fixed(clampCinematicDuration(6)))
  })
  it("lists the 15-second ceiling on auto duration, as its run reserves it", () => {
    expect(run("cinematic-avatar", [], { duration: 5, autoDuration: true })).toEqual(fixed(CINEMATIC_MAX_DURATION_SEC))
  })
})

describe("Speech to Video: its frames divided by its frame rate, never the audio's length", () => {
  it("reads the clip its run asks for", () => {
    expect(run("speech-to-video", [], { numFrames: 80, fps: 8 })).toEqual(fixed(10))
    expect(run("speech-to-video", [], { numFrames: 72, fps: 8 })).toEqual(fixed(9))
    // A count or a rate outside the model's range is the nearest it renders.
    expect(run("speech-to-video", [], { numFrames: 120, fps: 3 })).toEqual(fixed(10))
    // Its default clip is 5 s, and a step after any clip that short lists at the estimators' 8 s (`floorLength`).
    expect(run("speech-to-video", [], {})).toEqual(fixed(VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS))
  })

  it("a longer, a shorter or an unknown audio changes nothing", () => {
    for (const length of [fixed(2), fixed(30), fixed(120), episode, "unknown" as const, undefined]) {
      expect(run("speech-to-video", [audio(length)], { numFrames: 80, fps: 8 }), JSON.stringify(length)).toEqual(fixed(10))
    }
  })
})

describe("Lip Sync: the audio, capped at what its provider takes", () => {
  it("a known audio is its length up to the cap", () => {
    const cap = getLipSyncMaxAudioSeconds("kling-avatar")
    expect(run("lip-sync", [audio(fixed(40))], { provider: "kling-avatar" })).toEqual(fixed(40))
    expect(run("lip-sync", [audio(fixed(cap + 100))], { provider: "kling-avatar" })).toEqual(fixed(cap))
  })
  it("an unknown audio is the provider's cap (the run trims to it)", () => {
    expect(run("lip-sync", [audio(undefined)], { provider: "infinitalk" })).toEqual(fixed(getLipSyncMaxAudioSeconds("infinitalk")))
    expect(run("lip-sync", [], { provider: "heygen-lipsync-precision" })).toEqual(fixed(300))
  })
  it("an audio that follows the episode lists at the cap", () => {
    expect(run("lip-sync", [audio(episode)], { provider: "kling-avatar" })).toEqual(fixed(300))
  })
  it("an audio wire carried as a video (it left a dynamic step) is the audio, never the video", () => {
    const cap = getLipSyncMaxAudioSeconds("kling-avatar")
    expect(run("lip-sync", [wire("video", "unknown", "audio")], { provider: "kling-avatar" })).toEqual(fixed(cap))
    expect(run("lip-sync", [wire("video", undefined, "audio")], { provider: "kling-avatar" })).toEqual(fixed(cap))
  })
  it("a video-driven mode is never below the video", () => {
    expect(run("lip-sync", [video(fixed(500)), audio(fixed(20))], { provider: "sync-lipsync-v3" })).toEqual(fixed(500))
    expect(run("lip-sync", [video("unknown"), audio(fixed(20))], { provider: "sync-lipsync-v3" })).toBe("unknown")
  })
  it("OmniHuman 2.0: its audio, up to 5 minutes (longer is refused, so never above); 1.5 keeps its 60 s", () => {
    expect(run("lip-sync", [audio(fixed(120))], { provider: "omnihuman-2-0" })).toEqual(fixed(120))
    expect(run("lip-sync", [audio(fixed(400))], { provider: "omnihuman-2-0" })).toEqual(fixed(300))
    expect(run("lip-sync", [audio(undefined)], { provider: "omnihuman-2-0" })).toEqual(fixed(300))
    expect(run("lip-sync", [audio(fixed(90))], { provider: "omnihuman-1-5" })).toEqual(fixed(60))
    // Under 4 s the clip is padded to 4 s; every listed length is floored at the
    // estimators' 8 s anyway (`floorLength`), so 2.0 and 1.5 list the same there.
    expect(run("lip-sync", [audio(fixed(3.2))], { provider: "omnihuman-2-0" })).toEqual(run("lip-sync", [audio(fixed(3.2))], { provider: "omnihuman-1-5" }))
  })
})

describe("AI Avatar", () => {
  it("text mode: the script's estimated reading, as its own reserve counts it", () => {
    const script = "a".repeat(240)
    expect(run("ai-avatar", [], { speechMode: "text", script, voiceSpeed: 1 })).toEqual(fixed(Math.max(estimateScriptDurationSec(script, 1), VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS)))
  })
  it("text mode with a wired script or a {Label} in it: the top bucket", () => {
    expect(run("ai-avatar", [wire("other", undefined, "script")], { speechMode: "text", script: "hi" })).toEqual(fixed(AI_AVATAR_MAX_DURATION_SEC))
    expect(run("ai-avatar", [], { speechMode: "text", script: "read {Script} aloud" })).toEqual(fixed(AI_AVATAR_MAX_DURATION_SEC))
  })
  it("audio mode: the audio, trimmed to 600 seconds", () => {
    expect(run("ai-avatar", [audio(fixed(100))], { speechMode: "audio" })).toEqual(fixed(100))
    expect(run("ai-avatar", [audio(fixed(5000))], { speechMode: "audio" })).toEqual(fixed(AI_AVATAR_MAX_AUDIO_SEC))
    expect(run("ai-avatar", [audio(undefined)], { speechMode: "audio" })).toEqual(fixed(AI_AVATAR_MAX_AUDIO_SEC))
  })
})

describe("Motion Transfer: the driving video, at most the longest tier priced", () => {
  const ceiling = motionTransferCeilingSec()
  it("the ceiling is the top tier its credit id carries", () => {
    expect(Number.isFinite(ceiling)).toBe(true)
    expect(ceiling).toBe(30)
  })
  it("lists the video's length up to the ceiling", () => {
    expect(run("motion-transfer", [video(fixed(12))])).toEqual(fixed(12))
    expect(run("motion-transfer", [video(fixed(600))])).toEqual(fixed(ceiling))
    expect(run("motion-transfer", [video(episode)])).toEqual(fixed(ceiling))
  })
  it("an unknown video is the ceiling", () => {
    expect(run("motion-transfer", [])).toEqual(fixed(ceiling))
  })
})

describe("UGC Clip: one clip, at most the longest clip of the models the deployment renders it with, else of the catalog", () => {
  // The catalog's own maximum, read here without the rule's code.
  const catalogMax = Math.max(0, ...Object.values(MODEL_CATALOG).filter((m) => m.kind === "video").flatMap((m) => [...(m.durations ?? [])]))
  const longestOf = (id: string) => Math.max(0, ...(MODEL_CATALOG[id]?.durations ?? []))
  // The model the deployment registers here: its longest clip is 30 s, while the catalog's longest is 60 s (PixVerse V7's). Picked by its length, never named.
  const SHORT_ID = Object.keys(MODEL_CATALOG).find((id) => MODEL_CATALOG[id]!.kind === "video" && longestOf(id) === 30)!
  const SHORT = longestOf(SHORT_ID)
  afterEach(() => clearUgcClipCeiling())

  it("the fallback is the longest duration any catalog video model declares: 60 s (PixVerse V7's)", () => {
    expect(longestOf("pixverse-v7")).toBe(60)
    expect(catalogMax).toBe(60)
    expect(longestCatalogVideoSec()).toBe(catalogMax)
  })
  it("nothing registered: lists one clip at the catalog's longest (60 s), whatever its ticket wire carries", () => {
    expect(run("ugc-clip", [])).toEqual(fixed(60))
    expect(run("ugc-clip", [wire("other", undefined, "clip")])).toEqual(fixed(60))
    expect(run("ugc-clip", [wire("other", fixed(600), "clip")])).toEqual(fixed(60))
  })
  it("the deployment's UGC lane registered a 30 s model while the catalog's longest is 60 s: one clip at 30 s", () => {
    expect(SHORT).toBe(30)
    expect(adoptUgcClipModels({ clipModels: () => [SHORT_ID] })).toBe(30)
    expect(run("ugc-clip", [])).toEqual(fixed(30))
    expect(run("ugc-clip", [wire("other", fixed(600), "clip")])).toEqual(fixed(30))
  })
  it("is bounded: it is not in the unbounded list", () => {
    expect(UNBOUNDED_LENGTH_REASONS["ugc-clip"]).toBeUndefined()
  })
})

describe("Extend Video: the input and what the extension adds", () => {
  it("LTX adds its own duration (default 6 s)", () => {
    expect(run("extend-video", [video(fixed(30))], { provider: "ltx-2.3-pro", duration: 10 })).toEqual(fixed(30 + ltxExtendDurationSec(10)))
    expect(run("extend-video", [video(fixed(30))], { provider: "ltx-2.3-pro" })).toEqual(fixed(30 + ltxExtendDurationSec(undefined)))
  })
  // Both Seedance providers, and the retired id (it runs as Seedance 2.5).
  const SEEDANCE_EXTENDS = ["seedance-2-5-extend", "seedance-2-0-extend", "seedance-2-extend"]
  it.each(SEEDANCE_EXTENDS)("Seedance extend adds its duration, 8 s when unset, as its price counts it (%s)", (provider) => {
    expect(run("extend-video", [video(fixed(30))], { provider, duration: 12 })).toEqual(fixed(42))
    expect(run("extend-video", [video(fixed(30))], { provider })).toEqual(fixed(38))
    expect(run("extend-video", [video(episode)], { provider, duration: 4 })).toEqual({ fixedSec: 4, perEpisodeSec: 60 })
  })
  it.each(SEEDANCE_EXTENDS)("Seedance extend adds what the run generates: its duration snapped up to the 4-second floor (%s)", (provider) => {
    expect(run("extend-video", [video(fixed(30))], { provider, duration: 2 })).toEqual(fixed(34))
    expect(run("extend-video", [video(fixed(30))], { provider, duration: 1.4 })).toEqual(fixed(34))
  })
  it("Seedance extend adds at most its provider's window ceiling", () => {
    expect(run("extend-video", [video(fixed(30))], { provider: "seedance-2-5-extend", duration: 35 })).toEqual(fixed(60))
    expect(run("extend-video", [video(fixed(30))], { provider: "seedance-2-extend", duration: 35 })).toEqual(fixed(60))
    expect(run("extend-video", [video(fixed(30))], { provider: "seedance-2-0-extend", duration: 25 })).toEqual(fixed(45))
  })
  it.each(["seedance-2-5-extend", "seedance-2-0-extend"] as const)(
    "Seedance extend adds the seconds the route queues and the worker generates (tailRecipeSeconds, %s)",
    (provider) => {
      for (const duration of [undefined, 1, 4, 7.6, "12", 15, 16, 25, 30, 45]) {
        expect(run("extend-video", [video(fixed(30))], { provider, duration }), String(duration)).toEqual(fixed(30 + tailRecipeSeconds(provider, duration)))
      }
    },
  )
  it("PixVerse V6 extend adds its duration to the source, 5 s when unset, in its 1–15 s (pixverseExtendSeconds)", () => {
    expect(run("extend-video", [video(fixed(8))], { provider: "pixverse-v6-extend", duration: 5 })).toEqual(fixed(13))
    expect(run("extend-video", [video(fixed(30))], { provider: "pixverse-v6-extend" })).toEqual(fixed(35))
    expect(run("extend-video", [video(fixed(30))], { provider: "pixverse-v6-extend", duration: 1 })).toEqual(fixed(31))
    expect(run("extend-video", [video(fixed(30))], { provider: "pixverse-v6-extend", duration: 40 })).toEqual(fixed(45))
    expect(run("extend-video", [video(episode)], { provider: "pixverse-v6-extend", duration: 4 })).toEqual({ fixedSec: 4, perEpisodeSec: 60 })
    for (const duration of [undefined, 1, 2.4, "9", 15, 16]) {
      expect(run("extend-video", [video(fixed(30))], { provider: "pixverse-v6-extend", duration }), String(duration)).toEqual(fixed(30 + pixverseExtendSeconds(duration)))
    }
  })
  it("Grok extend adds its 6 or 10 s to the source, 6 when unset (grokExtendSeconds)", () => {
    expect(run("extend-video", [video(fixed(6))], { provider: "grok-extend", duration: 10 })).toEqual(fixed(16))
    expect(run("extend-video", [video(fixed(6))], { provider: "grok-extend" })).toEqual(fixed(12))
    expect(run("extend-video", [video(fixed(10))], { provider: "grok-extend", duration: "10" })).toEqual(fixed(20))
    expect(run("extend-video", [video(fixed(10))], { provider: "grok-extend", duration: 8 })).toEqual(fixed(16))
  })
  it("VEO and Runway extend add a length the catalog does not declare: unknown", () => {
    expect(run("extend-video", [video(fixed(8))], { provider: "veo-extend" })).toBe("unknown")
    expect(run("extend-video", [video(fixed(8))], { provider: "runway-extend" })).toBe("unknown")
  })
})

describe("Video to Video", () => {
  it("is its input, or the 5 or 10 seconds it is set to render when longer", () => {
    expect(run("video-to-video", [video(fixed(30))], { provider: "wan" })).toEqual(fixed(30))
    expect(run("video-to-video", [video(fixed(3))], { provider: "kling-o1", v2vDuration: "10" })).toEqual(fixed(10))
    expect(run("video-to-video", [video(episode)], { provider: "wan" })).toEqual(episode)
    expect(run("video-to-video", [video(fixed(3))], { provider: "wan-videoedit", videoEditDuration: "10" })).toEqual(fixed(10))
    // A length the edit does not take is the whole clip, as when the node names none.
    const whole = run("video-to-video", [video(fixed(3))], { provider: "wan-videoedit" })
    for (const videoEditDuration of ["0", "abc", -5, 1e9, 10.4]) {
      expect(run("video-to-video", [video(fixed(3))], { provider: "wan-videoedit", videoEditDuration }), String(videoEditDuration)).toEqual(whole)
    }
  })
})

describe("Speed Ramp", () => {
  it("a constant speed divides the length, per minute included", () => {
    expect(run("speed-ramp", [video(fixed(60))], { speed: 2 })).toEqual(fixed(30))
    expect(run("speed-ramp", [video(episode)], { speed: 0.5 })).toEqual({ fixedSec: 0, perEpisodeSec: 120 })
  })
  it("never shorter than the input's when slowed, whatever the ramps", () => {
    expect(run("speed-ramp", [video(fixed(60))], { ramps: [{ start: 10, end: 20, speed: 0.5 }, { start: 30, end: 40, speed: 4 }] })).toEqual(fixed(70))
  })
  it("an unset speed keeps the length", () => {
    expect(run("speed-ramp", [video(fixed(60))])).toEqual(fixed(60))
  })
})

describe("Merge Video Audio", () => {
  it("is the video when the audio ends inside it", () => {
    expect(run("merge-video-audio", [wire("video", fixed(60), "in"), wire("audio", fixed(20), "in")])).toEqual(fixed(60))
  })
  it("ends with a track that starts late and runs past it", () => {
    const track = wire("audio", fixed(20), "in", "voice")
    expect(run("merge-video-audio", [wire("video", fixed(30), "in"), track], { trackSettings: { voice: { startTime: 25 } } })).toEqual(fixed(45))
  })
  it("an audio that left a dynamic step (carried as a video wire) is not taken for the video, and keeps its start offset", () => {
    const voice = wire("video", fixed(20), "in", "voice")
    const clip = wire("video", fixed(60), "in", "clip")
    for (const inputs of [[voice, clip], [clip, voice]]) {
      expect(run("merge-video-audio", inputs, { trackSettings: { voice: { startTime: 50 } } })).toEqual(fixed(70))
    }
  })
  it("an audio with no length before the run: unknown", () => {
    expect(run("merge-video-audio", [wire("video", fixed(30), "in"), wire("audio", undefined, "in")])).toBe("unknown")
  })
})

describe("Assemble Narrated Video: each block is its clip or its narration, the longer", () => {
  it("sums the blocks", () => {
    expect(run("assemble-narrated-video", [video(fixed(5)), audio(fixed(8)), video(fixed(6)), audio(fixed(3))])).toEqual(fixed(14))
  })
  it("a narration with no length before the run: unknown", () => {
    expect(run("assemble-narrated-video", [video(fixed(5)), audio(undefined)])).toBe("unknown")
  })
})

describe("Slideshow", () => {
  it("a wired audio is the total", () => {
    expect(run("slideshow", [audio(fixed(90))])).toEqual(fixed(90))
    expect(run("slideshow", [audio(episode)])).toEqual(episode)
    expect(run("slideshow", [audio(undefined)])).toBe("unknown")
  })
  it("with no audio: at most 100 images at the longest slot", () => {
    expect(run("slideshow", [], { perImageDuration: 4 })).toEqual(fixed(SLIDESHOW_MAX_IMAGES * 4))
    expect(run("slideshow", [], { perImageDuration: 2, imageDurations: [null, 7] })).toEqual(fixed(SLIDESHOW_MAX_IMAGES * 7))
    expect(run("slideshow", [])).toEqual(fixed(SLIDESHOW_MAX_IMAGES * 3))
  })
  it("the cap is the route's", () => {
    const route = readFileSync(join(__dirname, "..", "..", "routes", "slideshow.ts"), "utf8")
    expect(route).toMatch(new RegExp(`imageUrls: z\\.array\\([^\\n]*\\)\\.max\\(${SLIDESHOW_MAX_IMAGES}[,)]`))
  })
})

describe("3D Render Pro", () => {
  it("lists the render's own duration ceiling", () => {
    expect(run("pro-3d-render", [])).toEqual(fixed(PRO3D_RENDER_LIMITS.maxDurationSeconds))
  })
})

describe("Split into Chunks", () => {
  it("no chunk is longer than the chunk length", () => {
    expect(run("split-media", [wire("video", fixed(600), "in")], { chunkDuration: 30 })).toEqual(fixed(30))
    expect(run("split-media", [wire("video", fixed(10), "in")], { chunkDuration: 30 })).toEqual(fixed(10))
    expect(run("split-media", [wire("video", "unknown", "in")], { chunkDuration: 30 })).toEqual(fixed(30))
  })
})

describe("the four length-priced steps pass a length on", () => {
  it("Trim: a fixed window is the window, any other mode its input", () => {
    expect(run("trim-video", [wire("video", fixed(900), "in")], { trimMode: "time", startTime: 5, endTime: 25 })).toEqual(fixed(20))
    expect(run("trim-video", [wire("video", episode, "in")], { trimMode: "seconds", trimStartSeconds: 1 })).toEqual(episode)
    expect(run("trim-video", [wire("video", fixed(100), "in")], { trimMode: "keep-first-seconds", keepFirstSeconds: 30 })).toEqual(fixed(30))
  })
  it("Loop: its input times its copy count, or its target", () => {
    expect(run("loop-video", [wire("video", fixed(30), "in")], { mode: "repeat", repeatCount: 3 })).toEqual(fixed(90))
    expect(run("loop-video", [wire("video", fixed(30), "in")], { mode: "duration", targetDuration: 120 })).toEqual(fixed(120))
  })
  it("Combine Videos: the sum of its inputs, an unmeasured one at the fallback", () => {
    expect(run("combine-videos", [wire("video", fixed(10), "in"), wire("video", episode, "in")])).toEqual({ fixedSec: 10, perEpisodeSec: 60 })
    expect(run("combine-videos", [wire("video", fixed(10), "in"), wire("video", "unknown", "in")])).toEqual(fixed(10 + VIDEO_UTIL_PRICING.FALLBACK_DURATION_SECONDS))
  })
  it("Video SFX: its input's, at most 300 seconds; the episode or an unknown is the 300", () => {
    expect(run("video-sfx", [wire("video", fixed(40), "video")])).toEqual(fixed(40))
    expect(run("video-sfx", [wire("video", fixed(900), "video")])).toEqual(fixed(VIDEO_SFX_PRICING.MAX_DURATION_SEC))
    expect(run("video-sfx", [wire("video", episode, "video")])).toEqual(fixed(VIDEO_SFX_PRICING.MAX_DURATION_SEC))
    expect(run("video-sfx", [wire("video", "unknown", "video")])).toEqual(fixed(VIDEO_SFX_PRICING.MAX_DURATION_SEC))
  })
})

describe("Trailer: the teaser at its render's estimated length, after its intro card", () => {
  // 40 seconds, the longest trailer the plan cuts (decided 2026-10-18), to the second.
  const teaserSec = renderLengthSec(editPlanRenderEstimateLength({ mode: "trailer" }, undefined))
  // Its rule is its spec's output length (use-case-output-length.test.ts ties every use-case rule to its spec).
  const length = USE_CASE_SPECS.trailer.outputLength!
  it("its spec's output length is the teaser's estimated length, after the intro card", () => {
    expect(teaserSec).toBe(TRAILER_MAX_SEC)
    expect(length).toEqual({ kind: "fixed", fixedSec: teaserSec, after: "introCard" })
  })
  it("no intro card: the teaser's estimated length, whatever the recording's length", () => {
    expect(usecaseLength(length, [video(episode, "media")])).toEqual({ fixedSec: teaserSec, perEpisodeSec: 0 })
  })
  it("an intro card adds its length; one with no known length leaves the delivery unknown", () => {
    expect(usecaseLength(length, [video(episode, "media"), video(fixed(4), "introCard")])).toEqual({ fixedSec: teaserSec + 4, perEpisodeSec: 0 })
    expect(usecaseLength(length, [video(episode, "media"), video("unknown", "introCard")])).toBe("unknown")
  })
  it("the node's own rule (through the floor every rule passes) delivers the same lengths", () => {
    expect(run("episode-trailer", [video(episode, "media")])).toEqual({ fixedSec: teaserSec, perEpisodeSec: 0 })
    expect(run("episode-trailer", [video(episode, "media"), video(fixed(4), "introCard")])).toEqual({ fixedSec: teaserSec + 4, perEpisodeSec: 0 })
    expect(run("episode-trailer", [video(episode, "media"), video("unknown", "introCard")])).toBe("unknown")
  })
})

describe("Speaker Layout: its recording's own length (decided 2026-10-17)", () => {
  // Read through its spec's output length (no central row); its type from its builder key.
  const type = usecaseTypeOfBuilder("speakerLayout")
  it("its spec's output length is the clock's", () => {
    expect(USE_CASE_SPECS.speakerLayout.outputLength).toEqual({ kind: "clock" })
  })
  it("one recording: that recording's length, per minute of the episode included", () => {
    expect(run(type, [video(fixed(3600), "media")])).toEqual(fixed(3600))
    expect(run(type, [video(episode, "media")])).toEqual(episode)
  })
  it("several cameras: the longest; a Master audio: its length", () => {
    expect(run(type, [video(fixed(3000), "media"), wire("video", fixed(3600), "media", "cam-2")])).toEqual(fixed(3600))
    expect(run(type, [video(fixed(3600), "media"), audio(fixed(3700), "masterAudio")])).toEqual(fixed(3700))
  })
  it("a recording whose length is not known: unknown", () => {
    expect(run(type, [video("unknown", "media")])).toBe("unknown")
  })
})

// A model that renders a reference run at one length whatever length is set
// (catalog `referenceRunDurationSec`, VEO 3.1 Lite: 8 s): a step after it, and
// an app's listing, read the 8 s delivered (decided 2026-12-25). With no
// references wired the node reads as it always did.
describe("a generation sent as a reference run reads the length it delivers", () => {
  const picture = (handle: string) => wire("other", undefined, handle)
  const veo = { provider: "veo3_lite", duration: 4, resolution: "720p" }

  it.each(["generate-video", "image-to-video", "text-to-video"])("%s: pictures wired as references make VEO 3.1 Lite's 4 s read 8 s", (type) => {
    const handle = type === "generate-video" ? "imageReferences" : "references"
    expect(run(type, [], veo)).toEqual(fixed(4))
    expect(run(type, [picture(handle)], veo)).toEqual(fixed(8))
    expect(run(type, [picture(handle), picture(handle)], { ...veo, duration: 6 })).toEqual(fixed(8))
    // A start or end frame is no reference.
    expect(run(type, [picture("startFrame"), picture("endFrame")], veo)).toEqual(fixed(4))
  })

  it("an Image to Video node in reference mode sends its frames as references", () => {
    expect(run("image-to-video", [], { ...veo, veoMode: "reference" })).toEqual(fixed(8))
    expect(run("image-to-video", [], { ...veo, veoMode: "frame-to-frame" })).toEqual(fixed(4))
    // Generate Video has no such mode: its run reads the wires alone.
    expect(run("generate-video", [], { ...veo, veoMode: "reference" })).toEqual(fixed(4))
  })

  // Delivery = Reference: a wired frame is moved into the reference pictures
  // before the run, so the run is a reference run with no picture wired.
  it("Delivery = Reference makes a wired frame a reference picture", () => {
    const delivered = { ...veo, frameDelivery: "reference" }
    expect(run("generate-video", [picture("startFrame")], delivered)).toEqual(fixed(8))
    expect(run("generate-video", [picture("startFrame"), picture("endFrame")], delivered)).toEqual(fixed(8))
    expect(run("generate-video", [picture("endFrame")], delivered)).toEqual(fixed(8))
    // No frame wired: the node runs from its prompt, and there is nothing to deliver.
    expect(run("generate-video", [], delivered)).toEqual(fixed(4))
    // An Image to Video node always runs from a frame.
    expect(run("image-to-video", [picture("startFrame")], delivered)).toEqual(fixed(8))
    expect(run("image-to-video", [], delivered)).toEqual(fixed(8))
    // Another delivery, and a Text to Video node, read as before.
    expect(run("generate-video", [picture("startFrame")], { ...veo, frameDelivery: "frame" })).toEqual(fixed(4))
    expect(run("generate-video", [picture("startFrame")], { ...veo, frameDelivery: "auto" })).toEqual(fixed(4))
    expect(run("text-to-video", [], delivered)).toEqual(fixed(4))
  })

  it("references kept on the node count as wired ones do", () => {
    expect(run("generate-video", [], { ...veo, extraRefs: [{ id: "x" }] })).toEqual(fixed(8))
    expect(run("generate-video", [], { ...veo, extraRefs: [] })).toEqual(fixed(4))
  })

  it("a model that renders the length set is unchanged by its references", () => {
    const seedance = { provider: "seedance-2-fast", duration: 5, resolution: "480p" }
    expect(run("generate-video", [picture("imageReferences")], seedance)).toEqual(run("generate-video", [], seedance))
  })
})


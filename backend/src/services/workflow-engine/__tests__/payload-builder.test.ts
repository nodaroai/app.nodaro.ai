import { describe, it, expect, beforeAll, afterAll } from "vitest"

import { buildPayload, buildNodeRefMap, expandWiredLocationRefs, expandWiredObjectCreatureRefs } from "../payload-builder.js"
import type { SimpleNode, SimpleEdge, ResolvedInputs, NodeExecutionState } from "../types.js"
import { serveEveryHouseModel, serveNoHouseModel } from "../../../test/house-models.js"
import { DEFAULT_TRANSCRIBE_NODE_PROVIDER, VIDEO_TO_VIDEO_PROVIDERS, videoRunDurationSec, videoRunReferenceInputsOf, videoRunSendsAsReferences } from "@nodaro/shared/models"
import { sunoMashupCreditId } from "@nodaro/shared/credits"
import { setLlmMeteredSchemaReadyForTesting } from "../../../lib/llm-metered-schema-gate.js"
import sunoSeparateSourceCases from "../../../../../packages/render-rules/fixtures/suno-separate-source.cases.json"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data }
}

function edge(
  source: string,
  target: string,
  sourceHandle?: string | null,
  targetHandle?: string | null,
): SimpleEdge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: sourceHandle ?? null,
    targetHandle: targetHandle ?? null,
  }
}

// ---------------------------------------------------------------------------
// buildPayload
// ---------------------------------------------------------------------------

describe("buildPayload", () => {
  const jobId = "job-1"
  const usageLogId = "usage-1"

  // --- Image generation ---
  describe("generate-image", () => {
    it("builds payload with default provider", () => {
      const n = node("n1", "generate-image", { prompt: "a cat" })
      const result = buildPayload(n, jobId, {}, usageLogId)
      expect(result.jobName).toBe("generate-image")
      expect(result.queueName).toBe("video-generation")
      expect(result.payload.jobId).toBe(jobId)
      expect(result.payload.prompt).toBe("a cat")
      expect(result.payload.provider).toBe("gpt-image-2")
      expect(result.payload.usageLogId).toBe(usageLogId)
    })

    it("appends a wired input to the typed prompt (generate-image auto-inject)", () => {
      // Prompt Injection: a connected prompt now AUTO-APPENDS to the typed
      // prompt (was typed-primary/fallback before — changed via resolvePrompt
      // `appendWired`, passed only by generate-image / generate-video).
      const n = node("n1", "generate-image", { prompt: "typed wins" })
      const inputs: ResolvedInputs = { prompt: "new from upstream" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.prompt).toBe("typed wins. new from upstream")
    })

    it("falls back to the wired input when the typed prompt is empty", () => {
      const n = node("n1", "generate-image", { prompt: "" })
      const inputs: ResolvedInputs = { prompt: "new from upstream" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.prompt).toBe("new from upstream")
    })

    it("passes aspect ratio and seed", () => {
      const n = node("n1", "generate-image", {
        prompt: "test",
        aspectRatio: "16:9",
        seed: 12345,
        provider: "flux",
      })
      const result = buildPayload(n, jobId, {})
      expect(result.payload.aspectRatio).toBe("16:9")
      expect(result.payload.seed).toBe(12345)
      expect(result.payload.provider).toBe("flux")
    })

    it("includes referenceImageUrls from resolved inputs", () => {
      const n = node("n1", "generate-image", { prompt: "test" })
      const inputs: ResolvedInputs = {
        referenceImageUrls: ["https://ref1.png", "https://ref2.png"],
      }
      const result = buildPayload(n, jobId, inputs)
      expect((result.payload.referenceImageUrls as string[]).length).toBeGreaterThanOrEqual(2)
    })
  })

  // --- Edit image ---
  // --- Video generation ---
  describe("image-to-video", () => {
    it("builds payload", () => {
      const n = node("n1", "image-to-video", { provider: "kling", duration: 5 })
      const inputs: ResolvedInputs = { imageUrl: "https://img.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.imageUrl).toBe("https://img.png")
      expect(result.payload.duration).toBe(5)
      expect(result.payload.provider).toBe("kling")
    })

    it("uses startFrameUrl from resolved inputs", () => {
      const n = node("n1", "image-to-video", { provider: "minimax" })
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://start.png",
        endFrameUrl: "https://end.png",
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.imageUrl).toBe("https://start.png")
      expect(result.payload.endFrameUrl).toBe("https://end.png")
    })

    // Drag-to-reorder in the config panel writes `connectedRefImageOrder` to
    // node data. The orchestrator must re-derive `referenceImageUrls` in that
    // order before mention-merge so positional Image-N letters in the
    // assembled prompt match the user's intended ordering. Verified by:
    // (a) passing two character upstreams (edge order kira → mike),
    // (b) setting connectedRefImageOrder=[mike,kira] (reversed),
    // (c) asserting the payload's referenceImageUrls comes out mike-first.
    it("applies connectedRefImageOrder to referenceImageUrls (image-to-video)", () => {
      const consumer = node("v1", "image-to-video", {
        provider: "grok-i2v",
        duration: 5,
        connectedRefImageOrder: ["mike", "kira"],
      })
      const kira = node("kira", "character", {})
      const mike = node("mike", "character", {})
      const states: Record<string, NodeExecutionState> = {
        kira: { status: "completed", output: { imageUrl: "https://kira.png" } },
        mike: { status: "completed", output: { imageUrl: "https://mike.png" } },
      }
      const edges: SimpleEdge[] = [
        edge("kira", "v1", "characterRef", "references"),
        edge("mike", "v1", "characterRef", "references"),
      ]
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://start.png",
        referenceImageUrls: ["https://kira.png", "https://mike.png"],
      }
      const result = buildPayload(consumer, jobId, inputs, undefined, {
        nodes: [consumer, kira, mike],
        edges,
        nodeStates: states,
      })
      const refs = result.payload.referenceImageUrls as string[]
      expect(refs[0]).toBe("https://mike.png")
      expect(refs[1]).toBe("https://kira.png")
    })

    it("falls back to edge order when connectedRefImageOrder is empty", () => {
      const consumer = node("v1", "image-to-video", {
        provider: "grok-i2v",
        duration: 5,
      })
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://start.png",
        referenceImageUrls: ["https://a.png", "https://b.png"],
      }
      const result = buildPayload(consumer, jobId, inputs)
      const refs = result.payload.referenceImageUrls as string[]
      expect(refs[0]).toBe("https://a.png")
      expect(refs[1]).toBe("https://b.png")
    })

    // VEO sends reference pictures in its reference mode. With no start frame
    // the payload declares that mode itself, even when the node never set
    // `veoMode` to "reference": the runner given the bare shape has no picture
    // to send as a frame.
    it("veo i2v with wired references and no start frame → REFERENCE_2_VIDEO even without veoMode", () => {
      const n = node("n1", "image-to-video", { provider: "veo3" })
      const result = buildPayload(n, jobId, { referenceImageUrls: ["https://ref.png"] })
      expect(result.payload.generationType).toBe("REFERENCE_2_VIDEO")
      expect(result.payload.referenceImageUrls).toEqual(["https://ref.png"])
    })

    // A start frame beside reference pictures declares no mode (decided
    // 2026-12-27): the runner then seats the pictures first and the frame after
    // them, named in the prompt as the opening frame, exactly as it does for a
    // direct request. Declared, the frame would be left out of the run. The
    // send itself is held in providers/kie/__tests__/veo-frame-beside-references.test.ts.
    it.each([
      ["image-to-video", 1], ["image-to-video", 2], ["image-to-video", 3],
      ["generate-video", 1], ["generate-video", 2], ["generate-video", 3],
    ] as const)("veo %s with a start frame beside %i reference picture(s) keeps both and declares no mode", (type, count) => {
      const refs = ["https://a.png", "https://b.png", "https://c.png"].slice(0, count)
      const result = buildPayload(node("n1", type, { provider: "veo3_lite", duration: 4 }), jobId, { startFrameUrl: "https://start.png", referenceImageUrls: refs })
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.generationType).toBeUndefined()
      expect(result.payload.imageUrl).toBe("https://start.png")
      expect(result.payload.referenceImageUrls).toEqual(refs)
    })

    it.each(["image-to-video", "generate-video"] as const)("veo %s with a start and an end frame beside reference pictures keeps all three kinds", (type) => {
      const result = buildPayload(node("n1", type, { provider: "veo3_lite" }), jobId, {
        startFrameUrl: "https://start.png", endFrameUrl: "https://end.png", referenceImageUrls: ["https://a.png"],
      })
      // Generate Video names its two frames; neither payload declares reference mode.
      expect(result.payload.generationType).toBe(type === "generate-video" ? "FIRST_AND_LAST_FRAMES_2_VIDEO" : undefined)
      expect(result.payload.imageUrl).toBe("https://start.png")
      expect(result.payload.endFrameUrl).toBe("https://end.png")
      expect(result.payload.referenceImageUrls).toEqual(["https://a.png"])
    })

    // On Generate Video an end frame with no start frame stands in the start
    // frame's slot. Beside reference pictures it is still not a start frame:
    // the payload declares reference mode and the pictures alone are sent.
    it("veo generate-video with an end frame alone beside reference pictures still declares reference mode", () => {
      const result = buildPayload(node("n1", "generate-video", { provider: "veo3_lite" }), jobId, {
        endFrameUrl: "https://end.png", referenceImageUrls: ["https://a.png"],
      })
      expect(result.payload.generationType).toBe("REFERENCE_2_VIDEO")
    })

    // The shared rule every length-counting reader takes (`videoRunSendsAsReferences`)
    // reads every VEO payload with pictures as a reference run, whether the
    // payload declares the mode (no start frame) or leaves it to the runner (a
    // start frame beside the pictures). Pinned here, where it holds.
    it.each([
      ["image-to-video", { referenceImageUrls: ["https://ref.png"] }, "REFERENCE_2_VIDEO"],
      ["image-to-video", { startFrameUrl: "https://start.png", referenceImageUrls: ["https://ref.png"] }, undefined],
      ["generate-video", { referenceImageUrls: ["https://ref.png"] }, "REFERENCE_2_VIDEO"],
      ["generate-video", { startFrameUrl: "https://start.png", referenceImageUrls: ["https://ref.png"] }, undefined],
    ] as Array<[string, ResolvedInputs, string | undefined]>)("veo %s payload with references is the reference run the shared rule reads (%j)", (type, inputs, declared) => {
      const result = buildPayload(node("n1", type, { provider: "veo3_lite", duration: 4 }), jobId, inputs)
      expect(result.payload.generationType).toBe(declared)
      const lane = result.jobName === "text-to-video" ? "text-to-video" : "image-to-video"
      const run = videoRunReferenceInputsOf(result.payload as Record<string, unknown>, lane)
      expect(videoRunSendsAsReferences(run)).toBe(true)
      expect(videoRunDurationSec("veo3_lite", 4, run)).toBe(8)
    })

    // A node set to reference mode itself keeps declaring it with pictures
    // wired beside its start frame: its pictures alone are sent, as before.
    it("veo i2v with veoMode=reference, a start frame and wired references → REFERENCE_2_VIDEO preserved", () => {
      const n = node("n1", "image-to-video", { provider: "veo3_lite", veoMode: "reference" })
      const result = buildPayload(n, jobId, { startFrameUrl: "https://start.png", referenceImageUrls: ["https://ref.png"] })
      expect(result.payload.generationType).toBe("REFERENCE_2_VIDEO")
    })

    // Regression guard: the explicit veoMode="reference" path must keep
    // emitting the hint even with no wired refs (the original behavior).
    it("veo i2v with veoMode=reference (no wired refs) → REFERENCE_2_VIDEO preserved", () => {
      const n = node("n1", "image-to-video", { provider: "veo3", veoMode: "reference" })
      const inputs: ResolvedInputs = { startFrameUrl: "https://start.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.generationType).toBe("REFERENCE_2_VIDEO")
    })

    // No-regression: a plain VEO i2v (start frame only, no refs, no veoMode)
    // must NOT acquire the REFERENCE_2_VIDEO hint — it stays first-frame i2v.
    it("veo i2v with no references and no veoMode → generationType undefined", () => {
      const n = node("n1", "image-to-video", { provider: "veo3" })
      const inputs: ResolvedInputs = { startFrameUrl: "https://start.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.generationType).toBeUndefined()
    })

    // Non-VEO i2v providers carry refs through their OWN provider path
    // (maxRefImages / seedance reference_image_urls), NOT the VEO-only
    // generationType hint — so the hint must stay undefined for them even when
    // refs are wired (gating on isVeoProvider, not on refs alone).
    it("non-veo i2v with references → generationType stays undefined", () => {
      const n = node("n1", "image-to-video", { provider: "grok-i2v", duration: 5 })
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://start.png",
        referenceImageUrls: ["https://ref.png"],
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.generationType).toBeUndefined()
      expect(result.payload.referenceImageUrls).toEqual(["https://ref.png"])
    })
  })

  describe("text-to-video", () => {
    it("builds payload", () => {
      const n = node("n1", "text-to-video", { provider: "kling", prompt: "a sunset" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.prompt).toBe("a sunset")
    })
  })

  // The unified generate-video node dispatches `jobName` dynamically at
  // payload-build time based on the wiring shape. The downstream worker
  // handlers + credit pricing key off the chosen `jobName`, so we verify
  // both the mode-dispatch decision AND the payload shape passed through.
  describe("generate-video", () => {
    // 1. Pure text-only → `text-to-video` worker route + TEXT_2_VIDEO veo hint.
    it("text-only mode → jobName text-to-video + TEXT_2_VIDEO generationType", () => {
      const n = node("n1", "generate-video", { provider: "kling", prompt: "a dog" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.prompt).toBe("a dog")
      expect(result.payload.imageUrl).toBeUndefined()
      expect(result.payload.generationType).toBe("TEXT_2_VIDEO")
    })

    // 2. startFrame wired → `image-to-video` route + i2v credit identifier.
    //    `buildVideoCreditModelIdentifier(...mode=image-to-video...)` mints a
    //    Kling-i2v identifier; we only assert the provider name is present
    //    rather than pinning the exact composite string (the helper has its
    //    own coverage and changes shape across providers).
    it("startFrame connected → jobName image-to-video + i2v credit identifier", () => {
      const n = node("n1", "generate-video", { provider: "kling", duration: 5 })
      const inputs: ResolvedInputs = { startFrameUrl: "https://cdn/frame.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.imageUrl).toBe("https://cdn/frame.png")
      expect(result.modelIdentifier).toMatch(/kling/)
    })

    // 3. Both frames wired → VEO-style first-and-last-frames generation hint.
    it("startFrame + endFrame → FIRST_AND_LAST_FRAMES_2_VIDEO", () => {
      const n = node("n1", "generate-video", { provider: "veo3" })
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://cdn/a.png",
        endFrameUrl: "https://cdn/b.png",
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.generationType).toBe("FIRST_AND_LAST_FRAMES_2_VIDEO")
      expect(result.payload.imageUrl).toBe("https://cdn/a.png")
      expect(result.payload.endFrameUrl).toBe("https://cdn/b.png")
    })

    // 4. endFrame wired but no startFrame — providers like veo3/minimax need
    //    at least one image to anchor i2v, so endFrame is swapped into the
    //    primary `imageUrl` slot and `endFrameUrl` is cleared (we'd otherwise
    //    repeat the same image, confusing the worker).
    it("endFrame only (no startFrame) → swap endFrame into imageUrl, leave endFrameUrl undefined", () => {
      const n = node("n1", "generate-video", { provider: "veo3" })
      const inputs: ResolvedInputs = { endFrameUrl: "https://cdn/only.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.imageUrl).toBe("https://cdn/only.png")
      expect(result.payload.endFrameUrl).toBeUndefined()
    })

    // 5. Reference images only (no startFrame) → REFERENCE_2_VIDEO hint + the
    //    worker route stays on `text-to-video` (no primary image input, refs
    //    are conditioning only).
    it("imageReferences only → REFERENCE_2_VIDEO + jobName text-to-video (no image input)", () => {
      const n = node("n1", "generate-video", { provider: "seedance-2-fast" })
      const inputs: ResolvedInputs = { referenceImageUrls: ["https://cdn/r1.png"] }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.generationType).toBe("REFERENCE_2_VIDEO")
      expect(result.payload.referenceImageUrls).toEqual(["https://cdn/r1.png"])
      expect(result.payload.imageUrl).toBeUndefined()
    })

    // 6. Pre-merge audio handle → `audioUrl` flows through to the worker so
    //    the post-process step can merge it into the rendered clip.
    it("audio handle → audioUrl in payload (post-merge)", () => {
      const n = node("n1", "generate-video", { provider: "kling" })
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://cdn/f.png",
        audioUrl: "https://cdn/a.mp3",
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.audioUrl).toBe("https://cdn/a.mp3")
    })

    // 7. Seedance-2 audio conditioning refs flow through as
    //    `referenceAudioUrls` (separate from the post-merge `audioUrl`).
    it("audioReferences → referenceAudioUrls in payload (S2 conditioning)", () => {
      const n = node("n1", "generate-video", { provider: "seedance-2-fast" })
      const inputs: ResolvedInputs = { referenceAudioUrls: ["https://cdn/cond.wav"] }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.referenceAudioUrls).toEqual(["https://cdn/cond.wav"])
    })

    // 8. The `negative` typed handle is resolved (in input-resolver) into
    //    `resolvedInputs.negativePrompt` and AUTO-APPENDS to the config-panel
    //    `data.negativePrompt` (composeNegative) — parallel to how a wired
    //    prompt now appends. Variable / Inject-Negative suppression happens
    //    upstream in the input-resolver (so a referenced/disabled source never
    //    reaches resolvedInputs here).
    it("negative handle text appends to the config negative (composeNegative)", () => {
      const n = node("n1", "generate-video", { provider: "kling", negativePrompt: "fallback" })
      const inputs: ResolvedInputs = { negativePrompt: "blurry, low quality" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.negativePrompt).toBe("fallback. blurry, low quality")
    })

    // 9. Kling 3.0 mode/sound field-name desync (final-review finding):
    //    the generate-video widget writes to the legacy `kling3Mode` /
    //    `kling3Sound` field names. The payload-builder must accept those as
    //    fallbacks for the canonical `mode`/`sound` so a fresh generate-video
    //    node + Kling 3.0 doesn't silently drop the user's settings.
    //    Mirrors the i2v case's existing legacy fallback chain.
    it("generate-video falls back to legacy kling3Mode/kling3Sound field names", () => {
      const n = node("n1", "generate-video", {
        provider: "kling-3.0",
        kling3Mode: "pro",
        kling3Sound: true,
      })
      const inputs: ResolvedInputs = { startFrameUrl: "https://cdn/f.png" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.mode).toBe("pro")
      expect(result.payload.sound).toBe(true)
    })

    // 10. Split-id models (Grok Imagine 1, Wan 2.6/2.7) show as ONE picker row
    //     keyed by the base (i2v) id, but KIE keys i2v and t2v off different ids
    //     in different maps. The orchestrator MUST remap base→mode id so BOTH the
    //     worker model lookup (payload.provider) AND the credit identifier match
    //     the chosen mode. Mirrors the frontend executor.
    it("Grok base (grok-i2v) + no image → t2v id 'grok'", () => {
      const n = node("n1", "generate-video", { provider: "grok-i2v", prompt: "a fox" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.provider).toBe("grok") // worker → grok-imagine/text-to-video
      // Billing: T2V_CREDIT_OVERRIDES prices t2v 'grok' on the grok-i2v rows, NOT
      // as the image model of the same id. The remap (→'grok') and the override
      // compose correctly. No size named: a text run sends, and pays for, 720p.
      expect(result.modelIdentifier).toBe("grok-i2v:6s:720p")
      expect(result.payload.resolution).toBe("720p")
    })

    it("Grok base (grok-i2v) + start frame → i2v id 'grok-i2v'", () => {
      const n = node("n1", "generate-video", { provider: "grok-i2v" })
      const result = buildPayload(n, jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.provider).toBe("grok-i2v")
      // No size named: an image run sends, and pays for, 480p.
      expect(result.modelIdentifier).toBe("grok-i2v:6s:480p")
      expect(result.payload.resolution).toBe("480p")
    })

    it("Grok: the length and size the node names are the ones priced and sent", () => {
      const run = (inputs: ResolvedInputs, duration: number, resolution: string) => {
        const { modelIdentifier, payload } = buildPayload(node("n1", "generate-video", { provider: "grok-i2v", prompt: "a fox", duration, resolution }), jobId, inputs)
        return [modelIdentifier, payload.resolution]
      }
      const image: ResolvedInputs = { startFrameUrl: "https://cdn/f.png" }
      expect(run({}, 10, "480p")).toEqual(["grok-i2v:10s:480p", "480p"])
      expect(run({}, 6, "720p")).toEqual(["grok-i2v:6s:720p", "720p"])
      expect(run(image, 10, "720p")).toEqual(["grok-i2v:10s:720p", "720p"])
      // 1080p renders from text only: an image run gets the highest size it has.
      expect(run({}, 6, "1080p")).toEqual(["grok-i2v:6s:1080p", "1080p"])
      expect(run(image, 6, "1080p")).toEqual(["grok-i2v:6s:720p", "720p"])
    })

    it("legacy t2v twin 'grok' + start frame → remaps to i2v 'grok-i2v' (footgun fix)", () => {
      // Picking the t2v 'grok' and connecting an image used to send 'grok' to the
      // i2v worker where KIE_VIDEO_MODELS['grok'] is undefined → crash.
      const n = node("n1", "generate-video", { provider: "grok" })
      const result = buildPayload(n, jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.provider).toBe("grok-i2v")
    })

    it("Wan 2.6 base (wan-i2v) remaps by mode, reserved at the row of what that mode renders", () => {
      const t2v = buildPayload(node("n1", "generate-video", { provider: "wan-i2v", prompt: "x" }), jobId, {})
      expect(t2v.payload.provider).toBe("wan")
      expect(t2v.modelIdentifier).toBe("wan-t2v:5s:1080p")
      const i2v = buildPayload(node("n2", "generate-video", { provider: "wan-i2v" }), jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(i2v.payload.provider).toBe("wan-i2v")
      expect(i2v.modelIdentifier).toBe("wan-i2v:5s:720p")
      const named = buildPayload(node("n3", "generate-video", { provider: "wan-i2v", duration: 15, resolution: "1080p" }), jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(named.payload).toMatchObject({ duration: 15, resolution: "1080p" })
      expect(named.modelIdentifier).toBe("wan-i2v:15s:1080p")
    })

    it("Wan 2.7 base (wan-2.7-i2v) remaps by mode", () => {
      const t2v = buildPayload(node("n1", "generate-video", { provider: "wan-2.7-i2v", prompt: "x" }), jobId, {})
      expect(t2v.payload.provider).toBe("wan-2.7-t2v")
      const i2v = buildPayload(node("n2", "generate-video", { provider: "wan-2.7-i2v" }), jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(i2v.payload.provider).toBe("wan-2.7-i2v")
    })

    it("non-split-id providers are unaffected by the remap (kling)", () => {
      const t2v = buildPayload(node("n1", "generate-video", { provider: "kling", prompt: "x" }), jobId, {})
      expect(t2v.payload.provider).toBe("kling")
      const i2v = buildPayload(node("n2", "generate-video", { provider: "kling" }), jobId, { startFrameUrl: "https://cdn/f.png" })
      expect(i2v.payload.provider).toBe("kling")
    })
  })

  describe("video-to-video", () => {
    it.each(["nodaro-prism", "nodaro-pulse"])("refuses %s as the node's model: a Video Remake engine is never a node's", (provider) => {
      let thrown: (Error & { code?: string }) | undefined
      try {
        buildPayload(node("n1", "video-to-video", { provider, prompt: "make it night" }), jobId, { videoUrl: "https://cdn.test/clip.mp4" })
      } catch (err) {
        thrown = err as Error & { code?: string }
      }
      expect(thrown?.code).toBe("provider_not_supported")
    })

    it("builds payload", () => {
      const n = node("n1", "video-to-video", { provider: "wan" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", prompt: "make it anime" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("video-to-video")
      expect(result.payload.videoUrl).toBe("https://v.mp4")
      expect(result.payload.prompt).toBe("make it anime")
    })

    it("HappyHorse Edit sends the size it is priced at: 720p unless 1080p is named, and reserves its rate row", () => {
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", prompt: "edit this" }
      for (const [v2vResolution, sent] of [[undefined, "720p"], ["480p", "720p"], ["720p", "720p"], ["1080p", "1080p"]] as const) {
        const result = buildPayload(node("n1", "video-to-video", { provider: "happyhorse-edit", v2vResolution }), jobId, inputs)
        expect(result.payload.resolution).toBe(sent)
        expect(result.modelIdentifier).toBe(`happyhorse-edit:${sent}:per-4s`)
      }
      // Every other model's resolution is left as the node has it.
      expect(buildPayload(node("n1", "video-to-video", { provider: "wan", v2vResolution: "1080p" }), jobId, inputs).payload.resolution).toBe("1080p")
    })

    it("forwards wan-videoedit params", () => {
      const n = node("n1", "video-to-video", {
        provider: "wan-videoedit",
        negativePrompt: "no blur",
        videoEditDuration: "5",
        audioSetting: "origin",
        promptExtend: true,
      })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", prompt: "edit this" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.provider).toBe("wan-videoedit")
      expect(result.payload.negativePrompt).toBe("no blur")
      expect(result.payload.videoEditDuration).toBe("5")
      expect(result.payload.audioSetting).toBe("origin")
      expect(result.payload.promptExtend).toBe(true)
    })

    it("wan-videoedit names, before its clip is read, the row of the longest clip it can deliver at the size it renders", () => {
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", prompt: "edit this" }
      const idOf = (data: Record<string, unknown>) => buildPayload(node("n1", "video-to-video", { provider: "wan-videoedit", ...data }), jobId, inputs).modelIdentifier
      expect(idOf({})).toBe("wan-videoedit:10s:1080p")
      expect(idOf({ v2vResolution: "720p" })).toBe("wan-videoedit:10s:720p")
      expect(idOf({ v2vResolution: "720p", videoEditDuration: "5" })).toBe("wan-videoedit:5s:720p")
    })

    it.each([
      ["5", "5"], [" 5", "5"], [7, "7"], [10, "10"],
      ["0", "0"], ["0.5", "0"], ["1", "0"], ["abc", "0"], [null, undefined], [-5, "0"], [1e9, "0"], [10.4, "0"], [true, "0"],
    ])("wan-videoedit with a saved length of %j sends %j and names the row of that length", (videoEditDuration, sent) => {
      const result = buildPayload(node("n1", "video-to-video", { provider: "wan-videoedit", videoEditDuration }), jobId, { videoUrl: "https://v.mp4", prompt: "edit this" })
      expect(result.payload.videoEditDuration).toBe(sent)
      expect(result.modelIdentifier).toBe(`wan-videoedit:${Number(sent ?? 0) || 10}s:1080p`)
    })

    // Seedance has no v2v endpoint — it EDITS a reference video. The node's
    // Seedance lane is therefore a text-to-video job in edit shape, so it rides
    // the one Seedance reference-video lane (bounds, reservation, settlement).
    it("seedance-2-5: a text-to-video job in edit shape, the source clip as @video_1", () => {
      const n = node("n1", "video-to-video", { provider: "seedance-2-5", v2vResolution: "480p", generateAudio: true })
      const inputs: ResolvedInputs = {
        videoUrl: "https://v.mp4",
        prompt: "the woman wears a red coat",
        referenceImageUrls: ["https://a.jpg", "https://b.jpg"],
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload).toMatchObject({
        provider: "seedance-2-5",
        prompt: "edit @video_1 as follows:\nthe woman wears a red coat",
        aspectRatio: "adaptive",
        duration: -1,
        resolution: "480p",
        generateAudio: true,
        referenceVideoUrls: ["https://v.mp4"],
        referenceImageUrls: ["https://a.jpg", "https://b.jpg"],
      })
      // Reserved on the reference-video ladder at the model's longest clip.
      expect(result.modelIdentifier).toBe("seedance-2-5:30s:480p-ref")
      // No v2v-route fields leak into the t2v job.
      expect(result.payload).not.toHaveProperty("videoUrl")
      expect(result.payload).not.toHaveProperty("referenceImageUrl")
    })

    it("seedance-2-5 edit with Draft: priced and sent at 480p, flag on the t2v payload", () => {
      const n = node("n1", "video-to-video", { provider: "seedance-2-5", v2vResolution: "1080p", draft: true })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4", prompt: "make it black and white" })
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload).toMatchObject({ resolution: "480p", draft: true })
      expect(result.modelIdentifier).toBe("seedance-2-5:30s:480p-ref")
    })

    it("seedance-2-5: a prompt that already opens with the edit instruction is not double-prefixed", () => {
      const n = node("n1", "video-to-video", { provider: "seedance-2-5" })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4", prompt: "edit {video:1} as follows:\nmake it black and white" })
      expect(result.payload.prompt).toBe("edit @video_1 as follows:\nmake it black and white")
    })

    // The edit lane REQUESTS the edit task type; the executor resolves it once
    // the clip is measured (lib/seedance-task-type-stamp.ts). The edit shape is
    // already adaptive / Auto, so the request moves no ratio, length or price.
    it("seedance-2-5: the edit job requests the edit task type, and nothing else moves", () => {
      const n = node("n1", "video-to-video", { provider: "seedance-2-5", v2vResolution: "480p" })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4", prompt: "make it black and white" })
      expect(result.payload.referenceTaskType).toBe("edit")
      expect(result.payload).toMatchObject({ aspectRatio: "adaptive", duration: -1, resolution: "480p" })
      expect(result.modelIdentifier).toBe("seedance-2-5:30s:480p-ref")
    })

    it("a model of the route's own requests no task type", () => {
      for (const provider of VIDEO_TO_VIDEO_PROVIDERS) {
        const result = buildPayload(node("n1", "video-to-video", { provider }), jobId, { videoUrl: "https://v.mp4", prompt: "make it noir" })
        expect(result.jobName, provider).toBe("video-to-video")
        expect(result.payload, provider).not.toHaveProperty("referenceTaskType")
      }
    })
  })

  // A Generate Video, Image to Video or Text to Video node's own
  // `referenceTaskType`: payload-builder-seedance-task-type.test.ts.

  // --- Audio ---
  describe("text-to-speech", () => {
    it("builds payload with default provider", () => {
      // directText (gated by textSource) is the real TTS text field; `data.text`
      // is a phantom that the unified prompt helper intentionally ignores.
      const n = node("n1", "text-to-speech", { textSource: "direct", directText: "Hello world", voice: "adam" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("text-to-speech")
      expect(result.payload.text).toBe("Hello world")
      // The default speech model (DEFAULT_TTS_PROVIDER) since the default flip.
      expect(result.payload.provider).toBe("elevenlabs-v4")
    })

    it("uses resolved prompt", () => {
      const n = node("n1", "text-to-speech", { text: "old" })
      const result = buildPayload(n, jobId, { prompt: "from upstream" })
      expect(result.payload.text).toBe("from upstream")
    })

    it("reads directText when textSource is direct", () => {
      const n = node("n1", "text-to-speech", { textSource: "direct", directText: "direct text" })
      const result = buildPayload(n, jobId, {})
      expect(result.payload.text).toBe("direct text")
    })
  })

  describe("generate-music", () => {
    it("builds payload", () => {
      const n = node("n1", "generate-music", { prompt: "epic score", provider: "minimax", referenceAudioUrl: "https://cdn.nodaro.ai/audio/ref.mp3" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("generate-music")
      expect(result.modelIdentifier).toBe("generate-music")
      expect(result.payload.prompt).toBe("epic score")
    })

    // New nodes started on "suno", and older ones carry "musicgen" — models
    // this node never ran (the worker has MiniMax only). They run the default
    // model rather than failing, and that model's rules apply.
    it.each(["suno", "musicgen", undefined])("a node saved with %s runs MiniMax Music", (provider) => {
      const n = node("n1", "generate-music", { prompt: "epic score", provider, referenceAudioUrl: "https://cdn.nodaro.ai/audio/ref.mp3" })
      expect(buildPayload(n, jobId, {}).payload.provider).toBe("minimax")
      const bare = node("n1", "generate-music", { prompt: "epic score", provider })
      expect(() => buildPayload(bare, jobId, {})).toThrow(/audio_required/)
    })

    // MiniMax Music is reference-conditioned (`minimax/music-01` → E006 "At
    // least one reference song, voice or instrumental is required"), so a
    // prompt-only DAG run could never succeed — it just reserved credits and
    // waited for the provider to say no (prod 2026-09-08). Refuse at build
    // time, before the reservation, exactly like the route's own `.refine`.
    it("refuses a MiniMax run with no reference, before any credits are reserved", () => {
      const n = node("n1", "generate-music", { prompt: "epic score", provider: "minimax" })
      expect(() => buildPayload(n, jobId, {})).toThrow(/audio_required.*reference song, voice or instrumental/)
    })

    it("accepts a MiniMax run whose reference arrives from an upstream audio node", () => {
      const n = node("n1", "generate-music", { prompt: "epic score", provider: "minimax" })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.nodaro.ai/audio/ref.mp3" })
      expect(result.payload.referenceAudioUrl).toBe("https://cdn.nodaro.ai/audio/ref.mp3")
    })

    it("accepts a MiniMax run whose reference was uploaded on the node", () => {
      const n = node("n1", "generate-music", {
        prompt: "epic score",
        provider: "minimax",
        referenceAudioUrl: "https://cdn.nodaro.ai/audio/uploaded.mp3",
      })
      const result = buildPayload(n, jobId, {})
      expect(result.payload.referenceAudioUrl).toBe("https://cdn.nodaro.ai/audio/uploaded.mp3")
    })
  })

  describe("text-to-audio", () => {
    it("builds payload", () => {
      const n = node("n1", "text-to-audio", { prompt: "thunder" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("text-to-audio")
      // No duration → reserved as 5 s, the row the route charges the same body.
      expect(result.modelIdentifier).toBe("elevenlabs-sfx:5s")
    })

    it("a node saved without a provider runs the default engine, SFX levers included", () => {
      const n = node("n1", "text-to-audio", { prompt: "wind", duration: 6, loop: true, promptInfluence: 0.4 })
      const result = buildPayload(n, jobId, {})
      expect(result.payload).toMatchObject({ provider: "elevenlabs-sfx", duration: 6, loop: true, promptInfluence: 0.4 })
      expect(result.modelIdentifier).toBe("elevenlabs-sfx:6s")
    })

    it.each([
      [0.5, "elevenlabs-sfx:1s"],
      [10, "elevenlabs-sfx:10s"],
      [22, "elevenlabs-sfx:22s"],
      [22.3, "elevenlabs-sfx:23s"],
      [30, "elevenlabs-sfx:30s"],
    ])("reserves per whole second, rounded up: %s s → %s (the worker still runs the engine)", (duration, creditId) => {
      const n = node("n1", "text-to-audio", { prompt: "rain", provider: "elevenlabs-sfx", duration })
      const result = buildPayload(n, jobId, {})
      expect(result.modelIdentifier).toBe(creditId)
      expect(result.payload).toMatchObject({ provider: "elevenlabs-sfx", duration })
    })
  })

  // --- FFmpeg nodes ---
  describe("FFmpeg nodes", () => {
    it("combine-videos", () => {
      const n = node("n1", "combine-videos", {})
      const inputs: ResolvedInputs = { videoUrls: ["https://v1.mp4", "https://v2.mp4"] }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("combine-videos")
      expect(result.queueName).toBe("video-generation")
      expect(result.payload.videoUrls).toEqual(["https://v1.mp4", "https://v2.mp4"])
      expect(result.payload.transition).toBe("cut")
    })

    describe("assemble-narrated-video", () => {
      it("index-pairs videoUrls/audioUrls into blocks, audio shorter than video is a valid video-only trailing block", () => {
        const n = node("n1", "assemble-narrated-video", {})
        const inputs: ResolvedInputs = {
          videoUrls: ["https://v1.mp4", "https://v2.mp4", "https://v3.mp4"],
          audioUrls: ["https://a1.mp3"],
        }
        const result = buildPayload(n, jobId, inputs)
        expect(result.jobName).toBe("assemble-narrated-video")
        expect(result.queueName).toBe("video-generation")
        expect(result.payload.blocks).toEqual([
          { videoUrl: "https://v1.mp4", audioUrl: "https://a1.mp3" },
          { videoUrl: "https://v2.mp4" },
          { videoUrl: "https://v3.mp4" },
        ])
      })

      it("throws when audio clips outnumber video clips (no silent drop)", () => {
        const n = node("n1", "assemble-narrated-video", {})
        const inputs: ResolvedInputs = {
          videoUrls: ["https://v1.mp4"],
          audioUrls: ["https://a1.mp3", "https://a2.mp3"],
        }
        expect(() => buildPayload(n, jobId, inputs)).toThrow(
          /2 voice clips but only 1 video clips/,
        )
      })

      it("applies the 5 knobs with route-matching defaults", () => {
        const n = node("n1", "assemble-narrated-video", {})
        const inputs: ResolvedInputs = { videoUrls: ["https://v1.mp4"], audioUrls: [] }
        const result = buildPayload(n, jobId, inputs, usageLogId)
        expect(result.payload.voiceVolume).toBe(100)
        expect(result.payload.clipAudioVolume).toBe(40)
        expect(result.payload.maxSlowdown).toBe(1.5)
        expect(result.payload.trimStartFrames).toBe(0)
        expect(result.payload.trimEndFrames).toBe(0)
        expect(result.payload.usageLogId).toBe(usageLogId)
      })

      it("honors node-configured knob overrides", () => {
        const n = node("n1", "assemble-narrated-video", {
          voiceVolume: 80,
          clipAudioVolume: 25,
          maxSlowdown: 1.2,
          trimStartFrames: 3,
          trimEndFrames: 4,
        })
        const inputs: ResolvedInputs = { videoUrls: ["https://v1.mp4"], audioUrls: [] }
        const result = buildPayload(n, jobId, inputs)
        expect(result.payload.voiceVolume).toBe(80)
        expect(result.payload.clipAudioVolume).toBe(25)
        expect(result.payload.maxSlowdown).toBe(1.2)
        expect(result.payload.trimStartFrames).toBe(3)
        expect(result.payload.trimEndFrames).toBe(4)
      })
    })

    it("merge-video-audio builds audioTracks", () => {
      const n = node("n1", "merge-video-audio", {})
      const inputs: ResolvedInputs = {
        videoUrl: "https://v.mp4",
        audioSources: [{ url: "https://a.mp3", sourceNodeId: "a1" }],
      }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("merge-video-audio")
      expect(result.payload.videoUrl).toBe("https://v.mp4")
      const tracks = result.payload.audioTracks as Array<Record<string, unknown>>
      expect(tracks).toHaveLength(1)
      expect(tracks[0].url).toBe("https://a.mp3")
    })

    it("trim-video", () => {
      const n = node("n1", "trim-video", { startTime: 5, endTime: 10 })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("trim-video")
      expect(result.payload.startTime).toBe(5)
      expect(result.payload.endTime).toBe(10)
    })

    it("trim-video: an end of 0 (the node's default) is a time cut to the clip's end, as the editor's run sends it", () => {
      const result = buildPayload(node("n1", "trim-video", { startTime: 2, endTime: 0 }), jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload.startTime).toBe(2)
      expect(result.payload.endTime).toBeUndefined()
      expect(result.payload.smartLoopCut).toBe(false)
    })

    it("trim-video: only the fields of the node's mode reach the worker", () => {
      const data = { trimMode: "keep-last-seconds", keepLastSeconds: 4, keepFirstSeconds: 9, trimStartFrames: 12, startTime: 3, endTime: 8 }
      const result = buildPayload(node("n1", "trim-video", data), jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload).toEqual(expect.objectContaining({ trimMode: "keep-last-seconds", keepLastSeconds: 4, startTime: 0 }))
      for (const field of ["keepFirstSeconds", "trimStartFrames", "endTime", "smartLoopCutLookback"]) expect(result.payload[field]).toBeUndefined()
    })

    it("resize-video", () => {
      const n = node("n1", "resize-video", { targetAspect: "9:16" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("resize-video")
      expect(result.payload.targetAspect).toBe("9:16")
    })

    it("speed-ramp", () => {
      const n = node("n1", "speed-ramp", { speed: 2 })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("speed-ramp")
      expect(result.payload.speed).toBe(2)
    })

    it("loop-video", () => {
      const n = node("n1", "loop-video", { repeatCount: 3 })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("loop-video")
      expect(result.payload.repeatCount).toBe(3)
      expect(result.payload.mode).toBe("repeat")
    })

    it("fade-video", () => {
      const n = node("n1", "fade-video", {})
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("fade-video")
      expect(result.payload.fadeIn).toBe(true)
      expect(result.payload.fadeOut).toBe(true)
    })

    it("transcode-video", () => {
      const n = node("n1", "transcode-video", { codec: "h265" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("transcode-video")
      expect(result.payload.codec).toBe("h265")
    })

    it("add-captions forwards data.text as payload.text (static path)", () => {
      const n = node("n1", "add-captions", { text: "hello" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("add-captions")
      expect(result.payload.text).toBe("hello")
      expect(result.payload.captions).toBeUndefined()
    })

    it("add-captions COERCES out-of-range numeric levers from authored node data (top level + segments) instead of failing the plan after credits reserve", () => {
      const n = node("n1", "add-captions", {
        style: "word-highlight",
        fontSize: 999, strokeWidth: -2, positionY: 140, fontWeight: 850, maxWordsPerLine: 0,
        segments: [{ startMs: 0, endMs: 1000, fontSize: 1, maxWordsPerLine: 99, positionY: "50" }],
      })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload).toMatchObject({ fontSize: 200, strokeWidth: 0, positionY: 100, fontWeight: 900, maxWordsPerLine: 1 })
      expect((result.payload.segments as Record<string, unknown>[])[0]).toMatchObject({ fontSize: 12, maxWordsPerLine: 20, positionY: 50 })
    })

    // S7 — `null` is UNSET. Stored workflow JSON (an agent's write, an import, a
    // template, a cleared field) carries nulls for levers nobody chose; the render
    // plan's schemas are `.optional()`, never `.nullable()`, so a forwarded null
    // fails validation mid-run — after credits reserve and after any paid
    // transcription — on what should have been the cheap FFmpeg burn.
    it("add-captions forwards NO null lever, and a node full of them still prices as the plain burn", () => {
      const n = node("n1", "add-captions", {
        style: "subtitle", text: "Hi",
        look: null, fontFamily: null, strokeColor: null, highlightColor: null,
        uppercase: null, animate: null, color: null, backgroundColor: null,
        positionY: null, maxWordsPerLine: null, fontWeight: null, strokeWidth: null, fontSize: null,
      })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      for (const k of [
        "look", "fontFamily", "strokeColor", "highlightColor", "uppercase", "animate",
        "color", "backgroundColor", "positionY", "maxWordsPerLine", "fontWeight", "strokeWidth", "fontSize",
      ]) {
        expect(result.payload[k]).toBeUndefined()
      }
      // A null lever is not a lever, so this stays a plain-text subtitle: the
      // cheap drawtext burn, not the kinetic price.
      expect(result.modelIdentifier).toBe("add-captions")
    })

    it("add-captions drops a null lever inside each segment too", () => {
      const n = node("n1", "add-captions", {
        style: "word-highlight",
        segments: [{ startMs: 0, endMs: 1000, look: null, uppercase: null, strokeColor: null, positionY: null, fontFamily: null }],
      })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      const seg = (result.payload.segments as Record<string, unknown>[])[0]!
      for (const k of ["look", "uppercase", "strokeColor", "positionY", "fontFamily"]) {
        expect(seg[k]).toBeUndefined()
      }
      expect(seg).toMatchObject({ startMs: 0, endMs: 1000 })
    })

    it("add-captions DROPS a garbage numeric lever rather than sending it to the render plan", () => {
      const n = node("n1", "add-captions", { style: "karaoke", text: "hi", positionY: "bottom-ish", fontSize: Number.NaN })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload.positionY).toBeUndefined()
      expect(result.payload.fontSize).toBeUndefined()
    })

    it("add-captions forwards structured captions[] as payload.captions (kinetic path)", () => {
      const captionsArr = [
        { text: "hi", startMs: 0, endMs: 500, timestampMs: 0, confidence: null },
        { text: "world", startMs: 500, endMs: 1000, timestampMs: 500, confidence: null },
      ]
      const n = node("n1", "add-captions", { captions: captionsArr, style: "tiktok-words" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("add-captions")
      // structured captions[] flow: payload.captions is the array, payload.text is undefined
      expect(result.payload.captions).toEqual(captionsArr)
      expect(result.payload.text).toBeUndefined()
      expect(result.payload.style).toBe("tiktok-words")
    })

    it("add-captions maps camelCase node fields to the snake_case worker payload", () => {
      // Node data stores autoTranscribe / transcribeProvider (camelCase, per
      // AddCaptionsData); the worker reads auto_transcribe / transcribe_provider
      // (snake_case). The payload-builder must bridge the two — reading the
      // snake_case keys off node data (the old bug) left them always undefined,
      // so an explicit autoTranscribe:false / transcribeProvider choice was lost.
      const n = node("n1", "add-captions", {
        autoTranscribe: false,
        transcribeProvider: "whisper",
        style: "word-pop",
      })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.payload.auto_transcribe).toBe(false)
      expect(result.payload.transcribe_provider).toBe("whisper")
      expect(result.payload.style).toBe("word-pop")
    })

    // A wired Transcript is validated at BUILD time (before node-executor
    // reserves credits), mirroring apply-edl's throw — so a DAG run fails at
    // ingress exactly like the route's 400, never after reserving credits and
    // dying in the worker. See apply-edl-dag.test.ts for the sibling contract.
    const TRANSCRIPT_JSON = JSON.stringify({ version: 1, words: [{ text: "hi", startMs: 0, endMs: 300 }] })

    it("add-captions threads a wired transcript + wordLevel to the payload (kinetic style)", () => {
      const n = node("n1", "add-captions", { style: "karaoke", wordLevel: false })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", transcript: TRANSCRIPT_JSON }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("add-captions")
      expect(result.payload.transcript).toBe(TRANSCRIPT_JSON)
      expect(result.payload.wordLevel).toBe(false)
      expect(result.payload.style).toBe("karaoke")
    })

    it("add-captions threads a transcript on the SUBTITLE style (now valid — routes to the Remotion SubtitleOverlay, billed :kinetic)", () => {
      // A transcript on `subtitle` is no longer a build-time throw: a timed/
      // transcript-driven subtitle renders via Remotion as phrase lines. The
      // build still validates transcript SHAPE (see the empty-words case below),
      // but the style no longer gates it, and the credit id follows the renderer.
      const n = node("n1", "add-captions", { style: "subtitle" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", transcript: TRANSCRIPT_JSON }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("add-captions")
      expect(result.payload.transcript).toBe(TRANSCRIPT_JSON)
      expect(result.payload.style).toBe("subtitle")
      // A transcript-driven render is Remotion, so it prices as :kinetic even on subtitle.
      expect(result.modelIdentifier).toBe("add-captions:kinetic")
    })

    it("add-captions throws at build for an empty-words transcript", () => {
      const n = node("n1", "add-captions", { style: "karaoke" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", transcript: JSON.stringify({ version: 1, words: [] }) }
      expect(() => buildPayload(n, jobId, inputs)).toThrow(/no words to caption/)
    })

    it("add-captions throws at build for a non-JSON transcript input (wrong pip wired)", () => {
      const n = node("n1", "add-captions", { style: "karaoke" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4", transcript: "plain text, not json" }
      expect(() => buildPayload(n, jobId, inputs)).toThrow(/not JSON/)
    })

    it("mix-audio", () => {
      const n = node("n1", "mix-audio", {})
      const inputs: ResolvedInputs = { audioUrls: ["https://a1.mp3", "https://a2.mp3"] }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("mix-audio")
      expect(result.payload.audioUrls).toEqual(["https://a1.mp3", "https://a2.mp3"])
    })

    it("mix-audio: endAt voice rides the payload only when the duck key is connected", () => {
      const inputs: ResolvedInputs = {
        audioUrlsWithSourceIds: [{ nodeId: "cut", url: "https://r2/cut.mp4" }, { nodeId: "bed", url: "https://r2/bed.mp3" }],
      }
      const withKey = buildPayload(
        node("mix", "mix-audio", { duckUnder: "cut", endAt: "voice", trackOrder: ["cut", "bed"] }),
        jobId,
        inputs,
      )
      expect(withKey.payload).toMatchObject({ audioUrls: ["https://r2/cut.mp4", "https://r2/bed.mp3"], duck: { under: 0 }, endAt: "voice" })
      const noKey = buildPayload(node("mix", "mix-audio", { duckUnder: "gone", endAt: "voice" }), "job-2", inputs)
      expect(noKey.payload).not.toHaveProperty("endAt")
      expect(noKey.payload).not.toHaveProperty("duck")
    })

    it("adjust-volume", () => {
      const n = node("n1", "adjust-volume", { volume: 50 })
      const inputs: ResolvedInputs = { audioUrl: "https://a.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("adjust-volume")
      expect(result.payload.volume).toBe(50)
    })

    it("trim-audio", () => {
      const n = node("n1", "trim-audio", { startTime: 0, endTime: 30 })
      const inputs: ResolvedInputs = { audioUrl: "https://a.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("trim-audio")
    })
  })

  // --- Entity nodes ---
  describe("entity nodes", () => {
    for (const entityType of ["character", "face", "object", "location", "creature"]) {
      it(`builds ${entityType} payload`, () => {
        const n = node("n1", entityType, { description: `a ${entityType}`, provider: "flux" })
        const result = buildPayload(n, jobId, {})
        expect(result.jobName).toBe(`generate-${entityType}`)
        expect(result.payload.prompt).toBe(`a ${entityType}`)
        expect(result.payload.provider).toBe("flux")
      })
    }

    // The creature node carries a `species` field (its delta vs object) that
    // buildCreaturePrompt leads with. Verify the structured prompt path uses it
    // and that the orchestrator does NOT throw "Unknown node type: creature".
    it("builds creature payload from name + species (structured prompt)", () => {
      const n = node("n1", "creature", {
        name: "Smaug",
        species: "dragon",
        description: "scaled, fire-breathing",
        provider: "nano-banana",
      })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("generate-creature")
      expect(result.payload.provider).toBe("nano-banana")
      // species leads the establishing-shot prompt; name + description follow.
      expect(result.payload.prompt).toContain("dragon")
      expect(result.payload.prompt).toContain("Smaug")
    })

    it("does not throw Unknown node type for a creature node", () => {
      const n = node("n1", "creature", { description: "a creature" })
      expect(() => buildPayload(n, jobId, {})).not.toThrow()
    })
  })

  // --- Suno ---
  describe("suno nodes", () => {
    it("suno-generate", () => {
      const n = node("n1", "suno-generate", { prompt: "pop song" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("suno-generate")
      expect(result.modelIdentifier).toBe("suno-generate")
    })

    it("suno-generate V5 model", () => {
      const n = node("n1", "suno-generate", { prompt: "pop", model: "V5" })
      const result = buildPayload(n, jobId, {})
      expect(result.modelIdentifier).toBe("suno-v5")
    })

    // The orchestrator path used to hand-roll `model === "V5" ? "suno-v5" : …`,
    // which mispriced V5_5 (and would have missed every V6 key). It now goes
    // through sunoCreditType — the same contract as the route + worker.
    it.each([
      ["V6", "suno-v6"],
      ["V6_WILD", "suno-v6_wild"],
      ["V6_MINI", "suno-v6_mini"],
      ["V5_5", "suno-v5_5"],
    ])("suno-generate %s model → %s via sunoCreditType", (model, key) => {
      const n = node("n1", "suno-generate", { prompt: "pop", model })
      expect(buildPayload(n, jobId, {}).modelIdentifier).toBe(key)
      const c = node("n2", "suno-cover", { prompt: "pop", uploadUrl: "https://x/a.mp3", model })
      expect(buildPayload(c, jobId, {}).modelIdentifier).toBe(key)
    })

    it("suno-convert-wav refuses a wired stem that has no Suno ids, before anything is reserved (decided 2026-11-17)", () => {
      const n = node("n1", "suno-convert-wav", {})
      const demucs = (() => { try { buildPayload(n, jobId, { sunoStemUnavailable: "demucs" }); return undefined } catch (e) { return e as Error & { errorCode?: string } } })()
      expect(demucs?.errorCode).toBe("suno_wav_stem")
      expect(demucs?.message).toMatch(/Demucs/)
      const idless = (() => { try { buildPayload(n, jobId, { sunoStemUnavailable: "no-ids" }); return undefined } catch (e) { return e as Error & { errorCode?: string } } })()
      expect(idless?.errorCode).toBe("suno_wav_stem")
      expect(idless?.message).toMatch(/Run the separation again/)
      // A stem with its ids, and a track, build as before.
      expect(buildPayload(n, jobId, { sunoTaskId: "sep", sunoTrackId: "stem-v" }).payload).toMatchObject({ taskId: "sep", audioId: "stem-v" })
    })

    it("suno-cover", () => {
      const n = node("n1", "suno-cover", {})
      const inputs: ResolvedInputs = { audioUrl: "https://cover.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("suno-cover")
      expect(result.payload.uploadUrl).toBe("https://cover.mp3")
    })

    it("suno-cover throws audio_required when nothing is wired", () => {
      // defaultData seeds uploadUrl: "" — falsy, same as unset. Fail fast
      // before reserving credits instead of sending KIE an undefined
      // uploadUrl (spec §11.3).
      const n = node("n1", "suno-cover", { uploadUrl: "" })
      expect(() => buildPayload(n, jobId, {})).toThrow(/audio_required/)
    })

    describe("a Video URL node wired in gives the track it fetched under its box, never its page link", () => {
      const PAGE = "https://www.youtube.com/watch?v=abc"
      const TRACK = "https://cdn.example.com/track.mp3"
      const link = node("v", "youtube-video", { youtubeUrl: PAGE, downloadedAudioUrl: ` ${TRACK} ` })
      const graph = (target: SimpleNode) => ({
        nodes: [link, target],
        edges: [{ id: "e1", source: "v", target: target.id, sourceHandle: null, targetHandle: "audio" }],
        nodeStates: {},
      })

      it("suno-cover: the track, over the page link the resolver hands on, and it satisfies the requirement alone", () => {
        const n = node("n1", "suno-cover", { prompt: "pop" })
        expect(buildPayload(n, jobId, { audioUrl: PAGE }, undefined, graph(n)).payload.uploadUrl).toBe(TRACK)
        expect(buildPayload(n, jobId, {}, undefined, graph(n)).payload.uploadUrl).toBe(TRACK)
      })

      it("transcribe: the track, over the page link the resolver hands on", () => {
        const n = node("n1", "transcribe", { provider: "whisper" })
        expect(buildPayload(n, jobId, { videoUrl: PAGE }, undefined, graph(n)).payload.audioUrl).toBe(TRACK)
      })

      it("outside a run's graph, with no track fetched, or from another kind of node, what was resolved stands", () => {
        const cover = node("n1", "suno-cover", { prompt: "pop" })
        expect(buildPayload(cover, jobId, { audioUrl: "https://cover.mp3" }).payload.uploadUrl).toBe("https://cover.mp3")
        const bare = { ...graph(cover), nodes: [node("v", "youtube-video", { youtubeUrl: PAGE }), cover] }
        expect(buildPayload(cover, jobId, { audioUrl: "https://cover.mp3" }, undefined, bare).payload.uploadUrl).toBe("https://cover.mp3")
        const upload = { ...graph(cover), nodes: [node("v", "upload-audio", { downloadedAudioUrl: TRACK }), cover] }
        expect(buildPayload(cover, jobId, { audioUrl: "https://cover.mp3" }, undefined, upload).payload.uploadUrl).toBe("https://cover.mp3")
      })

      it("the first wired Video URL node that holds a track gives it", () => {
        const cover = node("n1", "suno-cover", { prompt: "pop" })
        const two = {
          nodes: [node("v0", "youtube-video", { youtubeUrl: PAGE }), link, cover],
          edges: [
            { id: "e0", source: "v0", target: "n1", sourceHandle: null, targetHandle: "audio" },
            { id: "e1", source: "v", target: "n1", sourceHandle: null, targetHandle: "audio" },
          ],
          nodeStates: {},
        }
        expect(buildPayload(cover, jobId, { audioUrl: PAGE }, undefined, two).payload.uploadUrl).toBe(TRACK)
      })
    })

    it("suno-upload-extend", () => {
      const n = node("n1", "suno-upload-extend", {})
      const inputs: ResolvedInputs = { audioUrl: "https://extend.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("suno-upload-extend")
      expect(result.payload.uploadUrl).toBe("https://extend.mp3")
    })

    it("suno-upload-extend throws audio_required when nothing is wired", () => {
      // This node's own defaultData has no uploadUrl key at all, so an
      // unwired orchestrated run resolves straight to undefined and would
      // otherwise hit the same KIE "uploadUrl cannot be null" as suno-cover
      // (spec §11.3). Fail fast before reserving credits instead.
      const n = node("n1", "suno-upload-extend", {})
      expect(() => buildPayload(n, jobId, {})).toThrow(/audio_required/)
    })

    it("suno-extend", () => {
      // `audioId` is the manual field; `sunoTrackId` on a consumer is its own
      // output's id and no longer an input (#819 review).
      const n = node("n1", "suno-extend", { audioId: "track-1" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("suno-extend")
      expect(result.payload.audioId).toBe("track-1")
    })

    it("suno-lyrics", () => {
      const n = node("n1", "suno-lyrics", { prompt: "write lyrics" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("suno-lyrics")
    })

    it("suno-separate", () => {
      const n = node("n1", "suno-separate", { type: "separate_vocal" })
      const result = buildPayload(n, jobId, { sunoTaskId: "task-1", sunoTrackId: "track-1" })
      expect(result.jobName).toBe("suno-separate")
      // The worker reads `separateType` — a `type` key was ignored, so every
      // server-run split ran as vocals + instrumental.
      expect(result.payload.separateType).toBe("separate_vocal")
      expect(result.payload).not.toHaveProperty("type")
    })

    it("suno-separate forwards resolved audioUrl, stemName, fallbackToDemucs; prices via sunoSeparateCreditId", () => {
      const n = node("n1", "suno-separate", { type: "split_stem_advanced", stemName: "Piano", fallbackToDemucs: true })
      const result = buildPayload(n, jobId, { audioUrl: "u" }, "usage-1")
      expect(result.modelIdentifier).toBe("suno-separate-single")
      expect(result.payload).toEqual({
        jobId,
        audioUrl: "u",
        separateType: "split_stem_advanced",
        stemName: "Piano",
        fallbackToDemucs: true,
        usageLogId: "usage-1",
      })
    })

    it("suno-separate defaults the stem to Lead Vocal in one-instrument mode, and sends none in any other", () => {
      const single = buildPayload(node("n1", "suno-separate", { type: "split_stem_advanced" }), jobId, { audioUrl: "u" })
      expect(single.payload.stemName).toBe("Lead Vocal")
      const stems = buildPayload(node("n1", "suno-separate", { type: "split_stem", stemName: "Piano" }), jobId, { audioUrl: "u" })
      expect(stems.modelIdentifier).toBe("suno-separate-stem")
      expect(stems.payload).not.toHaveProperty("stemName")
      expect(stems.payload).not.toHaveProperty("fallbackToDemucs")
    })

    it("Suno ids win and are forwarded alone — the URL is not sent beside them", () => {
      const n = node("n1", "suno-separate", { type: "split_stem" })
      const result = buildPayload(n, jobId, { sunoTaskId: "task-1", sunoTrackId: "track-1", audioUrl: "u" })
      expect(result.payload).toMatchObject({ taskId: "task-1", audioId: "track-1", separateType: "split_stem" })
      expect(result.payload).not.toHaveProperty("audioUrl")
      // The node's own ids (typed in, or a saved node) count as a Suno track too.
      const manual = buildPayload(node("n1", "suno-separate", { taskId: "t-m", audioId: "a-m" }), jobId, {})
      expect(manual.payload).toMatchObject({ taskId: "t-m", audioId: "a-m", separateType: "separate_vocal" })
    })

    it("suno-separate throws audio_required with neither a task id nor audio", () => {
      expect(() => buildPayload(node("n1", "suno-separate", {}), jobId, {})).toThrow(/audio_required/)
      // An audio id alone is no source; a blank typed task id is no id.
      expect(() => buildPayload(node("n1", "suno-separate", { audioId: "a" }), jobId, { sunoTrackId: "t" })).toThrow(/audio_required/)
      expect(() => buildPayload(node("n1", "suno-separate", { taskId: "  " }), jobId, {})).toThrow(/audio_required/)
    })

    // A task id alone is a Suno track — the editor's rule, decided 2026-10-19.
    it("suno-separate: a task id alone runs the Suno lane with the task id as the audio id", () => {
      const wired = buildPayload(node("n1", "suno-separate", {}), jobId, { sunoTaskId: "task-1" })
      expect(wired.payload).toMatchObject({ taskId: "task-1", audioId: "task-1" })
      const typed = buildPayload(node("n1", "suno-separate", { taskId: "t-m" }), jobId, { audioUrl: "u" })
      expect(typed.payload).toMatchObject({ taskId: "t-m", audioId: "t-m" })
      expect(typed.payload).not.toHaveProperty("audioUrl")
    })

    // Workflow JSON written by MCP or an import never met the route's Zod:
    // coerce, never pass an unknown mode or instrument to the provider.
    it("suno-separate coerces an unknown mode to separate_vocal, priced as separate_vocal", () => {
      const r = buildPayload(node("n1", "suno-separate", { type: "karaoke", stemName: "Piano" }), jobId, { audioUrl: "u" })
      expect(r.payload.separateType).toBe("separate_vocal")
      expect(r.modelIdentifier).toBe("suno-separate")
      expect(r.payload).not.toHaveProperty("stemName")
    })

    it("suno-separate coerces an unknown instrument to Lead Vocal in one-instrument mode", () => {
      const r = buildPayload(
        node("n1", "suno-separate", { type: "split_stem_advanced", stemName: "Kazoo Orchestra" }),
        jobId,
        { audioUrl: "u" },
      )
      expect(r.payload).toMatchObject({ separateType: "split_stem_advanced", stemName: "Lead Vocal" })
      expect(r.modelIdentifier).toBe("suno-separate-single")
      const nonString = buildPayload(node("n1", "suno-separate", { type: "split_stem_advanced", stemName: 42 }), jobId, { audioUrl: "u" })
      expect(nonString.payload.stemName).toBe("Lead Vocal")
    })

    // The same cases execute-node.test.ts runs through the editor — both
    // engines must send the identical source (@nodaro/render-rules
    // suno-separate-source.ts).
    describe("suno-separate source parity with the editor (shared fixture)", () => {
      const sourceOf = (sent: Record<string, unknown>) =>
        Object.fromEntries(["taskId", "audioId", "audioUrl"].filter((k) => Object.hasOwn(sent, k)).map((k) => [k, sent[k]]))

      it.each(sunoSeparateSourceCases.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
        const build = () => buildPayload(node("n1", "suno-separate", c.data), jobId, c.inputs as ResolvedInputs)
        if (c.expected === null) {
          expect(build).toThrow(/audio_required/)
          return
        }
        expect(sourceOf(build().payload)).toStrictEqual(c.expected)
      })
    })

    it("suno-mashup", () => {
      const n = node("n1", "suno-mashup", {})
      const inputs: ResolvedInputs = { audioUrl: "https://cdn.example/a.mp3", audioUrl2: "https://cdn.example/b.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("suno-mashup")
      const urlList = result.payload.uploadUrlList as string[]
      expect(urlList).toContain("https://cdn.example/a.mp3")
      expect(urlList).toContain("https://cdn.example/b.mp3")
      // A node from before the Vocals choice sings the two songs' own words.
      expect(result.payload.vocals).toBe("songs")
      expect(result.payload).not.toHaveProperty("lyrics")
      expect(result.payload).not.toHaveProperty("instrumental")
    })

    describe("suno-mashup Vocals choice", () => {
      const songs: ResolvedInputs = { audioUrl: "https://cdn.example/a.mp3", audioUrl2: "https://cdn.example/b.mp3" }

      it.each(["songs", "song1", "song2", "music-only"] as const)("sends %s and no lyrics, whatever the node keeps", (vocals) => {
        const result = buildPayload(node("n1", "suno-mashup", { vocals, lyrics: "kept from before" }), jobId, songs)
        expect(result.payload.vocals).toBe(vocals)
        expect(result.payload).not.toHaveProperty("lyrics")
        // Held under the choice's own price row, as the route holds it.
        expect(result.modelIdentifier).toBe(sunoMashupCreditId(vocals))
      })

      it("holds \"lyrics\" under its own price row", () => {
        const result = buildPayload(node("n1", "suno-mashup", { vocals: "lyrics", lyrics: "mine" }), jobId, songs)
        expect(result.modelIdentifier).toBe("suno-mashup:lyrics")
      })

      it("sends the node's lines per turn, and 4 for a node from before the setting", () => {
        expect(buildPayload(node("n1", "suno-mashup", { linesPerTurn: 2 }), jobId, songs).payload.linesPerTurn).toBe(2)
        expect(buildPayload(node("n1", "suno-mashup", { linesPerTurn: 8 }), jobId, songs).payload.linesPerTurn).toBe(8)
        expect(buildPayload(node("n1", "suno-mashup", {}), jobId, songs).payload.linesPerTurn).toBe(4)
      })

      it("a stored lines per turn that is not 2, 4 or 8 is refused, never run as the default", () => {
        expect(() => buildPayload(node("n1", "suno-mashup", { linesPerTurn: 3 }), jobId, songs)).toThrow(/lines per turn "3" is not one of 2, 4, 8/)
      })

      it("\"lyrics\" sends the node's own lyrics, trimmed", () => {
        const result = buildPayload(node("n1", "suno-mashup", { vocals: "lyrics", lyrics: "  [Verse] mine  " }), jobId, songs)
        expect(result.payload).toMatchObject({ vocals: "lyrics", lyrics: "[Verse] mine" })
      })

      it("\"lyrics\" with nothing written refuses before anything is held", () => {
        expect(() => buildPayload(node("n1", "suno-mashup", { vocals: "lyrics", lyrics: "  " }), jobId, songs)).toThrow(/write the lyrics/)
      })

      it("a node from before the choice reads as the songs' own words", () => {
        expect(buildPayload(node("n1", "suno-mashup", {}), jobId, songs).payload.vocals).toBe("songs")
      })

      it("a stored choice that is none of the five is refused, never run as the default", () => {
        expect(() => buildPayload(node("n1", "suno-mashup", { vocals: "both" }), jobId, songs)).toThrow(/Vocals "both" is not one of/)
      })

      it("one song alone is refused before anything is held", () => {
        expect(() => buildPayload(node("n1", "suno-mashup", {}), jobId, { audioUrl2: "https://cdn.example/b.mp3" })).toThrow(/needs two songs/)
        expect(() => buildPayload(node("n1", "suno-mashup", {}), jobId, { uploadUrlList: ["https://cdn.example/a.mp3"] })).toThrow(/needs two songs/)
      })
    })
  })

  // --- Other nodes ---
  describe("other nodes", () => {
    it("lip-sync", () => {
      const n = node("n1", "lip-sync", { provider: "kling-avatar" })
      const inputs: ResolvedInputs = { imageUrl: "https://face.png", audioUrl: "https://a.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("lip-sync")
      expect(result.payload.imageUrl).toBe("https://face.png")
      expect(result.payload.audioUrl).toBe("https://a.mp3")
    })

    // B3: speech-to-video is in REQUIRED_MEDIA_INPUTS, so buildPayload now
    // refuses a node with no image AND no audio wired — the frontend
    // single-node path always did ("no image input found" / "no audio track
    // found"). These two assert the CREDIT IDENTIFIER, so they wire both and
    // keep their pricing assertions.
    it("speech-to-video", () => {
      const n = node("n1", "speech-to-video", { resolution: "720p" })
      const result = buildPayload(n, jobId, { imageUrl: "https://still.png", audioUrl: "https://vo.mp3" })
      expect(result.jobName).toBe("speech-to-video")
      expect(result.modelIdentifier).toBe("speech-to-video:720p:5s")
    })

    it("speech-to-video with nothing set: the default run, sent as it is priced", () => {
      const n = node("n1", "speech-to-video", {})
      const result = buildPayload(n, jobId, { imageUrl: "https://still.png", audioUrl: "https://vo.mp3" })
      expect(result.modelIdentifier).toBe("speech-to-video:480p:5s")
      expect(result.payload).toMatchObject({ resolution: "480p", numFrames: 80, fps: 16 })
    })

    it("speech-to-video is priced on the frames and the frame rate it sends", () => {
      const n = node("n1", "speech-to-video", { resolution: "580p", numFrames: 40, fps: 8 })
      const result = buildPayload(n, jobId, { imageUrl: "https://still.png", audioUrl: "https://vo.mp3" })
      expect(result.modelIdentifier).toBe("speech-to-video:580p:5s")
      expect(result.payload).toMatchObject({ resolution: "580p", numFrames: 40, fps: 8 })
      const longest = buildPayload(node("n1", "speech-to-video", { fps: 8 }), jobId, { imageUrl: "https://still.png", audioUrl: "https://vo.mp3" })
      expect(longest.modelIdentifier).toBe("speech-to-video:480p:10s")
    })

    it("video-upscale", () => {
      const n = node("n1", "video-upscale", { provider: "topaz" })
      const inputs: ResolvedInputs = { videoUrl: "https://v.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("video-upscale")
      // Held per Topaz unit: node-executor stamps the clip's plan and reserves its units.
      expect(result.modelIdentifier).toBe("topaz-video:per-unit")
    })

    it("video-upscale on Topaz sends the node's target (resolution + fps), not a factor default", () => {
      const n = node("n1", "video-upscale", { provider: "topaz", targetResolution: "4k", targetFps: 60 })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload).toMatchObject({ targetResolution: "4k", targetFps: 60 })
    })

    it("video-upscale on Topaz reads a frame rate stored as text as both quotes do (topazTargetFpsOf)", () => {
      const sent = (targetFps: unknown) => buildPayload(node("n1", "video-upscale", { provider: "topaz", targetFps }), jobId, { videoUrl: "https://v.mp4" }).payload
      expect(sent("60")).toMatchObject({ targetFps: 60 })
      expect(sent("source")).not.toHaveProperty("targetFps")
    })

    it("video-upscale drops a target resolution Topaz does not offer and keeps a legacy factor", () => {
      const n = node("n1", "video-upscale", { provider: "topaz", targetResolution: "8k", upscaleFactor: "4" })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload).not.toHaveProperty("targetResolution")
      expect(result.payload).toMatchObject({ upscaleFactor: "4" })
    })

    it("video-upscale on Topaz drops another provider's box (2k), so the run uses its default", () => {
      const n = node("n1", "video-upscale", { provider: "topaz", targetResolution: "2k" })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload).not.toHaveProperty("targetResolution")
    })

    it("video-upscale on Nodaro Video Upscale (served, the run's plan unknown here): built — its tier's row, the tier coerced, no frame rate or factor", () => {
      // The deployment's plugin serves it (lib/house-models.ts); without one, a house model is not served.
      serveEveryHouseModel()
      try {
        const n = node("n1", "video-upscale", { provider: "nodaro-video-upscale", mode: "sharp", targetResolution: "720p", targetFps: 60, upscaleFactor: "2" })
        const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
        expect(result.jobName).toBe("video-upscale")
        expect(result.modelIdentifier).toBe("nodaro-video-upscale:1080p:per-4s")
        expect(result.payload).toMatchObject({ provider: "nodaro-video-upscale", videoUrl: "https://v.mp4", tier: "1080p", targetResolution: "1080p" })
        expect(result.payload).not.toHaveProperty("targetFps")
        expect(result.payload).not.toHaveProperty("upscaleFactor")
      } finally {
        serveNoHouseModel()
      }
    })

    it("video-upscale on Topaz Rhea (a route/API provider): refused at build with a coded refusal, never run on Topaz's row", () => {
      const n = node("n1", "video-upscale", { provider: "topaz-rhea", targetResolution: "1080p", label: "Upscale take" })
      let err: (Error & { code?: string }) | undefined
      try {
        buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      } catch (e) {
        err = e as Error & { code?: string }
      }
      expect(err?.code).toBe("provider_not_supported")
      expect(err?.message).toContain('node "Upscale take" is set to Topaz Rhea')
    })

    it("video-upscale on Nodaro Video Upscale (not served): refused at build, before anything is held", () => {
      const n = node("n1", "video-upscale", { provider: "nodaro-video-upscale", targetResolution: "2k" })
      expect(() => buildPayload(n, jobId, { videoUrl: "https://v.mp4" })).toThrow(/not available on this deployment: nodaro-video-upscale/)
    })

    it("extend-video", () => {
      const n = node("n1", "extend-video", { provider: "veo-extend", model: "fast" })
      const inputs: ResolvedInputs = { kieTaskId: "task-1" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("extend-video")
      expect(result.payload.kieTaskId).toBe("task-1")
      // A node saved on the retired fast tier runs on Lite, priced on VEO Extend's one row.
      expect(result.payload.model).toBe("lite")
      expect(result.modelIdentifier).toBe("veo-extend")
    })

    // The same table as the route's (extend-video-veo-lite.test.ts): a tier it
    // knows runs as Lite on both paths; an unknown value, which the route
    // refuses at the request, still runs as Lite here, since a saved node has
    // no tier to choose and no menu left to repair it with.
    it.each([
      undefined, null, "", "   ", "lite", "LITE", "fast", "quality", "  Quality ",
      "ultra", "veo3_lite", 3, true, { tier: "lite" }, ["lite"],
    ])("extend-video on VEO, stored tier %j: Lite, on the one veo-extend row", (model) => {
      const n = node("n1", "extend-video", { provider: "veo-extend", ...(model !== undefined ? { model } : {}) })
      const result = buildPayload(n, jobId, { kieTaskId: "task-1" })
      expect(result.payload.model).toBe("lite")
      expect(result.modelIdentifier).toBe("veo-extend")
    })

    it.each([
      // Seedance 2.5: its resolution's two-second row (charged per second sent and added).
      ["seedance-2-5-extend", "seedance-2-5-extend:1080p:per-2s"],
      // Seedance 2.0: a row per second added.
      ["seedance-2-0-extend", "seedance-2-0-extend:12s:1080p"],
    ])("extend-video %s — URL payload + its own price row", (provider, row) => {
      const n = node("n1", "extend-video", {
        provider,
        prompt: "the ball keeps rolling",
        duration: 12,
        resolution: "1080p",
        generateAudio: false,
      })
      const inputs: ResolvedInputs = { videoUrl: "https://cdn.example.com/source.mp4" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("extend-video")
      expect(result.modelIdentifier).toBe(row)
      expect(result.payload).toMatchObject({
        provider,
        video: "https://cdn.example.com/source.mp4",
        prompt: "the ball keeps rolling",
        duration: 12,
        resolution: "1080p",
        generateAudio: false,
      })
      expect(result.payload.kieTaskId).toBeUndefined()
    })

    it.each([
      ["seedance-2-5-extend", "seedance-2-5-extend:720p:per-2s"],
      ["seedance-2-0-extend", "seedance-2-0-extend:8s:720p"],
      // The retired id runs, and reserves, as Seedance 2.5.
      ["seedance-2-extend", "seedance-2-5-extend:720p:per-2s"],
    ])("extend-video %s defaults reserve at the 720p (8 s) row", (provider, row) => {
      const n = node("n1", "extend-video", { provider, prompt: "keep going" })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.modelIdentifier).toBe(row)
    })

    it("extend-video on a Seedance provider injects negative as in-prompt Avoid", () => {
      const n = node("n1", "extend-video", {
        provider: "seedance-2-5-extend",
        prompt: "she walks away",
        negativePrompt: "blur",
      })
      const result = buildPayload(n, jobId, { videoUrl: "https://v.mp4" })
      expect(result.payload.prompt).toContain("she walks away")
      expect(result.payload.prompt).toContain("Avoid: blur")
    })

    it("transcribe", () => {
      const n = node("n1", "transcribe", { provider: "elevenlabs-stt" })
      const inputs: ResolvedInputs = { audioUrl: "https://audio.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("transcribe")
      expect(result.payload.audioUrl).toBe("https://audio.mp3")
    })

    it("audio-isolation", () => {
      const n = node("n1", "audio-isolation", {})
      const inputs: ResolvedInputs = { audioUrl: "https://a.mp3" }
      const result = buildPayload(n, jobId, inputs)
      expect(result.jobName).toBe("audio-isolation")
      expect(result.modelIdentifier).toBe("elevenlabs-isolation:per-10s")
    })

    it("voice-changer", () => {
      const n = node("n1", "voice-changer", { voiceId: "v1" })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" })
      expect(result.jobName).toBe("voice-changer")
      expect(result.payload.voiceId).toBe("v1")
      // Reserved on the per-10-second row once the run reads the audio (decided 2026-11-22).
      expect(result.modelIdentifier).toBe("elevenlabs-voice-changer:per-10s")
    })

    it("voice-changer-pro passes ordered voice OBJECTS through whole — per-voice levers survive a workflow run", () => {
      // The old flatten-to-voiceId silently dropped stability/seed/engine on
      // the orchestrator path (the Run button honoured them, a workflow run
      // did not). The plugin's wire schema takes the object form natively.
      const n = node("n1", "voice-changer-pro", {
        orderedVoices: [
          { voiceId: "v1", engine: "v3", stability: 0.5, seed: 7 },
          { voiceId: "v2", similarityBoost: 0.6 },
        ],
      })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" })
      expect(result.jobName).toBe("voice-changer-pro")
      expect(result.payload.orderedVoices).toEqual([
        { voiceId: "v1", engine: "v3", stability: 0.5, seed: 7 },
        { voiceId: "v2", similarityBoost: 0.6 },
      ])
    })

    it("voice-changer-pro passes a v4 voice object through whole (engine, stability, similarityBoost)", () => {
      // Regression pin: the Re-speak v4 lane takes any stability 0–1 and
      // honours similarityBoost — both must reach the plugin untouched.
      const v = { voiceId: "Rachel", voiceLabel: "Rachel", voiceType: "premade", engine: "v4", stability: 0.37, similarityBoost: 0.8 }
      const n = node("n1", "voice-changer-pro", { orderedVoices: [v] })
      const result = buildPayload(n, jobId, { audioUrl: "https://r2/a.mp3" })
      expect(result.payload.orderedVoices).toEqual([v])
    })

    // Keep-slot: a null entry means "keep this speaker's original voice"
    // (cloud-plugins orderedVoices contract) — preserved positionally.
    it("voice-changer-pro preserves a null keep-original slot positionally", () => {
      const n = node("n1", "voice-changer-pro", {
        orderedVoices: [null, { voiceId: "v2" }],
      })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" })
      expect(result.payload.orderedVoices).toEqual([null, { voiceId: "v2" }])
    })

    // The orchestrator path has no route in front of it (dispatches straight
    // to the worker), so buildPayload itself must enforce the ≥1-non-null
    // contract instead of shipping a recast-nothing job mid-execution.
    it("voice-changer-pro rejects an all-keep (all-null) orderedVoices pre-flight", () => {
      const n = node("n1", "voice-changer-pro", {
        orderedVoices: [null, null],
      })
      expect(() => buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" }))
        .toThrow(/at least one speaker needs a new voice/)
    })

    it("voice-changer-pro rejects an empty orderedVoices pre-flight", () => {
      const n = node("n1", "voice-changer-pro", { orderedVoices: [] })
      expect(() => buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" }))
        .toThrow(/add at least one voice/)
    })

    it("dubbing", () => {
      const n = node("n1", "dubbing", { targetLanguage: "es" })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" })
      expect(result.jobName).toBe("dubbing")
      expect(result.payload.targetLanguage).toBe("es")
    })

    it("voice-remix", () => {
      const n = node("n1", "voice-remix", { voiceDescription: "deep voice" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("voice-remix")
    })

    it("voice-design", () => {
      const n = node("n1", "voice-design", { voiceDescription: "warm tone" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("voice-design")
      expect(result.modelIdentifier).toBe("elevenlabs-voice-design")
    })

    it("forced-alignment", () => {
      const n = node("n1", "forced-alignment", { transcript: "hello" })
      const result = buildPayload(n, jobId, { audioUrl: "https://cdn.example/a.mp3" })
      expect(result.jobName).toBe("forced-alignment")
    })

    it("generate-script", () => {
      const n = node("n1", "generate-script", { prompt: "movie script", sceneCount: 5 })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("generate-script")
      expect(result.payload.sceneCount).toBe(5)
    })

    it("render-video goes to video-render queue", () => {
      const n = node("n1", "render-video", { planType: "scene-graph" })
      const result = buildPayload(n, jobId, {})
      expect(result.jobName).toBe("render-video")
      expect(result.queueName).toBe("video-render")
      expect(result.modelIdentifier).toBe("render-video")
    })

    it("render-video planType passes through from the plan itself (lottie-graphic from a motion-graphics node)", () => {
      const render = node("r1", "render-video", {})
      const source = node("s1", "motion-graphics", {})
      const plan = { planType: "lottie-graphic", lottie: { layers: [] }, slots: {} }
      const states: Record<string, NodeExecutionState> = {
        s1: { status: "completed", output: { plan } },
      }
      const result = buildPayload(render, jobId, {}, undefined, {
        nodes: [render, source],
        edges: [edge("s1", "r1")],
        nodeStates: states,
      })
      // pass-through: the plan's own planType wins over the map's static "motion-graphics"
      expect(result.payload.planType).toBe("lottie-graphic")
      expect(result.payload.plan).toBe(plan)
      expect(result.payload.sceneGraph).toBeUndefined()
    })

    it("render-video planType falls back to the map when the plan has no planType", () => {
      const render = node("r1", "render-video", {})
      const source = node("s1", "motion-graphics", {})
      const plan = { lottie: { layers: [] } } // legacy plan, no planType
      const states: Record<string, NodeExecutionState> = {
        s1: { status: "completed", output: { plan } },
      }
      const result = buildPayload(render, jobId, {}, undefined, {
        nodes: [render, source],
        edges: [edge("s1", "r1")],
        nodeStates: states,
      })
      expect(result.payload.planType).toBe("motion-graphics")
      expect(result.payload.plan).toBe(plan)
      expect(result.payload.sceneGraph).toBeUndefined()
    })
  })

  // --- Motion graphics (lottie engine — async worker queue) ---
  describe("motion-graphics (lottie engine)", () => {
    // The hosted deployment: metered pricing, its schema applied (R33).
    beforeAll(() => setLlmMeteredSchemaReadyForTesting(true))
    afterAll(() => setLlmMeteredSchemaReadyForTesting(undefined))
    it("motion-graphics with engine=lottie builds a worker-queue payload", () => {
      const n = node("n1", "motion-graphics", {
        engine: "lottie",
        motionPrompt: "confetti burst",
        fps: 30,
        durationSeconds: 5,
        aspectRatio: "16:9",
        backgroundColor: "#00000000",
        llmModel: undefined,
      })
      const result = buildPayload(n, jobId, {}, undefined, {})
      expect(result.jobName).toBe("motion-graphics-lottie")
      expect(result.queueName).toBe("video-generation")
      // default model => charged under motion-graphics-lottie:<default model>
      // (the rollback's bare tier id is held in dag-parity-fixes.test.ts)
      expect(result.modelIdentifier).toBe("motion-graphics-lottie:claude-sonnet-5.5")
      expect(result.payload).toMatchObject({
        jobId,
        fps: 30,
        durationInFrames: 150,
        width: 1920,
        height: 1080,
        prompt: "confetti burst",
      })
    })

    it("motion-graphics with elements engine throws in buildPayload (sync-HTTP only)", () => {
      const n = node("n1", "motion-graphics", { engine: "elements" })
      expect(() => buildPayload(n, jobId, {}, undefined, {})).toThrow(/sync/i)
    })
  })

  // --- Error handling ---
  it("throws for unknown node type", () => {
    const n = node("n1", "totally-unknown-type", {})
    expect(() => buildPayload(n, jobId, {})).toThrow("Unknown node type")
  })
})

// ---------------------------------------------------------------------------
// buildNodeRefMap
// ---------------------------------------------------------------------------

// Node-name variables are case-insensitive: the resolved map is CANONICAL-keyed
// (lowercase), so a node labeled "My Prompt" lands under "my prompt".
describe("buildNodeRefMap", () => {
  it("returns empty map with no context", () => {
    const result = buildNodeRefMap("n1")
    expect(result.size).toBe(0)
  })

  it("maps parent node label to its text output", () => {
    const parent = node("p", "text-prompt", { text: "hello", label: "My Prompt" })
    const child = node("c", "generate-image")
    const result = buildNodeRefMap("c", {
      nodes: [parent, child],
      edges: [edge("p", "c")],
      nodeStates: { p: { status: "completed", output: { text: "hello" } } },
    })
    expect(result.get("my prompt")).toBe("hello")
  })

  it("traverses multiple levels of parents", () => {
    const grandparent = node("gp", "text-prompt", { text: "gp text", label: "GP" })
    const parent = node("p", "text-prompt", { text: "p text", label: "Parent" })
    const child = node("c", "generate-image")
    const result = buildNodeRefMap("c", {
      nodes: [grandparent, parent, child],
      edges: [edge("gp", "p"), edge("p", "c")],
      nodeStates: {
        gp: { status: "completed", output: { text: "gp text" } },
        p: { status: "completed", output: { text: "p text" } },
      },
    })
    expect(result.get("gp")).toBe("gp text")
    expect(result.get("parent")).toBe("p text")
  })

  it("uses node type as label when label is missing", () => {
    const parent = node("p", "text-prompt", { text: "hello" })
    const child = node("c", "generate-image")
    const result = buildNodeRefMap("c", {
      nodes: [parent, child],
      edges: [edge("p", "c")],
      nodeStates: { p: { status: "completed", output: { text: "hello" } } },
    })
    expect(result.get("text-prompt")).toBe("hello")
  })

  it("resolves list node with outputMode 'last'", () => {
    const listNode = node("l", "list", { items: "a\nb\nc", label: "My List" })
    const child = node("c", "generate-image")
    const result = buildNodeRefMap("c", {
      nodes: [listNode, child],
      edges: [{ id: "e1", source: "l", target: "c", sourceHandle: null, targetHandle: null, data: { outputMode: "last" } }],
      nodeStates: {},
    })
    expect(result.get("my list")).toBe("c")
  })

  it("resolves list node with outputMode 'all'", () => {
    const listNode = node("l", "list", { items: "a\nb\nc", label: "My List" })
    const child = node("c", "generate-image")
    const result = buildNodeRefMap("c", {
      nodes: [listNode, child],
      edges: [{ id: "e1", source: "l", target: "c", sourceHandle: null, targetHandle: null, data: { outputMode: "all" } }],
      nodeStates: {},
    })
    expect(result.get("my list")).toBe("a, b, c")
  })

  it("falls back to saved node output", () => {
    const parent = node("p", "generate-image", { generatedImageUrl: "saved.png", label: "Image" })
    const child = node("c", "image-to-video")
    const result = buildNodeRefMap("c", {
      nodes: [parent, child],
      edges: [edge("p", "c")],
      nodeStates: {},
    })
    expect(result.get("image")).toBe("saved.png")
  })
})

// ---------------------------------------------------------------------------
// Phase 2 #3: expandWiredLocationRefs emits one ConnectedReference per
// user-uploaded reference photo, carrying the photo's `kind` so the prompt
// builder can annotate the subject line at generate time. These auto-attach
// (unlike per-variant entries which are mention-only) — the
// connectedReferences filter at prompt-builder.ts:1011-1016 keeps them because
// they have `locationReferencePhotoKind` set but `locationVariantBucket`
// unset.
// ---------------------------------------------------------------------------

describe("expandWiredLocationRefs — reference photos (Phase 2 #3)", () => {
  function locationNode(id: string, extra: Record<string, unknown> = {}): SimpleNode {
    return node(id, "location", {
      label: "Old Library",
      locationName: "Old Library",
      sourceImageUrl: "https://r2/old-library.png",
      description: "Stately library at dusk",
      canonicalDescription: "A dimly-lit Victorian library with leather-bound books",
      ...extra,
    })
  }

  // Phase 1 (entity-studios-parity §3): the location node's `image` source
  // handle is a PLAIN portrait, not an identity ref — never expand it into
  // location refs (canonical-description bullets, variant @-mentions, or
  // reference-photo entries). Mirrors the character `image`-handle guard
  // (PR #3369). An edge via the identity `locationRef`/no-handle path still
  // expands as before.
  it("does NOT expand a location wired via the `image` handle — plain portrait, no identity injection (Phase 1)", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [
        { kind: "wide", url: "https://r2/wide.png" },
        { kind: "interior", url: "https://r2/interior.png" },
      ],
    })
    const consumer = node("gen-1", "generate-image")
    // Wire via the plain `image` source handle, NOT the identity handle.
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1", "image")],
      nodeStates: {},
    })
    // No identity expansion at all — the image handle routes the portrait as a
    // plain reference elsewhere (resolvedInputs.referenceImageUrls), not here.
    expect(refs).toHaveLength(0)
  })

  it("DOES expand a location wired via the identity `locationRef` handle (UNCHANGED)", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [{ kind: "wide", url: "https://r2/wide.png" }],
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1", "locationRef")],
      nodeStates: {},
    })
    // 1 canonical + 1 reference photo — identity expansion fires for the ref handle.
    expect(refs).toHaveLength(2)
    expect(refs.some((r) => r.locationReferencePhotoKind === "wide")).toBe(true)
  })

  it("returns only the canonical entry when referencePhotos is empty", () => {
    const loc = locationNode("loc-1", { referencePhotos: [] })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    expect(refs).toHaveLength(1)
    expect(refs[0].id).toBe("loc-1")
    expect(refs[0].locationReferencePhotoKind).toBeUndefined()
  })

  it("emits canonical + N entries when N reference photos are present", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [
        { kind: "wide", url: "https://r2/wide.png" },
        { kind: "interior", url: "https://r2/interior.png" },
        { kind: "moodBoard", url: "https://r2/mood.png" },
      ],
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    // 1 canonical + 3 reference photos.
    expect(refs).toHaveLength(4)

    const photoRefs = refs.filter((r) => r.locationReferencePhotoKind !== undefined)
    expect(photoRefs).toHaveLength(3)

    const wide = photoRefs.find((r) => r.locationReferencePhotoKind === "wide")
    expect(wide).toBeDefined()
    expect(wide!.id).toBe("loc-1_refphoto_wide_0")
    expect(wide!.url).toBe("https://r2/wide.png")
    expect(wide!.defaultName).toBe("Old Library (wide-angle reference)")
    expect(wide!.source).toBe("wired-location")

    const interior = photoRefs.find((r) => r.locationReferencePhotoKind === "interior")
    expect(interior).toBeDefined()
    expect(interior!.id).toBe("loc-1_refphoto_interior_1")
    expect(interior!.defaultName).toBe("Old Library (interior reference)")

    const mood = photoRefs.find((r) => r.locationReferencePhotoKind === "moodBoard")
    expect(mood).toBeDefined()
    expect(mood!.id).toBe("loc-1_refphoto_moodBoard_2")
    expect(mood!.defaultName).toBe("Old Library (mood-board reference)")
  })

  it("skips reference photos with empty URLs", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [
        { kind: "wide", url: "" },
        { kind: "interior", url: "   " },
        { kind: "detail", url: "https://r2/detail.png" },
      ],
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    // 1 canonical + 1 valid detail entry; the empty URLs are dropped.
    expect(refs).toHaveLength(2)
    const photoRefs = refs.filter((r) => r.locationReferencePhotoKind !== undefined)
    expect(photoRefs).toHaveLength(1)
    expect(photoRefs[0].locationReferencePhotoKind).toBe("detail")
    expect(photoRefs[0].url).toBe("https://r2/detail.png")
  })

  it("skips reference photos with unknown/invalid kinds", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [
        { kind: "wide", url: "https://r2/wide.png" },
        { kind: "garbage", url: "https://r2/garbage.png" },
        { kind: "", url: "https://r2/empty-kind.png" },
      ],
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    // Canonical + 1 valid wide; "garbage" and "" are dropped.
    expect(refs).toHaveLength(2)
    const photoRefs = refs.filter((r) => r.locationReferencePhotoKind !== undefined)
    expect(photoRefs).toHaveLength(1)
    expect(photoRefs[0].locationReferencePhotoKind).toBe("wide")
  })

  it("propagates locationSlug and locationCanonicalDescription onto each reference-photo entry", () => {
    const loc = locationNode("loc-1", {
      referencePhotos: [
        { kind: "wide", url: "https://r2/wide.png" },
        { kind: "exterior", url: "https://r2/exterior.png" },
      ],
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const photoRefs = refs.filter((r) => r.locationReferencePhotoKind !== undefined)
    expect(photoRefs).toHaveLength(2)
    for (const r of photoRefs) {
      expect(r.locationSlug).toBe("old-library")
      expect(r.locationCanonicalDescription).toBe(
        "A dimly-lit Victorian library with leather-bound books",
      )
      // Reference-photo entries MUST leave locationVariantBucket unset so the
      // connectedReferences filter at prompt-builder.ts:1011-1016 keeps them
      // (the filter drops entries with locationVariantBucket set, but
      // reference photos auto-attach — they're not gated by @-mention).
      expect(r.locationVariantBucket).toBeUndefined()
    }
  })
})

// unified-asset-references Phase 2 — Object / Creature (animal) entities wired to
// a generate-image / i2i / modify node become `{image:N}` references (the image
// builder already auto-attaches wired-object/wired-creature; this expander is the
// orchestrator side that was missing).
describe("expandWiredObjectCreatureRefs — Assets-handle entities", () => {
  it("expands a wired Object into a wired-object reference (canonical image)", () => {
    const obj = node("obj-1", "object", {
      objectName: "Gadget",
      sourceImageUrl: "https://r2/gadget.png",
      description: "a chrome gadget",
    })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredObjectCreatureRefs("gen-1", {
      nodes: [obj, consumer],
      edges: [edge("obj-1", "gen-1", "objectRef", "assets")],
      nodeStates: {},
    })
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ source: "wired-object", url: "https://r2/gadget.png", defaultName: "Gadget" })
  })

  it("expands a wired Creature (animal) into a wired-creature reference", () => {
    const creature = node("cr-1", "creature", { creatureName: "Rex", sourceImageUrl: "https://r2/rex.png" })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredObjectCreatureRefs("gen-1", {
      nodes: [creature, consumer],
      edges: [edge("cr-1", "gen-1", "creatureRef", "assets")],
      nodeStates: {},
    })
    expect(refs).toHaveLength(1)
    expect(refs[0]).toMatchObject({ source: "wired-creature", url: "https://r2/rex.png", defaultName: "Rex" })
  })

  it("ignores an entity wired via its plain `image` handle (resolves to upload-image, not an entity ref)", () => {
    const obj = node("obj-1", "object", { objectName: "Gadget", sourceImageUrl: "https://r2/gadget.png" })
    const consumer = node("gen-1", "generate-image")
    const refs = expandWiredObjectCreatureRefs("gen-1", {
      nodes: [obj, consumer],
      edges: [edge("obj-1", "gen-1", "image", "references")],
      nodeStates: {},
    })
    expect(refs).toHaveLength(0)
  })
})

// Phase 2 #1 — Smart variant selection. When the consumer's prompt
// contains a keyword that matches one of the location's variants AND
// the user hasn't explicitly overridden via `selectedVariant`, the
// canonical entry's URL gets swapped to the matching variant.
describe("expandWiredLocationRefs — smart variant selection (Phase 2 #1)", () => {
  const buildLocation = (extra: Record<string, unknown> = {}) =>
    node("loc-1", "location", {
      sourceImageUrl: "https://r2/canonical.png",
      locationName: "Old Library",
      timeOfDay: [
        { name: "night", url: "https://r2/night.png" },
        { name: "dusk", url: "https://r2/dusk.png" },
      ],
      weather: [{ name: "rain", url: "https://r2/rain.png" }],
      ...extra,
    })

  it("swaps canonical URL when the prompt contains a matching variant name", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "generate-image", {
      prompt: "Hero stands in the library at night, dramatic.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/night.png")
  })

  it("matches via synonyms (sunset → dusk)", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "generate-image", {
      prompt: "Hero stands in the library at sunset, golden light.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/dusk.png")
  })

  it("matches weather variants (rainy → rain)", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "generate-image", {
      prompt: "A rainy evening in the library.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/rain.png")
  })

  it("uses word boundaries so substring noise doesn't match (drain ≠ rain)", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "generate-image", {
      prompt: "Hero refuses to drain the moat.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/canonical.png")
  })

  it("falls through to canonical when no keyword matches", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "generate-image", {
      prompt: "Hero walks down the corridor.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/canonical.png")
  })

  it("explicit selectedVariant (Phase 2 #4) wins over smart match", () => {
    // selectedVariant is applied by the orchestrator BEFORE
    // expandWiredLocationRefs runs (it patches sourceImageUrl). We test
    // here that the smart matcher is SKIPPED when selectedVariant is
    // present — even if the prompt also has a different keyword.
    const loc = buildLocation({
      // selectedVariant present → the orchestrator would have already
      // patched sourceImageUrl to the variant's URL. The smart matcher
      // must NOT override it again.
      selectedVariant: "weather/rain",
      sourceImageUrl: "https://r2/rain.png", // mimics orchestrator patch
    })
    const consumer = node("gen-1", "generate-image", {
      // Prompt also mentions "night" — smart matcher could pick night,
      // but selectedVariant takes precedence.
      prompt: "Hero stands in the library at night.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/rain.png")
  })

  it("falls back to motionPrompt when consumer has no prompt field", () => {
    const loc = buildLocation()
    const consumer = node("gen-1", "image-to-video", {
      motionPrompt: "Slow dolly through the library at dusk.",
    })
    const refs = expandWiredLocationRefs("gen-1", {
      nodes: [loc, consumer],
      edges: [edge("loc-1", "gen-1")],
      nodeStates: {},
    })
    const canonical = refs.find((r) => r.id === "loc-1")
    expect(canonical?.url).toBe("https://r2/dusk.png")
  })
})

// ---------------------------------------------------------------------------
// reference-board (image-generation parity)
// ---------------------------------------------------------------------------

describe("reference-board payload", () => {
  it("builds a reference-board payload routed as image gen", () => {
    const n = node("rb1", "reference-board", {
      provider: "nano-banana-pro",
      boardTemplate: "character/full-board",
      prompt: "x",
    })
    const result = buildPayload(n, "job-rb", {})
    expect(result.jobName).toBe("reference-board")
    expect(result.queueName).toBe("video-generation")
    expect(result.payload.jobId).toBe("job-rb")
    expect(result.payload.provider).toBe("nano-banana-pro")
  })

  it("reference-board passes prompt and resolution through", () => {
    const n = node("rb2", "reference-board", {
      provider: "gpt-image-2",
      boardTemplate: "location/full-board",
      prompt: "make a board",
      resolution: "4K",
    })
    const result = buildPayload(n, "job-rb2", {})
    expect(result.payload.prompt).toBe("make a board")
    expect(result.payload.resolution).toBe("4K")
  })
})

describe("Suno consumer id precedence (#819 review)", () => {
  const jobId = "job-1"

  it("suno-extend: a wired track id wins, then the MANUAL audioId — never the node's own self-stamped sunoTrackId", () => {
    // `sunoTrackId` on a consumer is the id of its OWN last output (stamped after
    // a run for the next hop). It must not shadow a hand-typed id.
    const n = node("x", "suno-extend", { audioId: "manual-track", sunoTrackId: "stale-self-output" })
    expect(buildPayload(n, jobId, {}).payload.audioId).toBe("manual-track")
    expect(buildPayload(n, jobId, { sunoTrackId: "wired-track" }).payload.audioId).toBe("wired-track")
  })

  it("suno-add-vocals: same rule for both ids", () => {
    const n = node("x", "suno-add-vocals", { taskId: "manual-task", audioId: "manual-track", sunoTaskId: "stale-task", sunoTrackId: "stale-track" })
    const manual = buildPayload(n, jobId, {}).payload
    expect(manual.taskId).toBe("manual-task")
    expect(manual.audioId).toBe("manual-track")
    const wired = buildPayload(n, jobId, { sunoTaskId: "wired-task", sunoTrackId: "wired-track" }).payload
    expect(wired.taskId).toBe("wired-task")
    expect(wired.audioId).toBe("wired-track")
  })
})

describe("Suno Add Vocals / Add Instrumental: the song and the direction (decided 2026-11-23)", () => {
  const DIRECTION = {
    style: "soulful pop", title: "Fresh Step", negativeTags: "rap", vocalGender: "female",
    styleWeight: 0.6, weirdnessConstraint: 0.2, audioWeight: 0.8, model: "V6_WILD",
  }

  it("Add Vocals: the wired audio's file and Suno ids, the node's direction, the lyrics from the node", () => {
    const n = node("v", "suno-add-vocals", { ...DIRECTION, prompt: "[Verse] la la" })
    const p = buildPayload(n, "job-v", { audioUrl: "https://cdn/song.wav", sunoTaskId: "t-1", sunoTrackId: "a-1" }).payload
    expect(p).toMatchObject({ ...DIRECTION, prompt: "[Verse] la la", uploadUrl: "https://cdn/song.wav", taskId: "t-1", audioId: "a-1", jobId: "job-v" })
  })

  it("Add Vocals: a wired prompt is the lyrics, before the node's own", () => {
    const n = node("v", "suno-add-vocals", { prompt: "node lyrics" })
    expect(buildPayload(n, "job-v", { audioUrl: "https://cdn/song.wav", prompt: "wired lyrics" }).payload.prompt).toBe("wired lyrics")
  })

  it("Add Instrumental: the direction without a prompt; an old node (model only) still builds from the wired song", () => {
    const withPrompt = node("i", "suno-add-instrumental", { ...DIRECTION, prompt: "ignored" })
    const p = buildPayload(withPrompt, "job-i", { audioUrl: "https://cdn/vocal.wav" }).payload
    expect(p).toMatchObject({ ...DIRECTION, uploadUrl: "https://cdn/vocal.wav" })
    expect(p).not.toHaveProperty("prompt")
    const old = buildPayload(node("i", "suno-add-instrumental", { model: "V6" }), "job-i", { sunoTaskId: "t", sunoTrackId: "a" }).payload
    expect(old).toEqual({ jobId: "job-i", taskId: "t", audioId: "a", model: "V6", usageLogId: undefined })
  })

  it("a node with no song is refused before anything is held", () => {
    expect(() => buildPayload(node("v", "suno-add-vocals", { style: "pop" }), "job-v", {})).toThrow(/audio_required/)
  })

  it("text over the provider's limit is refused before anything is held, never cut", () => {
    expect(() => buildPayload(node("v", "suno-add-vocals", { prompt: "p".repeat(5001) }), "job-v", { audioUrl: "https://cdn/song.wav" })).toThrow(/at most 5000/)
    expect(() => buildPayload(node("v", "suno-add-vocals", {}), "job-v", { audioUrl: "https://cdn/song.wav", prompt: "w".repeat(5001) })).toThrow(/at most 5000/)
    expect(() => buildPayload(node("i", "suno-add-instrumental", { style: "s".repeat(1001) }), "job-i", { audioUrl: "https://cdn/v.wav" })).toThrow(/at most 1000/)
  })

  it("a value that is no Suno version (empty, or written by an API client) is left to the default; a Suno version passes on to be judged", () => {
    expect(buildPayload(node("v", "suno-add-vocals", { model: "" }), "job-v", { audioUrl: "https://cdn/song.wav" }).payload).not.toHaveProperty("model")
    expect(buildPayload(node("v", "suno-add-vocals", { model: "not-a-version" }), "job-v", { audioUrl: "https://cdn/song.wav" }).payload).not.toHaveProperty("model")
    expect(buildPayload(node("v", "suno-add-vocals", { model: "V4_5ALL" }), "job-v", { audioUrl: "https://cdn/song.wav" }).payload.model).toBe("V4_5ALL")
    expect(buildPayload(node("v", "suno-add-vocals", { model: "V6_MINI" }), "job-v", { audioUrl: "https://cdn/song.wav" }).payload.model).toBe("V6_MINI")
  })

  it("unknown voice values and non-numeric weights are not passed on", () => {
    const n = node("v", "suno-add-vocals", { vocalGender: "robot", styleWeight: "0.5" })
    const p = buildPayload(n, "job-v", { audioUrl: "https://cdn/song.wav" }).payload
    expect(p).not.toHaveProperty("vocalGender")
    expect(p).not.toHaveProperty("styleWeight")
  })
})

// ---------------------------------------------------------------------------
// transcribe — the INFERRED wordTimestamps flag is capability-gated
//
// A wired `json` handle makes the DAG ask for word timings on the user's
// behalf. `transcribe()` now REFUSES that request on a lane that cannot deliver
// it — which, unguarded, turns a graph that used to complete with a
// segments-only Transcript into a job that throws after the credits reserve.
// The platform's own inference must therefore ask the capability table first;
// only an EXPLICIT user request for word timings on an incapable lane is
// refused (at `/v1/transcribe`, and inside `transcribe()`).
// ---------------------------------------------------------------------------

describe("buildPayload — transcribe word timestamps", () => {
  const jobId = "job-1"
  const transcribeNode = (data: Record<string, unknown> = {}) =>
    node("t", "transcribe", { label: "Transcribe", audioUrl: "https://a.mp3", ...data })

  /** A graph whose `json` handle feeds a consumer — the inference trigger. */
  const jsonWiredCtx = (n: SimpleNode) => ({
    nodes: [n, node("c", "add-captions", {})],
    edges: [edge("t", "c", "json", "transcript")],
    nodeStates: {},
  })

  it("asks for word timings when the json handle is wired on a CAPABLE lane", () => {
    const n = transcribeNode({ provider: "elevenlabs-stt" })
    const payload = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n)).payload
    expect(payload.provider).toBe("elevenlabs-stt")
    expect(payload.wordTimestamps).toBe(true)
  })

  it("does NOT ask on an INCAPABLE lane, even with the json handle wired", () => {
    // whisper has no word-timestamps input at all. Asking anyway would make
    // transcribe() throw mid-run; the honest degrade is the segments-only
    // transcript this node produced before word timings existed.
    const n = transcribeNode({ provider: "whisper" })
    const payload = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n)).payload
    expect(payload.provider).toBe("whisper")
    expect(payload.wordTimestamps).toBe(false)
  })

  it("does NOT ask on an UNKNOWN lane (imported/authored node data is untrusted)", () => {
    const n = transcribeNode({ provider: "deepgram" })
    const payload = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n)).payload
    expect(payload.wordTimestamps).toBe(false)
  })

  it("REFUSES an explicit data.wordTimestamps on an incapable lane, before any credit is reserved", () => {
    // An explicit ask is the user's, not the platform's inference — coercing it
    // to false billed a transcription that came back with `words: []` and left
    // the downstream add-captions node to fail on the empty list. buildPayload
    // runs before node-executor reserves, so the throw costs nothing.
    expect(() =>
      buildPayload(transcribeNode({ provider: "whisper", wordTimestamps: true }), jobId, {}),
    ).toThrow(/does not return word timings/)
  })

  it("honours an explicit data.wordTimestamps on a capable lane", () => {
    expect(
      buildPayload(transcribeNode({ provider: "incredibly-fast-whisper", wordTimestamps: true }), jobId, {})
        .payload.wordTimestamps,
    ).toBe(true)
  })

  it("REFUSES an explicit data.wordTimestamps on an UNKNOWN lane (untrusted node data, no promise to keep)", () => {
    expect(() =>
      buildPayload(transcribeNode({ provider: "deepgram", wordTimestamps: true }), jobId, {}),
    ).toThrow(/does not return word timings/)
  })

  it("stays off for a text-only run on a capable lane (byte-identical to before)", () => {
    const payload = buildPayload(transcribeNode({ provider: "elevenlabs-stt" }), jobId, {}).payload
    expect(payload.wordTimestamps).toBe(false)
  })

  it("defaults an absent provider to the shared transcribe-NODE default", () => {
    // The node picker's default, NOT the route's legacy whisper fallback — and
    // the frontend run resolves the same constant, so both paths send the same
    // engine for a provider-less (authored / imported) node.
    const n = transcribeNode()
    const payload = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n)).payload
    expect(payload.provider).toBe(DEFAULT_TRANSCRIBE_NODE_PROVIDER)
    expect(payload.wordTimestamps).toBe(true)
  })
})

// Nemotron 3.5 Transcribe (2026-11-12): word-capable, and the one engine that
// translates — never together with word timings, inferred or explicit.
describe("buildPayload — transcribe on Nemotron 3.5 Transcribe (translation)", () => {
  const jobId = "job-1"
  const NEMOTRON = "nemotron-3-5-transcribe"
  const transcribeNode = (data: Record<string, unknown> = {}) =>
    node("t", "transcribe", { label: "Transcribe", audioUrl: "https://a.mp3", provider: NEMOTRON, ...data })
  const jsonWiredCtx = (n: SimpleNode) => ({
    nodes: [n, node("e", "edit-plan", {})],
    edges: [edge("t", "e", "json", "transcript")],
    nodeStates: {},
  })

  it("reserves on the engine id (node-executor swaps in the measured minutes) and asks for word timings when json is wired", () => {
    const n = transcribeNode()
    const result = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n))
    expect(result.modelIdentifier).toBe(NEMOTRON)
    expect(result.payload.wordTimestamps).toBe(true)
    expect(result.payload).not.toHaveProperty("targetLanguage")
  })

  it("sends the translation and turns the INFERRED word timings off (KIE refuses the pair)", () => {
    const n = transcribeNode({ targetLanguage: "en" })
    const payload = buildPayload(n, jobId, {}, undefined, jsonWiredCtx(n)).payload
    expect(payload.targetLanguage).toBe("en")
    expect(payload.wordTimestamps).toBe(false)
  })

  it("REFUSES an explicit word-timings request beside a translation, before any credit is reserved", () => {
    expect(() => buildPayload(transcribeNode({ targetLanguage: "en", wordTimestamps: true }), jobId, {})).toThrow(/word timings and a translation/)
  })

  it("REFUSES a translation on an engine that cannot translate", () => {
    expect(() => buildPayload(transcribeNode({ provider: "elevenlabs-stt", targetLanguage: "en" }), jobId, {})).toThrow(/does not translate/)
    // An absent provider is the node default, which does not translate either.
    expect(() =>
      buildPayload(node("t", "transcribe", { label: "T", audioUrl: "https://a.mp3", targetLanguage: "en" }), jobId, {}),
    ).toThrow(/does not translate/)
  })

  it("REFUSES a language it does not translate into", () => {
    expect(() => buildPayload(transcribeNode({ targetLanguage: "vi" }), jobId, {})).toThrow(/is not a language/)
  })

  it("an empty target language is no translation", () => {
    const payload = buildPayload(transcribeNode({ targetLanguage: "" }), jobId, {}).payload
    expect(payload).not.toHaveProperty("targetLanguage")
  })
})

describe("buildPayload — add-captions transcribes only on its own engines", () => {
  it("passes Nemotron 3.5 Transcribe through (decided 2026-11-13): node-executor measures the video and holds the render plus its minutes", () => {
    const n = node("c", "add-captions", { videoUrl: "https://v.mp4", style: "word-highlight", transcribeProvider: "nemotron-3-5-transcribe" })
    const built = buildPayload(n, "job-1", {})
    expect(built.payload.transcribe_provider).toBe("nemotron-3-5-transcribe")
    // The render's own row here; node-executor's stamp turns it into the per-minute hold.
    expect(built.modelIdentifier).toBe("add-captions:kinetic")
  })

  it("refuses an engine that is not one of its own, before any credit is reserved", () => {
    const n = node("c", "add-captions", { videoUrl: "https://v.mp4", style: "word-highlight", transcribeProvider: "deepgram-nova" })
    expect(() => buildPayload(n, "job-1", {})).toThrow(/not an engine Add Captions transcribes on/)
  })

  it("passes its own lanes through as before", () => {
    const n = node("c", "add-captions", { videoUrl: "https://v.mp4", style: "word-highlight", transcribeProvider: "elevenlabs-stt" })
    expect(buildPayload(n, "job-1", {}).payload.transcribe_provider).toBe("elevenlabs-stt")
  })
})

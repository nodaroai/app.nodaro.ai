/**
 * buildPayload: video generation (node direction on video paths, the
 * image-required guard, Gemini Omni, Wan 3).
 *
 * Merged from 4 test files (CI test de-duplication, plan §5.7 B) so the
 * workflow-engine module graph loads once instead of 4 times. Each original
 * file is one top-level describe named after it, with its own helpers, setup
 * and teardown; test names and assertions are unchanged.
 */
import { describe, it, expect } from "vitest"
import { buildPayload } from "../payload-builder.js"
import type { SimpleNode, SimpleEdge, ResolvedInputs } from "../types.js"
import {
  getCameraMotionTerm,
  getStylePromptHint,
  getStyleVideoPromptHint,
  renderCameraMotionVideoHints,
} from "@nodaro/prompts/pickers"
import { getPersonPromptHint, getPersonTerm } from "@nodaro/prompts/person"
import { renderStructuredFields } from "@nodaro/prompts/prompt-builder"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { PRICING_DEFAULT_RESOLUTION } from "@nodaro/shared/models"
import { buildVideoCreditModelIdentifier } from "@nodaro/shared/credits"

describe("payload-builder-video-node-direction.test.ts", () => {
  /**
   * THE KEYSTONE for "the canvas VIDEO executors honor node-data
   * direction/structured" (P4b) — the exact mirror of
   * `payload-builder-node-direction.test.ts` on the still side.
   *
   * The orchestrator now narrow-reads a video node's stored `data.direction` /
   * `data.structured` and folds them ONCE, inside `composeVideoPrompt`, via the
   * shared `composeVideoPromptText`. What must be pinned HERE rather than in the
   * composer's own suite is the CALLER level: the fold is opted into per case,
   * and the generate-video family has FOUR exits through this builder —
   * `generate-video` in its t2v and i2v modes, `generate-video`'s LTX early
   * return (which composes no graph hints at all), plus the two legacy standalone
   * cases the frontend re-types onto. A fold wired into only some of them is the
   * whole failure mode.
   *
   * THE BYTE-IDENTITY HALF matters as much as the fold: Studio has been STORING
   * these ids on emitted video nodes while nothing read them, so every already
   * saved production must keep its exact prompt until it actually carries a
   * direction. The trailing-newline fixtures are what fail the instant a caller
   * takes the join branch unconditionally.
   *
   * Real catalog ids throughout — every `get*` hint helper returns `""` on a
   * miss, so a made-up id would make the fold assertions vacuously pass.
   *
   * Helpers mirror `payload-builder-node-direction.test.ts`.
   */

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

  const jobId = "job-1"
  /** A ref-capable provider, so no case takes a degenerate strip path. */
  const PROVIDER = "seedance-2"
  const CAMERA_MOTION = "handheld" // MOTION dimension → `term (hint)`
  const STYLE = "cinematic" // LOOK dimension → full clause (on video: its video wording)

  /** A start frame flips `generate-video` onto its i2v mode; without one it is t2v. */
  const WITH_START_FRAME: ResolvedInputs = { startFrameUrl: "https://r2/frame.png" }

  function promptFor(
    type: string,
    data: Record<string, unknown>,
    opts: { inputs?: ResolvedInputs; nodes?: SimpleNode[]; edges?: SimpleEdge[] } = {},
  ): string | undefined {
    const target = node("vid-1", type, { provider: PROVIDER, ...data })
    const nodes = [...(opts.nodes ?? []), target]
    const edges = opts.edges ?? []
    return buildPayload(target, jobId, opts.inputs ?? {}, undefined, {
      nodes,
      edges,
      nodeStates: {},
    }).payload.prompt as string | undefined
  }

  function occurrences(haystack: string, needle: string): number {
    if (needle.length === 0) return 0
    let count = 0
    let from = 0
    for (;;) {
      const at = haystack.indexOf(needle, from)
      if (at === -1) return count
      count += 1
      from = at + needle.length
    }
  }

  /**
   * Every builder exit that folds, as `[name, run]`. Table-driven so a new video
   * fold site is added HERE (one row) rather than by copying a describe block —
   * and so the byte-identity half is asserted over the identical set as the fold
   * half, which is the pairing that catches a half-wired case.
   */
  const FOLD_SITES: ReadonlyArray<
    readonly [string, (data: Record<string, unknown>) => string | undefined]
  > = [
    ["generate-video (t2v mode)", (d) => promptFor("generate-video", d)],
    [
      "generate-video (i2v mode)",
      (d) => promptFor("generate-video", d, { inputs: WITH_START_FRAME }),
    ],
    [
      "generate-video (LTX early return)",
      (d) => promptFor("generate-video", { ...d, provider: "ltx-2.3-pro" }),
    ],
    ["image-to-video (legacy standalone)", (d) => promptFor("image-to-video", d)],
    ["text-to-video (legacy standalone)", (d) => promptFor("text-to-video", d)],
  ]

  describe("payload-builder video: no stored direction/structured is byte-identical", () => {
    // THE parity guarantee, stated as EQUALITY AGAINST THE NO-KEY BASELINE plus a
    // literal pin — not as an untrimmed-passthrough claim. Four of the five exits
    // run the composed body through the video prompt policy, which normalizes
    // whitespace before the payload is built (pre-existing, unrelated to this
    // leg), so only the LTX exit could ever satisfy an untrimmed assertion here.
    // The composer's own untrimmed no-op contract is pinned where it is
    // observable: `packages/prompts/src/__tests__/assemble-video-input.test.ts`.
    const JUNK: ReadonlyArray<Record<string, unknown>> = [
      { direction: "nope" },
      { direction: [] },
      { direction: { cameraMotion: 5 } },
      { direction: {} },
      { direction: { cameraMotion: "" } },
      { direction: { __not_a_dimension__: "x" } },
      { structured: "nope" },
      { structured: {} },
      { structured: { person: { age: "drop table" } } },
    ]

    for (const [site, run] of FOLD_SITES) {
      it(`${site}: a direction-less node still yields its exact prompt`, () => {
        expect(run({ prompt: "a knight rides at dusk" })).toBe("a knight rides at dusk")
      })

      it(`${site}: an empty / junk direction or structured takes the no-op branch`, () => {
        // A trailing newline (common from an upstream LLM prompt node) is the
        // body that diverges the instant a caller takes the join branch
        // unconditionally instead of the composer's exact no-op branch.
        const body = "a knight rides at dusk\n"
        const baseline = run({ prompt: body })
        expect(baseline).toContain("a knight rides at dusk")
        for (const data of JUNK) {
          expect(run({ prompt: body, ...data }), JSON.stringify(data)).toBe(baseline)
        }
      })

      it(`${site}: a prompt-less node is unchanged too`, () => {
        const baseline = run({})
        for (const data of JUNK) {
          expect(run(data), JSON.stringify(data)).toBe(baseline)
        }
      })
    }
  })

  describe("payload-builder video: stored direction folds into the prompt", () => {
    const motionTerm = renderCameraMotionVideoHints([CAMERA_MOTION])[0]!
    // A video fold reads the style's VIDEO wording; a still keeps `promptHint`.
    const styleHint = getStyleVideoPromptHint(STYLE)

    it("has non-empty oracle hints (guards against vacuous assertions)", () => {
      expect(motionTerm.length).toBeGreaterThan(0)
      expect(styleHint.length).toBeGreaterThan(0)
      // Not the image wording either, so a fold that read `promptHint` fails below.
      expect(styleHint).not.toBe(getStylePromptHint(STYLE))
      // A motion dimension renders `term (hint)` on video — never the bare term.
      expect(motionTerm.startsWith(`${getCameraMotionTerm(CAMERA_MOTION)} (`)).toBe(true)
    })

    for (const [site, run] of FOLD_SITES) {
      it(`${site}: folds a motion id as term (hint), exactly once`, () => {
        const prompt = run({ prompt: "a knight rides at dusk", direction: { cameraMotion: CAMERA_MOTION } })!
        expect(prompt).toBe(`a knight rides at dusk. ${motionTerm}`)
        expect(occurrences(prompt, motionTerm)).toBe(1)
      })

      it(`${site}: folds a look id as its full clause, into the [style] section`, () => {
        expect(run({ prompt: "a knight rides at dusk", direction: { style: STYLE } })).toBe(
          `a knight rides at dusk\n\n[style]:\n${styleHint}`,
        )
      })

      it(`${site}: accepts an array of ids (the multi-pick shape)`, () => {
        expect(run({ prompt: "a knight", direction: { cameraMotion: [CAMERA_MOTION] } })).toBe(
          `a knight. ${motionTerm}`,
        )
      })

      it(`${site}: assembles a prompt from direction alone (the orchestrator never throws)`, () => {
        // No prose to separate from: the section is the whole prompt, and it must
        // not open on the blank line that would normally precede it.
        expect(run({ direction: { style: STYLE } })).toBe(`[style]:\n${styleHint}`)
      })

      it(`${site}: appends the rendered structured fragment exactly once`, () => {
        const structured = { person: { age: 34, gender: "woman" as const } }
        const fragment = renderStructuredFields(structured)
        expect(fragment.length).toBeGreaterThan(0)
        const prompt = run({ prompt: "a portrait", structured })!
        expect(prompt).toBe(`a portrait. ${fragment}`)
        expect(occurrences(prompt, fragment)).toBe(1)
      })

      it(`${site}: folds direction BEFORE structured, both exactly once`, () => {
        const structured = { mood: "brooding" }
        const prompt = run({
          prompt: "a portrait",
          direction: { cameraMotion: CAMERA_MOTION },
          structured,
        })
        expect(prompt).toBe(`a portrait. ${motionTerm}. ${renderStructuredFields(structured)}`)
      })
    }
  })

  describe("payload-builder video: stored ids are ADDITIVE to the graph composition", () => {
    const motionTerm = renderCameraMotionVideoHints([CAMERA_MOTION])[0]!

    it("lands AFTER a wired cinematography hint — no precedence, no dedupe", () => {
      // A wired picker folds into the body inside `composeVideoPrompt`; the
      // stored ids fold after it. Exactly today's semantics for two wired picker
      // nodes of one family — and the same ordering the still side pins.
      const personNode = node("cine-1", "person", {
        label: "Person",
        preText: "a weathered fisherman",
      })
      const prompt = promptFor(
        "generate-video",
        { prompt: "walking the pier", direction: { cameraMotion: CAMERA_MOTION } },
        { nodes: [personNode], edges: [edge("cine-1", "vid-1", null, "look")] },
      )!
      expect(prompt).toContain("a weathered fisherman")
      expect(prompt).toContain(motionTerm)
      expect(prompt.indexOf(motionTerm)).toBeGreaterThan(prompt.indexOf("a weathered fisherman"))
    })

    it("folds BEFORE @-mention resolution, so identity directives still wrap it", () => {
      // The fold must land on the prompt BODY, before `resolveVideoPromptMentions`
      // frames it — folding afterwards would push the look description past the
      // identity directives (the bug this channel exists to fix).
      const kira = node("char-1", "character", {
        label: "Kira",
        characterName: "Kira",
        sourceImageUrl: "https://r2/kira-source.png",
        canonicalDescription: "young woman, brown eyes",
        defaultAssetUrl: "https://r2/kira-portrait.png",
      })
      const prompt = promptFor(
        "generate-video",
        { prompt: "@kira walks away", direction: { cameraMotion: CAMERA_MOTION } },
        { nodes: [kira], edges: [edge("char-1", "vid-1", null, "imageReferences")] },
      )!
      expect(prompt).toContain(motionTerm)
      expect(occurrences(prompt, motionTerm)).toBe(1)
      // The resolver's own framing is still present and still wraps the body.
      expect(prompt).toContain("Kira")
    })
  })

  describe("payload-builder video: the stored subject folds by LANE", () => {
    // A start frame carries identity → the subject is only NAMED (compact term);
    // a frame-less run carries identity in the prompt alone → full description.
    const FULL = `a knight rides. ${getPersonPromptHint("woman")}`
    const COMPACT = `a knight rides. ${getPersonTerm("woman")}`
    const subjectData = { prompt: "a knight rides", subject: { type: "woman" } }
    const cases: ReadonlyArray<readonly [string, () => string | undefined, string]> = [
      ["generate-video (t2v mode)", () => promptFor("generate-video", subjectData), FULL],
      ["generate-video (i2v mode)", () => promptFor("generate-video", subjectData, { inputs: WITH_START_FRAME }), COMPACT],
      ["generate-video (LTX, no frame)", () => promptFor("generate-video", { ...subjectData, provider: "ltx-2.3-pro" }), FULL],
      [
        "generate-video (LTX, start frame)",
        () => promptFor("generate-video", { ...subjectData, provider: "ltx-2.3-pro" }, { inputs: WITH_START_FRAME }),
        COMPACT,
      ],
      ["text-to-video (legacy standalone)", () => promptFor("text-to-video", subjectData), FULL],
      ["image-to-video (legacy standalone)", () => promptFor("image-to-video", subjectData, { inputs: WITH_START_FRAME }), COMPACT],
    ]
    it("has distinct oracles (guards against a vacuous pass)", () => {
      expect(FULL).not.toBe(COMPACT)
    })
    for (const [site, run, expected] of cases) {
      it(`${site}: folds the subject ${expected === FULL ? "FULL" : "COMPACT"}`, () => {
        expect(run()).toBe(expected)
      })
    }
  })
})

describe("payload-builder-image-required.test.ts", () => {
  /**
   * i2v-only provider guard in the unified `generate-video` payload-builder case.
   *
   * Providers without a t2v mode (VIDEO_PROVIDERS_REQUIRING_IMAGE — kling-3-omni,
   * kling-master, happyhorse-ref2v, …) must fail fast with a clear message when
   * the node dispatches to the text-to-video path (no start-frame image wired),
   * mirroring the /v1/text-to-video route's "image_required" 400 — instead of
   * enqueueing a job that dies at provider lookup. On the t2v path, reference
   * images alone do NOT satisfy the requirement. Two shapes never reach that
   * path with refs wired, because the shared mode resolution routes them to i2v
   * first: a split-id model whose ONLY ref-capable twin is the i2v one (Grok
   * Imagine 1, #861), and a single-id i2v-only model whose catalog declares the
   * `reference-to-video` capability (Vidu Q4, HappyHorse Ref2V — their provider
   * runs from references alone). kling-3-omni declares no such capability (it
   * has no dispatch path), so its refs-only run is still refused.
   */
  function gv(provider: string, data: Record<string, unknown> = {}): SimpleNode {
    return {
      id: "gv-1",
      type: "generate-video",
      data: { provider, prompt: "a cinematic shot", duration: 5, ...data },
    }
  }

  const JOB_ID = "job-img-required-1"
  const ctx = (n: SimpleNode) => ({ nodes: [n], edges: [], nodeStates: {} })

  describe("generate-video i2v-only provider guard", () => {
    it("refuses a linked segment even when ordinary upstream images are available", () => {
      const n = gv("wan-3", { sequenceBinding: { startKeyframeId: "A", endKeyframeId: "B" } })
      expect(() => buildPayload(n, JOB_ID, { startFrameUrl: "https://media.test/latest.png" }, undefined, ctx(n)))
        .toThrow(expect.objectContaining({ code: "sequence_execution_required" }))
    })

    it("throws a clear image-required error for kling-3-omni with no image wired", () => {
      const n = gv("kling-3-omni")
      expect(() => buildPayload(n, JOB_ID, {}, undefined, ctx(n)))
        .toThrow(/kling-3-omni requires an input image/)
    })

    it("reference images alone do not satisfy the start-frame requirement", () => {
      const n = gv("kling-3-omni")
      const inputs: ResolvedInputs = {
        referenceImageUrls: ["https://cdn.example/ref-1.png"],
      }
      expect(() => buildPayload(n, JOB_ID, inputs, undefined, ctx(n)))
        .toThrow(/kling-3-omni requires an input image/)
    })

    for (const provider of ["vidu-q4", "happyhorse-ref2v"]) {
      it(`routes ${provider} with reference images and NO start frame to image-to-video, refs forwarded`, () => {
        // The provider runs from references alone (catalog `reference-to-video`),
        // so a references-only run is never refused as "image required".
        const n = gv(provider)
        const inputs: ResolvedInputs = { referenceImageUrls: ["https://cdn.example/ref-1.png", "https://cdn.example/ref-2.png"] }
        const result = buildPayload(n, JOB_ID, inputs, undefined, ctx(n))
        expect(result.jobName).toBe("image-to-video")
        expect(result.payload.provider).toBe(provider)
        expect(result.payload.imageUrl).toBeUndefined()
        expect(result.payload.referenceImageUrls).toEqual(["https://cdn.example/ref-1.png", "https://cdn.example/ref-2.png"])
      })

      it(`still refuses ${provider} with nothing wired`, () => {
        const n = gv(provider)
        expect(() => buildPayload(n, JOB_ID, {}, undefined, ctx(n))).toThrow(new RegExp(`${provider} requires an input image`))
      })
    }

    it("dispatches kling-3-omni to image-to-video when a start frame is wired (refs forwarded)", () => {
      const n = gv("kling-3-omni")
      const inputs: ResolvedInputs = {
        startFrameUrl: "https://cdn.example/start.png",
        referenceImageUrls: ["https://cdn.example/ref-1.png"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, ctx(n))
      expect(result.jobName).toBe("image-to-video")
      expect(result.payload.imageUrl).toBe("https://cdn.example/start.png")
      expect(result.payload.referenceImageUrls).toEqual(["https://cdn.example/ref-1.png"])
    })

    it("remaps happyhorse-i2v to its t2v twin instead of failing when run without an image", () => {
      const n = gv("happyhorse-i2v")
      const result = buildPayload(n, JOB_ID, {}, undefined, ctx(n))
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.provider).toBe("happyhorse")
    })

    it("routes Grok Imagine 1 with reference images and NO start frame to image-to-video, refs forwarded (#861)", () => {
      // The t2v twin (`grok`) has no image parameter at all, so refs wired
      // without a start frame used to be silently dropped on the t2v path.
      for (const stored of ["grok-i2v", "grok"]) {
        const n = gv(stored)
        const inputs: ResolvedInputs = {
          referenceImageUrls: ["https://cdn.example/ref-1.png", "https://cdn.example/ref-2.png"],
        }
        const result = buildPayload(n, JOB_ID, inputs, undefined, ctx(n))
        expect(result.jobName).toBe("image-to-video")
        expect(result.payload.provider).toBe("grok-i2v")
        expect(result.payload.imageUrl).toBeUndefined()
        expect(result.payload.referenceImageUrls).toEqual(["https://cdn.example/ref-1.png", "https://cdn.example/ref-2.png"])
        // Priced as the image run it is: at the 480p such a run renders when the
        // node names no size, never at a text run's 720p.
        expect(result.modelIdentifier).toBe("grok-i2v:6s:480p")
      }
    })

    it("keeps Grok Imagine 1 on the t2v path when nothing is wired", () => {
      const result = buildPayload(gv("grok-i2v"), JOB_ID, {}, undefined, ctx(gv("grok-i2v")))
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.provider).toBe("grok")
    })

    it("keeps gemini-omni-video on the t2v path with reference images forwarded", () => {
      const n = gv("gemini-omni-video")
      const inputs: ResolvedInputs = {
        referenceImageUrls: ["https://cdn.example/ref-1.png"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, ctx(n))
      expect(result.jobName).toBe("text-to-video")
      expect(result.payload.referenceImageUrls).toEqual(["https://cdn.example/ref-1.png"])
    })
  })
})

describe("payload-builder.gemini.test.ts", () => {
  /**
   * Gemini Omni family dispatch in the unified `generate-video` payload-builder case.
   *
   * Tests:
   * 1. A connected source video (referenceVideoUrls) routes through the
   *    image-to-video worker path (effectiveMode = "image-to-video") — for EVERY
   *    member of the family, not just the id the branch was written for.
   * 2. videoTrimStart / videoTrimEnd are threaded into the payload.
   */
  function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
    return { id, type, data }
  }

  function gv(provider: string, data: Record<string, unknown> = {}): SimpleNode {
    return node("gv-1", "generate-video", {
      provider,
      prompt: "edit this video to look cinematic",
      duration: 8,
      ...data,
    })
  }

  const JOB_ID = "job-gemini-1"

  describe("Gemini Omni Video dispatch in generate-video", () => {
    it("routes through image-to-video path when a reference video is connected", () => {
      const n = gv("gemini-omni-video")
      const inputs: ResolvedInputs = {
        referenceVideoUrls: ["https://cdn.example/source.mp4"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.jobName).toBe("image-to-video")
    })

    it("threads videoTrimStart and videoTrimEnd into the payload", () => {
      const n = gv("gemini-omni-video", { videoTrimStart: 1, videoTrimEnd: 9 })
      const inputs: ResolvedInputs = {
        referenceVideoUrls: ["https://cdn.example/source.mp4"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.payload.videoTrimStart).toBe(1)
      expect(result.payload.videoTrimEnd).toBe(9)
    })

    it("uses text-to-video path when no reference video is connected (normal T2V)", () => {
      const n = gv("gemini-omni-video")
      const inputs: ResolvedInputs = {}
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.jobName).toBe("text-to-video")
      // No trim fields on the node → absent in payload
      expect(result.payload.videoTrimStart).toBeUndefined()
      expect(result.payload.videoTrimEnd).toBeUndefined()
    })

    it("non-gemini provider with video ref uses text-to-video path (no effectiveMode override)", () => {
      // e.g. kling with a referenceVideoUrl should NOT be forced to image-to-video
      // unless it also has a start frame — the effectiveMode only diverges for gemini.
      const n = gv("kling")
      const inputs: ResolvedInputs = {
        referenceVideoUrls: ["https://cdn.example/ref.mp4"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      // No startFrame → mode = text-to-video, effectiveMode stays text-to-video
      expect(result.jobName).toBe("text-to-video")
    })

    it("routes gemini-omni-flash through the same V2V path (family predicate, not a literal)", () => {
      // The V2V swap is keyed off isGeminiOmniProvider, so a new Omni SKU
      // inherits it. A literal `=== "gemini-omni-video"` here would enqueue the
      // t2v handler for flash and build the credit identifier with nodeType
      // "text-to-video" instead of the i2v-category :vref row.
      const n = gv("gemini-omni-flash")
      const inputs: ResolvedInputs = {
        referenceVideoUrls: ["https://cdn.example/source.mp4"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.jobName).toBe("image-to-video")
      expect(result.modelIdentifier).toBe("gemini-omni-flash:vref")
    })

    it("gemini-omni-flash with no source video stays on the t2v path", () => {
      const n = gv("gemini-omni-flash")
      const result = buildPayload(n, JOB_ID, {}, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.jobName).toBe("text-to-video")
      expect(result.modelIdentifier).toBe("gemini-omni-flash:8")
    })

    it("includes referenceVideoUrls in the payload", () => {
      const n = gv("gemini-omni-video")
      const inputs: ResolvedInputs = {
        referenceVideoUrls: ["https://cdn.example/source.mp4"],
      }
      const result = buildPayload(n, JOB_ID, inputs, undefined, { nodes: [n], edges: [], nodeStates: {} })
      expect(result.payload.referenceVideoUrls).toEqual(["https://cdn.example/source.mp4"])
    })
  })
})

describe("payload-builder.wan3.test.ts", () => {
  /**
   * Wan 3.0 / Wan 3.0 Prime UI-default fills in the payload builder.
   *
   * The Wan config panel RENDERS `adaptive` + 720p defaults without persisting
   * them to node data, so an untouched node submits aspectRatio / resolution
   * undefined. The builder fills them so the enqueued job row (and the
   * /v1/jobs echo) states what actually renders.
   *
   * The load-bearing assertion is the RESOLUTION: Wan's catalog `resolutions`
   * are ascending (`["480p","720p","1080p"]`), so an `opts[0]` / `resolutions[0]`
   * fill would write 480p — while `runWan3` renders 720P and the credit
   * identifier bills the 720p tier. The fill must therefore come from
   * PRICING_DEFAULT_RESOLUTION, the same declaration billing reads.
   */
  const JOB_ID = "job-wan3-1"
  const WAN = ["wan-3", "wan-3-prime"] as const

  function n(type: string, provider: string, data: Record<string, unknown> = {}): SimpleNode {
    return { id: "wan-1", type, data: { provider, prompt: "a slow dolly across a rainy street", ...data } }
  }

  function build(node: SimpleNode, inputs: ResolvedInputs = {}) {
    return buildPayload(node, JOB_ID, inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
  }

  describe("Wan 3.0 payload-builder defaults", () => {
    it("the catalog list is ascending, so index 0 is NOT the billed default", () => {
      // Guards the reason this fill exists at all: if someone ever reorders the
      // catalog to smuggle the default in via position, this fails loudly rather
      // than the fill silently agreeing with a wrong number.
      for (const p of WAN) {
        expect(MODEL_CATALOG[p]?.resolutions?.[0], p).toBe("480p")
        expect(PRICING_DEFAULT_RESOLUTION[p], p).toBe("720p")
      }
    })

    for (const p of WAN) {
      it(`${p}: generate-video fills adaptive + the DECLARED 720p default`, () => {
        const r = build(n("generate-video", p))
        expect(r.payload.aspectRatio).toBe("adaptive")
        expect(r.payload.resolution).toBe("720p")
      })

      it(`${p}: the filled resolution is the tier the reservation bills`, () => {
        const r = build(n("generate-video", p))
        // Same composite whether the request states 720p or omits it entirely —
        // render == billed for an intent-less run.
        expect(r.modelIdentifier).toBe(
          buildVideoCreditModelIdentifier(p, undefined, undefined, "text-to-video", undefined, undefined, undefined),
        )
        expect(r.modelIdentifier).toContain(":720p")
      })

      it(`${p}: an explicit node value always wins over the fill`, () => {
        const r = build(n("generate-video", p, { aspectRatio: "9:16", resolution: "1080p", duration: 8 }))
        expect(r.payload.aspectRatio).toBe("9:16")
        expect(r.payload.resolution).toBe("1080p")
      })

      it(`${p}: the legacy standalone t2v / i2v nodes fill the same values`, () => {
        const t2v = build(n("text-to-video", p))
        expect(t2v.payload.aspectRatio).toBe("adaptive")
        expect(t2v.payload.resolution).toBe("720p")

        const i2v = build(n("image-to-video", p), { imageUrl: "https://cdn.example/first.png" })
        expect(i2v.payload.aspectRatio).toBe("adaptive")
        expect(i2v.payload.resolution).toBe("720p")
      })
    }

    it("providers with no declared default keep their historical fill", () => {
      // seedance-2 has no PRICING_DEFAULT_RESOLUTION row, so it must still get
      // its first catalog tier — the wan branch cannot reprice anything live.
      const r = build(n("generate-video", "seedance-2"))
      expect(r.payload.aspectRatio).toBe("adaptive")
      expect(r.payload.resolution).toBe(MODEL_CATALOG["seedance-2"]?.resolutions?.[0])
      // ...and a provider outside both families gets no fill at all.
      const kling = build(n("generate-video", "kling"))
      expect(kling.payload.aspectRatio).toBeUndefined()
      expect(kling.payload.resolution).toBeUndefined()
    })
  })
})

describe("payload-builder.vidu-q4.test.ts", () => {
  /**
   * Vidu Q4 in the DAG payload builder.
   *
   * - Its catalog `resolutions` are ascending (540p first) while it renders and
   *   bills 720p by default, so an untouched node must be filled with the
   *   DECLARED 720p default and 5s — never index 0.
   * - It has no text-to-video mode: a run with nothing wired fails with the
   *   image-required message before any jobs row exists.
   * - Its reference endpoint needs a prompt and an image: an empty prompt (or
   *   reference audio with no image) is refused HERE, before the reservation,
   *   rather than by the provider after it.
   */
  const JOB_ID = "job-vidu-1"
  const START = "https://cdn.example/start.png"

  function n(type: string, data: Record<string, unknown> = {}): SimpleNode {
    return { id: "vidu-1", type, data: { provider: "vidu-q4", prompt: "the astronaut waves", ...data } }
  }

  function build(node: SimpleNode, inputs: ResolvedInputs = {}) {
    return buildPayload(node, JOB_ID, inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
  }

  describe("Vidu Q4 payload-builder", () => {
    it("generate-video with a start frame runs image-to-video at the declared 5s / 720p defaults", () => {
      const r = build(n("generate-video"), { startFrameUrl: START })
      expect(r.jobName).toBe("image-to-video")
      expect(r.payload.provider).toBe("vidu-q4")
      expect(r.payload.resolution).toBe("720p")
      expect(r.modelIdentifier).toBe("vidu-q4:5s:720p")
      expect(r.modelIdentifier).toBe(buildVideoCreditModelIdentifier("vidu-q4", undefined, undefined, "image-to-video"))
    })

    it("an explicit node value wins, and an uppercase 4K bills the 4k row", () => {
      const r = build(n("generate-video", { resolution: "4K", duration: 12 }), { startFrameUrl: START })
      expect(r.payload.resolution).toBe("4k")
      expect(r.modelIdentifier).toBe("vidu-q4:12s:4k")
    })

    it("a start frame plus references stays one job on the same ladder (no -ref dimension)", () => {
      const r = build(n("generate-video", { resolution: "1080p", duration: 6 }), {
        startFrameUrl: START,
        referenceImageUrls: ["https://cdn.example/r1.png"],
        referenceAudioUrls: ["https://cdn.example/voice.mp3"],
      })
      expect(r.jobName).toBe("image-to-video")
      expect(r.payload.imageUrl).toBe(START)
      expect(r.payload.referenceImageUrls).toEqual(["https://cdn.example/r1.png"])
      expect(r.payload.referenceAudioUrls).toEqual(["https://cdn.example/voice.mp3"])
      expect(r.modelIdentifier).toBe("vidu-q4:6s:1080p")
    })

    it("nothing wired is the image-required refusal (no text-to-video mode)", () => {
      expect(() => build(n("generate-video"))).toThrow(/image|frame/i)
    })

    it("references with an EMPTY prompt are refused before any job exists", () => {
      expect(() =>
        build(n("generate-video", { prompt: "" }), {
          startFrameUrl: START,
          referenceImageUrls: ["https://cdn.example/r1.png"],
        }),
      ).toThrow(/needs a prompt/)
    })

    it("a frame-only run with an empty prompt is legal (the prompt is optional there)", () => {
      const r = build(n("generate-video", { prompt: "" }), { startFrameUrl: START })
      expect(r.jobName).toBe("image-to-video")
    })

    it("reference audio with no image anywhere is refused", () => {
      expect(() =>
        build(n("image-to-video"), { referenceAudioUrls: ["https://cdn.example/voice.mp3"] }),
      ).toThrow(/needs a start frame or at least one reference image/)
    })
  })
})

describe("payload-builder.kling-4.test.ts", () => {
  /**
   * Kling 4.0 in the DAG payload builder — the workflow run must send what the
   * single-node run sends (execute-node.ts):
   *   - Keyframes takes an end frame alone; only the image-to-video lane carries
   *     one, so any wired frame picks that lane (a text-to-video job would drop
   *     the end frame silently).
   *   - Keyframes refuses more frames than its duration allows, before any job.
   *   - Kling 4.0 sends a wired character as a named subject (characterReferences),
   *     its portrait first, and never promotes it into a start frame.
   */
  const JOB_ID = "job-kling4-1"
  const END = "https://cdn.example/end.png"
  const MID = (i: number) => `https://cdn.example/mid${i}.png`

  function n(provider: string, data: Record<string, unknown> = {}): SimpleNode {
    return { id: "k4-1", type: "generate-video", data: { provider, prompt: "she walks out", ...data } }
  }
  function build(node: SimpleNode, inputs: ResolvedInputs = {}, extra: { nodes?: SimpleNode[]; edges?: SimpleEdge[] } = {}) {
    return buildPayload(node, JOB_ID, inputs, undefined, { nodes: [node, ...(extra.nodes ?? [])], edges: extra.edges ?? [], nodeStates: {} })
  }

  it("Keyframes with only an end frame runs image-to-video and keeps it as the END frame", () => {
    const r = build(n("kling-4-keyframes"), { endFrameUrl: END })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.endFrameUrl).toBe(END)
    expect(r.payload.imageUrl).toBeUndefined()
    expect(r.modelIdentifier).toBe("kling-4-keyframes:5s:720p")
  })

  it("Gemini Omni Flash 1.2 keeps a lone end frame as the END frame", () => {
    const r = build(n("gemini-omni-flash-1-2"), { endFrameUrl: END })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.endFrameUrl).toBe(END)
    expect(r.payload.imageUrl).toBeUndefined()
  })

  it("Keyframes with in-between frames and an end frame (no start) keeps both", () => {
    const r = build(n("kling-4-keyframes"), { endFrameUrl: END, referenceImageUrls: [MID(1), MID(2)], imageReferenceHandleUrls: [MID(1), MID(2)] })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.endFrameUrl).toBe(END)
    expect(r.payload.referenceImageUrls).toEqual([MID(1), MID(2)])
  })

  it("Keyframes over its frame cap is refused before any job exists", () => {
    expect(() =>
      build(n("kling-4-keyframes", { duration: 3 }), { startFrameUrl: MID(0), endFrameUrl: END, referenceImageUrls: [MID(1), MID(2), MID(3)], imageReferenceHandleUrls: [MID(1), MID(2), MID(3)] }),
    ).toThrow(/at most 4 frames in all/)
  })

  it("Kling 4.0 with nothing wired is text-to-video at the 5s / 720p defaults", () => {
    const r = build(n("kling-4"))
    expect(r.jobName).toBe("text-to-video")
    expect(r.payload.resolution).toBe("720p")
    expect(r.modelIdentifier).toBe("kling-4:5s:720p")
  })

  it("a reference video bills the -ref rate", () => {
    const r = build(n("kling-4", { duration: 10 }), { referenceVideoUrls: ["https://cdn.example/v.mp4"] })
    expect(r.modelIdentifier).toBe("kling-4:10s:720p-ref")
  })

  it("4K renders and is priced as 4K, on both lanes and the -ref rate", () => {
    expect(build(n("kling-4", { resolution: "4k" })).modelIdentifier).toBe("kling-4:5s:4k")
    expect(build(n("kling-4-keyframes", { resolution: "4k" }), { endFrameUrl: END }).modelIdentifier).toBe("kling-4-keyframes:5s:4k")
    expect(build(n("kling-4", { resolution: "4k", duration: 8 }), { referenceVideoUrls: ["https://cdn.example/v.mp4"] }).modelIdentifier).toBe("kling-4:8s:4k-ref")
  })

  it("HDR rides the payload only on an HDR run, so the hold prices its add-on and the runner sends it", () => {
    const hdr = build(n("kling-4", { resolution: "1080p", dynamicRange: "hdr" }))
    expect(hdr.payload.dynamicRange).toBe("hdr")
    // The clip's own id is unchanged: the add-on is its own line (node-executor).
    expect(hdr.modelIdentifier).toBe("kling-4:5s:1080p")
    expect(build(n("kling-4", { resolution: "1080p", dynamicRange: "sdr" })).payload).not.toHaveProperty("dynamicRange")
    // Flash has no HDR: the stored value is not sent.
    expect(build(n("kling-4-flash", { dynamicRange: "hdr" })).payload).not.toHaveProperty("dynamicRange")
  })

  it("HDR at 720p (or no size: 720p) is refused before any job exists", () => {
    expect(() => build(n("kling-4", { resolution: "720p", dynamicRange: "hdr" }))).toThrow(/renders HDR at 1080p or 4k only, not 720p.*Nothing was charged/)
    expect(() => build(n("kling-4-keyframes", { dynamicRange: "hdr" }), { endFrameUrl: END })).toThrow(/not 720p/)
  })

  it("a wired Character becomes a named subject, portrait first, and never the start frame", () => {
    const character: SimpleNode = {
      id: "char-1",
      type: "character",
      data: {
        characterName: "Maya",
        defaultAssetUrl: "https://cdn.example/maya.png",
        canonicalDescription: "Short silver hair",
        expressions: [{ name: "smile", url: "https://cdn.example/maya-smile.png" }],
      },
    }
    const r = build(n("kling-4", { keepOriginalSound: true }), {}, {
      nodes: [character],
      edges: [{ id: "char-1->k4-1", source: "char-1", target: "k4-1", sourceHandle: "characterRef", targetHandle: "assets" }],
    })
    expect(r.payload.imageUrl).toBeUndefined()
    expect(r.payload.characterReferences).toEqual([
      { imageUrl: "https://cdn.example/maya.png", extraImageUrls: ["https://cdn.example/maya-smile.png"], description: "Short silver hair", name: "Maya" },
    ])
    expect(r.payload.keepOriginalSound).toBe(true)
  })

  /**
   * Kling 4.0 Flash: the workflow run hands the worker BOTH the wired
   * characters and the reference audio — the provider runner binds clip N to
   * character N's voice (kie/kling4.ts), so neither may be lost on the way.
   */
  it("Kling 4.0 Flash sends a wired Character and the reference audio together, at 720p", () => {
    const character: SimpleNode = {
      id: "char-1",
      type: "character",
      data: {
        characterName: "Maya",
        defaultAssetUrl: "https://cdn.example/maya.png",
        canonicalDescription: "Short silver hair",
        expressions: [{ name: "smile", url: "https://cdn.example/maya-smile.png" }],
      },
    }
    const r = build(n("kling-4-flash", { resolution: "1080p" }), { referenceAudioUrls: ["https://cdn.example/voice.mp3"] }, {
      nodes: [character],
      edges: [{ id: "char-1->k4-1", source: "char-1", target: "k4-1", sourceHandle: "characterRef", targetHandle: "assets" }],
    })
    expect(r.payload.provider).toBe("kling-4-flash")
    expect(r.payload.imageUrl).toBeUndefined()
    expect(r.payload.characterReferences).toEqual([
      { imageUrl: "https://cdn.example/maya.png", extraImageUrls: ["https://cdn.example/maya-smile.png"], description: "Short silver hair", name: "Maya" },
    ])
    expect(r.payload.referenceAudioUrls).toEqual(["https://cdn.example/voice.mp3"])
    expect(r.modelIdentifier).toBe("kling-4-flash:5s:720p")
  })

  it("Kling 4.0 Flash takes a start frame alone image-to-video; a reference video bills its -ref rate", () => {
    const start = build(n("kling-4-flash"), { startFrameUrl: MID(0) })
    expect(start.jobName).toBe("image-to-video")
    expect(start.payload.imageUrl).toBe(MID(0))
    expect(start.modelIdentifier).toBe("kling-4-flash:5s:720p")
    expect(build(n("kling-4-flash", { duration: 12 }), { referenceVideoUrls: ["https://cdn.example/v.mp4"] }).modelIdentifier)
      .toBe("kling-4-flash:12s:720p-ref")
  })

  it("an unnamed Character node (no characterName, the default label) is kept as Character 1, in wiring order", () => {
    // What a Character node looks like before anyone types a name: the
    // factory data's empty characterName and its default label. It is named
    // as the editor's Run names it (wiredCharacterNames), never "Character Asset".
    const unnamed: SimpleNode = {
      id: "char-u",
      type: "character",
      data: { label: "Character Asset", characterName: "", defaultAssetUrl: "https://cdn.example/anon.png", expressions: [{ name: "smile", url: "https://cdn.example/anon-smile.png" }] },
    }
    const named: SimpleNode = {
      id: "char-1",
      type: "character",
      data: { characterName: "Maya", defaultAssetUrl: "https://cdn.example/maya.png", expressions: [{ name: "smile", url: "https://cdn.example/maya-smile.png" }] },
    }
    for (const provider of ["kling-4", "kling-4-flash"]) {
      const r = build(n(provider), { referenceAudioUrls: ["https://cdn.example/a1.mp3", "https://cdn.example/a2.mp3"] }, {
        nodes: [unnamed, named],
        edges: [
          { id: "u->k4-1", source: "char-u", target: "k4-1", sourceHandle: "characterRef", targetHandle: "assets" },
          { id: "m->k4-1", source: "char-1", target: "k4-1", sourceHandle: "characterRef", targetHandle: "assets" },
        ],
      })
      // Both characters, in wiring order — so voice clip 1 stays the unnamed one's.
      expect((r.payload.characterReferences as Array<{ name: string; imageUrl: string }>).map((c) => [c.name, c.imageUrl]), provider).toEqual([
        ["Character 1", "https://cdn.example/anon.png"],
        ["Maya", "https://cdn.example/maya.png"],
      ])
    }
  })

  it("Kling 4.0 Flash takes no end frame: a lone one becomes the start frame, as on every model without one", () => {
    const r = build(n("kling-4-flash"), { endFrameUrl: END })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.imageUrl).toBe(END)
    expect(r.payload.endFrameUrl).toBeUndefined()
  })
})

describe("payload-builder.grok-video-15.test.ts", () => {
  /**
   * Hand-built inputs here carry the in-between frames twice, as the input
   * resolver does when they are wired into Image References:
   * `referenceImageUrls` and `imageReferenceHandleUrls` (the part of it a
   * keyframes model takes; keyframes-frames-resolved.test.ts runs the real
   * resolver).
   *
   * Grok Imagine Video 1.5 in the DAG payload builder: the start, end and
   * in-between frames reach the worker as the editor sends them; a lone end
   * frame becomes the start frame (the platform's rule for a model that needs
   * its start image), and in-between frames alone are refused before any job.
   */
  const JOB_ID = "job-grok15-1"
  const START = "https://cdn.example/start.png"
  const END = "https://cdn.example/end.png"
  const MID = (i: number) => `https://cdn.example/mid${i}.png`

  function n(data: Record<string, unknown> = {}): SimpleNode {
    return { id: "g15-1", type: "generate-video", data: { provider: "grok-imagine-video-1.5", prompt: "she walks out", ...data } }
  }
  function build(node: SimpleNode, inputs: ResolvedInputs = {}) {
    return buildPayload(node, JOB_ID, inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
  }

  it("start + end + in-between frames run image-to-video, at the 8s / 480p defaults", () => {
    const r = build(n(), { startFrameUrl: START, endFrameUrl: END, referenceImageUrls: [MID(1), MID(2)], imageReferenceHandleUrls: [MID(1), MID(2)] })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.imageUrl).toBe(START)
    expect(r.payload.endFrameUrl).toBe(END)
    expect(r.payload.referenceImageUrls).toEqual([MID(1), MID(2)])
    expect(r.modelIdentifier).toBe("grok-imagine-video-1.5:8s:480p")
  })

  it("more in-between frames than the clip takes are left to the runner to trim, never refused", () => {
    const r = build(n({ duration: 3 }), { startFrameUrl: START, referenceImageUrls: [MID(1), MID(2), MID(3), MID(4)], imageReferenceHandleUrls: [MID(1), MID(2), MID(3), MID(4)] })
    expect(r.payload.referenceImageUrls).toHaveLength(4)
    expect(r.modelIdentifier).toBe("grok-imagine-video-1.5:3s:480p")
  })

  it("a lone end frame becomes the start frame, as on every model that needs its start image", () => {
    const r = build(n(), { endFrameUrl: END })
    expect(r.jobName).toBe("image-to-video")
    expect(r.payload.imageUrl).toBe(END)
    expect(r.payload.endFrameUrl).toBeUndefined()
  })

  it("in-between frames alone are refused before any job exists", () => {
    expect(() => build(n(), { referenceImageUrls: [MID(1)], imageReferenceHandleUrls: [MID(1)] })).toThrow(/grok-imagine-video-1\.5 requires an input image/)
  })

  it("1080p bills its own row", () => {
    expect(build(n({ resolution: "1080p", duration: 15 }), { startFrameUrl: START }).modelIdentifier).toBe("grok-imagine-video-1.5:15s:1080p")
  })

  it("a node with no resolution set is sent and billed 480p, the tier it renders", () => {
    const r = build(n({ duration: 4 }), { startFrameUrl: START })
    expect(r.payload.resolution).toBe("480p")
    expect(r.modelIdentifier).toBe("grok-imagine-video-1.5:4s:480p")
  })
})

describe("payload-builder: a legacy Image to Video node keeps wired assets out of a keyframes model's frames", () => {
  /**
   * The legacy `image-to-video` case merges mentioned and wired-entity images
   * into the reference list. On a keyframes model (Kling 4.0 Keyframes, Grok
   * Imagine Video 1.5) that list is the in-between FRAMES, so a wired Location's
   * picture must not join it — nor fill the start frame — exactly as on the
   * generate-video case and the editor's run (execute-node.ts).
   */
  const START = "https://cdn.example/start.png"
  const MID = "https://cdn.example/mid.png"
  const LOCATION_IMAGE = "https://cdn.example/old-library.png"
  const location: SimpleNode = {
    id: "loc-1",
    type: "location",
    data: { label: "Old Library", locationName: "Old Library", sourceImageUrl: LOCATION_IMAGE, canonicalDescription: "A dim Victorian library" },
  }
  function build(provider: string, inputs: ResolvedInputs) {
    const node: SimpleNode = { id: "i2v-1", type: "image-to-video", data: { provider, prompt: "she walks to the window" } }
    return buildPayload(node, "job-legacy-1", inputs, undefined, {
      nodes: [node, location],
      edges: [{ id: "loc-1->i2v-1", source: "loc-1", target: "i2v-1", sourceHandle: "locationRef", targetHandle: "assets" }],
      nodeStates: {},
    })
  }
  const carries = (r: ReturnType<typeof build>, url: string) =>
    r.payload.imageUrl === url || ((r.payload.referenceImageUrls as string[] | undefined) ?? []).includes(url)

  it("a reference-image model still takes the wired Location's picture (the guard is keyframes-only)", () => {
    expect(carries(build("grok-i2v", { startFrameUrl: START }), LOCATION_IMAGE)).toBe(true)
  })

  for (const provider of ["grok-imagine-video-1.5", "kling-4-keyframes"]) {
    it(`${provider}: the wired Location's picture becomes neither an in-between frame nor the start frame`, () => {
      const r = build(provider, { startFrameUrl: START, referenceImageUrls: [MID], imageReferenceHandleUrls: [MID] })
      expect(r.payload.imageUrl).toBe(START)
      expect(r.payload.referenceImageUrls).toEqual([MID])
      expect(carries(r, LOCATION_IMAGE)).toBe(false)
      const noStart = build(provider, { referenceImageUrls: [MID], imageReferenceHandleUrls: [MID] })
      expect(noStart.payload.imageUrl).toBeUndefined()
      expect(carries(noStart, LOCATION_IMAGE)).toBe(false)
    })
  }
})

describe("payload-builder: a wired Style node's wording follows the consumer's surface", () => {
  // A Style node wired into a VIDEO consumer injects its video wording
  // (`getStyleVideoPromptHint`: every style authors one); wired into a still
  // it keeps the image wording (`promptHint`).
  function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
    return { id, type, data }
  }
  function edge(source: string, target: string, targetHandle: string): SimpleEdge {
    return { id: `${source}->${target}`, source, target, sourceHandle: null, targetHandle }
  }
  function promptFor(type: string, styleId: string, handle: string, data: Record<string, unknown> = {}): string {
    const style = node("style-1", "style", { style: styleId })
    const target = node("gen-1", type, { prompt: "a man walks", ...data })
    return buildPayload(target, "job-1", {}, undefined, {
      nodes: [style, target],
      edges: [edge("style-1", "gen-1", handle)],
      nodeStates: {},
    }).payload.prompt as string
  }

  it("video consumers inject Low Poly's video wording, never its image wording", () => {
    for (const type of ["generate-video", "text-to-video", "image-to-video"]) {
      const prompt = promptFor(type, "low-poly", "look", { provider: "seedance-2" })
      expect(prompt, type).toContain(getStyleVideoPromptHint("low-poly"))
      expect(prompt, type).not.toContain(getStylePromptHint("low-poly"))
    }
  })

  it("a still keeps Low Poly's image wording", () => {
    const prompt = promptFor("generate-image", "low-poly", "look", { provider: "nano-banana-pro" })
    expect(prompt).toContain(getStylePromptHint("low-poly"))
    expect(prompt).not.toContain(getStyleVideoPromptHint("low-poly"))
  })

  it("another style, Anime, injects its own video wording on video too", () => {
    const prompt = promptFor("generate-video", "anime", "look", { provider: "seedance-2" })
    expect(getStyleVideoPromptHint("anime")).not.toBe(getStylePromptHint("anime"))
    expect(prompt).toContain(getStyleVideoPromptHint("anime"))
    expect(prompt).not.toContain(getStylePromptHint("anime"))
  })
})

describe("payload-builder: a named 4K frame on a model that does not list it (decided 2026-12-19)", () => {
  /**
   * UHD and DCI name HappyWan Prime's 4K frames. On any other model the
   * workflow run refuses them before the job is reserved (the builder throws,
   * node-executor drops the placeholder row), with the routes' sentence —
   * never moved to another ratio, never sent.
   */
  function build(type: string, provider: string, data: Record<string, unknown> = {}, inputs: ResolvedInputs = {}) {
    const node: SimpleNode = { id: "frame-1", type, data: { provider, prompt: "a slow dolly across a rainy street", ...data } }
    return buildPayload(node, "job-frame-1", inputs, undefined, { nodes: [node], edges: [], nodeStates: {} })
  }

  it("Generate Video: Kling 4.0 with UHD, and a model with no ratio list (Hailuo 2.3) with DCI, are refused", () => {
    expect(() => build("generate-video", "kling-4", { aspectRatio: "UHD" })).toThrow(/Kling 4\.0 does not render the UHD frame.*Nothing was charged/)
    expect(() => build("generate-video", "hailuo-2.3", { aspectRatio: "DCI" }, { startFrameUrl: "https://cdn.example/start.png" })).toThrow(/does not render the DCI frame.*Leave the aspect ratio out/)
  })

  it("the legacy Text to Video and Image to Video nodes refuse it the same way", () => {
    expect(() => build("text-to-video", "kling-4", { aspectRatio: "DCI" })).toThrow(/does not render the DCI frame/)
    expect(() => build("image-to-video", "hailuo-2.3", { aspectRatio: "UHD" }, { startFrameUrl: "https://cdn.example/start.png" })).toThrow(/does not render the UHD frame/)
  })

  it("HappyWan Prime keeps its own frame at 4K, and a W:H ratio elsewhere is not refused", () => {
    expect(build("generate-video", "happywan-prime", { aspectRatio: "UHD", resolution: "4k" }).payload.aspectRatio).toBe("UHD")
    expect(() => build("generate-video", "kling-4", { aspectRatio: "16:9" })).not.toThrow()
  })
})

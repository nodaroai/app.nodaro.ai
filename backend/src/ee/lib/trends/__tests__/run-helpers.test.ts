/**
 * `followPreviewMasking` decides from the body it was given (what is sent),
 * never from a separate flag a caller could pass out of step with it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const from = vi.fn()
vi.mock("../../../../lib/supabase.js", () => ({ supabase: { from: (...a: unknown[]) => from(...a) } }))

import {
  engineSupports,
  followPreviewMasking,
  fullQualityEligible,
  mayHaveFullQuality,
  runEngineOf,
  toTrendRun,
  TREND_RUN_UNCHANGED_MESSAGE,
  unchangedOf,
  withPreparedPreview,
  withoutUnsupportedFields,
  withoutUnsupportedPulseAudio,
  withoutUnsupportedPrismReferenceAudio,
  withoutUnsupportedStoredMask,
  type RunJobRow,
} from "../run-helpers.js"
import { _resetPluginSupportsForTests, setPluginSupports } from "../../../../lib/private-plugins/supports-registry.js"
import { PREVIEW_CLIP_RECIPE } from "../preview-clip.js"
import { composeTrendRun, type ComposedTrendRun } from "../compose.js"
import { faceMaskSettingsKey } from "../face-mask.js"
import type { TrendFaceMask, TrendPreviewClip, TrendVersionData } from "../types.js"
import type { RunCredits } from "../../../../lib/job-credit-status.js"

const PREVIEW_JOB = "0b7d4b8e-3f1e-4c55-9d1a-6f2c1e9a7b10"

function composed(preview: boolean): ComposedTrendRun {
  return {
    body: {
      videoUrl: "https://cdn.example/clip.mp4",
      roles: [],
      references: [],
      faceMasking: { mode: "auto" },
      preview,
      previewStart: 0,
      resolution: "480p",
      draft: true,
      trendRun: { display: { trend: { id: "t", slug: "s", version: 1, name: "N" }, example: 1, slots: [] } },
    },
    display: { trend: { id: "t", slug: "s", version: 1, name: "N" }, example: 1, slots: [] },
    needs: { roleKinds: new Set(), fixedReferences: false, faceMasking: true, faceMaskTarget: "head", faceMaskSource: "faces", storedFaceMask: false, trendPrePrompt: false, engine: "seedance-2-5" },
    maskingZoneLeftOut: true,
  } as ComposedTrendRun
}

describe("followPreviewMasking", () => {
  beforeEach(() => from.mockReset())

  it("reads no job, and keeps auto, when the body it sends is a preview", async () => {
    const c = composed(true)
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(from).not.toHaveBeenCalled()
    expect(c.body.faceMasking).toEqual({ mode: "auto" })
  })
})

describe("the stored face mask on the wire", () => {
  beforeEach(() => {
    from.mockReset()
    _resetPluginSupportsForTests()
  })

  const STORED = { url: "https://cdn.example/trends/t/mask.mp4", frames: 360 }
  const withStored = (masking: Record<string, unknown>) => {
    const c = composed(false)
    c.body.faceMasking = masking as never
    c.body.storedFaceMask = { ...STORED }
    return c
  }
  /** A completed masked preview of trend "t" by "u", masked with `fill` and `zone`. */
  function previewJob(stored: Record<string, unknown>, output: Record<string, unknown> = { faceMasking: { applied: true } }) {
    const row = {
      id: PREVIEW_JOB,
      user_id: "u",
      status: "completed",
      input_data: { type: "cast-swap", preview: true, trend: { id: "t" }, __faceMasking: stored },
      output_data: output,
    }
    const chain = { select: () => chain, eq: () => chain, is: () => chain, maybeSingle: async () => ({ data: row, error: null }) }
    from.mockReturnValue(chain)
  }

  it("is kept for an engine that takes it, and dropped for one that does not", () => {
    setPluginSupports({ castSwap: { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: [], trendRun: true, storedFaceMask: true } })
    const kept = withStored({ mode: "always" })
    withoutUnsupportedStoredMask(kept)
    expect(kept.body.storedFaceMask).toEqual(STORED)

    setPluginSupports({ castSwap: { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: [], trendRun: true } })
    const dropped = withStored({ mode: "always" })
    withoutUnsupportedStoredMask(dropped)
    expect(dropped.body).not.toHaveProperty("storedFaceMask")
  })

  it("a full run that follows its masked preview keeps the stored mask (sent as always)", async () => {
    // The usual Auto trend: fill and zone left out; its preview stored the resolved ones.
    previewJob({ fill: "blur", zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 } })
    const c = withStored({ mode: "auto", zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 } })
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(c.body.faceMasking).toMatchObject({ mode: "always", fill: "blur" })
    expect(c.body.storedFaceMask).toEqual(STORED)
  })

  it("reads the preview's outcome from the completion's `privacy` (0.394.0+), else its old `faceMasking`", async () => {
    for (const output of [{ privacy: { applied: true } }, { privacy: { applied: true }, faceMasking: { applied: true } }, { faceMasking: { applied: true } }]) {
      previewJob({ fill: "blur" }, output)
      const c = withStored({ mode: "auto" })
      await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
      expect(c.body.faceMasking, JSON.stringify(output)).toMatchObject({ mode: "always" })
    }
    // `privacy` wins: a preview it says was not masked is not followed.
    previewJob({ fill: "blur" }, { privacy: { applied: false }, faceMasking: { applied: true } })
    const c = withStored({ mode: "auto" })
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(c.body.faceMasking).toMatchObject({ mode: "auto" })
  })

  it("a full run that follows its masked preview starts on the mask: always, its stored mask kept, not sent as a source-clip run", async () => {
    previewJob({ fill: "blur" })
    const c = withStored({ mode: "auto" })
    c.body.sourceClip = true
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(c.body.faceMasking).toMatchObject({ mode: "always" })
    expect(c.body.storedFaceMask).toEqual(STORED)
    expect("sourceClip" in c.body).toBe(false)
  })

  it("a preview that did not mask leaves a source-clip run's body as it is", async () => {
    previewJob({ fill: "blur" }, { privacy: { applied: false } })
    const c = withStored({ mode: "auto" })
    c.body.sourceClip = true
    const before = structuredClone(c.body)
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(c.body).toEqual(before)
    expect(c.body.sourceClip).toBe(true)
  })

  it("a full run that follows its masked preview keeps the trend's target", async () => {
    previewJob({ fill: "blur" })
    const c = withStored({ mode: "auto", target: "face" })
    await followPreviewMasking(c, { userId: "u", trendId: "t", previewJobId: PREVIEW_JOB })
    expect(c.body.faceMasking).toMatchObject({ mode: "always", target: "face" })
  })
})

describe("pulseAudio on the wire", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["720p" as const], trendRun: true }
  function pulse(): ComposedTrendRun {
    const c = composed(false)
    c.body.engine = "kling-4"
    c.body.pulseAudio = "generated"
    return c
  }

  it("is kept for an engine that declares castSwap.pulseAudio", () => {
    setPluginSupports({ castSwap: { ...BASE, pulseAudio: true } })
    const c = pulse()
    withoutUnsupportedFields(c)
    expect(c.body.pulseAudio).toBe("generated")
  })

  it("is dropped for an engine that does not (absent or false), so the body is today's", () => {
    for (const castSwap of [BASE, { ...BASE, pulseAudio: false }]) {
      setPluginSupports({ castSwap })
      const c = pulse()
      withoutUnsupportedPulseAudio(c)
      expect(c.body).not.toHaveProperty("pulseAudio")
      const d = pulse()
      withoutUnsupportedFields(d)
      expect(d.body).not.toHaveProperty("pulseAudio")
    }
  })

  it("adds nothing to a body without it", () => {
    setPluginSupports({ castSwap: { ...BASE, pulseAudio: true } })
    const c = composed(false)
    withoutUnsupportedPulseAudio(c)
    expect(c.body).not.toHaveProperty("pulseAudio")
  })
})

describe("prismReferenceAudio on the wire", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const], trendRun: true }
  const MIXED = { "720p": "none", "1080p": "voice" } as const
  // As composeTrendRun puts it on the body: the non-"full" resolutions.
  function prism(value: ComposedTrendRun["body"]["prismReferenceAudio"], over: Partial<ComposedTrendRun["body"]> = {}, preview = false): ComposedTrendRun {
    const c = composed(preview)
    Object.assign(c.body, over)
    c.body.prismReferenceAudio = value
    return c
  }

  it("is kept as the object (estimate and preview alike) for an engine that declares castSwap.prismReferenceAudioPerResolution", () => {
    for (const castSwap of [{ ...BASE, prismReferenceAudioPerResolution: true }, { ...BASE, prismReferenceAudio: true, prismReferenceAudioPerResolution: true }]) {
      setPluginSupports({ castSwap })
      for (const preview of [false, true]) {
        for (const over of [{}, { resolution: "720p" as const, draft: false }]) {
          const c = prism(MIXED, over, preview)
          withoutUnsupportedFields(c)
          expect(c.body.prismReferenceAudio).toEqual(MIXED)
        }
      }
    }
  })

  it("is the run's own resolution's mode for an engine that declares only castSwap.prismReferenceAudio, and dropped when that is the full audio", () => {
    setPluginSupports({ castSwap: { ...BASE, prismReferenceAudio: true } })
    // The 480p draft: 480p is the full audio here, so no key.
    const draft = prism(MIXED)
    withoutUnsupportedFields(draft)
    expect(draft.body).not.toHaveProperty("prismReferenceAudio")
    for (const [resolution, mode] of [["720p", "none"], ["1080p", "voice"]] as const) {
      const c = prism(MIXED, { resolution, draft: false })
      withoutUnsupportedFields(c)
      expect(c.body.prismReferenceAudio, resolution).toBe(mode)
    }
    // A draft is 480p, whatever else the body says.
    const voiceDraft = prism({ "480p": "voice" })
    withoutUnsupportedPrismReferenceAudio(voiceDraft)
    expect(voiceDraft.body.prismReferenceAudio).toBe("voice")
    // Shaping twice changes nothing.
    withoutUnsupportedPrismReferenceAudio(voiceDraft)
    expect(voiceDraft.body.prismReferenceAudio).toBe("voice")
  })

  it("is dropped for an engine that declares neither (absent or false), so the body is today's", () => {
    for (const castSwap of [BASE, { ...BASE, prismReferenceAudio: false, prismReferenceAudioPerResolution: false }]) {
      setPluginSupports({ castSwap })
      for (const value of [MIXED, { "480p": "voice" as const }]) {
        const c = prism(value)
        withoutUnsupportedPrismReferenceAudio(c)
        expect(c.body).not.toHaveProperty("prismReferenceAudio")
        const d = prism(value, { resolution: "720p", draft: false })
        withoutUnsupportedFields(d)
        expect(d.body).not.toHaveProperty("prismReferenceAudio")
      }
    }
  })

  it("a body read by the size delivered keeps the whole per-size object, keyed by the size the engine makes (the engine picks the row)", () => {
    setPluginSupports({ castSwap: { ...BASE, prismReferenceAudioPerResolution: true, prismReferenceAudioPitch: true, deliveredResolution: true, trendDeliveredResolution: true } })
    for (const resolution of ["720p", "1080p", "4k"] as const) {
      const c = prism(MIXED, { resolution, draft: false })
      c.body.trendRun = { ...c.body.trendRun, delivered: true }
      withoutUnsupportedFields(c)
      expect(c.body.prismReferenceAudio, resolution).toEqual({ "720p": { mode: "none" }, "1080p": { mode: "voice", semitones: 4 } })
    }
  })

  it("adds nothing to a body without it", () => {
    for (const castSwap of [{ ...BASE, prismReferenceAudio: true }, { ...BASE, prismReferenceAudioPerResolution: true }]) {
      setPluginSupports({ castSwap })
      const c = composed(false)
      withoutUnsupportedFields(c)
      expect(c.body).not.toHaveProperty("prismReferenceAudio")
    }
  })
})

describe("withPreparedPreview — the preview's prepared input clip on the wire", () => {
  it("a source-clip trend's preview still swaps in the clip and its cut of the mask, with sourceClip beside them", () => {
    setPluginSupports({ castSwap: { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: [], trendRun: true, storedFaceMask: true, preparedPreview: true } })
    const SOURCE = "https://cdn.example/source.mp4"
    const masked: TrendVersionData = {
      name: { en: "A place" },
      source: { videoUrl: SOURCE, durationSec: 12 },
      previewStart: 2,
      slots: [{ key: "place", kind: "location", label: { en: "Place" }, required: false, roleName: "the floor" }],
      references: [],
      examples: [],
      faceMasking: { mode: "always", threshold: 0.4 },
      noPersonSourceClip: true,
    }
    const faceMask: TrendFaceMask = {
      url: "https://cdn.example/mask.mp4",
      frames: 360,
      recipe: { core: "2026-10-25", plugin: "1" },
      settingsKey: faceMaskSettingsKey(masked)!,
      jobId: "fm-1",
      stats: { shots: 1, heldFrames: 0, coverage: 0.01, droppedRegions: 0 },
      approvedAt: "2026-10-25T10:00:00.000Z",
      approvedBy: "admin",
    }
    const previewClip: TrendPreviewClip = {
      videoUrl: "https://cdn.example/preview.mp4",
      durationSec: 5,
      width: 720,
      height: 1280,
      frames: 150,
      sha256: "b".repeat(64),
      sourceVideoUrl: SOURCE,
      startSec: 2,
      recipe: PREVIEW_CLIP_RECIPE,
      madeAt: "2026-10-27T10:00:00.000Z",
      faceMask: { url: "https://cdn.example/preview-mask.mp4", frames: 150, sha256: "c".repeat(64), sourceMaskUrl: faceMask.url },
    }
    const c = composeTrendRun({ id: "t", slug: "s", version: 1, data: { ...masked, faceMask, previewClip } }, { slots: {}, preview: true })
    withPreparedPreview(c)
    expect(c.body.videoUrl).toBe(previewClip.videoUrl)
    expect(c.body.preparedPreview).toBe(true)
    expect(c.body.storedFaceMask).toMatchObject({ url: previewClip.faceMask!.url, frames: 150 })
    expect(c.body.faceMasking?.mode).toBe("auto")
    expect(c.body.sourceClip).toBe(true)
  })

  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const], trendRun: true, faceMasking: true, storedFaceMask: true, storedFaceMaskRequired: true }
  const SOURCE = "https://cdn.example/clip.mp4"
  const MASK = { url: "https://cdn.example/trends/t/mask.mp4", frames: 360 }
  const CLIP: TrendPreviewClip = {
    videoUrl: "https://cdn.example/trends/t/preview.mp4",
    durationSec: 5,
    width: 720,
    height: 1280,
    frames: 150,
    sha256: "b".repeat(64),
    sourceVideoUrl: SOURCE,
    startSec: 2,
    recipe: PREVIEW_CLIP_RECIPE,
    madeAt: "2026-10-27T10:00:00.000Z",
  }
  const CLIP_MASK = { url: "https://cdn.example/trends/t/preview-mask.mp4", frames: 150, sha256: "c".repeat(64), sourceMaskUrl: MASK.url }
  const FULL_ASSET = { kind: "full" as const, sha256: "a".repeat(64), durationSec: 12 }

  /** A composed run as compose.ts hands it over: today's body, `sourceAsset` full, and the candidate when given. */
  function run(opts: { preview: boolean; clip?: TrendPreviewClip; mask?: { url: string; frames: number; required?: true } }): ComposedTrendRun {
    const c = composed(opts.preview)
    c.body.previewStart = 2
    c.body.sourceAsset = { ...FULL_ASSET }
    if (opts.mask) c.body.storedFaceMask = { ...opts.mask }
    if (opts.clip) c.preparedPreview = { clip: opts.clip }
    return c
  }
  const wire = (c: ComposedTrendRun) => JSON.parse(JSON.stringify(c.body)) as Record<string, unknown>

  it("an engine that does not declare it gets exactly today's body: no preparedPreview, no sourceAsset, the whole source from previewStart", () => {
    setPluginSupports({ castSwap: BASE })
    const c = run({ preview: true, clip: CLIP, mask: MASK })
    const before = wire(c)
    withPreparedPreview(c)
    const { sourceAsset: _s, ...todays } = before
    expect(wire(c)).toEqual(todays)
    expect(c.body.videoUrl).toBe(SOURCE)
    expect(c.body.previewStart).toBe(2)
    expect(c.body.storedFaceMask).toEqual(MASK)
    expect(c.body).not.toHaveProperty("preparedPreview")
    expect(c.body).not.toHaveProperty("sourceAsset")
    // A full run on such an engine likewise loses its sourceAsset and nothing else.
    const full = run({ preview: false })
    withPreparedPreview(full)
    expect(full.body).not.toHaveProperty("sourceAsset")
    expect(full.body.videoUrl).toBe(SOURCE)
  })

  it("an engine that declares it is sent the clip from 0, preparedPreview true, and sourceAsset naming the clip", () => {
    setPluginSupports({ castSwap: { ...BASE, preparedPreview: true } })
    const c = run({ preview: true, clip: CLIP })
    withPreparedPreview(c)
    expect(c.body.videoUrl).toBe(CLIP.videoUrl)
    expect(c.body.previewStart).toBe(0)
    expect(c.body.preview).toBe(true)
    expect(c.body.preparedPreview).toBe(true)
    expect(c.body.sourceAsset).toEqual({ kind: "preview", sha256: CLIP.sha256, startSec: 2, durationSec: 5, recipe: PREVIEW_CLIP_RECIPE })
    expect(c.body).not.toHaveProperty("storedFaceMask")
  })

  it("on such an engine a run without a candidate (a full run, no current clip) keeps today's body and its sourceAsset full", () => {
    setPluginSupports({ castSwap: { ...BASE, preparedPreview: true } })
    for (const c of [run({ preview: false }), run({ preview: true }), run({ preview: false, clip: CLIP })]) {
      withPreparedPreview(c)
      expect(c.body.videoUrl).toBe(SOURCE)
      expect(c.body.previewStart).toBe(2)
      expect(c.body).not.toHaveProperty("preparedPreview")
      expect(c.body.sourceAsset).toEqual(FULL_ASSET)
    }
  })

  it("swaps the stored face mask for the clip's own cut, keeping `required`", () => {
    setPluginSupports({ castSwap: { ...BASE, preparedPreview: true } })
    const plain = run({ preview: true, clip: { ...CLIP, faceMask: CLIP_MASK }, mask: MASK })
    withPreparedPreview(plain)
    expect(plain.body.storedFaceMask).toEqual({ url: CLIP_MASK.url, frames: 150 })
    expect(plain.body.preparedPreview).toBe(true)
    const required = run({ preview: true, clip: { ...CLIP, faceMask: CLIP_MASK }, mask: { ...MASK, required: true } })
    withPreparedPreview(required)
    expect(required.body.storedFaceMask).toEqual({ url: CLIP_MASK.url, frames: 150, required: true })
  })

  it("a run sent the whole-source mask on a clip with no mask cut keeps today's body (never a clip beside the wrong mask)", () => {
    setPluginSupports({ castSwap: { ...BASE, preparedPreview: true } })
    const c = run({ preview: true, clip: CLIP, mask: MASK })
    withPreparedPreview(c)
    expect(c.body.videoUrl).toBe(SOURCE)
    expect(c.body.previewStart).toBe(2)
    expect(c.body.storedFaceMask).toEqual(MASK)
    expect(c.body).not.toHaveProperty("preparedPreview")
    expect(c.body.sourceAsset).toEqual(FULL_ASSET)
  })

  it("a run whose mask the engine does not take sends the clip without a mask cut (withoutUnsupportedFields order)", () => {
    // Takes prepared previews but no stored mask: the mask goes first, then the clip rides with none.
    setPluginSupports({ castSwap: { ...BASE, storedFaceMask: false, storedFaceMaskRequired: false, preparedPreview: true } })
    const c = run({ preview: true, clip: { ...CLIP, faceMask: CLIP_MASK }, mask: MASK })
    withoutUnsupportedFields(c)
    expect(c.body).not.toHaveProperty("storedFaceMask")
    expect(c.body.videoUrl).toBe(CLIP.videoUrl)
    expect(c.body.preparedPreview).toBe(true)
  })

  it("the candidate itself is never on the wire", () => {
    setPluginSupports({ castSwap: { ...BASE, preparedPreview: true } })
    const c = run({ preview: true, clip: CLIP })
    withPreparedPreview(c)
    expect(JSON.stringify(c.body)).not.toContain("madeAt")
    expect(JSON.stringify(c.body)).not.toContain("sourceVideoUrl")
  })
})

describe("engineSupports — a trend with marks", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const], trendRun: true, faceMasking: true }
  it("runs only on an engine that takes the stored mask (else it would mask per run, covering the faces the marks leave out)", () => {
    const c = composed(false)
    c.needs.storedFaceMask = true
    setPluginSupports({ castSwap: BASE })
    expect(engineSupports(c)).toBe(false)
    // Taking a stored mask is not enough: an engine that strips `required` would mask per run.
    setPluginSupports({ castSwap: { ...BASE, storedFaceMask: true } })
    expect(engineSupports(c)).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, storedFaceMask: true, storedFaceMaskRequired: true } })
    expect(engineSupports(c)).toBe(true)
    c.needs.storedFaceMask = false
    setPluginSupports({ castSwap: BASE })
    expect(engineSupports(c)).toBe(true)
  })
})

describe("engineSupports — what the masks cover", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const], trendRun: true, faceMasking: true }
  const target = (t: "face" | "head") => {
    const c = composed(false)
    c.needs.faceMaskTarget = t
    return c
  }

  it("runs a head trend on any masking engine, declared or not", () => {
    setPluginSupports({ castSwap: BASE })
    expect(engineSupports(target("head"))).toBe(true)
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["face", "head"] } })
    expect(engineSupports(target("head"))).toBe(true)
  })

  it("holds back a face-only trend from an engine that does not declare it (it would strip the target and mask heads)", () => {
    setPluginSupports({ castSwap: BASE })
    expect(engineSupports(target("face"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["head"] } })
    expect(engineSupports(target("face"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["face", "head"] } })
    expect(engineSupports(target("face"))).toBe(true)
  })

  it("runs a trend that hides whole people (faces hidden) only on an engine whose `faceMaskHideTargets` names it", () => {
    const hide = (source: "faces" | null) => {
      const c = composed(false)
      c.needs.faceMaskTarget = "body"
      c.needs.faceMaskSource = source
      return c
    }
    // An engine from before the declaration lists "body" for keep people while refusing it with faces hidden.
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["face", "head", "body"] } })
    expect(engineSupports(hide("faces"))).toBe(false)
    expect(engineSupports(hide(null))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["face", "head", "body"], faceMaskHideTargets: ["face", "head"] } })
    expect(engineSupports(hide("faces"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, faceMaskTargets: ["face", "head", "body"], faceMaskHideTargets: ["face", "head", "body"] } })
    expect(engineSupports(hide("faces"))).toBe(true)
  })
})

/**
 * Video Remake's engine ids (renamed 2026-10-26): every path that reads what
 * a plugin advertises or records works on plugin 0.397.0's ids (the earlier
 * public ids beside the internal ones) AND on a plugin that names only the
 * new ids, before that plugin is ever pinned.
 */
const DECLARED = {
  "0.397.0": ["motion-pro", "motion-lite", "seedance-2-5", "kling-4"],
  "new ids only": ["nodaro-prism", "nodaro-pulse"],
} as const
/** What each generation records as a run's engine (a plugin with engine aliases records the public id). */
const RECORDED = {
  "0.397.0": { prism: "motion-pro", pulse: "motion-lite" },
  "new ids only": { prism: "nodaro-prism", pulse: "nodaro-pulse" },
} as const

describe.each(Object.keys(DECLARED) as (keyof typeof DECLARED)[])("Video Remake engine ids on a plugin that names %s", (gen) => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const, "720p" as const], trendRun: true, faceMasking: true }
  const onEngine = (engine: "seedance-2-5" | "kling-4", resolution: "480p" | "720p") => {
    const c = composed(false)
    c.needs.engine = engine
    c.body.resolution = resolution
    return c
  }

  it("runs a trend on either engine (engineSupports)", () => {
    setPluginSupports({ castSwap: { ...BASE, engines: DECLARED[gen], engineAliases: true } })
    expect(engineSupports(onEngine("seedance-2-5", "480p"))).toBe(true)
    expect(engineSupports(onEngine("kling-4", "720p"))).toBe(true)
  })

  it("reads a run's recorded engine, and its Full Quality eligibility, in that plugin's ids", () => {
    const { prism, pulse } = RECORDED[gen]
    expect(runEngineOf({ engine: prism })).toBe("seedance-2-5")
    expect(runEngineOf({ engine: pulse })).toBe("kling-4")
    // Full Quality finishes a Prism draft only: Pulse makes no drafts, at any resolution.
    expect(fullQualityEligible({ engine: prism, resolution: "480p", draft: true })).toBe(true)
    expect(fullQualityEligible({ engine: prism, resolution: "480p", draft: false })).toBe(false)
    expect(fullQualityEligible({ engine: prism, resolution: "720p" })).toBe(false)
    expect(fullQualityEligible({ engine: pulse, resolution: "720p" })).toBe(false)
    expect(fullQualityEligible({ engine: pulse, resolution: "1080p" })).toBe(false)
    // A Pulse 720p run made while Pulse had Full Quality still points at its try (history), but offers no new one.
    expect(mayHaveFullQuality({ engine: pulse, resolution: "720p" })).toBe(true)
    expect(mayHaveFullQuality({ engine: pulse, resolution: "1080p" })).toBe(false)
    expect(mayHaveFullQuality({ engine: prism, resolution: "480p", draft: true })).toBe(true)
    expect(mayHaveFullQuality({ engine: prism, resolution: "480p", draft: false })).toBe(false)
    expect(mayHaveFullQuality({ engine: pulse, resolution: "720p", fullQualityOf: "j-1" })).toBe(false)
  })

  it("a public failure names a refusal by its kind, and hides any kind it does not list (toTrendRun)", () => {
    const NO_RUN_CREDITS = new Map() as unknown as RunCredits
    const failed = (error_hint: unknown): RunJobRow => ({
      id: "j-1",
      status: "failed",
      progress: 25,
      input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-pulse", resolution: "720p" },
      output_data: {},
      error_message: "The video model declined this run as it is. Change the pictures or the settings.",
      error_hint: error_hint as RunJobRow["error_hint"],
      created_at: "2026-11-04T13:11:12.000Z",
      started_at: null,
      completed_at: "2026-11-04T13:12:39.000Z",
      usage_log_id: null,
    })
    expect(toTrendRun(failed({ kind: "request-refused" }), undefined, NO_RUN_CREDITS)!.error).toEqual({
      code: "request-refused",
      message: "This run didn't finish.",
    })
    expect(toTrendRun(failed({ kind: "input-refused", subject: "input_video" }), undefined, NO_RUN_CREDITS)!.error?.code).toBe("input-refused")
    expect(toTrendRun(failed({ kind: "something-new" }), undefined, NO_RUN_CREDITS)!.error?.code).toBe("failed")
    // A refusal that names the input video is, to whoever reads the code, a refused clip.
    expect(toTrendRun(failed({ kind: "request-refused", subject: "input_video" }), undefined, NO_RUN_CREDITS)!.error?.code).toBe("input-refused")
  })

  it("a draft's pointer says when its Full Quality was refused, so the next try isn't offered (toTrendRun)", () => {
    const NO_RUN_CREDITS = new Map() as unknown as RunCredits
    const row = (over: Partial<RunJobRow>): RunJobRow => ({
      id: "j-1",
      status: "completed",
      progress: 100,
      input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-prism", resolution: "480p", draft: true },
      output_data: { videoUrl: "https://cdn.example/out.mp4" },
      error_message: null,
      error_hint: null,
      created_at: "2026-11-04T13:11:12.000Z",
      started_at: null,
      completed_at: "2026-11-04T13:12:39.000Z",
      usage_log_id: null,
      ...over,
    })
    const fq = (status: string, error_hint: unknown) => row({ id: "fq-1", status, error_hint: error_hint as RunJobRow["error_hint"] })
    const pointer = (status: string, hint: unknown) => toTrendRun(row({}), fq(status, hint), NO_RUN_CREDITS)!.fullQuality
    expect(pointer("failed", { kind: "request-refused" })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    expect(pointer("failed", { kind: "request-refused", subject: "input_video" })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    expect(pointer("failed", { kind: "input-refused", subject: "input_video" })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    // A content block that doesn't change on the same inputs.
    expect(pointer("failed", { kind: "safety-block", class: "copyright", retried: false })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    expect(pointer("failed", { kind: "safety-block", class: "likeness", retried: false })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    // A subject that names no input changes nothing: the class decides.
    expect(pointer("failed", { kind: "safety-block", class: "copyright", retried: false, subject: "audio" })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    expect(pointer("failed", { kind: "safety-block", class: "copyright", retried: false, subject: "prompt" })).toEqual({ jobId: "fq-1", status: "failed", refused: true })
    // Anything else leaves the pointer as it was: another try stays on offer.
    expect(pointer("failed", null)).toEqual({ jobId: "fq-1", status: "failed" })
    expect(pointer("failed", { kind: "credits", code: "insufficient_credits" })).toEqual({ jobId: "fq-1", status: "failed" })
    expect(pointer("failed", { kind: "safety-block", class: "safety", retried: false })).toEqual({ jobId: "fq-1", status: "failed" })
    expect(pointer("completed", null)).toEqual({ jobId: "fq-1", status: "completed" })
  })

  it("a Full Quality try another can't get past says so on its own error, so its card can say how to try again (toTrendRun)", () => {
    const NO_RUN_CREDITS = new Map() as unknown as RunCredits
    const run = (error_hint: unknown, over: Record<string, unknown> = { fullQualityOf: "draft-1" }): RunJobRow => ({
      id: "fq-1",
      status: "failed",
      progress: 25,
      input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-prism", resolution: "1080p", ...over },
      output_data: {},
      error_message: "x",
      error_hint: error_hint as RunJobRow["error_hint"],
      created_at: "2026-11-04T13:11:12.000Z",
      started_at: null,
      completed_at: "2026-11-04T13:12:39.000Z",
      usage_log_id: null,
    })
    const errorOf = (hint: unknown, over?: Record<string, unknown>) => toTrendRun(run(hint, over), undefined, NO_RUN_CREDITS)!.error
    expect(errorOf({ kind: "request-refused" })).toEqual({ code: "request-refused", message: "This run didn't finish.", refused: true })
    expect(errorOf({ kind: "input-refused" })).toEqual({ code: "input-refused", message: "This run didn't finish.", refused: true })
    expect(errorOf({ kind: "safety-block", class: "copyright", retried: false })).toEqual({ code: "safety-block", message: "This run didn't finish.", refused: true })
    expect(errorOf({ kind: "safety-block", class: "likeness", retried: false })).toEqual({ code: "safety-block", message: "This run didn't finish.", refused: true })
    // A subject that names no input reads as no subject: never as a refused clip.
    expect(errorOf({ kind: "safety-block", class: "copyright", retried: false, subject: "audio" })).toEqual({ code: "safety-block", message: "This run didn't finish.", refused: true })
    expect(errorOf({ kind: "safety-block", class: "copyright", retried: false, subject: "prompt" })).toEqual({ code: "safety-block", message: "This run didn't finish.", refused: true })
    // Anything else, and any run that is not a Full Quality try, has nothing to say.
    expect(errorOf({ kind: "safety-block", class: "safety", retried: false })).toEqual({ code: "safety-block", message: "This run didn't finish." })
    expect(errorOf(null)).toEqual({ code: "failed", message: "This run didn't finish." })
    expect(errorOf({ kind: "request-refused" }, {})).toEqual({ code: "request-refused", message: "This run didn't finish." })
  })

  it("labels a recorded run by the current public id and name (toTrendRun)", () => {
    // No run figures loaded (lib/job-credit-status.ts `runCreditsFor`): the charge reads null.
    const NO_RUN_CREDITS = new Map() as unknown as RunCredits
    const row = (engine: string): RunJobRow => ({
      id: "j-1",
      status: "completed",
      progress: 100,
      input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine, resolution: "720p" },
      output_data: { videoUrl: "https://cdn.example/out.mp4" },
      error_message: null,
      error_hint: null,
      created_at: "2026-10-26T10:00:00.000Z",
      started_at: null,
      completed_at: "2026-10-26T10:01:00.000Z",
      usage_log_id: null,
    })
    expect(toTrendRun(row("nodaro-wave-prime"), undefined, NO_RUN_CREDITS)).toMatchObject({
      engine: "nodaro-wave-prime", engineName: "Nodaro Wave Prime", fullQualityUntil: null,
    })
    const pulse = toTrendRun(row(RECORDED[gen].pulse), undefined, NO_RUN_CREDITS)!
    expect(pulse).toMatchObject({ engine: "nodaro-pulse", engineName: "Nodaro Pulse" })
    // Pulse has no Full Quality (Full Quality finishes a Prism draft only).
    expect(pulse.fullQualityUntil).toBeNull()
    expect(toTrendRun(row(RECORDED[gen].prism), undefined, NO_RUN_CREDITS)).toMatchObject({
      engine: "nodaro-prism",
      engineName: "Nodaro Prism",
      fullQualityUntil: null,
    })
  })
})

describe("a trend run read by the size delivered", () => {
  beforeEach(() => _resetPluginSupportsForTests())
  const BASE = { roleKinds: [], fixedReferences: true, fullQuality: true, resolutions: ["480p" as const, "720p" as const, "1080p" as const], trendRun: true, faceMasking: true }
  const marked = (resolution: "720p" | "4k") => {
    const c = composed(false)
    c.body.resolution = resolution
    c.body.draft = false
    c.body.trendRun = { ...c.body.trendRun, delivered: true }
    return c
  }

  it("engineSupports: a marked body needs an engine that reads trend runs so, never the engine's own sizes", () => {
    setPluginSupports({ castSwap: BASE })
    expect(engineSupports(marked("720p"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, deliveredResolution: true } })
    expect(engineSupports(marked("720p"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, trendDeliveredResolution: true } })
    expect(engineSupports(marked("720p"))).toBe(false)
    setPluginSupports({ castSwap: { ...BASE, deliveredResolution: true, trendDeliveredResolution: true } })
    expect(engineSupports(marked("720p"))).toBe(true)
    // 4K is no size the engine makes: read by the size delivered, the engine itself says whether it delivers it.
    expect(engineSupports(marked("4k"))).toBe(true)
    // A body without the marker (a draft) is held to the engine's own sizes, as before.
    const draft = composed(false)
    expect(engineSupports(draft)).toBe(true)
    setPluginSupports({ castSwap: { ...BASE, resolutions: ["720p"], deliveredResolution: true, trendDeliveredResolution: true } })
    expect(engineSupports(draft)).toBe(false)
  })

  it("toTrendRun: a completed run reads the size its result was delivered at, any other run the size it asked for", () => {
    const NO_RUN_CREDITS = new Map() as unknown as RunCredits
    const row = (status: string, input: Record<string, unknown>, output: Record<string, unknown>): RunJobRow => ({
      id: "j-1",
      status,
      progress: 100,
      input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-prism", ...input },
      output_data: { videoUrl: "https://cdn.example/out.mp4", ...output },
      error_message: null,
      error_hint: null,
      created_at: "2026-11-27T10:00:00.000Z",
      started_at: null,
      completed_at: status === "completed" ? "2026-11-27T10:01:00.000Z" : null,
      usage_log_id: null,
    })
    const sizeOf = (r: RunJobRow) => toTrendRun(r, undefined, NO_RUN_CREDITS)!.resolution
    // A run whose step up did not finish delivers the size its engine made.
    expect(sizeOf(row("completed", { resolution: "720p" }, { resolution: "480p" }))).toBe("480p")
    expect(sizeOf(row("completed", { resolution: "4k" }, { resolution: "4k" }))).toBe("4k")
    // Still running, or failed: the size asked for.
    expect(sizeOf(row("processing", { resolution: "4k" }, { resolution: "1080p" }))).toBe("4k")
    expect(sizeOf(row("failed", { resolution: "720p" }, {}))).toBe("720p")
    // A run read by the size the engine makes records the same size in both: as it always read.
    expect(sizeOf(row("completed", { resolution: "1080p" }, { resolution: "1080p" }))).toBe("1080p")
    // A result with no size, or none of the contract's: the size asked for (absent: 480p, the runs from before sizes).
    expect(sizeOf(row("completed", { resolution: "720p" }, {}))).toBe("720p")
    expect(sizeOf(row("completed", { resolution: "720p" }, { resolution: "huge" }))).toBe("720p")
    expect(sizeOf(row("completed", {}, {}))).toBe("480p")
  })
})

describe("a trend run whose video came back unchanged (decided 2026-11-30)", () => {
  const NO_RUN_CREDITS = new Map() as unknown as RunCredits
  const SENTENCE = "We couldn't put you in this video. You weren't charged; try another photo."
  const row = (output: Record<string, unknown>, over: Partial<RunJobRow> = {}, input: Record<string, unknown> = {}): RunJobRow => ({
    id: "j-1",
    status: "completed",
    progress: 100,
    // A Prism draft: one that offers Full Quality when its video changed.
    input_data: { type: "cast-swap", trend: { id: "t", slug: "s", version: 1, name: "N" }, engine: "nodaro-prism", resolution: "480p", draft: true, ...input },
    output_data: { videoUrl: "https://cdn.example/out.mp4", ...output },
    error_message: null,
    error_hint: null,
    created_at: "2026-11-30T10:00:00.000Z",
    started_at: null,
    completed_at: "2026-11-30T10:01:00.000Z",
    usage_log_id: null,
    ...over,
  })
  const read = (r: RunJobRow) => toTrendRun(r, undefined, NO_RUN_CREDITS)!

  it("carries the engine's sentence from the job's mark, and offers no Full Quality", () => {
    const run = read(row({ unchanged: { message: SENTENCE } }))
    expect(run.unchanged).toEqual({ message: SENTENCE })
    expect(run.fullQualityUntil).toBeNull()
    // The result is still the run's: it is delivered, only marked.
    expect(run.videoUrl).toBe("https://cdn.example/out.mp4")
    expect(run.status).toBe("completed")
  })

  it("the same draft whose video changed: no `unchanged` key, and its Full Quality window as before", () => {
    const run = read(row({}))
    expect(run).not.toHaveProperty("unchanged")
    expect(run.fullQualityUntil).toBe("2026-12-07T10:01:00.000Z")
  })

  it("reads the mark as the pages do: an object or true is unchanged; absent, false, a string or a list is not", () => {
    expect(read(row({ unchanged: {} })).unchanged).toEqual({ message: TREND_RUN_UNCHANGED_MESSAGE })
    expect(read(row({ unchanged: true })).unchanged).toEqual({ message: TREND_RUN_UNCHANGED_MESSAGE })
    expect(read(row({ unchanged: { message: "   " } })).unchanged).toEqual({ message: TREND_RUN_UNCHANGED_MESSAGE })
    expect(read(row({ unchanged: { message: 42 } })).unchanged).toEqual({ message: TREND_RUN_UNCHANGED_MESSAGE })
    for (const unchanged of [false, "yes", ["x"], null, 0]) expect(read(row({ unchanged }))).not.toHaveProperty("unchanged")
    // The fallback is the engine's own trend sentence.
    expect(TREND_RUN_UNCHANGED_MESSAGE).toBe(SENTENCE)
  })

  it("passes a sentence on trimmed and capped, never anything else from the mark", () => {
    expect(read(row({ unchanged: { message: `  ${SENTENCE}  `, detail: "hidden" } })).unchanged).toEqual({ message: SENTENCE })
    expect(read(row({ unchanged: { message: "x".repeat(1000) } })).unchanged!.message).toHaveLength(400)
    // Never cut inside a character.
    expect(Array.from(read(row({ unchanged: { message: "😀".repeat(500) } })).unchanged!.message)).toEqual(Array(400).fill("😀"))
  })

  it("only a completed run is unchanged: a failed, cancelled or running one is not, whatever its output holds", () => {
    for (const status of ["failed", "cancelled", "processing", "pending"]) {
      expect(read(row({ unchanged: { message: SENTENCE } }, { status, completed_at: null }))).not.toHaveProperty("unchanged")
    }
    expect(unchangedOf("completed", null)).toBeNull()
    expect(unchangedOf("completed", [{ unchanged: {} }])).toBeNull()
  })

  it("where the deployment hides its provider details, the sentence names no provider (HIDE_PROVIDER_DETAILS)", () => {
    const named = "KIE refused the face, so we couldn't put you in this video."
    try {
      vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
      expect(read(row({ unchanged: { message: named } })).unchanged).toEqual({ message: named })
      vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
      expect(read(row({ unchanged: { message: named } })).unchanged).toEqual({ message: "The provider refused the face, so we couldn't put you in this video." })
      // A sentence that names no provider is the same either way.
      expect(read(row({ unchanged: { message: SENTENCE } })).unchanged).toEqual({ message: SENTENCE })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("a plain run and a Full Quality version are marked too; neither had a window to lose", () => {
    const plain = read(row({ unchanged: { message: SENTENCE } }, {}, { draft: false }))
    expect(plain).toMatchObject({ unchanged: { message: SENTENCE }, fullQualityUntil: null })
    const fq = read(row({ unchanged: { message: SENTENCE } }, {}, { draft: false, fullQualityOf: "draft-1", resolution: "1080p" }))
    expect(fq).toMatchObject({ unchanged: { message: SENTENCE }, fullQualityUntil: null, fullQualityOf: "draft-1" })
  })
})

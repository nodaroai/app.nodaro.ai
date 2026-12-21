import { describe, it, expect } from "vitest"
import { MODEL_CATALOG } from "../model-catalog.js"
import { listedSeedanceTaskType, resolveSeedanceTaskType, supportsReferenceTaskType } from "../model-constants.js"
import {
  IMAGE_TO_VIDEO_PROVIDERS,
  TEXT_TO_VIDEO_PROVIDERS,
  VIDEO_REF_LIMITS_BY_PROVIDER,
  VIDEO_REF_VIDEO_DURATION_LIMITS,
  VIDEO_REF_VIDEO_FORMATS,
  VIDEO_REF_AUDIO_RULES,
  VIDEO_PROVIDERS_REQUIRING_IMAGE,
  getVideoAudioCapability,
  defaultVideoAspectRatio,
  getMaxVideoPromptChars,
  HAPPYWAN_PROVIDERS,
  isHappyWanProvider,
  isWan3Provider,
  speaksWan3Request,
  isSeedance2Provider,
  SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER,
  DURATION_PRICED_PROVIDERS,
  VIDEO_DURATION_TIERS,
  RESOLUTION_DURATION_PRICING,
  PRICING_DEFAULT_RESOLUTION,
  NATIVE_ADAPTIVE_ASPECT,
  REF_VIDEO_INPUT_PRICE_HEAD,
  billsReferenceVideoInputPart,
  billsReferenceVideoSeconds,
  billsReferenceVideoOnOutputLadder,
  supportsAutoVideoDuration,
  pricedOutputDurationSec,
  videoProviderTakesLoneEndFrame,
  videoProviderFoldsLoneEndFrame,
  GVP_SUPPORTED_PROVIDERS,
  GVP_EXTEND_PROVIDERS,
} from "../model-constants.js"
import { buildVideoCreditModelIdentifier, referenceVideoInputPartCreditId, videoHdrAddonCreditId } from "../credit-identifiers.js"

/**
 * HappyWan / HappyWan Prime (decided 2026-12-09): a different model from Wan
 * 3.0 that speaks its request. These pins hold what is its own (2-45 s and an
 * automatic length, 21:9, the wider reference caps, the lone last frame, the
 * clips billed as a part of their own) and that Wan 3.0 is untouched.
 */
const IDS = ["happywan", "happywan-prime"] as const
const DURATIONS_2_TO_45 = Array.from({ length: 44 }, (_, i) => i + 2)
const RESOLUTIONS = ["480p", "720p", "1080p"] as const

describe("happywan / happywan-prime catalog", () => {
  for (const id of IDS) {
    describe(id, () => {
      const entry = MODEL_CATALOG[id]

      it("exists with both video modes and the edit under ONE id, made by Alibaba, its own series", () => {
        expect(entry).toBeDefined()
        expect(entry.kind).toBe("video")
        // `v2v`: it edits one clip on the edit models' lane (decided 2026-12-09).
        expect([...entry.modes].sort()).toEqual(["i2v", "t2v", "v2v"])
        expect(entry.series).toBe("HappyWan")
        expect(entry.family).toBe("Alibaba")
        expect(entry.maker).toBe("alibaba")
      })

      it("lists resolutions ascending, with 720p the declared default (Prime adds 4K, decided 2026-12-19)", () => {
        expect(entry.resolutions).toEqual(id === "happywan-prime" ? ["480p", "720p", "1080p", "4k"] : ["480p", "720p", "1080p"])
        expect(PRICING_DEFAULT_RESOLUTION[id]).toBe("720p")
      })

      it("offers every whole second 2-45, defaults to 5, and an automatic length; no seed", () => {
        expect(entry.durations).toEqual(DURATIONS_2_TO_45)
        expect(entry.durations).not.toContain(-1)
        expect(entry.defaultDuration).toBe(5)
        expect(entry.autoDuration).toBe(true)
        expect(supportsAutoVideoDuration(id)).toBe(true)
        expect(entry.noSeed).toBe(true)
      })

      it("takes the seven-ratio set, adaptive first and 21:9 included (Prime adds its 4K frames UHD and DCI)", () => {
        expect(entry.aspectRatios).toEqual(id === "happywan-prime"
          ? ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "UHD", "DCI"]
          : ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"])
      })

      it("declares frames, sound and references, but not video-reference (no edit / extend)", () => {
        expect(entry.features).toEqual(expect.arrayContaining(["end-frame", "audio", "reference-image"]))
        expect(entry.features).not.toContain("video-reference")
      })
    })
  }
})

describe("happywan provider wiring", () => {
  for (const id of IDS) {
    it(`${id} is registered for both lanes and is not image-required`, () => {
      expect(IMAGE_TO_VIDEO_PROVIDERS).toContain(id)
      expect(TEXT_TO_VIDEO_PROVIDERS).toContain(id)
      expect(VIDEO_PROVIDERS_REQUIRING_IMAGE.has(id)).toBe(false)
    })

    it(`${id} carries the schema's 50 / 10 / 10 reference caps and their length rules`, () => {
      expect(VIDEO_REF_LIMITS_BY_PROVIDER[id]).toEqual({ images: 50, videos: 10, audio: 10 })
      expect(VIDEO_REF_VIDEO_DURATION_LIMITS[id]).toEqual({ minSec: 2, maxSec: 45, maxTotalSec: 45, maxWithOutputSec: 90 })
      expect(VIDEO_REF_VIDEO_FORMATS[id]).toEqual(["mp4", "mov"])
      expect(VIDEO_REF_AUDIO_RULES[id]).toEqual({ formats: ["wav", "mp3"], convertsTo: "mp3", minSec: 2, maxSec: 45, maxTotalSec: 45 })
      expect(SEEDANCE_2_R2V_MAX_AUDIO_SEC_BY_PROVIDER[id]).toBe(45)
    })

    it(`${id} sound: ambient behind the boolean \`audio\`, on by default, not priced`, () => {
      const cap = getVideoAudioCapability(id)
      expect(cap.mode).toBe("ambient")
      expect(cap.field).toBe("audio")
      expect(cap.defaultOn).toBe(true)
      expect(cap.affectsCost).toBeUndefined()
    })

    it(`${id} defaults to adaptive and caps the prompt at 20000`, () => {
      expect(defaultVideoAspectRatio(id)).toBe("adaptive")
      expect(NATIVE_ADAPTIVE_ASPECT[id]).toBe("adaptive")
      expect(getMaxVideoPromptChars(id)).toBe(20000)
    })

    it(`${id} prices per second: one tier per second 2-45 at three resolutions`, () => {
      expect(DURATION_PRICED_PROVIDERS.has(id)).toBe(true)
      expect(VIDEO_DURATION_TIERS[id]!.map((t) => t.maxSeconds)).toEqual(DURATIONS_2_TO_45)
      expect(RESOLUTION_DURATION_PRICING[id]).toEqual(id === "happywan-prime" ? ["480p", "720p", "1080p", "4k"] : ["480p", "720p", "1080p"])
    })

    it(`${id} takes a lone last frame as a last frame, never folded into a reference`, () => {
      expect(videoProviderTakesLoneEndFrame(id)).toBe(true)
      expect(videoProviderFoldsLoneEndFrame(id)).toBe(false)
    })
  }

  it("Wan 3.0 keeps its own rules", () => {
    for (const id of ["wan-3", "wan-3-prime"]) {
      expect(supportsAutoVideoDuration(id), id).toBe(false)
      expect(videoProviderTakesLoneEndFrame(id), id).toBe(false)
      expect(videoProviderFoldsLoneEndFrame(id), id).toBe(true)
      expect(VIDEO_REF_LIMITS_BY_PROVIDER[id], id).toEqual({ images: 10, videos: 5, audio: 5 })
      expect(MODEL_CATALOG[id].aspectRatios, id).not.toContain("21:9")
      expect(billsReferenceVideoOnOutputLadder(id), id).toBe(true)
      expect(billsReferenceVideoInputPart(id), id).toBe(false)
    }
  })
})

describe("happywan predicates — exact membership", () => {
  it("matches exactly the two HappyWan SKUs, never a Wan id", () => {
    expect([...HAPPYWAN_PROVIDERS].sort()).toEqual(["happywan", "happywan-prime"])
    for (const id of IDS) {
      expect(isHappyWanProvider(id), id).toBe(true)
      expect(isWan3Provider(id), id).toBe(false)
      expect(isSeedance2Provider(id), id).toBe(false)
      expect(speaksWan3Request(id), id).toBe(true)
    }
    for (const other of ["wan-3", "wan-3-prime", "wan", "happywan-x", "", undefined]) {
      expect(isHappyWanProvider(other), String(other)).toBe(false)
    }
    expect(speaksWan3Request("wan-3")).toBe(true)
    expect(speaksWan3Request("seedance-2-5")).toBe(false)
  })

  it("is a Generate Video Pro model (keyframes) but not extend-eligible", () => {
    for (const id of IDS) {
      expect([...GVP_SUPPORTED_PROVIDERS], id).toContain(id)
      expect([...GVP_EXTEND_PROVIDERS], id).not.toContain(id)
    }
  })
})

describe("happywan reference-clip billing", () => {
  it("bills the clips as a part of their own: HappyWan on its rows, Prime on its input head", () => {
    expect(REF_VIDEO_INPUT_PRICE_HEAD).toEqual({ "happywan": "happywan", "happywan-prime": "happywan-prime-ref-video" })
    for (const id of IDS) {
      expect(billsReferenceVideoSeconds(id), id).toBe(true)
      expect(billsReferenceVideoInputPart(id), id).toBe(true)
      expect(billsReferenceVideoOnOutputLadder(id), id).toBe(false)
    }
  })

  it("names the clips' row: whole seconds, the run's resolution, 720p for an unknown one", () => {
    expect(referenceVideoInputPartCreditId("happywan", 5, "720p")).toBe("happywan:5s:720p")
    expect(referenceVideoInputPartCreditId("happywan-prime", 5, "720p")).toBe("happywan-prime-ref-video:5s:720p")
    expect(referenceVideoInputPartCreditId("happywan-prime", 45, "1080p")).toBe("happywan-prime-ref-video:45s:1080p")
    expect(referenceVideoInputPartCreditId("happywan", 5, undefined)).toBe("happywan:5s:720p")
    expect(referenceVideoInputPartCreditId("happywan", 0, "720p")).toBeUndefined()
    expect(referenceVideoInputPartCreditId("wan-3", 5, "720p")).toBeUndefined()
  })
})

describe("happywan credit identifiers — totality over (duration × resolution)", () => {
  const build = (provider: string, duration?: number, resolution?: string) =>
    buildVideoCreditModelIdentifier(provider, duration, undefined, "image-to-video", undefined, resolution, undefined)

  for (const id of IDS) {
    it(`${id} emits one composite per (duration, resolution) — 132 distinct ids`, () => {
      const emitted = new Set<string>()
      for (const d of DURATIONS_2_TO_45) {
        for (const res of RESOLUTIONS) {
          const identifier = build(id, d, res)
          expect(identifier, `${id} ${d}s ${res}`).toBe(`${id}:${d}s:${res}`)
          emitted.add(identifier)
        }
      }
      expect(emitted.size).toBe(132)
    })

    it(`${id} prices an omitted or unsupported resolution at 720p, and every spelling as it renders`, () => {
      expect(build(id, 5)).toBe(`${id}:5s:720p`)
      for (const bogus of ["2k", "360p", "not-a-resolution"]) expect(build(id, 5, bogus), bogus).toBe(`${id}:5s:720p`)
      // 4K: Prime renders it in any 4K spelling (decided 2026-12-19); HappyWan renders 720p.
      for (const fourK of ["4k", "4K", " 4K ", "2160p", "UHD"]) expect(build(id, 5, fourK), fourK).toBe(id === "happywan-prime" ? `${id}:5s:4k` : `${id}:5s:720p`)
      expect(build(id, 10, "1080P")).toBe(`${id}:10s:1080p`)
      expect(build(id, 10, " 480p ")).toBe(`${id}:10s:480p`)
    })

    it(`${id} snaps an off-menu length into a row and holds Auto at the longest, 45 s`, () => {
      expect(build(id, 1, "720p")).toBe(`${id}:2s:720p`)
      expect(build(id, 60, "720p")).toBe(`${id}:45s:720p`)
      expect(build(id, undefined, "720p")).toBe(`${id}:5s:720p`)
      expect(pricedOutputDurationSec(id, -1)).toBe(45)
      expect(build(id, -1, "1080p")).toBe(`${id}:45s:1080p`)
    })
  }

  it("every catalog pricing row is an id the builders can emit", () => {
    for (const id of IDS) {
      for (const row of MODEL_CATALOG[id].pricing ?? []) {
        if (row.identifier === id) continue
        const m = /^(.+):(\d+)s:(\d+p|4k)$/.exec(row.identifier)
        expect(m, row.identifier).not.toBeNull()
        const [, head, sec, res] = m!
        const built = head === "happywan-prime-ref-video"
          ? referenceVideoInputPartCreditId("happywan-prime", Number(sec), res)
          : head === "happywan-prime-hdr"
            ? videoHdrAddonCreditId("happywan-prime", Number(sec), res, "hdr")
            : build(head!, Number(sec), res)
        expect(built).toBe(row.identifier)
      }
    }
  })
})

// Decided 2026-12-10: HappyWan's `extend` is declared by Extend Video's recipe
// alone. A generation request (the generate-video route, a workflow node, MCP)
// asking for it runs undeclared, and the model offers no task type there.
describe("happywan extend: the recipe's task type only", () => {
  const facts = (provider: string, recipe: boolean) => ({
    provider, requested: "extend", referenceImageCount: 0, referenceAudioCount: 0,
    referenceVideoSec: [6], aspectRatio: "16:9", duration: 5, recipe,
  })

  // Its one generation task type is Edit (decided 2026-12-09, a clip edited on the
  // reference lane); extend is never one of them, only the recipe's.
  it("lists edit as its one generation task type, and extend only for the recipe", () => {
    for (const id of IDS) {
      expect(MODEL_CATALOG[id]!.referenceTaskTypes, id).toEqual(["edit"])
      expect(supportsReferenceTaskType(id), id).toBe(true)
      expect(listedSeedanceTaskType(id, "extend"), id).toBeUndefined()
      expect(listedSeedanceTaskType(id, "extend", { recipe: true }), id).toBe("extend")
      // The recipe adds extend and nothing else: an edit is listed with or without it.
      expect(listedSeedanceTaskType(id, "edit", { recipe: true }), id).toBe("edit")
      expect(listedSeedanceTaskType(id, "edit"), id).toBe("edit")
    }
  })

  it("a generation request's extend is not declared; the recipe's is, at adaptive", () => {
    for (const id of IDS) {
      expect(resolveSeedanceTaskType(facts(id, false)).taskType, id).toBeUndefined()
      const run = resolveSeedanceTaskType(facts(id, true))
      expect(run.taskType, id).toBe("extend")
      expect(run.aspectRatio, id).toBe("adaptive")
    }
  })

  it("Seedance 2.5 still declares extend from a generation request", () => {
    expect(resolveSeedanceTaskType(facts("seedance-2-5", false)).taskType).toBe("extend")
  })
})

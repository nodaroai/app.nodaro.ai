import {
  buildCreditModelIdentifier,
  resolveImageGenCreditIdentifier,
  resolveNormalizedImageGen,
  buildVideoCreditModelIdentifier,
  buildMotionCreditModelIdentifier,
  geminiOmniEditCreditId,
  motionTransferResolution,
  pricedVideoSelection,
  videoGenerationCreditId,
} from "../credit-identifiers.js"
import {
  billsReferenceVideoSeconds, geminiOmniBillsSourceClip, geminiOmniEditSec, isGeminiOmniPerSecondProvider,
  SEEDANCE_V1_PROVIDERS, seedanceV1RenderResolution, VIDEO_VARIABLE_PRICING, videoSourceTrimMaxSec,
} from "../model-constants.js"

// ---------------------------------------------------------------------------
// buildCreditModelIdentifier
// ---------------------------------------------------------------------------
describe("buildCreditModelIdentifier", () => {
  // --- High-quality providers ---
  describe("high-quality providers", () => {
    const highQualityProviders = [
      "gpt-image",
      "gpt-image-i2i",
      "seedream",
      "seedream-edit",
      "seedream-5-lite",
      "seedream-5-lite-i2i",
      "seedream-5-pro",
      "seedream-5-pro-i2i",
    ]

    it.each(highQualityProviders)(
      '%s + quality="high" returns composite identifier',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, "high")).toBe(`${provider}:high`)
      },
    )

    it.each(highQualityProviders)(
      '%s + quality="standard" returns base provider',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, "standard")).toBe(provider)
      },
    )

    it('gpt-image with no quality returns base provider', () => {
      expect(buildCreditModelIdentifier("gpt-image")).toBe("gpt-image")
    })
  })

  // --- 2K resolution providers ---
  describe("2K resolution providers", () => {
    const twoKProviders = ["flux", "flux-pro-i2i", "flux-flex", "flux-i2i"]

    it.each(twoKProviders)(
      '%s + resolution="2K" returns composite identifier',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, undefined, "2K")).toBe(`${provider}:2K`)
      },
    )

    it.each(twoKProviders)(
      '%s + resolution="1K" returns base provider',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, undefined, "1K")).toBe(provider)
      },
    )

    it("flux with no resolution returns base provider", () => {
      expect(buildCreditModelIdentifier("flux")).toBe("flux")
    })
  })

  // --- nano-banana-pro 4K ---
  describe("nano-banana-pro", () => {
    it('resolution="4K" returns composite identifier', () => {
      expect(buildCreditModelIdentifier("nano-banana-pro", undefined, "4K")).toBe(
        "nano-banana-pro:4K",
      )
    })

    it('resolution="2K" returns base provider (only 4K triggers composite)', () => {
      expect(buildCreditModelIdentifier("nano-banana-pro", undefined, "2K")).toBe(
        "nano-banana-pro",
      )
    })

    it('resolution="1K" returns base provider', () => {
      expect(buildCreditModelIdentifier("nano-banana-pro", undefined, "1K")).toBe(
        "nano-banana-pro",
      )
    })
  })

  // --- nano-banana-2 ---
  describe("nano-banana-2", () => {
    it('resolution="2K" returns composite identifier', () => {
      expect(buildCreditModelIdentifier("nano-banana-2", undefined, "2K")).toBe(
        "nano-banana-2:2K",
      )
    })

    it('resolution="4K" returns composite identifier', () => {
      expect(buildCreditModelIdentifier("nano-banana-2", undefined, "4K")).toBe(
        "nano-banana-2:4K",
      )
    })

    it('resolution="1K" returns base provider', () => {
      expect(buildCreditModelIdentifier("nano-banana-2", undefined, "1K")).toBe("nano-banana-2")
    })
  })

  // --- nano-banana-2-1 ---
  describe("nano-banana-2-1", () => {
    it("2K and 4K return composite identifiers; 1K is the bare id", () => {
      expect(buildCreditModelIdentifier("nano-banana-2-1", undefined, "2K")).toBe("nano-banana-2-1:2K")
      expect(buildCreditModelIdentifier("nano-banana-2-1", undefined, "4K")).toBe("nano-banana-2-1:4K")
      expect(buildCreditModelIdentifier("nano-banana-2-1", undefined, "1K")).toBe("nano-banana-2-1")
    })

    it("has no 8K tier", () => {
      expect(buildCreditModelIdentifier("nano-banana-2-1", undefined, "8K")).toBe("nano-banana-2-1")
    })
  })

  // --- nano-banana-3 ---
  describe("nano-banana-3", () => {
    it("2K, 4K and 8K return composite identifiers; 1K is the bare id", () => {
      expect(buildCreditModelIdentifier("nano-banana-3", undefined, "2K")).toBe("nano-banana-3:2K")
      expect(buildCreditModelIdentifier("nano-banana-3", undefined, "4K")).toBe("nano-banana-3:4K")
      expect(buildCreditModelIdentifier("nano-banana-3", undefined, "8K")).toBe("nano-banana-3:8K")
      expect(buildCreditModelIdentifier("nano-banana-3", undefined, "1K")).toBe("nano-banana-3")
      expect(buildCreditModelIdentifier("nano-banana-3")).toBe("nano-banana-3")
    })
  })

  // --- seedream-5-flash ---
  describe("seedream-5-flash", () => {
    it("is flat-priced: every size and a stray quality bill the bare id", () => {
      for (const provider of ["seedream-5-flash", "seedream-5-flash-i2i"]) {
        for (const resolution of [undefined, "1K", "2K"]) {
          expect(buildCreditModelIdentifier(provider, undefined, resolution)).toBe(provider)
          expect(buildCreditModelIdentifier(provider, "high", resolution)).toBe(provider)
        }
      }
    })
  })

  // --- topaz-image-upscale ---
  describe("topaz-image-upscale", () => {
    it('targetResolution="4K" returns composite identifier', () => {
      expect(
        buildCreditModelIdentifier("topaz-image-upscale", undefined, undefined, undefined, "4K"),
      ).toBe("topaz-image-upscale:4K")
    })

    it('targetResolution="8K" returns composite identifier', () => {
      expect(
        buildCreditModelIdentifier("topaz-image-upscale", undefined, undefined, undefined, "8K"),
      ).toBe("topaz-image-upscale:8K")
    })

    it('targetResolution="2K" returns base provider (2K is default)', () => {
      expect(
        buildCreditModelIdentifier("topaz-image-upscale", undefined, undefined, undefined, "2K"),
      ).toBe("topaz-image-upscale")
    })

    it("no targetResolution returns base provider", () => {
      expect(buildCreditModelIdentifier("topaz-image-upscale")).toBe("topaz-image-upscale")
    })
  })

  // --- Ideogram providers ---
  describe("ideogram providers", () => {
    const ideogramProviders = ["ideogram-edit", "ideogram-remix", "ideogram-v3"]

    it.each(ideogramProviders)(
      '%s + renderingSpeed="TURBO" returns composite identifier',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, undefined, undefined, "TURBO")).toBe(
          `${provider}:TURBO`,
        )
      },
    )

    it.each(ideogramProviders)(
      '%s + renderingSpeed="QUALITY" returns composite identifier',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, undefined, undefined, "QUALITY")).toBe(
          `${provider}:QUALITY`,
        )
      },
    )

    it.each(ideogramProviders)(
      '%s + renderingSpeed="BALANCED" returns base provider',
      (provider) => {
        expect(buildCreditModelIdentifier(provider, undefined, undefined, "BALANCED")).toBe(
          provider,
        )
      },
    )

    it("ideogram-v3 with no renderingSpeed returns base provider", () => {
      expect(buildCreditModelIdentifier("ideogram-v3")).toBe("ideogram-v3")
    })
  })

  // --- Fallback / unknown ---
  describe("fallback behavior", () => {
    it("unknown provider returns plain provider string", () => {
      expect(buildCreditModelIdentifier("some-unknown-model")).toBe("some-unknown-model")
    })

    it("no optional params returns plain provider string", () => {
      expect(buildCreditModelIdentifier("minimax")).toBe("minimax")
    })

    it("irrelevant params on unknown provider are ignored", () => {
      expect(buildCreditModelIdentifier("unknown", "high", "4K", "TURBO", "8K")).toBe("unknown")
    })
  })

  // --- Flux 2 family — per-megapixel pricing ---
  describe("flux-2 family (per-megapixel identifiers)", () => {
    // All flux-2 models: <provider>:<mp>MP:<n>ref — the ref count is always
    // encoded because every model charges per input MP, so Pro/Klein are
    // ref-aware too (not just Max).
    it("flux-2-pro with 2 MP resolution + 0 refs returns flux-2-pro:2MP:0ref", () => {
      expect(buildCreditModelIdentifier("flux-2-pro", undefined, "2 MP")).toBe("flux-2-pro:2MP:0ref")
    })

    it("flux-2-pro with 2 MP + 1 ref returns flux-2-pro:2MP:1ref", () => {
      expect(buildCreditModelIdentifier("flux-2-pro", undefined, "2 MP", undefined, undefined, 1)).toBe("flux-2-pro:2MP:1ref")
    })

    it("flux-2-klein with 1 MP resolution returns flux-2-klein:1MP:0ref", () => {
      expect(buildCreditModelIdentifier("flux-2-klein", undefined, "1 MP")).toBe("flux-2-klein:1MP:0ref")
    })

    it("flux-2-pro with no resolution defaults to 1MP, ref-aware", () => {
      expect(buildCreditModelIdentifier("flux-2-pro", undefined, undefined, undefined, undefined, 4)).toBe("flux-2-pro:1MP:4ref")
    })

    // flux-2-max: <provider>:<mp>MP:<n>ref (always includes ref count)
    it("flux-2-max with 2 MP and 1 ref returns flux-2-max:2MP:1ref", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "2 MP", undefined, undefined, 1)).toBe("flux-2-max:2MP:1ref")
    })

    it("flux-2-max with 2 MP and 0 refs returns flux-2-max:2MP:0ref", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "2 MP", undefined, undefined, 0)).toBe("flux-2-max:2MP:0ref")
    })

    it("flux-2-max with no resolution defaults to 1MP", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, undefined, undefined, undefined, 0)).toBe("flux-2-max:1MP:0ref")
    })

    it.each([1, 2, 3, 4, 5, 6, 7, 8])("flux-2-max 1MP %i refs returns composite identifier", (n) => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "1 MP", undefined, undefined, n)).toBe(`flux-2-max:1MP:${n}ref`)
    })

    it("flux-2-max caps ref count at 8", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "2 MP", undefined, undefined, 12)).toBe("flux-2-max:2MP:8ref")
    })

    it("flux-2-max strips MP unit correctly (no trailing space)", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "4 MP", undefined, undefined, 0)).toBe("flux-2-max:4MP:0ref")
    })

    it("does not affect non-flux-2 providers", () => {
      expect(buildCreditModelIdentifier("nano-banana", undefined, undefined, undefined, undefined, 4)).toBe("nano-banana")
    })

    // ── Off-grid resolutions ────────────────────────────────────────────────
    // Flux 2 is the ONLY family whose identifier interpolates `resolution`
    // rather than matching it, and its callers legitimately hand it another
    // model's value space: the multi-provider cost preview prices ONE node's
    // data against EVERY selected provider (frontend
    // `ee/hooks/use-providers-credits-sum.ts`), and node data written straight
    // into workflow JSON by an agent/import/template never ran the config
    // panel's provider-change fail-safe. "2K" used to interpolate into
    // "flux-2-pro:2KMP:0ref" — an id no pricing row can answer, so every cost
    // badge 503'd price_not_configured (18 production app-reports 2026-09-07..14).
    it.each([
      ["flux-2-pro", "2K", "flux-2-pro:2MP:0ref"],
      ["flux-2-max", "2K", "flux-2-max:2MP:0ref"],
      ["flux-2-klein", "2K", "flux-2-klein:1MP:0ref"],
      ["flux-2-pro", "4K", "flux-2-pro:2MP:0ref"],
      ["flux-2-pro", "1080p", "flux-2-pro:2MP:0ref"],
      // Empty string is "unset", not a foreign value — it must not emit ":MP:".
      ["flux-2-pro", "", "flux-2-pro:1MP:0ref"],
    ])("%s + off-grid resolution %p snaps to the model default", (model, resolution, expected) => {
      expect(buildCreditModelIdentifier(model, undefined, resolution)).toBe(expected)
    })

    it("an off-grid resolution keeps the ref count", () => {
      expect(buildCreditModelIdentifier("flux-2-max", undefined, "2K", undefined, undefined, 3)).toBe("flux-2-max:2MP:3ref")
    })

    it("a same-value different-spelling resolution keeps its tier, in the grid's spelling", () => {
      // "2.0 MP" is the same point on the grid as "2 MP" — snapping it to the
      // model default would silently re-price a correct node — but the id must
      // still read ":2MP:", the spelling the pricing rows are keyed on.
      expect(buildCreditModelIdentifier("flux-2-klein", undefined, "2.0 MP")).toBe("flux-2-klein:2MP:0ref")
      expect(buildCreditModelIdentifier("flux-2-klein", undefined, " 2 ")).toBe("flux-2-klein:2MP:0ref")
      expect(buildCreditModelIdentifier("flux-2-klein", undefined, "0.5")).toBe("flux-2-klein:0.5MP:0ref")
    })

    it("the snap agrees with the route: normalize-then-build === build", () => {
      // resolveNormalizedImageGen (routes + orchestrator) snaps "2K" through
      // normalizeModelInput BEFORE building. The badge builds directly. Both
      // must land on the same id or the preview quotes a price the reserve
      // will not charge.
      for (const provider of ["flux-2-klein", "flux-2-pro", "flux-2-max"]) {
        for (const resolution of ["2K", "4K", "1K"]) {
          expect(
            resolveNormalizedImageGen({ provider, resolution, refCount: 0 }).identifier,
            `${provider} + ${resolution}`,
          ).toBe(buildCreditModelIdentifier(provider, undefined, resolution))
        }
      }
    })
  })
})

// ---------------------------------------------------------------------------
// buildVideoCreditModelIdentifier
// ---------------------------------------------------------------------------
describe("buildVideoCreditModelIdentifier", () => {
  // --- LTX 2.3 resolution×duration composites (regression: a bare-id reserve
  //     undercharged 2k/4k/long runs up to ~6.6x because commit can't collect
  //     an upward delta). Every emitted id MUST be a seeded composite. ---
  describe("LTX 2.3 resolution×duration pricing", () => {
    const sig = (p: string, res?: string, dur?: number) =>
      buildVideoCreditModelIdentifier(p, dur, false, "image-to-video", undefined, res, false)

    it("emits the resolution×duration composite (not the bare cheapest tier)", () => {
      expect(sig("ltx-2.3-pro", "4k", 10)).toBe("ltx-2.3-pro:4k:10s")
      expect(sig("ltx-2.3-pro", "2k", 8)).toBe("ltx-2.3-pro:2k:8s")
      expect(sig("ltx-2.3-fast", "1080p", 20)).toBe("ltx-2.3-fast:1080p:20s")
    })

    it("defaults to the cheapest seeded tier when res/duration are absent", () => {
      expect(sig("ltx-2.3-pro")).toBe("ltx-2.3-pro:1080p:6s")
      expect(sig("ltx-2.3-fast")).toBe("ltx-2.3-fast:1080p:6s")
    })

    it("snaps off-catalog inputs to a SEEDED tier (no price_not_configured 503)", () => {
      // fast 2k/4k only seed up to 10s; an 18s 4k request must snap to 4k:10s
      expect(sig("ltx-2.3-fast", "4k", 18)).toBe("ltx-2.3-fast:4k:10s")
      // off-tier duration snaps to nearest; unknown band defaults to 1080p
      expect(sig("ltx-2.3-pro", "4k", 7)).toBe("ltx-2.3-pro:4k:6s")
      expect(sig("ltx-2.3-pro", "8k", 8)).toBe("ltx-2.3-pro:1080p:8s")
    })
  })

  // --- Metered-reserve invariant (commit_credits cannot collect an upward
  //     delta — migration 176 only refunds a surplus). So any video provider
  //     finalized with meteredCost:true MUST reserve a CONFIG-SCALED ceiling:
  //     for a high-res / long-duration config its credit id must NOT be the bare
  //     provider id, or the run under-bills (the LTX ~6.6x regression). A new
  //     metered video provider added without a resolution/duration pricing tier
  //     fails this — add it to the pricing sets (and to this list). ---
  describe("metered video providers reserve a config-scaled ceiling", () => {
    const METERED_VIDEO_PROVIDERS = ["ltx-2.3-pro", "ltx-2.3-fast"]
    it.each(METERED_VIDEO_PROVIDERS)(
      "%s: a 4k/10s config does NOT reserve the bare provider id",
      (provider) => {
        const id = buildVideoCreditModelIdentifier(provider, 10, false, "image-to-video", undefined, "4k", false)
        expect(id).not.toBe(provider)
        expect(id).toContain(":")
      },
    )
  })

  // --- Non-duration-priced providers ---
  describe("non-duration-priced providers", () => {
    it("minimax returns plain provider", () => {
      expect(buildVideoCreditModelIdentifier("minimax")).toBe("minimax")
    })

    it("veo3_lite returns plain provider", () => {
      expect(buildVideoCreditModelIdentifier("veo3_lite", 10)).toBe("veo3_lite")
    })

    it("VEO 4K → :4k composite", () => {
      // resolution is the 6th positional arg (provider, duration, sound, nodeType, mode, resolution)
      expect(buildVideoCreditModelIdentifier("veo3_lite", 8, undefined, undefined, undefined, "4k")).toBe("veo3_lite:4k")
    })

    it("VEO keeps 720p base / 1080p tier behavior alongside 4k", () => {
      expect(buildVideoCreditModelIdentifier("veo3_lite", 8, undefined, undefined, undefined, "1080p")).toBe("veo3_lite:1080p")
      expect(buildVideoCreditModelIdentifier("veo3_lite", 8, undefined, undefined, undefined, "720p")).toBe("veo3_lite")
    })

    it("the retired VEO 3.1 Fast (veo3.1) and Quality (veo3) are priced as veo3_lite, the model they run as", () => {
      for (const retired of ["veo3.1", "veo3"]) {
        expect(buildVideoCreditModelIdentifier(retired, 8)).toBe("veo3_lite")
        expect(buildVideoCreditModelIdentifier(retired, 8, undefined, undefined, undefined, "1080p")).toBe("veo3_lite:1080p")
        expect(buildVideoCreditModelIdentifier(retired, 8, undefined, undefined, undefined, "4k")).toBe("veo3_lite:4k")
      }
    })

    it("runway-kie returns plain provider", () => {
      expect(buildVideoCreditModelIdentifier("runway-kie", 5)).toBe("runway-kie")
    })
  })

  // --- Kling 3.0: one row per second, at its mode ---
  describe("kling-3.0 per-second rows at its mode", () => {
    it.each([3, 5, 7, 10, 15])("%ss returns its own second at 1080p (pro, the default)", (s) => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", s, false)).toBe(`kling-3.0:${s}s:1080p`)
    })

    it("a length past 15s is charged as the 15s clip it renders", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 20, false)).toBe("kling-3.0:15s:1080p")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 100, false)).toBe("kling-3.0:15s:1080p")
    })

    it("the mode picks the row: std 720p, pro 1080p, 4K", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false, undefined, "std")).toBe("kling-3.0:5s:720p")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false, undefined, "pro")).toBe("kling-3.0:5s:1080p")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false, undefined, "4K")).toBe("kling-3.0:5s:4k")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, true, undefined, "4K")).toBe("kling-3.0:5s:4k:audio")
    })

    it("without a mode, the resolution asked picks it; a mode wins over it", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 6, false, "text-to-video", undefined, "720P")).toBe("kling-3.0:6s:720p")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 6, false, "text-to-video", undefined, "1080P")).toBe("kling-3.0:6s:1080p")
      expect(buildVideoCreditModelIdentifier("kling-3.0", 6, false, "text-to-video", "pro", "720P")).toBe("kling-3.0:6s:1080p")
    })

    it("a mode that is not Kling's (a videoSize) is ignored", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false, undefined, "high")).toBe("kling-3.0:5s:1080p")
    })
  })

  // --- Seedance v1: one row per length and resolution, at the resolution the run renders ---
  describe("Seedance v1 rows at the length and resolution it renders", () => {
    const MODES = ["image-to-video", "text-to-video"] as const

    it.each([
      ["bytedance-lite", ["480p", "720p", "1080p"]],
      ["bytedance-pro", ["480p", "720p", "1080p"]],
      ["bytedance-pro-fast", ["720p", "1080p"]],
    ] as const)("%s: a row for each length and resolution, the same from text and from an image", (provider, resolutions) => {
      for (const mode of MODES) for (const seconds of [5, 10]) for (const resolution of resolutions) {
        expect(buildVideoCreditModelIdentifier(provider, seconds, undefined, mode, undefined, resolution)).toBe(`${provider}:${seconds}s:${resolution}`)
      }
    })

    it.each([
      ["bytedance-lite", "image-to-video", "480p"],
      ["bytedance-lite", "text-to-video", "720p"],
      ["bytedance-pro", "image-to-video", "480p"],
      ["bytedance-pro", "text-to-video", "720p"],
      ["bytedance-pro-fast", "image-to-video", "720p"],
    ] as const)("%s %s with nothing set is 5 s at %s, the clip it renders", (provider, mode, resolution) => {
      expect(buildVideoCreditModelIdentifier(provider, undefined, undefined, mode)).toBe(`${provider}:5s:${resolution}`)
      expect(videoGenerationCreditId({ provider, nodeType: mode })).toBe(`${provider}:5s:${resolution}`)
      expect(seedanceV1RenderResolution(provider, mode, undefined)).toBe(resolution)
    })

    it("a length it does not render is the nearest one it does; a resolution it lacks is its default", () => {
      expect(buildVideoCreditModelIdentifier("bytedance-pro", 7, undefined, "image-to-video", undefined, "720p")).toBe("bytedance-pro:5s:720p")
      expect(buildVideoCreditModelIdentifier("bytedance-pro", 8, undefined, "image-to-video", undefined, "1080P")).toBe("bytedance-pro:10s:1080p")
      expect(buildVideoCreditModelIdentifier("bytedance-lite", 5, undefined, "text-to-video", undefined, "4k")).toBe("bytedance-lite:5s:720p")
      expect(buildVideoCreditModelIdentifier("bytedance-pro-fast", 5, undefined, "image-to-video", undefined, "480p")).toBe("bytedance-pro-fast:5s:720p")
    })

    it("both levers move the price", () => {
      for (const provider of SEEDANCE_V1_PROVIDERS) expect(VIDEO_VARIABLE_PRICING[provider]).toBe("duration+resolution")
    })
  })

  // --- Kling 3 Omni: one row per second, at its resolution, with and without sound ---
  describe("kling-3-omni per-second rows at its resolution and sound", () => {
    const id = (seconds: number | undefined, audio: { sound?: boolean; generateAudio?: boolean }, resolution?: string) =>
      buildVideoCreditModelIdentifier("kling-3-omni", seconds, audio, "image-to-video", undefined, resolution)

    it.each([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])("%ss names its own second at each resolution, with and without sound", (s) => {
      for (const resolution of ["720p", "1080p"]) {
        expect(id(s, { generateAudio: false }, resolution)).toBe(`kling-3-omni:${s}s:${resolution}`)
        expect(id(s, { generateAudio: true }, resolution)).toBe(`kling-3-omni:${s}s:${resolution}:audio`)
      }
    })

    it("a setting left out is named as it renders: 5 s, 720p, with sound", () => {
      expect(id(undefined, {})).toBe("kling-3-omni:5s:720p:audio")
      expect(id(8, {})).toBe("kling-3-omni:8s:720p:audio")
      expect(id(8, {}, "1080p")).toBe("kling-3-omni:8s:1080p:audio")
      expect(id(8, { generateAudio: false })).toBe("kling-3-omni:8s:720p")
    })

    it("a resolution it does not have is priced as the 720p it renders", () => {
      expect(id(5, { generateAudio: false }, "480p")).toBe("kling-3-omni:5s:720p")
      expect(id(5, { generateAudio: false }, "1080P")).toBe("kling-3-omni:5s:1080p")
    })

    it("a length outside 3-15 s is priced as the nearest one it renders", () => {
      expect(id(1, { generateAudio: false })).toBe("kling-3-omni:3s:720p")
      expect(id(30, { generateAudio: false })).toBe("kling-3-omni:15s:720p")
    })

    it("its own switch wins over a `sound` left over from another model", () => {
      expect(id(5, { generateAudio: false, sound: true })).toBe("kling-3-omni:5s:720p")
      expect(id(5, { generateAudio: true, sound: false })).toBe("kling-3-omni:5s:720p:audio")
      expect(id(5, { sound: false })).toBe("kling-3-omni:5s:720p")
    })
  })

  // --- Audio addon ---
  describe("audio addon", () => {
    it("kling-3.0 + sound=true appends :audio", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, true)).toBe("kling-3.0:5s:1080p:audio")
    })

    it("kling + sound=true appends :audio", () => {
      expect(buildVideoCreditModelIdentifier("kling", 5, true)).toBe("kling:5s:audio")
    })

    it("kling-3.0 + sound UNDEFINED appends :audio (model default is audio ON)", () => {
      // The provider layer generates audio when the caller expressed no intent
      // (models.ts extraParams.sound: true + kling3-client `?? true`). Billing
      // must mirror that via capability defaultOn — reserving the no-audio
      // tier against an audio-on generation was a silent under-bill.
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, undefined)).toBe("kling-3.0:5s:1080p:audio")
    })

    it("kling (2.6) + sound UNDEFINED does not append :audio (model default is OFF)", () => {
      expect(buildVideoCreditModelIdentifier("kling", 5, undefined)).toBe("kling:5s")
    })

    it("kling-3.0 + sound=false does not append :audio", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false)).toBe("kling-3.0:5s:1080p")
    })

    it("non-audio provider + sound=true does not append :audio", () => {
      expect(buildVideoCreditModelIdentifier("minimax", 5, true)).toBe("minimax")
    })
  })

  // --- Mode addon ---
  describe("mode addon", () => {
    it("non-mode provider ignores mode param", () => {
      expect(buildVideoCreditModelIdentifier("kling", 5, false, undefined, "high")).toBe("kling:5s")
    })
  })

  // --- T2V credit overrides ---
  describe("T2V credit overrides", () => {
    it('grok + text-to-video prices on the "grok-i2v" rows, at the 720p a text run renders when it names no size', () => {
      expect(buildVideoCreditModelIdentifier("grok", 6, false, "text-to-video")).toBe(
        "grok-i2v:6s:720p",
      )
    })

    it("grok + text-to-video respects duration tiers of grok-i2v", () => {
      expect(buildVideoCreditModelIdentifier("grok", 10, false, "text-to-video")).toBe(
        "grok-i2v:10s:720p",
      )
    })

    it("wan + text-to-video returns wan-t2v's row for its length, at 1080p when none is named", () => {
      expect(buildVideoCreditModelIdentifier("wan", 10, false, "text-to-video")).toBe("wan-t2v:10s:1080p")
    })

    it("wan-turbo + text-to-video returns wan-turbo-t2v's 5 s row, at 720p when none is named", () => {
      expect(buildVideoCreditModelIdentifier("wan-turbo", 10, false, "text-to-video")).toBe(
        "wan-turbo-t2v:5s:720p",
      )
    })

    it("grok + image-to-video does NOT apply T2V override (grok is not duration-priced)", () => {
      expect(buildVideoCreditModelIdentifier("grok", 6, false, "image-to-video")).toBe("grok")
    })

    it("provider without T2V override + text-to-video behaves normally", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 5, false, "text-to-video")).toBe(
        "kling-3.0:5s:1080p",
      )
    })
  })

  // --- String duration parsing ---
  describe("duration parsing", () => {
    it('string duration "10" is parsed as number 10', () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", "10", false)).toBe("kling-3.0:10s:1080p")
    })

    it('string duration "5" works', () => {
      expect(buildVideoCreditModelIdentifier("kling", "5")).toBe("kling:5s")
    })

    it("NaN duration defaults to the model's default (5s)", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", "abc", false)).toBe("kling-3.0:5s:1080p")
    })

    it("undefined duration defaults to the model's default (5s)", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", undefined, false)).toBe("kling-3.0:5s:1080p")
    })

    it("a duration under the shortest clip is charged as the shortest (3s)", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 1, false)).toBe("kling-3.0:3s:1080p")
    })
  })

  // --- seedance (Seedance 1.5, retired 2026-10-25) ---
  describe("a retired seedance is priced as the seedance-2-mini it runs as", () => {
    it.each([
      [4, undefined],
      [8, undefined],
      [12, "720p"],
      [8, "480p"],
    ] as const)("%ss %s", (duration, resolution) => {
      for (const nodeType of ["image-to-video", "text-to-video"] as const) {
        const asMini = buildVideoCreditModelIdentifier("seedance-2-mini", duration, undefined, nodeType, undefined, resolution)
        expect(buildVideoCreditModelIdentifier("seedance", duration, undefined, nodeType, undefined, resolution)).toBe(asMini)
        expect(asMini.startsWith("seedance-2-mini")).toBe(true)
      }
    })
  })

  // --- Other duration-priced providers ---
  describe("other duration-priced providers", () => {
    it("kling 5s", () => {
      expect(buildVideoCreditModelIdentifier("kling", 5)).toBe("kling:5s")
    })

    it("kling 10s", () => {
      expect(buildVideoCreditModelIdentifier("kling", 10)).toBe("kling:10s")
    })

    it("kling-turbo 5s and 10s, whatever sound is asked: it is silent", () => {
      expect(buildVideoCreditModelIdentifier("kling-turbo", 5)).toBe("kling-turbo:5s")
      expect(buildVideoCreditModelIdentifier("kling-turbo", 10)).toBe("kling-turbo:10s")
      expect(buildVideoCreditModelIdentifier("kling-turbo", 10, true)).toBe("kling-turbo:10s")
      expect(buildVideoCreditModelIdentifier("kling-turbo", undefined)).toBe("kling-turbo:5s")
    })

    it("hailuo-2.3-pro 6s", () => {
      expect(buildVideoCreditModelIdentifier("hailuo-2.3-pro", 6)).toBe("hailuo-2.3-pro:6s")
    })

    it("hailuo-2.3-pro 3s falls into 6s tier", () => {
      expect(buildVideoCreditModelIdentifier("hailuo-2.3-pro", 3)).toBe("hailuo-2.3-pro:6s")
    })

    it("hailuo-standard 10s", () => {
      expect(buildVideoCreditModelIdentifier("hailuo-standard", 10)).toBe("hailuo-standard:10s")
    })

    it.each([
      // provider, resolution, duration, mode, id
      ["hailuo-2.3", "768P", 6, "image-to-video", "hailuo-2.3:6s"],
      ["hailuo-2.3", "768P", 10, "image-to-video", "hailuo-2.3:10s"],
      ["hailuo-2.3", "1080P", 6, "image-to-video", "hailuo-2.3:6s:1080p"],
      ["hailuo-2.3", "1080P", 10, "image-to-video", "hailuo-2.3:6s:1080p"], // 1080P renders 6s only
      ["hailuo-2.3-pro", "768P", 6, "image-to-video", "hailuo-2.3-pro:6s"],
      ["hailuo-2.3-pro", "768P", 10, "image-to-video", "hailuo-2.3-pro:10s"],
      ["hailuo-2.3-pro", "1080p", 6, "image-to-video", "hailuo-2.3-pro:6s:1080p"],
      ["hailuo-standard", "512P", 6, "image-to-video", "hailuo-standard:6s:512p"],
      ["hailuo-standard", "512P", 10, "image-to-video", "hailuo-standard:10s:512p"],
      ["hailuo-standard", "768P", 6, "image-to-video", "hailuo-standard:6s"],
      ["hailuo-standard", "768P", 10, "image-to-video", "hailuo-standard:10s"],
      ["hailuo-standard", "512P", 6, "text-to-video", "hailuo-standard:6s"], // text renders 768P
      ["hailuo-standard", "512P", 10, "text-to-video", "hailuo-standard:10s"],
    ] as const)("%s %s %ss (%s) is priced at the clip it renders", (provider, resolution, duration, mode, id) => {
      expect(buildVideoCreditModelIdentifier(provider, duration, undefined, mode, undefined, resolution)).toBe(id)
    })

    it.each(["hailuo-2.3", "hailuo-2.3-pro", "hailuo-standard"])("%s with no resolution, no length or neither is the 768P, 6s render", (provider) => {
      expect(buildVideoCreditModelIdentifier(provider)).toBe(`${provider}:6s`)
      expect(buildVideoCreditModelIdentifier(provider, 10)).toBe(`${provider}:10s`)
      expect(buildVideoCreditModelIdentifier(provider, undefined, undefined, undefined, undefined, "4k")).toBe(`${provider}:6s`)
      expect(videoGenerationCreditId({ provider })).toBe(`${provider}:6s`)
      expect(pricedVideoSelection({ provider })).toMatchObject({ resolution: "768P", duration: 6 })
    })

    it("a 1080P run asked for 10s sends and is told 6s", () => {
      const priced = pricedVideoSelection({ provider: "hailuo-2.3", resolution: "1080P", duration: 10 })
      expect(priced.duration).toBe(6)
      expect(priced.adjustments).toEqual([expect.objectContaining({ field: "duration", from: 10, to: 6 })])
    })

    it("a Generate Video node asked for 512P is quoted at the 768P it renders from text", () => {
      const quoted = (nodeType: "image-to-video" | "text-to-video") => videoGenerationCreditId({ provider: "hailuo-standard", resolution: "512P", duration: 6, nodeType })
      expect(quoted("text-to-video")).toBe("hailuo-standard:6s")
      expect(quoted("image-to-video")).toBe("hailuo-standard:6s:512p")
    })

    it("wan-i2v 15s", () => {
      expect(buildVideoCreditModelIdentifier("wan-i2v", 15)).toBe("wan-i2v:15s:720p")
    })

    it("grok-i2v 6s, at the 480p an image run renders when it names no size", () => {
      expect(buildVideoCreditModelIdentifier("grok-i2v", 6)).toBe("grok-i2v:6s:480p")
    })

    it("grok-i2v 15s is charged as the 10s clip it renders (it offers 6s and 10s only)", () => {
      expect(buildVideoCreditModelIdentifier("grok-i2v", 15)).toBe("grok-i2v:10s:480p")
    })
  })

  // --- Combined audio + duration edge case ---
  describe("combined suffixes", () => {
    it("kling-3.0 10s with audio", () => {
      expect(buildVideoCreditModelIdentifier("kling-3.0", 10, true)).toBe("kling-3.0:10s:1080p:audio")
    })

    it("kling 10s with audio", () => {
      expect(buildVideoCreditModelIdentifier("kling", 10, true)).toBe("kling:10s:audio")
    })

  })

  // --- Seedance 2 / 2-fast resolution × video-ref matrix ---
  describe("seedance-2 family (resolution + video-ref)", () => {
    describe("seedance-2 (no video ref)", () => {
      it("480p 4s -> :4s:480p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 4, false, undefined, undefined, "480p", false),
        ).toBe("seedance-2:4s:480p")
      })

      it("720p 8s -> :8s:720p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 8, false, undefined, undefined, "720p", false),
        ).toBe("seedance-2:8s:720p")
      })

      it("1080p 8s -> :8s:1080p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 8, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2:8s:1080p")
      })

      it("1080p 4s -> :4s:1080p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 4, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2:4s:1080p")
      })

      it("1080p 12s -> :12s:1080p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 12, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2:12s:1080p")
      })

      it("1080p 15s -> :15s:1080p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 15, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2:15s:1080p")
      })

      it("unknown resolution falls back to 480p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 8, false, undefined, undefined, "unknown", false),
        ).toBe("seedance-2:8s:480p")
      })

      it("undefined resolution is priced at the 720p it renders", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 8, false, undefined, undefined, undefined, false),
        ).toBe("seedance-2:8s:720p")
      })
    })

    describe("seedance-2 (with video ref)", () => {
      it("1080p 8s -> :8s:1080p-ref", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 8, false, undefined, undefined, "1080p", true),
        ).toBe("seedance-2:8s:1080p-ref")
      })

      it("720p 4s -> :4s:720p-ref", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 4, false, undefined, undefined, "720p", true),
        ).toBe("seedance-2:4s:720p-ref")
      })

      it("1080p 15s -> :15s:1080p-ref", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2", 15, false, undefined, undefined, "1080p", true),
        ).toBe("seedance-2:15s:1080p-ref")
      })
    })

    describe("seedance-2-fast (no 1080p SKU — stale 1080p clamps to 720p)", () => {
      it("1080p 8s no-ref clamps -> :8s:720p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2-fast", 8, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2-fast:8s:720p")
      })

      it("1080p 8s with ref clamps -> :8s:720p-ref", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2-fast", 8, false, undefined, undefined, "1080p", true),
        ).toBe("seedance-2-fast:8s:720p-ref")
      })

      it("1080p 12s no-ref clamps -> :12s:720p", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2-fast", 12, false, undefined, undefined, "1080p", false),
        ).toBe("seedance-2-fast:12s:720p")
      })

      it("720p 8s no-ref -> :8s:720p (supported tier passes through)", () => {
        expect(
          buildVideoCreditModelIdentifier("seedance-2-fast", 8, false, undefined, undefined, "720p", false),
        ).toBe("seedance-2-fast:8s:720p")
      })
    })

    describe.each(["seedance-2", "seedance-2-fast", "seedance-2-mini"])("%s: one id per second of length", (model) => {
      const build = (duration: number | undefined, resolution?: string, hasVideoRef = false) =>
        buildVideoCreditModelIdentifier(model, duration, undefined, undefined, undefined, resolution, hasVideoRef)

      it("4 to 15 s each name their own row, with and without a reference video", () => {
        for (let seconds = 4; seconds <= 15; seconds++) {
          expect(build(seconds, "480p")).toBe(`${model}:${seconds}s:480p`)
          expect(build(seconds, "720p", true)).toBe(`${model}:${seconds}s:720p-ref`)
          // No resolution named: the 720p it renders.
          expect(build(seconds)).toBe(`${model}:${seconds}s:720p`)
        }
      })

      it("a length it does not render is priced at the nearest one it does", () => {
        expect(build(3, "720p")).toBe(`${model}:4s:720p`)
        expect(build(20, "720p")).toBe(`${model}:15s:720p`)
      })
    })
  })
})

// ---------------------------------------------------------------------------
// buildMotionCreditModelIdentifier
// ---------------------------------------------------------------------------
describe("buildMotionCreditModelIdentifier", () => {
  // --- Kling 3.0 ---
  describe("kling-3.0", () => {
    it("720p 10s returns kling-3.0-motion:10s (no resolution suffix for 720p)", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 10)).toBe(
        "kling-3.0-motion:10s",
      )
    })

    it("1080p 10s returns kling-3.0-motion:1080p:10s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "1080p", 10)).toBe(
        "kling-3.0-motion:1080p:10s",
      )
    })

    it("720p 5s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 5)).toBe(
        "kling-3.0-motion:5s",
      )
    })

    it("1080p 5s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "1080p", 5)).toBe(
        "kling-3.0-motion:1080p:5s",
      )
    })

    it("720p 15s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 15)).toBe(
        "kling-3.0-motion:15s",
      )
    })

    it("1080p 30s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "1080p", 30)).toBe(
        "kling-3.0-motion:1080p:30s",
      )
    })
  })

  // --- Non-kling-3.0 providers (kling 2.6) ---
  describe("non-kling-3.0 providers", () => {
    it("kling 720p 10s returns motion-transfer:10s", () => {
      expect(buildMotionCreditModelIdentifier("kling", "720p", 10)).toBe("motion-transfer:10s")
    })

    it("kling 1080p 10s returns motion-transfer:1080p:10s", () => {
      expect(buildMotionCreditModelIdentifier("kling", "1080p", 10)).toBe(
        "motion-transfer:1080p:10s",
      )
    })

    it("kling 720p 5s", () => {
      expect(buildMotionCreditModelIdentifier("kling", "720p", 5)).toBe("motion-transfer:5s")
    })

    it("kling 1080p 30s", () => {
      expect(buildMotionCreditModelIdentifier("kling", "1080p", 30)).toBe(
        "motion-transfer:1080p:30s",
      )
    })
  })

  // --- Wan Animate Move ---
  describe("wan-animate-move", () => {
    it("runs at 720p only: 480p and 580p are sent and named as 720p, and say so", () => {
      for (const size of ["480p", "580p"]) {
        expect(buildMotionCreditModelIdentifier("wan-animate-move", size)).toBe("wan-animate-move:720p")
        const sized = motionTransferResolution("wan-animate-move", size)
        expect(sized.resolution).toBe("720p")
        expect(sized.adjustments.map(({ field, from, to }) => ({ field, from, to }))).toEqual([{ field: "resolution", from: size, to: "720p" }])
      }
    })

    it("720p returns composite identifier", () => {
      expect(buildMotionCreditModelIdentifier("wan-animate-move", "720p")).toBe(
        "wan-animate-move:720p",
      )
    })

    it("ignores videoDuration (resolution-based pricing only)", () => {
      expect(buildMotionCreditModelIdentifier("wan-animate-move", "720p", 30)).toBe(
        "wan-animate-move:720p",
      )
    })
  })

  // --- Wan Animate Replace ---
  describe("wan-animate-replace", () => {
    it("480p returns base identifier", () => {
      expect(buildMotionCreditModelIdentifier("wan-animate-replace", "480p")).toBe(
        "wan-animate-replace",
      )
    })

    it("580p returns composite identifier", () => {
      expect(buildMotionCreditModelIdentifier("wan-animate-replace", "580p")).toBe(
        "wan-animate-replace:580p",
      )
    })

    it("720p returns composite identifier", () => {
      expect(buildMotionCreditModelIdentifier("wan-animate-replace", "720p")).toBe(
        "wan-animate-replace:720p",
      )
    })
  })

  // --- A size the model does not have (decided 2026-11-12) ---
  describe("a size the model does not have", () => {
    it("Wan Animate at 1080p runs, and is priced, as 720p, and says so", () => {
      for (const provider of ["wan-animate-move", "wan-animate-replace"]) {
        expect(buildMotionCreditModelIdentifier(provider, "1080p")).toBe(`${provider}:720p`)
        const sized = motionTransferResolution(provider, "1080p")
        expect(sized.resolution).toBe("720p")
        expect(sized.adjustments.map(({ field, from, to }) => ({ field, from, to }))).toEqual([{ field: "resolution", from: "1080p", to: "720p" }])
      }
    })

    it("Wan Animate's own sizes are kept, with nothing to say", () => {
      for (const size of ["480p", "580p", "720p"]) {
        expect(motionTransferResolution("wan-animate-replace", size)).toEqual({ resolution: size, adjustments: [] })
      }
    })

    it("the Kling motion models are sent the size they name, as before (their price is the same either way)", () => {
      for (const provider of ["kling", "kling-3.0"]) {
        for (const size of ["480p", "580p", "720p", "1080p"]) {
          expect(motionTransferResolution(provider, size), `${provider} ${size}`).toEqual({ resolution: size, adjustments: [] })
        }
      }
      expect(buildMotionCreditModelIdentifier("kling", "480p")).toBe("motion-transfer:10s")
      expect(buildMotionCreditModelIdentifier("kling-3.0", "1080p")).toBe("kling-3.0-motion:1080p:10s")
    })
  })

  // --- Duration tier matching ---
  describe("duration tier matching", () => {
    it("3s falls into 5s tier", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 3)).toBe(
        "kling-3.0-motion:5s",
      )
    })

    it("7s falls into 10s tier", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 7)).toBe(
        "kling-3.0-motion:10s",
      )
    })

    it("12s falls into 15s tier", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 12)).toBe(
        "kling-3.0-motion:15s",
      )
    })

    it("25s falls into 30s tier", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 25)).toBe(
        "kling-3.0-motion:30s",
      )
    })

    it("exceeding max tier clamps to 30s", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", 60)).toBe(
        "kling-3.0-motion:30s",
      )
    })
  })

  // --- Default duration ---
  describe("default duration", () => {
    it("no videoDuration defaults to 10 (falls into 10s tier)", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p")).toBe("kling-3.0-motion:10s")
    })

    it("no videoDuration for kling defaults to 10", () => {
      expect(buildMotionCreditModelIdentifier("kling", "720p")).toBe("motion-transfer:10s")
    })
  })

  // --- NaN handling ---
  describe("NaN handling", () => {
    it("NaN videoDuration defaults to 10", () => {
      expect(buildMotionCreditModelIdentifier("kling-3.0", "720p", NaN)).toBe(
        "kling-3.0-motion:10s",
      )
    })
  })
})

// ---------------------------------------------------------------------------
// gemini-omni-video credit identifier
// ---------------------------------------------------------------------------
describe("gemini-omni-video", () => {
  const id = (opts: { duration?: number | string; resolution?: string; hasVideoRef?: boolean; nodeType?: "image-to-video" | "text-to-video" }) =>
    buildVideoCreditModelIdentifier("gemini-omni-video", opts.duration, undefined, opts.nodeType ?? "image-to-video", undefined, opts.resolution, opts.hasVideoRef)

  it.each([["720p", ""], ["1080p", "1080p:"], ["4k", "4k:"]])("prices %s by duration tier, on its own rows", (resolution, prefix) => {
    for (const duration of [4, 6, 8, 10]) {
      expect(id({ duration, resolution })).toBe(`gemini-omni-video:${prefix}${duration}`)
    }
  })
  it("a video edit is one id at its resolution until its clip is measured, whatever the duration field says", () => {
    expect(id({ duration: 8, resolution: "720p", hasVideoRef: true })).toBe("gemini-omni-video:vref")
    expect(id({ duration: 8, resolution: "1080p", hasVideoRef: true })).toBe("gemini-omni-video:1080p:vref")
    expect(id({ duration: 8, resolution: "4k", hasVideoRef: true })).toBe("gemini-omni-video:4k:vref")
  })
  it.each([["720p", ""], ["1080p", "1080p:"], ["4k", "4k:"]])("a measured edit at %s is priced by the seconds of the clip edited", (resolution, prefix) => {
    const edit = (clipSec: number) => geminiOmniEditCreditId("gemini-omni-video", clipSec, resolution)
    for (let sec = 1; sec <= 10; sec++) expect(edit(sec), String(sec)).toBe(`gemini-omni-video:${prefix}vref:${sec}s`)
    // Rounded up to a whole second, with a hair of container overhang forgiven.
    expect([3.2, 6.6, 8.04].map(edit)).toEqual([`gemini-omni-video:${prefix}vref:4s`, `gemini-omni-video:${prefix}vref:7s`, `gemini-omni-video:${prefix}vref:8s`])
  })
  it("a measured edit at a resolution left out or not listed is priced at 720p, what it renders", () => {
    for (const resolution of [undefined, "", "480p", "2k"]) {
      expect(geminiOmniEditCreditId("gemini-omni-video", 6, resolution), String(resolution)).toBe("gemini-omni-video:vref:6s")
    }
  })
  it("edits at least 1 s and at most the widest window, which a clip of unknown length counts as", () => {
    const widest = videoSourceTrimMaxSec("gemini-omni-video")
    expect(widest).toBe(10)
    for (const [clipSec, sec] of [[0.4, 1], [1, 1], [10.04, 10], [40, widest], [Number.NaN, widest], [Number.POSITIVE_INFINITY, widest]] as const) {
      expect(geminiOmniEditSec("gemini-omni-video", clipSec), String(clipSec)).toBe(sec)
    }
  })
  it("every Omni model prices an edit on its source clip, and no other model does", () => {
    expect(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2", "seedance-2", undefined].map(geminiOmniBillsSourceClip)).toEqual([true, true, true, false, false])
    // All are measured before they are priced; only Flash 1.2 prices a new clip per second too.
    expect(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2"].map(billsReferenceVideoSeconds)).toEqual([true, true, true])
    expect(["gemini-omni-video", "gemini-omni-flash", "gemini-omni-flash-1-2"].map(isGeminiOmniPerSecondProvider)).toEqual([false, false, true])
  })
  it("a resolution left out, or one the model does not list, is priced at 720p, what it renders", () => {
    for (const resolution of [undefined, "", "480p", "2k"]) {
      expect(id({ duration: 6, resolution }), String(resolution)).toBe("gemini-omni-video:6")
      expect(id({ duration: 6, resolution, hasVideoRef: true }), String(resolution)).toBe("gemini-omni-video:vref")
    }
  })
  it("snaps off-tier durations to nearest allowed tier (never :5)", () => {
    expect(id({ duration: 5, resolution: "720p" })).toBe("gemini-omni-video:4")
    expect(id({ duration: 12, resolution: "720p" })).toBe("gemini-omni-video:10")
  })
  it("defaults to tier 8 when duration is undefined", () => {
    expect(id({ resolution: "720p" })).toBe("gemini-omni-video:8")
  })
  it("works on the text-to-video path too", () => {
    expect(id({ duration: 6, resolution: "720p", nodeType: "text-to-video" })).toBe("gemini-omni-video:6")
  })
})

// ---------------------------------------------------------------------------
// gemini-omni-flash credit identifier — the family branch reaches the sibling
// ---------------------------------------------------------------------------
// The Omni branch used to compare against the literal "gemini-omni-video" and
// hardcode that prefix in every returned string. It now asks
// isGeminiOmniProvider() and TEMPLATES the prefix, so this block is the proof
// that the refactor actually reaches the second SKU (the block above proves it
// stayed behaviour-neutral for the first). A flash run that fell through to the
// DURATION_PRICED gate would return the BARE id and reserve an 8 s 720p clip's
// price for a 4K 10s render.
describe("gemini-omni-flash", () => {
  const id = (opts: { duration?: number | string; resolution?: string; hasVideoRef?: boolean; nodeType?: "image-to-video" | "text-to-video" }) =>
    buildVideoCreditModelIdentifier("gemini-omni-flash", opts.duration, undefined, opts.nodeType ?? "image-to-video", undefined, opts.resolution, opts.hasVideoRef)

  it.each([["720p", ""], ["1080p", "1080p:"], ["4k", "4k:"]])("prices %s by duration tier, on its own rows", (resolution, prefix) => {
    for (const duration of [4, 6, 8, 10]) {
      expect(id({ duration, resolution })).toBe(`gemini-omni-flash:${prefix}${duration}`)
    }
  })
  it.each([["720p", ""], ["1080p", "1080p:"], ["4k", "4k:"]])("a video edit at %s is one id until its clip is measured, then the seconds of the clip edited", (resolution, prefix) => {
    expect(id({ duration: 8, resolution, hasVideoRef: true })).toBe(`gemini-omni-flash:${prefix}vref`)
    expect([1, 3.2, 8.04, 10, 40, Number.NaN].map((clipSec) => geminiOmniEditCreditId("gemini-omni-flash", clipSec, resolution)))
      .toEqual([1, 4, 8, 10, 10, 10].map((sec) => `gemini-omni-flash:${prefix}vref:${sec}s`))
  })
  it("snaps off-tier durations to nearest allowed tier (never :5)", () => {
    expect(id({ duration: 5, resolution: "720p" })).toBe("gemini-omni-flash:4")
    expect(id({ duration: 12, resolution: "720p" })).toBe("gemini-omni-flash:10")
  })
  it("defaults to tier 8 when duration is undefined", () => {
    expect(id({ resolution: "720p" })).toBe("gemini-omni-flash:8")
  })
  it("works on the text-to-video path too", () => {
    expect(id({ duration: 6, resolution: "720p", nodeType: "text-to-video" })).toBe("gemini-omni-flash:6")
  })
  it("never falls through to the bare id (the pre-refactor failure mode)", () => {
    for (const d of [undefined, 4, 6, 8, 10, 5, 12]) {
      for (const r of [undefined, "720p", "1080p", "4k"]) {
        expect(id({ duration: d, resolution: r })).not.toBe("gemini-omni-flash")
      }
    }
  })
})

// ---------------------------------------------------------------------------
// resolveNormalizedImageGen
// ---------------------------------------------------------------------------
describe("resolveNormalizedImageGen", () => {
  it("snaps an off-list aspect ratio and reports it", () => {
    const out = resolveNormalizedImageGen({
      provider: "gpt-image-2",
      aspectRatio: "3:2",
      resolution: "4K",
      refCount: 0,
      swapToI2i: true,
    })
    // 3:2 is not in GPT_IMAGE_2_RATIOS -> allowed[0] ("auto"), which renders
    // 4K too: the size, and so the price, stay as asked.
    expect(out.aspectRatio).toBe("auto")
    expect(out.resolution).toBe("4K")
    expect(out.identifier).toBe("gpt-image-2:4K")
    expect(out.adjustments.map((a) => a.field)).toEqual(["aspectRatio"])
  })

  it("prices the SNAPPED resolution — GPT Image 2.5 Flare at 9:8 + 2K reserves the 1K tier", () => {
    const out = resolveNormalizedImageGen({
      provider: "gpt-image-2-5-flare",
      aspectRatio: "9:8",
      resolution: "2K",
      refCount: 0,
      swapToI2i: true,
    })
    expect(out.resolution).toBe("1K")
    expect(out.identifier).toBe("gpt-image-2-5-flare")
  })

  it("prices gpt-image-2 at auto and 1:1 at the size asked", () => {
    for (const [aspectRatio, resolution, id] of [["auto", "2K", "gpt-image-2:2K"], ["auto", "4K", "gpt-image-2:4K"], ["1:1", "4K", "gpt-image-2:4K"]] as const) {
      const out = resolveNormalizedImageGen({ provider: "gpt-image-2", aspectRatio, resolution, refCount: 0, swapToI2i: true })
      expect(out.resolution).toBe(resolution)
      expect(out.identifier).toBe(id)
      expect(out.adjustments).toEqual([])
    }
  })

  it("drops a lever the model does not have, and reports it", () => {
    const out = resolveNormalizedImageGen({
      provider: "recraft-upscale",
      aspectRatio: "16:9",
      refCount: 0,
    })
    expect(out.aspectRatio).toBeUndefined()
    expect(out.adjustments).toHaveLength(1)
    expect(out.adjustments[0].field).toBe("aspectRatio")
    expect(out.adjustments[0].to).toBeUndefined()
  })

  // grok-i2i deliberately has NO `aspectRatios` on its catalog entry, and that
  // is the HONEST declaration: KIE's grok-imagine/image-to-image schema accepts
  // only prompt / image_urls / nsfw_checker — there is no aspect_ratio param
  // (https://docs.kie.ai/market/grok-imagine/image-to-image.md). That is why
  // kie/models.ts gives it `extraParams: {}` while its t2i sibling gets
  // `{ aspect_ratio: "16:9" }`, and why kie/CLAUDE.md lists grok-i2i under
  // "No aspect ratio control". Declaring the t2i ratios here to "preserve" a
  // caller's value would put a lie in the catalog and keep forwarding a param
  // the endpoint ignores; dropping it and disclosing that via `adjustments` is
  // the correct behaviour. Do not "fix" this by adding GROK_RATIOS.
  it("drops the aspect ratio when grok auto-swaps to its ratio-less i2i sibling", () => {
    const out = resolveNormalizedImageGen({
      provider: "grok",
      aspectRatio: "16:9",
      refCount: 1,
      swapToI2i: true,
    })
    expect(out.modelId).toBe("grok-i2i")
    expect(out.aspectRatio).toBeUndefined()
    expect(out.adjustments).toHaveLength(1)
    expect(out.adjustments[0].field).toBe("aspectRatio")
    expect(out.adjustments[0].from).toBe("16:9")
    expect(out.adjustments[0].to).toBeUndefined()
    expect(out.identifier).toBe("grok-i2i")
  })

  it("snaps against the i2i variant when the T2I provider auto-swaps", () => {
    const out = resolveNormalizedImageGen({
      provider: "gpt-image-2",
      aspectRatio: "3:4",
      refCount: 2,
      swapToI2i: true,
    })
    expect(out.modelId).toBe("gpt-image-2-i2i")
    expect(out.aspectRatio).toBe("3:4")
    expect(out.adjustments).toEqual([])
  })

  it("coerces non-string levers to undefined (the preHandler runs pre-Zod)", () => {
    const out = resolveNormalizedImageGen({
      provider: "gpt-image-2",
      aspectRatio: 169,
      resolution: null,
      quality: {},
      refCount: 0,
    })
    expect(out.aspectRatio).toBeUndefined()
    expect(out.resolution).toBeUndefined()
    expect(out.quality).toBeUndefined()
    expect(out.adjustments).toEqual([])
    expect(out.identifier).toBe("gpt-image-2")
  })

  it("passes an unknown model id through untouched", () => {
    const out = resolveNormalizedImageGen({
      provider: "not-a-model",
      aspectRatio: "13:7",
      resolution: "9K",
      refCount: 0,
    })
    expect(out.aspectRatio).toBe("13:7")
    expect(out.resolution).toBe("9K")
    expect(out.adjustments).toEqual([])
    expect(out.identifier).toBe("not-a-model")
  })
})

// Regression pins: identifiers that are correct TODAY must be byte-identical
// once resolveImageGenCreditIdentifier delegates through the normalizer.
describe("resolveImageGenCreditIdentifier is unchanged for already-valid input", () => {
  it.each([
    [{ provider: "flux-2-max", refCount: 3, swapToI2i: true }, "flux-2-max:1MP:3ref"],
    [{ provider: "flux-2-max", resolution: "4 MP", refCount: 8, swapToI2i: true }, "flux-2-max:4MP:8ref"],
    [{ provider: "flux-2-pro", refCount: 0, swapToI2i: true }, "flux-2-pro:1MP:0ref"],
    [{ provider: "seedream-5-lite", refCount: 1, swapToI2i: true }, "seedream-5-lite-i2i"],
    [{ provider: "seedream", quality: "high", refCount: 0, swapToI2i: true }, "seedream:high"],
    [{ provider: "gpt-image", quality: "high", refCount: 0, swapToI2i: true }, "gpt-image:high"],
    [{ provider: "flux", resolution: "2K", refCount: 0, swapToI2i: true }, "flux:2K"],
    [{ provider: "nano-banana-pro", resolution: "4K", refCount: 0, swapToI2i: true }, "nano-banana-pro:4K"],
    [{ provider: "gpt-image-2", resolution: "4K", aspectRatio: "16:9", refCount: 0, swapToI2i: true }, "gpt-image-2:4K"],
    [{ provider: "ideogram-v3", renderingSpeed: "TURBO", refCount: 0, swapToI2i: true }, "ideogram-v3:TURBO"],
    [{ provider: undefined, refCount: 0, swapToI2i: true }, "nano-banana"],
  ] as const)("%o -> %s", (opts, expected) => {
    expect(resolveImageGenCreditIdentifier({ ...opts } as Parameters<typeof resolveImageGenCreditIdentifier>[0])).toBe(expected)
  })
})

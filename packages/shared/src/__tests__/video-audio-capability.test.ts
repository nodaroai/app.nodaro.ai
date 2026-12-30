import { describe, it, expect } from "vitest"
import {
  VIDEO_AUDIO_CAPABILITY,
  getVideoAudioCapability,
  videoModelSupportsAudio,
  videoModelCanSpeakDialogue,
  applyVideoAudioToggle,
  videoAudioIntent,
  videoAudioPricedOn,
  AUDIO_ADDON_PROVIDERS,
  VEO_PROVIDERS,
  SEEDANCE_2_PROVIDERS,
  isSeedance2Provider,
  VIDEO_REF_LIMITS_BY_PROVIDER,
  SEEDANCE_2_REF_LIMITS,
} from "../model-constants.js"

describe("getVideoAudioCapability", () => {
  it("returns native_speech (always on) for the VEO family", () => {
    for (const m of ["veo3_lite"]) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).toBe("native_speech")
      expect(cap.alwaysOn, m).toBe(true)
    }
  })

  it("returns native_speech (sound toggle, cost-affecting) for KIE Kling", () => {
    // Probe-verified 2026-07-16: scripted quoted dialogue comes back verbatim
    // with articulated lips on the KIE path for BOTH kling (2.6) and kling-3.0.
    for (const m of ["kling", "kling-3.0"]) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).toBe("native_speech")
      expect(cap.field, m).toBe("sound")
      expect(cap.affectsCost, m).toBe(true)
    }
  })

  it("returns native_speech (`audio` lever, cost-affecting, on by default) for kling-3-omni", () => {
    const cap = getVideoAudioCapability("kling-3-omni")
    expect(cap.mode).toBe("native_speech")
    expect(cap.field).toBe("audio")
    // Sound raises the per-second rate: every row has an `:audio` twin.
    expect(cap.affectsCost).toBe(true)
    expect(cap.defaultOn).toBe(true)
    // Its own switch, read before `sound`.
    expect(cap.readsGenerateAudio).toBe("first")
  })

  it("defaultOn mirrors each model's own config default", () => {
    // kling-3.0 generates audio unless explicitly disabled (models.ts
    // extraParams.sound: true + kling3-client `?? true`); kling 2.6 defaults off.
    expect(getVideoAudioCapability("kling-3.0").defaultOn).toBe(true)
    expect(getVideoAudioCapability("kling").defaultOn).toBeUndefined()
  })

  it("returns audio_driven for Seedance 2.0", () => {
    for (const m of ["seedance-2", "seedance-2-fast"]) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).toBe("audio_driven")
      expect(cap.field, m).toBe("generateAudio")
    }
  })

  it("returns ambient with the `audio` field for the Wan 3.0 family", () => {
    // Wan 3.0's lever is literally `input.audio` — neither `sound` nor
    // `generate_audio`. Classified "ambient", NOT audio_driven: the KIE schema
    // documents no dialogue guarantee, and reference audio is a generic
    // conditioning array rather than a verified lip-sync transport.
    for (const m of ["wan-3", "wan-3-prime"]) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).toBe("ambient")
      expect(cap.field, m).toBe("audio")
      expect(cap.defaultOn, m).toBe(true)
      // Audio is priced into the uniform per-second rate — no `:audio` composite.
      expect(cap.affectsCost, m).toBeUndefined()
    }
  })

  it("returns ambient (always on) for both Gemini Omni SKUs", () => {
    // Google's own docs: "By default the model will try to generate an
    // appropriate audio track for a video." Not `none` — the catalog has said
    // "native audio" since the SKUs landed, and this map was the one place that
    // disagreed, so every reader of it described the models as silent.
    //
    // Not `native_speech` either: the SAME page scopes dialogue to a path we do
    // not drive — "Multi-turn voice extension: Generating spoken dialogue or
    // speech is supported when extending previously generated videos via
    // multi-turn (`previous_interaction_id`)" — and KIE's createTask schema
    // exposes no such field. Same bar Wan 3.0 was held to.
    for (const m of ["gemini-omni-video", "gemini-omni-flash"]) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).toBe("ambient")
      // No on/off parameter anywhere in the KIE input schema ⇒ alwaysOn, no field.
      expect(cap.alwaysOn, m).toBe(true)
      expect(cap.field, m).toBeUndefined()
      expect(cap.affectsCost, m).toBeUndefined()
    }
  })

  it("the two Omni SKUs never disagree — they are one model at two speeds", () => {
    expect(VIDEO_AUDIO_CAPABILITY["gemini-omni-flash"]).toEqual(VIDEO_AUDIO_CAPABILITY["gemini-omni-video"])
  })

  it("defaults to none for silent / unknown / undefined models", () => {
    for (const m of [
      "minimax",
      "hailuo-2.3",
      "wan-i2v",
      "grok-i2v",
      "runway",
      "pika",
      "totally-unknown-model",
      undefined,
    ]) {
      expect(getVideoAudioCapability(m).mode, String(m)).toBe("none")
    }
  })
})

describe("videoModelSupportsAudio", () => {
  it("is true for any model with an audio mode, false for silent", () => {
    expect(videoModelSupportsAudio("veo3_lite")).toBe(true)
    expect(videoModelSupportsAudio("kling-3.0")).toBe(true)
    expect(videoModelSupportsAudio("kling-3-omni")).toBe(true)
    expect(videoModelSupportsAudio("seedance-2")).toBe(true)
    expect(videoModelSupportsAudio("gemini-omni-video")).toBe(true)
    expect(videoModelSupportsAudio("gemini-omni-flash")).toBe(true)
    expect(videoModelSupportsAudio("minimax")).toBe(false)
    expect(videoModelSupportsAudio(undefined)).toBe(false)
  })
})

describe("videoModelCanSpeakDialogue", () => {
  it("is true only for native_speech + audio_driven models", () => {
    expect(videoModelCanSpeakDialogue("veo3_lite")).toBe(true)
    expect(videoModelCanSpeakDialogue("seedance-2")).toBe(true)
    expect(videoModelCanSpeakDialogue("seedance-2-fast")).toBe(true)
    expect(videoModelCanSpeakDialogue("seedance-2-mini")).toBe(true)
    // Kling 2.6 / 3.0 / Omni speak scripted dialogue natively (probe-verified
    // 2026-07-16) — the Story→Video auto-pick uses in-model speech + revoice.
    expect(videoModelCanSpeakDialogue("kling")).toBe(true)
    expect(videoModelCanSpeakDialogue("kling-3.0")).toBe(true)
    expect(videoModelCanSpeakDialogue("kling-3-omni")).toBe(true)
    // Gemini Omni generates an audio track on every render, but its documented
    // dialogue path is multi-turn extension, which our transport cannot reach.
    expect(videoModelCanSpeakDialogue("gemini-omni-video")).toBe(false)
    expect(videoModelCanSpeakDialogue("gemini-omni-flash")).toBe(false)
    expect(videoModelCanSpeakDialogue("minimax")).toBe(false)
    expect(videoModelCanSpeakDialogue(undefined)).toBe(false)
  })
})

describe("seedance-2-mini is a full Seedance 2 family member", () => {
  it("is in the family set — drives the Frames/References mode toggle", () => {
    expect(SEEDANCE_2_PROVIDERS.has("seedance-2-mini")).toBe(true)
    expect(isSeedance2Provider("seedance-2-mini")).toBe(true)
  })
  it("carries the full multimodal reference caps (9 images / 3 videos / 3 audio)", () => {
    expect(VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2-mini"]).toEqual(SEEDANCE_2_REF_LIMITS)
    expect(VIDEO_REF_LIMITS_BY_PROVIDER["seedance-2-mini"]).toEqual({ images: 9, videos: 3, audio: 3 })
  })
})

describe("VIDEO_AUDIO_CAPABILITY internal consistency", () => {
  it("every AUDIO_ADDON provider is cost-affecting on the canonical `sound` intent", () => {
    // The billing-critical invariant: the `:audio` surcharge keys off `sound`,
    // so every surcharged model must declare audio, be marked cost-affecting
    // (applyVideoAudioToggle then reads ONLY `sound` for it and refuses the
    // generateAudio alias), and have a switch to write it to — Kling's wire
    // key is `sound`, PixVerse V6 Max's `generate_audio_switch`, Kling 3
    // Omni's `generate_audio`. A billed/generated divergence is then
    // structurally impossible.
    for (const m of AUDIO_ADDON_PROVIDERS) {
      const cap = getVideoAudioCapability(m)
      expect(cap.mode, m).not.toBe("none")
      expect(cap.field, m).toBeDefined()
      expect(cap.alwaysOn, m).toBeUndefined()
      expect(cap.affectsCost, m).toBe(true)
      for (const sound of [true, false]) {
        const viaSound: Record<string, unknown> = {}
        applyVideoAudioToggle(viaSound, m, { sound })
        expect(Object.values(viaSound), m).toEqual([sound])
      }
      // The alias turns the switch only on a model that declares it reads it
      // (PixVerse V6 Max, Kling 3 Omni) — its price reads the same field
      // (videoAudioIntent).
      const viaAlias: Record<string, unknown> = {}
      applyVideoAudioToggle(viaAlias, m, { generateAudio: true })
      expect(Object.values(viaAlias), m).toEqual(cap.readsGenerateAudio ? [true] : [])
    }
    expect(getVideoAudioCapability("kling").field).toBe("sound")
    expect(getVideoAudioCapability("kling-3.0").field).toBe("sound")
    expect(getVideoAudioCapability("kling").readsGenerateAudio).toBeUndefined()
    expect(getVideoAudioCapability("kling-3.0").readsGenerateAudio).toBeUndefined()
  })

  it("every VEO provider is native_speech", () => {
    for (const m of VEO_PROVIDERS) {
      expect(getVideoAudioCapability(m).mode, m).toBe("native_speech")
    }
  })

  it("every Seedance-2 provider is audio_driven", () => {
    for (const m of SEEDANCE_2_PROVIDERS) {
      expect(getVideoAudioCapability(m).mode, m).toBe("audio_driven")
    }
  })

  it("affectsCost is set only for AUDIO_ADDON providers", () => {
    for (const [model, cap] of Object.entries(VIDEO_AUDIO_CAPABILITY)) {
      if (cap.affectsCost) expect(AUDIO_ADDON_PROVIDERS.has(model), model).toBe(true)
    }
  })

  it("a user-controllable mode declares which field carries the toggle", () => {
    for (const [model, cap] of Object.entries(VIDEO_AUDIO_CAPABILITY)) {
      // alwaysOn models (VEO) have no toggle; everything else with audio must
      // name the provider option field so the UI + worker wire the right one.
      if (cap.mode !== "none" && !cap.alwaysOn) {
        expect(cap.field, model).toBeDefined()
      }
    }
  })
})

describe("applyVideoAudioToggle — neutral audio intent → per-model KIE field", () => {
  it("maps the neutral toggle onto Kling's `sound` field", () => {
    const input: Record<string, unknown> = {}
    applyVideoAudioToggle(input, "kling", { sound: true })
    expect(input.sound).toBe(true)
    expect(input.generate_audio).toBeUndefined()
  })

  it("maps the neutral toggle onto Seedance's `generate_audio` field (the Studio bug)", () => {
    // Studio sends ONLY `sound`, but Seedance's lever is `generate_audio`.
    // Pre-fix the toggle was silently dropped on Seedance; it must now reach
    // generate_audio in BOTH directions.
    const on: Record<string, unknown> = {}
    applyVideoAudioToggle(on, "seedance-2", { sound: true })
    expect(on.generate_audio).toBe(true)
    expect(on.sound).toBeUndefined()

    const off: Record<string, unknown> = {}
    applyVideoAudioToggle(off, "seedance-2", { sound: false })
    expect(off.generate_audio).toBe(false)

    const mini: Record<string, unknown> = {}
    applyVideoAudioToggle(mini, "seedance-2-mini", { sound: true })
    expect(mini.generate_audio).toBe(true)
  })

  it("maps the neutral toggle onto Wan 3.0's `audio` field", () => {
    // The dispatcher used to be a two-way if/else whose `else` wrote
    // `input.sound` — a field the Wan 3.0 contract does not have, so the
    // toggle would have been silently dropped.
    const on: Record<string, unknown> = {}
    applyVideoAudioToggle(on, "wan-3", { sound: true })
    expect(on.audio).toBe(true)
    expect(on.sound).toBeUndefined()
    expect(on.generate_audio).toBeUndefined()

    const off: Record<string, unknown> = {}
    applyVideoAudioToggle(off, "wan-3-prime", { sound: false })
    expect(off.audio).toBe(false)

    // Not cost-affecting, so the legacy alias is honoured too.
    const alias: Record<string, unknown> = {}
    applyVideoAudioToggle(alias, "wan-3", { generateAudio: true })
    expect(alias.audio).toBe(true)

    // No intent → the model's own default (KIE `audio: true`) is left alone.
    const neutral: Record<string, unknown> = {}
    applyVideoAudioToggle(neutral, "wan-3", {})
    expect(neutral).toEqual({})
  })

  it("accepts `generateAudio` as a legacy alias on FREE models (Seedance)", () => {
    const input: Record<string, unknown> = {}
    applyVideoAudioToggle(input, "seedance-2-mini", { generateAudio: true })
    expect(input.generate_audio).toBe(true)
  })

  it("IGNORES the `generateAudio` alias on cost-affecting Kling — only `sound` toggles it", () => {
    // Kling's audio is a credit surcharge keyed off `sound`. If the model honoured
    // `generateAudio` too, a generateAudio-driven enable would generate (cost-affecting)
    // audio the `sound`-keyed surcharge never billed. So the alias is gated off here.
    const aliasOnly: Record<string, unknown> = {}
    applyVideoAudioToggle(aliasOnly, "kling", { generateAudio: true })
    expect(aliasOnly).toEqual({}) // no enable from the alias alone

    const canonical: Record<string, unknown> = {}
    applyVideoAudioToggle(canonical, "kling", { sound: true, generateAudio: false })
    expect(canonical.sound).toBe(true) // the canonical lever still works (and wins)
  })

  it("is a no-op for always-on VEO — there is no user toggle to honour", () => {
    const input: Record<string, unknown> = {}
    applyVideoAudioToggle(input, "veo3_lite", { sound: false })
    expect(input).toEqual({})
  })

  it("is a no-op for always-on Gemini Omni — the KIE schema has no audio lever", () => {
    const input: Record<string, unknown> = {}
    applyVideoAudioToggle(input, "gemini-omni-video", { sound: false })
    applyVideoAudioToggle(input, "gemini-omni-flash", { generateAudio: true })
    expect(input).toEqual({})
  })

  it("is a no-op for silent / unknown models (not in the capability table)", () => {
    const input: Record<string, unknown> = {}
    applyVideoAudioToggle(input, "minimax", { sound: true })
    applyVideoAudioToggle(input, undefined, { sound: true })
    expect(input).toEqual({})
  })

  it("leaves the model's own default untouched when no intent is expressed", () => {
    const input: Record<string, unknown> = { generate_audio: true }
    applyVideoAudioToggle(input, "seedance-2", {})
    expect(input.generate_audio).toBe(true)
  })
})

describe("readsGenerateAudio", () => {
  it("is declared by a cost-affecting model that reads it too, or by one whose own switch it is", () => {
    const declaring = Object.entries(VIDEO_AUDIO_CAPABILITY).filter(([, cap]) => cap.readsGenerateAudio)
    expect(declaring.map(([m, cap]) => [m, cap.readsGenerateAudio])).toEqual([["kling-3-omni", "first"], ["kling-4-5-preview", "first"], ["pixverse-v6-max", true]])
    for (const [m, cap] of declaring) {
      expect(cap.field, m).toBeDefined()
      // The node's switch writes `generateAudio`; the model's own wire key is `audio` or `generate_audio`.
      if (cap.readsGenerateAudio === "first") expect(["audio", "generateAudio"], m).toContain(cap.field)
      else expect([cap.affectsCost, AUDIO_ADDON_PROVIDERS.has(m)], m).toEqual([true, true])
    }
  })

  it("\"first\" reads the model's own switch before a `sound` left over from another model", () => {
    const omni = "kling-3-omni"
    for (const on of [true, false]) {
      const input: Record<string, unknown> = {}
      applyVideoAudioToggle(input, omni, { generateAudio: on, sound: !on })
      expect(input).toEqual({ audio: on })
      expect(videoAudioIntent(omni, { generateAudio: on, sound: !on })).toBe(on)
      expect(videoAudioPricedOn(omni, { generateAudio: on, sound: !on })).toBe(on)
      expect(videoAudioIntent(omni, { sound: on })).toBe(on)
      // Everywhere else `sound` is canonical and wins.
      expect(videoAudioIntent("pixverse-v6-max", { generateAudio: on, sound: !on })).toBe(!on)
    }
    expect(videoAudioIntent(omni, {})).toBeUndefined()
    expect(videoAudioPricedOn(omni, {})).toBe(true)
  })

  it("Kling 4.5 Preview reads its own switch first, with no price of its own for sound", () => {
    const provider = "kling-4-5-preview"
    for (const on of [true, false]) {
      expect(videoAudioIntent(provider, { generateAudio: on, sound: !on })).toBe(on)
      expect(videoAudioIntent(provider, { sound: on })).toBe(on)
    }
    expect(AUDIO_ADDON_PROVIDERS.has(provider)).toBe(false)
  })
})

import { describe, it, expect } from "vitest"
import { EXECUTION_DATA_KEYS } from "../node-runtime-keys.js"
import {
  extractPresetData,
  PRESET_EXCLUDED_KEYS,
  PRESET_APPLY_CLEAR_KEYS,
  PRESET_LEVER_GROUPS,
  presetApplyClearKeys,
  presetLeverClearKeys,
  presetDataMatches,
} from "../node-preset-extract.js"

describe("EXECUTION_DATA_KEYS", () => {
  it("is non-empty and contains known result keys", () => {
    expect(EXECUTION_DATA_KEYS.size).toBeGreaterThan(20)
    for (const k of ["generatedResults", "currentJobId", "executionStatus", "activeResultIndex"]) {
      expect(EXECUTION_DATA_KEYS.has(k)).toBe(true)
    }
  })
})

describe("extractPresetData", () => {
  it("keeps config fields, drops runtime + label + fieldMappings", () => {
    const out = extractPresetData({
      label: "My Node",
      prompt: "a cat",
      provider: "nano-banana",
      aspectRatio: "16:9",
      negativePrompt: "",
      seed: 0,
      expandPrompt: false,
      fieldMappings: { prompt: "node_3" },
      generatedResults: [{ url: "x" }],
      currentJobId: "job_1",
      executionStatus: "completed",
      activeResultIndex: 2,
    })
    expect(out).toEqual({
      prompt: "a cat",
      provider: "nano-banana",
      aspectRatio: "16:9",
      negativePrompt: "",
      seed: 0,
      expandPrompt: false,
    })
  })

  it("preserves empty/false/zero values so apply reproduces saved state", () => {
    const out = extractPresetData({ a: "", b: false, c: 0, d: null })
    expect(out).toEqual({ a: "", b: false, c: 0, d: null })
  })

  it("excludes every EXECUTION_DATA_KEYS member", () => {
    const input: Record<string, unknown> = { keep: 1 }
    for (const k of EXECUTION_DATA_KEYS) input[k] = "runtime"
    const out = extractPresetData(input)
    expect(out).toEqual({ keep: 1 })
  })

  it("does not mutate its input", () => {
    const input = { prompt: "x", label: "y" }
    extractPresetData(input)
    expect(input).toEqual({ prompt: "x", label: "y" })
  })

  it("PRESET_EXCLUDED_KEYS contains label, fieldMappings, and __activePresetId", () => {
    expect(PRESET_EXCLUDED_KEYS.has("label")).toBe(true)
    expect(PRESET_EXCLUDED_KEYS.has("fieldMappings")).toBe(true)
    expect(PRESET_EXCLUDED_KEYS.has("__activePresetId")).toBe(true)
  })

  it("excludes the UI-only __promptFinalView field (per-field final-view toggle state)", () => {
    expect(PRESET_EXCLUDED_KEYS.has("__promptFinalView")).toBe(true)
    const out = extractPresetData({ prompt: "x", __promptFinalView: ["prompt"] })
    expect(out).toEqual({ prompt: "x" })
  })

  it("drops graph-topology + DB-reference fields but keeps manual reference urls", () => {
    const out = extractPresetData({
      prompt: "a",
      // manual, self-contained inputs — KEEP
      referenceImageUrl: "https://r2/x.png",
      referenceImageUrls: [{ id: "t1", url: "https://r2/y.png" }],
      // graph wiring / DB references / identity — DROP
      referenceImageOrder: ["t1"],
      referenceOrder: ["t1"],
      connectedMediaOrder: ["n2"],
      connectedRefImageOrder: ["n3"],
      characterDefinitionIds: ["char-1"],
      suppressedCanonicalCharacterIds: ["char-2"],
      suppressedCanonicalLocationIds: ["loc-1"],
      identityMeta: [{ imageIndex: 0, label: "x" }],
      extraRefs: [{ url: "https://r2/z.png", characterSlug: "@bob" }],
    })
    expect(out).toEqual({
      prompt: "a",
      referenceImageUrl: "https://r2/x.png",
      referenceImageUrls: [{ id: "t1", url: "https://r2/y.png" }],
    })
  })

  it("drops structural identifiers (router routes, sub-workflow ports, teleport channel)", () => {
    const out = extractPresetData({
      mode: "radio", // router non-structural config — KEEP
      routes: [{ id: "default_a", name: "Route A", active: true }],
      routeId: "r1",
      routeIds: ["r1", "r2"],
      ports: [{ id: "p1", name: "Input", mediaType: "any" }],
      inputPorts: [{ id: "p2" }],
      outputPorts: [{ id: "p3" }],
      channel: "A",
      channelColor: "#f59e0b",
    })
    expect(out).toEqual({ mode: "radio" })
  })

  it("drops generated composer-plan state (motionPlan + lottieUrl) but keeps the prompt", () => {
    const out = extractPresetData({
      motionPrompt: "x",
      engine: "lottie",
      motionPlan: { layers: [{ ind: 1 }], slots: {} },
      lottieUrl: "https://r2.example/lottie/abc.json",
    })
    expect(out).toEqual({ motionPrompt: "x", engine: "lottie" })
  })

  it("excludes every generated composer-plan field for all composer node types", () => {
    const input: Record<string, unknown> = { keep: 1 }
    // every plan field (sceneGraph/effectPlan/overlayPlan/titlePlan/motionPlan/compositePlan) + lottieUrl
    for (const k of PRESET_APPLY_CLEAR_KEYS) input[k] = "generated"
    expect(extractPresetData(input)).toEqual({ keep: 1 })
  })
})

describe("an audio-locked use-case node's memory is never a preset setting", () => {
  it("a preset saved from an audio-locked Clip Pack or Tighten Episode carries no settingsBeforeAudio", () => {
    const clipPack = extractPresetData({ label: "Clip Pack", count: 6, framing: null, captions: false, settingsBeforeAudio: { framing: { aspect: "16:9", layout: "grid" }, captions: true } }, "clip-pack")
    expect(clipPack).toEqual({ count: 6, framing: null, captions: false })
    const tighten = extractPresetData({ label: "T", output: "audio", captions: false, settingsBeforeAudio: { output: "video", captions: true } }, "tighten-episode")
    expect(tighten).not.toHaveProperty("settingsBeforeAudio")
    expect(PRESET_EXCLUDED_KEYS.has("settingsBeforeAudio")).toBe(true)
  })

  it("a preset saved from a use-case node carries neither its recordings order (this node's wiring) nor its last run's cameras report", () => {
    const tighten = extractPresetData({
      label: "T", output: "video", cameras: { wide: 2 }, mediaOrder: ["cam-a", "cam-b"],
      useCaseCameras: { speakers: [{ speaker: "speaker_0", ordinal: 1, camera: 2, marginDb: 7 }], syncNotes: [], mapNotes: [] },
    }, "tighten-episode")
    expect(tighten).toEqual({ output: "video", cameras: { wide: 2 } })
    expect(PRESET_EXCLUDED_KEYS.has("mediaOrder")).toBe(true)
    expect(PRESET_EXCLUDED_KEYS.has("useCaseCameras")).toBe(true)
  })
})

describe("PRESET_EXCLUDED_KEYS ⊇ PRESET_APPLY_CLEAR_KEYS", () => {
  it("every clear-on-apply key is also capture-excluded (one source covers save + import + override)", () => {
    for (const k of PRESET_APPLY_CLEAR_KEYS) {
      expect(PRESET_EXCLUDED_KEYS.has(k), `${k} must be capture-excluded`).toBe(true)
    }
  })
})

describe("presetDataMatches", () => {
  it("true when every preset key matches the node value (extra node keys ignored)", () => {
    expect(
      presetDataMatches(
        { prompt: "a", provider: "flux", seed: 5, __activePresetId: "x" },
        { prompt: "a", provider: "flux" },
      ),
    ).toBe(true)
  })

  it("false when a preset-defined key differs", () => {
    expect(presetDataMatches({ prompt: "b", provider: "flux" }, { prompt: "a", provider: "flux" })).toBe(false)
  })

  it("false when a preset key is missing on the node", () => {
    expect(presetDataMatches({ prompt: "a" }, { prompt: "a", provider: "flux" })).toBe(false)
  })

  it("deep-compares nested arrays/objects", () => {
    expect(presetDataMatches({ refs: [{ url: "u" }] }, { refs: [{ url: "u" }] })).toBe(true)
    expect(presetDataMatches({ refs: [{ url: "u" }] }, { refs: [{ url: "v" }] })).toBe(false)
  })

  it("empty preset data matches anything", () => {
    expect(presetDataMatches({ prompt: "a" }, {})).toBe(true)
  })
})

describe("presetApplyClearKeys", () => {
  const staticKeys = [...PRESET_APPLY_CLEAR_KEYS]
  const hasAffixes = (keys: readonly string[]) =>
    keys.includes("promptPrefix") && keys.includes("promptSuffix")

  it("always includes every static clear key, whatever the preset ships", () => {
    for (const data of [
      {},
      { prompt: "a cat" },
      { promptPrefix: "Cinematic 35mm still of" },
      { promptSuffix: ", golden hour" },
      { prompt: "a cat", promptPrefix: "PRE", promptSuffix: "POST" },
      { provider: "flux", aspectRatio: "16:9" },
    ]) {
      const keys = presetApplyClearKeys(data)
      for (const k of staticKeys) expect(keys, `${k} missing for ${JSON.stringify(data)}`).toContain(k)
    }
  })

  it("owns no prompt content -> does NOT clear the affixes (settings-only preset)", () => {
    expect(hasAffixes(presetApplyClearKeys({}))).toBe(false)
    expect(hasAffixes(presetApplyClearKeys({ provider: "flux", seed: 3 }))).toBe(false)
    // exactly the static set, nothing added
    expect([...presetApplyClearKeys({ provider: "flux" })].sort()).toEqual([...staticKeys].sort())
  })

  it("ships `prompt` -> clears BOTH affixes (the stale-prefix hazard)", () => {
    expect(hasAffixes(presetApplyClearKeys({ prompt: "a cat" }))).toBe(true)
  })

  it("ships an affix -> clears both affixes (the other one is then re-set by the spread)", () => {
    expect(hasAffixes(presetApplyClearKeys({ promptPrefix: "PRE" }))).toBe(true)
    expect(hasAffixes(presetApplyClearKeys({ promptSuffix: "POST" }))).toBe(true)
  })

  it("ships prompt AND affixes -> clears both affixes", () => {
    expect(hasAffixes(presetApplyClearKeys({ prompt: "a cat", promptPrefix: "PRE", promptSuffix: "POST" }))).toBe(true)
  })

  it("never lists `prompt` itself — it is overwritten only when the preset ships it", () => {
    for (const data of [{}, { prompt: "a cat" }, { promptPrefix: "PRE" }]) {
      expect(presetApplyClearKeys(data)).not.toContain("prompt")
    }
  })

  it("treats an explicit `undefined` value as NOT owning prompt content", () => {
    expect(hasAffixes(presetApplyClearKeys({ prompt: undefined }))).toBe(false)
    expect(hasAffixes(presetApplyClearKeys({ promptPrefix: undefined }))).toBe(false)
  })

  it("does not mutate PRESET_APPLY_CLEAR_KEYS", () => {
    presetApplyClearKeys({ prompt: "a cat" })
    expect([...PRESET_APPLY_CLEAR_KEYS].sort()).toEqual([...staticKeys].sort())
    expect(PRESET_APPLY_CLEAR_KEYS).not.toContain("promptPrefix")
    expect(PRESET_APPLY_CLEAR_KEYS).not.toContain("promptSuffix")
  })
})

describe("Scene3D presets", () => {
  it("excludes and clears revision history and object bindings while retaining the brief", () => {
    const state = { scenePrompt: "A dolly shot", scenePlan: { revisionId: "r1" }, sceneHistory: [{ context: { prompt: "old private brief", references: [{ url: "https://example.com/old.png" }] } }], scenePendingPlan: {}, sceneJobBaseRevisionId: "r1", expectedRevisionId: "r1", lockedObjectIds: ["old-object"], selectedObjectIds: ["old-object"], referenceRoles: { source: "layout" }, referenceObjectIds: { source: "old-object" }, changeSummary: "Old edit" }
    expect(extractPresetData(state)).toEqual({ scenePrompt: "A dolly shot" })
    for (const key of Object.keys(state).filter((key) => key !== "scenePrompt")) {
      expect(presetApplyClearKeys({ scenePrompt: "New scene" })).toContain(key)
    }
    expect(presetApplyClearKeys({ scenePrompt: "New scene" })).toContain("promptPrefix")
  })
})

describe("caption lever group (applying a caption preset over another)", () => {
  // The values of the Hook Plate, Body Captions and Clean Subtitles presets in @nodaro/prompts.
  const HOOK_PLATE = { style: "subtitle", look: "clean", position: "top", positionY: 20, fontSize: 32, fontWeight: 800, maxWordsPerLine: 4, color: "#111111", backgroundColor: "#FFFFFF", autoTranscribe: false }
  const BODY = { style: "word-highlight", look: "outline", position: "bottom", positionY: 72, fontSize: 32, maxWordsPerLine: 3, color: "#FFFFFF", autoTranscribe: true }
  const CLEAN = { style: "subtitle", position: "bottom", fontSize: 32, color: "#FFFFFF", autoTranscribe: true }
  const apply = (node: Record<string, unknown>, preset: Record<string, unknown>, nodeType?: string) => ({
    ...node,
    ...Object.fromEntries(presetApplyClearKeys(preset, nodeType).map((k) => [k, undefined])),
    ...preset,
  })

  it("Body Captions over Hook Plate clears the plate's backgroundColor and fontWeight", () => {
    const after = apply(HOOK_PLATE, BODY, "add-captions")
    expect(after.backgroundColor).toBeUndefined()
    expect(after.fontWeight).toBeUndefined()
    expect(after.look).toBe("outline")
  })

  it("Clean Subtitles over Hook Plate clears backgroundColor, look, positionY, fontWeight and maxWordsPerLine", () => {
    const after = apply(HOOK_PLATE, CLEAN, "add-captions")
    for (const k of ["backgroundColor", "look", "positionY", "fontWeight", "maxWordsPerLine"]) expect(after[k], k).toBeUndefined()
    expect(after.position).toBe("bottom")
  })

  it("an existing caption preset over a clean node leaves no lever set", () => {
    const after = apply({ style: "subtitle" }, CLEAN, "add-captions")
    for (const k of PRESET_LEVER_GROUPS["add-captions"]!) expect(after[k], k).toBeUndefined()
    expect(after).toMatchObject(CLEAN)
  })

  it("never clears a lever the preset sets", () => {
    for (const k of presetLeverClearKeys(HOOK_PLATE, "add-captions")) expect(HOOK_PLATE).not.toHaveProperty(k)
  })

  it("empty preset data clears no group member", () => {
    expect(presetLeverClearKeys({}, "add-captions")).toEqual([])
    expect(presetLeverClearKeys({ style: undefined }, "add-captions")).toEqual([])
  })

  it("a node type with no group, or no node type, behaves as today", () => {
    expect(presetLeverClearKeys(CLEAN, "generate-image")).toEqual([])
    expect(presetLeverClearKeys(CLEAN)).toEqual([])
    expect([...presetApplyClearKeys(CLEAN, "generate-image")].sort()).toEqual([...PRESET_APPLY_CLEAR_KEYS].sort())
    expect([...presetApplyClearKeys(CLEAN)].sort()).toEqual([...PRESET_APPLY_CLEAR_KEYS].sort())
  })

  it("a hand-set fontFamily is cleared by any caption preset that does not set it (the stated cost)", () => {
    expect(apply({ ...BODY, fontFamily: "Anton" }, CLEAN, "add-captions").fontFamily).toBeUndefined()
  })

  it("an inherited key name is not a node type", () => {
    expect(presetLeverClearKeys(CLEAN, "constructor")).toEqual([])
  })

  it("group members stay capture-included, and PRESET_EXCLUDED_KEYS still covers PRESET_APPLY_CLEAR_KEYS", () => {
    for (const k of PRESET_LEVER_GROUPS["add-captions"]!) expect(PRESET_EXCLUDED_KEYS.has(k), k).toBe(false)
    for (const k of PRESET_APPLY_CLEAR_KEYS) expect(PRESET_EXCLUDED_KEYS.has(k), k).toBe(true)
  })
})

describe("extractPresetData — a type's own run results under generic names", () => {
  it("drops them from that type's preset, and keeps another node's setting of the same name", () => {
    expect(extractPresetData({ quote: { expected: 1 }, voiceId: "v" }, "ugc-clips")).toEqual({ voiceId: "v" })
    expect(extractPresetData({ quote: "a quote to show" }, "some-future-node")).toEqual({ quote: "a quote to show" })
    expect(extractPresetData({ quote: "a quote to show" })).toEqual({ quote: "a quote to show" })
  })
})

describe("the retired model a node was saved on is never a preset setting", () => {
  it("a preset saved from a node remembering a retired model carries the model it runs as, not the memory", () => {
    const preset = extractPresetData({ label: "Shot", provider: "veo3_lite", duration: 8, __retiredChoices: { provider: "veo3.1" } }, "generate-video")
    expect(preset).toEqual({ provider: "veo3_lite", duration: 8 })
    expect(PRESET_EXCLUDED_KEYS.has("__retiredChoices")).toBe(true)
  })
})

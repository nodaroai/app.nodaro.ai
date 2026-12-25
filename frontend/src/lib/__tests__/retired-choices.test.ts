// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import { PRESET_EXCLUDED_KEYS } from "@nodaro/shared/nodes"
import type { NodeUiState } from "@/types/nodes"
import {
  RETIRED_CHOICES_KEY,
  forgetRetiredChoice,
  isVeoExtendNode,
  noticeOfRetiredChoice,
  rememberRetiredChoices,
  repickForgets,
  retiredChoiceOf,
  withPickedChoice,
} from "../retired-choices"

/**
 * What a node was saved on, where that choice is retired: the load remembers
 * it on the node itself, the note under the model reads it, and only a pick in
 * that field or the note's close forgets it.
 */

const node = (id: string, data: Record<string, unknown>) => ({ id, type: "generate-video", data })

it("the memory's key is the one node presets exclude, and the one NodeUiState declares", () => {
  // A compile error here when NodeUiState stops declaring the key.
  const declared: keyof NodeUiState = RETIRED_CHOICES_KEY
  expect(declared).toBe("__retiredChoices")
  expect(PRESET_EXCLUDED_KEYS.has(RETIRED_CHOICES_KEY)).toBe(true)
})

describe("rememberRetiredChoices (the load, on the graph as stored)", () => {
  it("a node saved on a retired model remembers it, by copy, and keeps the retired id where it is", () => {
    const saved = node("v", { provider: "veo3.1", duration: 8 })
    const [loaded] = rememberRetiredChoices([saved])
    expect(loaded!.data).toEqual({ provider: "veo3.1", duration: 8, __retiredChoices: { provider: "veo3.1" } })
    expect(saved.data).not.toHaveProperty(RETIRED_CHOICES_KEY)
  })

  it("every retired id: VEO 3.1 Fast and Quality, Seedance 1.5 Pro, Seedance 2 Extend", () => {
    const out = rememberRetiredChoices(["veo3.1", "veo3", "seedance", "seedance-2-extend"].map((p) => node(p, { provider: p })))
    expect(out.map((n) => retiredChoiceOf(n.data, "provider"))).toEqual(["veo3.1", "veo3", "seedance", "seedance-2-extend"])
  })

  it("a node on a live model, or with no model, is passed through by reference, any memory it holds untouched", () => {
    const live = node("a", { provider: "veo3_lite" })
    const remembering = node("b", { provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } })
    const junk = node("c", { provider: "kling", __retiredChoices: 42 })
    const text = { id: "t", type: "text", data: { text: "veo3.1" } }
    const bare = { id: "e", type: "generate-video", data: undefined }
    const out = rememberRetiredChoices([live, remembering, junk, text, bare])
    expect(out[0]).toBe(live)
    expect(out[1]).toBe(remembering)
    expect(out[2]).toBe(junk)
    expect(out[3]).toBe(text)
    expect(out[4]).toBe(bare)
  })

  it("another spelling of a live model is not retired: a node saved on one remembers nothing", () => {
    const saved = node("k", { provider: "kling-4-5-preview-i2i" })
    expect(rememberRetiredChoices([saved])[0]).toBe(saved)
  })

  it("a node already remembering that very model is passed through by reference", () => {
    const saved = node("v", { provider: "veo3.1", __retiredChoices: { provider: "veo3.1" } })
    expect(rememberRetiredChoices([saved])[0]).toBe(saved)
  })

  it("keeps another field's memory, takes the retired model now saved, and never spreads a memory that is not an object", () => {
    const other = rememberRetiredChoices([node("v", { provider: "veo3", __retiredChoices: { provider: "veo3.1", model: "fast" } })])[0]!
    expect(other.data[RETIRED_CHOICES_KEY]).toEqual({ provider: "veo3", model: "fast" })
    for (const junk of ["veo", 42, ["provider"], null, true]) {
      const [loaded] = rememberRetiredChoices([node("v", { provider: "seedance", __retiredChoices: junk })])
      expect(loaded!.data[RETIRED_CHOICES_KEY]).toEqual({ provider: "seedance" })
    }
  })
})

describe("retiredChoiceOf and noticeOfRetiredChoice (what the note reads)", () => {
  it("names the retired model while the node holds what it runs as", () => {
    const data = { provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } }
    expect(retiredChoiceOf(data, "provider")).toBe("veo3.1")
    const notice = noticeOfRetiredChoice(data, "provider", "veo3_lite")
    expect(notice?.message).toBe("VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price.")
  })

  it("says nothing once the node holds another model, whatever moved it", () => {
    expect(noticeOfRetiredChoice({ __retiredChoices: { provider: "veo3.1" } }, "provider", "kling-4")).toBeUndefined()
  })

  it("says nothing for a node with no memory, or a memory of any other shape", () => {
    const junk: unknown[] = [undefined, null, 42, "veo3.1", ["veo3.1"], {}, { provider: 5 }, { provider: "kling" }, { provider: "veo3_lite" }, { model: "veo3.1" }, { provider: "__proto__" }]
    for (const held of junk) {
      expect(noticeOfRetiredChoice({ provider: "veo3_lite", __retiredChoices: held }, "provider", "veo3_lite"), JSON.stringify(held)).toBeUndefined()
    }
    expect(noticeOfRetiredChoice(undefined, "provider", "veo3_lite")).toBeUndefined()
    expect(noticeOfRetiredChoice("veo3.1", "provider", "veo3_lite")).toBeUndefined()
  })
})

describe("forgetting (a pick, the note's close)", () => {
  it("forgets that field only: the whole memory when it held nothing else", () => {
    expect(forgetRetiredChoice({ __retiredChoices: { provider: "veo3.1" } }, "provider")).toEqual({ __retiredChoices: undefined })
    expect(forgetRetiredChoice({ __retiredChoices: { provider: "veo3.1", model: "fast" } }, "provider")).toEqual({ __retiredChoices: { model: "fast" } })
  })

  it("has nothing to write when the field remembers nothing, or the memory is of another shape", () => {
    expect(forgetRetiredChoice({ provider: "veo3_lite" }, "provider")).toBeUndefined()
    expect(forgetRetiredChoice({ __retiredChoices: { model: "fast" } }, "provider")).toBeUndefined()
    expect(forgetRetiredChoice({ __retiredChoices: 42 }, "provider")).toBeUndefined()
    expect(forgetRetiredChoice(undefined, "aspectRatio")).toBeUndefined()
  })

  it("a pick writes itself and forgets the field's memory in the same write; with none held it is the pick alone", () => {
    const held = { provider: "veo3_lite", __retiredChoices: { provider: "veo3.1" } }
    expect(withPickedChoice(held, "provider", { provider: "kling-4" })).toEqual({ provider: "kling-4", __retiredChoices: undefined })
    // The running model picked again is a pick too.
    expect(withPickedChoice(held, "provider", { provider: "veo3_lite" })).toEqual({ provider: "veo3_lite", __retiredChoices: undefined })
    const pick = { provider: "kling-4" }
    expect(withPickedChoice({ provider: "veo3_lite" }, "provider", pick)).toBe(pick)
    // A pick in another field leaves the model's memory.
    expect(withPickedChoice(held, "aspectRatio", { aspectRatio: "9:16" })).toEqual({ aspectRatio: "9:16" })
  })

  it("a Select's re-pick writes the forgetting, and nothing when nothing is held", () => {
    const write = vi.fn()
    repickForgets({ __retiredChoices: { provider: "veo3" } }, "provider", write)()
    expect(write).toHaveBeenCalledWith({ __retiredChoices: undefined })
    write.mockClear()
    repickForgets({ provider: "veo3_lite" }, "provider", write)()
    expect(write).not.toHaveBeenCalled()
  })
})

/**
 * VEO Extend's retired tiers (decided 2026-12-15): a VEO Extend node saved on
 * `fast` or `quality` remembers it in `model`, the note says it runs as VEO
 * Extend (its one tier, Lite), and only the note's close forgets it.
 */
describe("a VEO Extend node saved on a retired tier", () => {
  const extend = (id: string, data: Record<string, unknown>) => ({ id, type: "extend-video", data: { provider: "veo-extend", ...data } as Record<string, unknown> })
  const FAST = "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price."
  const QUALITY = "VEO Extend Quality is retired. It runs as VEO Extend, at VEO Extend's price."

  it("remembers the tier as stored, by copy, and leaves the tier where it is (the migration after it moves it)", () => {
    const saved = extend("x", { model: "fast", seeds: 12345 })
    const [loaded] = rememberRetiredChoices([saved])
    expect(loaded!.data).toEqual({ provider: "veo-extend", model: "fast", seeds: 12345, __retiredChoices: { model: "fast" } })
    expect(saved.data).not.toHaveProperty(RETIRED_CHOICES_KEY)
    const out = rememberRetiredChoices([extend("q", { model: "quality" }), extend("Q", { model: " Quality " })])
    expect(out.map((n) => retiredChoiceOf(n.data, "model"))).toEqual(["quality", " Quality "])
  })

  it("Lite, no tier, another extend model, another node type: passed through by reference", () => {
    const nodes = [
      extend("lite", { model: "lite" }),
      extend("LITE", { model: "LITE" }),
      extend("none", {}),
      extend("blank", { model: "" }),
      extend("unknown", { model: "ultra" }),
      { id: "runway", type: "extend-video", data: { provider: "runway-extend", model: "fast" } },
      { id: "seedance", type: "extend-video", data: { provider: "seedance-2-5-extend", model: "quality" } },
      { id: "gv", type: "generate-video", data: { provider: "veo3_lite", model: "fast" } },
      { id: "untyped", data: { provider: "veo-extend", model: "fast" } },
    ]
    const out = rememberRetiredChoices(nodes)
    nodes.forEach((n, i) => expect(out[i], n.id).toBe(n))
  })

  it("a node already remembering that very tier is passed through; another field's memory is kept beside it", () => {
    const remembering = extend("x", { model: "quality", __retiredChoices: { model: "quality" } })
    expect(rememberRetiredChoices([remembering])[0]).toBe(remembering)
    const [both] = rememberRetiredChoices([extend("y", { model: "fast", __retiredChoices: { provider: "seedance-2-extend" } })])
    expect(both!.data[RETIRED_CHOICES_KEY]).toEqual({ provider: "seedance-2-extend", model: "fast" })
    const [junk] = rememberRetiredChoices([extend("z", { model: "fast", __retiredChoices: 42 })])
    expect(junk!.data[RETIRED_CHOICES_KEY]).toEqual({ model: "fast" })
  })

  it("the note names the tier while the node holds Lite, the tier it runs as; nothing for any other value", () => {
    expect(noticeOfRetiredChoice({ __retiredChoices: { model: "fast" } }, "model", "lite")?.message).toBe(FAST)
    expect(noticeOfRetiredChoice({ __retiredChoices: { model: "QUALITY" } }, "model", "lite")?.message).toBe(QUALITY)
    for (const current of ["fast", "quality", undefined, "", "LITE"]) {
      expect(noticeOfRetiredChoice({ __retiredChoices: { model: "fast" } }, "model", current), String(current)).toBeUndefined()
    }
    for (const held of [{ model: "lite" }, { model: "ultra" }, { model: 3 }, { provider: "fast" }, { model: "veo3.1" }]) {
      expect(noticeOfRetiredChoice({ __retiredChoices: held }, "model", "lite"), JSON.stringify(held)).toBeUndefined()
    }
    // The model's own note is not the tier's.
    expect(noticeOfRetiredChoice({ __retiredChoices: { model: "fast" } }, "provider", "veo-extend")).toBeUndefined()
  })

  it("the close forgets the tier alone; a pick of the model leaves it", () => {
    expect(forgetRetiredChoice({ __retiredChoices: { model: "fast" } }, "model")).toEqual({ __retiredChoices: undefined })
    expect(forgetRetiredChoice({ __retiredChoices: { model: "fast", provider: "seedance-2-extend" } }, "model")).toEqual({ __retiredChoices: { provider: "seedance-2-extend" } })
    const pick = { provider: "seedance-2-5-extend" }
    expect(withPickedChoice({ provider: "veo-extend", model: "lite", __retiredChoices: { model: "fast" } }, "provider", pick)).toBe(pick)
  })

  it("isVeoExtendNode: an Extend Video node on VEO Extend only", () => {
    expect(isVeoExtendNode("extend-video", { provider: "veo-extend" })).toBe(true)
    expect(isVeoExtendNode("extend-video", { provider: "seedance-2-5-extend" })).toBe(false)
    expect(isVeoExtendNode("extend-video", {})).toBe(false)
    expect(isVeoExtendNode("generate-video", { provider: "veo-extend" })).toBe(false)
    expect(isVeoExtendNode("extend-video", undefined)).toBe(false)
  })
})

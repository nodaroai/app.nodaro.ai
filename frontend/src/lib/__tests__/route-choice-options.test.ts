import { afterEach, describe, expect, it } from "vitest"
import { __resetSurfaceAvailabilityForTests, routeHiddenChoicesOf } from "../surface-availability"
import {
  HIDDEN_ROUTE_ROW,
  isRouteChoiceUnavailable,
  klingPreviewLeversOffered,
  klingPreviewPictureWires, klingPreviewPicturesNotUsed,
  nodeUnavailableRouteChoice,
  offeredRouteOptions,
  routeChoiceRowLock,
  routeChoiceWiringOf,
  routeDraftLeverOffered,
  routeSettingOfField,
  routeSoundSwitch,
} from "../route-choice-options"
import { getQuickConfigs, quickConfigSnapPatch, resolveQuickConfigOptions } from "@/components/nodes/node-quick-configs"

/**
 * The editor's side of the choices a model is not offered right now
 * (lib/route-choice-options.ts): a dropdown leaves a hidden value out; a node
 * that holds one keeps it, shown as unavailable, never moved by a fail-safe.
 * With nothing hidden every option is offered exactly as before.
 */
const SIZES = [{ value: "480p", label: "480p" }, { value: "720p", label: "720p" }, { value: "1080p", label: "1080p" }]

function hide(hiddenChoices: Record<string, Record<string, string[]>>) {
  __resetSurfaceAvailabilityForTests({ nodes: [], models: [], hiddenChoices })
}

afterEach(() => __resetSurfaceAvailabilityForTests(null))

describe("the hidden choices the viewer's answer carries", () => {
  it("are none before the answer, and none for a model that hides nothing", () => {
    expect(routeHiddenChoicesOf("seedance-2-5")).toBeNull()
    hide({ "seedance-2-5": { resolution: ["1080p"] } })
    expect(routeHiddenChoicesOf("seedance-2-5")).toEqual({ resolution: ["1080p"] })
    expect(routeHiddenChoicesOf("seedance-2")).toBeNull()
  })
})

describe("a dropdown's options", () => {
  it("leave out a hidden value, and keep the one the node holds, marked", () => {
    hide({ "seedance-2-5": { resolution: ["1080p"] } })
    const data = { provider: "seedance-2-5", resolution: "720p" }
    expect(offeredRouteOptions("generate-video", data, "resolution", SIZES, "720p").map((o) => o.value)).toEqual(["480p", "720p"])
    const held = offeredRouteOptions("generate-video", { ...data, resolution: "1080p" }, "resolution", SIZES, "1080p")
    expect(held.map((o) => [o.value, o.routeHidden ?? false])).toEqual([["480p", false], ["720p", false], ["1080p", true]])
  })

  it("are the options themselves with nothing hidden, or for another model", () => {
    expect(offeredRouteOptions("generate-video", { provider: "seedance-2-5" }, "resolution", SIZES, "1080p")).toBe(SIZES)
    hide({ "seedance-2-5": { resolution: ["1080p"] } })
    expect(offeredRouteOptions("generate-video", { provider: "seedance-2" }, "resolution", SIZES, "1080p")).toBe(SIZES)
  })

  it("a panel's row lock: not rendered, greyed when held, open otherwise", () => {
    hide({ "seedance-2-5": { duration: ["15", "auto"] } })
    const gv = (provider: string, data: Record<string, unknown> = {}) => ({ nodeType: "generate-video", data: { provider, ...data } })
    expect(routeChoiceRowLock(gv("seedance-2-5"), "duration", 15, 8, "unavailable")).toBe(HIDDEN_ROUTE_ROW)
    expect(routeChoiceRowLock(gv("seedance-2-5"), "duration", "15", 15, "unavailable")).toBe("unavailable")
    expect(routeChoiceRowLock(gv("seedance-2-5"), "duration", -1, -1, "unavailable")).toBe("unavailable")
    expect(routeChoiceRowLock(gv("seedance-2-5"), "duration", 8, 8, "unavailable")).toBeNull()
    expect(routeChoiceRowLock(gv("veo3"), "duration", 15, 8, "unavailable")).toBeNull()
    // A declared edit is judged by its mode: its Auto length stays offered.
    expect(routeChoiceRowLock(gv("seedance-2-5", { referenceTaskType: "edit" }), "duration", -1, 8, "unavailable")).toBeNull()
  })

  it("a node holding a hidden choice is shown as holding it", () => {
    hide({ "seedance-2-5": { sound: ["on"] } })
    expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5", generateAudio: true })).toEqual({ setting: "sound", value: "on" })
    expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5", generateAudio: false })).toBeNull()
    expect(isRouteChoiceUnavailable("generate-video", { provider: "seedance-2-5" }, "sound", true)).toBe(true)
  })

  it("a sound switch cannot be moved onto a hidden value, and says so", () => {
    hide({ "seedance-2-5": { sound: ["on"] } })
    const node = (nodeType: string, provider: string, generateAudio: boolean) => ({ nodeType, data: { provider, generateAudio } })
    expect(routeSoundSwitch(node("generate-video", "seedance-2-5", false), "x")).toEqual({ disabled: true, title: "x" })
    expect(routeSoundSwitch(node("generate-video", "seedance-2-5", true), "x")).toEqual({ title: "x" })
    expect(routeSoundSwitch(node("generate-video", "seedance-2", false), "x")).toEqual({})
    // A Video to Video edit is judged by its mode alone: its sound switch is never held back.
    expect(routeSoundSwitch(node("video-to-video", "seedance-2-5", false), "x")).toEqual({})
  })

  it("the panel sees a hidden kind of input wired into the node, and the mode it makes", () => {
    hide({ "seedance-2-5": { input: ["first-frame"], mode: ["t2v"] } })
    const data = { provider: "seedance-2-5", resolution: "720p" }
    const framed = routeChoiceWiringOf({ id: "gv", type: "generate-video" }, [{ target: "gv", targetHandle: "startFrame" }, { target: "other", targetHandle: "endFrame" }])
    expect(framed).toMatchObject({ firstFrame: true, lastFrame: false })
    expect(nodeUnavailableRouteChoice("generate-video", data, framed)).toEqual({ setting: "input", value: "first-frame" })
    // Words alone make a video from text, which this model is not offered right now.
    expect(nodeUnavailableRouteChoice("generate-video", data, routeChoiceWiringOf({ id: "gv", type: "generate-video" }, []))).toEqual({ setting: "mode", value: "t2v" })
    // A reference picture makes it a run from a picture, which is offered.
    expect(nodeUnavailableRouteChoice("generate-video", data, routeChoiceWiringOf({ id: "gv", type: "generate-video" }, [{ target: "gv", targetHandle: "imageReferences" }]))).toBeNull()
    // Without its wiring only the saved settings are read.
    expect(nodeUnavailableRouteChoice("generate-video", data)).toBeNull()
  })

  it("a setting left unset is shown as the value the run asks (the model's default), as the server judges it", () => {
    hide({ "seedance-2-5": { sound: ["on"] } })
    expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5" })).toEqual({ setting: "sound", value: "on" })
    hide({ "seedance-2-5": { resolution: ["1080p"] } })
    // A draft renders the same take at 1080p when finalized: not offered either.
    expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5", draft: true, resolution: "480p" })).toEqual({ setting: "resolution", value: "1080p" })
    expect(routeDraftLeverOffered("seedance-2-5")).toBe(false)
    expect(routeDraftLeverOffered("seedance-2")).toBe(true)
  })

  it("a lane judged by its mode alone never hides or greys a value of its settings (the host's own decision)", () => {
    hide({ "seedance-2-5": { duration: ["auto", "10", "20"], resolution: ["720p"], aspectRatio: ["16:9"], sound: ["on"] } })
    const lengths = [{ value: -1, label: "Auto" }, { value: 10, label: "10" }, { value: 20, label: "20" }]
    for (const nodeType of ["video-to-video", "extend-video", "lip-sync", "generate-video-pro"]) {
      expect(offeredRouteOptions(nodeType, { provider: "seedance-2-5" }, "duration", lengths, 20)).toBe(lengths)
      expect(offeredRouteOptions(nodeType, { provider: "seedance-2-5" }, "resolution", SIZES, "720p")).toBe(SIZES)
      expect(isRouteChoiceUnavailable(nodeType, { provider: "seedance-2-5" }, "sound", true)).toBe(false)
    }
    // A Seedance edit at Auto length, a voiced run: offered, and nothing shown as unavailable.
    expect(offeredRouteOptions("generate-video", { provider: "seedance-2-5", referenceTaskType: "edit" }, "duration", lengths, -1)).toBe(lengths)
    expect(nodeUnavailableRouteChoice("video-to-video", { provider: "seedance-2-5", duration: -1 })).toBeNull()
    const voiced = { provider: "seedance-2-5", resolution: "720p", dialogue: [{ text: "hi" }], characterVoices: { a: "v" } }
    expect(offeredRouteOptions("generate-video", voiced, "resolution", SIZES, "720p")).toBe(SIZES)
    expect(nodeUnavailableRouteChoice("generate-video", voiced)).toBeNull()
    // Generate Video Pro: its whole length is never judged; the clip lengths its plan states are.
    expect(nodeUnavailableRouteChoice("generate-video-pro", { provider: "seedance-2-5", duration: 20 })).toBeNull()
    expect(nodeUnavailableRouteChoice("generate-video-pro", { provider: "seedance-2-5", duration: 20, segmentDurations: [10, 10] })).toEqual({ setting: "duration", value: "10" })
    // A generation node is judged on them.
    expect(offeredRouteOptions("generate-video", { provider: "seedance-2-5" }, "duration", lengths, 20).map((o) => o.value)).toEqual([20])
  })

  it("names the setting each node-data field writes", () => {
    expect(routeSettingOfField("generateAudio")).toBe("sound")
    expect(routeSettingOfField("resolution")).toBe("resolution")
    expect(routeSettingOfField("prompt")).toBeUndefined()
  })
})

describe("a quick strip's lever (and a published app's field, which reads the same options)", () => {
  const control = getQuickConfigs("generate-video").find((c) => c.field === "resolution")!

  it("leaves a hidden size out, keeps the held one greyed, and never snaps it", () => {
    hide({ "seedance-2-5": { resolution: ["1080p"] } })
    const offered = resolveQuickConfigOptions(control, { provider: "seedance-2-5", resolution: "720p" })
    expect(offered.map((o) => o.value)).not.toContain("1080p")
    const data = { provider: "seedance-2-5", resolution: "1080p" }
    const held = resolveQuickConfigOptions(control, data)
    expect(held.find((o) => o.value === "1080p")).toMatchObject({ disabled: true })
    expect(quickConfigSnapPatch(control, "1080p", held, data)).toBeUndefined()
  })

  it("offers every size with nothing hidden", () => {
    const all = resolveQuickConfigOptions(control, { provider: "seedance-2-5", resolution: "1080p" })
    expect(all.map((o) => o.value)).toContain("1080p")
    expect(all.every((o) => o.disabled !== true || o.reason !== undefined)).toBe(true)
  })
})

it("keeps preview draft and silent controls compatible with the requested duration, shape and resolution", () => {
  const provider = "kling-4-5-preview"
  // Silent under the name the node's box writes, or under one another model left on it.
  const silent = [{ provider, generateAudio: false }, { provider, sound: false }, { provider, kling3Sound: false }]
  for (const data of [{ provider, draft: true }, ...silent]) {
    expect(offeredRouteOptions("generate-video", data, "duration", [{ value: 3 }, { value: 4 }]), JSON.stringify(data)).toEqual([{ value: 4 }])
    expect(routeChoiceRowLock({ data, nodeType: "text-to-video" }, "aspectRatio", "auto", "16:9", "unavailable")).toBe(HIDDEN_ROUTE_ROW)
  }
  for (const data of silent) {
    expect(offeredRouteOptions("generate-video", data, "resolution", [{ value: "480p" }, { value: "1080p" }]), JSON.stringify(data)).toEqual([{ value: "1080p" }])
  }
  // Its own switch is read before another model's `sound`: this clip has sound.
  expect(offeredRouteOptions("generate-video", { provider, generateAudio: true, sound: false }, "duration", [{ value: 3 }, { value: 4 }])).toHaveLength(2)
})

it("a sound switch is judged by the sound the run has, whichever name holds it", () => {
  hide({ "seedance-2-5": { sound: ["on"] } })
  const at = (data: Record<string, unknown>) => routeSoundSwitch({ nodeType: "generate-video", data: { provider: "seedance-2-5", ...data } }, "x")
  for (const off of [{ sound: false }, { kling3Sound: false }, { generateAudio: true, sound: false }]) {
    expect(at(off), JSON.stringify(off)).toEqual({ disabled: true, title: "x" })
    expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5", ...off }), JSON.stringify(off)).toBeNull()
  }
  expect(at({ generateAudio: false, sound: true })).toEqual({ title: "x" })
  expect(nodeUnavailableRouteChoice("generate-video", { provider: "seedance-2-5", generateAudio: false, sound: true })).toEqual({ setting: "sound", value: "on" })
})

// A Kling 4.5 Preview draft and a silent run take no reference pictures (decided 2026-12-27).
describe("Kling 4.5 Preview's draft and silent levers beside reference pictures", () => {
  const provider = "kling-4-5-preview"
  const picture = { id: "pic", type: "upload-image", position: { x: 0, y: 0 }, data: { url: "https://media.example.test/r1.png" } }
  const graph = (type: string, data: Record<string, unknown>, wired: boolean) => ({
    nodeId: "vid",
    nodes: [picture, { id: "vid", type, position: { x: 0, y: 0 }, data }] as never,
    edges: (wired ? [{ id: "e1", source: "pic", target: "vid", sourceHandle: "image", targetHandle: "references" }] : []) as never,
  })
  const draftControl = (type: string) => getQuickConfigs(type).find((c) => c.field === "draft")!

  it("are offered with no picture wired, and not with any", () => {
    expect(klingPreviewLeversOffered(0)).toBe(true)
    expect(klingPreviewLeversOffered(1)).toBe(false)
    expect(klingPreviewLeversOffered(9)).toBe(false)
  })

  it("counts a wire on a reference handle and on the Assets handle, never a frame's", () => {
    const maya = { id: "maya", targetHandle: "assets", nodeData: { defaultAssetUrl: "https://cdn.example/maya.png" } }
    expect(klingPreviewPictureWires([{ id: "pic", targetHandle: "imageReferences" }, maya, { id: "s", targetHandle: "startFrame" }, { id: "e", targetHandle: "endFrame" }])).toBe(2)
    expect(klingPreviewPictureWires([maya])).toBe(1)
    expect(klingPreviewPictureWires([{ id: "s", targetHandle: "startFrame" }])).toBe(0)
  })

  it("does not count an asset that has no picture yet: the run attaches nothing for it", () => {
    expect(klingPreviewPictureWires([{ id: "maya", targetHandle: "assets", nodeData: { characterName: "Maya" } }])).toBe(0)
    expect(klingPreviewPictureWires([{ id: "maya", targetHandle: "assets" }])).toBe(0)
    // A graph reader (the quick strip) passes its edges and the graph's nodes.
    const edges = [{ source: "maya", targetHandle: "assets" }, { source: "lib", targetHandle: "assets" }]
    expect(klingPreviewPictureWires(edges, [{ id: "maya", data: {} }, { id: "lib", data: { sourceImageUrl: "https://cdn.example/lib.png" } }])).toBe(1)
  })

  it("the quick strip's Draft lever reads the node's wires, on this model alone", () => {
    const control = draftControl("generate-video")
    const reads = control.readsWires as (data: Record<string, unknown>) => boolean
    expect(reads({ provider })).toBe(true)
    expect(reads({ provider: "seedance-2-5" })).toBe(false)
  })

  it("the quick strip offers Draft with no picture wired and leaves it out with one, unless the node is already a draft", () => {
    __resetSurfaceAvailabilityForTests({ nodes: [], models: [], klingPreview: { draft: true, silent: true } } as never)
    const control = draftControl("generate-video")
    const data = { provider, duration: 5, aspectRatio: "16:9" }
    expect(resolveQuickConfigOptions(control, data, graph("generate-video", data, false)).map((o) => o.value)).toEqual(["full", "draft"])
    expect(resolveQuickConfigOptions(control, data, graph("generate-video", data, true))).toEqual([])
    // A wired Character brings a picture too (its Assets handle).
    const withCharacter = {
      nodeId: "vid",
      nodes: [{ id: "maya", type: "character", position: { x: 0, y: 0 }, data: { defaultAssetUrl: "https://cdn.example/maya.png" } }, { id: "vid", type: "generate-video", position: { x: 0, y: 0 }, data }] as never,
      edges: [{ id: "e2", source: "maya", target: "vid", sourceHandle: "characterRef", targetHandle: "assets" }] as never,
    }
    expect(resolveQuickConfigOptions(control, data, withCharacter)).toEqual([])
    // One with no picture yet brings none: the lever stays.
    const noPicture = { ...withCharacter, nodes: [{ id: "maya", type: "character", position: { x: 0, y: 0 }, data: {} }, withCharacter.nodes[1]] as never }
    expect(resolveQuickConfigOptions(control, data, noPicture).map((o) => o.value)).toEqual(["full", "draft"])
    // A node already set to draft keeps the lever, so it can be turned off.
    const draft = { ...data, draft: true }
    expect(resolveQuickConfigOptions(control, draft, graph("generate-video", draft, true)).map((o) => o.value)).toEqual(["full", "draft"])
  })
})

describe("klingPreviewPicturesNotUsed: the pictures a Kling 4.5 Preview run leaves out, as the panel says it", () => {
  it("keeps the frames' seats: nine images in all, the trailing pictures past them are not used", () => {
    expect(klingPreviewPicturesNotUsed(9, 0)).toBe(0)
    expect(klingPreviewPicturesNotUsed(11, 0)).toBe(2)
    expect(klingPreviewPicturesNotUsed(8, 1)).toBe(0)
    expect(klingPreviewPicturesNotUsed(9, 1)).toBe(1)
    expect(klingPreviewPicturesNotUsed(9, 2)).toBe(2)
    expect(klingPreviewPicturesNotUsed(0, 2)).toBe(0)
  })
})

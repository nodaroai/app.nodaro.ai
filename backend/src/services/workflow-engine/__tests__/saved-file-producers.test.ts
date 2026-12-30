// @test-units-by-name reads every producer of a clip or a sound
/** What a node that made a clip or a sound hands on when this run does not run it again. */
import { AUDIO_PRODUCER_TYPES, VIDEO_PRODUCER_TYPES } from "@nodaro/shared/nodes"
import { describe, expect, it } from "vitest"

import { unitDescriptorOf } from "../../../lib/unit-descriptors.js"
import { isSourceNode } from "../execution-graph.js"
import { extractSavedNodeOutput, getPrimaryOutput, heldOutputOf } from "../output-extractor.js"
import { heldNodeList, outputListOf, wireGraph } from "../wire-lists.js"
import { seededFromSavedData } from "../saved-data.js"

const CLIP = "https://cdn.example.com/a.mp4"
const SOUND = "https://cdn.example.com/a.mp3"
/** A node whose file stands in a field of its own, or on a pip of its own: their readers have tests of their own. */
const HAS_ITS_OWN: Readonly<Record<string, string>> = {
  "reference-audio": "the sound taken out of the clip it was given",
  "split-media": "its parts, by pip",
}
const made = (types: ReadonlySet<string>) => [...types].filter((type) => !isSourceNode(type) && !unitDescriptorOf(type) && !HAS_ITS_OWN[type])

describe("a finished node outside the run", () => {
  it.each(made(VIDEO_PRODUCER_TYPES))("%s hands on its clip", (type) => {
    const node = { id: "made", type, data: { generatedVideoUrl: CLIP, output: "video", lastInputType: "video" } }
    expect(getPrimaryOutput(heldOutputOf(node) ?? {}, type, type === "pro-3d-render" ? "video" : undefined)).toBe(CLIP)
  })

  it.each(made(AUDIO_PRODUCER_TYPES))("%s hands on its sound", (type) => {
    const node = { id: "made", type, data: { generatedAudioUrl: SOUND, output: "audio" } }
    expect(getPrimaryOutput(heldOutputOf(node) ?? {}, type)).toBe(SOUND)
  })

  it("a Router hands on what came in on the routes that are open, and no other", () => {
    const saved = extractSavedNodeOutput({ id: "r", type: "router", data: { routeOutputs: { yes: "an owl", no: undefined } } })!
    expect(getPrimaryOutput(saved, "router", "yes")).toBe("an owl")
    expect(getPrimaryOutput(saved, "router", "no")).toBeUndefined()
    expect(Object.keys(saved.routeOutputs!)).toEqual(["yes"])
  })

  it("Apply EDL's transcript is one value, however many clips its last runs made", () => {
    const node = { id: "render", type: "apply-edl", data: { generatedVideoUrl: CLIP, __listResults: [CLIP, "https://cdn.example.com/b.mp4"], generatedResults: [{ url: CLIP }] } }
    const graph = wireGraph([node], [], { render: seededFromSavedData(heldOutputOf(node)) })
    expect(outputListOf(node, "json", graph)).toBeUndefined()
    expect(outputListOf(node, "json", graph, "filter-list")).toBeUndefined()
    expect(outputListOf(node, "video", graph)?.rows).toHaveLength(2)
    // Clips of several runs are no list, in a List's column either: the last run's one clip is handed on.
    const twice = { ...node, data: { generatedResults: [{ url: CLIP }, { url: "https://cdn.example.com/b.mp4" }] } }
    expect(heldNodeList(twice, "json")).toBeUndefined()
    expect(heldNodeList(twice, "video")).toBeUndefined()
  })
})

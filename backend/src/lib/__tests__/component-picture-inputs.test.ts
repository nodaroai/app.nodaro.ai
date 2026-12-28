import { describe, expect, it } from "vitest"

import type { ComponentHandle } from "@nodaro/shared/apps"

import { componentListInputIds, componentPictureInputIds, componentRunOf, componentTextInputIds } from "../component-picture-inputs.js"

const input = (id: string, type: ComponentHandle["type"]): ComponentHandle => ({ id, name: id, type, required: true, fieldKey: "url" })

describe("componentPictureInputIds", () => {
  it("names the node behind each picture input: an exposed Upload Image, and a Sub-workflow Input once however many picture ports it has", () => {
    const inputs = [input("photo", "image"), input("in::a", "image"), input("in::b", "image"), input("in::c", "text"), input("clip", "video"), input("voice::x", "audio")]
    expect([...componentPictureInputIds({ inputs })]).toEqual(["photo", "in"])
  })

  it("a version published without metadata, or with none of its inputs a picture, has none", () => {
    for (const metadata of [null, undefined, { inputs: [] }, { inputs: undefined as never }, { inputs: [input("words", "text")] }]) {
      expect(componentPictureInputIds(metadata).size).toBe(0)
    }
  })
})

describe("componentTextInputIds", () => {
  it("names the node behind each text input: a Text Prompt, and a Sub-workflow Input that has pictures too", () => {
    expect([...componentTextInputIds({ inputs: [input("words", "text"), input("in::a", "image"), input("in::b", "text"), input("in::c", "text"), input("photo", "image")] })]).toEqual(["words", "in"])
    expect(componentTextInputIds(null).size).toBe(0)
  })
})

describe("componentListInputIds", () => {
  const nodes = [{ id: "shots", type: "list" }, { id: "words", type: "text-prompt" }, { id: "extra", type: "list" }, { type: "list" }]

  it("names the Lists among a component's own inputs, and none of its creator's", () => {
    expect([...componentListInputIds({ inputs: [input("shots", "text"), input("words", "text"), input("photo", "image")] }, nodes)]).toEqual(["shots"])
    for (const metadata of [null, undefined, { inputs: [] }, { inputs: undefined as never }, { inputs: [input("words", "text")] }]) {
      expect(componentListInputIds(metadata, nodes).size).toBe(0)
    }
  })
})

describe("componentRunOf", () => {
  const nodes = [
    { id: "in", type: "sub-workflow-input", data: { ports: [{ id: "a", mediaType: "image" }, { id: "b", mediaType: "image" }, { id: "c", mediaType: "text" }, { id: "d", mediaType: "video" }] } },
    { id: "photo", type: "upload-image", data: { url: "https://cdn.example/sample.png" } },
    { id: "words", type: "text-prompt", data: { text: "a sample" } },
    { id: "mood", type: "mood", data: { mood: "calm" } },
    { id: "clip", type: "generate-video", data: { provider: "kling-3.0" } },
  ]
  const port = (id: string, type: ComponentHandle["type"]): ComponentHandle => ({ ...input(`in::${id}`, type), fieldKey: id })
  const inputs = [port("a", "image"), port("b", "image"), port("c", "text"), port("d", "video"), input("photo", "image"), { ...input("words", "text"), fieldKey: "text" }, { ...input("mood", "text"), fieldKey: "mood" }]
  const run = (settings: Record<string, unknown> = {}, empty?: string[]) => {
    const { nodes: filled, given } = componentRunOf(nodes, { inputs }, settings, empty)
    const dataOf = (id: string) => filled.find((n) => n.id === id)!.data
    return { given: [...given], ports: dataOf("in").__injectedPortValues, dataOf }
  }

  it("what it asks for is given, but for the inputs the run leaves out: all of them where none is named", () => {
    expect(run({}, []).given).toEqual(["in::a", "in::b", "in::c", "in::d", "photo", "words"])
    expect(run({}, ["photo", "in::c", "another"]).given).toEqual(["in::a", "in::b", "in::d", "words"])
    expect(run().given).toEqual([])
  })

  it("a value of a picker is one its creator saved, or the one that is sent", () => {
    expect(run({}, []).given).not.toContain("mood")
    expect(run({ "mood:mood": "tense" }, []).dataOf("mood")).toEqual({ mood: "tense" })
  })

  it("a picture port that is left out reads another picture of its node, and never its words", () => {
    expect(run({}, ["in::a"])).toMatchObject({ given: ["in::a", "in::b", "in::c", "in::d", "photo", "words"], ports: undefined })
    expect(run({}, ["in::a", "in::b"])).toMatchObject({ given: ["in::c", "in::d", "photo", "words"], ports: { a: " ", b: " " } })
    expect(run({}, ["in::a", "in::b", "in::c", "in::d"])).toMatchObject({ given: ["photo", "words"], ports: undefined })
    expect(run({ "in::c:c": "a fox" })).toMatchObject({ given: [], ports: { c: "a fox", a: " ", b: " " } })
    // The address of one is a picture as good as one that is wired.
    expect(run({ "in::b:b": "https://cdn.example/theirs.png" })).toMatchObject({ given: ["in::a", "in::b"], ports: { b: "https://cdn.example/theirs.png" } })
  })

  it("words that are set are in its graph, where its run writes them; an input typed into and cleared again keeps its creator's", () => {
    const { given, dataOf } = run({ "in::c:c": "a fox", "words:text": "a hen" }, ["in::c"])
    expect(given).toEqual(["in::a", "in::b", "in::d", "photo"])
    expect(dataOf("in").__injectedPortValues).toEqual({ c: "a fox" })
    expect(dataOf("words")).toEqual({ text: "a hen" })
    const cleared = run({ "in::c:c": "", "words:text": "" }, ["in::c", "words"])
    expect(cleared.given).toEqual(["in::a", "in::b", "in::d", "photo"])
    expect([cleared.ports, cleared.dataOf("words")]).toEqual([undefined, { text: "a sample" }])
  })

  it("every other setting lands on its node by the merge the run applies, and the saved graph is left as it is", () => {
    const { dataOf } = run({ "clip:resolution": "720P", noSeparator: 1, "ghost:text": "nowhere", "__proto__:clip": "x" }, [])
    expect(dataOf("clip")).toEqual({ provider: "kling-3.0", resolution: "720P", mode: "std" })
    expect(nodes[4]).toEqual({ id: "clip", type: "generate-video", data: { provider: "kling-3.0" } })
  })

  it("a version published without metadata has no inputs", () => {
    expect(componentRunOf(nodes, null, { "clip:resolution": "720P" }, []).given.size).toBe(0)
    expect(componentRunOf([], { inputs: undefined as never }, {})).toEqual({ nodes: [], given: new Set() })
  })
})

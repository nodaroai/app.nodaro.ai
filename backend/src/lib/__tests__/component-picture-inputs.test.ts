import { describe, expect, it } from "vitest"

import type { ComponentHandle } from "@nodaro/shared/apps"

import { componentListInputIds, componentPictureInputIds, componentTextInputIds } from "../component-picture-inputs.js"

const input = (id: string, type: ComponentHandle["type"]): ComponentHandle => ({ id, name: id, type, required: true, fieldKey: "url" })

describe("componentPictureInputIds", () => {
  it("names the node behind each picture input: an exposed Upload Image, and a Sub-workflow Input once however many picture ports it has", () => {
    const inputs = [input("photo", "image"), input("in::a", "image"), input("in::b", "image"), input("in::c", "text"), input("clip", "video"), input("voice::x", "audio")]
    expect([...componentPictureInputIds({ inputs })]).toEqual(["photo", "in"])
  })

  it("an input its run leaves empty brings none, a Sub-workflow Input once every picture port of it is empty", () => {
    const inputs = [input("photo", "image"), input("in::a", "image"), input("in::b", "image"), input("in::c", "text")]
    expect([...componentPictureInputIds({ inputs }, ["photo"])]).toEqual(["in"])
    expect([...componentPictureInputIds({ inputs }, ["in::a"])]).toEqual(["photo", "in"])
    expect([...componentPictureInputIds({ inputs }, ["in::a", "in::b"])]).toEqual(["photo"])
    expect([...componentPictureInputIds({ inputs }, ["in::c", "another"])]).toEqual(["photo", "in"])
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

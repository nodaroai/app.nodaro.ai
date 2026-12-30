/**
 * How a fan-out item lands on a node's inputs: text feeds the prompt; a media
 * link lands with its wire, on the input the wire is on, as the kind of file it
 * is — except on a lane where a link IS the item (Save to Collection's `in`), and
 * never for JSON that merely carries an address.
 */
import { describe, expect, it } from "vitest"
import type { ResolvedInputs } from "../../services/workflow-engine/types.js"
import { getExtensionFromMime, uploadTypesOf } from "../../utils/file-validation.js"
import { planFanOut } from "@nodaro/shared/workflow"
import { getListFanOutForNode } from "../../services/workflow-engine/input-resolver.js"
import type { SimpleEdge, SimpleNode } from "../../services/workflow-engine/types.js"
import { resolveFanOutIterationInputs } from "../fan-out-inputs.js"
import { overrideInputWithListItem } from "../list-item-override.js"

const apply = (item: string, lane?: { nodeType: string; targetHandle: string }): ResolvedInputs => {
  const inputs: ResolvedInputs = {}
  overrideInputWithListItem(inputs, item, lane)
  return inputs
}

describe("overrideInputWithListItem", () => {
  it("text is the prompt and the override; a media link is left to its wire and never a prompt", () => {
    expect(apply("write about autumn")).toEqual({ prompt: "write about autumn", overridePrompt: "write about autumn" })
    for (const file of ["a.jpg?token=1", "clip.mp4", "voice.mp3"]) expect(apply(`https://cdn.example.test/${file}`)).toEqual({})
  })

  it("every kind of file an upload stores lands on its own field: a recording is no picture", () => {
    const target: SimpleNode = { id: "t", type: "save-to-storage", data: { label: "Save" } }
    const wire: SimpleEdge = { id: "w", source: "l", target: "t", sourceHandle: "c", targetHandle: "in" }
    for (const [category, field] of [["image", "imageUrl"], ["video", "videoUrl"], ["audio", "audioUrl"]] as const) {
      for (const type of uploadTypesOf(category)) {
        const file = `https://cdn.example.test/file.${getExtensionFromMime(type)}`
        const links = [file, `${file}?token=1`]
        const list: SimpleNode = { id: "l", type: "list", data: { label: "List", columns: [{ id: "c", handleId: "c" }], rows: links.map((link) => [link]) } }
        const plan = planFanOut(getListFanOutForNode(target, [wire], {}, [list, target]), target.type, target.data)!
        expect(links.map((_, k) => resolveFanOutIterationInputs(target, plan, k, [wire], {}, [list, target])[field])).toEqual(links)
      }
    }
  })

  it("a scraped post's JSON with an image address inside is TEXT — the prompt, not a picture", () => {
    const post = JSON.stringify({ title: "A post", imageUrl: "https://cdn.example.test/a.jpg?token=1", text: "Body" })
    expect(apply(post, { nodeType: "llm-chat", targetHandle: "prompt" })).toEqual({ prompt: post, overridePrompt: post })
  })

  it("on Save to Collection's `in`, a link stays the item (the record's link); on its `image` lane it is a picture, left to its wire", () => {
    const link = "https://news.example.test/story-7"
    expect(apply(link, { nodeType: "collection-write", targetHandle: "in" })).toEqual({ prompt: link, overridePrompt: link })
    expect(apply("https://cdn.example.test/cover.jpg", { nodeType: "collection-write", targetHandle: "image" })).toEqual({})
  })

  it("on the Voice of a Suno node a link is no prompt: the typed one stays", () => {
    for (const nodeType of ["suno-generate", "suno-add-vocals", "suno-cover", "suno-extend"]) {
      expect(apply("https://cdn.example.test/voice.mp3", { nodeType, targetHandle: "voice" })).toEqual({})
    }
  })

  it("an empty cell overrides nothing", () => {
    expect(apply("   ")).toEqual({})
  })
})

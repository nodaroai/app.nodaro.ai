/** Where what a wire hands a run lands: which value stands where an input holds one, and what a source and a link count as. */
import { describe, expect, it } from "vitest"
import { fileAddress, linkLandsAs, pickOnWire, pictureWithNoPlace, placeWire, placedAs, writePlaced, type PlacedSlot } from "@nodaro/render-rules"

interface Inputs {
  image?: string
  end?: string
  references?: string[]
  prompt?: string
  ports?: Record<string, string>
  layers?: Array<string | undefined>
  sounds?: { video?: string; music: string[] }
}
const [A, B, C, U] = ["a", "b", "c", "u"].map((name) => `https://x.test/${name}.png`) as [string, string, string, string]

const onImage = (into: Inputs, value: string): void => {
  if (into.image) into.references = [...(into.references ?? []), value]
  else into.image = value
}
const onReferences = (into: Inputs, value: string): void => {
  into.references = [...(into.references ?? []), value]
}
const onEnd = (into: Inputs, value: string): void => {
  into.end = value
}
const onPort = (into: Inputs, value: string): PlacedSlot => {
  into.ports = { ...into.ports, clip: value }
  return { field: "ports", key: "clip" }
}
const onLayer = (into: Inputs, value: string): PlacedSlot => {
  const layers = [...(into.layers ?? [])]
  layers[1] = value
  into.layers = layers
  return { field: "layers", key: 1 }
}

describe("placing the values of one wire", () => {
  it("a list takes every one, a field the first", () => {
    const inputs: Inputs = {}
    expect(placeWire(inputs, [A, B], onReferences)).toEqual([])
    placeWire(inputs, [B, C], onEnd)
    expect(inputs).toEqual({ references: [A, B], end: B })
  })

  it("the further values go where the input has room for more", () => {
    const inputs: Inputs = {}
    expect(placeWire(inputs, [A, B, C], onImage)).toEqual([{ field: "image", value: A }])
    expect(inputs).toEqual({ image: A, references: [B, C] })
  })

  it("a second value never takes a second field", () => {
    const songs = (into: { one?: string; two?: string }, value: string): void => {
      if (into.one) into.two = value
      else into.one = value
    }
    const inputs: { one?: string; two?: string } = {}
    placeWire(inputs, [A, B], songs)
    expect(inputs).toEqual({ one: A })
    placeWire(inputs, [C, U], songs)
    expect(inputs).toEqual({ one: A, two: C })
  })

  it.each([["a port", onPort, { ports: { clip: A } }, "ports", "clip"], ["a layer", onLayer, { layers: [undefined, A] }, "layers", 1]] as const)("%s holds one value: the wire's first", (_name, place, held, field, key) => {
    const inputs: Inputs = {}
    expect(placeWire(inputs, [A, B, C], place)).toEqual([{ field, key, value: A }])
    expect(inputs).toEqual(held)
  })

  it("a list beside such a place still grows", () => {
    const inputs: Inputs = {}
    placeWire(inputs, [A, B], (into, value) => {
      into.sounds = { ...(into.sounds ?? { music: [] }), video: value, music: [...(into.sounds?.music ?? []), value] }
      return { field: "sounds", key: "video" }
    })
    expect(inputs).toEqual({ sounds: { video: A, music: [A, B] } })
  })

  it("says nothing of a wire that brings nothing", () => {
    const inputs: Inputs = { image: U }
    expect(placeWire(inputs, [], onImage)).toEqual([])
    expect(inputs).toEqual({ image: U })
  })
})

describe("the last word of the wire that makes the runs", () => {
  it.each([["a field", onEnd, { end: A }], ["a port", onPort, { ports: { clip: A } }], ["a layer", onLayer, { layers: [undefined, A] }]] as const)("%s a later wire fills too keeps the row", (_name, place, held) => {
    const inputs: Inputs = {}
    const placed = placeWire(inputs, [A], place)
    placeWire(inputs, [U], place)
    expect(inputs).not.toEqual(held)
    writePlaced(inputs, placed)
    expect(inputs).toEqual(held)
  })

  it("leaves what other wires put beside it", () => {
    const inputs: Inputs = {}
    const placed = placeWire(inputs, [A], onPort)
    inputs.ports = { ...inputs.ports, other: U }
    writePlaced(inputs, placed)
    expect(inputs.ports).toEqual({ clip: A, other: U })
  })

  it("knows its place also where an earlier wire stands and never moves", () => {
    const whenFree = (into: Inputs, value: string): void => {
      into.end ??= value
    }
    const inputs: Inputs = { end: U }
    const placed = placeWire(inputs, [A], whenFree)
    expect(inputs).toEqual({ end: U })
    writePlaced(inputs, placed)
    expect(inputs).toEqual({ end: A })
  })
})

describe("what a source counts as", () => {
  const column = (type: string) => ({ type: "list", data: { columns: [{ handleId: "w", type: "text" }, { handleId: "p", type }] } })
  it.each([
    [{ type: "group" }, "out-image", "upload-image"],
    [{ type: "collect" }, "out-video", "upload-video"],
    [{ type: "group" }, "out-audio", "upload-audio"],
    [{ type: "group" }, "out-text", "text-prompt"],
    [{ type: "group" }, undefined, "group"],
    [{ type: "instagram-scrape" }, "image", "upload-image"],
    [{ type: "meta-ads-scrape" }, "video", "upload-video"],
    [{ type: "meta-ads-scrape" }, "text", "text-prompt"],
    [{ type: "meta-ads-scrape" }, "json", "meta-ads-scrape"],
    [{ type: "split-media" }, "audio", "upload-audio"],
    [{ type: "reference-sheet" }, "sheet", "upload-image"],
    [{ type: "reference-sheet" }, "panels", "reference-sheet"],
    [column("image-url"), "p", "upload-image"],
    [column("video-url"), "p", "upload-video"],
    [column("audio-url"), "p", "upload-audio"],
    [column("image-url"), "w", "list"],
    [{ type: "generate-image" }, "image", "generate-image"],
  ])("%j by %s is %s", (source, pip, as) => {
    expect(placedAs(source, pip)).toBe(as)
  })
})

describe("a link among words", () => {
  const on = (link: string, type: string, handle: string | null, makesTheRuns = false) => linkLandsAs(link, { type, handle }, makesTheRuns)
  const PAGE = "https://x.test/page"
  const CLIP = "https://x.test/k.mp4"

  it("is the file on an input for a file, whatever its ending", () => {
    expect(on(A, "generate-video", "startFrame")).toEqual({ file: "image", words: false })
    expect(on(PAGE, "generate-video", "startFrame")).toEqual({ file: "image", words: false })
    expect(on(PAGE, "generate-video", "videoReferences")).toEqual({ file: "video", words: false })
    expect(on(PAGE, "lip-sync", "audio")).toEqual({ file: "audio", words: false })
    expect(on(PAGE, "trim-video", "in")).toEqual({ file: "video", words: false })
    expect(on(PAGE, "trim-audio", null)).toEqual({ file: "audio", words: false })
  })

  it("is both where the input takes files and words", () => {
    expect(on(CLIP, "generate-video", "prompt")).toEqual({ file: "video", words: true })
    expect(on(PAGE, "generate-image", "prompt")).toEqual({ words: true })
    expect(on(PAGE, "generate-image", "prompt", true)).toEqual({ file: "image", words: true })
  })

  it("is words on an input for words, for a record, and as the address of a page that is read", () => {
    expect(on(A, "generate-image", "negative")).toEqual({ words: true })
    expect(on(A, "collection-write", "in")).toEqual({ words: true })
    expect(on(PAGE, "llm-chat", "prompt", true)).toEqual({ words: true })
    expect(on(PAGE, "video-analysis", "video")).toEqual({ words: true })
    expect(on(CLIP, "video-analysis", "video")).toEqual({ file: "video", words: false })
  })

  it("an address is a link, or one the page itself holds", () => {
    expect([A, " data:image/png;base64,AA ", "blob:https://x.test/1", "/uploads/a.png"].map(fileAddress)).toEqual([A, "data:image/png;base64,AA", "blob:https://x.test/1", "/uploads/a.png"])
    expect(["a brown owl", "/ two words", "", undefined].map(fileAddress)).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe("a Group with nothing set on its wire", () => {
  const [group, video] = [{ type: "group" }, { type: "generate-video", handle: "imageReferences" }]
  it("hands a video's references every member", () => {
    for (const pick of [undefined, {}, { outputMode: "last" }]) expect(pickOnWire(group, video, pick)?.outputMode).toBe("all")
    expect(pickOnWire({ type: "collect" }, { type: "image-to-video", handle: "references" }, undefined)?.outputMode).toBe("all")
  })

  it("is read as set everywhere else", () => {
    const one = { outputMode: "item", itemIndex: "2" }
    expect(pickOnWire(group, video, one)).toBe(one)
    expect(pickOnWire(group, { type: "generate-video", handle: "startFrame" }, undefined)).toBeUndefined()
    expect(pickOnWire(group, { type: "generate-image", handle: "references" }, undefined)).toBeUndefined()
    expect(pickOnWire({ type: "list" }, video, undefined)).toBeUndefined()
  })
})

it("a picture on an input that names no place for it", () => {
  expect(pictureWithNoPlace({ type: "generate-image", handle: "prompt" }, false)).toBe("reference")
  expect(pictureWithNoPlace({ type: "generate-video", handle: "assets" }, false)).toBe("main")
  expect(pictureWithNoPlace({ type: "generate-image", handle: "look" }, true)).toBe("none")
  expect(pictureWithNoPlace({ type: "modify-image", handle: "references" }, true)).toBe("reference")
})

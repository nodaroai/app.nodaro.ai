import { describe, expect, it } from "vitest"
import { RUN_WAITS_FOR_INPUT_KEY, firstSentImageSize, ownFileImageSize, sentImageUrl, storedImagesOfOutput, wiredImageSize, type StoredImageLookup } from "../wired-image-size.js"

/**
 * The size of the first picture a run sends, as an estimate may know it: what
 * an edit on "auto" is priced by on a model that renders its source at the
 * source's own size. An estimate may name a size only when it is the stored
 * file's own and that file is the one sent; otherwise it answers nothing and
 * the caller quotes the larger size the run holds (decided 2026-12-29). The
 * first group reads the graph with a lookup that knows no file: nothing a node
 * carries (a drawn size, an upload's metadata) is the stored file's size, and
 * each answers nothing. The second group has a lookup of what the server
 * answered by address: read only for, to the letter, the address the node
 * sends, and never from a size written into the workflow.
 */
const FILE = "https://cdn.example.com/file.png"
const OTHER = "https://cdn.example.com/other.png"
const SMALL = { width: 1024, height: 768 }

/** An upload as the editor writes it: the file's url, the size its upload measured, and its result row. */
const uploaded = (id: string, size = SMALL, more: Record<string, unknown> = {}) => ({
  id,
  type: "upload-image",
  data: { url: FILE, r2Url: FILE, externalUrl: "", metadata: { ...size, format: "png" }, generatedResults: [{ url: FILE, jobId: "upload-1", ...size }], activeResultIndex: 0, ...more },
})
const made = (id: string, width: number, height: number) => ({ id, type: "generate-image", data: { generatedResults: [{ url: "x", width, height }], activeResultIndex: 0 } })
const wire = (source: string, targetHandle?: string) => ({ source, target: "n", targetHandle })
const sizeOf = (nodes: Parameters<typeof firstSentImageSize>[2], edges: Parameters<typeof firstSentImageSize>[3] = [wire("a", "references")], data: Record<string, unknown> | null = {}, known: StoredImageLookup | undefined = () => undefined) => firstSentImageSize("n", data, [...nodes, { id: "n", type: "generate-image", data }], edges, undefined, known)
/** The node priced: a Generate Image, which reads its pictures from `references`. */
const N = { id: "n", type: "generate-image", data: {} }

describe("the first picture a run sends, as an estimate knows it", () => {
  // The editor fills a result's size from the copy it draws, resized for the screen (320 wide, then
  // at most 2048): a 3840x2160 file reads as 320x180 or 2048x1152 there.
  it("never takes the size on a result for the file's", () => {
    for (const [width, height] of [[320, 180], [2048, 1152], [3000, 4000]] as const) {
      expect(sizeOf([made("a", width, height)]), `${width}x${height}`).toBeUndefined()
    }
  })

  it("never takes an upload's measured size: it is not tied to the picture the upload sends", () => {
    // The upload as written, wired on each input.
    for (const handle of ["references", "image", undefined]) expect(sizeOf([uploaded("a")], [wire("a", handle)]), String(handle)).toBeUndefined()
    // A picture wired into the upload replaces the url it sends and leaves the rest as it was.
    expect(sizeOf([uploaded("a", SMALL, { url: OTHER, externalUrl: OTHER }), made("big", 2048, 1152)], [wire("a", "references"), { source: "big", target: "a", targetHandle: "in" }])).toBeUndefined()
    // The url sent is not the uploaded file's (an app input, a stale node).
    expect(sizeOf([uploaded("a", SMALL, { url: OTHER })])).toBeUndefined()
    // A link pasted in as it is: no stored file, the size on its result is the drawn copy's.
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: OTHER, externalUrl: OTHER, r2Url: "", metadata: {}, generatedResults: [{ url: OTHER, jobId: "upload-url-1", ...SMALL }], activeResultIndex: 0 } }])).toBeUndefined()
    // A picture placed from the Library carries whatever metadata it was saved with, and no result row.
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: FILE, r2Url: FILE, metadata: SMALL, assetId: "asset-1" } }])).toBeUndefined()
    // An older picture is shown.
    expect(sizeOf([uploaded("a", SMALL, { generatedResults: [{ url: OTHER, width: 320, height: 180 }, { url: FILE, ...SMALL }], activeResultIndex: 0 })])).toBeUndefined()
  })

  it("never takes a width and height written on the node itself: no editor step writes them", () => {
    expect(sizeOf([{ id: "a", type: "upload-image", data: { url: FILE, ...SMALL } }])).toBeUndefined()
  })

  it("is not known beside a Character, a Location or any other node wired into the node", () => {
    for (const [type, handle] of [["character", "assets"], ["location", "assets"], ["character", "elements"], ["character", "references"], ["llm-chat", "prompt"], ["text-prompt", "prompt"]] as const) {
      expect(sizeOf([uploaded("a"), { id: "c", type, data: {} }], [wire("a", "references"), wire("c", handle)]), `${type} on ${handle}`).toBeUndefined()
    }
  })

  it("is not known when the node carries a base image, a mask, pictures of its own, pictures added from the prompt, a look or an order", () => {
    const nodes = [uploaded("a")]
    for (const data of [
      { baseImageUrl: OTHER },
      { maskUrl: OTHER },
      { referenceImageUrls: [{ id: "m", url: OTHER }] },
      { referenceImageUrl: OTHER },
      { extraRefs: [{ id: "x" }] },
      { direction: { style: "a-look" } },
      { connectedMediaOrder: ["a"] },
      { referenceImageOrder: ["a"] },
      { referenceOrder: ["a"] },
    ]) expect(sizeOf(nodes, undefined, data), Object.keys(data)[0]).toBeUndefined()
  })

  it("answers nothing with no picture wired, with no node data, and for a picture made again in the run", () => {
    expect(sizeOf([uploaded("a")], [])).toBeUndefined()
    expect(sizeOf([uploaded("a")], [{ source: "a", target: "other", targetHandle: "references" }])).toBeUndefined()
    expect(sizeOf([uploaded("a")], undefined, null)).toBeUndefined()
    expect(firstSentImageSize("n", {}, [N, made("a", 1024, 768)], [wire("a", "references")], new Set(["a", "n"]), () => undefined)).toBeUndefined()
  })
})

const FOUR_K = { width: 3840, height: 2160 }
/** What the server answered, by address: FILE is a 4K file, OTHER a small one. Nothing else is known. */
const SERVER: StoredImageLookup = (url) => (url === FILE ? FOUR_K : url === OTHER ? SMALL : undefined)
/** A size written by hand wherever a workflow could carry one. */
const written = (url: string) => ({ url, width: 64, height: 64 })
/** A picture a job made: its result row with the drawn size. */
const madeAt = (id: string, more: Record<string, unknown> = {}, type = "generate-image") => ({
  id,
  type,
  data: { generatedImageUrl: FILE, generatedResults: [{ url: FILE, jobId: "job-1", width: 320, height: 180 }], activeResultIndex: 0, ...more },
})
const known = (nodes: Parameters<typeof firstSentImageSize>[2], edges: Parameters<typeof firstSentImageSize>[3] = [wire("a", "references")], data: Record<string, unknown> | null = {}) =>
  sizeOf(nodes, edges, data, SERVER)

describe("the stored file's own size, from what the server answered for its address", () => {
  it("is read for an upload and for a made picture: the file's size, never the drawn one", () => {
    expect(known([uploaded("a")])).toEqual(FOUR_K)
    for (const type of ["generate-image", "edit-image", "image-to-image", "modify-image", "upscale-image", "remove-background", "extract-frame"]) {
      expect(known([madeAt("a", {}, type)]), type).toEqual(FOUR_K)
    }
    // Generate Image reads its pictures from `references`: a wire on any other input, or on none, names nothing.
    for (const handle of ["image", undefined, "assets", "mask", "field-prompt"]) expect(known([uploaded("a")], [wire("a", handle)]), String(handle)).toBeUndefined()
    for (const handle of ["image", undefined, "mask", "settings"]) expect(known([uploaded("a"), uploaded("b")], [wire("a", "references"), wire("b", handle)]), `beside ${handle}`).toBeUndefined()
    // A picture placed from the Library, an old node, a pasted link to a stored file: the address alone decides.
    expect(known([{ id: "a", type: "upload-image", data: { url: FILE } }])).toEqual(FOUR_K)
  })

  it("follows the address the node sends, whatever else the node carries", () => {
    expect(known([uploaded("a", SMALL, { url: OTHER })])).toEqual(SMALL)
    expect(known([uploaded("a", SMALL, { url: "https://elsewhere.example/p.png" })])).toBeUndefined()
    const rows = [{ url: OTHER }, { url: FILE }]
    expect(known([madeAt("a", { generatedResults: rows, activeResultIndex: 1 })])).toEqual(FOUR_K)
    expect(known([madeAt("a", { generatedResults: rows, activeResultIndex: 0 })])).toEqual(SMALL)
    // An upload sends its url ahead of the picture it shows.
    expect(known([uploaded("a", SMALL, { generatedResults: rows, activeResultIndex: 0 })])).toEqual(FOUR_K)
    expect(sentImageUrl(uploaded("a", SMALL, { url: `  ${FILE} `, generatedResults: rows, activeResultIndex: 0 }))).toBe(FILE)
    expect(sentImageUrl(uploaded("a", SMALL, { url: "", generatedResults: rows, activeResultIndex: 0 }))).toBe(OTHER)
    // No result is shown: the engines fall back to a field this rule does not follow.
    expect(known([madeAt("a", { generatedResults: [] })])).toBeUndefined()
    expect(known([madeAt("a", { activeResultIndex: 4 })])).toBeUndefined()
  })

  it("a size written into the workflow is never read: on the node, on a result row, in its metadata", () => {
    const forgedUpload = uploaded("a", SMALL, { storedImage: written(FILE), width: 64, height: 64, metadata: { width: 64, height: 64, storedImage: written(FILE) }, generatedResults: [{ url: FILE, width: 64, height: 64, storedImage: written(FILE) }] })
    const forgedMade = madeAt("a", { storedImage: written(FILE), generatedResults: [{ url: FILE, width: 64, height: 64, storedImage: written(FILE) }] })
    for (const node of [forgedUpload, forgedMade]) {
      // With the server's answer: the file's true size. Without one: nothing.
      expect(known([node])).toEqual(FOUR_K)
      expect(sizeOf([node])).toBeUndefined()
      expect(firstSentImageSize("n", {}, [N, node], [wire("a", "references")])).toBeUndefined()
      expect(firstSentImageSize("n", {}, [N, node], [wire("a", "references")], new Set(["n"]), undefined)).toBeUndefined()
      expect(ownFileImageSize(node, undefined)).toBeUndefined()
      expect(ownFileImageSize(node, () => undefined)).toBeUndefined()
    }
  })

  it("an answer that is no size is no answer", () => {
    for (const bad of [{ width: 0, height: 2160 }, { width: Number.NaN, height: 10 }, { width: -4, height: 4 }, {} as never, null as never]) {
      expect(sizeOf([uploaded("a")], undefined, {}, () => bad), JSON.stringify(bad)).toBeUndefined()
    }
  })

  it("is not read for an upload with anything wired into it: the picture wired in replaces the one it sends", () => {
    const into = { source: "big", target: "a", targetHandle: "in" }
    expect(known([uploaded("a"), madeAt("big")], [wire("a", "references"), into])).toBeUndefined()
    expect(known([uploaded("a", SMALL, { url: OTHER, externalUrl: OTHER }), madeAt("big")], [wire("a", "references"), into])).toBeUndefined()
  })

  it("keeps every rule of which picture goes first", () => {
    const nodes = [uploaded("a")]
    for (const data of [{ baseImageUrl: OTHER }, { maskUrl: OTHER }, { referenceImageUrls: [{ id: "m", url: OTHER }] }, { extraRefs: [{ id: "x" }] }, { direction: { style: "a-look" } }, { connectedMediaOrder: ["a"] }]) {
      expect(known(nodes, undefined, data), Object.keys(data)[0]).toBeUndefined()
    }
    expect(known([...nodes, { id: "c", type: "character", data: {} }], [wire("a", "references"), wire("c", "assets")])).toBeUndefined()
    // Only the first wire is read: a first picture of unknown size is not replaced by a later one's.
    const unknown = { id: "old", type: "upload-image", data: { url: "https://elsewhere.example/p.png" } }
    expect(known([unknown, uploaded("a")], [wire("old", "references"), wire("a", "references")])).toBeUndefined()
    expect(known([uploaded("a"), unknown], [wire("a", "references"), wire("old", "references")])).toEqual(FOUR_K)
    // Made again in the run: the address is the last run's picture's. An upload is not made again.
    expect(firstSentImageSize("n", {}, [N, madeAt("a")], [wire("a", "references")], new Set(["a", "n"]), SERVER)).toBeUndefined()
    expect(firstSentImageSize("n", {}, [N, uploaded("a")], [wire("a", "references")], new Set(["a", "n"]), SERVER)).toEqual(FOUR_K)
  })

  it("is not read when the prompt carries a mention, on the node or on text wired into it", () => {
    const nodes = [uploaded("a")]
    expect(known(nodes, undefined, { prompt: "the poster in snow" })).toEqual(FOUR_K)
    expect(known(nodes, undefined, { prompt: "@poster:1 in snow" })).toBeUndefined()
    expect(known(nodes, undefined, { promptSuffix: "like @Poster:2:style~lock" })).toBeUndefined()
    const text = (value: string) => ({ id: "t", type: "text-prompt", data: { text: value } })
    expect(known([...nodes, text("in snow")], [wire("a", "references"), wire("t", "prompt")])).toEqual(FOUR_K)
    expect(known([...nodes, text("@poster:1 in snow")], [wire("a", "references"), wire("t", "prompt")])).toBeUndefined()
  })

  it("is not read when the wire or the node's last run lists results item by item", () => {
    expect(known([madeAt("a")], [{ ...wire("a", "references"), data: { outputMode: "each" } }])).toBeUndefined()
    expect(known([madeAt("a")], [{ ...wire("a", "references"), data: { outputMode: "last" } }])).toEqual(FOUR_K)
    expect(known([madeAt("a", { listResults: [OTHER, FILE] })])).toBeUndefined()
    expect(known([madeAt("a", { __listResults: [OTHER] })])).toBeUndefined()
  })

  it("answers nothing for no node, no data, or an index that is not a number", () => {
    expect(ownFileImageSize(undefined, SERVER)).toBeUndefined()
    expect(ownFileImageSize({ id: "a", type: "upload-image", data: null }, SERVER)).toBeUndefined()
    expect(ownFileImageSize(madeAt("a", { activeResultIndex: "0" }), SERVER)).toBeUndefined()
    expect(ownFileImageSize({ id: "a", type: "upload-image", data: { url: 7, generatedResults: [{ url: FILE }] } }, SERVER)).toBeUndefined()
  })
})

describe("the sizes a job's output carries", () => {
  it("are its whole records, and nothing else", () => {
    const output = { imageUrl: FILE, width: 320, height: 180, storedImages: [{ url: FILE, ...FOUR_K }, { url: OTHER, width: 1024 }, "x", null, { url: "", width: 1, height: 1 }, { url: OTHER, width: 1.5, height: 2 }] }
    expect(storedImagesOfOutput(output)).toEqual([{ url: FILE, ...FOUR_K }])
    for (const nothing of [undefined, null, "x", { storedImages: "x" }, { imageUrl: FILE, width: 3840, height: 2160 }]) expect(storedImagesOfOutput(nothing)).toEqual([])
  })
})

describe("the size of the picture wired into `image`, for a masked edit or an upscale", () => {
  const sized = (nodes: Parameters<typeof wiredImageSize>[1], edges: Parameters<typeof wiredImageSize>[2] = [wire("a", "image")], lookup: StoredImageLookup | undefined = SERVER) => wiredImageSize("n", nodes, edges, lookup)
  it("is the stored file's own where the server answered for the address sent", () => {
    expect(sized([madeAt("a")])).toEqual(FOUR_K)
    expect(sized([uploaded("a")])).toEqual(FOUR_K)
  })
  it("reads it only on a one-picture node", () => {
    expect(sized([madeAt("a", {}, "image-overlay")])).toEqual({ width: 320, height: 180 })
    expect(sized([madeAt("a", {}, "selector")])).toEqual({ width: 320, height: 180 })
  })
  it("is the size drawn where the address is not known, or with no lookup: as before", () => {
    expect(sized([made("a", 320, 180)])).toEqual({ width: 320, height: 180 })
    expect(sized([uploaded("a")], undefined, () => undefined)).toEqual(SMALL)
    expect(wiredImageSize("n", [uploaded("a")], [wire("a", "image")])).toEqual(SMALL)
    expect(wiredImageSize("n", [madeAt("a")], [wire("a", "image")])).toEqual({ width: 320, height: 180 })
    expect(sized([uploaded("a"), madeAt("big")], [wire("a", "image"), { source: "big", target: "a", targetHandle: "in" }])).toEqual(SMALL)
  })
  it("a first wire that states no size is not answered by a later one", () => {
    const bare = { id: "a", type: "upload-image", data: { url: "https://elsewhere.example/p.png" } }
    const drawn = { id: "b", type: "generate-image", data: { generatedResults: [{ url: "https://elsewhere.example/q.png", width: 320, height: 180 }], activeResultIndex: 0 } }
    const stored = madeAt("b")
    for (const later of [drawn, stored]) {
      expect(sized([bare, later], [wire("a", "image"), wire("b", "image")])).toBeUndefined()
      expect(wiredImageSize("n", [bare, later], [wire("a", "image"), wire("b", "image")])).toBeUndefined()
      // In the other order the same node is the first wire, and answers.
      expect(sized([bare, later], [wire("b", "image"), wire("a", "image")])).toBeDefined()
    }
  })
  it("a wire into another input is passed over", () => {
    expect(sized([uploaded("a")], [wire("a", "mask"), wire("a", "image")])).toEqual(FOUR_K)
  })
})

// The run chooses the picture it measures in its own build. The estimate names one only for the
// graphs in which a single plain wire can bring a picture (a backend test holds the server's build
// to the same answer for each); everything else is not known.
describe("the picture is named only where one plain wire can bring it", () => {
  const priced = (type: string, edges: Parameters<typeof firstSentImageSize>[3], data: Record<string, unknown> = {}, more: Parameters<typeof firstSentImageSize>[2] = []) =>
    firstSentImageSize("n", data, [uploaded("a"), uploaded("b", SMALL, { url: OTHER, r2Url: OTHER }), ...more, { id: "n", type, data }], edges, undefined, SERVER)

  it("Generate Image: its first `references` wire", () => {
    expect(priced("generate-image", [wire("a", "references")])).toEqual(FOUR_K)
    expect(priced("generate-image", [wire("b", "references"), wire("a", "references")])).toEqual(SMALL)
    expect(priced("generate-image", [wire("a", "image")])).toBeUndefined()
    expect(priced("generate-image", [wire("a", "image"), wire("b", "references")])).toBeUndefined()
  })

  it("Modify Image: its one `image` wire, and no other picture wire", () => {
    expect(priced("modify-image", [wire("a", "image")])).toEqual(FOUR_K)
    expect(priced("modify-image", [wire("b", "image")])).toEqual(SMALL)
    // With two, the run reads the last: neither is named.
    expect(priced("modify-image", [wire("b", "image"), wire("a", "image")])).toBeUndefined()
    expect(priced("modify-image", [wire("b", "references")])).toBeUndefined()
    expect(priced("modify-image", [wire("b", "image"), wire("a", "references")])).toBeUndefined()
    expect(priced("modify-image", [wire("b", undefined)])).toBeUndefined()
  })

  it("no other node type, and no node that is not in the graph", () => {
    for (const type of ["image-to-image", "edit-image", "upscale-image", "reference-board", "generate-video", "llm-chat"]) {
      expect(priced(type, [wire("a", "image")]), type).toBeUndefined()
      expect(priced(type, [wire("a", "references")]), type).toBeUndefined()
    }
    expect(firstSentImageSize("n", {}, [uploaded("a")], [wire("a", "references")], undefined, SERVER)).toBeUndefined()
  })

  it("only with settings that can bring no picture: any other one that holds something makes it unknown", () => {
    const plain = { label: "Edit", prompt: "the poster in snow", promptPrefix: "", provider: "a-model", aspectRatio: "auto", resolution: "2K", seed: 7, fieldMappings: {}, style: "", referenceImageUrls: [], expandPrompt: false, generatedResults: [{ url: OTHER }], activeResultIndex: 0, executionStatus: "completed" }
    expect(priced("generate-image", [wire("a", "references")], plain)).toEqual(FOUR_K)
    for (const more of [
      { imageUrl: OTHER },
      { characterDefinitionIds: ["c1"] },
      { fieldMappings: { prompt: { sourceNodeId: "t" } } },
      { providers: ["a-model", "b-model"] },
      { providers: ["b-model"] },
      { structured: { subject: "x" } },
      { style: "watercolor" },
      { expandPrompt: true },
      { imageSetCount: 2 },
      { aSettingAddedLater: "x" },
      { prompt: "the poster {Notes}" },
      { negativePrompt: "no @poster:2" },
    ]) {
      expect(priced("generate-image", [wire("a", "references")], { ...plain, ...more }), JSON.stringify(more)).toBeUndefined()
      expect(priced("modify-image", [wire("a", "image")], { ...plain, ...more }), JSON.stringify(more)).toBeUndefined()
    }
  })

  it("text may be wired into `prompt` or `negative` from a node that is read, never run, and names nothing", () => {
    const text = (value: string, type = "text-prompt") => ({ id: "t", type, data: { text: value } })
    const edges = (handle: string | undefined) => [wire("a", "references"), wire("t", handle)]
    expect(priced("generate-image", edges("prompt"), {}, [text("in snow")])).toEqual(FOUR_K)
    expect(priced("generate-image", edges("negative"), {}, [text("blur")])).toEqual(FOUR_K)
    expect(priced("generate-image", edges("prompt"), {}, [text("{Notes} in snow")])).toBeUndefined()
    expect(priced("generate-image", edges("prompt"), {}, [text("@poster:1")])).toBeUndefined()
    // On any other input, or from a node that runs.
    for (const handle of ["settings", "look", "field-prompt", "assets", undefined]) expect(priced("generate-image", edges(handle), {}, [text("in snow")]), String(handle)).toBeUndefined()
    expect(priced("generate-image", edges("prompt"), {}, [text("in snow", "llm-chat")])).toBeUndefined()
  })
})

describe("the model picker's list, and an app input still to be filled", () => {
  const priced = (data: Record<string, unknown>, source: Record<string, unknown> = {}) =>
    firstSentImageSize("n", data, [uploaded("a", SMALL, source), { id: "n", type: "generate-image", data }], [wire("a", "references")], undefined, SERVER)

  it("a `providers` list is no list to the run when it names one model, the node's own", () => {
    expect(priced({ provider: "a-model", providers: ["a-model"] })).toEqual(FOUR_K)
    expect(priced({ provider: "a-model", providers: ["a-model", "a-model"] })).toBeUndefined()
    expect(priced({ provider: "a-model", providers: ["b-model"] })).toBeUndefined()
    expect(priced({ provider: "a-model", providers: ["a-model", "b-model"] })).toBeUndefined()
    expect(priced({ providers: ["a-model"] })).toBeUndefined()
    expect(priced({ provider: "a-model", providers: "a-model" })).toBeUndefined()
    expect(priced({ provider: "a-model", providers: [] })).toEqual(FOUR_K)
    // The name the editor shows for the model is no setting of the run.
    expect(priced({ provider: "a-model", model: "A Model" })).toEqual(FOUR_K)
  })

  it("an input that waits for its user's picture names nothing, whatever it shows now", () => {
    expect(priced({}, { [RUN_WAITS_FOR_INPUT_KEY]: true })).toBeUndefined()
    expect(priced({}, { [RUN_WAITS_FOR_INPUT_KEY]: false })).toEqual(FOUR_K)
    expect(RUN_WAITS_FOR_INPUT_KEY).toBe("__runWaitsForInput")
  })
})

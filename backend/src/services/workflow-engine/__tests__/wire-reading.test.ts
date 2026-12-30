/** What a wire hands one run of a node: every kind of list, by what is set on the wire and by the run's row. */
import { describe, expect, it } from "vitest"
import { columnRows, gatherWire, listFanOutOf, listWireDefault, namesOneValue, readWire, rowsThatRun, scenePicture, scriptSceneList, takesTheDigest, type OutputList, type WireIntoNode, type WirePick, type WireReading } from "@nodaro/render-rules"

const list = (rows: readonly string[], more: Partial<OutputList> = {}): OutputList => ({ rows, selected: "last", alone: "first", itemCounts: "values", ...more })
const LIST = list(["a", "", "c", "d"])
const FIELD = list(["a", "", "c", "d"], { selected: "shown" })
const TAKES = list(["a", "b", "c"], { selected: "shown", alone: "shown" })
const CLIPS = list(["a", "", "c", "d"], { selected: "shown", itemCounts: "rows" })
const EACH: WirePick = { outputMode: "each" }
const item = (itemIndex: string | number): WirePick => ({ outputMode: "item", itemIndex })
const range = (rangeFrom: string, rangeTo: string, outputMode = "each"): WirePick => ({ outputMode, selectorMode: "range", rangeFrom, rangeTo })

/** A reading in one word: its values, "shown" or "none". */
const said = (reading: WireReading): string => (reading.kind === "values" ? reading.values.join(",") : reading.kind)
const read = (of: OutputList | undefined, pick?: WirePick, row?: number, unset: "each" | "last" = "each") => said(readWire(of, pick, unset, row))

describe("an Each wire", () => {
  it("hands a run the value of its row, and nothing for a blank one", () => {
    expect([0, 1, 2, 3].map((row) => read(LIST, EACH, row))).toEqual(["a", "none", "c", "d"])
  })

  it("starts over past its end", () => {
    expect([4, 5, 6].map((row) => read(LIST, EACH, row))).toEqual(["a", "none", "c"])
  })

  it("counts its range by rows, blank ones included", () => {
    expect([0, 1].map((row) => read(LIST, range("2", "3"), row))).toEqual(["none", "c"])
    expect([0, 1, 2].map((row) => read(LIST, { outputMode: "each", selectorMode: "list", listExpression: "4,1" }, row))).toEqual(["d", "a", "d"])
    expect(read(LIST, { ...range("3", "2") }, 0)).toBe("none")
  })

  it("hands a run that no list makes the first value, or what the source shows", () => {
    expect(read(LIST, EACH)).toBe("a")
    expect(read(TAKES, EACH)).toBe("shown")
    expect(read(TAKES, range("2", "3"))).toBe("b")
    expect(read(LIST, range("2", "2"))).toBe("none")
  })
})

describe("a wire set to one value, or to all of them", () => {
  it("Item counts the values there are, by a number or a text, in every row", () => {
    expect([item("2"), item(2), item("last"), item("9"), { outputMode: "item" }].map((pick) => read(LIST, pick, 0))).toEqual(["c", "c", "d", "d", "a"])
    expect(read(list(["", ""]), item(1))).toBe("none")
  })

  it("Item, spelled the older way, counts from 0", () => {
    expect(["item:0", "item:1", "item:x"].map((outputMode) => read(LIST, { outputMode }))).toEqual(["a", "c", "a"])
  })

  it("Item of an Edit Plan's clips counts the dropped ones too", () => {
    expect([1, 2, 3].map((n) => read(CLIPS, item(n)))).toEqual(["a", "none", "c"])
  })

  it("Item does not read a range left on the wire", () => {
    expect(read(LIST, { ...range("3", "4"), ...item(1) })).toBe("a")
  })

  it("Selected is what the source shows, or a List's last value", () => {
    expect(read(FIELD, { outputMode: "last" }, 1)).toBe("shown")
    expect(read(LIST, { outputMode: "last" }, 1)).toBe("d")
    expect(read(list(["a", ""]), { outputMode: "last" })).toBe("a")
    expect(read(list([""]), { outputMode: "last" })).toBe("none")
  })

  it("Bundle is every value, after its range over them", () => {
    expect(read(LIST, { outputMode: "all" }, 1)).toBe("a,c,d")
    expect(read(LIST, range("2", "3", "all"))).toBe("c,d")
    expect(read(CLIPS, range("2", "3", "all"))).toBe("c")
    expect(read(LIST, range("3", "2", "all"))).toBe("none")
  })
})

it("a source with one value hands it on in every mode", () => {
  for (const pick of [undefined, EACH, item(2), { outputMode: "all" }, { outputMode: "last" }]) expect(read(undefined, pick, 1)).toBe("shown")
})

it("an unset wire, and one set to a mode nobody knows", () => {
  expect(read(LIST, undefined, 2, "each")).toBe("c")
  expect(read(LIST, undefined, 2, "last")).toBe("d")
  expect(read(FIELD, { outputMode: "first" }, 2)).toBe("shown")
  expect(["images", "text", undefined].map((pip) => listWireDefault("generate-script", pip))).toEqual(["each", "last", "last"])
  expect(["items", "text"].map((pip) => listWireDefault("llm-chat", pip))).toEqual(["each", "last"])
  expect(listWireDefault("list", "column")).toBe("each")
})

describe("a script's scenes", () => {
  const scenes = [{ words: "one", generatedImages: [{ url: "https://x.test/1.png" }] }, { words: "" }, { words: "three", generatedImages: [{ url: "https://x.test/3a.png" }, { url: "https://x.test/3b.png" }], activeImageIndex: 1 }]
  const images = scriptSceneList(scenes, ({ words }) => words)

  it("are their words, each with the scene it is", () => {
    expect(readWire(images, EACH, "each", 2)).toEqual({ kind: "values", values: ["three"], scenes: [2] })
    expect(readWire(images, item(2), "each", 0)).toEqual({ kind: "values", values: ["three"], scenes: [2] })
    expect(readWire(images, { outputMode: "all" }, "each", 0)).toEqual({ kind: "values", values: ["one", "three"], scenes: [0, 2] })
    expect(readWire(images, EACH, "each", 1)).toEqual({ kind: "none" })
  })

  it("keep their words in a List's column", () => {
    expect(columnRows(images, EACH)).toEqual({ kind: "values", values: ["one", "", "three"], scenes: [0, 1, 2] })
  })

  it("show the picture picked for them, or none", () => {
    expect(scenes.map(scenePicture)).toEqual(["https://x.test/1.png", undefined, "https://x.test/3b.png"])
    expect(scriptSceneList([], () => "")).toBeUndefined()
  })
})

describe("how many runs", () => {
  it("an Each wire brings its rows, blank ones kept, when it holds more than one value", () => {
    expect(rowsThatRun(LIST, EACH, "each")).toEqual(["a", "", "c", "d"])
    expect(rowsThatRun(LIST, range("2", "4"), "each")).toEqual(["", "c", "d"])
    for (const [of, pick] of [[LIST, range("1", "2")], [LIST, item(2)], [LIST, { outputMode: "all" }], [list(["a", ""]), EACH], [undefined, EACH]] as const) expect(rowsThatRun(of, pick, "each")).toBeUndefined()
    expect(rowsThatRun(LIST, undefined, "last")).toBeUndefined()
  })

  const wire = (wireId: string, targetHandle: string, of: OutputList | undefined, more: Partial<WireIntoNode> = {}): WireIntoNode => ({ wireId, targetHandle, list: of, pick: EACH, unset: "each", ...more })

  it("the words that feed the prompt drive the runs of the lists that share their rows", () => {
    const pictures = list(["https://x.test/1.png", "https://x.test/2.png", "", ""])
    expect(listFanOutOf([wire("w", "prompt", LIST), wire("p", "references", pictures)], "generate-image")).toEqual({
      items: ["a", "", "c", "d"], rowIndices: [0, 1, 2, 3], targetHandle: "prompt", wireIds: ["p", "w"],
    })
  })

  it("a Text that a list stands behind gives each run its own text", () => {
    const fanOut = listFanOutOf([wire("w", "prompt", LIST, { itemOf: (value, row) => `row ${row}: ${value}` })], "generate-image")
    expect(fanOut?.items).toEqual(["row 0: a", "row 2: c", "row 3: d"])
  })

  it("a node runs once without a list, behind its Variables input, and where it gathers", () => {
    expect(listFanOutOf([wire("w", "prompt", undefined)], "generate-image")).toBeUndefined()
    expect(listFanOutOf([wire("w", "variables", LIST)], "router")).toBeUndefined()
    for (const type of ["combine-text", "extract-field", "filter-list"]) expect(listFanOutOf([wire("w", "in", LIST)], type)).toBeUndefined()
  })
})

describe("a node that gathers its list", () => {
  const gathered = (type: string, of: OutputList | undefined, pick?: WirePick, unset?: "each" | "last") => said(gatherWire(of, pick, type, unset))

  it("takes all of it, whatever the wire's mode, after the range", () => {
    for (const pick of [undefined, EACH, item(2), { outputMode: "last" }, { outputMode: "all" }]) expect(gathered("reduce", FIELD, pick)).toBe("a,c,d")
    expect(gathered("reduce", FIELD, range("2", "3"))).toBe("c,d")
  })

  it("a list step reads no range, and keeps the place of a dropped clip", () => {
    expect(gathered("filter-list", FIELD, range("2", "3"))).toBe("a,c,d")
    expect(gathered("filter-list", CLIPS)).toBe("a,,c,d")
  })

  it("Combine Text, Split Text and Extract Field take what the wire names", () => {
    for (const type of ["combine-text", "split-text", "extract-field"]) {
      expect([undefined, EACH, item(2), { outputMode: "last" }, range("2", "3")].map((pick) => gathered(type, FIELD, pick))).toEqual(["a,c,d", "a,c,d", "c", "shown", "c,d"])
    }
    expect(gathered("split-text", TAKES, undefined, "last")).toBe("shown")
  })

  it("is left the value the source shows when nothing is in the list, but a List's", () => {
    expect(gathered("reduce", list([""], { selected: "shown" }))).toBe("shown")
    expect(gathered("reduce", list([""]))).toBe("none")
    expect(gathered("reduce", undefined)).toBe("shown")
  })
})

describe("a List's column", () => {
  it("takes every row, blank ones kept, after the wire's range over rows", () => {
    expect(said(columnRows(LIST, EACH))).toBe("a,,c,d")
    expect(said(columnRows(LIST, { outputMode: "all" }))).toBe("a,,c,d")
    expect(said(columnRows(LIST, range("2", "3")))).toBe(",c")
  })

  it("takes one value whole from a wire set to one", () => {
    expect([item(2), { outputMode: "item:1" }, { outputMode: "last" }].map((pick) => [namesOneValue(pick), said(columnRows(LIST, pick))])).toEqual([[true, "c"], [true, "c"], [true, "d"]])
    expect([undefined, EACH, { outputMode: "all" }].map(namesOneValue)).toEqual([false, false, false])
    expect(said(columnRows(undefined, EACH))).toBe("shown")
  })
})

it("reads two thousand rows for two thousand runs at once", () => {
  const long = list(Array.from({ length: 2000 }, (_, row) => (row % 3 ? `row ${row}` : "")))
  const started = performance.now()
  for (let row = 0; row < 2000; row++) readWire(long, EACH, "each", row)
  expect(performance.now() - started).toBeLessThan(200)
})

it("a step that joins texts takes the digest of a feed's posts, and each post where the wire names it or leaves another pip", () => {
  const posts = [{ id: 1, text: "one owl" }, { id: 2, text: "two owls" }]
  const rows = posts.map((post) => JSON.stringify(post))
  expect(takesTheDigest("telegram-channel-feed", "text", posts, rows, undefined)).toBe(true)
  // The older name of the same pip.
  expect(takesTheDigest("telegram-channel-feed", "out", posts, rows, { outputMode: "each" })).toBe(true)
  expect(takesTheDigest("telegram-channel-feed", "json", posts, rows, undefined)).toBe(false)
  expect(takesTheDigest("telegram-channel-feed", "text", posts, rows, { outputMode: "item", itemIndex: "2" })).toBe(false)
  expect(takesTheDigest("telegram-channel-feed", "text", posts, rows, { selectorMode: "range", rangeFrom: "1", rangeTo: "1" })).toBe(false)
  // What a step that ran once per row wrote is no list of its records.
  expect(takesTheDigest("social-search", "text", posts, ["a digest", "another"], undefined)).toBe(false)
})

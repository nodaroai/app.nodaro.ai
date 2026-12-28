import { extractAllGeneratedResults, spreadJsonArrayIfSingleton } from "../generated-results.js"

describe("spreadJsonArrayIfSingleton", () => {
  it("spreads a single JSON-array string into stringified elements", () => {
    const input = [JSON.stringify([{ a: 1 }, { a: 2 }])]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toEqual(['{"a":1}', '{"a":2}'])
  })

  it("preserves string elements verbatim (no double-stringify)", () => {
    const input = [JSON.stringify(["hello", "world"])]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toEqual(["hello", "world"])
  })

  it("leaves multi-item lists alone", () => {
    const input = [JSON.stringify([1, 2]), JSON.stringify([3, 4])]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toBe(input)
  })

  it("leaves non-JSON single items alone", () => {
    const input = ["just a sentence"]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toBe(input)
  })

  it("leaves JSON objects (non-array) alone", () => {
    const input = [JSON.stringify({ a: 1, b: 2 })]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toBe(input)
  })

  it("leaves an empty JSON array alone", () => {
    const input = ["[]"]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toBe(input)
  })

  it("handles whitespace-padded JSON arrays", () => {
    const input = ["  [1, 2, 3]  "]
    const result = spreadJsonArrayIfSingleton(input)
    expect(result).toEqual(["1", "2", "3"])
  })

  it("leaves empty list alone", () => {
    const result = spreadJsonArrayIfSingleton([])
    expect(result).toEqual([])
  })
})

describe("extractAllGeneratedResults", () => {
  it("lists every result by its link, else its text", () => {
    expect(extractAllGeneratedResults({ generatedResults: [{ url: "https://cdn.example.com/a.png", text: "a" }, { text: "b" }] })).toEqual(["https://cdn.example.com/a.png", "b"])
  })

  it("reads what a stored workflow may hold there instead as nothing", () => {
    for (const saved of [undefined, null, "https://cdn.example.com/a.png", 7, { url: "https://cdn.example.com/a.png" }, [], [null, 7, "a", {}, { url: 7 }]]) {
      expect(extractAllGeneratedResults({ generatedResults: saved }), JSON.stringify(saved)).toBeUndefined()
    }
    expect(extractAllGeneratedResults({ generatedResults: [null, { text: "b" }] })).toEqual(["b"])
  })
})

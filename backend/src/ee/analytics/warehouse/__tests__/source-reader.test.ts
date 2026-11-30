import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  calls: [] as [string, unknown[]][],
  answer: { data: [] as unknown, error: null as { message: string } | null },
}))

vi.mock("../../../../lib/supabase.js", () => {
  const chain: Record<string, unknown> = {}
  for (const method of ["select", "gte", "lte", "lt", "or", "order", "limit", "eq", "maybeSingle"]) {
    chain[method] = (...args: unknown[]) => {
      h.calls.push([method, args])
      return chain
    }
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(h.answer)
  return { supabase: { from: (table: string) => { h.calls.push(["from", [table]]); return chain } } }
})

const { readCreditUnitChange, readSource } = await import("../source-reader.js")
const { afterFilter, readPage } = await import("../../paged-read.js")
const { WAREHOUSE_TABLES } = await import("../data-map.js")
type PageRequest = import("../../paged-read.js").PageRequest
type WarehouseTable = import("../types.js").WarehouseTable

const mapTable = (name: string): WarehouseTable => WAREHOUSE_TABLES.find((t) => t.name === name)!
const shares = mapTable("shares")
const jobs = mapTable("jobs")
const NO_CHANGE = { creditUnit: { changedAt: null }, names: null, toThemself: true } as const

beforeEach(() => {
  h.calls.length = 0
  h.answer = { data: [], error: null }
})

const share = (id: string) => ({ id, user_id: "u1", kind: "job", created_at: "2026-11-01T00:00:00Z", revoked_at: null, cursor_0: id })

async function collect(table: WarehouseTable, since: string | null, pages: Record<string, unknown>[][], requests: PageRequest[] = []) {
  const left = [...pages]
  const out: unknown[] = []
  const readPage = async (request: PageRequest) => {
    requests.push(request)
    return left.shift() ?? []
  }
  for await (const batch of readSource(table, since, NO_CHANGE, { readPage, pageRows: 2 })) out.push(...batch)
  return out
}

describe("readSource", () => {
  it("reads page after page, each after the last row of the one before", async () => {
    const requests: PageRequest[] = []
    const rows = await collect(shares, null, [[share("a"), share("b")], [share("c")]], requests)
    expect(rows).toHaveLength(3)
    expect(requests.map((r) => r.after)).toEqual([null, ["b"], ["c"]])
    expect(requests[0]).toMatchObject({ source: "share_links", order: ["id"], limit: 2 })
  })

  it("asks for what was written since, whenever it is of, where a row can arrive long after it was made", async () => {
    const charges = mapTable("stripe_charges")
    expect(charges.copy).toEqual({ kind: "history", by: "created_at", changed: "pulled_at", windowDays: 1 })
    const requests: PageRequest[] = []
    await collect(charges, "2026-11-27T02:30:00.000Z", [[]], requests)
    expect(requests[0]).toMatchObject({ source: "stripe_charges", order: ["id"], within: { column: "pulled_at", since: "2026-11-27T02:30:00.000Z" } })
  })

  it("goes on after a page shorter than asked for: only an empty one is the end", async () => {
    expect(await collect(shares, null, [[share("a")], [share("b"), share("c")], [share("d")]])).toHaveLength(4)
  })

  it("sends only the map's columns, never the cursor", async () => {
    const [row] = await collect(shares, null, [[share("a")]])
    expect(Object.keys(row as object)).toEqual(["id", "user_id", "kind", "created_at", "revoked_at"])
  })

  it("reads a history from a moment on, and a mirror whole, both by the key: a time without an index would read the whole table for every page", async () => {
    const requests: PageRequest[] = []
    await collect(jobs, "2026-10-24T00:00:00.000Z", [[]], requests)
    expect(requests[0]).toMatchObject({ order: ["id"], since: null, within: { column: "created_at", since: "2026-10-24T00:00:00.000Z" } })
    const all: PageRequest[] = []
    await collect(jobs, null, [[]], all)
    expect(all[0]).toMatchObject({ order: ["id"], since: null })
    expect(all[0]).not.toHaveProperty("within")
    const mirror: PageRequest[] = []
    await collect(shares, "2026-10-24T00:00:00.000Z", [[]], mirror)
    expect(mirror[0]).toMatchObject({ since: null })
    expect(mirror[0]).not.toHaveProperty("within")
  })

  it("asks of every history's every page by a key the database has an index of", () => {
    for (const table of WAREHOUSE_TABLES.filter((t) => t.copy.kind === "history")) expect(table.key, table.name).toEqual(["id"])
  })

  it("reads a history from its newest row back when it is asked to", async () => {
    const requests: PageRequest[] = []
    const readPage = async (request: PageRequest) => {
      requests.push(request)
      return []
    }
    for await (const _ of readSource(jobs, null, NO_CHANGE, { readPage, newestFirst: true })) void _
    expect(requests[0]).toMatchObject({ order: ["created_at", "id"], newestFirst: true })
  })

  it("stops when the paging does not move on, rather than reading the same rows for ever", async () => {
    await expect(collect(shares, null, [[share("a")], [share("a")]])).rejects.toThrow(/does not move on/)
  })

  it("ends with the error of a page that failed: a copy is made from a whole read or not at all", async () => {
    const readPage = vi.fn().mockResolvedValueOnce([share("a")]).mockRejectedValueOnce(new Error("connection lost"))
    const read = async () => {
      for await (const _ of readSource(shares, null, NO_CHANGE, { readPage })) void _
    }
    await expect(read()).rejects.toThrow("connection lost")
  })
})

describe("afterFilter", () => {
  it("is rows after the last one, in the order of the columns", () => {
    expect(afterFilter(["id"], ["b"])).toBe('id.gt."b"')
    expect(afterFilter(["created_at", "id"], ["2026-11-01T00:00:00.123+00:00", "b"])).toBe(
      'created_at.gt."2026-11-01T00:00:00.123+00:00",and(created_at.eq."2026-11-01T00:00:00.123+00:00",id.gt."b")',
    )
  })

  it("takes a value that could end its quotes as it is, so no row stops a night", () => {
    expect(afterFilter(["id"], ['x"),or(id.gt."0'])).toBe('id.gt."x\\"),or(id.gt.\\"0"')
    expect(afterFilter(["id"], ["a\\"])).toBe('id.gt."a\\\\"')
  })

  it("is rows before the last one, when they are read from the newest back", () => {
    expect(afterFilter(["created_at", "id"], ["2026-11-01T00:00:00Z", "b"], true)).toBe(
      'created_at.lt."2026-11-01T00:00:00Z",and(created_at.eq."2026-11-01T00:00:00Z",id.lt."b")',
    )
  })

  it("refuses to go on after a row without a key", () => {
    expect(() => afterFilter(["id"], [""])).toThrow(/without a key/)
    expect(() => afterFilter(["day", "id"], ["2026-11-01"])).toThrow(/without a key/)
  })

  it("takes a name with slashes, commas and brackets in it, quoted", () => {
    expect(afterFilter(["model"], ["labs/flux-1.1 (pro), v2"])).toBe('model.gt."labs/flux-1.1 (pro), v2"')
  })
})

describe("readPage", () => {
  it("asks for the columns, the window, the place to go on from and the order", async () => {
    h.answer = { data: [{ id: "a" }], error: null }
    const rows = await readPage({ source: "jobs", select: "id,created_at", order: ["created_at", "id"], since: "2026-10-24T00:00:00Z", after: ["2026-10-25T00:00:00Z", "b"], limit: 1000 })
    expect(rows).toEqual([{ id: "a" }])
    expect(h.calls).toEqual([
      ["from", ["jobs"]],
      ["select", ["id,created_at"]],
      // Where the page before ended: an index on the first column finds the place.
      ["gte", ["created_at", "2026-10-25T00:00:00Z"]],
      ["or", ['created_at.gt."2026-10-25T00:00:00Z",and(created_at.eq."2026-10-25T00:00:00Z",id.gt."b")']],
      ["order", ["created_at", { ascending: true }]],
      ["order", ["id", { ascending: true }]],
      ["limit", [1000]],
    ])
  })

  it("asks for a window of a column that is none of the order's on every page", async () => {
    await readPage({ source: "jobs", select: "id", order: ["id"], since: null, within: { column: "created_at", since: "2026-10-24T00:00:00Z" }, after: ["b"], limit: 10 })
    expect(h.calls).toEqual([
      ["from", ["jobs"]],
      ["select", ["id"]],
      ["gte", ["id", "b"]],
      ["gte", ["created_at", "2026-10-24T00:00:00Z"]],
      ["or", ['id.gt."b"']],
      ["order", ["id", { ascending: true }]],
      ["limit", [10]],
    ])
  })

  it("from the newest back, goes on before the place and never past the window's beginning", async () => {
    await readPage({ source: "jobs", select: "id", order: ["created_at", "id"], since: "2026-10-24T00:00:00Z", after: ["2026-10-25T00:00:00Z", "b"], newestFirst: true, limit: 10 })
    expect(h.calls).toEqual([
      ["from", ["jobs"]],
      ["select", ["id"]],
      ["gte", ["created_at", "2026-10-24T00:00:00Z"]],
      ["lte", ["created_at", "2026-10-25T00:00:00Z"]],
      ["or", ['created_at.lt."2026-10-25T00:00:00Z",and(created_at.eq."2026-10-25T00:00:00Z",id.lt."b")']],
      ["order", ["created_at", { ascending: false }]],
      ["order", ["id", { ascending: false }]],
      ["limit", [10]],
    ])
  })

  it("reads the first page from the window's beginning, and nothing from its end on", async () => {
    h.answer = { data: [], error: null }
    await readPage({ source: "model_days", select: "day", order: ["day"], since: "2026-11-16", until: "2026-11-23", after: null, limit: 10 })
    expect(h.calls).toEqual([
      ["from", ["model_days"]], ["select", ["day"]], ["gte", ["day", "2026-11-16"]], ["lt", ["day", "2026-11-23"]], ["order", ["day", { ascending: true }]], ["limit", [10]],
    ])
  })

  it("throws what the database said", async () => {
    h.answer = { data: null, error: { message: "permission denied" } }
    await expect(readPage({ source: "jobs", select: "id", order: ["id"], since: null, after: null, limit: 10 })).rejects.toThrow("permission denied")
  })
})

describe("readCreditUnitChange", () => {
  it("is the moment the unit changed, or nothing where it never did", async () => {
    h.answer = { data: { applied_at: "2026-07-30T15:58:21Z" }, error: null }
    expect(await readCreditUnitChange()).toBe("2026-07-30T15:58:21Z")
    h.answer = { data: null, error: null }
    expect(await readCreditUnitChange()).toBeNull()
  })

  it("fails rather than send old amounts in the wrong unit", async () => {
    h.answer = { data: null, error: { message: "boom" } }
    await expect(readCreditUnitChange()).rejects.toThrow("boom")
  })
})

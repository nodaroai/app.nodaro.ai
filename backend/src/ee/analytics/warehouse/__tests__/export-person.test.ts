import { describe, expect, it, vi } from "vitest"
import { GoogleApiError } from "../../../lib/site-analytics/google-api.js"
import { WAREHOUSE_TABLES } from "../data-map.js"
import { exportPerson, MAX_ROWS, personCondition } from "../export-person.js"
import type { RowFilter } from "../source-reader.js"
import type { Row, WarehouseTable } from "../types.js"

const PERSON = "0b9c1d0e-1111-4222-8333-444455556666"
const NOW = Date.parse("2026-11-28T12:00:00Z")
const mapTable = (name: string): WarehouseTable => WAREHOUSE_TABLES.find((t) => t.name === name)!
const q = (name: string) => `\`d.${name}\``
const context = { creditUnit: { changedAt: null }, names: null, toThemself: true } as const
const whole = new Set(WAREHOUSE_TABLES.map((t) => t.name))

/** An export without what is kept in the app database alone, which has a test of its own. */
const exported: typeof exportPerson = async (person, tables, deps) => {
  const result = await exportPerson(person, tables, { readKept: async () => [], ...deps })
  return { ...result, tables: result.tables.filter((t) => tables.some((x) => x.name === t.table)) }
}

describe("whose rows a table's are", () => {
  it("are the ones that name the person", () => {
    expect(personCondition(mapTable("jobs"), WAREHOUSE_TABLES, q)).toBe("user_id = @person")
  })

  it("or the ones that are theirs through another table, however far", () => {
    expect(personCondition(mapTable("stripe_charges"), WAREHOUSE_TABLES, q)).toBe(
      "(customer_id IN (SELECT stripe_customer_id FROM `d.stripe_customers` WHERE user_id = @person))",
    )
    const lines = personCondition(mapTable("stripe_invoice_lines"), WAREHOUSE_TABLES, q)
    expect(lines).toContain("invoice_id IN (SELECT id FROM `d.stripe_invoices` WHERE (customer_id IN")
    const balance = personCondition(mapTable("stripe_balance_entries"), WAREHOUSE_TABLES, q)
    expect(balance!.split(" OR ")).toHaveLength(3)
  })

  it("or the visits of their browsers from before there was an account, and never another account's", () => {
    const browsers = ["visits", "pageviews", "journey_events"].map((t) => `SELECT visitor_id FROM \`d.${t}\` WHERE user_id = @person`).join(" UNION DISTINCT ")
    expect(personCondition(mapTable("pageviews"), WAREHOUSE_TABLES, q)).toBe(`(user_id = @person OR (user_id IS NULL AND visitor_id IN (${browsers})))`)
  })

  it("are nobody's when nothing leads to a person", () => {
    expect(personCondition(mapTable("workspaces"), WAREHOUSE_TABLES, q)).toBeNull()
  })
})

describe("a person's export from the warehouse", () => {
  it("holds every table that can hold something of theirs, and takes the id as a value", async () => {
    const rows = vi.fn(async (_sql: string, _params: unknown): Promise<Row[]> => [{ id: "x" }])
    async function* read(): AsyncGenerator<readonly Row[]> { yield [] }
    const result = await exported(PERSON, WAREHOUSE_TABLES, { store: { rows: rows as never, qualified: q }, whole, context, now: () => NOW, read })
    expect(result).toMatchObject({ personId: PERSON, madeAt: "2026-11-28T12:00:00.000Z" })
    // What a history keeps after the app deleted it. A browser's older visits still name nobody there, and may be another account's: the app names them.
    const histories = WAREHOUSE_TABLES.filter((t) => t.copy.kind === "history" && (t.personColumn || t.through) && !["visits", "pageviews", "journey_events"].includes(t.name)).map((t) => t.name)
    expect(result.tables.filter((t) => t.readFrom === "app and warehouse").map((t) => t.table)).toEqual(histories)
    expect(histories).toContain("jobs")
    expect(result.tables.map((t) => t.table)).toEqual(WAREHOUSE_TABLES.filter((t) => t.personColumn || t.through).map((t) => t.name))
    for (const [sql, params] of rows.mock.calls) {
      expect(sql).not.toContain(PERSON)
      expect(params).toEqual({ person: PERSON })
    }
  })

  it("says when there was more than it holds, and asks for the newest", async () => {
    const many = Array.from({ length: MAX_ROWS + 1 }, (_, i): Row => ({ id: String(i) }))
    const asked: string[] = []
    const rows = async (sql: string): Promise<Row[]> => { asked.push(sql); return many }
    async function* read(): AsyncGenerator<readonly Row[]> { yield [] }
    const result = await exported(PERSON, [mapTable("jobs"), mapTable("users")], { store: { rows: rows as never, qualified: q }, whole, context, read })
    expect(result.tables[0]).toMatchObject({ truncated: true })
    expect(result.tables[0]!.rows).toHaveLength(MAX_ROWS)
    expect(asked[0]).toContain(`ORDER BY \`created_at\` DESC LIMIT ${MAX_ROWS + 1}`)
    // A mirror has nothing the app has not.
    expect(asked).toHaveLength(1)
  })

  it("has what the app has now, also where the copy is of another day, and what only the warehouse still has", async () => {
    const row = (id: string, status: string, day: string): Row => ({ id, user_id: PERSON, status, created_at: `${day}T10:00:00Z` })
    const kept = [row("old", "completed", "2026-06-01"), row("run", "processing", "2026-11-20")]
    const now = [row("run", "completed", "2026-11-20"), row("new", "completed", "2026-11-28")]
    async function* read(): AsyncGenerator<readonly Row[]> { yield now }
    const result = await exported(PERSON, [mapTable("jobs")], { store: { rows: (async () => kept) as never, qualified: q }, whole, context, read })
    const told = new Map(result.tables[0]!.rows.map((r) => [r.id, r.status]))
    expect(told).toEqual(new Map([["old", "completed"], ["run", "completed"], ["new", "completed"]]))
  })

  it("does without a table that is not there, and fails when the warehouse does not answer: half of it is not all of it", async () => {
    const one: Row = { id: "run", user_id: PERSON }
    async function* read(): AsyncGenerator<readonly Row[]> { yield [one] }
    const failing = (err: Error) => ({ rows: (async () => { throw err }) as never, qualified: q })
    const missing = await exported(PERSON, [mapTable("jobs")], { store: failing(new GoogleApiError(404, "not found")), whole, context, read })
    expect(missing.tables[0]!.rows).toEqual([one])
    await expect(exported(PERSON, [mapTable("jobs")], { store: failing(new GoogleApiError(403, "quota")), whole, context, read })).rejects.toThrow("quota")
  })
})

describe("a table the warehouse does not have whole", () => {
  it("is read from the app database alone, and so is one whose rows are found through it", async () => {
    async function* read(): AsyncGenerator<readonly Row[]> { yield [] }
    const asked: string[] = []
    const rows = async (sql: string): Promise<Row[]> => { asked.push(sql); return [] }
    const tables = ["users", "jobs", "stripe_customers", "stripe_charges", "visits", "customer_days"].map(mapTable)
    const result = await exported(PERSON, tables, { store: { rows: rows as never, qualified: q }, whole: new Set(["users", "jobs", "stripe_charges", "visits"]), context, read })
    expect(result.tables.map((t) => [t.table, t.readFrom])).toEqual([
      ["users", "app"], ["jobs", "app and warehouse"], ["stripe_customers", "app"], ["stripe_charges", "app"], ["visits", "app"], ["customer_days", "app"],
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain("`d.jobs`")
  })
})

describe("a person's export where there is no warehouse", () => {
  const data: Record<string, Row[]> = {
    stripe_customers: [{ stripe_customer_id: "cus_1", user_id: PERSON, org_id: null, created_at: "2026-11-01T00:00:00Z" }],
    stripe_charges: [{ id: "ch_1", customer_id: "cus_1" }],
    stripe_refunds: [{ id: "re_1", charge_id: "ch_1" }],
    stripe_balance_entries: [{ id: "txn_1", source_id: "ch_1" }],
  }

  it("reads the app database through the same map, and follows what is theirs through another table", async () => {
    const asked: [string, RowFilter][] = []
    async function* read(table: WarehouseTable, _context: unknown, only: RowFilter): AsyncGenerator<readonly Row[]> {
      asked.push([table.name, only])
      yield data[table.name] ?? []
    }
    const tables = ["stripe_customers", "stripe_charges", "stripe_refunds", "stripe_balance_entries", "workspaces"].map(mapTable)
    const result = await exported(PERSON, tables, { store: null, whole, context, read })
    expect(new Set(result.tables.map((t) => t.readFrom))).toEqual(new Set(["app"]))
    expect(result.tables.map((t) => [t.table, t.rows.length])).toEqual([["stripe_customers", 1], ["stripe_charges", 1], ["stripe_refunds", 1], ["stripe_balance_entries", 1]])
    expect(asked).toContainEqual(["stripe_customers", { column: "user_id", values: [PERSON] }])
    expect(asked).toContainEqual(["stripe_charges", { column: "customer_id", values: ["cus_1"] }])
    expect(asked).toContainEqual(["stripe_refunds", { column: "charge_id", values: ["ch_1"] }])
    expect(asked).toContainEqual(["stripe_balance_entries", { column: "source_id", values: ["ch_1"] }])
    expect(asked.filter(([name]) => name === "stripe_charges")).toHaveLength(1)
  })

  it("reads the visits of their browsers from before there was an account, and never another account's", async () => {
    const mine = { id: "v1", visitor_id: "b1", user_id: PERSON }
    const before = { id: "v0", visitor_id: "b1", user_id: null }
    const theirs = { id: "v2", visitor_id: "b1", user_id: "somebody-else" }
    async function* read(table: WarehouseTable, _context: unknown, only: RowFilter): AsyncGenerator<readonly Row[]> {
      if (table.name === "visits") yield only.column === "user_id" ? [mine] : [mine, before, theirs]
      else if (table.name === "pageviews" && only.column === "user_id") yield [{ id: 9, visitor_id: "b2", user_id: PERSON }]
      else if (table.name === "pageviews") yield only.values.includes("b1") && only.values.includes("b2") ? [{ id: 8, visitor_id: "b2", user_id: null }] : []
    }
    const result = await exported(PERSON, ["visits", "pageviews"].map(mapTable), { store: null, whole, context, read })
    expect(result.tables.map((t) => [t.table, t.rows.map((r) => r.id)])).toEqual([["visits", ["v1", "v0"]], ["pageviews", [9, 8]]])
  })

  it("holds the newest of a person with more rows than it holds, whichever way they were found", async () => {
    // Two reads of one table: a thousand chunks of rows each, the newest first; the second has the newer ones.
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1) + minute * 60_000).toISOString()
    const customers = Array.from({ length: 150 }, (_, i): Row => ({ stripe_customer_id: `cus_${i}`, user_id: PERSON }))
    async function* read(table: WarehouseTable, _context: unknown, only: RowFilter): AsyncGenerator<readonly Row[]> {
      if (table.name === "stripe_customers") yield customers
      else {
        const second = only.values.includes("cus_149")
        const count = second ? 60_000 : 70_000
        for (let from = count; from > 0; from -= 10_000) {
          yield Array.from({ length: 10_000 }, (_, i): Row => ({ id: `${second ? "b" : "a"}${from - i}`, created_at: at((second ? 100_000 : 0) + from - i) }))
        }
      }
    }
    const result = await exported(PERSON, ["stripe_customers", "stripe_charges"].map(mapTable), { store: null, whole, context, read })
    const charges = result.tables.find((t) => t.table === "stripe_charges")!
    expect(charges.truncated).toBe(true)
    expect(charges.rows).toHaveLength(MAX_ROWS)
    expect(charges.rows.filter((r) => String(r.id).startsWith("b"))).toHaveLength(60_000)
    expect(charges.rows[0]!.id).toBe("b60000")
    expect(charges.rows.at(-1)!.id).toBe("a30001")
  })

  it("asks for the person by the source's own column", async () => {
    const asked: RowFilter[] = []
    async function* read(_table: WarehouseTable, _context: unknown, only: RowFilter): AsyncGenerator<readonly Row[]> {
      asked.push(only)
    }
    await exported(PERSON, [mapTable("shares"), mapTable("users")], { store: null, whole, context, read })
    expect(asked).toEqual([{ column: "owner_id", values: [PERSON] }, { column: "id", values: [PERSON] }])
  })
})

describe("what is kept of a person and never leaves for the warehouse", () => {
  it("is in their export too, from the app database: why the score, what a week knew, and what is kept of what they deleted", async () => {
    const asked: [string, unknown][] = []
    const readKept = async (source: string, select: string, only: RowFilter): Promise<readonly Record<string, unknown>[]> => {
      asked.push([source, only])
      return source === "customer_health" ? [{ user_id: PERSON, as_of: "2026-11-28", reasons: [{ rule: "recency", points: -20 }] }] : []
    }
    const result = await exportPerson(PERSON, [mapTable("users")], { store: null, whole, context, read: async function* () { yield [] }, readKept })
    expect(result.tables.map((t) => t.table)).toEqual(["users", "customer_health_reasons", "weekly_people_detail", "deleted_runs", "deleted_asks", "run_places"])
    expect(result.tables[1]).toMatchObject({ readFrom: "app", truncated: false, rows: [{ reasons: [{ rule: "recency", points: -20 }] }] })
    expect(asked.map(([source]) => source)).toEqual(["customer_health", "weekly_people", "analytics_deleted_runs", "analytics_deleted_asks", "analytics_run_places"])
    for (const [, only] of asked) expect(only).toEqual({ column: "user_id", values: [PERSON] })
  })
})

describe("a person", () => {
  it("is an account id and nothing else", async () => {
    await expect(exportPerson("x' OR 1=1", WAREHOUSE_TABLES, { store: null, whole, context })).rejects.toThrow(/account id/)
  })
})

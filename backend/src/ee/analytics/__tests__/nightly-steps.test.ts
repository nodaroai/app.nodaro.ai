import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Copy = { table: string; status: "ok" | "failed"; read: number; changed: number; problem?: string }
type Page = readonly Record<string, unknown>[]

const h = vi.hoisted(() => ({
  calls: [] as [string, unknown[]][],
  off: null as string | null,
  moneyAt: null as number | null,
  plansAt: null as number | null,
  invoicesAt: null as number | null,
  noted: [] as string[],
  counted: { full: true, countedTo: null as string | null, countedOn: null as string | null },
  pulls: [] as { kind: string; status: string; rows: number; problem?: string }[],
  copies: [] as Copy[],
  forgotten: [] as { table: string; status: string; people: number; rows: number; problem?: string }[],
  namesFail: false,
  unitFails: false,
  read: [] as string[],
  repair: { written: 0 } as { written: number } | Error,
  sourcePages: [] as Page[],
}))

const note = vi.hoisted(() => (name: string, answer: (...args: never[]) => unknown) => async (...args: unknown[]) => {
  h.calls.push([name, args])
  return (answer as (...a: unknown[]) => unknown)(...args)
})

vi.mock("../../../lib/supabase.js", () => ({ supabase: {} }))
vi.mock("../../billing/stripe-client.js", () => ({ getStripe: () => ({}) }))
vi.mock("../../billing/first-payment-repair.js", () => ({
  recordMissedFirstPayments: note("recordMissedFirstPayments", () => {
    if (h.repair instanceof Error) throw h.repair
    return { written: h.repair.written, left: { notGranted: 0, noPlan: 0 } }
  }),
}))
vi.mock("../../lib/loops-client.js", () => ({ isLoopsConfigured: () => true }))
vi.mock("../checks/run.js", () => ({
  runChecks: note("runChecks", () => ({ checks: [{ name: "revenue", period: "2026-11", ok: true }, { name: "risk", period: "now", ok: null }, { name: "model-cost", period: "2026-10", ok: false }], problems: ["payments: no answer"] })),
  saveChecks: note("saveChecks", () => undefined),
}))
vi.mock("../clarity.js", () => ({ pullClarity: note("pullClarity", () => ({ day: "2026-11-27", rows: 4 })) }))
vi.mock("../compute.js", () => ({ compute: () => ({ health: [{ userId: "u1" }], entering: [{ userId: "u1" }], results: { revenue: {}, risk: {} } }) }))
vi.mock("../facts/load.js", () => ({ loadFacts: note("loadFacts", () => ({ today: "2026-11-28", consented: new Set(["u1"]) })) }))
vi.mock("../facts/refresh.js", async (original) => ({ ...(await original<object>()), refreshDays: note("refreshDays", () => ({ customerDays: 10, modelDays: 4 })) }))
vi.mock("../known-names.js", () => ({
  namesToCount: async () => [],
  readAllNames: async () => {
    h.read.push("names")
    if (h.namesFail) throw new Error("the names could not be read")
    return { kinds: new Set(["k"]), models: new Set(["m"]) }
  },
}))
vi.mock("../segments.js", () => ({
  segmentDeps: () => ({}),
  syncSegments: note("syncSegments", () => ({ changed: 1, sent: 1, cleared: 0, notThere: 0, failed: 0, waiting: 0 })),
  clearSegments: note("clearSegments", () => ({ changed: 0, sent: 0, cleared: 2, notThere: 0, failed: 0, waiting: 0 })),
}))
vi.mock("../store.js", () => ({
  forgetOld: note("forgetOld", () => ({ customer_days: 3 })),
  readExperiment: async () => ({ key: "next-action-1" }),
  readMembers: async () => [],
  saveComputed: note("saveComputed", () => ({ saved: 1, days: 1 })),
}))
vi.mock("../stripe/pull.js", () => ({ STRIPE_KINDS: [], pullStripe: note("pullStripe", () => h.pulls) }))
vi.mock("../stripe/source.js", () => ({ paymentsOff: () => h.off, stripeSource: () => ({}) }))
vi.mock("../sync-state.js", () => ({
  countAccountsFrom: note("countAccountsFrom", () => 1_600),
  daysState: () => ({ read: async () => h.counted, note: async (to: string) => { h.noted = [...h.noted, to] }, save: note("saveDays", () => undefined) }),
  moneyReadAt: async () => h.moneyAt,
  kindReadAt: async (kind: string) => (kind === "subscriptions" ? h.plansAt : kind === "invoices" ? h.invoicesAt : null),
  stripeState: () => ({}),
  upsertById: async () => undefined,
  warehouseState: () => ({}),
}))
vi.mock("../warehouse/copy.js", () => ({ copyTables: note("copyTables", () => h.copies) }))
vi.mock("../warehouse/forget.js", () => ({ forgetDeleted: note("forgetDeleted", () => h.forgotten) }))
vi.mock("../warehouse/setup.js", () => ({
  DATASET_DESCRIPTION: "d", warehouseSetup: () => ({ wanted: true, problems: [] }),
  warehouseStore: () => ({ ensureDataset: note("ensureDataset", () => undefined) }),
}))
vi.mock("../warehouse/source-reader.js", () => ({
  readCreditUnitChange: async () => {
    h.read.push("unit")
    if (h.unitFails) throw new Error("the unit could not be read")
    return "2026-07-30T00:00:00Z"
  },
  readSource: async function* () {
    for (const page of h.sourcePages) yield page
  },
}))

const { nightlySteps } = await import("../nightly-steps.js")
const { USERS_TABLE, WAREHOUSE_TABLES } = await import("../warehouse/data-map.js")

const NOW = Date.parse("2026-11-28T02:30:00Z")

beforeEach(() => {
  Object.assign(h, {
    calls: [], off: null, moneyAt: NOW - 1_000, plansAt: NOW - 500, invoicesAt: NOW - 400, counted: { full: true, countedTo: null, countedOn: "2026-11-27" }, pulls: [], copies: [], forgotten: [], namesFail: false, unitFails: false, read: [],
    repair: { written: 0 }, sourcePages: [],
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
})

const steps = () => {
  const all = nightlySteps(() => NOW)
  return (name: string) => all.find((s) => s.name === name)!.run()
}
const argsOf = (name: string): unknown[] => h.calls.find(([n]) => n === name)![1]
const called = (name: string): boolean => h.calls.some(([n]) => n === name)

describe("the money of a night", () => {
  it("is every kind, and says which could not be read", async () => {
    h.pulls = [{ kind: "charges", status: "ok", rows: 5 }, { kind: "events", status: "failed", rows: 0, problem: "rate limited" }]
    expect(await steps()("money")).toEqual({ problem: "1 of 2 kinds failed: events: rate limited", detail: { rows: 5, kinds: 1, firstPayments: 0 } })
    h.pulls = [{ kind: "charges", status: "ok", rows: 5 }]
    expect(await steps()("money")).toEqual({ detail: { rows: 5, kinds: 1, firstPayments: 0 } })
  })

  it("writes a plan's first payment the webhook could not record, from what it just read", async () => {
    h.pulls = [{ kind: "invoices", status: "ok", rows: 3 }, { kind: "charges", status: "ok", rows: 5 }]
    h.repair = { written: 2 }
    expect(await steps()("money")).toEqual({ detail: { rows: 8, kinds: 2, firstPayments: 2 } })
    expect(called("recordMissedFirstPayments")).toBe(true)
  })

  it("writes none from a read of the invoices or the charges that failed", async () => {
    for (const kind of ["invoices", "charges"]) {
      h.calls = []
      h.pulls = [{ kind, status: "failed", rows: 0, problem: "rate limited" }]
      expect(await steps()("money")).toEqual({ problem: `1 of 1 kinds failed: ${kind}: rate limited`, detail: { rows: 0, kinds: 0 } })
      expect(called("recordMissedFirstPayments")).toBe(false)
    }
  })

  it("says so when the first payments could not be written, and still counts what it read", async () => {
    h.pulls = [{ kind: "invoices", status: "ok", rows: 3 }]
    h.repair = new Error("[first payments] the payment rows could not be written: timeout")
    expect(await steps()("money")).toEqual({
      problem: "first payments: [first payments] the payment rows could not be written: timeout",
      detail: { rows: 3, kinds: 1 },
    })
  })
})

describe("the days of a night", () => {
  it("are the last four weeks", async () => {
    await steps()("days")
    expect(argsOf("refreshDays")).toEqual(["2026-11-28", "2026-11-01", {}])
    expect(argsOf("saveDays")).toEqual([14, false])
  })

  it("go back over nights that did not count, and leave out no day nobody counted", async () => {
    h.counted = { full: true, countedTo: null, countedOn: "2026-11-22" }
    await steps()("days")
    expect(argsOf("refreshDays")[1]).toBe("2026-10-27")
    h.calls = []
    h.counted = { full: true, countedTo: null, countedOn: "2026-08-01" }
    await steps()("days")
    expect(argsOf("refreshDays")[1]).toBe("2026-08-01")
  })

  it("are all there were the first time, from where it stopped, and say how far they got", async () => {
    h.counted = { full: false, countedTo: null, countedOn: null }
    await steps()("days")
    expect(argsOf("refreshDays")).toEqual(["2026-11-28", "2025-01-01", { counted: expect.any(Function) }])
    expect(argsOf("saveDays")).toEqual([14, true])
    h.calls = []
    // What it counted last may have been a day that was not over: from four weeks before it.
    h.counted = { full: false, countedTo: "2026-03-05", countedOn: null }
    await steps()("days")
    expect(argsOf("refreshDays")[1]).toBe("2026-02-05")
    // And notes only how much further it got.
    h.noted = []
    const { counted } = argsOf("refreshDays")[2] as { counted: (to: string) => Promise<void> }
    for (const to of ["2026-02-12", "2026-03-05", "2026-03-12"]) await counted(to)
    expect(h.noted).toEqual(["2026-03-12"])
    h.calls = []
    h.counted = { full: false, countedTo: "2025-01-10", countedOn: null }
    await steps()("days")
    expect(argsOf("refreshDays")[1]).toBe("2025-01-01")
  })
})

describe("the numbers of a night", () => {
  it("are worked out from the payments as they were read last, also where a night could not read them", async () => {
    h.moneyAt = NOW - 5 * 86_400_000
    expect(await steps()("numbers")).toEqual({ detail: { customers: 1, days: 1, entering: 1 } })
    expect(argsOf("loadFacts")).toEqual([NOW, { moneyAt: h.moneyAt, plansAt: h.plansAt, invoicesAt: h.invoicesAt }])
    expect(called("saveComputed")).toBe(true)
  })

  it("are not kept while half of the payments was read: it would say that nobody paid", async () => {
    h.moneyAt = null
    await expect(steps()("numbers")).rejects.toThrow(/not read whole yet/)
    expect(called("saveComputed")).toBe(false)
  })

  it("are kept where there are no payments to read; and of ones that were once read, until then", async () => {
    h.off = "there are no payments here"
    h.moneyAt = null
    await steps()("numbers")
    expect(argsOf("loadFacts")).toEqual([NOW, { moneyAt: null, plansAt: h.plansAt, invoicesAt: h.invoicesAt }])
    h.calls = []
    h.moneyAt = NOW - 40 * 86_400_000
    await steps()("numbers")
    expect(argsOf("loadFacts")).toEqual([NOW, { moneyAt: h.moneyAt, plansAt: h.plansAt, invoicesAt: h.invoicesAt }])
  })
})

describe("what comes after the numbers", () => {
  it("are the checks, and what could not be checked", async () => {
    const run = steps()
    await expect(run("checks")).rejects.toThrow(/no numbers to check/)
    await run("numbers")
    expect(await run("checks")).toEqual({ problem: "payments: no answer", detail: { passed: 1, notYet: 1, failed: 1, which: "model-cost 2026-10" } })
    expect(called("saveChecks")).toBe(true)
  })

  it("is what the mailing tool is told; without numbers, only what is taken back", async () => {
    const without = steps()
    expect(await without("segments")).toMatchObject({ problem: "there are no numbers to tell", detail: { cleared: 2 } })
    expect(called("syncSegments")).toBe(false)
    const run = steps()
    await run("numbers")
    expect(await run("segments")).toMatchObject({ detail: { sent: 1 } })
    // Who enters tonight is in it.
    expect(argsOf("syncSegments")[1]).toMatchObject({ members: [{ userId: "u1" }] })
  })

  it("is what is too old", async () => {
    expect(await steps()("old")).toEqual({ detail: { customer_days: 3 } })
    expect(argsOf("forgetOld")).toEqual(["2026-11-28"])
  })
})

describe("the copy to the warehouse", () => {
  const ok = (table: string, over: Partial<Copy> = {}): Copy => ({ table, status: "ok", read: 3, changed: 1, ...over })

  it("is of the accounts first, with how many there must be, and then of the rest", async () => {
    h.copies = [ok("users")]
    const run = steps()
    expect(await run("accounts")).toEqual({ detail: { tables: 1, read: 3, changed: 1 } })
    const [tables, deps] = argsOf("copyTables") as [{ name: string }[], { expected: (t: { name: string }, at: number) => Promise<number | undefined> }]
    expect(tables.map((t) => t.name)).toEqual(["users"])
    expect(await deps.expected({ name: "users" }, NOW)).toBe(1_600)
    expect(argsOf("countAccountsFrom")).toEqual(["2026-11-28T02:30:00.000Z"])
    expect(await deps.expected({ name: "shares" }, NOW)).toBeUndefined()
    h.calls = []
    await run("warehouse")
    const rest = (argsOf("copyTables") as [{ name: string }[]])[0].map((t) => t.name)
    expect(rest).not.toContain("users")
    expect(rest).toContain("jobs")
  })

  it("tells of runs only what may be told, and amounts in one unit; where that cannot be read, of the tables that need it nothing", async () => {
    h.copies = [ok("jobs")]
    await steps()("warehouse")
    type Told = [unknown, { context: { names: { kinds: Set<string> } | null; creditUnit: { changedAt: string | null } | null }; missing: object }]
    const [, deps] = argsOf("copyTables") as unknown as Told
    expect([...deps.context.names!.kinds, deps.context.creditUnit]).toEqual(["k", { changedAt: "2026-07-30T00:00:00Z" }])
    expect(deps.missing).toEqual({})
    h.calls = []
    h.namesFail = true
    h.unitFails = true
    await steps()("warehouse")
    const [, without] = argsOf("copyTables") as unknown as Told
    expect(without.context).toEqual({ names: null, creditUnit: null })
    expect(without.missing).toEqual({ names: "the names could not be read", creditUnit: "the unit could not be read" })
  })

  it("asks for neither before the accounts: who is gone is forgotten whatever else cannot be read", async () => {
    h.namesFail = true
    h.unitFails = true
    h.copies = [ok("users")]
    const run = steps()
    expect(await run("accounts")).toEqual({ detail: { tables: 1, read: 3, changed: 1 } })
    expect(h.read).toEqual([])
    h.forgotten = []
    await run("forget")
    expect(called("forgetDeleted")).toBe(true)
  })

  it("says which tables failed, and which were copied and could not be remembered", async () => {
    h.copies = [ok("jobs"), ok("visits", { status: "failed", read: 0, changed: 0, problem: "quota" }), ok("usage", { problem: "the note could not be saved" })]
    expect(await steps()("warehouse")).toEqual({ problem: "2 of 3 tables failed: visits: quota; usage: the note could not be saved", detail: { tables: 2, read: 6, changed: 2 } })
  })

  it("forgets who is gone by the list of accounts made tonight", async () => {
    h.copies = [ok("users")]
    h.forgotten = [{ table: "jobs", status: "ok", people: 2, rows: 7 }, { table: "visits", status: "failed", people: 0, rows: 0, problem: "busy" }]
    const run = steps()
    await run("accounts")
    expect(await run("forget")).toEqual({ problem: "1 of 2 tables failed: visits: busy", detail: { people: 2, rows: 7 } })
    const [, deps] = argsOf("forgetDeleted") as [unknown, { accountsInApp: () => Promise<number> }]
    h.calls = []
    expect(await deps.accountsInApp()).toBe(1_600)
    expect(argsOf("countAccountsFrom")).toEqual(["2026-11-28T02:30:00.000Z"])
  })
})

describe("the copy to the warehouse where provider details are hidden", () => {
  type Table = { name: string; fields: { name: string }[] }
  type Read = (table: { name: string }, since: string | null, context: object) => AsyncIterable<Page>
  const copied = () => argsOf("copyTables") as [Table[], { read?: Read }]
  const CHECK_ROWS: Page = [{ check_id: "model-cost", period: "2026-10" }, { check_id: "revenue", period: "2026-11" }, { check_id: "cost-agrees", period: "28 days" }]

  async function pagesOf(read: Read, table: string): Promise<Page[]> {
    const pages: Page[] = []
    for await (const page of read({ name: table }, null, {})) pages.push(page)
    return pages
  }

  it.each([undefined, "false"])("HIDE_PROVIDER_DETAILS=%s: every table as the map has it, read as before", async (value) => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", value)
    h.copies = [{ table: "jobs", status: "ok", read: 3, changed: 1 }]
    await steps()("warehouse")
    const [tables, deps] = copied()
    const rest = WAREHOUSE_TABLES.filter((t) => t.name !== USERS_TABLE.name)
    expect(tables).toHaveLength(rest.length)
    tables.forEach((table, i) => expect(table).toBe(rest[i]))
    expect(deps).not.toHaveProperty("read")
  })

  it("hidden: no table of the providers' invoices or of the model days, no column that names a provider or a cost, and no check of what runs cost", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    h.copies = [{ table: "jobs", status: "ok", read: 3, changed: 1 }]
    await steps()("warehouse")
    const [tables, deps] = copied()
    const names = tables.map((t) => t.name)
    expect(names).not.toContain("model_days")
    expect(names).not.toContain("provider_invoices")
    expect(names).toContain("checks")
    for (const table of tables) expect(table.fields.map((f) => f.name).filter((n) => /^(lane|provider|asked_provider)$|cost_usd$|^value_usd$/.test(n)), table.name).toEqual([])
    h.sourcePages = [CHECK_ROWS]
    expect(await pagesOf(deps.read!, "checks")).toEqual([[{ check_id: "revenue", period: "2026-11" }]])
    // Every other table's rows are as read.
    h.sourcePages = [[{ id: "j1" }]]
    expect(await pagesOf(deps.read!, "jobs")).toEqual([[{ id: "j1" }]])
  })

  it("hidden: the accounts are copied as before, and who is gone is forgotten from every table of the map", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    h.copies = [{ table: "users", status: "ok", read: 3, changed: 1 }]
    const run = steps()
    await run("accounts")
    expect(copied()[0]).toEqual([USERS_TABLE])
    await run("forget")
    expect((argsOf("forgetDeleted") as [unknown])[0]).toBe(WAREHOUSE_TABLES)
  })
})

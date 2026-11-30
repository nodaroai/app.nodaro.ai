import { describe, expect, it, vi } from "vitest"
import { BigQueryStore, LOAD_BATCH, MirrorShrankError, type TableSpec } from "../bigquery.js"
import type { Row } from "../types.js"

const PROJECT = "nodaro-analytics"
const NOW = Date.parse("2026-11-28T02:30:00Z")
const SPEC: TableSpec = {
  name: "jobs",
  description: "One row per run.",
  columns: [
    { name: "id", type: "STRING", description: "Run id." },
    { name: "credits", type: "INT64", description: "Credits charged." },
    { name: "cost", type: "NUMERIC", description: "What the provider billed." },
    { name: "created_at", type: "TIMESTAMP", description: "When it was asked for." },
  ],
  partitionBy: "created_at",
  keepDays: 762,
}
const TABLE_AS_IT_IS = {
  description: "One row per run.",
  numRows: "2",
  schema: { fields: SPEC.columns.map((c) => ({ name: c.name, type: c.type === "INT64" ? "INTEGER" : c.type, mode: "NULLABLE", description: c.description })) },
}

interface Call {
  method: string
  url: string
  body: Record<string, unknown>
  raw: string
}

/** A BigQuery stand-in: answers each request from `answer`, and records it. */
function fakeGoogle(answer: (call: Call) => Response) {
  const calls: Call[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const raw = typeof init.body === "string" ? init.body : ""
    let body: Record<string, unknown> = {}
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    } catch {
      body = {}
    }
    const call: Call = { method: String(init.method), url, body, raw }
    calls.push(call)
    return answer(call)
  })
  return { fetch, calls }
}

const ok = (body: unknown = {}, status = 200) => new Response(JSON.stringify(body), { status })
const missing = () => ok({ error: { message: "Not found", status: "NOT_FOUND" } }, 404)

const store = (fetch: (url: string, init: RequestInit) => Promise<Response>) =>
  new BigQueryStore({
    projectId: PROJECT, datasetId: "warehouse", location: "EU",
    getToken: async () => "tok", fetch, sleep: async () => {}, now: () => NOW,
  })

const row = (id: string, credits = 1): Row => ({ id, credits, cost: null, created_at: null })

async function* batches(...list: Row[][]): AsyncIterable<readonly Row[]> {
  for (const batch of list) yield batch
}

const isUpload = (c: Call) => c.url.includes("/upload/")
const isQuery = (c: Call) => c.method === "POST" && c.url.endsWith("/queries")
const isJobPoll = (c: Call) => c.method === "GET" && c.url.includes("/jobs/")

/** Every load and statement works; the table has `numRows` rows. */
const working = (numRows = 2) => (c: Call): Response => {
  if (isUpload(c)) return ok({})
  if (isJobPoll(c)) return ok({ status: { state: "DONE" } })
  if (isQuery(c)) return ok({ jobReference: { jobId: "q1" }, jobComplete: true, numDmlAffectedRows: "2" })
  if (c.method === "GET") return ok({ ...TABLE_AS_IT_IS, numRows: String(numRows) })
  return ok({})
}

describe("ensureDataset", () => {
  it("creates it where the settings say, with the shortest time deleted rows can be read back", async () => {
    const made = fakeGoogle((c) => (c.method === "GET" ? missing() : ok({})))
    await store(made.fetch).ensureDataset("The numbers behind Nodaro.")
    expect(made.calls[0]).toMatchObject({ method: "GET", url: expect.stringContaining(`/projects/${PROJECT}/datasets/warehouse`) })
    expect(made.calls[1]).toMatchObject({ method: "POST", url: expect.stringMatching(/\/datasets$/) })
    expect(made.calls[1].body).toMatchObject({ datasetReference: { datasetId: "warehouse" }, location: "EU", maxTimeTravelHours: "48" })
  })

  it("makes none where there is one: a key that may not make datasets copies into one made by hand", async () => {
    const there = fakeGoogle((c) => (c.method === "GET" ? ok({}) : ok({ error: { message: "The caller does not have permission", status: "PERMISSION_DENIED" } }, 403)))
    await expect(store(there.fetch).ensureDataset("x")).resolves.toBeUndefined()
    expect(there.calls.map((c) => c.method)).toEqual(["GET"])
  })

  it("treats one made meanwhile as done, and passes any other refusal on", async () => {
    const meanwhile = fakeGoogle((c) => (c.method === "GET" ? missing() : ok({ error: { message: "Already Exists", status: "ALREADY_EXISTS" } }, 409)))
    await expect(store(meanwhile.fetch).ensureDataset("x")).resolves.toBeUndefined()
    const refused = fakeGoogle(() => ok({ error: { message: "The caller does not have permission", status: "PERMISSION_DENIED" } }, 403))
    await expect(store(refused.fetch).ensureDataset("x")).rejects.toMatchObject({ status: 403, reason: "PERMISSION_DENIED" })
    const cannotMake = fakeGoogle((c) => (c.method === "GET" ? missing() : ok({ error: { message: "The caller does not have permission", status: "PERMISSION_DENIED" } }, 403)))
    await expect(store(cannotMake.fetch).ensureDataset("x")).rejects.toMatchObject({ status: 403 })
  })
})

describe("where it is", () => {
  it("is its project, its dataset and where that lives: any other is another warehouse", () => {
    expect(store(fakeGoogle(() => ok({})).fetch).place()).toBe("nodaro-analytics.warehouse@EU")
  })
})

describe("exists", () => {
  it("is whether a table is there, and an error is none of both", async () => {
    expect(await store(fakeGoogle(() => ok(TABLE_AS_IT_IS)).fetch).exists("jobs")).toBe(true)
    expect(await store(fakeGoogle(() => missing()).fetch).exists("jobs")).toBe(false)
    await expect(store(fakeGoogle(() => ok({ error: { message: "no", status: "PERMISSION_DENIED" } }, 403)).fetch).exists("jobs")).rejects.toMatchObject({ status: 403 })
    await expect(store(fakeGoogle(() => ok({})).fetch).exists("jobs; DROP")).rejects.toThrow(/not a table/)
  })
})

describe("ensureTable", () => {
  it("creates a missing table with every column described, partitioned by day and kept for its time", async () => {
    const { fetch, calls } = fakeGoogle((c) => (c.method === "GET" ? missing() : ok({})))
    expect(await store(fetch).ensureTable(SPEC)).toBe(true)
    const created = calls.find((c) => c.method === "POST")!
    expect(created.url).toContain("/datasets/warehouse/tables")
    expect(created.body).toMatchObject({
      tableReference: { tableId: "jobs" },
      description: "One row per run.",
      timePartitioning: { type: "DAY", field: "created_at", expirationMs: String(762 * 86_400_000) },
    })
    const fields = (created.body.schema as { fields: { name: string; type: string; description: string }[] }).fields
    expect(fields.map((f) => [f.name, f.type])).toEqual([["id", "STRING"], ["credits", "INTEGER"], ["cost", "NUMERIC"], ["created_at", "TIMESTAMP"]])
    expect(fields.every((f) => f.description.length > 0)).toBe(true)
  })

  it("adds a column the map has and the table does not, keeping the rest", async () => {
    const { fetch, calls } = fakeGoogle((c) => (c.method === "GET" ? ok({ description: "One row per run.", schema: { fields: [{ name: "id", type: "STRING" }] } }) : ok({})))
    await store(fetch).ensureTable(SPEC)
    const patched = calls.find((c) => c.method === "PATCH")!
    expect((patched.body.schema as { fields: { name: string }[] }).fields.map((f) => f.name)).toEqual(["id", "credits", "cost", "created_at"])
  })

  it("keeps a column the map no longer has, since BigQuery cannot drop one in place", async () => {
    const extra = { ...TABLE_AS_IT_IS, schema: { fields: [...TABLE_AS_IT_IS.schema.fields, { name: "old", type: "STRING", mode: "NULLABLE", description: "Old." }] } }
    const { fetch, calls } = fakeGoogle((c) => (c.method === "GET" ? ok(extra) : ok({})))
    await store(fetch).ensureTable(SPEC)
    expect(calls.map((c) => c.method)).toEqual(["GET"])
  })

  it("leaves a table that is already right alone, and rewrites a description that changed", async () => {
    const right = fakeGoogle((c) => (c.method === "GET" ? ok(TABLE_AS_IT_IS) : ok({})))
    expect(await store(right.fetch).ensureTable(SPEC)).toBe(false)
    expect(right.calls.map((c) => c.method)).toEqual(["GET"])
    const stale = fakeGoogle((c) => (c.method === "GET" ? ok({ ...TABLE_AS_IT_IS, description: "Old words." }) : ok({})))
    expect(await store(stale.fetch).ensureTable(SPEC)).toBe(false)
    expect(stale.calls.map((c) => c.method)).toEqual(["GET", "PATCH"])
  })

  it("says of one that is there and holds nothing that it is to be read whole: the whole copy that was to fill it failed", async () => {
    const empty = fakeGoogle((c) => (c.method === "GET" ? ok({ ...TABLE_AS_IT_IS, numRows: "0" }) : ok({})))
    expect(await store(empty.fetch).ensureTable(SPEC)).toBe(true)
    expect(empty.calls.map((c) => c.method)).toEqual(["GET"])
    const some = fakeGoogle((c) => (c.method === "GET" ? ok({ ...TABLE_AS_IT_IS, numRows: "1" }) : ok({})))
    expect(await store(some.fetch).ensureTable(SPEC)).toBe(false)
  })

  it("refuses a column that would change type", async () => {
    const { fetch } = fakeGoogle((c) => (c.method === "GET" ? ok({ schema: { fields: [{ name: "credits", type: "STRING" }] } }) : ok({})))
    await expect(store(fetch).ensureTable(SPEC)).rejects.toThrow(/never changes type/)
  })
})

describe("merge", () => {
  it("loads a staging table that expires by itself, applies it in one statement, and drops it", async () => {
    const { fetch, calls } = fakeGoogle(working())
    expect(await store(fetch).merge(SPEC, ["id"], batches([row("a", 5)], [row("b", 6)]), "history")).toEqual({ read: 2, changed: 2 })
    const made = calls[0]
    const staging = (made.body.tableReference as { tableId: string }).tableId
    expect(staging).toMatch(/^jobs__staging_[0-9a-f]{12}$/)
    expect(made.body.expirationTime).toBe(String(NOW + 6 * 3_600_000))
    expect(made.body.timePartitioning).toBeUndefined()
    const upload = calls.find(isUpload)!
    expect(upload.url).toContain("uploadType=multipart")
    expect(upload.raw).toContain('{"id":"a","credits":5,"cost":null,"created_at":null}\n{"id":"b"')
    expect(upload.raw).toContain('"writeDisposition":"WRITE_APPEND"')
    const sql = String(calls.find(isQuery)!.body.query)
    expect(sql).toContain(`MERGE \`${PROJECT}.warehouse.jobs\` T`)
    expect(sql).toContain("ON T.`id` = S.`id`")
    // Every name is quoted, whatever it is.
    expect(sql).toContain("UPDATE SET `credits` = S.`credits`, `cost` = S.`cost`, `created_at` = S.`created_at`")
    expect(sql).toContain("INSERT (`id`, `credits`, `cost`, `created_at`) VALUES (S.`id`, S.`credits`, S.`cost`, S.`created_at`)")
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", url: expect.stringContaining(`/tables/${staging}`) })
  })

  it("keeps rows the source no longer has in a history, and removes them in a mirror", async () => {
    const history = fakeGoogle(working())
    await store(history.fetch).merge(SPEC, ["id"], batches([row("a")]), "history")
    expect(String(history.calls.find(isQuery)!.body.query)).not.toContain("NOT MATCHED BY SOURCE")
    const mirror = fakeGoogle(working())
    await store(mirror.fetch).merge(SPEC, ["id"], batches([row("a")]), "mirror")
    expect(String(mirror.calls.find(isQuery)!.body.query)).toContain("WHEN NOT MATCHED BY SOURCE THEN DELETE")
  })

  it("counts a key once, whatever the source gave twice", async () => {
    const { fetch, calls } = fakeGoogle(working())
    await store(fetch).merge(SPEC, ["id"], batches([row("a"), row("a")]), "history")
    expect(String(calls.find(isQuery)!.body.query)).toContain("QUALIFY ROW_NUMBER() OVER (PARTITION BY `id` ORDER BY `id`) = 1")
  })

  it("removes nothing when a mirror's source suddenly holds far fewer rows: that is a read that went wrong", async () => {
    const { fetch, calls } = fakeGoogle(working(1_600))
    await expect(store(fetch).merge(SPEC, ["id"], batches([row("a")]), "mirror")).rejects.toThrow(MirrorShrankError)
    expect(calls.some(isQuery)).toBe(false)
    expect(calls.at(-1)!.method).toBe("DELETE")
  })

  it("mirrors one that really lost them, once it is told so", async () => {
    const asked: number[] = []
    const isReal = async (read: number) => { asked.push(read); return true }
    const { fetch } = fakeGoogle(working(1_600))
    expect(await store(fetch).merge(SPEC, ["id"], batches([row("a")]), "mirror", isReal)).toEqual({ read: 1, changed: 2 })
    expect(asked).toEqual([1])
    // Nobody is asked of a table that did not shrink.
    await store(fakeGoogle(working(1)).fetch).merge(SPEC, ["id"], batches([row("a")]), "mirror", isReal)
    expect(asked).toEqual([1])
  })

  it("still mirrors a small table down to nothing", async () => {
    const { fetch, calls } = fakeGoogle(working(3))
    expect(await store(fetch).merge(SPEC, ["id"], batches(), "mirror")).toEqual({ read: 0, changed: 2 })
    expect(calls.some(isQuery)).toBe(true)
  })

  it("does not run a statement for a history with nothing new", async () => {
    const { fetch, calls } = fakeGoogle(working())
    expect(await store(fetch).merge(SPEC, ["id"], batches(), "history")).toEqual({ read: 0, changed: 0 })
    expect(calls.some(isQuery)).toBe(false)
    expect(calls.at(-1)!.method).toBe("DELETE")
  })

  it("loads many rows in parts, whatever the size of the pages they were read in", async () => {
    const { fetch, calls } = fakeGoogle(working())
    const many = Array.from({ length: LOAD_BATCH }, (_, i) => row(`r${i}`))
    await store(fetch).merge(SPEC, ["id"], batches(many.slice(0, 3_000), many.slice(3_000), [row("last")]), "history")
    const uploads = calls.filter(isUpload)
    expect(uploads).toHaveLength(2)
    expect(uploads[0].raw.split("\n").filter((l) => l.startsWith("{\"id\""))).toHaveLength(LOAD_BATCH)
    expect(uploads[1].raw).toContain('"id":"last"')
  })

  it("loads the parts of a long history no faster than BigQuery takes changes of one table", async () => {
    const { fetch } = fakeGoogle(working())
    let at = NOW
    const waits: number[] = []
    const clock = {
      sleep: async (ms: number) => { waits.push(ms); at += ms },
      now: () => at,
    }
    const paced = new BigQueryStore({
      projectId: PROJECT, datasetId: "warehouse", location: "EU", getToken: async () => "tok", ...clock,
      // Each request takes a tenth of a second: a load is two, its upload and the look at its job.
      fetch: async (url, init) => { at += 100; return fetch(url, init) },
    })
    const many = Array.from({ length: LOAD_BATCH * 3 }, (_, i) => row(`r${i}`))
    await paced.merge(SPEC, ["id"], batches(many), "history")
    expect(waits).toEqual([2_300, 2_300])
  })

  it("does not wait for a part that took long to read", async () => {
    const { fetch } = fakeGoogle(working())
    let at = NOW
    const waits: number[] = []
    const paced = new BigQueryStore({
      projectId: PROJECT, datasetId: "warehouse", location: "EU", getToken: async () => "tok", fetch,
      sleep: async (ms) => { waits.push(ms) }, now: () => at,
    })
    const slow = async function* () {
      for (const part of [0, 1]) {
        at += 9_000
        yield Array.from({ length: LOAD_BATCH }, (_, i) => row(`r${part}-${i}`))
      }
    }
    await paced.merge(SPEC, ["id"], slow(), "history")
    expect(waits).toEqual([])
  })

  it("loads a part again, as another job, when BigQuery had no room for it", async () => {
    let polls = 0
    const { fetch, calls } = fakeGoogle((c) => {
      if (!isJobPoll(c)) return working()(c)
      polls += 1
      return polls < 3 ? ok({ status: { state: "DONE", errorResult: { reason: "rateLimitExceeded", message: "Exceeded rate limits: too many table update operations for this table" } } }) : ok({ status: { state: "DONE" } })
    })
    const waits: number[] = []
    const patient = new BigQueryStore({
      projectId: PROJECT, datasetId: "warehouse", location: "EU", getToken: async () => "tok", fetch, sleep: async (ms) => { waits.push(ms) }, now: () => NOW,
    })
    expect(await patient.merge(SPEC, ["id"], batches([row("a")]), "history")).toEqual({ read: 1, changed: 2 })
    expect(waits).toEqual([10_000, 20_000])
    const jobs = calls.filter(isUpload).map((c) => /"jobId":"([^"]+)"/.exec(c.raw)![1])
    expect(jobs).toHaveLength(3)
    expect(new Set(jobs).size).toBe(3)
  })

  it("gives up on a part BigQuery never has room for, changes nothing, and drops the staging table", async () => {
    const { fetch, calls } = fakeGoogle((c) => (isJobPoll(c) ? ok({ status: { state: "DONE", errorResult: { reason: "jobBackendError", message: "Not now" } } }) : working()(c)))
    await expect(store(fetch).merge(SPEC, ["id"], batches([row("a")]), "history")).rejects.toThrow(/jobBackendError: Not now/)
    expect(calls.filter(isUpload)).toHaveLength(4)
    expect(calls.some(isQuery)).toBe(false)
    expect(calls.at(-1)!.method).toBe("DELETE")
  })

  it("says what BigQuery said when a load fails, changes nothing, and drops the staging table", async () => {
    const { fetch, calls } = fakeGoogle((c) => {
      if (isJobPoll(c)) return ok({ status: { state: "DONE", errorResult: { reason: "invalid", message: "Field credits has type STRING" } } })
      return working()(c)
    })
    await expect(store(fetch).merge(SPEC, ["id"], batches([row("a")]), "history")).rejects.toThrow(/Field credits has type STRING/)
    // What is wrong with the rows is as wrong the next time.
    expect(calls.filter(isUpload)).toHaveLength(1)
    expect(calls.some(isQuery)).toBe(false)
    expect(calls.at(-1)!.method).toBe("DELETE")
  })

  it("drops the staging table when the statement fails", async () => {
    const { fetch, calls } = fakeGoogle((c) => (isQuery(c) ? ok({ error: { message: "Syntax error", status: "INVALID_ARGUMENT" } }, 400) : working()(c)))
    await expect(store(fetch).merge(SPEC, ["id"], batches([row("a")]), "history")).rejects.toMatchObject({ status: 400 })
    expect(calls.at(-1)!.method).toBe("DELETE")
  })

  it("does not fail a good copy because the staging table could not be dropped", async () => {
    const { fetch } = fakeGoogle((c) => (c.method === "DELETE" ? ok({ error: { message: "Backend error" } }, 403) : working()(c)))
    await expect(store(fetch).merge(SPEC, ["id"], batches([row("a")]), "history")).resolves.toEqual({ read: 1, changed: 2 })
  })
})

describe("a request", () => {
  it("is asked again when Google says to try again, and no more than twice", async () => {
    let tries = 0
    const flaky = fakeGoogle((c) => {
      if (!isQuery(c)) return working()(c)
      tries += 1
      return tries < 3 ? ok({ error: { message: "Backend error" } }, 503) : ok({ jobReference: { jobId: "q1" }, jobComplete: true, numDmlAffectedRows: "4" })
    })
    expect(await store(flaky.fetch).run("DELETE FROM x WHERE TRUE")).toEqual({ affected: 4 })
    const down = fakeGoogle(() => ok({ error: { message: "Backend error" } }, 503))
    await expect(store(down.fetch).run("SELECT 1")).rejects.toMatchObject({ status: 503 })
    expect(down.calls).toHaveLength(3)
  })

  it("waits for a load whose answer was lost, rather than loading twice", async () => {
    const { fetch, calls } = fakeGoogle((c) => (isUpload(c) ? ok({ error: { message: "Already Exists: Job" } }, 409) : working()(c)))
    await store(fetch).merge(SPEC, ["id"], batches([row("a")]), "history")
    expect(calls.filter(isUpload)).toHaveLength(1)
    expect(calls.some(isJobPoll)).toBe(true)
  })
})

describe("a statement", () => {
  it("is capped in what it may read, so a mistake cannot cost money", async () => {
    const { fetch, calls } = fakeGoogle(() => ok({ jobReference: { jobId: "q1" }, jobComplete: true }))
    await store(fetch).run("SELECT 1")
    const body = calls[0].body
    expect(Number(body.maximumBytesBilled)).toBeGreaterThan(0)
    expect(Number(body.maximumBytesBilled)).toBeLessThanOrEqual(50 * 1024 ** 3)
    expect(body).toMatchObject({ useLegacySql: false, location: "EU" })
  })

  it("takes values as parameters, never pasted in", async () => {
    const { fetch, calls } = fakeGoogle(() => ok({ jobReference: { jobId: "q1" }, jobComplete: true }))
    await store(fetch).run("DELETE FROM t WHERE user_id = @person AND n > @n", { person: "x'; DROP TABLE t", n: 3 })
    expect(calls[0].body).toMatchObject({
      parameterMode: "NAMED",
      queryParameters: [
        { name: "person", parameterType: { type: "STRING" }, parameterValue: { value: "x'; DROP TABLE t" } },
        { name: "n", parameterType: { type: "INT64" }, parameterValue: { value: "3" } },
      ],
    })
  })

  it("waits for one that takes longer, and says why it failed", async () => {
    const { fetch } = fakeGoogle((c) => {
      if (isQuery(c)) return ok({ jobReference: { jobId: "q2", location: "EU" }, jobComplete: false })
      return ok({ status: { state: "DONE", errorResult: { reason: "stopped", message: "Too much data" } } })
    })
    await expect(store(fetch).run("DELETE FROM x WHERE true")).rejects.toThrow(/Too much data/)
  })

  it.each([
    ["its job failed so", (c: Call) => (isQuery(c) ? ok({ jobReference: { jobId: "q2", location: "EU" }, jobComplete: false }) : ok({ status: { state: "DONE", errorResult: { reason: "rateLimitExceeded", message: "Not now" } } }))],
    // BigQuery says it of a statement at once too, beside a status that says something else.
    ["its answer said so", () => ok({ error: { code: 403, message: "Not now", status: "PERMISSION_DENIED", errors: [{ reason: "rateLimitExceeded" }] } }, 403)],
  ])("is started again, under another name, when BigQuery had no room for it: %s", async (_, refused) => {
    let asked = 0
    const fresh = fakeGoogle((c) => {
      if (isQuery(c)) asked += 1
      return asked < 3 ? refused(c) : ok({ jobReference: { jobId: "q9" }, jobComplete: true, numDmlAffectedRows: "7", schema: { fields: [{ name: "n", type: "INTEGER" }] }, rows: [{ f: [{ v: "5" }] }] })
    })
    expect(await store(fresh.fetch).run("DELETE FROM x WHERE true")).toEqual({ affected: 7 })
    const names = fresh.calls.filter(isQuery).map((c) => c.body.requestId)
    expect(names).toHaveLength(3)
    expect(new Set(names).size).toBe(3)
    asked = 0
    expect(await store(fresh.fetch).rows("SELECT COUNT(*) AS n FROM x")).toEqual([{ n: 5 }])
  })

  it("is not started again for anything else that went wrong with it", async () => {
    const refused = fakeGoogle(() => ok({ error: { code: 403, message: "Quota", status: "PERMISSION_DENIED", errors: [{ reason: "quotaExceeded" }] } }, 403))
    await expect(store(refused.fetch).run("SELECT 1")).rejects.toMatchObject({ status: 403, reason: "PERMISSION_DENIED" })
    expect(refused.calls).toHaveLength(1)
    const stopped = fakeGoogle((c) => (isQuery(c) ? ok({ jobReference: { jobId: "q2" }, jobComplete: false }) : ok({ status: { state: "DONE", errorResult: { reason: "stopped", message: "Stopped" } } })))
    await expect(store(stopped.fetch).rows("SELECT 1")).rejects.toThrow(/stopped: Stopped/)
    expect(stopped.calls.filter(isQuery)).toHaveLength(1)
  })

  it("reads rows back as what they are, page after page", async () => {
    const schema = { fields: [{ name: "id", type: "STRING" }, { name: "n", type: "INTEGER" }, { name: "cost", type: "NUMERIC" }, { name: "done", type: "BOOLEAN" }, { name: "at", type: "TIMESTAMP" }] }
    const micros = String(Date.parse("2026-11-01T00:00:00Z") * 1000)
    const { fetch, calls } = fakeGoogle((c) => {
      if (isQuery(c)) return ok({ jobReference: { jobId: "q3" }, jobComplete: true, schema, pageToken: "p2", rows: [{ f: [{ v: "a" }, { v: "3" }, { v: "0.12" }, { v: "true" }, { v: micros }] }] })
      return ok({ jobComplete: true, schema, rows: [{ f: [{ v: "b" }, { v: null }, { v: null }, { v: "false" }, { v: null }] }] })
    })
    expect(await store(fetch).rows("SELECT * FROM t")).toEqual([
      { id: "a", n: 3, cost: 0.12, done: true, at: "2026-11-01T00:00:00.000Z" },
      { id: "b", n: null, cost: null, done: false, at: null },
    ])
    expect(calls[1].url).toContain("pageToken=p2")
  })
})

describe("names", () => {
  it("refuses a table, column or dataset name that is not plain words, so nothing can be injected into a statement", async () => {
    const { fetch, calls } = fakeGoogle(() => ok({}))
    await expect(store(fetch).merge({ ...SPEC, name: "jobs; DROP TABLE x" }, ["id"], batches([row("a")]), "history")).rejects.toThrow(/not a table or column name/)
    expect(() => new BigQueryStore({ projectId: PROJECT, datasetId: "a b", location: "EU", getToken: async () => "t" })).toThrow(/not a table or column name/)
    expect(calls).toHaveLength(0)
  })
})

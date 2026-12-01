// @test-watches supabase/tests/job-delete-deliverables.behavior.sql backend/src/lib/stored-file-names/names-worker.ts backend/src/lib/postgrest-errors.ts backend/src/lib/named-file-tokens.ts
// (The worker loads the last three through tsx in its own thread, out of Vitest's import graph.)
/**
 * The names thread (lib/stored-file-names/names-thread.ts): a worker that
 * calls `file_names_texts` itself and posts back names only. Here it calls a
 * local stand-in for the database's REST endpoint. The golden rows are read
 * from the proof that holds them against the database's own reading, as
 * lib/__tests__/named-file-tokens.test.ts reads them.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { readFileSync } from "node:fs"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { namedFileTokens } from "../../named-file-tokens.js"
import { LEASE_SECONDS } from "../settings.js"
import {
  NAMES_FETCH_TIMEOUT_MS, NAMES_JOB_TIMEOUT_MS, NAMES_WORKER_LIMITS,
  NamesJobKilled, NamesReadFailed, NamesReadUnavailable, type NamesRead, type NamesReadRow,
  __namesWorkersStartedForTests, __restartNamesWorkerForTests, __setNamesThreadForTests, readNamesInThread,
} from "../names-thread.js"

const PROOF = readFileSync(new URL("../../../../../supabase/tests/job-delete-deliverables.behavior.sql", import.meta.url), "utf8")

/** The rows between `-- golden:begin` and `-- golden:end`, each `('<text>', <value>)`. */
function goldenRows(): Array<[string, string]> {
  const start = PROOF.indexOf("-- golden:begin")
  const end = PROOF.indexOf("-- golden:end")
  expect(start).toBeGreaterThan(0)
  expect(end).toBeGreaterThan(start)
  return PROOF.slice(start, end)
    .split("\n")
    .slice(1)
    .filter((line) => line.trim().startsWith("("))
    .map((line) => {
      const m = /^\s*\('((?:[^']|'')*)', (NULL|'(?:[^']|'')*')\),?\s*$/.exec(line)
      expect(m, `a golden row: ${line}`).not.toBeNull()
      const unquote = (s: string) => s.replace(/''/g, "'")
      return [unquote(m![1]!), m![2] === "NULL" ? "NULL" : unquote(m![2]!.slice(1, -1))]
    })
}
const arrayLiteral = (text: string) => {
  const inner = text.replace(/^\{|\}$/g, "")
  return inner === "" ? [] : inner.split(",")
}

const KEY = "test-service-key-not-a-real-one"
/** The rows of an answer, every one of them read (none left not read by a whole call). */
const readRows = (rows: NamesRead[]): NamesReadRow[] => {
  expect(rows.every((r) => !("notRead" in r))).toBe(true)
  return rows as NamesReadRow[]
}
/** Room for a worker to start (tsx compiles it from source) and finish one job; a slow host needs more. */
const START_UP = scaledTimeout(60_000)
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
/** Rows read whole, together, in one call: no claim goes with them (a whole read never renews one). */
const wholeRead = (place: Parameters<typeof readNamesInThread>[0], ids: string[], maxTextBytes: number) =>
  readNamesInThread(place, ids, maxTextBytes, { sliced: false })

interface Request {
  path: string
  /** When the stand-in received it (ms, `performance.now()`). */
  at: number
  headers: IncomingMessage["headers"]
  body: {
    p_place: string; p_row_ids: string[]; p_max_text_bytes: number; p_from?: number; p_slice_bytes?: number
    // file_names_renew_claim's
    p_row_id?: string; p_queued_at?: string; p_attempts?: number; p_lease_seconds?: number
  }
}
type Answer = { status: number; body: unknown } | "hang"

let server: Server
let base = ""
let answer: (request: Request) => Answer = () => ({ status: 200, body: [] })
const requests: Request[] = []
const hanging = new Set<ServerResponse>()

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = ""
    req.setEncoding("utf8")
    req.on("data", (chunk: string) => {
      raw += chunk
    })
    req.on("end", () => {
      const request: Request = { path: req.url ?? "", at: performance.now(), headers: req.headers, body: JSON.parse(raw || "{}") }
      requests.push(request)
      const a = answer(request)
      if (a === "hang") {
        hanging.add(res)
        return
      }
      res.writeHead(a.status, { "content-type": "application/json" })
      res.end(a.body === undefined ? "" : JSON.stringify(a.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  for (const res of hanging) res.destroy()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

let restore: (() => void) | null = null
beforeEach(async () => {
  requests.length = 0
  answer = () => ({ status: 200, body: [] })
  restore = __setNamesThreadForTests({ endpoint: { url: base, key: KEY } })
  await __restartNamesWorkerForTests()
})
afterEach(async () => {
  for (const res of hanging) res.destroy()
  hanging.clear()
  restore?.()
  restore = null
  await __restartNamesWorkerForTests()
})

/**
 * The database's answers for ONE row, as 884's `file_names_texts` gives them:
 * whole (no slice), or from `p_from` until at least `p_slice_bytes` came back,
 * each piece taking its bytes and a separator and never split; `next_from` is
 * where the next slice starts, null once the row is done.
 */
function rowAnswers(rowId: string, pieces: string[], opts: { version?: (call: number) => string; tooLargeAtCall?: number; nextFrom?: (from: number, computed: number | null) => number | null } = {}) {
  let calls = 0
  return (request: Request): Answer => {
    calls++
    const version = opts.version?.(calls) ?? "77"
    if (opts.tooLargeAtCall === calls) return { status: 200, body: [{ row_id: rowId, version, texts: null, too_large: true, next_from: null }] }
    const slice = request.body.p_slice_bytes
    if (slice === undefined) return { status: 200, body: [{ row_id: rowId, version, texts: pieces, too_large: false, next_from: null }] }
    const from = request.body.p_from ?? 0
    let offset = 0
    let returned = 0
    let next: number | null = null
    const texts: string[] = []
    for (const piece of pieces) {
      const len = Buffer.byteLength(piece, "utf8") + 1
      if (offset >= from) {
        texts.push(piece)
        returned += len
      }
      offset += len
      if (returned >= slice) {
        next = offset
        break
      }
    }
    return { status: 200, body: [{ row_id: rowId, version, texts, too_large: false, next_from: opts.nextFrom ? opts.nextFrom(from, next) : next }] }
  }
}

/** A stand-in worker (eval'd), for the cases the real one cannot be made to hit on cue. */
const fakeWorker = (onJob: string) => `
  const { parentPort } = require("node:worker_threads");
  parentPort.on("message", (job) => { ${onJob} });
  parentPort.postMessage({ ready: true });
`

describe("the names a row holds, read on the thread", () => {
  it("states its limits", () => {
    expect(NAMES_JOB_TIMEOUT_MS).toBe(120_000)
    expect(NAMES_FETCH_TIMEOUT_MS).toBe(90_000)
    expect(NAMES_WORKER_LIMITS).toEqual({ maxOldGenerationSizeMb: 1024 })
  })

  it("same_as_named_file_tokens", async () => {
    const golden = goldenRows()
    expect(golden.length).toBeGreaterThanOrEqual(20)
    const ids = golden.map((_, i) => id(i + 1))
    answer = (request) => ({
      status: 200,
      body: [
        ...golden.map(([input], i) => ({ row_id: ids[i], version: `${1000 + i}`, texts: [input, null, "no file here"], too_large: false })),
        // A row not asked for is dropped.
        { row_id: id(99_999), version: "1", texts: ["x"], too_large: false },
      ].filter((r) => request.body.p_row_ids.includes(r.row_id as string) || r.row_id === id(99_999)),
    })
    const rows = readRows(await wholeRead("jobs", ids, 5_000_000))
    expect(requests).toHaveLength(1)
    expect(requests[0]!.path).toBe("/rest/v1/rpc/file_names_texts")
    expect(requests[0]!.headers.apikey).toBe(KEY)
    expect(requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(requests[0]!.body).toEqual({ p_place: "jobs", p_row_ids: ids, p_max_text_bytes: 5_000_000 })
    expect(rows.map((r) => r.rowId)).toEqual(ids)
    rows.forEach((r, i) => {
      const [input, expected] = golden[i]!
      expect(r.version).toBe(`${1000 + i}`)
      expect(r.tooLarge).toBe(false)
      expect(r.names, input).toEqual(namedFileTokens([input, null, "no file here"]))
      expect([...r.names!].sort(), input).toEqual([...arrayLiteral(expected)].sort())
    })
  }, START_UP)

  it("a row past the text cap comes back too large with no names; a row not answered is left out", async () => {
    answer = () => ({
      status: 200,
      body: [
        { row_id: id(1), version: "7", texts: null, too_large: true },
        { row_id: id(2), version: "8", texts: ["https://cdn.test/videos/0f8b2c4d-1111-4222-8333-444455556666.mp4"], too_large: false },
      ],
    })
    expect(await wholeRead("app_runs", [id(1), id(2), id(3)], 10)).toEqual([
      { rowId: id(1), version: "7", names: null, tooLarge: true },
      { rowId: id(2), version: "8", names: ["0f8b2c4d-1111-4222-8333-444455556666.mp4"], tooLarge: false },
    ])
  }, START_UP)

  it("an answer that is not the function's shape is a failed read", async () => {
    answer = () => ({ status: 200, body: [{ row_id: id(1), version: 7, texts: "nope", too_large: false }] })
    await expect(wholeRead("jobs", [id(1)], 10)).rejects.toBeInstanceOf(NamesReadFailed)
  }, START_UP)
})

describe("a read that cannot be made", () => {
  it.each([
    [404, { code: "PGRST202", message: "Could not find the function public.file_names_texts" }],
    [404, undefined],
    [400, { code: "42883", message: "function public.file_names_texts does not exist" }],
  ])("missing_function_told_apart (%s %j)", async (status, body) => {
    answer = () => ({ status, body })
    await expect(wholeRead("jobs", [id(1)], 10)).rejects.toBeInstanceOf(NamesReadUnavailable)
  }, START_UP)

  it("any other failure is a failed read, carrying its status and code only", async () => {
    answer = () => ({ status: 500, body: { code: "57014", message: `canceling statement; key ${KEY}` } })
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("http-500:57014")
    expect(String((err as Error).message)).not.toContain(KEY)
    expect(String((err as Error).message)).not.toContain(base)
  }, START_UP)

  it("a database that does not answer within the fetch deadline is a failed read, not a kill", async () => {
    answer = () => "hang"
    restore?.()
    restore = __setNamesThreadForTests({ endpoint: { url: base, key: KEY }, fetchTimeoutMs: 150 })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("fetch-timeout")
  }, START_UP)

  it("a worker stopped while it still reads is a failed read, even past the extraction clock", async () => {
    restore?.()
    restore = __setNamesThreadForTests({ workerSource: fakeWorker("/* never answers, never fetched */"), readGuardMs: 100, jobTimeoutMs: 1 })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-timeout")
  }, START_UP)

  it("a worker out of memory while it still reads is a failed read", async () => {
    restore?.()
    restore = __setNamesThreadForTests({
      workerSource: fakeWorker("const hold = []; for (;;) hold.push(new Array(100000).fill({ n: hold.length }));"),
      maxOldGenerationSizeMb: 32,
    })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-memory")
  }, START_UP)
})

describe("a large row, read in slices", () => {
  const ROW = id(42)
  /** The page's queued_at, exactly as PostgREST spells it: passed to the renewal unchanged. */
  const QUEUED_AT = "2026-11-30T10:00:00.123456+00:00"
  /** The claim's attempts as its page answered them: the token the renewal names. */
  const ATTEMPTS = 3
  const slice = (bytes: number, pauseMs = 0) => ({ sliced: true, claims: [{ queuedAt: QUEUED_AT, attempts: ATTEMPTS }], sliceBytes: bytes, pauseMs })
  const filler = (n: number) => `{"note":"${"x".repeat(150)}-${n}"}`
  const TEXTS = "/rest/v1/rpc/file_names_texts"
  const RENEW = "/rest/v1/rpc/file_names_renew_claim"
  const texts = () => requests.filter((r) => r.path === TEXTS)
  const renewals = () => requests.filter((r) => r.path === RENEW)
  /** The texts answers, with each renewal answered by `renew` (true: renewed). */
  const withRenewals = (textsAnswer: (request: Request) => Answer, renew: (n: number) => Answer = () => ({ status: 200, body: true })) => {
    let n = 0
    return (request: Request): Answer => (request.path === RENEW ? renew(++n) : textsAnswer(request))
  }

  it("gives the same names as one whole read, over several slices, keeping one row per call", async () => {
    const golden = goldenRows().map(([input]) => input)
    const pieces = golden.flatMap((input, i) => [input, filler(i)])
    answer = rowAnswers(ROW, pieces)
    const whole = await wholeRead("workflow_executions", [ROW], 5_000_000)
    expect(requests).toHaveLength(1)
    requests.length = 0
    answer = withRenewals(rowAnswers(ROW, pieces))
    const sliced = readRows(await readNamesInThread("workflow_executions", [ROW], 5_000_000, slice(400)))
    expect(texts().length).toBeGreaterThan(3)
    const froms = texts().map((r) => r.body.p_from!)
    expect(froms[0]).toBe(0)
    for (let i = 1; i < froms.length; i++) expect(froms[i]!).toBeGreaterThan(froms[i - 1]!)
    for (const r of texts()) expect(r.body).toMatchObject({ p_place: "workflow_executions", p_row_ids: [ROW], p_max_text_bytes: 5_000_000, p_slice_bytes: 400 })
    expect(sliced).toEqual(whole)
    expect(sliced[0]!.names).toEqual(namedFileTokens(pieces))
    expect(sliced[0]!.names!.length).toBeGreaterThan(5)
  }, START_UP)

  it("renews the claim before every slice but the first, with the page's queued_at exactly as it came", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 12 }, (_, i) => filler(i))))
    await readNamesInThread("app_runs", [ROW], 5_000_000, slice(500))
    const order = requests.map((r) => (r.path === RENEW ? "renew" : "texts"))
    const sliceCount = texts().length
    expect(sliceCount).toBeGreaterThan(2)
    expect(order).toEqual(["texts", ...Array.from({ length: sliceCount - 1 }, () => ["renew", "texts"]).flat()])
    for (const r of renewals()) {
      expect(r.body).toEqual({ p_place: "app_runs", p_row_id: ROW, p_queued_at: QUEUED_AT, p_attempts: ATTEMPTS, p_lease_seconds: LEASE_SECONDS })
      expect(r.headers.apikey).toBe(KEY)
    }
  }, START_UP)

  it("a renewal answered false stops the read: row-changed, so the row is backed off", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i))), (n) => ({ status: 200, body: n < 2 }))
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("row-changed")
    expect(renewals()).toHaveLength(2)
    expect(texts()).toHaveLength(2)
  }, START_UP)

  it("a renewal whose function is missing is a read that cannot be made yet", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i))), () => ({ status: 404, body: { code: "PGRST202", message: "Could not find the function" } }))
    await expect(readNamesInThread("jobs", [ROW], 5_000_000, slice(300))).rejects.toBeInstanceOf(NamesReadUnavailable)
    expect(texts()).toHaveLength(1)
  }, START_UP)

  it("a renewal that is not a boolean is a failed read", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i))), () => ({ status: 200, body: { renewed: true } }))
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect((err as NamesReadFailed).reason).toBe("bad-response")
  }, START_UP)

  it("no renewal for a row read in one slice, nor for small rows", async () => {
    answer = withRenewals(rowAnswers(ROW, [filler(1), filler(2)]))
    expect(await readNamesInThread("jobs", [ROW], 5_000_000, slice(1_000_000))).toHaveLength(1)
    answer = withRenewals((request) => ({ status: 200, body: request.body.p_row_ids.map((row_id) => ({ row_id, version: "1", texts: [], too_large: false, next_from: null })) }))
    expect(await wholeRead("jobs", [id(1), id(2)], 10)).toHaveLength(2)
    expect(texts()).toHaveLength(2)
    expect(renewals()).toHaveLength(0)
  }, START_UP)

  it("the real worker pauses between slices before it renews the claim", async () => {
    const pauseMs = 400
    answer = withRenewals(rowAnswers(ROW, [filler(1), filler(2), filler(3)]))
    expect(await readNamesInThread("jobs", [ROW], 5_000_000, slice(200, pauseMs))).toHaveLength(1)
    expect(texts()).toHaveLength(2)
    // The renewal came a whole pause after the first slice.
    expect(renewals()[0]!.at - texts()[0]!.at).toBeGreaterThanOrEqual(pauseMs - 50)
  }, START_UP)

  it("the pause is on neither the read guard nor the extraction clock", async () => {
    // A stand-in that pauses three times the read guard and the extraction clock between two slices
    // (scaled together, so the pause outlasts both on every host).
    const guard = scaledTimeout(100)
    const pauseMs = 3 * guard
    restore?.()
    restore = __setNamesThreadForTests({
      workerSource: fakeWorker(`(async () => {
        parentPort.postMessage({ id: job.id, fetched: true });
        parentPort.postMessage({ id: job.id, pausing: true });
        await new Promise((resolve) => setTimeout(resolve, ${pauseMs}));
        parentPort.postMessage({ id: job.id, reading: true });
        parentPort.postMessage({ id: job.id, fetched: true });
        parentPort.postMessage({ id: job.id, rows: [] });
      })()`),
      readGuardMs: guard,
      jobTimeoutMs: guard,
    })
    await __restartNamesWorkerForTests()
    expect(await readNamesInThread("jobs", [ROW], 5_000_000, slice(300, pauseMs))).toEqual([])
  }, START_UP)

  it("a version that changes between slices is a failed read (row-changed): nothing recorded", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i)), { version: (call) => (call < 3 ? "1" : "2") }))
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("row-changed")
    expect(texts()).toHaveLength(3)
  }, START_UP)

  it("too large on a later slice ends the row too large, with no names", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i)), { tooLargeAtCall: 3 }))
    expect(await readNamesInThread("jobs", [ROW], 5_000_000, slice(300))).toEqual([{ rowId: ROW, version: "77", names: null, tooLarge: true }])
    expect(texts()).toHaveLength(3)
  }, START_UP)

  it("a next_from that does not move forward stops at once: a failed read, never too large", async () => {
    answer = withRenewals(rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i)), { nextFrom: (from) => from }))
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("slice-loop")
    expect(texts()).toHaveLength(1)
  }, START_UP)

  it("a slice answered without next_from is a bad answer, never the row's end", async () => {
    answer = withRenewals(() => ({ status: 200, body: [{ row_id: ROW, version: "1", texts: [filler(1)], too_large: false }] }))
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("bad-response")
  }, START_UP)

  it("slices that creep forward forever stop at the call guard (the cap over the slice, plus two)", async () => {
    answer = withRenewals(rowAnswers(ROW, [filler(1)], { nextFrom: (from) => from + 1 }))
    const err = await readNamesInThread("jobs", [ROW], 1_000, slice(100)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("slice-loop")
    expect(texts()).toHaveLength(Math.ceil(1_000 / 100) + 2)
  }, START_UP)

  it("a row gone between slices is left out", async () => {
    let calls = 0
    const slices = rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i)))
    answer = withRenewals((request) => (++calls < 2 ? slices(request) : { status: 200, body: [] }))
    expect(await readNamesInThread("jobs", [ROW], 5_000_000, slice(300))).toEqual([])
  }, START_UP)

  it("small rows are still read together, whole, with no slice parameters", async () => {
    answer = (request) => ({ status: 200, body: request.body.p_row_ids.map((row_id) => ({ row_id, version: "1", texts: [], too_large: false, next_from: null })) })
    expect(await wholeRead("jobs", [id(1), id(2)], 10)).toHaveLength(2)
    expect(requests).toHaveLength(1)
    expect(Object.keys(requests[0]!.body).sort()).toEqual(["p_max_text_bytes", "p_place", "p_row_ids"])
  }, START_UP)

  it("a sliced read takes exactly one row, a whole number of bytes, and its queued_at", async () => {
    const one = (claim: { queuedAt: string; attempts: number }, sliceBytes = 100) => ({ sliced: true, claims: [claim], sliceBytes, pauseMs: 0 })
    await expect(readNamesInThread("jobs", [id(1), id(2)], 10, { ...slice(100), claims: [{ queuedAt: QUEUED_AT, attempts: 1 }, { queuedAt: QUEUED_AT, attempts: 1 }] })).rejects.toThrow(/one row/)
    await expect(readNamesInThread("jobs", [id(1)], 10, slice(0))).rejects.toThrow(/slice bytes/)
    await expect(readNamesInThread("jobs", [id(1)], 10, one({ queuedAt: "", attempts: 1 }))).rejects.toThrow(/queued_at/)
    await expect(readNamesInThread("jobs", [id(1)], 10, one({ queuedAt: QUEUED_AT, attempts: 1.5 }))).rejects.toThrow(/attempts/)
    await expect(readNamesInThread("jobs", [id(1)], 10, one({ queuedAt: QUEUED_AT, attempts: 0 }))).rejects.toThrow(/attempts/)
    expect(requests).toHaveLength(0)
  })

  it("the real worker: a later slice's call that hangs is a failed read, not an extraction past its time", async () => {
    let calls = 0
    const slices = rowAnswers(ROW, Array.from({ length: 20 }, (_, i) => filler(i)))
    answer = withRenewals((request) => (++calls === 1 ? slices(request) : "hang"))
    restore?.()
    restore = __setNamesThreadForTests({
      endpoint: { url: base, key: KEY },
      fetchTimeoutMs: scaledTimeout(20_000),
      readGuardMs: scaledTimeout(1_000),
      jobTimeoutMs: scaledTimeout(30_000),
    })
    await __restartNamesWorkerForTests()
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-timeout")
    expect(texts()).toHaveLength(2)
  }, START_UP)

  it("the extraction clock runs across the row's slices", async () => {
    // Four slices, 60 ms of extraction each: under the 150 ms limit one at a time, over it together.
    const source = `
      const { parentPort } = require("node:worker_threads");
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      parentPort.on("message", (job) => { (async () => {
        for (let i = 0; i < 4; i++) {
          if (i > 0) parentPort.postMessage({ id: job.id, reading: true });
          await wait(5);
          parentPort.postMessage({ id: job.id, fetched: true });
          await wait(60);
        }
        parentPort.postMessage({ id: job.id, rows: [] });
      })() });
      parentPort.postMessage({ ready: true });
    `
    restore?.()
    restore = __setNamesThreadForTests({ workerSource: source, jobTimeoutMs: 150 })
    await __restartNamesWorkerForTests()
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesJobKilled)
    expect((err as NamesJobKilled).why).toBe("timeout")
  }, START_UP)

  it("a kill while a later slice is read (after an extraction) is a failed read", async () => {
    restore?.()
    restore = __setNamesThreadForTests({
      workerSource: fakeWorker("parentPort.postMessage({ id: job.id, fetched: true }); parentPort.postMessage({ id: job.id, reading: true }); /* then never answers */"),
      readGuardMs: 100,
      // Far off: only the read guard, re-armed by the "reading" mark, can end it.
      jobTimeoutMs: scaledTimeout(30_000),
    })
    await __restartNamesWorkerForTests()
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-timeout")
  }, START_UP)

  it("a worker stopped during the pause is a failed read, never too large", async () => {
    restore?.()
    restore = __setNamesThreadForTests({
      workerSource: fakeWorker("parentPort.postMessage({ id: job.id, fetched: true }); parentPort.postMessage({ id: job.id, pausing: true }); /* then never answers */"),
      // Far off: only the pause's own guard (the pause, then 100 ms) can end it.
      jobTimeoutMs: scaledTimeout(30_000),
      pauseGuardExtraMs: 100,
    })
    await __restartNamesWorkerForTests()
    const err = await readNamesInThread("jobs", [ROW], 5_000_000, slice(300, 50)).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-timeout")
  }, START_UP)
})

describe("a row a whole call did not read", () => {
  const TEXTS = "/rest/v1/rpc/file_names_texts"
  const piece = (n: number) => `{"url":"https://cdn.test/images/0f8b2c4d-1111-4222-8333-${String(n).padStart(12, "0")}.png","pad":"${"y".repeat(120)}"}`
  /** As 884 answers a row that did not fit what the whole call may still return. */
  const notRead = (rowId: string, version: string) => ({ row_id: rowId, version, texts: null, too_large: false, next_from: 0 })
  const read = (rowId: string, version: string, pieces: string[]) => ({ row_id: rowId, version, texts: pieces, too_large: false, next_from: null })

  it("comes back not read, in request order beside the rows read: the job makes no other call (its slices wait for the large slot, which the filler takes first)", async () => {
    // Asked out of id order; the database answers in id order, and both the middle row and the last are not read.
    const ids = [id(3), id(1), id(2)]
    answer = () => ({ status: 200, body: [read(id(1), "v1", [piece(100)]), notRead(id(2), "v2"), notRead(id(3), "v3")] })
    expect(await wholeRead("jobs", ids, 5_000_000)).toEqual([
      { rowId: id(3), notRead: true },
      { rowId: id(1), version: "v1", names: namedFileTokens([piece(100)]), tooLarge: false },
      { rowId: id(2), notRead: true },
    ])
    expect(requests.map((r) => r.path)).toEqual([TEXTS])
    expect(Object.keys(requests[0]!.body).sort()).toEqual(["p_max_text_bytes", "p_place", "p_row_ids"])
  }, START_UP)

  it("the first row by id order can be the one not read", async () => {
    answer = () => ({ status: 200, body: [notRead(id(1), "v1"), read(id(2), "v2", [piece(2)])] })
    expect(await wholeRead("app_runs", [id(1), id(2)], 5_000_000)).toEqual([
      { rowId: id(1), notRead: true },
      { rowId: id(2), version: "v2", names: namedFileTokens([piece(2)]), tooLarge: false },
    ])
    expect(requests).toHaveLength(1)
  }, START_UP)

  it.each([
    ["texts null, not too large, next_from null", { row_id: "R", version: "1", texts: null, too_large: false, next_from: null }],
    ["texts null, not too large, next_from 5", { row_id: "R", version: "1", texts: null, too_large: false, next_from: 5 }],
    ["texts null, not too large, no next_from", { row_id: "R", version: "1", texts: null, too_large: false }],
    ["texts read, yet a next_from (part of a row)", { row_id: "R", version: "1", texts: ["x"], too_large: false, next_from: 3 }],
  ])("a whole answer of another shape is a failed read: %s", async (_label, shape) => {
    answer = () => ({ status: 200, body: [{ ...shape, row_id: id(1) }] })
    const err = await wholeRead("jobs", [id(1)], 5_000_000).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("bad-response")
  }, START_UP)

  it("the not-read shape in a sliced call is a failed read", async () => {
    answer = () => ({ status: 200, body: [notRead(id(1), "v1")] })
    const err = await readNamesInThread("jobs", [id(1)], 5_000_000, { sliced: true, claims: [{ queuedAt: "2026-11-30T10:00:01.123451+00:00", attempts: 2 }], sliceBytes: 400, pauseMs: 0 })
      .then(() => null, (e: unknown) => e)
    expect((err as NamesReadFailed).reason).toBe("bad-response")
  }, START_UP)
})

describe("an extraction past its limits", () => {
  it("timeout_kills", async () => {
    restore?.()
    restore = __setNamesThreadForTests({
      endpoint: { url: base, key: KEY },
      workerSource: fakeWorker("parentPort.postMessage({ id: job.id, fetched: true }); for (;;) {}"),
      jobTimeoutMs: 1,
    })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesJobKilled)
    expect((err as NamesJobKilled).why).toBe("timeout")
    // The next job runs on a new worker (the real one, with the usual limits).
    restore()
    restore = __setNamesThreadForTests({ endpoint: { url: base, key: KEY } })
    const before = __namesWorkersStartedForTests()
    answer = () => ({ status: 200, body: [{ row_id: id(2), version: "9", texts: [], too_large: false }] })
    expect(await wholeRead("jobs", [id(2)], 10)).toEqual([{ rowId: id(2), version: "9", names: [], tooLarge: false }])
    expect(__namesWorkersStartedForTests()).toBe(before + 1)
  }, START_UP)

  it("the real worker: its extraction runs on the job clock, from the moment the whole answer is in", async () => {
    // Tens of MB of text: parsing and reading it takes far past 1 ms. Without the worker's "fetched"
    // mark the read guard would answer instead (a failed read after 10 s).
    const big = `{"u":"${"x".repeat(24 * 1024 * 1024)}"}`
    answer = () => ({ status: 200, body: [{ row_id: id(1), version: "5", texts: [big], too_large: false }] })
    restore?.()
    restore = __setNamesThreadForTests({ endpoint: { url: base, key: KEY }, jobTimeoutMs: 1, readGuardMs: scaledTimeout(10_000) })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 64 * 1024 * 1024).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesJobKilled)
    expect((err as NamesJobKilled).why).toBe("timeout")
  }, START_UP)

  it("the real worker: a database still answering is never on the extraction clock", async () => {
    // The fetch deadline is far off, the read guard short, the extraction clock shorter still: the
    // guard must answer (a failed read), which it does only if "fetched" is not posted before the answer.
    answer = () => "hang"
    restore?.()
    restore = __setNamesThreadForTests({ endpoint: { url: base, key: KEY }, fetchTimeoutMs: scaledTimeout(20_000), readGuardMs: 300, jobTimeoutMs: 1 })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesReadFailed)
    expect((err as NamesReadFailed).reason).toBe("read-timeout")
  }, START_UP)

  it("a worker out of memory while it extracts is killed for memory", async () => {
    restore?.()
    restore = __setNamesThreadForTests({
      workerSource: fakeWorker("parentPort.postMessage({ id: job.id, fetched: true }); const hold = []; for (;;) hold.push(new Array(100000).fill({ n: hold.length }));"),
      maxOldGenerationSizeMb: 32,
    })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesJobKilled)
    expect((err as NamesJobKilled).why).toBe("memory")
  }, START_UP)

  it("a worker that dies otherwise is a crash", async () => {
    restore?.()
    restore = __setNamesThreadForTests({ workerSource: fakeWorker("parentPort.postMessage({ id: job.id, fetched: true }); process.exit(3);") })
    await __restartNamesWorkerForTests()
    const err = await wholeRead("jobs", [id(1)], 10).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(NamesJobKilled)
    expect((err as NamesJobKilled).why).toBe("crashed")
  }, START_UP)

  it("jobs run one at a time on the one worker", async () => {
    answer = (request) => ({ status: 200, body: request.body.p_row_ids.map((row_id) => ({ row_id, version: "1", texts: [], too_large: false })) })
    const before = __namesWorkersStartedForTests()
    const all = await Promise.all([1, 2, 3].map((n) => wholeRead("jobs", [id(n)], 10)))
    expect(all.map((rows) => rows[0]!.rowId)).toEqual([id(1), id(2), id(3)])
    expect(__namesWorkersStartedForTests()).toBe(before + 1)
  }, START_UP)

  it("no rows: no read at all", async () => {
    const before = __namesWorkersStartedForTests()
    expect(await wholeRead("jobs", [], 10)).toEqual([])
    expect(requests).toHaveLength(0)
    expect(__namesWorkersStartedForTests()).toBe(before)
  })
})

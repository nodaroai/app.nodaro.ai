import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

/**
 * The admin Jobs reads (admin-jobs.ts) where the deployment hides its provider
 * details (HIDE_PROVIDER_DETAILS, lib/provider-details.ts): no row carries who
 * served the job, its task, or what it cost the platform (the keys are gone,
 * not nulled); the request and the result read as the job's owner reads them,
 * without the provider's task; failure text reads without provider names and
 * the provider's own words are withheld; no value tells the route a job took;
 * a Model filter value that names a provider is not applied, and a text search
 * is paged over the rows it may answer, so a row it found only through such a
 * name is never answered and never shortens or empties a page, and its timing
 * header reads the same whatever it found. With the variable unset, every
 * answer is what it was, byte for byte.
 *
 * The provider's name in the fixtures is read from the provider table, never
 * written out here.
 */

const ADMIN_UUID = "00000000-0000-4000-8000-000000000002"
const OWNER_UUID = "00000000-0000-4000-8000-000000000001"
const JOB_ID = "00000000-0000-4000-8000-0000000000a1"
const OTHER_ID = "00000000-0000-4000-8000-0000000000a2"
const THIRD_ID = "00000000-0000-4000-8000-0000000000a3"

const mockFrom = vi.fn()
const mockRpc = vi.fn()

vi.mock("@/lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/config.js")>()),
  hasCredits: () => false,
}))

vi.mock("@/lib/llm-metered-schema-gate.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/llm-metered-schema-gate.js")>()),
  llmMeteredSchemaReady: () => true,
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}))

vi.mock("@/ee/middleware/require-admin.js", () => ({
  requireAdmin: async (req: { userId?: string }, reply: { status: (code: number) => { send: (body: unknown) => void } }) => {
    if (req.userId !== ADMIN_UUID) reply.status(403).send({ error: { code: "forbidden", message: "Admin access required" } })
  },
}))

import { PROVIDER_KEY_META } from "../../../lib/provider-keys-runtime.js"
import { VIDEO_ROUTE_STAMP_KEY } from "../../../lib/video-route-decision.js"
import { ALTERNATE_ROUTE_DRAFT_MESSAGE, ALTERNATE_ROUTE_KEY } from "../../../lib/alternate-route-request.js"
import { IMAGE_ROUTE_STAMP_KEY } from "../../../lib/image-route-decision.js"
import { adminJobsRoutes } from "../admin-jobs.js"
import { RECOVERY_NOTE_SHOWN, SEARCH_SCAN_MAX_ROWS, recoveryNoteShown, searchedPageShown } from "../admin-job-provider-details.js"

type Row = Record<string, unknown>

/** A word a hidden provider is named by, and its domain. */
const NAME = PROVIDER_KEY_META.kie.name.split(".")[0]!
const HOST = PROVIDER_KEY_META.kie.whereToGet

const SENTENCE = `${NAME} task failed: upstream timeout`
const SENTENCE_SHOWN = "The provider task failed: upstream timeout"
const RECONCILE_NOTE = `poll of ${HOST} answered 500`
/** An attempt's own words differ by provider and route: served as one neutral note. */
const RECONCILE_NOTE_SHOWN = RECOVERY_NOTE_SHOWN
const WORDS = `${NAME} said: the image was flagged`

/** Who served a job, how, and what it cost the platform. */
const HIDDEN_KEYS = ["provider", "provider_kind", "provider_task_id", "provider_call_started_at", "provider_cost", "display_cost", "credits_actual"]

const ORIGINAL = process.env.HIDE_PROVIDER_DETAILS

function restore(): void {
  if (ORIGINAL === undefined) delete process.env.HIDE_PROVIDER_DETAILS
  else process.env.HIDE_PROVIDER_DETAILS = ORIGINAL
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A page row as admin_job_list answers it: the request's type only, the output's preview. */
const LISTED: Row = {
  id: JOB_ID, status: "failed", job_type: "image-to-video", credits: 40,
  provider: "kie", provider_cost: 0.21, display_cost: 0.3,
  error_message: SENTENCE,
  input_data: { type: "image-to-video" },
  output_data: { videoUrl: "https://cdn.test/v.mp4" },
  created_at: "2026-12-01T10:00:00.000Z", started_at: "2026-12-01T10:00:01.000Z", completed_at: "2026-12-01T10:02:00.000Z",
  user_id: OWNER_UUID, workflow_id: null, workflow_execution_id: null, source: "editor", source_detail: null,
  provider_kind: "kie", provider_task_id: "task-123", reconcile_attempts: 1,
  reconcile_last_error: RECONCILE_NOTE, provider_call_started_at: "2026-12-01T10:00:02.000Z", usage_log_id: null,
}

/** The whole job, as the one-job read selects it. */
const WHOLE: Row = {
  ...LISTED,
  input_data: {
    type: "image-to-video", prompt: "a lighthouse at dusk", provider: "seedance-2", resolvedModel: "seedance-2-pro",
    userId: OWNER_UUID, jobId: JOB_ID, usageLogId: "ul-1",
    [VIDEO_ROUTE_STAMP_KEY]: { route: "alternate", routeId: "r1", priceId: "seedance-2-5:8s:720p", quotedUsd: 0.5, sig: "stamp-signature" },
    __videoRouteOutcome: { route: "alternate", why: "accepted" },
    [ALTERNATE_ROUTE_KEY]: { state: "failed", at: 1, routeId: "r1", taskRef: "route-task-ref" },
    [IMAGE_ROUTE_STAMP_KEY]: { route: "alternate", routeId: "r2", sig: "image-stamp" },
  },
  output_data: { videoUrl: "https://cdn.test/v.mp4", routeToken: "route-token", pricing: { credits: 40, route: { quote: 0.5 } } },
  parent_job_id: null,
  error_detail: WORDS,
  error_hint: { kind: "provider-error", reason: `${NAME} rejected the image` },
}

const CHILD: Row = {
  ...LISTED, id: OTHER_ID, parent_job_id: JOB_ID, created_at: "2026-12-01T10:00:05.000Z",
  input_data: { type: "generate-image", prompt: "a frame", provider: "gpt-image", [IMAGE_ROUTE_STAMP_KEY]: { routeId: "r2" } },
  error_detail: WORDS, error_hint: null,
}

// ---------------------------------------------------------------------------
// A fake `jobs` table: answers the filters a query asks for, projects the
// `alias:input_data->>field` columns, and records every read.
// ---------------------------------------------------------------------------

interface Read { table: string; select: string; eq: Array<[string, unknown]>; in: Array<[string, unknown[]]> }

const reads: Read[] = []
let table: Row[] = []
let failRequestTextRead = false

function project(row: Row, select: string): Row {
  if (!select.includes("->>")) return row
  const out: Row = {}
  for (const column of select.split(",").map((c) => c.trim())) {
    const alias = /^(\w+):input_data->>(\w+)$/.exec(column)
    if (!alias) {
      out[column] = row[column]
      continue
    }
    const input = row.input_data as Row | null | undefined
    const value = input?.[alias[2]!]
    out[alias[1]!] = typeof value === "string" ? value : null
  }
  return out
}

function fakeFrom(name: string) {
  const read: Read = { table: name, select: "", eq: [], in: [] }
  let single = false
  let head = false
  let limit: number | null = null
  const chain: Record<string, unknown> = {}
  chain.select = (columns: string, opts?: { head?: boolean }) => ((read.select = columns), (head = !!opts?.head), chain)
  for (const op of ["order", "range", "not", "is", "gte", "lte", "ilike"]) chain[op] = () => chain
  chain.eq = (c: string, v: unknown) => (read.eq.push([c, v]), chain)
  chain.in = (c: string, v: unknown[]) => (read.in.push([c, v]), chain)
  chain.limit = (n: number) => ((limit = n), chain)
  chain.maybeSingle = () => ((single = true), chain)
  chain.then = (resolve: (v: unknown) => unknown) => {
    reads.push(read)
    if (name !== "jobs") return resolve({ data: [], error: null })
    if (failRequestTextRead && read.select.includes("->>")) return resolve({ data: null, error: { message: "boom" } })
    let found = table.filter((r) => read.eq.every(([c, v]) => r[c] === v) && read.in.every(([c, vs]) => vs.includes(r[c])))
    found = [...found].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    if (limit != null) found = found.slice(0, limit)
    if (head) return resolve({ count: found.length, error: null })
    const rows = found.map((r) => project(r, read.select))
    return resolve({ data: single ? rows[0] ?? null : rows, error: null })
  }
  return chain
}

/** The reads of the searched jobs' request text. */
const requestTextReads = () => reads.filter((r) => r.table === "jobs" && r.select.includes("->>"))

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

let app: FastifyInstance

beforeEach(async () => {
  vi.clearAllMocks()
  reads.length = 0
  table = []
  failRequestTextRead = false
  mockFrom.mockImplementation(fakeFrom)
  mockRpc.mockResolvedValue({ data: [], error: null })
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    const userId = req.headers["x-user-id"]
    if (typeof userId === "string") req.userId = userId
  })
  await app.register(async (instance) => {
    await adminJobsRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  restore()
})

const adminGet = (url: string) => app.inject({ method: "GET", url, headers: { "x-user-id": ADMIN_UUID } })

function hide(): void {
  process.env.HIDE_PROVIDER_DETAILS = "true"
}

function withoutLog(row: Row): Row {
  const { usage_log_id: _log, ...rest } = row
  return rest
}

/** Every key a hidden row keeps, in its place. */
function shownKeys(row: Row): string[] {
  return Object.keys(withoutLog(row)).filter((key) => !HIDDEN_KEYS.includes(key))
}

/** PostgREST's answer for a function that is not in the database yet. */
function missing(fn: string) {
  return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}(p_from) in the schema cache`, hint: null } }
}

/**
 * What the list's rpc answers: the page (`list`), its ids before migration 584
 * (`page`, the rows then read by id), or nothing before migration 575
 * (`pre575`, the rows then read with the older filters only).
 */
function listAnswers(rows: Row[], mode: "list" | "page" | "pre575" = "list"): void {
  mockRpc.mockImplementation(async (fn: string) => {
    if (fn === "admin_job_list") return mode === "list" ? { data: rows, error: null } : missing(fn)
    if (fn === "admin_job_page") return mode === "page" ? { data: rows.map((r) => ({ id: r.id })), error: null } : missing(fn)
    return { data: [], error: null }
  })
}

/** What admin_job_list answers when it pages: the matches `rows`, newest first, cut at `p_offset` / `p_limit`. */
function pagedListAnswers(rows: Row[]): void {
  mockRpc.mockImplementation(async (fn: string, args: { p_offset: number; p_limit: number }) => {
    if (fn === "admin_job_list") return { data: rows.slice(args.p_offset, args.p_offset + args.p_limit), error: null }
    return { data: [], error: null }
  })
}

/** The names of a response's Server-Timing entries, in order. */
function timingNames(res: { headers: Record<string, unknown> }): string[] {
  return String(res.headers["server-timing"] ?? "")
    .split(",")
    .map((entry) => entry.trim().split(";")[0]!)
    .filter((name) => name !== "")
}

// ---------------------------------------------------------------------------
// GET /v1/admin/jobs
// ---------------------------------------------------------------------------

describe("GET /v1/admin/jobs where provider details are hidden", () => {
  it("serves each row without its provider, task and cost keys, its failure text without provider names", async () => {
    hide()
    listAnswers([LISTED])
    const res = await adminGet("/v1/admin/jobs")
    expect(res.statusCode).toBe(200)
    const [row] = res.json().data as Row[]
    expect(Object.keys(row!)).toEqual([...shownKeys(LISTED), "credit"])
    expect(row!.error_message).toBe(SENTENCE_SHOWN)
    expect(row!.reconcile_last_error).toBe(RECONCILE_NOTE_SHOWN)
    expect(row!.input_data).toEqual({ type: "image-to-video" })
    expect(row!.output_data).toEqual(LISTED.output_data)
    expect(res.body).not.toContain(NAME)
    expect(res.body).not.toContain(HOST)
    expect(res.body).not.toContain("task-123")
  })

  it("serves the rows read before migration 584 the same way", async () => {
    hide()
    listAnswers([LISTED], "page")
    table = [LISTED]
    const res = await adminGet("/v1/admin/jobs")
    expect(res.statusCode).toBe(200)
    expect(mockRpc.mock.calls.map(([fn]) => fn)).toEqual(["admin_job_list", "admin_job_page"])
    const [row] = res.json().data as Row[]
    expect(Object.keys(row!)).toEqual([...shownKeys(LISTED), "credit"])
    expect(row!.error_message).toBe(SENTENCE_SHOWN)
  })

  it("does not apply a Model filter value that names a provider, and keeps every model id", async () => {
    hide()
    await adminGet("/v1/admin/jobs?models=kie,gpt-image,runway")
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_models: ["gpt-image", "runway"] })
    mockRpc.mockClear()
    await adminGet(`/v1/admin/jobs?models=kie,${HOST}`)
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_models: null })
  })

  it("answers no row a text search found only through a provider's name in its failure sentence", async () => {
    hide()
    const q = NAME.toLowerCase()
    const onlyByName: Row = { ...LISTED, id: JOB_ID }
    const inItsRequest: Row = { ...LISTED, id: OTHER_ID }
    // A model id that holds the word is not a name the sentence hides (lib/provider-names.ts).
    const inItsShownSentence: Row = { ...LISTED, id: THIRD_ID, error_message: `${NAME} could not run runway-${q}` }
    listAnswers([onlyByName, inItsRequest, inItsShownSentence])
    table = [
      { ...onlyByName, input_data: { type: "image-to-video", prompt: "a lighthouse" } },
      { ...inItsRequest, input_data: { type: "image-to-video", userPrompt: `my ${q} drawing` } },
      { ...inItsShownSentence, input_data: { type: "image-to-video" } },
    ]
    const res = await adminGet(`/v1/admin/jobs?q=${q}`)
    expect(res.statusCode).toBe(200)
    expect(res.json().data.map((r: Row) => r.id)).toEqual([OTHER_ID, THIRD_ID])
    // Only the rows whose match the shown sentence cannot explain are read again, for their request text.
    const again = requestTextReads()
    expect(again).toHaveLength(1)
    expect(again[0]!.in).toEqual([["id", [JOB_ID, OTHER_ID]]])
    expect(again[0]!.select).toBe("id, prompt:input_data->>prompt, userPrompt:input_data->>userPrompt, userInput:input_data->>userInput, text:input_data->>text")
    // The page's reads are timed as one `list`, as every page is: no entry of the search's own.
    expect(timingNames(res)).toEqual(["auth", "list", "steps", "logs", "side", "total"])
  })

  it("keeps a row whose shown sentence still holds the search, without reading it again", async () => {
    hide()
    listAnswers([LISTED])
    const res = await adminGet("/v1/admin/jobs?q=upstream")
    expect(res.json().data.map((r: Row) => r.id)).toEqual([JOB_ID])
    expect(requestTextReads()).toEqual([])
  })

  it("reads nothing again for a job-id search or a search the database did not apply", async () => {
    hide()
    listAnswers([LISTED])
    const byId = await adminGet(`/v1/admin/jobs?q=${JOB_ID}`)
    expect(byId.json().data.map((r: Row) => r.id)).toEqual([JOB_ID])
    // Before migration 575 the search is not applied at all (`filtersUnavailable`).
    listAnswers([], "pre575")
    table = [LISTED]
    const unapplied = await adminGet(`/v1/admin/jobs?q=${NAME.toLowerCase()}`)
    const body = unapplied.json() as { data: Row[]; filtersUnavailable?: boolean }
    expect(body.filtersUnavailable).toBe(true)
    expect(body.data.map((r) => r.id)).toEqual([JOB_ID])
    expect(Object.keys(body.data[0]!)).toEqual([...shownKeys(LISTED), "credit"])
    expect(requestTextReads()).toEqual([])
  })

  it("answers 500 when the request text cannot be read", async () => {
    hide()
    failRequestTextRead = true
    listAnswers([LISTED])
    table = [LISTED]
    const res = await adminGet(`/v1/admin/jobs?q=${NAME.toLowerCase()}`)
    expect(res.statusCode).toBe(500)
    expect(res.json().error).toEqual({ code: "internal_error", message: "Lookup failed" })
  })

  it("pages a search over the rows it may answer: a row found only through a provider's name never shortens or empties a page", async () => {
    hide()
    const q = NAME.toLowerCase()
    // Newest first: the one found only through the name comes first.
    const onlyByName: Row = { ...LISTED, id: JOB_ID }
    const inItsRequest: Row = { ...LISTED, id: OTHER_ID }
    const inItsShownSentence: Row = { ...LISTED, id: THIRD_ID, error_message: `${NAME} could not run runway-${q}` }
    pagedListAnswers([onlyByName, inItsRequest, inItsShownSentence])
    table = [
      { ...onlyByName, input_data: { type: "image-to-video", prompt: "a lighthouse" } },
      { ...inItsRequest, input_data: { type: "image-to-video", userPrompt: `my ${q} drawing` } },
      { ...inItsShownSentence, input_data: { type: "image-to-video" } },
    ]
    const pageOf = async (page: number) => {
      const res = await adminGet(`/v1/admin/jobs?q=${q}&pageSize=1&page=${page}`)
      expect(res.statusCode).toBe(200)
      return (res.json().data as Row[]).map((r) => r.id)
    }
    expect(await pageOf(0)).toEqual([OTHER_ID])
    expect(await pageOf(1)).toEqual([THIRD_ID])
    expect(await pageOf(2)).toEqual([])
  })

  it("times a search's page the same way whatever the database matched: one `list`, no entry of its own", async () => {
    hide()
    const q = NAME.toLowerCase()
    // One job the database finds only through the provider's name in its stored sentence...
    pagedListAnswers([{ ...LISTED, id: JOB_ID }])
    table = [{ ...LISTED, id: JOB_ID, input_data: { type: "image-to-video", prompt: "a lighthouse" } }]
    const foundByName = await adminGet(`/v1/admin/jobs?q=${q}&pageSize=1`)
    // ...and a search the database matched nothing for.
    pagedListAnswers([])
    const foundNothing = await adminGet("/v1/admin/jobs?q=no-such-words&pageSize=1")
    expect(foundByName.json()).toEqual({ data: [] })
    expect(foundNothing.json()).toEqual({ data: [] })
    expect(timingNames(foundByName)).toEqual(["auth", "list", "total"])
    expect(timingNames(foundNothing)).toEqual(timingNames(foundByName))
  })

  it("serves a routed row and a default one that ended the same with the same values: no kind, no task, the same recovery note", async () => {
    hide()
    const routed: Row = { ...LISTED, id: JOB_ID, provider_kind: "alternate-route", provider_task_id: "alt:route-ref", reconcile_last_error: "alternate_route_timed_out" }
    const byDefault: Row = { ...LISTED, id: OTHER_ID, provider_kind: "kie", provider_task_id: "task-123", reconcile_last_error: "exhausted" }
    listAnswers([routed, byDefault])
    const res = await adminGet("/v1/admin/jobs")
    const [a, b] = res.json().data as Row[]
    const { id: _a, ...routedShown } = a!
    const { id: _b, ...defaultShown } = b!
    expect(routedShown).toEqual(defaultShown)
    expect(a!.reconcile_last_error).toBe("exhausted")
    expect(res.body).not.toContain("alternate")
    expect(res.body).not.toContain("route-ref")
  })
})

describe("searchedPageShown", () => {
  /** A database whose matches are `rows` on the first read and `after` on every later one (a job made between two reads). */
  function reads(rows: Row[], after: Row[] = rows) {
    const asked: Array<[number, number]> = []
    const read = async (offset: number, limit: number) => {
      asked.push([offset, limit])
      const now = asked.length === 1 ? rows : after
      return { rows: now.slice(offset, offset + limit) as Array<Row & { id: string }>, filtersUnavailable: false }
    }
    return { read, asked }
  }

  /** A row the search finds through its request only, its sentence as shown holding nothing of it. */
  const plain = (id: string): Row => ({ id, error_message: null })

  beforeEach(() => {
    hide()
  })

  it("keeps a row read twice once, when a job made between two reads moves the rest down", async () => {
    const q = NAME.toLowerCase()
    const hiddenMatch: Row = { id: JOB_ID, error_message: SENTENCE }
    table = [{ ...hiddenMatch, input_data: { prompt: "a lighthouse" } }]
    const made = plain("00000000-0000-4000-8000-0000000000b0")
    const second = plain(OTHER_ID)
    const third = plain(THIRD_ID)
    const { read, asked } = reads([hiddenMatch, second, third], [made, hiddenMatch, second, third])
    const page = await searchedPageShown(read, 0, 2, q)
    expect(page.rows.map((row) => row.id)).toEqual([OTHER_ID, THIRD_ID])
    expect(asked).toEqual([[0, 2], [2, 100]])
  })

  it("reads no match past its bound: a page beyond it is empty", async () => {
    const q = NAME.toLowerCase()
    const hiddenMatches: Row[] = Array.from({ length: SEARCH_SCAN_MAX_ROWS }, (_, i) => ({ id: `job-${i}`, error_message: SENTENCE }))
    table = hiddenMatches.map((row) => ({ ...row, input_data: { prompt: "a lighthouse" } }))
    const { read, asked } = reads([...hiddenMatches, plain(OTHER_ID)])
    const page = await searchedPageShown(read, 0, 50, q)
    expect(page.rows).toEqual([])
    expect(asked.reduce((sum, [, limit]) => sum + limit, 0)).toBe(SEARCH_SCAN_MAX_ROWS)
  })

  it("before migration 575 the database searched nothing: the page asked for, as it came", async () => {
    const rows = [plain(JOB_ID), plain(OTHER_ID), plain(THIRD_ID)]
    const asked: Array<[number, number]> = []
    const read = async (offset: number, limit: number) => {
      asked.push([offset, limit])
      return { rows: rows.slice(offset, offset + limit) as Array<Row & { id: string }>, filtersUnavailable: true }
    }
    const page = await searchedPageShown(read, 1, 1, NAME.toLowerCase())
    expect(page).toEqual({ rows: [rows[1]], filtersUnavailable: true })
    expect(asked.at(-1)).toEqual([1, 1])
  })
})

describe("recoveryNoteShown", () => {
  it.each([
    // The default route's notes, as they are.
    ["exhausted", "exhausted"],
    ["upstream_failed", "upstream_failed"],
    ["delivery_failed", "delivery_failed"],
    ["reconcile_no_recovery", "reconcile_no_recovery"],
    ["requeued_for_resume", "requeued_for_resume"],
    ["requeued_to_finish_extend", "requeued_to_finish_extend"],
    ["extend_held_past_budget", "extend_held_past_budget"],
    ["dead_send_rerun", "dead_send_rerun"],
    ["seedance_edit_resubmit", "seedance_edit_resubmit"],
    ["copilot_turn_settled", "copilot_turn_settled"],
    // A route's own notes, as their default twins.
    ["alternate_route_waiting", RECOVERY_NOTE_SHOWN],
    ["alternate_route_unread", "exhausted"],
    ["alternate_route_timed_out", "exhausted"],
    ["alternate_route_unfinished", "exhausted"],
    ["alternate_route_content_refused", "upstream_failed"],
    ["alternate_route_failed", "upstream_failed"],
    ["alternate_route_default_closed", "upstream_failed"],
    ["default_request_blocked", "upstream_failed"],
    ["claimed_without_reference", "reconcile_no_recovery"],
    // The metered sweep's marks, without the words after them.
    ["metered_settle_retry:billed: confirmed metered + billed", "metered_settle_retry:billed"],
    ["metered_settle_retry:cost-unknown: confirmed metered + call started (cost unknown)", "metered_settle_retry:cost-unknown"],
    ["metered_settle_retry: settle threw: boom", "metered_settle_retry"],
    // An attempt's own words, whoever wrote them, and a word this list does not know.
    ["alternate route status read failed", RECOVERY_NOTE_SHOWN],
    ["image route task still running", RECOVERY_NOTE_SHOWN],
    [RECONCILE_NOTE, RECOVERY_NOTE_SHOWN],
    ["constructor", RECOVERY_NOTE_SHOWN],
  ])("%j reads as %j", (note, shown) => {
    expect(recoveryNoteShown(note)).toBe(shown)
  })

  it("leaves no note, and a note that is not text, as they are", () => {
    expect(recoveryNoteShown(null)).toBeNull()
    expect(recoveryNoteShown(undefined)).toBeUndefined()
    expect(recoveryNoteShown(3)).toBe(3)
  })
})

describe("GET /v1/admin/jobs with the variable unset", () => {
  it("answers exactly what it answered before: every key, in its place, the same text", async () => {
    listAnswers([LISTED])
    const res = await adminGet("/v1/admin/jobs?models=kie,gpt-image")
    const body = res.json() as { data: Row[] }
    expect(res.body).toBe(JSON.stringify({ data: [{ ...withoutLog(LISTED), credit: body.data[0]!.credit }] }))
    expect(mockRpc.mock.calls[0]![1]).toMatchObject({ p_models: ["kie", "gpt-image"] })
  })

  it("does not read a search's rows again", async () => {
    listAnswers([LISTED])
    const res = await adminGet(`/v1/admin/jobs?q=${NAME.toLowerCase()}`)
    expect(res.json().data.map((r: Row) => r.id)).toEqual([JOB_ID])
    expect(requestTextReads()).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// GET /v1/admin/jobs/:jobId and /children
// ---------------------------------------------------------------------------

describe("GET /v1/admin/jobs/:jobId where provider details are hidden", () => {
  it("serves the job as its owner reads its request and result, without the keys, the words or the names", async () => {
    hide()
    table = [WHOLE]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data as Row
    expect(Object.keys(data)).toEqual([...shownKeys(WHOLE), "credit", "child_count"])
    expect(data.input_data).toEqual({ type: "image-to-video", prompt: "a lighthouse at dusk" })
    // The run's price breakdown goes whole (lib/provider-meta-shown.ts): a routed run's is how the route priced it.
    expect(data.output_data).toEqual({ videoUrl: "https://cdn.test/v.mp4" })
    expect(data.error_detail).toBeNull()
    expect(data.error_message).toBe(SENTENCE_SHOWN)
    expect(data.reconcile_last_error).toBe(RECONCILE_NOTE_SHOWN)
    expect(data.error_hint).toEqual({ kind: "provider-error", reason: "The provider rejected the image" })
    expect(res.body).not.toContain(NAME)
    expect(res.body).not.toContain("route-task-ref")
    expect(res.body).not.toContain("stamp-signature")
  })
})

/** A failed continuation (an Extend Video): the task it continues from, and a result that names its provider. */
const CONTINUED: Row = {
  ...WHOLE,
  input_data: { type: "extend-video", prompt: "keep going", kieTaskId: "task-src-1" },
  output_data: {
    error: { code: "provider_error", message: `${NAME} refused the request` },
    partial: { deliveredSec: 4, sourceSec: 8, reason: "cut", message: `${NAME} stopped at 4s` },
    unchanged: { message: `${NAME} returned the input as it was` },
    videoUrl: "https://cdn.test/v.mp4",
    providerTaskId: "task-9",
    kieTaskId: "task-9",
    fallbackUsed: true,
    providerMs: 1200,
  },
}

describe("GET /v1/admin/jobs/:jobId — the request, the result and the notes, where provider details are hidden", () => {
  it("serves the result's failure and notices without the provider's name, and neither the request nor the result with a task", async () => {
    hide()
    table = [CONTINUED]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}`)
    expect(res.statusCode).toBe(200)
    const data = res.json().data as Row
    expect(data.input_data).toEqual({ type: "extend-video", prompt: "keep going" })
    const output = data.output_data as Row
    expect(Object.keys(output)).toEqual(["error", "partial", "unchanged", "videoUrl", "providerMs"])
    expect(output.error).toMatchObject({ code: "provider_error" })
    expect(output.partial).toMatchObject({ deliveredSec: 4, sourceSec: 8, reason: "cut" })
    expect(output.videoUrl).toBe("https://cdn.test/v.mp4")
    expect(res.body).not.toContain(NAME)
    expect(res.body).not.toContain("task-9")
    expect(res.body).not.toContain("task-src-1")
  })

  it("serves each child the same way", async () => {
    hide()
    table = [{ ...WHOLE }, { ...CONTINUED, id: OTHER_ID, parent_job_id: JOB_ID, created_at: "2026-12-01T10:00:05.000Z" }]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}/children`)
    expect(res.statusCode).toBe(200)
    const [child] = res.json().data as Row[]
    expect(child!.input_data).toEqual({ type: "extend-video", prompt: "keep going" })
    expect(Object.keys(child!.output_data as Row)).toEqual(["error", "partial", "unchanged", "videoUrl", "providerMs"])
    expect(res.body).not.toContain(NAME)
    expect(res.body).not.toContain("task-9")
  })

  it("serves a routed draft's failure without naming the route", async () => {
    hide()
    table = [{ ...WHOLE, error_message: ALTERNATE_ROUTE_DRAFT_MESSAGE }]
    const data = (await adminGet(`/v1/admin/jobs/${JOB_ID}`)).json().data as Row
    expect(data.error_message).toBe("This draft can't be finalized here. Make a new draft.")
  })

  it("serves a routed job and a default one that ended the same with the same values", async () => {
    hide()
    const routed: Row = {
      ...WHOLE, id: JOB_ID, provider_kind: "alternate-image-route", provider_task_id: "alt-image:ref-7",
      reconcile_last_error: "claimed_without_reference", output_data: { imageUrl: "https://cdn.test/i.png" },
    }
    const byDefault: Row = {
      ...WHOLE, id: OTHER_ID, provider_kind: "kie", provider_task_id: "task-7",
      reconcile_last_error: "reconcile_no_recovery", output_data: { imageUrl: "https://cdn.test/i.png", providerTaskId: "task-7", kieTaskId: "task-7" },
    }
    table = [routed, byDefault]
    const shown = async (id: string) => {
      const { id: _id, credit: _credit, ...rest } = (await adminGet(`/v1/admin/jobs/${id}`)).json().data as Row
      return rest
    }
    expect(await shown(JOB_ID)).toEqual(await shown(OTHER_ID))
  })
})

describe("GET /v1/admin/jobs/:jobId with the variable unset", () => {
  it("answers exactly what it answered before", async () => {
    table = [WHOLE]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}`)
    const data = res.json().data as Row
    expect(res.body).toBe(JSON.stringify({ data: { ...withoutLog(WHOLE), credit: data.credit, child_count: 0 } }))
  })

  it("answers a continuation's request and result as stored, task and provider's words included", async () => {
    table = [{ ...CONTINUED, error_message: ALTERNATE_ROUTE_DRAFT_MESSAGE, reconcile_last_error: "alternate_route_timed_out" }]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}`)
    const data = res.json().data as Row
    expect(res.body).toBe(JSON.stringify({
      data: { ...withoutLog({ ...CONTINUED, error_message: ALTERNATE_ROUTE_DRAFT_MESSAGE, reconcile_last_error: "alternate_route_timed_out" }), credit: data.credit, child_count: 0 },
    }))
  })
})

describe("GET /v1/admin/jobs/:jobId/children where provider details are hidden", () => {
  it("serves each job below the same way", async () => {
    hide()
    table = [{ ...WHOLE }, CHILD]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}/children`)
    expect(res.statusCode).toBe(200)
    const [child] = res.json().data as Row[]
    expect(Object.keys(child!)).toEqual([...shownKeys(CHILD), "depth", "credit"])
    expect(child!.input_data).toEqual({ type: "generate-image", prompt: "a frame" })
    expect(child!.error_detail).toBeNull()
    expect(child!.error_message).toBe(SENTENCE_SHOWN)
    expect(res.body).not.toContain(NAME)
  })
})

describe("GET /v1/admin/jobs/:jobId/children with the variable unset", () => {
  it("answers exactly what it answered before", async () => {
    table = [{ ...WHOLE }, CHILD]
    const res = await adminGet(`/v1/admin/jobs/${JOB_ID}/children`)
    const [child] = (res.json() as { data: Row[] }).data
    expect(res.body).toBe(JSON.stringify({ data: [{ ...withoutLog(CHILD), depth: 1, credit: child!.credit }], truncated: false }))
  })
})

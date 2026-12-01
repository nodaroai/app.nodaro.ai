// @test-watches supabase/migrations/884_*.sql supabase/migrations/885_*.sql supabase/migrations/886_*.sql
/**
 * Whether anything still uses a file of a job deleted for good
 * (decided 2026-11-23, lib/deleted-job-deliverables.ts): the Library, the
 * hold and the relay rule, then ONE database lookup per batch of names
 * (`file_names_kept`, migration 886), asked only while the rows whose file
 * names are not read yet are few (`file_names_unread_load`). The lookup is
 * taken as the migration answers it; each keep reason, each failing lookup,
 * the backlog gate and the order of the questions are held here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  /** Library rows naming each key (any user's). */
  library: new Set<string>(),
  held: new Set<string>(),
  relay: new Set<string>(),
  /** Job ids an unfinished job or a running run names. */
  inFlight: new Set<string>(),
  /** A job, run or app run whose names will not be read: every name left is kept. */
  keepsAll: false,
  /** File names a settled row of some place names. */
  named: new Set<string>(),
  /** What `file_names_unread_load` answers (its rows), when set: nothing unread otherwise. */
  load: undefined as unknown,
  /** What `file_names_kept` answers (its rows), when not the migration's order. */
  keptRows: null as null | Array<Record<string, unknown>>,
  failing: null as null | "library" | "hold" | "relay" | "load" | "load-missing" | "kept" | "kept-missing" | "kept-timeout",
  skip: false,
  calls: [] as string[],
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      h.calls.push(fn)
      if (fn === "file_names_unread_load") {
        if (h.failing === "load") return { data: null, error: { message: "down" } }
        if (h.failing === "load-missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.file_names_unread_load" } }
        return { data: h.load === undefined ? [{ unread: 0, unread_stored_bytes: 0, too_large: 0 }] : h.load, error: null }
      }
      if (fn === "file_names_kept") {
        if (h.failing === "kept") return { data: null, error: { message: "down" } }
        if (h.failing === "kept-missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.file_names_kept" } }
        if (h.failing === "kept-timeout") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
        if (h.keptRows) return { data: h.keptRows, error: null }
        // As migration 886 asks: in flight by the name's job id (its first 36
        // characters), then the keep-all rule, then any place naming it.
        const tokens = args!.p_tokens as string[]
        const inFlight = tokens.filter((t) => h.inFlight.has(t.slice(0, 36)))
        const left = tokens.filter((t) => !inFlight.includes(t))
        const rest = h.keepsAll
          ? left.map((token) => ({ token, kept_because: "names-unread" }))
          : left.filter((t) => h.named.has(t)).map((token) => ({ token, kept_because: "named-elsewhere" }))
        return { data: [...inFlight.map((token) => ({ token, kept_because: "in-flight" })), ...rest], error: null }
      }
      return { data: null, error: { message: `unexpected ${fn}` } }
    }),
    from: vi.fn((table: string) => {
      throw new Error(`unexpected table ${table}`)
    }),
  },
}))
vi.mock("../key-ownership.js", () => ({
  keysHeldByOtherLibraryRows: vi.fn(async (keys: string[]) => {
    h.calls.push("library")
    if (h.failing === "library") throw new Error("library down")
    return new Set(keys.filter((k) => h.library.has(k)))
  }),
}))
vi.mock("../legal-hold.js", () => ({
  heldAmong: vi.fn(async (keys: string[]) => {
    if (h.failing === "hold") throw new Error("hold down")
    return new Set(keys.filter((k) => h.held.has(k)))
  }),
}))
vi.mock("../asset-delete.js", () => ({
  relayOwnedKeysStrict: vi.fn(async (keys: string[]) => {
    if (h.failing === "relay") throw new Error("relay down")
    return new Set(keys.filter((k) => h.relay.has(k)))
  }),
}))
vi.mock("../storage-deletes-setting.js", () => ({ storageDeletesSkipped: () => h.skip }))
vi.mock("../storage.js", () => ({ batchDeleteFromR2: vi.fn(), deleteFromR2: vi.fn() }))

import {
  DeliverableLookupDeferredError,
  DeliverableLookupUnavailableError,
  deliverablesStillInUse,
  KEPT_FN,
  NAMES_PER_CALL,
  UNREAD_LOAD_FN,
  UNREAD_LOOKUP_MAX_ROWS,
  UNREAD_LOOKUP_MAX_STORED_BYTES,
} from "../deleted-job-deliverables.js"

/** The two lookups the deletion asked before migration 886, which it no longer calls. */
const OLD_LOOKUPS = ["in_flight_rows_naming", "file_tokens_named_anywhere"]

const JOB = "11111111-2222-4333-8444-555555555555"
const OTHER = "99999999-2222-4333-8444-555555555555"
const THIRD = "33333333-2222-4333-8444-555555555555"
const PREVIEW = `videos/${JOB}.mp4`
const THUMB = `thumbnails/${JOB}.png`
const ORIGINAL = `videos/${JOB}-master.mov`
const file = (key: string, jobId = JOB) => ({ key, jobId })
const MiB = 1024 ** 2
const loadOf = (unread: number, unreadStoredBytes = 0, tooLarge = 0) => [{ unread, unread_stored_bytes: unreadStoredBytes, too_large: tooLarge }]
const rejection = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e)

beforeEach(() => {
  vi.clearAllMocks()
  h.library = new Set()
  h.held = new Set()
  h.relay = new Set()
  h.inFlight = new Set()
  h.keepsAll = false
  h.named = new Set()
  h.load = undefined
  h.keptRows = null
  h.failing = null
  h.skip = false
  h.calls = []
})

describe("a file nothing uses may go", () => {
  it("answers nothing kept when no place names the files", async () => {
    expect((await deliverablesStillInUse([file(PREVIEW), file(THUMB)])).size).toBe(0)
  })

  it("asks how much is unread first, then the one lookup with each file's name, after the Library", async () => {
    const { supabase } = await import("../supabase.js")
    await deliverablesStillInUse([file(PREVIEW), file(THUMB)])
    expect(h.calls).toEqual(["library", UNREAD_LOAD_FN, KEPT_FN])
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith(KEPT_FN, { p_tokens: [`${JOB}.mp4`, `${JOB}.png`] })
  })

  it("one_call_per_batch: one unread-load call, then one lookup per 200 names, and never the two old lookups", async () => {
    const { supabase } = await import("../supabase.js")
    const ids = Array.from({ length: 250 }, (_, i) => `${String(i).padStart(8, "0")}-2222-4333-8444-555555555555`)
    await deliverablesStillInUse(ids.map((id) => file(`images/${id}.png`, id)))
    expect(NAMES_PER_CALL).toBe(200)
    expect(h.calls.filter((c) => c !== "library")).toEqual([UNREAD_LOAD_FN, KEPT_FN, KEPT_FN])
    const sizes = vi.mocked(supabase.rpc).mock.calls.filter(([fn]) => fn === KEPT_FN).map(([, args]) => (args as { p_tokens: string[] }).p_tokens.length)
    expect(sizes).toEqual([200, 50])
    expect(h.calls.some((c) => OLD_LOOKUPS.includes(c))).toBe(false)
  })
})

describe("kept whenever anything may still use it", () => {
  it("a Library row naming it", async () => {
    h.library = new Set([PREVIEW])
    const kept = await deliverablesStillInUse([file(PREVIEW), file(THUMB)])
    expect([...kept]).toEqual([[PREVIEW, "library"]])
  })

  it("a delivered original whose preview a Library row names", async () => {
    h.library = new Set([PREVIEW])
    expect((await deliverablesStillInUse([file(ORIGINAL)])).get(ORIGINAL)).toBe("library")
  })

  it("held as evidence", async () => {
    h.held = new Set([THUMB])
    expect((await deliverablesStillInUse([file(PREVIEW), file(THUMB)])).get(THUMB)).toBe("held")
  })

  it("made by our relay target", async () => {
    h.relay = new Set([THUMB])
    expect((await deliverablesStillInUse([file(THUMB)])).get(THUMB)).toBe("relay")
  })

  it("an unfinished job or a running run naming its job keeps every file of that job, and only that job's", async () => {
    h.inFlight = new Set([JOB])
    const kept = await deliverablesStillInUse([file(PREVIEW), file(THUMB), file(`images/${OTHER}.png`, OTHER)])
    expect(kept.get(PREVIEW)).toBe("in-flight")
    expect(kept.get(THUMB)).toBe("in-flight")
    expect(kept.has(`images/${OTHER}.png`)).toBe(false)
  })

  it("any settled row of any place naming its name (a copy of a workflow, a snapshot, a node state, an entity, another job)", async () => {
    h.named = new Set([`${JOB}.png`])
    const kept = await deliverablesStillInUse([file(PREVIEW), file(THUMB)])
    expect([...kept]).toEqual([[THUMB, "named-elsewhere"]])
  })

  it("a job, run or app run whose names will not be read keeps every name left", async () => {
    h.keepsAll = true
    h.inFlight = new Set([OTHER])
    const kept = await deliverablesStillInUse([file(PREVIEW), file(THUMB), file(`images/${OTHER}.png`, OTHER)])
    expect(Object.fromEntries(kept)).toEqual({ [PREVIEW]: "names-unread", [THUMB]: "names-unread", [`images/${OTHER}.png`]: "in-flight" })
  })

  it("reasons_mapped: each row's reason is the file's, whatever order the rows come in", async () => {
    h.keptRows = [
      { token: `${THIRD}.png`, kept_because: "named-elsewhere" },
      { token: `${JOB}.mp4`, kept_because: "in-flight" },
      { token: `${OTHER}.png`, kept_because: "names-unread" },
    ]
    const kept = await deliverablesStillInUse([file(PREVIEW), file(`images/${OTHER}.png`, OTHER), file(`images/${THIRD}.png`, THIRD), file(THUMB)])
    expect(Object.fromEntries(kept)).toEqual({
      [PREVIEW]: "in-flight",
      [`images/${OTHER}.png`]: "names-unread",
      [`images/${THIRD}.png`]: "named-elsewhere",
    })
  })

  it("an answer naming a file it was not asked about keeps nothing more", async () => {
    h.keptRows = [{ token: `${OTHER}.png`, kept_because: "named-elsewhere" }]
    expect((await deliverablesStillInUse([file(PREVIEW)])).size).toBe(0)
  })

  it("a reason this backend does not know throws: the caller keeps every file", async () => {
    h.keptRows = [{ token: `${JOB}.mp4`, kept_because: "something-new" }]
    const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(DeliverableLookupUnavailableError)
  })

  it("two files of a job whose names are equal are one name: a place naming one keeps both", async () => {
    const { supabase } = await import("../supabase.js")
    h.named = new Set([`${JOB}.png`])
    const kept = await deliverablesStillInUse([file(THUMB), file(`images/${JOB}.png`)])
    expect(kept.size).toBe(2)
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith(KEPT_FN, { p_tokens: [`${JOB}.png`] })
  })

  it("a key that does not read as one file name is kept, and never asked about", async () => {
    const kept = await deliverablesStillInUse([file(`lottie/${JOB}`), file(`videos/${JOB}+x.mp4`)])
    expect([...kept.values()]).toEqual(["not-indexable", "not-indexable"])
    expect(h.calls).toEqual([])
  })

  it("a retained image's key, which storage would refuse, is kept", async () => {
    const key = `retained-images/${JOB}.png`
    expect((await deliverablesStillInUse([file(key)])).get(key)).toBe("not-deletable")
  })

  it("a deployment that deletes nothing keeps everything and asks nothing", async () => {
    h.skip = true
    const kept = await deliverablesStillInUse([file(PREVIEW)])
    expect(kept.get(PREVIEW)).toBe("storage-deletes-off")
    expect(h.calls).toEqual([])
  })

  it("files the Library, the hold or the relay rule keep are never asked about in the database", async () => {
    h.library = new Set([PREVIEW])
    await deliverablesStillInUse([file(PREVIEW)])
    expect(h.calls).toEqual(["library"])
  })

  it.each(["library", "hold", "relay", "load", "kept"] as const)("a %s lookup that fails throws: the caller keeps every file", async (which) => {
    h.failing = which
    const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(DeliverableLookupUnavailableError)
  })

  it("a lookup the statement timeout cancels throws like any failure, not as a missing lookup: the caller keeps every file", async () => {
    h.failing = "kept-timeout"
    const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(DeliverableLookupUnavailableError)
  })

  it.each([["load-missing", UNREAD_LOAD_FN], ["kept-missing", KEPT_FN]] as const)(
    "missing_function_unavailable: %s throws one the caller can tell apart, naming the function, and is no deferral",
    async (which, fn) => {
      h.failing = which
      const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
      expect(err).toBeInstanceOf(DeliverableLookupUnavailableError)
      expect(err).not.toBeInstanceOf(DeliverableLookupDeferredError)
      expect((err as Error).message).toContain(fn)
    },
  )

  it("asks about every name a video-editor project could hold through the one lookup: no owner rule, no table read here", async () => {
    const { supabase } = await import("../supabase.js")
    await deliverablesStillInUse([file(PREVIEW)])
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })
})

describe("while the file names of many rows are still being read, the check waits", () => {
  it("the limits are 500 rows and 16 MiB stored", () => {
    expect(UNREAD_LOOKUP_MAX_ROWS).toBe(500)
    expect(UNREAD_LOOKUP_MAX_STORED_BYTES).toBe(16 * MiB)
  })

  it.each([
    ["501 rows unread", loadOf(501)],
    ["their stored bytes over 16 MiB", loadOf(3, 16 * MiB + 1)],
  ])("backlog_defers (%s): a deferral the caller waits on like a missing lookup, and the lookup is not asked", async (_label, load) => {
    h.load = load
    const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
    expect(err).toBeInstanceOf(DeliverableLookupDeferredError)
    expect(err).toBeInstanceOf(DeliverableLookupUnavailableError)
    expect((err as DeliverableLookupDeferredError).code).toBe("deliverable_lookup_unavailable")
    expect((err as Error).message).toContain(String(load[0]!.unread))
    expect(h.calls).not.toContain(KEPT_FN)
  })

  it("at the limits exactly (500 rows, 16 MiB), and with rows too large to read, the lookup is asked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      for (const load of [loadOf(500, 16 * MiB), loadOf(0, 0, 7), loadOf(0, 0, 7)]) {
        h.load = load
        h.calls = []
        await deliverablesStillInUse([file(PREVIEW)])
        expect(h.calls).toEqual(["library", UNREAD_LOAD_FN, KEPT_FN])
      }
      // Rows too large to read keep every name for now (the lookup's rule): said once, by count only, and said as it is
      // (the files wait on the retry list; none is kept for good on that answer).
      expect(warn.mock.calls).toHaveLength(1)
      expect(String(warn.mock.calls[0]![0])).toContain("7 rows")
      expect(String(warn.mock.calls[0]![0])).toMatch(/no deleted job's file is removed/)
      expect(String(warn.mock.calls[0]![0])).toMatch(/retry list/)
      expect(String(warn.mock.calls[0]![0])).not.toMatch(/is kept/)
      expect(String(warn.mock.calls[0]![0])).not.toContain(JOB)
    } finally {
      warn.mockRestore()
    }
  })

  it.each([
    ["no row", []],
    ["no answer", null],
    ["a count that is not a number", [{ unread: "many", unread_stored_bytes: 0, too_large: 0 }]],
    ["a missing byte count", [{ unread: 0, too_large: 0 }]],
  ])("an unread load it cannot read (%s) throws, never opens the gate", async (_label, load) => {
    h.load = load
    const err = await rejection(deliverablesStillInUse([file(PREVIEW)]))
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(DeliverableLookupUnavailableError)
    expect(h.calls).not.toContain(KEPT_FN)
  })
})

describe("the in-flight lookup and the queue of settled rows are exact complements", () => {
  it("886's in-flight lookup and 884's in-flight rule write out IN_FLIGHT_JOB_STATUSES and ACTIVE_EXECUTION_STATUSES; every other step goes through the rule; 885 queues exactly the rest", async () => {
    const { readFileSync, readdirSync } = await import("node:fs")
    const { IN_FLIGHT_JOB_STATUSES } = await import("../job-status.js")
    const { ACTIVE_EXECUTION_STATUSES } = await import("../request-helpers.js")
    const jobs = [...IN_FLIGHT_JOB_STATUSES].sort()
    const runs = [...ACTIVE_EXECUTION_STATUSES].sort()
    const dir = new URL("../../../../supabase/migrations/", import.meta.url)
    /** The SQL without its comments: a status written in a comment holds nothing. */
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "")
    /** The one migration numbered `n`. */
    const migration = (n: number) => {
      const found = readdirSync(dir).filter((name) => name.startsWith(`${n}_`) && name.endsWith(".sql"))
      expect(found, String(n)).toHaveLength(1)
      return code(readFileSync(new URL(found[0]!, dir), "utf8"))
    }
    /** `public.<fn>`'s statement: from its CREATE to the next statement's. */
    const statementOf = (text: string, fn: string) => {
      const start = text.search(new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fn}\\s*\\(`, "i"))
      expect(start, `${fn} is defined`).toBeGreaterThanOrEqual(0)
      const next = text.slice(start + 1).search(/\nCREATE\s/i)
      return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next)
    }
    const statuses = (text: string) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort()
    const listOf = (text: string, re: RegExp) => {
      const m = re.exec(text)
      expect(m, String(re)).not.toBeNull()
      return statuses(m![1]!)
    }
    const m884 = migration(884)
    const m885 = migration(885)
    const m886 = migration(886)

    // The in-flight lookup (886): a job, a run.
    const inFlight = statementOf(m886, "in_flight_rows_naming")
    expect(listOf(inFlight, /j\.status IN \(([^)]*)\)/)).toEqual(jobs)
    expect([...inFlight.matchAll(/we\.status (?:IN \(([^)]*)\)|= ('[a-z_]+'))/g)].flatMap((m) => statuses(m[1] ?? m[2]!)).sort()).toEqual(runs)
    // The one deletion lookup asks it first.
    expect(statementOf(m886, KEPT_FN)).toContain("public.in_flight_rows_naming(")

    // The in-flight rule (884): a job, a run; an app run never.
    const rule = statementOf(m884, "file_names_row_in_flight")
    expect(listOf(rule, /WHEN 'jobs' THEN p_status IN \(([^)]*)\)/)).toEqual(jobs)
    expect(listOf(rule, /WHEN 'workflow_executions' THEN p_status IN \(([^)]*)\)/)).toEqual(runs)
    expect([...rule.matchAll(/WHEN '([a-z_]+)'/g)].map((m) => m[1])).toEqual(["jobs", "workflow_executions"])
    // A write queues a settled row and drops an in-flight one by the rule; the
    // lookup's unread steps search only the rows it calls settled.
    expect(statementOf(m884, "stored_file_names_mark")).toContain("public.file_names_row_in_flight(")
    expect(statementOf(m886, "file_names_unread_keeps_all")).toContain("NOT public.file_names_row_in_flight(")
    // The rows not read yet are read through one function, which leaves rows in flight to the in-flight lookup.
    expect(statementOf(m886, "file_names_unread_naming")).toContain("NOT public.file_names_row_in_flight(")
    expect(statementOf(m886, "file_tokens_named_anywhere")).toContain("public.file_names_unread_naming(")
    // No other status list in 886 that could drift from the two above.
    expect(m886.replace(inFlight, "")).not.toMatch(/status\s+(?:NOT\s+)?IN\s*\(|status\s*=\s*'/i)

    // The enqueue (885) queues every row the rule calls settled: every app run.
    expect(listOf(m885, /j\.status NOT IN \(([^)]*)\)/)).toEqual(jobs)
    expect(listOf(m885, /we\.status NOT IN \(([^)]*)\)/)).toEqual(runs)
    const appRuns = m885.slice(m885.search(/SELECT\s+'app_runs'/))
    expect(appRuns.slice(0, appRuns.indexOf(";"))).not.toMatch(/\bWHERE\b/i)
  })
})

// @test-watches supabase/migrations/*_named_file_tokens_index.sql supabase/migrations/*_file_tokens_named_anywhere.sql
/**
 * Whether anything still uses a file of a job deleted for good
 * (decided 2026-11-23, lib/deleted-job-deliverables.ts): each place that can
 * name it, asked through the database's two lookups (`*_file_tokens_named_anywhere.sql`), beside
 * the Library, the hold and the relay rule (video-editor projects are one of the places).
 * The lookups are taken as the migration answers them; each keep reason, each
 * failing lookup and the order of the questions are held here.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  /** Library rows naming each key (any user's). */
  library: new Set<string>(),
  held: new Set<string>(),
  relay: new Set<string>(),
  /** Job ids an unfinished job or a running run names. */
  inFlight: new Set<string>(),
  /** File names a settled row of some place names. */
  named: new Set<string>(),
  failing: null as null | "library" | "hold" | "relay" | "in-flight" | "named" | "named-missing" | "named-timeout",
  skip: false,
  calls: [] as string[],
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      h.calls.push(fn)
      if (fn === "in_flight_rows_naming") {
        if (h.failing === "in-flight") return { data: null, error: { message: "down" } }
        return { data: (args.p_needles as string[]).filter((n) => h.inFlight.has(n)), error: null }
      }
      if (fn === "file_tokens_named_anywhere") {
        if (h.failing === "named") return { data: null, error: { message: "down" } }
        if (h.failing === "named-missing") return { data: null, error: { code: "PGRST202", message: "Could not find the function public.file_tokens_named_anywhere" } }
        if (h.failing === "named-timeout") return { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }
        return { data: (args.p_tokens as string[]).filter((t) => h.named.has(t)), error: null }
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

import { DeliverableLookupUnavailableError, deliverablesStillInUse, IN_FLIGHT_ROWS_FN, NAMED_ANYWHERE_FN } from "../deleted-job-deliverables.js"

const JOB = "11111111-2222-4333-8444-555555555555"
const OTHER = "99999999-2222-4333-8444-555555555555"
const PREVIEW = `videos/${JOB}.mp4`
const THUMB = `thumbnails/${JOB}.png`
const ORIGINAL = `videos/${JOB}-master.mov`
const file = (key: string, jobId = JOB) => ({ key, jobId })

beforeEach(() => {
  h.library = new Set()
  h.held = new Set()
  h.relay = new Set()
  h.inFlight = new Set()
  h.named = new Set()
  h.failing = null
  h.skip = false
  h.calls = []
})

describe("a file nothing uses may go", () => {
  it("answers nothing kept when no place names the files", async () => {
    expect((await deliverablesStillInUse([file(PREVIEW), file(THUMB)])).size).toBe(0)
  })

  it("asks the unfinished rows before the settled indexes, by the job's id and by each file's name", async () => {
    const { supabase } = await import("../supabase.js")
    await deliverablesStillInUse([file(PREVIEW), file(THUMB)])
    expect(h.calls.filter((c) => c === IN_FLIGHT_ROWS_FN || c === NAMED_ANYWHERE_FN)).toEqual([IN_FLIGHT_ROWS_FN, NAMED_ANYWHERE_FN])
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith(IN_FLIGHT_ROWS_FN, { p_needles: [JOB] })
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalledWith(NAMED_ANYWHERE_FN, { p_tokens: [`${JOB}.mp4`, `${JOB}.png`] })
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

  it("two files of a job whose names are equal are one name: a place naming one keeps both", async () => {
    h.named = new Set([`${JOB}.png`])
    const kept = await deliverablesStillInUse([file(THUMB), file(`images/${JOB}.png`)])
    expect(kept.size).toBe(2)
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

  it.each(["library", "hold", "relay", "in-flight", "named"] as const)("a %s lookup that fails throws: the caller keeps every file", async (which) => {
    h.failing = which
    await expect(deliverablesStillInUse([file(PREVIEW)])).rejects.toThrow()
  })

  it("a lookup the statement timeout cancels throws like any failure, not as a missing lookup: the caller keeps every file", async () => {
    h.failing = "named-timeout"
    const err = await deliverablesStillInUse([file(PREVIEW)]).then(() => null, (e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(DeliverableLookupUnavailableError)
  })

  it("a lookup the database does not have yet throws one the caller can tell apart", async () => {
    h.failing = "named-missing"
    await expect(deliverablesStillInUse([file(PREVIEW)])).rejects.toBeInstanceOf(DeliverableLookupUnavailableError)
  })

  it("asks about every name a video-editor project could hold through the one lookup: no owner rule, no table read here", async () => {
    const { supabase } = await import("../supabase.js")
    await deliverablesStillInUse([file(PREVIEW)])
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })
})

describe("the in-flight lookup and the settled probes are exact complements", () => {
  it("the lookup migration writes out IN_FLIGHT_JOB_STATUSES and ACTIVE_EXECUTION_STATUSES, and its jobs and runs probes leave out exactly those", async () => {
    const { readFileSync, readdirSync } = await import("node:fs")
    const { IN_FLIGHT_JOB_STATUSES } = await import("../job-status.js")
    const { ACTIVE_EXECUTION_STATUSES } = await import("../request-helpers.js")
    const dir = new URL("../../../../supabase/migrations/", import.meta.url)
    /** The one migration whose name ends in `suffix` (found by name, so a renumbering keeps the test). */
    const read = (suffix: string) => {
      const found = readdirSync(dir).filter((name) => /^\d+_/.test(name) && name.endsWith(suffix))
      expect(found, suffix).toHaveLength(1)
      return readFileSync(new URL(found[0]!, dir), "utf8")
    }
    const statuses = (text: string) => [...text.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort()
    const lookup = read("_file_tokens_named_anywhere.sql")
    const inFlight = lookup.slice(lookup.indexOf(`FUNCTION public.${IN_FLIGHT_ROWS_FN}(`))
    expect(statuses(/j\.status IN \(([^)]*)\)/.exec(inFlight)![1]!)).toEqual([...IN_FLIGHT_JOB_STATUSES].sort())
    const runs = [...inFlight.matchAll(/we\.status (?:IN \(([^)]*)\)|= ('[a-z_]+'))/g)].flatMap((m) => statuses(m[1] ?? m[2]!))
    expect(runs.sort()).toEqual([...ACTIVE_EXECUTION_STATUSES].sort())
    // The lookup's settled conditions state the complements: the predicates the
    // deferred jobs and runs indexes are built with, so the planner matches them.
    const named = lookup.slice(lookup.indexOf(`FUNCTION public.${NAMED_ANYWHERE_FN}(`), lookup.indexOf(`FUNCTION public.${IN_FLIGHT_ROWS_FN}(`))
    expect(statuses(/j\.status NOT IN \(([^)]*)\)/.exec(named)![1]!)).toEqual([...IN_FLIGHT_JOB_STATUSES].sort())
    expect(statuses(/we\.status NOT IN \(([^)]*)\)/.exec(named)![1]!)).toEqual([...ACTIVE_EXECUTION_STATUSES].sort())
    // Those two index migrations are deferred (decided 2026-11-29): they build nothing.
    const statementsOf = (text: string) => text.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n").trim()
    expect(statementsOf(read("_jobs_named_file_tokens_index.sql"))).toBe("SELECT 1;")
    expect(statementsOf(read("_workflow_executions_named_file_tokens_index.sql"))).toBe("SELECT 1;")
  })
})

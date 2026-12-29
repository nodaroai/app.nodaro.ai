// @test-watches supabase/migrations/736_job_delete_answers_recorded_files.sql supabase/migrations/799_job_delete_answers_deliverables.sql supabase/migrations/999020_model3d_library_assets.sql
/**
 * A job deleted for good: the files its server-only record held, and the
 * files its output names, are removed unless something still uses them
 * (decided 2026-11-23, lib/deleted-job-files.ts). The delete function's
 * answer is taken as migrations 736 and 799 give it; the storage funnel
 * (lib/storage-delete.ts) is the real one, over a fake bucket, so a delete
 * storage does not confirm is seen going to the retry pass.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const h = vi.hoisted(() => ({
  /** Library rows: any user's, keyed by what they name. */
  assets: [] as Array<{ id: string; r2_key: string; job_id: string | null }>,
  /** Urls another job's output names. */
  linked: new Set<string>(),
  /** Strings an in-flight job's input carries (a job id, a key). */
  inFlight: new Set<string>(),
  /** Job ids an unfinished job or a running run names (`file_names_kept`'s in-flight step). */
  inFlightRows: new Set<string>(),
  /** File names a settled row of some place names (`file_names_kept`'s last step). */
  namedTokens: new Set<string>(),
  /** Every name not in flight is answered `names-unread` (a row whose file names are not read yet that the lookup cannot read). */
  namesUnread: false,
  /** Rows whose file names are not read yet (`file_names_unread_load`). */
  unread: 0,
  /** What each key was charged when stored (`storageChargeOf`). */
  charges: new Map<string, number>(),
  /** Keys held as evidence. */
  held: new Set<string>(),
  /** Keys our relay target made. */
  relay: new Set<string>(),
  /** Keys the bucket fails to delete. */
  bucketFails: new Set<string>(),
  /** Which lookup fails. */
  failing: null as null | "library" | "linked" | "in-flight" | "hold" | "relay" | "kept",
  skip: false,
  bucket: [] as string[][],
  retries: [] as Array<Record<string, unknown>>,
  /** Records on the retry list written by a delete's deferral (lib/deleted-job-file-deferral.ts). */
  deferred: [] as Array<Record<string, unknown>>,
  /** The deferral's write calls (each with `ignoreDuplicates`). */
  deferralWrites: 0,
  /** Each clear of the deferral's records: its keys and the two filters it named. */
  clears: [] as Array<{ keys: string[]; filters: Record<string, string> }>,
  /** The database has migration 863's `give_back_to`. */
  ownerColumn: true,
  /** The deferral's write fails with this. */
  deferralError: null as null | { code: string; message: string },
  usage: [] as Array<[string, number]>,
  rpcCalls: [] as Array<[string, Record<string, unknown>]>,
}))

vi.mock("../supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      h.rpcCalls.push([fn, args])
      if (fn === "urls_linked_by_jobs_since") {
        if (h.failing === "linked") return { data: null, error: { message: "down" } }
        return { data: (args.p_urls as string[]).filter((u) => h.linked.has(u)), error: null }
      }
      if (fn === "in_flight_job_inputs_naming") {
        if (h.failing === "in-flight") return { data: null, error: { message: "down" } }
        return { data: (args.p_needles as string[]).filter((n) => h.inFlight.has(n)), error: null }
      }
      if (fn === "file_names_unread_load") {
        return { data: [{ unread: h.unread, unread_stored_bytes: 0, too_large: 0 }], error: null }
      }
      if (fn === "file_names_kept") {
        // As migration 886 asks: in flight by the name's job id (its first 36 characters), then any place naming it.
        if (h.failing === "kept") return { data: null, error: { message: "down" } }
        const tokens = args.p_tokens as string[]
        return {
          data: tokens.flatMap((token) =>
            h.inFlightRows.has(token.slice(0, 36)) ? [{ token, kept_because: "in-flight" }]
            : h.namesUnread ? [{ token, kept_because: "names-unread" }]
            : h.namedTokens.has(token) ? [{ token, kept_because: "named-elsewhere" }]
            : []),
          error: null,
        }
      }
      if (fn === "increment_storage") {
        h.usage.push([String(args.p_user_id), Number(args.p_bytes)])
        return { data: null, error: null }
      }
      return { data: null, error: { message: `unexpected ${fn}` } }
    }),
    from: vi.fn((table: string) => {
      if (table === "assets") {
        return {
          select: () => ({
            in: async (_col: string, keys: string[]) =>
              h.failing === "library"
                ? { data: null, error: { message: "down" } }
                : { data: h.assets.filter((a) => keys.includes(a.r2_key)), error: null },
          }),
        }
      }
      if (table === "storage_delete_retries") {
        return {
          // The funnel's failure record (awaited as it is), or the deferral's (with `.select`, new keys only).
          upsert: (rows: Array<Record<string, unknown>>, opts?: { ignoreDuplicates?: boolean }) => {
            if (opts?.ignoreDuplicates) h.deferralWrites++
            const refused = !h.ownerColumn && rows.some((r) => "give_back_to" in r)
              ? { code: "PGRST204", message: "Could not find the 'give_back_to' column of 'storage_delete_retries' in the schema cache" }
              : opts?.ignoreDuplicates ? h.deferralError : null
            if (refused) {
              const failed = Promise.resolve({ data: null, error: refused })
              return Object.assign(failed, { select: async () => ({ data: null, error: refused }) })
            }
            const fresh = opts?.ignoreDuplicates ? rows.filter((r) => !h.deferred.some((d) => d.r2_key === r.r2_key)) : rows
            if (opts?.ignoreDuplicates) h.deferred.push(...fresh)
            else {
              h.retries.push(...rows)
              // A re-record moves an existing record's moment, keeping the rest.
              for (const r of rows) {
                const d = h.deferred.find((x) => x.r2_key === r.r2_key)
                if (d) Object.assign(d, r)
              }
            }
            const done = Promise.resolve({ error: null })
            return Object.assign(done, { select: async () => ({ data: fresh.map((r) => ({ r2_key: r.r2_key })), error: null }) })
          },
          delete: () => ({
            in: (_col: string, keys: string[]) => ({
              // Two filters, each on the column it names, as the database applies them.
              eq: (first: string, firstValue: string) => ({
                eq: async (second: string, secondValue: string) => {
                  h.clears.push({ keys, filters: { [first]: firstValue, [second]: secondValue } })
                  h.deferred = h.deferred.filter((d) => !(keys.includes(String(d.r2_key)) && d[first] === firstValue && d[second] === secondValue))
                  return { error: null }
                },
              }),
            }),
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    }),
  },
}))
vi.mock("../storage.js", () => ({
  batchDeleteFromR2: vi.fn(async (keys: string[]) => {
    h.bucket.push(keys)
    const notDeleted = keys.filter((k) => h.bucketFails.has(k))
    return { deleted: keys.length - notDeleted.length, errors: notDeleted.length, notDeleted, kept: [] }
  }),
  deleteFromR2: vi.fn(),
  storageChargeOf: vi.fn(async (key: string) => ({ bytes: h.charges.get(key) ?? 0, uncounted: false })),
}))
vi.mock("../legal-hold.js", () => ({
  heldAmong: vi.fn(async (keys: string[]) => {
    if (h.failing === "hold") throw new Error("the hold could not be read")
    return new Set(keys.filter((k) => h.held.has(k)))
  }),
}))
vi.mock("../asset-delete.js", () => ({
  relayOwnedKeysStrict: vi.fn(async (keys: string[]) => {
    if (h.failing === "relay") throw new Error("relay provenance could not be read")
    return new Set(keys.filter((k) => h.relay.has(k)))
  }),
}))
vi.mock("../relay-possible.js", () => ({ relayPossible: () => false }))
vi.mock("../storage-deletes-setting.js", () => ({ storageDeletesSkipped: () => h.skip }))
vi.mock("../../utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn(async (uid: string, delta: number) => { h.usage.push([uid, delta]) }),
}))
vi.mock("../config.js", async (orig) => {
  const real = await orig<{ config: Record<string, unknown> }>()
  // The removal of a deleted job's result files is on here (a deployment that
  // never set DELETED_JOB_FILE_REMOVAL has it off: the tests of that say so).
  return { ...real, config: { ...real.config, R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "media.test", DELETED_JOB_FILE_REMOVAL: "on" } }
})

import { config } from "../config.js"

import type { DeferralWrite } from "../deleted-job-file-deferral.js"
import { UNCHECKED_FAILED_AT } from "../storage-delete.js"
import {
  _resetRecordedFilesReportForTests,
  deferDeletedJobFiles,
  deliverablesOf,
  recordedFilesOf,
  removableRecordedKeys,
  removeDeletedJobsFiles,
} from "../deleted-job-files.js"

const JOB = "11111111-2222-4333-8444-555555555555"
const OTHER = "99999999-2222-4333-8444-555555555555"
const ORIGINAL = `videos/${JOB}-master.mov`
const RAW = `videos/${JOB}-raw-abc.mov`
const PREVIEW = `videos/${JOB}.mp4`
const CDN = "https://cdn.test"

/** A delete's answer for one job: its record held `recorded`, its output names `named`. */
function answerFor(recorded: string[], named: string[] = [`${CDN}/${PREVIEW}`], jobId = JOB) {
  return { deleted: true, baseUrls: [], storedBytesByOwner: {}, recordedFilesByJob: { [jobId]: { recorded, named } } }
}

const remove = (answer: unknown) => removeDeletedJobsFiles(answer)

beforeEach(() => {
  h.assets = []
  h.linked = new Set()
  h.inFlight = new Set()
  h.inFlightRows = new Set()
  h.namedTokens = new Set()
  h.namesUnread = false
  h.unread = 0
  h.charges = new Map()
  h.held = new Set()
  h.relay = new Set()
  h.bucketFails = new Set()
  h.failing = null
  h.skip = false
  h.bucket = []
  h.retries = []
  h.deferred = []
  h.deferralWrites = 0
  h.clears = []
  h.ownerColumn = true
  h.deferralError = null
  h.usage = []
  h.rpcCalls = []
  ;(config as Record<string, unknown>).DELETED_JOB_FILE_REMOVAL = "on"
  _resetRecordedFilesReportForTests()
})

describe("what a delete answered", () => {
  it("an answer without the field (migration 736 not applied) is undefined: nothing is removed, and it is said once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      expect(recordedFilesOf({ deleted: true, baseUrls: [] })).toBeUndefined()
      await remove({ deleted: true, baseUrls: [] })
      await remove({ deleted: true, baseUrls: [] })
      expect(h.bucket).toEqual([])
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("migration 736 not applied"))).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it("keeps only the job's own files: a key outside its key family, or a malformed job id, is never a candidate", () => {
    const jobs = recordedFilesOf({
      recordedFilesByJob: {
        [JOB]: { recorded: [ORIGINAL, `videos/${OTHER}-master.mov`, "uploads/videos/x.mov"], named: [`${CDN}/${PREVIEW}`, `${CDN}/images/${OTHER}.png`] },
        "not-a-job": { recorded: ["videos/not-a-job-master.mov"], named: [] },
      },
    })!
    expect(jobs).toHaveLength(1)
    expect(jobs[0]!.recorded).toEqual([ORIGINAL])
    expect(jobs[0]!.namedKeys).toEqual([PREVIEW])
  })

  it("an original the job delivered as its result (its output names it) is not removable", () => {
    const [job] = recordedFilesOf(answerFor([ORIGINAL, RAW], [`${CDN}/${ORIGINAL}`]))!
    expect(removableRecordedKeys(job!)).toEqual([RAW])
  })
})

describe("removed when nothing uses it", () => {
  it("removes a deleted job's kept original and raw clip, and gives nothing back", async () => {
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[ORIGINAL, RAW]])
    expect([...outcome.removed].sort()).toEqual([ORIGINAL, RAW].sort())
    expect(h.usage).toEqual([])
    expect(h.rpcCalls.some(([fn]) => fn === "increment_storage")).toBe(false)
  })

  it("asks in-flight inputs before other jobs' outputs (a completion writes both at once)", async () => {
    await remove(answerFor([ORIGINAL]))
    const order = h.rpcCalls.map(([fn]) => fn).filter((fn) => fn === "in_flight_job_inputs_naming" || fn === "urls_linked_by_jobs_since")
    expect(order).toEqual(["in_flight_job_inputs_naming", "urls_linked_by_jobs_since"])
  })

  it("asks other jobs' outputs at every address the file is served at, and in-flight inputs by the job's id", async () => {
    await remove(answerFor([ORIGINAL]))
    const linkedCall = h.rpcCalls.find(([fn]) => fn === "urls_linked_by_jobs_since")!
    expect(linkedCall[1].p_urls).toEqual([`${CDN}/${ORIGINAL}`, `https://media.test/${ORIGINAL}`])
    const inFlightCall = h.rpcCalls.find(([fn]) => fn === "in_flight_job_inputs_naming")!
    expect(inFlightCall[1].p_needles).toEqual([JOB])
  })
})

describe("kept whenever anything may still use it", () => {
  it("a Library item of the job's preview keeps the original beside it (it goes with that item), never its raw clip", async () => {
    h.assets = [{ id: "a1", r2_key: PREVIEW, job_id: null }]
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[RAW]])
    expect(outcome.kept.get(ORIGINAL)).toBe("library")
    expect(outcome.removed).toEqual([RAW])
  })

  it("a Library row naming a raw clip itself keeps that clip", async () => {
    h.assets = [{ id: "a3", r2_key: RAW, job_id: null }]
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[ORIGINAL]])
    expect(outcome.kept.get(RAW)).toBe("library")
  })

  it("a Library item naming the preview keeps the original even when the output no longer names the preview", async () => {
    h.assets = [{ id: "a1", r2_key: PREVIEW, job_id: null }]
    await remove(answerFor([ORIGINAL], []))
    expect(h.bucket).toEqual([])
  })

  it("another user's Library item naming the original itself keeps it", async () => {
    h.assets = [{ id: "a2", r2_key: ORIGINAL, job_id: OTHER }]
    const outcome = await remove(answerFor([ORIGINAL]))
    expect(h.bucket).toEqual([])
    expect(outcome.kept.get(ORIGINAL)).toBe("library")
  })

  it("another job's output naming the file keeps it, under the fallback host too", async () => {
    h.linked = new Set([`https://media.test/${ORIGINAL}`])
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[RAW]])
    expect(outcome.kept.get(ORIGINAL)).toBe("job-output")
  })

  it("an in-flight job whose input names the deleted job (its file, its result, or the job as a source) keeps all its recorded files", async () => {
    h.inFlight = new Set([JOB])
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([])
    expect(outcome.kept.get(ORIGINAL)).toBe("in-flight-input")
    expect(outcome.kept.get(RAW)).toBe("in-flight-input")
  })

  it("another job's in-flight input keeps only its own job's files", async () => {
    const otherOriginal = `videos/${OTHER}-master.mov`
    h.inFlight = new Set([OTHER])
    const answer = { recordedFilesByJob: { [JOB]: { recorded: [ORIGINAL], named: [] }, [OTHER]: { recorded: [otherOriginal], named: [] } } }
    const outcome = await remove(answer)
    expect(h.bucket).toEqual([[ORIGINAL]])
    expect(outcome.kept.get(otherOriginal)).toBe("in-flight-input")
  })

  it("a file held as evidence is kept", async () => {
    h.held = new Set([ORIGINAL])
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[RAW]])
    expect(outcome.kept.get(ORIGINAL)).toBe("held")
  })

  it("a file our relay target made is kept", async () => {
    h.relay = new Set([RAW])
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([[ORIGINAL]])
    expect(outcome.kept.get(RAW)).toBe("relay")
  })

  it("a deployment that deletes nothing keeps everything and asks nothing", async () => {
    h.skip = true
    const outcome = await remove(answerFor([ORIGINAL, RAW]))
    expect(h.bucket).toEqual([])
    expect(h.rpcCalls).toEqual([])
    expect(outcome.kept.get(ORIGINAL)).toBe("storage-deletes-off")
  })

  it.each(["library", "linked", "in-flight", "hold", "relay"] as const)("a %s lookup that fails keeps every file and never throws", async (which) => {
    h.failing = which
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(answerFor([ORIGINAL, RAW]))
      expect(h.bucket).toEqual([])
      expect(outcome.removed).toEqual([])
      expect(outcome.kept.get(ORIGINAL)).toBe("unchecked")
    } finally {
      warn.mockRestore()
    }
  })
})

describe("a delete storage does not confirm", () => {
  it("is recorded for the retry pass as a job-delete, with its job, and the call still answers", async () => {
    h.bucketFails = new Set([ORIGINAL])
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(answerFor([ORIGINAL, RAW]))
      expect(outcome.failed).toEqual([ORIGINAL])
      expect(outcome.removed).toEqual([RAW])
      expect(h.retries).toEqual([expect.objectContaining({ r2_key: ORIGINAL, source: "job-delete", job_id: JOB, url: `${CDN}/${ORIGINAL}` })])
    } finally {
      warn.mockRestore()
    }
  })

  it("a delete that throws records every file for the retry pass and never throws", async () => {
    const { batchDeleteFromR2 } = await import("../storage.js")
    vi.mocked(batchDeleteFromR2).mockRejectedValueOnce(new Error("storage down"))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(answerFor([ORIGINAL, RAW]))
      expect([...outcome.failed].sort()).toEqual([ORIGINAL, RAW].sort())
      expect(h.retries.map((r) => [r.r2_key, r.source]).sort()).toEqual([[ORIGINAL, "job-delete"], [RAW, "job-delete"]].sort())
    } finally {
      warn.mockRestore()
    }
  })
})

const OWNER = "aaaaaaaa-2222-4333-8444-555555555555"
const THUMB = `thumbnails/${JOB}.png`

/** A delete's answer as migration 799 gives it: the job's record and its own files' urls. */
function answerWithDeliverables(files: string[], recorded: string[] = [], named: string[] = files, jobId = JOB) {
  return {
    deleted: true,
    baseUrls: [],
    storedBytesByOwner: {},
    recordedFilesByJob: recorded.length > 0 ? { [jobId]: { recorded, named } } : {},
    deliverablesByJob: { [jobId]: { owner: OWNER, files } },
  }
}

describe("a deleted job's deliverables (migration 799)", () => {
  it("reads each url to the key it names, keeping only the job's own canonical keys", () => {
    const [job] = deliverablesOf({
      deliverablesByJob: {
        [JOB]: {
          owner: OWNER,
          files: [
            `${CDN}/${PREVIEW}?v=2`,
            `https://media.test/${THUMB}`,
            `${CDN}/cdn-cgi/image/width=200/images/${JOB}-v1.png`,
            `${CDN}/images/${OTHER}.png`,
            "https://elsewhere.test/videos/" + JOB + ".mp4",
            `${CDN}/videos/${JOB}%2F..%2Fx.mp4`,
          ],
        },
        "not-a-job": { owner: OWNER, files: [`${CDN}/videos/not-a-job.mp4`] },
      },
    })!
    expect([...job!.keys].sort()).toEqual([PREVIEW, THUMB, `images/${JOB}-v1.png`].sort())
    expect(job!.owner).toBe(OWNER)
    expect(deliverablesOf({ deliverablesByJob: { [JOB]: { owner: OWNER, files: [] } } })).toHaveLength(1)
    expect(deliverablesOf({ recordedFilesByJob: {} })).toBeUndefined()
  })

  it("removes a preview and a thumbnail nothing names, gives nothing back, and records a failure as a job-delete", async () => {
    h.bucketFails = new Set([THUMB])
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`, `${CDN}/${THUMB}`]))
      expect(outcome.removed).toEqual([PREVIEW])
      expect(outcome.failed).toEqual([THUMB])
      expect(h.retries).toEqual([expect.objectContaining({ r2_key: THUMB, source: "job-delete", job_id: JOB })])
      expect(h.usage).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it("keeps a deliverable something still names: a place (a video-editor project among them), an unfinished job, a Library row", async () => {
    h.namedTokens = new Set([`${JOB}.png`])
    let outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`, `${CDN}/${THUMB}`]))
    expect(outcome.kept.get(THUMB)).toBe("named-elsewhere")
    expect(outcome.removed).toEqual([PREVIEW])

    h.namedTokens = new Set()
    h.inFlightRows = new Set([JOB])
    h.bucket = []
    outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`]))
    expect(outcome.kept.get(PREVIEW)).toBe("in-flight")
    expect(h.bucket).toEqual([])

    h.inFlightRows = new Set()
    h.assets = [{ id: "a1", r2_key: PREVIEW, job_id: null }]
    outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`]))
    expect(outcome.kept.get(PREVIEW)).toBe("library")
  })

  it("an original the job delivered as its result is a deliverable: removed when nothing names it", async () => {
    const outcome = await remove(answerWithDeliverables([`${CDN}/${ORIGINAL}`], [ORIGINAL, RAW], [`${CDN}/${ORIGINAL}`]))
    expect([...outcome.removed].sort()).toEqual([ORIGINAL, RAW].sort())
    expect(outcome.kept.size).toBe(0)
  })

  it("a recorded file that is not delivered keeps 736's rules: a node state naming it does not keep it", async () => {
    h.namedTokens = new Set([`${JOB}-master.mov`])
    const outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`], [ORIGINAL], [`${CDN}/${PREVIEW}`]))
    expect(outcome.removed).toContain(ORIGINAL)
    expect(outcome.removed).toContain(PREVIEW)
  })

  it("a deliverable lookup that fails keeps every file, the recorded ones too, and never throws", async () => {
    h.failing = "kept"
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(answerWithDeliverables([`${CDN}/${PREVIEW}`], [RAW], [`${CDN}/${PREVIEW}`]))
      expect(h.bucket).toEqual([])
      expect(outcome.kept.get(PREVIEW)).toBe("unchecked")
      expect(outcome.kept.get(RAW)).toBe("unchecked")
    } finally {
      warn.mockRestore()
    }
  })

  it("gives back, once per owner, what a removed deliverable no Library row or record carries was charged", async () => {
    h.charges = new Map([[PREVIEW, 5000], [THUMB, 300]])
    const answer = {
      ...answerWithDeliverables([`${CDN}/${PREVIEW}`, `${CDN}/${THUMB}`]),
      deliverablesByJob: { [JOB]: { owner: OWNER, files: [`${CDN}/${PREVIEW}`, `${CDN}/${THUMB}`], filing: { completed: true, child: false, cleaned: false, output: { videoUrl: `${CDN}/${PREVIEW}` } } } },
    }
    const outcome = await remove(answer)
    expect([...outcome.givenBack]).toEqual([[OWNER, 300]])
    expect(h.usage).toEqual([[OWNER, -300]])
  })

  it("gives nothing back without filing facts, for a cleaned job, for a kept file, or for a recorded one", async () => {
    h.charges = new Map([[PREVIEW, 5000], [THUMB, 300], [ORIGINAL, 9000]])
    const filing = (extra: Record<string, unknown> = {}) => ({ completed: true, child: false, cleaned: false, output: {}, ...extra })
    const run = (entry: Record<string, unknown>, recorded: string[] = []) =>
      remove({ ...answerWithDeliverables([], recorded, [`${CDN}/${PREVIEW}`]), deliverablesByJob: { [JOB]: { owner: OWNER, files: [`${CDN}/${THUMB}`, `${CDN}/${ORIGINAL}`], ...entry } } })
    expect((await run({})).givenBack.size).toBe(0)
    expect((await run({ filing: filing({ cleaned: true }) })).givenBack.size).toBe(0)
    h.namedTokens = new Set([`${JOB}.png`])
    let outcome = await run({ filing: filing() }, [ORIGINAL])
    expect(outcome.kept.get(THUMB)).toBe("named-elsewhere")
    // The original is the record's: its bytes came back with the delete, never here.
    expect(outcome.removed).toContain(ORIGINAL)
    expect(outcome.givenBack.size).toBe(0)
    h.namedTokens = new Set()
    outcome = await run({ filing: filing(), owner: "not-a-uuid" })
    expect(outcome.givenBack.size).toBe(0)
    expect(h.usage).toEqual([])
  })

  it("the delete answers exactly the output fields the Library filing reads (migration 999020 holds the list)", async () => {
    const { readFileSync } = await import("node:fs")
    const { LIBRARY_FILING_OUTPUT_FIELDS } = await import("../library-filing.js")
    const sql = readFileSync(new URL("../../../../supabase/migrations/999020_model3d_library_assets.sql", import.meta.url), "utf8")
    const list = /WHERE e\.key IN \(([^)]*)\)/.exec(sql)?.[1]
    expect(list).toBeDefined()
    expect([...list!.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]).sort()).toEqual([...LIBRARY_FILING_OUTPUT_FIELDS].sort())
  })

  it("an answer without deliverables (migration 799 not applied) removes only the recorded files, and says so once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await remove(answerFor([ORIGINAL]))
      await remove(answerFor([ORIGINAL]))
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("migration 799 not applied"))).toHaveLength(1)
      expect(h.rpcCalls.some(([fn]) => fn === "file_names_kept" || fn === "file_names_unread_load")).toBe(false)
    } finally {
      warn.mockRestore()
    }
  })
})

describe("with the removal of result files switched off (DELETED_JOB_FILE_REMOVAL, off unless set)", () => {
  const switchOff = (mode: "off" | undefined = "off") => { (config as Record<string, unknown>).DELETED_JOB_FILE_REMOVAL = mode }
  /** A job with a kept original and a raw clip beside its preview and thumbnail, all answered (migration 799 applied). */
  const full = () => ({
    deleted: true,
    baseUrls: [],
    storedBytesByOwner: {},
    recordedFilesByJob: { [JOB]: { recorded: [ORIGINAL, RAW], named: [`${CDN}/${PREVIEW}`] } },
    deliverablesByJob: { [JOB]: { owner: OWNER, files: [`${CDN}/${PREVIEW}`, `${CDN}/${THUMB}`], filing: { completed: true, child: false, cleaned: false, output: { videoUrl: `${CDN}/${PREVIEW}` } } } },
  })

  it.each([["off" as const], [undefined]])("%s: only the recorded files go; the preview and the thumbnail are never asked about, sized, deleted or given back", async (mode) => {
    switchOff(mode)
    h.charges = new Map([[PREVIEW, 5000], [THUMB, 300]])
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(full())
      expect([...outcome.removed].sort()).toEqual([ORIGINAL, RAW].sort())
      expect(h.bucket.flat().sort()).toEqual([ORIGINAL, RAW].sort())
      expect([...outcome.kept]).toEqual([])
      expect([...outcome.givenBack]).toEqual([])
      expect(h.usage).toEqual([])
      // The deliverable check's lookups are never made.
      expect(h.rpcCalls.some(([fn]) => fn === "file_names_kept" || fn === "file_names_unread_load")).toBe(false)
      // Nor is the database reported as one that lacks the answer.
      expect(warn.mock.calls.filter((c) => String(c[0]).includes("migration 799"))).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it("is the removal of a delete that answered no deliverables: the same files go, the same stay", async () => {
    const { deliverablesByJob: _none, ...before799 } = full()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const asBefore = await remove(before799)
      const sentBefore = h.bucket.flat().sort()
      h.bucket = []
      switchOff()
      const off = await remove(full())
      expect({ removed: [...off.removed].sort(), kept: [...off.kept], failed: off.failed, givenBack: [...off.givenBack] })
        .toEqual({ removed: [...asBefore.removed].sort(), kept: [...asBefore.kept], failed: asBefore.failed, givenBack: [...asBefore.givenBack] })
      expect(h.bucket.flat().sort()).toEqual(sentBefore)
    } finally {
      warn.mockRestore()
    }
  })

  it("an original the job delivered as its result stays, as it did before deliverables were removed", async () => {
    switchOff()
    const outcome = await remove({
      deleted: true,
      baseUrls: [],
      storedBytesByOwner: {},
      recordedFilesByJob: { [JOB]: { recorded: [ORIGINAL], named: [`${CDN}/${ORIGINAL}`] } },
      deliverablesByJob: { [JOB]: { owner: OWNER, files: [`${CDN}/${ORIGINAL}`] } },
    })
    expect([...outcome.kept]).toEqual([[ORIGINAL, "delivered"]])
    expect(h.bucket).toEqual([])
  })

  it("the recorded files keep their own rules: a Library item of the preview keeps the original, never the raw clip", async () => {
    switchOff()
    h.assets = [{ id: "a1", r2_key: PREVIEW, job_id: null }]
    const outcome = await remove(full())
    expect(outcome.kept.get(ORIGINAL)).toBe("library")
    expect(outcome.removed).toEqual([RAW])
  })

  it.each([["off" as const], [undefined]])("%s: nothing is written on the retry list ahead of the check, not for a recorded file either", async (mode) => {
    switchOff(mode)
    expect(await deferDeletedJobFiles(full())).toEqual({ status: "none" })
    expect(h.deferralWrites).toBe(0)
    expect(h.deferred).toEqual([])
  })

  it("a recorded file whose delete storage does not confirm is recorded after its check, as a job-delete", async () => {
    switchOff()
    h.bucketFails = new Set([RAW])
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await remove(full())
      expect(outcome.failed).toEqual([RAW])
      expect(h.retries).toEqual([expect.objectContaining({ r2_key: RAW, source: "job-delete", job_id: JOB })])
      expect(h.deferred).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it("on: the same answer takes the preview and the thumbnail too", async () => {
    const outcome = await remove(full())
    expect([...outcome.removed].sort()).toEqual([ORIGINAL, PREVIEW, RAW, THUMB].sort())
  })
})

describe("a delete's files on the retry list first (durable), then removed", () => {
  const OWNER2 = "aaaaaaaa-2222-4333-8444-555555555555"
  const THUMB2 = `thumbnails/${JOB}.png`
  const answer = () => ({
    deleted: true,
    baseUrls: [],
    storedBytesByOwner: {},
    recordedFilesByJob: { [JOB]: { recorded: [RAW], named: [`${CDN}/${PREVIEW}`] } },
    deliverablesByJob: { [JOB]: { owner: OWNER2, files: [`${CDN}/${PREVIEW}`, `${CDN}/${THUMB2}`], filing: { completed: true, child: false, cleaned: false, output: { videoUrl: `${CDN}/${PREVIEW}` } } } },
  })

  /** The deferral a write put on the list (it must have). */
  const writtenOf = (write: DeferralWrite) => {
    if (write.status !== "written") throw new Error(`the deferral was not written: ${write.status}`)
    return write.deferral
  }

  it("writes every file to remove, with whose storage gets a deliverable's charge back, and leaves them a day before the retry pass", async () => {
    const deferral = writtenOf(await deferDeletedJobFiles(answer()))
    expect([...deferral.keys].sort()).toEqual([PREVIEW, RAW, THUMB2].sort())
    // One upsert for them all.
    expect(h.deferralWrites).toBe(1)
    const byKey = new Map(h.deferred.map((d) => [d.r2_key, d]))
    // No failure moment (written before the check): the record's own moment is `created_at`.
    expect(byKey.get(THUMB2)).toMatchObject({ source: "job-delete", job_id: JOB, give_back_to: OWNER2, last_attempt_at: deferral.stamp, created_at: deferral.stamp, failed_at: UNCHECKED_FAILED_AT })
    expect(UNCHECKED_FAILED_AT).toBe("1970-01-01T00:00:00.000Z")
    expect(h.deferred.every((d) => d.failed_at === UNCHECKED_FAILED_AT && d.created_at === deferral.stamp)).toBe(true)
    // The preview the Library filed, and the raw clip (its bytes came back with the delete): nothing to give back.
    expect(byKey.get(PREVIEW)).toMatchObject({ give_back_to: null })
    expect(byKey.get(RAW)).toMatchObject({ give_back_to: null })
  })

  it("a removal that ends takes off what it removed or kept; a failed delete stays, and its charge is the retry pass's to give back", async () => {
    h.charges = new Map([[THUMB2, 300], [PREVIEW, 5000]])
    h.namedTokens = new Set([`${JOB}.mp4`])
    h.bucketFails = new Set([THUMB2])
    const deferral = await deferDeletedJobFiles(answer())
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await removeDeletedJobsFiles(answer(), { deferral })
      expect(outcome.kept.get(PREVIEW)).toBe("named-elsewhere")
      expect(outcome.removed).toEqual([RAW])
      expect(outcome.failed).toEqual([THUMB2])
      // Nothing given back: the thumbnail is still there.
      expect(h.usage).toEqual([])
      // Only the failed one stays on the list, its charge's owner with it.
      expect(h.deferred.map((d) => [d.r2_key, d.give_back_to])).toEqual([[THUMB2, OWNER2]])
    } finally {
      warn.mockRestore()
    }
  })

  it.each([
    ["its lookup fails", () => { h.failing = "kept" }],
    // A deletion while the file names of many rows are still being read: it waits, never keeps for good.
    ["the file names of 501 rows are still being read", () => { h.unread = 501 }],
  ])("a removal that cannot check (%s) leaves every record for the retry pass, and gives nothing back", async (_label, arrange) => {
    arrange()
    const deferral = await deferDeletedJobFiles(answer())
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await removeDeletedJobsFiles(answer(), { deferral })
      expect(h.deferred).toHaveLength(3)
      expect(h.usage).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it("a file the lookup cannot clear while rows' file names are not read yet stays on the retry list (never kept for good); its count is logged", async () => {
    h.namesUnread = true
    const deferral = await deferDeletedJobFiles(answer())
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const outcome = await removeDeletedJobsFiles(answer(), { deferral })
      expect(outcome.kept.get(PREVIEW)).toBe("names-unread")
      expect(outcome.kept.get(THUMB2)).toBe("names-unread")
      // The raw clip (asked by the recorded files' rules) goes; the two waiting stay on the list for the retry pass.
      expect(outcome.removed).toEqual([RAW])
      expect(h.deferred.map((d) => d.r2_key).sort()).toEqual([PREVIEW, THUMB2].sort())
      expect(h.usage).toEqual([])
      const line = warn.mock.calls.find((c) => JSON.stringify(c).includes("not read yet"))
      expect(JSON.stringify(line)).toContain('"waiting":2')
      expect(JSON.stringify(line)).not.toContain(THUMB2)
    } finally {
      warn.mockRestore()
    }
  })

  it.each([
    ["this database keeps no retry list for them (no migration 863)", { status: "unsupported" } as const, /no retry list/],
    ["their records could not be written", { status: "none" } as const, /could not be put on the retry list/],
  ])("files waiting with no record on the retry list say why they stay in storage: %s", async (_label, deferral, said) => {
    h.namesUnread = true
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await removeDeletedJobsFiles(answer(), { deferral })
      const line = JSON.stringify(warn.mock.calls.find((c) => JSON.stringify(c).includes("not read yet")))
      expect(line).toMatch(/stay in storage/)
      expect(line).toMatch(said)
    } finally {
      warn.mockRestore()
    }
  })

  it("a removal that ends gives back what it removed and clears its records: the retry pass finds nothing to do", async () => {
    h.charges = new Map([[THUMB2, 300]])
    const deferral = await deferDeletedJobFiles(answer())
    const outcome = await removeDeletedJobsFiles(answer(), { deferral })
    expect([...outcome.givenBack]).toEqual([[OWNER2, 300]])
    expect(h.deferred).toEqual([])
  })

  it("a removal clears only its own records: unchecked still, and written at its moment", async () => {
    const deferral = writtenOf(await deferDeletedJobFiles(answer()))
    // The same keys, as three records that are not this deferral's any more.
    const others = [
      // A failed delete since wrote its own moment over the mark.
      { r2_key: RAW, source: "job-delete", failed_at: "2026-11-01T00:00:00.000Z", created_at: deferral.stamp },
      // Another delete's record of the key, written at another moment.
      { r2_key: THUMB2, source: "job-delete", failed_at: UNCHECKED_FAILED_AT, created_at: "2026-11-01T00:00:00.000Z" },
      // A record of another source that happens to share the moment.
      { r2_key: PREVIEW, source: "asset", failed_at: deferral.stamp, created_at: deferral.stamp },
    ]
    h.deferred = others.map((r) => ({ ...r }))
    await removeDeletedJobsFiles(answer(), { deferral: { status: "written", deferral } })
    expect(h.clears.length).toBeGreaterThan(0)
    for (const clear of h.clears) expect(clear.filters).toEqual({ failed_at: UNCHECKED_FAILED_AT, created_at: deferral.stamp })
    expect(h.deferred).toEqual(others)
  })

  it("a delete that fails after the check writes its own moment over the mark, and the removal leaves that record", async () => {
    h.bucketFails = new Set([THUMB2])
    const deferral = writtenOf(await deferDeletedJobFiles(answer()))
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await removeDeletedJobsFiles(answer(), { deferral: { status: "written", deferral } })
    } finally {
      warn.mockRestore()
    }
    expect(h.deferred.map((d) => d.r2_key)).toEqual([THUMB2])
    const left = h.deferred[0]!
    expect(left.failed_at).not.toBe(UNCHECKED_FAILED_AT)
    expect(Date.parse(String(left.failed_at))).toBeGreaterThanOrEqual(Date.parse(deferral.stamp))
    expect(left).toMatchObject({ created_at: deferral.stamp, give_back_to: OWNER2 })
  })

  it("a key already on the list keeps its record: the deferral never takes it over", async () => {
    h.deferred = [{ r2_key: THUMB2, source: "asset", failed_at: "2026-01-01T00:00:00.000Z" }]
    const deferral = await deferDeletedJobFiles(answer())
    expect(writtenOf(deferral).keys.has(THUMB2)).toBe(false)
    await removeDeletedJobsFiles(answer(), { deferral })
    expect(h.deferred.map((d) => d.r2_key)).toEqual([THUMB2])
  })

  it("a project's thousands of files go in one upsert per 1000", async () => {
    const many = Array.from({ length: 2300 }, (_, i) => `${CDN}/images/${JOB}-v${i}.png`)
    const deferral = writtenOf(await deferDeletedJobFiles({ ...answer(), deliverablesByJob: { [JOB]: { owner: OWNER2, files: many } } }))
    expect(h.deferralWrites).toBe(3)
    expect(deferral.keys.size).toBe(2300 + 1)
  })

  it("a deferral write that fails still lets the removal run: the files are removed and what it deleted is given back", async () => {
    h.deferralError = { code: "57014", message: "canceling statement due to statement timeout" }
    h.charges = new Map([[THUMB2, 300]])
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const deferral = await deferDeletedJobFiles(answer())
      expect(deferral).toEqual({ status: "none" })
      const outcome = await removeDeletedJobsFiles(answer(), { deferral })
      expect([...outcome.removed].sort()).toEqual([PREVIEW, RAW, THUMB2].sort())
      expect([...outcome.givenBack]).toEqual([[OWNER2, 300]])
      expect(h.deferred).toEqual([])
      expect(warn.mock.calls.some((c) => String(c[0]).includes("could not be put on the retry list"))).toBe(true)
    } finally {
      warn.mockRestore()
    }
  })

  describe("a database without migration 863 (give_back_to): as before the deferral existed", () => {
    // Staging and production share one database, and a release without this
    // code takes a job-delete record for one whose file was already checked:
    // a record written before the check must never reach it.
    it("writes no record at all, and never again without the column", async () => {
      h.ownerColumn = false
      expect(await deferDeletedJobFiles(answer())).toEqual({ status: "unsupported" })
      expect(h.deferralWrites).toBe(1)
      expect(h.deferred).toEqual([])
    })

    it("the removal still runs, and gives back a file whose delete failed at its first try (no retry pass gives it back there)", async () => {
      h.ownerColumn = false
      h.charges = new Map([[THUMB2, 300]])
      h.bucketFails = new Set([THUMB2])
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      try {
        const deferral = await deferDeletedJobFiles(answer())
        const outcome = await removeDeletedJobsFiles(answer(), { deferral })
        expect(outcome.failed).toEqual([THUMB2])
        expect([...outcome.givenBack]).toEqual([[OWNER2, 300]])
        // The funnel's own record, written without the column.
        expect(h.retries).toEqual([expect.objectContaining({ r2_key: THUMB2, source: "job-delete" })])
        expect(h.retries[0]).not.toHaveProperty("give_back_to")
        expect(h.deferred).toEqual([])
      } finally {
        warn.mockRestore()
      }
    })

    it("a delete that throws: every file left to the retry pass is given back at once, as before", async () => {
      h.ownerColumn = false
      h.charges = new Map([[THUMB2, 300]])
      const { batchDeleteFromR2 } = await import("../storage.js")
      vi.mocked(batchDeleteFromR2).mockRejectedValueOnce(new Error("storage down"))
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      try {
        const outcome = await removeDeletedJobsFiles(answer(), { deferral: await deferDeletedJobFiles(answer()) })
        expect([...outcome.failed].sort()).toEqual([PREVIEW, RAW, THUMB2].sort())
        expect([...outcome.givenBack]).toEqual([[OWNER2, 300]])
      } finally {
        warn.mockRestore()
      }
    })
  })
})

describe("the in-flight lookup reads the statuses this backend calls in flight", () => {
  it("migration 736 writes out exactly IN_FLIGHT_JOB_STATUSES (literal, so the status index serves a generic plan)", async () => {
    const { readFileSync } = await import("node:fs")
    const { IN_FLIGHT_JOB_STATUSES } = await import("../job-status.js")
    const { IN_FLIGHT_INPUTS_FN } = await import("../deleted-job-files.js")
    const sql = readFileSync(new URL("../../../../supabase/migrations/736_job_delete_answers_recorded_files.sql", import.meta.url), "utf8")
    const body = sql.slice(sql.indexOf(`FUNCTION public.${IN_FLIGHT_INPUTS_FN}(`))
    const literal = /j\.status IN \(([^)]*)\)/.exec(body)?.[1]
    expect(literal).toBeDefined()
    const statuses = [...literal!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect([...statuses].sort()).toEqual([...IN_FLIGHT_JOB_STATUSES].sort())
  })
})

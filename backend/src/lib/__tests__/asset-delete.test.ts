import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * The relay-owned-object delete rule (spec 2026-09-04-sai-local-development
 * §9.3, D18; invariants 9 and 10a).
 *
 * Two instances, one bucket: under the shared-bucket passthrough the object
 * behind a relayed job's row was created by the FAR end, whose own job row
 * still points at it and which cannot see ours. Both delete paths in this
 * codebase prove "no other referrer" against their OWN database, so without
 * this rule a near-end user deleting their generation destroys an object the
 * hosted instance still owns — silently, and for a job this instance never ran.
 */

vi.mock("../supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

const configMock = vi.hoisted(() => ({
  config: { R2_PUBLIC_URL: "https://r2.test.com", R2_SHARED_WITH_RELAY_TARGET: false },
}))
vi.mock("../config.js", () => configMock)

// A video preview's kept original (lib/video-original-keys.ts): none unless a pin stores one;
// `recorded` is what its job recorded it was charged (jobs.server_output, migration 695).
const originals = vi.hoisted(() => ({ present: new Map<string, number>(), recorded: {} as Record<string, number>, claimFails: false, headThrows: false }))
const USER_ID_FOR_CLAIMS = "00000000-0000-4000-8000-000000000001"
vi.mock("../job-server-output.js", async (orig) => ({
  ...(await orig<object>()),
  // The claim off the job's record (migration 695): each recorded key once.
  claimStoredObjects: vi.fn(async (_jobId: string, keys: string[]) => {
    if (originals.claimFails) return { ok: false, claimed: {} }
    const claimed: Record<string, number> = {}
    for (const k of keys) if (k in originals.recorded) { claimed[k] = originals.recorded[k]!; delete originals.recorded[k] }
    return { ok: true, ownerId: USER_ID_FOR_CLAIMS, claimed }
  }),
}))
vi.mock("../storage.js", () => ({
  deleteFromR2: vi.fn().mockResolvedValue(undefined),
  headR2Object: vi.fn(async (key: string) => {
    if (originals.headThrows) throw new Error("R2 HEAD 503")
    return originals.present.has(key) ? { exists: true, sizeBytes: originals.present.get(key) } : { exists: false }
  }),
}))

vi.mock("../../utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
}))

/**
 * THE ARMING GATE (lib/relay-possible.ts). Mocked rather than driven through
 * `R2_SHARED_WITH_RELAY_TARGET`, on purpose: that flag ALSO switches
 * `jobOutputReferrerPaths()` to the full path list, which would silently
 * rewrite the very query sequences this file's mainline pins assert. Default
 * ON — this file is the relay rule's own test; the pins flip it off.
 */
const relayGate = vi.hoisted(() => ({ on: true }))
vi.mock("../relay-possible.js", () => ({ relayPossible: () => relayGate.on }))

// The legal hold (lib/legal-hold.ts): a key kept as evidence of a complaint
// is not deleted, whoever asks. Empty by default; one pin fills it.
const hold = vi.hoisted(() => ({ keys: new Set<string>() }))
// Which urls a job made at or after a moment names (lib/job-output-references.ts, the index of migration 495).
const linked = vi.hoisted(() => ({ calls: [] as Array<{ url: string; since: Date }>, laterJobs: new Map<string, Date>() }))
vi.mock("../job-output-references.js", () => ({
  urlsLinkedByJobsSince: vi.fn(async (links: Array<{ url: string; since: Date }>) => {
    linked.calls.push(...links)
    return new Set(links.filter((l) => { const at = linked.laterJobs.get(l.url); return at !== undefined && at >= l.since }).map((l) => l.url))
  }),
}))
vi.mock("../legal-hold.js", () => ({
  heldAmong: vi.fn(async (keys: readonly string[]) => new Set(keys.filter((k) => hold.keys.has(k)))),
}))

import { permanentlyDeleteAsset, isRelayOwnedObject, relayOwnedKeys, deletableKeys } from "../asset-delete.js"
import { supabase } from "../supabase.js"
import { deleteFromR2 } from "../storage.js"
import { updateStorageUsage } from "../../utils/file-validation.js"

// ---------------------------------------------------------------------------
// Supabase chain mock (same shape as routes/__tests__/media-delete.test.ts):
// a scenario maps (table, recorded builder calls, terminal) -> resolved value.
// ---------------------------------------------------------------------------

type Recorded = { method: string; args: unknown[] }
type Scenario = (table: string, calls: Recorded[], terminal: string) => unknown

function makeChain(table: string, scenario: Scenario) {
  const calls: Recorded[] = []
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(_target, prop) {
      const method = String(prop)
      if (method === "then") {
        return (resolve: (v: unknown) => void) => resolve(scenario(table, calls, "await"))
      }
      if (method === "maybeSingle" || method === "single") {
        return (...args: unknown[]) => {
          calls.push({ method, args })
          return Promise.resolve(scenario(table, calls, method))
        }
      }
      return (...args: unknown[]) => {
        calls.push({ method, args })
        return proxy
      }
    },
  }
  const proxy: Record<string, unknown> = new Proxy({}, handler)
  return proxy
}

function useScenario(scenario: Scenario) {
  vi.mocked(supabase.from).mockImplementation((table: string) => makeChain(table, scenario) as never)
}

const has = (calls: Recorded[], method: string) => calls.some((c) => c.method === method)
const eqVal = (calls: Recorded[], col: string) =>
  calls.find((c) => c.method === "eq" && c.args[0] === col)?.args[1]

const USER = "00000000-0000-4000-8000-000000000001"
const NEAR_JOB = "11111111-1111-4000-8000-000000000001"
const FAR_KEY = "images/99999999-far-end-job.png"
const NEAR_KEY = `images/${NEAR_JOB}.png`

/**
 * One scenario covering every query permanentlyDeleteAsset can make.
 * `relayJobId` is what the jobs row answers for the asset's job.
 */
function scenarioFor(opts: {
  relayJobId: string | null
  assetJobId?: string | null
  /** What the ASSETS row's own durable marker answers (migration 384). */
  assetRelayJobId?: string | null
  jobLookupError?: { message: string }
  onRowDelete?: () => void
}): Scenario {
  return (table, calls, terminal) => {
    if (table === "jobs" && terminal === "maybeSingle") {
      // The relay-provenance read.
      expect(eqVal(calls, "id")).toBe(opts.assetJobId ?? NEAR_JOB)
      if (opts.jobLookupError) return { data: null, error: opts.jobLookupError }
      return { data: { relay_job_id: opts.relayJobId }, error: null }
    }
    if (table === "assets" && terminal === "maybeSingle") {
      // The provenance fallback for a caller that selected neither column.
      return {
        data: {
          job_id: opts.assetJobId ?? NEAR_JOB,
          relay_job_id: opts.assetRelayJobId ?? null,
        },
        error: null,
      }
    }
    if (table === "assets" && has(calls, "delete")) {
      opts.onRowDelete?.()
      return { data: [{ id: "asset-1" }], error: null }
    }
    // Whose file (lib/key-ownership.ts, the allow proof): the near job is this
    // user's, and the object is one this user uploaded (its upload's row).
    if (isMakerRead(table, calls)) return { data: [{ id: NEAR_JOB, user_id: USER }], error: null }
    if (isProvenanceRead(table, calls)) return { data: originRows(calls), error: null }
    if (table === "assets") return { count: 0, error: null }
    if (table === "jobs") return { count: 0, error: null }
    throw new Error(`unexpected query on ${table}`)
  }
}

/** The base scenario, where a job's output names `url` at `path` (the referrer probes). */
function jobsNamingScenario(url: string, path: string): Scenario {
  const base = scenarioFor({ relayJobId: null })
  return (table, calls, terminal) => {
    if (table === "jobs" && terminal !== "maybeSingle" && eqVal(calls, path) === url) return { count: 1, error: null }
    return base(table, calls, terminal)
  }
}

/** The whose-file reads (lib/key-ownership.ts): who made the key, and the rows naming it. */
const isMakerRead = (table: string, calls: Recorded[]) =>
  table === "jobs" && calls.some((c) => c.method === "select" && c.args[0] === "id, user_id")
const isProvenanceRead = (table: string, calls: Recorded[]) =>
  table === "assets" && calls.some((c) => c.method === "select" && String(c.args[0]).includes("upload_source"))
/** The row naming each asked key, as this user's upload wrote it: an origin row. */
function originRows(calls: Recorded[], over: Record<string, unknown> = {}) {
  const keys = (calls.find((c) => c.method === "in")?.args[1] ?? []) as string[]
  return keys.map((r2_key) => ({
    id: "asset-1",
    r2_key,
    user_id: USER,
    upload_source: "manual_upload",
    job_id: null,
    size_bytes: 2048,
    pipeline_entity_id: null,
    relay_job_id: null,
    // As migration 528 stamped the upload's row at insert: an origin row.
    recorded_reference: false,
    ...over,
  }))
}

/** An output whose job was deleted from history: its key's stem is that job's id. */
const ORPHAN_KEY = "images/44444444-4444-4000-8000-000000000044.png"

beforeEach(() => {
  vi.clearAllMocks()
  configMock.config.R2_SHARED_WITH_RELAY_TARGET = false
  relayGate.on = true
  hold.keys.clear()
  originals.present.clear()
  originals.recorded = {}
  linked.calls.length = 0
  linked.laterJobs.clear()
  originals.claimFails = false
  originals.headThrows = false
  vi.mocked(deleteFromR2).mockResolvedValue(undefined)
})

describe("permanentlyDeleteAsset — a video's kept original (decided 2026-11-22)", () => {
  const PREVIEW_KEY = `videos/${NEAR_JOB}.mp4`
  const ORIGINAL_KEY = `videos/${NEAR_JOB}-master.mov`

  it("goes with its preview, and gives back exactly what its store was charged (its recorded size)", async () => {
    originals.present.set(ORIGINAL_KEY, 8800)
    originals.recorded = { [ORIGINAL_KEY]: 9000 }
    useScenario(scenarioFor({ relayJobId: null }))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(PREVIEW_KEY)
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORIGINAL_KEY)
    // The original's claim, given back when it is made; the preview's row size on its own.
    expect(vi.mocked(updateStorageUsage).mock.calls).toEqual([[USER, -9000], [USER, -2048]])
  })

  it("a Library row saved from the original, while the completed job still names it, never deletes it (decided 2026-11-24)", async () => {
    const MASTER = `videos/${NEAR_JOB}-master.mov`
    originals.recorded = { [MASTER]: 9000 }
    useScenario(jobsNamingScenario(`https://r2.test.com/${MASTER}`, "output_data->>originalVideoUrl"))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-2", r2_key: MASTER, size_bytes: 8800, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(MASTER)
    expect(result).toMatchObject({ ok: true })
    expect(originals.recorded).toEqual({ [MASTER]: 9000 })
  })

  describe("a really-delete caller (blockOnOwnJobReferrers false, decided 2026-11-25)", () => {
    const OWN_JOB_MADE = "2026-11-20T10:00:00.000Z"
    /** The base scenario, where the original's own job answers when it was made. */
    const withOwnJob = (): Scenario => {
      const base = scenarioFor({ relayJobId: null })
      return (table, calls, terminal) => {
        if (table === "jobs" && terminal === "maybeSingle" && calls.some((c) => c.method === "select" && c.args[0] === "created_at")) {
          return { data: { created_at: OWN_JOB_MADE }, error: null }
        }
        return base(table, calls, terminal)
      }
    }
    const run = () => permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: false,
    })

    beforeEach(() => {
      linked.calls.length = 0
      linked.laterJobs.clear()
      originals.present.set(ORIGINAL_KEY, 8800)
      originals.recorded = { [ORIGINAL_KEY]: 9000 }
    })

    it("the original's own job naming it does not keep it: it goes with the preview, its claim given back", async () => {
      // Only the own job names it: a link at its own creation, before the asked moment.
      linked.laterJobs.set(`https://r2.test.com/${ORIGINAL_KEY}`, new Date(OWN_JOB_MADE))
      useScenario(withOwnJob())
      await run()
      expect(linked.calls).toEqual([{ url: `https://r2.test.com/${ORIGINAL_KEY}`, since: new Date(Date.parse(OWN_JOB_MADE) + 1) }])
      expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(PREVIEW_KEY)
      expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORIGINAL_KEY)
      expect(vi.mocked(updateStorageUsage).mock.calls).toEqual([[USER, -9000], [USER, -2048]])
    })

    it("a later job that names it keeps it, while the preview goes", async () => {
      linked.laterJobs.set(`https://r2.test.com/${ORIGINAL_KEY}`, new Date("2026-11-21T10:00:00.000Z"))
      useScenario(withOwnJob())
      await run()
      expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(PREVIEW_KEY)
      expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ORIGINAL_KEY)
      expect(originals.recorded).toEqual({ [ORIGINAL_KEY]: 9000 })
    })
  })

  it("with own jobs keeping files, any job naming the original beside a preview keeps it (asked of the index from the start)", async () => {
    originals.present.set(ORIGINAL_KEY, 8800)
    originals.recorded = { [ORIGINAL_KEY]: 9000 }
    linked.calls.length = 0
    linked.laterJobs.clear()
    linked.laterJobs.set(`https://r2.test.com/${ORIGINAL_KEY}`, new Date("2026-11-20T10:00:00.000Z"))
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(linked.calls).toEqual([{ url: `https://r2.test.com/${ORIGINAL_KEY}`, since: new Date(0) }])
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ORIGINAL_KEY)
  })

  it("a row that IS a kept original (a job completed on it): its claim is given back, never its size as well; a later sweep claims nothing", async () => {
    const MASTER = `videos/${NEAR_JOB}-master.mov`
    originals.recorded = { [MASTER]: 9000 }
    useScenario(scenarioFor({ relayJobId: null }))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: MASTER, size_bytes: 8800, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2).mock.calls).toEqual([[MASTER]])
    expect(vi.mocked(updateStorageUsage).mock.calls).toEqual([[USER, -9000]])
    // Library delete, then the retention sweep: the record no longer holds it.
    expect(originals.recorded).toEqual({})
  })

  it("a sweep that claimed the kept original first: the library delete deletes it and gives nothing back", async () => {
    const MASTER = `videos/${NEAR_JOB}-master.mov`
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: MASTER, size_bytes: 8800, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
  })

  it("a preview whose own delete fails still has its kept original deleted (the claim is spent)", async () => {
    originals.present.set(ORIGINAL_KEY, 8800)
    originals.recorded = { [ORIGINAL_KEY]: 9000 }
    vi.mocked(deleteFromR2).mockImplementation(async (key: string) => {
      if (key === PREVIEW_KEY) throw new Error("R2 down")
    })
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORIGINAL_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -9000)
  })

  it("a look beside the preview that fails (storage HEAD error) never skips the preview's own delete; the unchecked original is not deleted or refunded", async () => {
    originals.present.set(ORIGINAL_KEY, 8800)
    originals.recorded = { [ORIGINAL_KEY]: 9000 }
    originals.headThrows = true
    useScenario(scenarioFor({ relayJobId: null }))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2).mock.calls).toEqual([[PREVIEW_KEY]])
    expect(vi.mocked(updateStorageUsage).mock.calls).toEqual([[USER, -2048]])
    expect(originals.recorded).toEqual({ [ORIGINAL_KEY]: 9000 })
  })

  it("a claim that did not run deletes nothing and answers an error, the row kept for another try", async () => {
    originals.present.set(ORIGINAL_KEY, 8800)
    originals.recorded = { [ORIGINAL_KEY]: 9000 }
    originals.claimFails = true
    useScenario(scenarioFor({ relayJobId: null }))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toMatchObject({ ok: false, dbError: expect.anything() })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
  })

  it("an original its job's record no longer names (another path claimed it) is deleted and gives nothing back again", async () => {
    originals.present.set(ORIGINAL_KEY, 7000)
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORIGINAL_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -2048)
  })

  it("a preview with no original deletes the preview alone", async () => {
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(deleteFromR2).mock.calls).toEqual([[PREVIEW_KEY]])
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -2048)
  })

  it("an original kept as evidence stays, and is not refunded", async () => {
    originals.present.set(ORIGINAL_KEY, 9000)
    hold.keys.add(ORIGINAL_KEY)
    useScenario(scenarioFor({ relayJobId: null }))
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: PREVIEW_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ORIGINAL_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -2048)
  })
})

describe("permanentlyDeleteAsset — the legal hold", () => {
  it("a key kept as evidence of a complaint answers `held` before anything is read, deleted or refunded", async () => {
    hold.keys.add(NEAR_KEY)
    useScenario(() => {
      throw new Error("must not query")
    })
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: NEAR_KEY, size_bytes: 4096, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toEqual({ ok: false, held: true })
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
  })
})

describe("isRelayOwnedObject", () => {
  it("is false without a key, and reaches no DB at all with the gate closed", async () => {
    useScenario(() => {
      throw new Error("must not query")
    })
    await expect(isRelayOwnedObject(NEAR_JOB, null)).resolves.toBe(false)
    relayGate.on = false
    await expect(isRelayOwnedObject(null, FAR_KEY)).resolves.toBe(false)
    await expect(isRelayOwnedObject(NEAR_JOB, FAR_KEY)).resolves.toBe(false)
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })

  it("is false for a key in the job's OWN family without reading the row at all", async () => {
    useScenario(() => {
      throw new Error("must not query")
    })
    await expect(isRelayOwnedObject(NEAR_JOB, NEAR_KEY)).resolves.toBe(false)
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })

  it("is true for a foreign key on a job carrying relay_job_id", async () => {
    useScenario(scenarioFor({ relayJobId: "cloud-9" }))
    await expect(isRelayOwnedObject(NEAR_JOB, FAR_KEY)).resolves.toBe(true)
  })

  it("is false for a foreign key on a job with no relay_job_id (mainline)", async () => {
    useScenario(scenarioFor({ relayJobId: null }))
    await expect(isRelayOwnedObject(NEAR_JOB, FAR_KEY)).resolves.toBe(false)
  })

  it("is false on a lookup error — the existing referrer checks fail safe on the same outage", async () => {
    useScenario(scenarioFor({ relayJobId: null, jobLookupError: { message: "db down" } }))
    await expect(isRelayOwnedObject(NEAR_JOB, FAR_KEY)).resolves.toBe(false)
  })
})

describe("permanentlyDeleteAsset — relay-owned objects", () => {
  it("skips the R2 delete AND the quota decrement, but still deletes the row", async () => {
    let rowDeletes = 0
    useScenario(scenarioFor({ relayJobId: "cloud-9", onRowDelete: () => { rowDeletes++ } }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: FAR_KEY, size_bytes: 4096, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    // Invariant 10a: the passthrough never incremented, so nothing may be
    // decremented — a decrement here walks storage_used_bytes negative.
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
    expect(rowDeletes).toBe(1)
  })

  it("finds the job through the assets row when the caller did not select job_id", async () => {
    // routes/library.ts selects "id, user_id, r2_key, size_bytes" — no job_id.
    useScenario(scenarioFor({ relayJobId: "cloud-9" }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: FAR_KEY, size_bytes: 4096 },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
  })

  // The laptop. A relaying instance that does NOT share a bucket copied the
  // bytes itself under its own key family, owns them, and must delete them —
  // otherwise every relayed generation leaks an object and ratchets the quota.
  it("still deletes a relayed job's object when the key is this job's own (no shared bucket)", async () => {
    useScenario(scenarioFor({ relayJobId: "cloud-9" }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: NEAR_KEY, size_bytes: 4096, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("is byte-identical to today for a non-relayed job", async () => {
    useScenario(scenarioFor({ relayJobId: null }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: FAR_KEY, size_bytes: 2048, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(FAR_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -2048)
  })

  it("makes no relay query at all for an asset with no job id", async () => {
    let jobsQueries = 0
    useScenario((table, calls, terminal) => {
      if (table === "jobs" && terminal === "maybeSingle") {
        jobsQueries++
        return { data: null, error: null }
      }
      if (table === "assets" && terminal === "maybeSingle") return { data: { job_id: null }, error: null }
      if (table === "assets" && has(calls, "delete")) return { data: [{ id: "asset-1" }], error: null }
      // Whose file: this user's upload wrote the row naming it.
      if (isProvenanceRead(table, calls)) return { data: originRows(calls), error: null }
      if (table === "assets") return { count: 0, error: null }
      if (table === "jobs") return { count: 0, error: null }
      throw new Error(`unexpected query on ${table}`)
    })

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: FAR_KEY, size_bytes: 1024, job_id: null },
      blockOnOwnJobReferrers: false,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(jobsQueries).toBe(0)
  })
})

/**
 * THE MARKER THAT SURVIVES THE JOB ROW (F2).
 *
 * `assets.job_id` is `REFERENCES jobs(id) ON DELETE SET NULL`
 * (001_initial_schema.sql), so deleting a job from history NULLs it on the
 * surviving library row — and with it the only path to `jobs.relay_job_id`.
 * The library item is still deletable afterwards, and without a marker of its
 * own the near end then destroys the far end's object and refunds bytes it was
 * never charged for. `assets.relay_job_id` (migration 384) is that marker.
 */
describe("permanentlyDeleteAsset — the marker outlives the job row", () => {
  it("keeps the far end's object after the job row is gone (job_id NULLed by the FK)", async () => {
    let rowDeletes = 0
    useScenario(scenarioFor({ relayJobId: null, onRowDelete: () => { rowDeletes++ } }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: {
        id: "asset-1",
        r2_key: FAR_KEY,
        size_bytes: 4096,
        job_id: null,
        relay_job_id: "cloud-9",
      },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
    expect(rowDeletes).toBe(1)
  })

  it("reads the marker off the assets row when the caller selected neither column", async () => {
    useScenario(scenarioFor({ relayJobId: null, assetJobId: null, assetRelayJobId: "cloud-9" }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: FAR_KEY, size_bytes: 4096 },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
  })

  // The other direction, and why a "stem names no job of ours ⇒ foreign"
  // fallback was rejected: the ORDINARY mainline sequence (delete the job from
  // history, then delete the library item) leaves exactly the same NULL job_id
  // and must still delete the object, or every such orphan leaks forever. The
  // worker's own row is the proof that survives (the allow proof, decided
  // 2026-10-15): it recorded the object's size, which a library save never does.
  it("still deletes a mainline orphan whose job row is gone and carries no marker", async () => {
    // The worker's own row, its job_id NULLed by the job-history delete.
    const base = scenarioFor({ relayJobId: null, assetJobId: null })
    useScenario((table, calls, terminal) =>
      isProvenanceRead(table, calls)
        ? { data: originRows(calls, { upload_source: "generated" }), error: null }
        : base(table, calls, terminal),
    )

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: ORPHAN_KEY, size_bytes: 2048, job_id: null, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORPHAN_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -2048)
  })

  // ...and its limit, on purpose: a size-less row with no job reads exactly like
  // a library save of someone else's url, so its object is KEPT (a leak in the
  // safe direction). Only the row goes, and nothing is refunded.
  it("keeps the object of a size-less orphan row it cannot tell from a library save", async () => {
    const base = scenarioFor({ relayJobId: null, assetJobId: null })
    useScenario((table, calls, terminal) =>
      isProvenanceRead(table, calls)
        ? { data: originRows(calls, { upload_source: "generated", size_bytes: 0, recorded_reference: true }), error: null }
        : base(table, calls, terminal),
    )

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: ORPHAN_KEY, size_bytes: 0, job_id: null, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
  })

  it("the near-family fence still wins over the marker (a laptop that copied the bytes)", async () => {
    useScenario(scenarioFor({ relayJobId: "cloud-9" }))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: {
        id: "asset-1",
        r2_key: NEAR_KEY,
        size_bytes: 4096,
        job_id: NEAR_JOB,
        relay_job_id: "cloud-9",
      },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
  })
})

/**
 * The batch half of the same predicate (F4): the delete paths that hold R2
 * KEYS and no job — locations / objects / creatures permanent delete, and
 * workflow-delete's workflow and project scopes.
 */
describe("relayOwnedKeys", () => {
  it("answers the empty set without querying when there are no keys", async () => {
    useScenario(() => {
      throw new Error("must not query")
    })
    await expect(relayOwnedKeys([])).resolves.toEqual(new Set())
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })

  it("returns the keys whose assets row carries a relay marker", async () => {
    useScenario((table) => {
      if (table === "assets") {
        return { data: [{ r2_key: FAR_KEY, relay_job_id: "cloud-9" }], error: null }
      }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(relayOwnedKeys([FAR_KEY, NEAR_KEY])).resolves.toEqual(new Set([FAR_KEY]))
  })

  it("is empty on mainline — no row carries a marker, so every key stays deletable", async () => {
    useScenario((table) => {
      if (table === "assets") return { data: [], error: null }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(relayOwnedKeys([FAR_KEY, NEAR_KEY])).resolves.toEqual(new Set())
  })

  it("answers the empty set on a lookup error — the same error policy as isRelayOwnedObject", async () => {
    useScenario((table) => {
      if (table === "assets") return { data: null, error: { message: "db down" } }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(relayOwnedKeys([FAR_KEY])).resolves.toEqual(new Set())
  })
})

/**
 * THE SAVE-TO-STORAGE REFERRER (F3). Under the shared-bucket passthrough
 * `uploadToR2` returns an already-ours URL unchanged, so `POST /v1/save-to-
 * storage` aliases the source object instead of copying it — no second assets
 * row, and its output lands under `output_data.url`, a key the referrer probe
 * never read. Deleting the source then destroys the save node's object and
 * every downstream node that consumed it. No relay is involved in the failing
 * sequence: two NEAR-END jobs share one object.
 */
describe("permanentlyDeleteAsset — the save-to-storage referrer", () => {
  const probedPaths = (): string[] => paths
  let paths: string[] = []

  function probeScenario(hitPath: string | null): Scenario {
    paths = []
    return (table, calls, terminal) => {
      if (table === "jobs" && terminal === "maybeSingle") return { data: { relay_job_id: null }, error: null }
      if (table === "assets" && terminal === "maybeSingle") {
        return { data: { job_id: NEAR_JOB, relay_job_id: null }, error: null }
      }
      if (table === "assets" && has(calls, "delete")) return { data: [{ id: "asset-1" }], error: null }
      // The row as stored: the worker's, for its own job's output.
      if (isProvenanceRead(table, calls)) {
        return { data: originRows(calls, { upload_source: "generated", job_id: NEAR_JOB, size_bytes: 4096 }), error: null }
      }
      if (table === "assets") return { count: 0, error: null }
      // Whose file (lib/key-ownership.ts): one read of who made the key, asked
      // before the referrer probes and not one of them. The near job is ours.
      if (table === "jobs" && calls.some((c) => c.method === "select" && c.args[0] === "id, user_id")) {
        return { data: [{ id: NEAR_JOB, user_id: USER }], error: null }
      }
      // The relayed-maker read (gate armed in this file): no relayed job made it.
      if (table === "jobs" && isStemProbe(calls)) return { data: [], error: null }
      if (table === "jobs") {
        const probed = calls.find((c) => c.method === "eq" && String(c.args[0]).startsWith("output_data"))
        const path = String(probed?.args[0] ?? "")
        paths.push(path)
        return { count: hitPath && path === hitPath ? 1 : 0, error: null }
      }
      throw new Error(`unexpected query on ${table}`)
    }
  }

  it("keeps the object when a save-to-storage job references it under output_data.url", async () => {
    configMock.config.R2_SHARED_WITH_RELAY_TARGET = true
    useScenario(probeScenario("output_data->>url"))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: NEAR_KEY, size_bytes: 4096, job_id: NEAR_JOB, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(probedPaths()).toContain("output_data->>url")
    // The row still goes, and its quota with it — only the bytes stay.
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  // Mainline byte-identity: flag off, exactly the three queries this route has
  // always issued, in the same order.
  it("probes exactly the primary paths when the flag is off: the three media urls and a video's kept original", async () => {
    useScenario(probeScenario(null))

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: NEAR_KEY, size_bytes: 4096, job_id: NEAR_JOB, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(probedPaths()).toEqual([
      "output_data->>imageUrl",
      "output_data->>videoUrl",
      "output_data->>audioUrl",
      // A 3D model result's file or package (decided 2026-12-27).
      "output_data->>modelUrl",
      "output_data->>modelArchiveUrl",
      "output_data->>originalVideoUrl",
    ])
  })
})

// ===========================================================================
// THE STEM FENCE — the third line, and the only one that survives BOTH row
// markers being deleted.
//
// The far end's key stem IS the far end's job id (migration 384's comment), and
// `jobs.relay_job_id` stores exactly that id under migration 383's partial
// index. So the fence asks the OBJECT, not a row that may be gone:
//   - `assets.relay_job_id` dies with the asset row (the gallery-save case: a
//     SECOND user's row never carried the marker at all — only
//     `createAssetFromJob` writes it, `save-generated` does not).
//   - `jobs.relay_job_id` on the referring job dies with a job-history delete.
// Each scenario below is a delete that reached the FAR end's bytes before this
// fence existed, reproduced from the adversarial verifier's runs.
// ===========================================================================

const FAR_JOB = "ffffffff-ffff-4000-8000-000000000001"
const FAR_STEM_KEY = `images/${FAR_JOB}.png`

/** The stem probe: `jobs.relay_job_id in (<candidates>)`. */
const isStemProbe = (calls: Recorded[]) =>
  calls.some((c) => c.method === "in" && c.args[0] === "relay_job_id")

describe("the stem fence", () => {
  it("keeps the far end's object for a gallery-save row that carries NO marker", async () => {
    // User2 saved User1's relayed output from the public gallery:
    // routes/library.ts's save-generated insert writes r2_key and nothing else
    // — no job_id, no relay_job_id — and User1's marked row is already gone.
    let stemProbes = 0
    useScenario((table, calls, terminal) => {
      if (table === "assets" && terminal === "maybeSingle") return { data: null, error: null }
      if (table === "assets" && has(calls, "delete")) return { data: [{ id: "B" }], error: null }
      if (table === "assets") return { count: 0, error: null }
      if (table === "jobs" && isStemProbe(calls)) {
        stemProbes++
        expect(calls.find((c) => c.method === "in")?.args[1]).toContain(FAR_JOB)
        return { data: [{ relay_job_id: FAR_JOB }], error: null }
      }
      if (table === "jobs") return { count: 0, error: null }
      throw new Error(`unexpected query on ${table}`)
    })

    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "B", r2_key: FAR_STEM_KEY, size_bytes: 0, job_id: null, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })

    expect(result).toEqual({ ok: true, r2Deleted: false })
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalled()
    expect(stemProbes).toBe(1)
  })

  it("keeps the far end's key in deletableKeys after the marked asset row is gone", async () => {
    // locations / objects / creatures / admin-locations permanent delete, run
    // AFTER the library row that carried assets.relay_job_id was deleted.
    useScenario((table, calls) => {
      if (table === "assets") return { data: [], error: null }
      if (table === "jobs" && isStemProbe(calls)) {
        return { data: [{ relay_job_id: FAR_JOB }], error: null }
      }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(deletableKeys([FAR_STEM_KEY, NEAR_KEY])).resolves.toEqual([NEAR_KEY])
  })

  it("finds the far job id inside a suffixed key (<farJobId>-seg1)", async () => {
    useScenario((table, calls) => {
      if (table === "assets") return { data: [], error: null }
      if (table === "jobs" && isStemProbe(calls)) {
        expect(calls.find((c) => c.method === "in")?.args[1]).toContain(FAR_JOB)
        return { data: [{ relay_job_id: FAR_JOB }], error: null }
      }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(relayOwnedKeys([`videos/${FAR_JOB}-seg1.mp4`])).resolves.toEqual(
      new Set([`videos/${FAR_JOB}-seg1.mp4`]),
    )
  })

  it("does not fence a key whose stem no relayed row claims", async () => {
    useScenario((table, calls) => {
      if (table === "assets") return { data: [], error: null }
      if (table === "jobs" && isStemProbe(calls)) return { data: [], error: null }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(deletableKeys([NEAR_KEY])).resolves.toEqual([NEAR_KEY])
  })

  it("keeps the marker probe's answer when the stem probe errors, and vice versa", async () => {
    useScenario((table, calls) => {
      if (table === "assets") return { data: [{ r2_key: NEAR_KEY, relay_job_id: "cloud-9" }], error: null }
      if (table === "jobs" && isStemProbe(calls)) return { data: null, error: { message: "db down" } }
      throw new Error(`unexpected query on ${table}`)
    })

    await expect(relayOwnedKeys([NEAR_KEY, FAR_STEM_KEY])).resolves.toEqual(new Set([NEAR_KEY]))
  })

  it("issues NO probe at all with the gate closed — the mainline shape", async () => {
    relayGate.on = false
    useScenario(() => {
      throw new Error("must not query")
    })

    await expect(relayOwnedKeys([FAR_STEM_KEY])).resolves.toEqual(new Set())
    await expect(deletableKeys([FAR_STEM_KEY])).resolves.toEqual([FAR_STEM_KEY])
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })
})

/**
 * Companion files (lib/asset-companions.ts): a job's own secondary file
 * recorded on its result's row (its server-only `companions` column, or
 * `metadata.companions` on a row from before that column) goes with that row's
 * object under the same checks, and its recorded bytes join the refund.
 */
describe("permanentlyDeleteAsset — the row's companions", () => {
  const ENGINE_KEY = `videos/${NEAR_JOB}-engine.mp4`
  const FOREIGN_KEY = "videos/22222222-2222-4222-8222-222222222222-engine.mp4"

  /** What the deleted row comes back with: the column (a migrated database), `metadata` (a row from before it), or a row from a database without the column. */
  type Recorded = "column" | "metadata" | "metadata, no column"
  /** The columns each delete's returning select asked for. */
  let deleteSelects: unknown[] = []
  beforeEach(() => {
    deleteSelects = []
  })

  function companionScenario(opts: {
    companions?: unknown
    recordedIn?: Recorded
    companionAssetRefs?: number
    companionJobRefs?: number
  }): Scenario {
    const base = scenarioFor({ relayJobId: null })
    const recordedIn = opts.recordedIn ?? "column"
    return (table, calls, terminal) => {
      if (table === "assets" && has(calls, "delete")) {
        deleteSelects.push(calls.find((c) => c.method === "select")?.args[0])
        const recorded = opts.companions === undefined ? undefined : opts.companions
        const row =
          recordedIn === "column"
            ? { id: "asset-1", companions: recorded ?? null, metadata: {} }
            : recordedIn === "metadata"
              ? { id: "asset-1", companions: null, metadata: recorded === undefined ? {} : { companions: recorded } }
              : { id: "asset-1", metadata: recorded === undefined ? {} : { companions: recorded } }
        return { data: [row], error: null }
      }
      if (table === "assets" && eqVal(calls, "r2_key") === ENGINE_KEY && !has(calls, "neq")) {
        return { count: opts.companionAssetRefs ?? 0, error: null }
      }
      if (table === "jobs" && String(eqVal(calls, "output_data->>engineVideoUrl") ?? "").endsWith(ENGINE_KEY)) {
        return { count: opts.companionJobRefs ?? 0, error: null }
      }
      return base(table, calls, terminal)
    }
  }

  const run = () =>
    permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: NEAR_KEY, size_bytes: 4096, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })

  // Wherever the row records them: its column (migration 864), or `metadata` in
  // the deploy window (a row written before the column, until they are moved, or a
  // database without the column at all: staging runs ahead of production).
  it.each<Recorded>(["column", "metadata", "metadata, no column"])(
    "deletes the companion with the row's object and refunds its bytes in the same decrement (recorded in its %s)",
    async (recordedIn) => {
      useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }], recordedIn }))
      const result = await run()
      expect(result).toEqual({ ok: true, r2Deleted: true })
      expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
      expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ENGINE_KEY)
      expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledTimes(1)
      expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -5096)
    },
  )

  it("reads the deleted row back whole: its select names no column a database may not have yet", async () => {
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] }))
    await run()
    expect(deleteSelects).toEqual(["*"])
  })

  it("an entry in both places is released and refunded once, as the column records it", async () => {
    const base = companionScenario({})
    useScenario((table, calls, terminal) => {
      if (table === "assets" && has(calls, "delete")) {
        return {
          data: [{ id: "asset-1", companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }], metadata: { companions: [{ key: ENGINE_KEY, sizeBytes: 9 }] } }],
          error: null,
        }
      }
      if (table === "assets" && eqVal(calls, "r2_key") === ENGINE_KEY && !has(calls, "neq")) return { count: 0, error: null }
      return base(table, calls, terminal)
    })
    await run()
    expect(vi.mocked(deleteFromR2).mock.calls.filter(([key]) => key === ENGINE_KEY)).toHaveLength(1)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -5096)
  })

  // An uncounted companion (lib/storage.ts, UNCOUNTED FILES) was never charged:
  // it goes with the row and gives nothing back; one recorded without the mark
  // (every row from before it) keeps its refund.
  it("deletes an uncounted companion with the row's object and gives back only the row's bytes", async () => {
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 0, uncounted: true }] }))
    const result = await run()
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("an uncounted companion gives nothing back even if its entry names a size", async () => {
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000, uncounted: true }] }))
    await run()
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it.each([
    ["another Library row", { companionAssetRefs: 1 }],
    ["one of the user's job outputs", { companionJobRefs: 1 }],
  ])("keeps an uncounted companion %s still names, and gives nothing back for it", async (_name, refs) => {
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 0, uncounted: true }], ...refs }))
    await run()
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("a kept original beside the preview and a companion: the original's claim is given back on its own, the row and its companion together", async () => {
    const ORIGINAL = `videos/${NEAR_JOB}-master.mov`
    originals.present.set(ORIGINAL, 8800)
    originals.recorded = { [ORIGINAL]: 9000 }
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] }))
    const result = await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: `videos/${NEAR_JOB}.mp4`, size_bytes: 4096, job_id: NEAR_JOB },
      blockOnOwnJobReferrers: true,
    })
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ORIGINAL)
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage).mock.calls).toEqual([[USER, -9000], [USER, -5096]])
  })

  it("ignores a companion outside the row's key family: neither deleted nor refunded", async () => {
    useScenario(companionScenario({ companions: [{ key: FOREIGN_KEY, sizeBytes: 1000 }] }))
    await run()
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(FOREIGN_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("keeps a companion on legal hold, and refunds nothing for it", async () => {
    hold.keys.add(ENGINE_KEY)
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] }))
    await run()
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it.each([
    ["another Library row", { companionAssetRefs: 1 }],
    ["one of the user's job outputs", { companionJobRefs: 1 }],
  ])("keeps a companion %s still names", async (_name, refs) => {
    useScenario(companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }], ...refs }))
    await run()
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ENGINE_KEY)
  })

  it("releases the companion after its job is gone: the row's own proof covers its key family", async () => {
    const base = companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] })
    useScenario((table, calls, terminal) => {
      // No maker left: the job was deleted for good.
      if (isMakerRead(table, calls)) return { data: [], error: null }
      // Only the row's own object has a row naming it; the companion has none.
      if (isProvenanceRead(table, calls)) {
        const keys = (calls.find((c) => c.method === "in")?.args[1] ?? []) as string[]
        return { data: originRows(calls).filter((r) => keys.includes(NEAR_KEY) && r.r2_key === NEAR_KEY), error: null }
      }
      return base(table, calls, terminal)
    })
    const result = await run()
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -5096)
  })

  it("keeps a companion another user's row claims, and refunds nothing for it", async () => {
    const base = companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] })
    useScenario((table, calls, terminal) => {
      if (isProvenanceRead(table, calls)) {
        return {
          data: originRows(calls).map((r) => (r.r2_key === ENGINE_KEY ? { ...r, id: "asset-9", user_id: "someone-else" } : r)),
          error: null,
        }
      }
      return base(table, calls, terminal)
    })
    await run()
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("never treats a non-canonical companion key as owned through the row", async () => {
    const odd = `videos/../videos/${NEAR_JOB}-engine.mp4`
    useScenario(companionScenario({ companions: [{ key: odd, sizeBytes: 1000 }] }))
    await run()
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledWith(NEAR_KEY)
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(odd)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })

  it("a recorded-reference row carrying planted companions deletes nothing extra and refunds nothing", async () => {
    const base = companionScenario({ companions: [{ key: ENGINE_KEY, sizeBytes: 1000 }] })
    useScenario((table, calls, terminal) => {
      if (isProvenanceRead(table, calls)) {
        return { data: originRows(calls, { upload_source: "generated", recorded_reference: true }), error: null }
      }
      return base(table, calls, terminal)
    })
    await run()
    expect(vi.mocked(deleteFromR2)).not.toHaveBeenCalledWith(ENGINE_KEY)
    expect(vi.mocked(updateStorageUsage)).not.toHaveBeenCalled()
  })

  it("leaves a row without companions exactly as before", async () => {
    useScenario(companionScenario({}))
    const result = await run()
    expect(result).toEqual({ ok: true, r2Deleted: true })
    expect(vi.mocked(deleteFromR2)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(updateStorageUsage)).toHaveBeenCalledWith(USER, -4096)
  })
})

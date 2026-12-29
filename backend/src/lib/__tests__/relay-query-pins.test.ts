/**
 * MAINLINE BYTE-IDENTITY, measured rather than argued (spec
 * 2026-09-04-sai-local-development §9.3, D18).
 *
 * The relay delete rule was allowed into the SHARED delete core on one promise:
 * a deployment with no relay target must issue EXACTLY the query sequence it
 * issued before the rule existed. That promise was refuted once already — an
 * adversarial verifier measured four delete paths issuing strictly more queries
 * than `origin/dev`, including a `jobs` round trip ahead of every single job
 * delete on every deployment — so it is now a pin rather than a claim.
 *
 * THE BASELINES BELOW ARE READ OFF `origin/dev`, not off this branch:
 *
 *   permanentlyDeleteAsset (r2_key set, blockOnOwnJobReferrers, no referrers)
 *     assets(referrer) >> jobs(imageUrl) >> jobs(videoUrl) >> jobs(audioUrl)
 *     >> assets(row delete)                                     — 5 queries
 *     (origin/dev asset-delete.ts: the `["imageUrl","videoUrl","audioUrl"]`
 *      loop, then the RETURNING row delete)
 *
 *   deleteJobWithPrivateMedia / deleteWorkflowWithPrivateMedia
 *     the RPC and nothing else                                  — 0 queries
 *     (origin/dev workflow-delete.ts holds exactly one `supabase.rpc`)
 *
 *   deleteOwnedMediaByUrls, proof (b) via output_data->>imageUrl
 *     assets(owned) >> jobs(imageUrl) >> assets(referrer)       — 3 queries
 *
 *   deletableKeys, on any entity permanent delete                — 0 queries
 *
 * PLUS, outside the relay rule and on purpose: the whose-object lookup
 * (lib/key-ownership.ts, decided 2026-10-06) adds ONE `jobs` read by id when
 * the key's stem is job-id-shaped. It is a security check every deployment
 * needs, so it is pinned here as an addition rather than hidden.
 *
 * The gate is driven directly (`relayPossible` mocked false), NOT by leaving
 * `R2_SHARED_WITH_RELAY_TARGET` unset: that flag also selects
 * `jobOutputReferrerPaths()`, so a future change that armed the rule from
 * somewhere else would slip past a flag-shaped pin.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const { relayGate, tables } = vi.hoisted(() => ({
  relayGate: { on: false },
  tables: [] as string[],
}))

vi.mock("../relay-possible.js", () => ({ relayPossible: () => relayGate.on }))

vi.mock("../supabase.js", () => ({
  supabase: { from: vi.fn(), rpc: vi.fn() },
}))

vi.mock("../config.js", () => ({
  config: { R2_PUBLIC_URL: "https://cdn.test", R2_SHARED_WITH_RELAY_TARGET: false },
  // The mainline profile is a deployment without credits: no held engine step
  // to release before a delete (lib/deferred-child-delete.ts), so no read for it.
  hasCredits: () => false,
}))

vi.mock("../storage.js", () => ({
  deleteFromR2: vi.fn().mockResolvedValue(undefined),
  r2KeyFromOurUrl: (url: string) =>
    url.startsWith("https://cdn.test/") ? url.slice("https://cdn.test/".length) : null,
}))

vi.mock("../../utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
}))

import { permanentlyDeleteAsset, deletableKeys } from "../asset-delete.js"
import { deleteOwnedMediaByUrls } from "../media-delete.js"
import { deleteJobWithPrivateMedia, deleteWorkflowWithPrivateMedia } from "../workflow-delete.js"
import { supabase } from "../supabase.js"
import { setCoverColumnPresentForTests } from "../jobs-cover-column.js"

// ---------------------------------------------------------------------------
// A chain stub that records ONE label per query, in issue order: the table plus
// whichever `output_data->>…` filter it carried, so "which three referrer
// probes, in what order" is part of the pin rather than a count.
// ---------------------------------------------------------------------------

type Result = { data?: unknown; error: unknown; count?: number }
/** What the read asked for: the selected columns, and the values of its `in` filter. */
type Asked = { select: string; inValues: unknown[] }

function chain(table: string, resultFor: (filters: string[], asked: Asked) => Result) {
  const filters: string[] = []
  const asked: Asked = { select: "", inValues: [] }
  let recorded = false
  const record = () => {
    if (recorded) return
    recorded = true
    tables.push(filters.length > 0 ? `${table}[${filters.join(",")}]` : table)
  }
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop) {
        const method = String(prop)
        if (method === "then") {
          record()
          return (resolve: (v: unknown) => void) => resolve(resultFor(filters, asked))
        }
        if (method === "maybeSingle" || method === "single") {
          return () => {
            record()
            return Promise.resolve(resultFor(filters, asked))
          }
        }
        return (...args: unknown[]) => {
          if (method === "select" && typeof args[0] === "string") asked.select = args[0]
          // A job's cover read (lib/job-cover/cover-release.ts): labelled, so the pin
          // says it is the one read a delete adds besides the relay rule's.
          if (method === "select" && typeof args[0] === "string" && args[0].includes("cover_url")) filters.push("COVER")
          if (method === "in" && Array.isArray(args[1])) asked.inValues = args[1]
          if (method === "eq" && String(args[0]).startsWith("output_data")) {
            filters.push(String(args[0]))
          }
          if (method === "in" && String(args[0]) === "relay_job_id") filters.push("STEM-PROBE")
          if (method === "not" && String(args[0]) === "relay_job_id") filters.push("RELAY-ROWS")
          return proxy
        }
      },
    },
  )
  return proxy
}

const NEAR_JOB = "11111111-1111-4000-8000-000000000001"
const USER = "00000000-0000-4000-8000-000000000001"

/**
 * The whose-object reads answered as for the user's own object (the allow
 * proof, decided 2026-10-15: without a proof the object is kept and the
 * referrer probes below never run). The near job is the user's; each key's
 * library row is the one the user's upload wrote for it.
 */
function ownObject(table: string, asked: Asked): Result | null {
  if (table === "jobs" && asked.select === "id, user_id") {
    return { data: [{ id: NEAR_JOB, user_id: USER }], error: null }
  }
  if (table === "assets" && asked.select.includes("upload_source")) {
    return {
      data: asked.inValues.map((r2_key) => ({
        id: "asset-1", r2_key, user_id: USER, upload_source: "manual_upload", job_id: null, size_bytes: 10,
        // As migration 528 stamped the upload's row at insert: an origin row.
        recorded_reference: false,
      })),
      error: null,
    }
  }
  return null
}

beforeEach(() => {
  tables.length = 0
  relayGate.on = false
  vi.clearAllMocks()
})

/**
 * The legal hold (lib/legal-hold.ts, migration 582, decided 2026-11-02): ONE
 * `held_storage_keys_among` call ahead of every asset delete, asked fresh.
 * Not part of the relay rule — a deliberate evidence check every deployment
 * needs — so it is pinned here as an addition, like the whose-object reads.
 */
const HOLD = "rpc[held_storage_keys_among]"
function answerHold() {
  vi.mocked(supabase.rpc).mockImplementation((async (name: string) => {
    tables.push(`rpc[${name}]`)
    return { data: [], error: null }
  }) as never)
}

describe("mainline query profile — permanentlyDeleteAsset", () => {
  function useDefault() {
    answerHold()
    vi.mocked(supabase.from).mockImplementation(
      (table: string) =>
        chain(table, (_filters, asked) => ownObject(table, asked) ?? { data: [{ id: "asset-1" }], error: null, count: 0 }) as never,
    )
  }

  it("issues the origin/dev sequence for a key IN the job's own family", async () => {
    useDefault()
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: `images/${NEAR_JOB}.png`, size_bytes: 10, job_id: NEAR_JOB, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })
    expect(tables).toEqual([
      // Whose object (lib/key-ownership.ts, decided 2026-10-06): one `jobs`
      // read by the key's job-id stem, issued only for a job-id-shaped key,
      // then one `assets` read of every library row naming the key (review
      // round, decided 2026-10-07), which since the allow proof (decided
      // 2026-10-15) also carries how each row came to name it. Not part of
      // the relay rule — deliberate security lookups.
      HOLD,
      "jobs",
      "assets",
      "assets",
      "jobs[output_data->>imageUrl]",
      "jobs[output_data->>videoUrl]",
      "jobs[output_data->>audioUrl]",
      // A 3D model result's file or package (decided 2026-12-27): a deliberate addition on every
      // deployment, since the Library row filed from a model names the same file as its job.
      "jobs[output_data->>modelUrl]",
      "jobs[output_data->>modelArchiveUrl]",
      // A video's kept original (decided 2026-11-24): a Library row saved
      // from it must not take it from the job that names it.
      "jobs[output_data->>originalVideoUrl]",
      "assets",
    ])
  })

  it("issues the origin/dev sequence for a key OUTSIDE the job's family", async () => {
    // The verifier's failure 5: `isRelayedJob` used to fire here, adding a
    // sixth query ahead of the referrer probes.
    useDefault()
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: "videos/other.mp4", size_bytes: 10, job_id: NEAR_JOB, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })
    expect(tables).toEqual([
      // Whose object: no job-id stem, so only the library read (the row the
      // worker wrote for the key is the proof).
      HOLD,
      "assets",
      "assets",
      "jobs[output_data->>imageUrl]",
      "jobs[output_data->>videoUrl]",
      "jobs[output_data->>audioUrl]",
      // A 3D model result's file or package (decided 2026-12-27): a deliberate addition on every
      // deployment, since the Library row filed from a model names the same file as its job.
      "jobs[output_data->>modelUrl]",
      "jobs[output_data->>modelArchiveUrl]",
      // A video's kept original (decided 2026-11-24): a Library row saved
      // from it must not take it from the job that names it.
      "jobs[output_data->>originalVideoUrl]",
      "assets",
    ])
  })

  it("issues the origin/dev sequence for a caller that supplied no provenance columns", async () => {
    // `resolveAssetProvenance` used to pay an `assets:maybeSingle` for any
    // caller that did not select job_id AND relay_job_id.
    useDefault()
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: `images/${NEAR_JOB}.png`, size_bytes: 10 },
      blockOnOwnJobReferrers: true,
    })
    expect(tables).toEqual([
      // Whose object (lib/key-ownership.ts, decided 2026-10-06): one `jobs`
      // read by the key's job-id stem, issued only for a job-id-shaped key,
      // then one `assets` read of every library holding the key (review
      // round, decided 2026-10-07). Not part of the relay rule — deliberate
      // security lookups.
      HOLD,
      "jobs",
      "assets",
      "assets",
      "jobs[output_data->>imageUrl]",
      "jobs[output_data->>videoUrl]",
      "jobs[output_data->>audioUrl]",
      // A 3D model result's file or package (decided 2026-12-27): a deliberate addition on every
      // deployment, since the Library row filed from a model names the same file as its job.
      "jobs[output_data->>modelUrl]",
      "jobs[output_data->>modelArchiveUrl]",
      // A video's kept original (decided 2026-11-24): a Library row saved
      // from it must not take it from the job that names it.
      "jobs[output_data->>originalVideoUrl]",
      "assets",
    ])
  })
})

// Every delete reads its jobs' covers before the RPC (lib/job-cover/cover-release.ts,
// decided 2026-11-23): that one read, `jobs[COVER]`, is the cover's, not the relay
// rule's — the pins below hold that the relay rule adds nothing beside it.
describe("mainline query profile — workflow-delete", () => {
  beforeEach(() => {
    setCoverColumnPresentForTests(true)
    vi.mocked(supabase.from).mockImplementation(
      (table: string) => chain(table, () => ({ data: [], error: null })) as never,
    )
  })
  afterEach(() => setCoverColumnPresentForTests(false))

  it("issues NOTHING but the RPC for a job delete with no private media", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { deleted: true, baseUrls: [] }, error: null } as never)
    await deleteJobWithPrivateMedia({ jobId: NEAR_JOB, actorUserId: USER, isAdmin: false })
    expect(tables).toEqual(["jobs[COVER]"])
  })

  it("issues NOTHING but the RPC for a job delete WITH a private base", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { deleted: true, baseUrls: [`https://cdn.test/videos/${NEAR_JOB}-stitched.mp4`] },
      error: null,
    } as never)
    await deleteJobWithPrivateMedia({ jobId: NEAR_JOB, actorUserId: USER, isAdmin: false })
    expect(tables).toEqual(["jobs[COVER]"])
  })

  it("issues NOTHING but the RPC for a workflow delete WITH a private base", async () => {
    vi.mocked(supabase.rpc).mockResolvedValue({
      data: { deleted: true, baseUrls: ["https://cdn.test/videos/x-stitched.mp4"] },
      error: null,
    } as never)
    await deleteWorkflowWithPrivateMedia({ workflowId: "wf-1", userId: USER })
    expect(tables).toEqual(["jobs[COVER]"])
  })
})

describe("mainline query profile — POST /v1/media/delete, proof (b)", () => {
  it("issues assets(owned) >> jobs(imageUrl) >> assets(referrer) and nothing else", async () => {
    vi.mocked(supabase.from).mockImplementation(
      (table: string) =>
        chain(table, (filters, asked) => {
          // The output is the user's own job's (the allow proof); no library row names it.
          if (table === "jobs" && asked.select === "id, user_id") return ownObject(table, asked)!
          if (table === "assets") return { data: null, error: null, count: 0 }
          return { data: [], error: null, count: filters.includes("output_data->>imageUrl") ? 1 : 0 }
        }) as never,
    )

    const res = await deleteOwnedMediaByUrls(USER, [`https://cdn.test/images/${NEAR_JOB}.png`])

    expect(res.deleted).toHaveLength(1)
    // The third and fourth reads are whose object it is (lib/key-ownership.ts,
    // decided 2026-10-06; the library-holder read decided 2026-10-07):
    // deliberate security lookups, not part of the relay rule.
    expect(tables).toEqual(["assets", "jobs[output_data->>imageUrl]", "jobs", "assets", "assets"])
  })
})

describe("mainline query profile — deletableKeys (locations / objects / creatures / admin-locations)", () => {
  it("issues no query at all and returns the keys unchanged, in order", async () => {
    vi.mocked(supabase.from).mockImplementation(() => {
      throw new Error("must not query")
    })

    const keys = ["images/a.png", "videos/b.mp4"]
    await expect(deletableKeys(keys)).resolves.toEqual(keys)
    expect(tables).toEqual([])
    expect(vi.mocked(supabase.from)).not.toHaveBeenCalled()
  })
})

/**
 * The other half of the pin: with the gate ARMED the extra reads DO appear.
 * Without this a "pin" that passed because the code was deleted would look
 * identical to one that passed because the gate works.
 */
describe("armed, the same paths take the relay reads", () => {
  beforeEach(() => {
    relayGate.on = true
    answerHold()
    vi.mocked(supabase.from).mockImplementation(
      (table: string) =>
        chain(table, () => ({ data: [{ id: "asset-1" }], error: null, count: 0 })) as never,
    )
  })

  it("permanentlyDeleteAsset takes the job row read and the stem probe", async () => {
    await permanentlyDeleteAsset({
      userId: USER,
      asset: { id: "asset-1", r2_key: "videos/other.mp4", size_bytes: 10, job_id: NEAR_JOB, relay_job_id: null },
      blockOnOwnJobReferrers: true,
    })
    expect(tables.slice(0, 3)).toEqual([HOLD, "jobs", "jobs[STEM-PROBE]"])
  })

  it("deletableKeys takes the marker probe and then the stem probe", async () => {
    await deletableKeys(["images/a.png"])
    expect(tables).toEqual(["assets[RELAY-ROWS]", "jobs[STEM-PROBE]"])
  })

  it("the job scope of workflow-delete takes its pre-RPC job row read", async () => {
    setCoverColumnPresentForTests(true)
    vi.mocked(supabase.rpc).mockResolvedValue({ data: { deleted: true, baseUrls: [] }, error: null } as never)
    await deleteJobWithPrivateMedia({ jobId: NEAR_JOB, actorUserId: USER, isAdmin: false })
    setCoverColumnPresentForTests(false)
    expect(tables).toEqual(["jobs", "jobs[COVER]"])
  })
})

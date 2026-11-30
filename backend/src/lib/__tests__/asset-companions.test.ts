import { describe, it, expect, vi } from "vitest"

vi.mock("../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../config.js", () => ({ config: { R2_PUBLIC_URL: "https://r2.test.com" } }))

import { answerableAssetRow, companionsForRow, companionsOf, withoutCompanions } from "../asset-companions.js"

const JOB = "11111111-1111-4111-8111-111111111111"
const PRIMARY = `videos/${JOB}.mp4`

describe("companionsOf", () => {
  // The row's `companions` column (migration 864).
  it("keeps only entries in the row's own key family, each size a non-negative integer", () => {
    expect(
      companionsOf(
        {
          companions: [
            { key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 },
            { key: `videos/${JOB}-engine.mp4`, sizeBytes: 1 },
            { key: `videos/${JOB}-other.mp4`, sizeBytes: -5 },
            { key: "videos/22222222-2222-4222-8222-222222222222-engine.mp4", sizeBytes: 9 },
            { key: PRIMARY, sizeBytes: 9 },
            "not an entry",
            { sizeBytes: 9 },
          ],
        },
        PRIMARY,
      ),
    ).toEqual([
      { key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 },
      { key: `videos/${JOB}-other.mp4`, sizeBytes: 0 },
    ])
  })

  it("reads an uncounted entry as 0 bytes whatever size it names; one with no mark is charged as recorded", () => {
    expect(
      companionsOf(
        {
          companions: [
            { key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000, uncounted: true },
            { key: `videos/${JOB}-other.mp4`, sizeBytes: 5000, uncounted: "yes" },
          ],
        },
        PRIMARY,
      ),
    ).toEqual([
      { key: `videos/${JOB}-engine.mp4`, sizeBytes: 0, uncounted: true },
      { key: `videos/${JOB}-other.mp4`, sizeBytes: 5000 },
    ])
  })

  it("is empty without a key, without a row, or without the list", () => {
    expect(companionsOf({ companions: [{ key: `videos/${JOB}-engine.mp4` }] }, null)).toEqual([])
    expect(companionsOf(null, PRIMARY)).toEqual([])
    expect(companionsOf({ metadata: { name: "x" } }, PRIMARY)).toEqual([])
    expect(companionsOf({ companions: null, metadata: null }, PRIMARY)).toEqual([])
    expect(companionsOf({ companions: { key: `videos/${JOB}-engine.mp4` }, metadata: { companions: "x" } }, PRIMARY)).toEqual([])
  })

  // A row written before the column (until a later migration moves them), or
  // any row on a database without the column (staging runs ahead of
  // production's schema), holds them in `metadata`. Its delete still releases
  // and refunds them.
  it("reads a row whose companions are still in its metadata, under the same rules", () => {
    expect(
      companionsOf(
        { metadata: { thumbnail_url: "t.jpg", companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }, { key: PRIMARY, sizeBytes: 1 }] } },
        PRIMARY,
      ),
    ).toEqual([{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }])
    // A row read from a database before the column: no `companions` field at all.
    expect(companionsOf({ metadata: { companions: [{ key: `videos/${JOB}-part-1.mp4`, sizeBytes: 0, uncounted: true }] } }, PRIMARY)).toEqual([
      { key: `videos/${JOB}-part-1.mp4`, sizeBytes: 0, uncounted: true },
    ])
  })

  it("reads both places, the column first, each key once", () => {
    expect(
      companionsOf(
        {
          companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }],
          metadata: { companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 1 }, { key: `videos/${JOB}-part-1.mp4`, sizeBytes: 30 }] },
        },
        PRIMARY,
      ),
    ).toEqual([
      { key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 },
      { key: `videos/${JOB}-part-1.mp4`, sizeBytes: 30 },
    ])
  })
})

describe("answerableAssetRow", () => {
  it("answers a whole row without its companions column, its metadata without them, every other column as stored", () => {
    const row = {
      id: "a1",
      r2_url: "https://r2.test.com/x.mp4",
      is_library_item: true,
      companions: [{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }],
      metadata: { promoted_at: "now", companions: [{ key: `videos/${JOB}-part-1.mp4`, sizeBytes: 3 }] },
    }
    const answered = answerableAssetRow(row)
    expect(answered).toEqual({ id: "a1", r2_url: "https://r2.test.com/x.mp4", is_library_item: true, metadata: { promoted_at: "now" } })
    expect(JSON.stringify(answered)).not.toContain("engine")
    // The row keeps both.
    expect(row.companions).toHaveLength(1)
    expect(row.metadata.companions).toHaveLength(1)
  })

  it("answers a row read from a database without the column the same way", () => {
    expect(answerableAssetRow({ id: "a1", metadata: null })).toEqual({ id: "a1", metadata: {} })
  })
})

describe("withoutCompanions", () => {
  it("drops a caller's companions and keeps the rest", () => {
    expect(withoutCompanions({ name: "Song", companions: [{ key: "x" }] })).toEqual({ name: "Song" })
    expect(withoutCompanions(undefined)).toEqual({})
  })

  it("answers a stored row's metadata without them, never touching the row's own copy", () => {
    const stored = { thumbnail_url: "t.jpg", quality: "proxy", companions: [{ key: "videos/j-engine.mp4", sizeBytes: 4 }] }
    expect(withoutCompanions(stored)).toEqual({ thumbnail_url: "t.jpg", quality: "proxy" })
    // The row keeps them: its delete reads them as stored (companionsOf).
    expect(stored.companions).toEqual([{ key: "videos/j-engine.mp4", sizeBytes: 4 }])
  })

  it("reads anything but an object as no metadata", () => {
    for (const value of [null, undefined, "x", 3, [{ companions: [] }]]) expect(withoutCompanions(value)).toEqual({})
  })
})

describe("companionsForRow", () => {
  const sizeOf = async () => ({ bytes: 7000, uncounted: false })
  it("records the job's own canonical key with its size", async () => {
    await expect(
      companionsForRow(JOB, { engineVideoUrl: `https://r2.test.com/videos/${JOB}-engine.mp4` }, "video", PRIMARY, sizeOf),
    ).resolves.toEqual([{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }])
  })

  it("records the same file under a delivered-resolution run's server-only key", async () => {
    await expect(
      companionsForRow(JOB, { __castSwapEngineVideoUrl: `https://r2.test.com/videos/${JOB}-engine.mp4` }, "video", PRIMARY, sizeOf),
    ).resolves.toEqual([{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 }])
    // Named under both keys: recorded once.
    const url = `https://r2.test.com/videos/${JOB}-engine.mp4`
    await expect(companionsForRow(JOB, { engineVideoUrl: url, __castSwapEngineVideoUrl: url }, "video", PRIMARY, sizeOf)).resolves.toEqual([
      { key: `videos/${JOB}-engine.mp4`, sizeBytes: 7000 },
    ])
  })

  it("records an uncounted file as never charged: size 0, marked, still a companion to delete", async () => {
    const uncounted = async () => ({ bytes: 0, uncounted: true })
    await expect(
      companionsForRow(JOB, { __castSwapEngineVideoUrl: `https://r2.test.com/videos/${JOB}-engine.mp4` }, "video", PRIMARY, uncounted),
    ).resolves.toEqual([{ key: `videos/${JOB}-engine.mp4`, sizeBytes: 0, uncounted: true }])
  })

  it.each([
    `videos/../videos/${JOB}-engine.mp4`,
    `videos//${JOB}-engine.mp4`,
    `videos/${JOB}-engine%2e.mp4`,
    `videos/${JOB}-engine.mp4?x=1`,
  ])("refuses to record a non-canonical key (%s)", async (key) => {
    await expect(companionsForRow(JOB, { engineVideoUrl: `https://r2.test.com/${key}` }, "video", PRIMARY, sizeOf)).resolves.toEqual([])
  })

  it("records nothing for another row type or a job without the field", async () => {
    await expect(companionsForRow(JOB, { engineVideoUrl: `https://r2.test.com/videos/${JOB}-engine.mp4` }, "image", PRIMARY, sizeOf)).resolves.toEqual([])
    await expect(companionsForRow(JOB, {}, "video", PRIMARY, sizeOf)).resolves.toEqual([])
  })
})

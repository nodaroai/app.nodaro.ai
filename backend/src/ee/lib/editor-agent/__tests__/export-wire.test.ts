/**
 * What the server holds a finished export to before it keeps it: the Media
 * file is a video of the person's own, not under a content restriction, made
 * since the export began, with its name and size read from its row; the
 * version is one of the session's own project, labelled Exported and cut since
 * the export began. The database is a small table the query's own filters run
 * over, so a filter left out lets a wrong row through.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

type Row = Record<string, unknown>
const tables: Record<string, Row[]> = {}
const projects = new Map<string, string>()

vi.mock("../../../../lib/supabase.js", () => {
  const from = (table: string) => {
    const filters: Array<(row: Row) => boolean> = []
    const builder = {
      select: () => builder,
      eq: (col: string, value: unknown) => (filters.push((row) => row[col] === value), builder),
      is: (col: string, value: unknown) => (filters.push((row) => (row[col] ?? null) === value), builder),
      maybeSingle: async () => {
        const hits = (tables[table] ?? []).filter((row) => filters.every((keep) => keep(row)))
        return { data: hits[0] ?? null, error: null }
      },
    }
    return builder
  }
  return { supabase: { from } }
})
vi.mock("../../editor-projects/rows.js", () => ({
  readProject: async (userId: string, id: string) => (projects.get(id) === userId ? { id } : null),
}))

const { CLOCK_SKEW_MS, endReasonOf, verifiedExportAsset, verifiedExportVersion } = await import("../export-wire.js")
const { RESTRICTED_ASSET_COLUMN } = await import("../../../../lib/content-restrictions-column.js")

const ME = "00000000-0000-4000-8000-000000000001"
const OTHER = "00000000-0000-4000-8000-000000000002"
const PROJECT = "00000000-0000-4000-8000-0000000000a1"
const THEIRS = "00000000-0000-4000-8000-0000000000a2"
const SINCE = Date.parse("2026-12-18T10:00:00.000Z")
const at = (ms: number) => new Date(SINCE + ms).toISOString()
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

beforeEach(() => {
  tables.assets = [
    { id: id(1), user_id: ME, type: "video", filename: "edit.mp4", size_bytes: 4_200, created_at: at(5_000) },
    { id: id(2), user_id: OTHER, type: "video", filename: "theirs.mp4", size_bytes: 1, created_at: at(5_000) },
    { id: id(3), user_id: ME, type: "image", filename: "still.png", size_bytes: 1, created_at: at(5_000) },
    { id: id(4), user_id: ME, type: "video", filename: "old.mp4", size_bytes: 1, created_at: at(-CLOCK_SKEW_MS - 1) },
    { id: id(5), user_id: ME, type: "video", filename: "held.mp4", size_bytes: 1, created_at: at(5_000), [RESTRICTED_ASSET_COLUMN]: "2026-12-18T10:00:01Z" },
    { id: id(6), user_id: ME, type: "video", filename: "skew.mp4", size_bytes: 9, created_at: at(-CLOCK_SKEW_MS + 1) },
  ]
  tables.editor_project_versions = [
    { project_id: PROJECT, number: 12, label: "Exported", created_at: at(60_000) },
    { project_id: PROJECT, number: 11, label: "Manual edit", created_at: at(60_000) },
    { project_id: PROJECT, number: 3, label: "Exported", created_at: at(-CLOCK_SKEW_MS - 1) },
    { project_id: THEIRS, number: 12, label: "Exported", created_at: at(60_000) },
  ]
  projects.clear()
  projects.set(PROJECT, ME)
  projects.set(THEIRS, OTHER)
})

describe("the finished export's Media file", () => {
  it("is the person's own video, its name and size read from its row, the shape from the tab", async () => {
    expect(await verifiedExportAsset(ME, id(1), SINCE, { seconds: 9, width: 1920, height: 1080 })).toEqual({
      assetId: id(1),
      name: "edit.mp4",
      bytes: 4_200,
      seconds: 9,
      width: 1920,
      height: 1080,
    })
  })

  it("is refused when another account's, not a video, under a restriction, or made before the export began", async () => {
    expect(await verifiedExportAsset(ME, id(2), SINCE, {})).toBeNull()
    expect(await verifiedExportAsset(ME, id(3), SINCE, {})).toBeNull()
    expect(await verifiedExportAsset(ME, id(4), SINCE, {})).toBeNull()
    expect(await verifiedExportAsset(ME, id(5), SINCE, {})).toBeNull()
    expect(await verifiedExportAsset(ME, "not-an-id", SINCE, {})).toBeNull()
  })

  it(`allows only the clocks' difference (${CLOCK_SKEW_MS} ms) before the export's start`, async () => {
    expect(CLOCK_SKEW_MS).toBeLessThanOrEqual(10_000)
    expect((await verifiedExportAsset(ME, id(6), SINCE, {}))?.bytes).toBe(9)
  })
})

describe("the version the page cut", () => {
  it("is kept when the session's own project has it, labelled Exported and cut since the export began", async () => {
    expect(await verifiedExportVersion(ME, PROJECT, 12, SINCE)).toEqual({ version: { number: 12 }, versionNote: null })
    expect(await verifiedExportVersion(ME, PROJECT, undefined, SINCE)).toEqual({ version: null, versionNote: "not_saved" })
  })

  it("is not when the label differs, it is older than the export, the project is another's, or there is none", async () => {
    expect((await verifiedExportVersion(ME, PROJECT, 11, SINCE)).versionNote).toBe("not_verified")
    expect((await verifiedExportVersion(ME, PROJECT, 3, SINCE)).versionNote).toBe("not_verified")
    expect((await verifiedExportVersion(ME, THEIRS, 12, SINCE)).versionNote).toBe("not_verified")
    expect((await verifiedExportVersion(ME, PROJECT, 99, SINCE)).versionNote).toBe("not_verified")
    expect((await verifiedExportVersion(ME, null, 12, SINCE)).versionNote).toBe("not_verified")
  })
})

describe("the reason a refused start is kept with", () => {
  it("comes from the closed list; any other code is refused", () => {
    expect(endReasonOf("revision_changed")).toBe("revision_changed")
    expect(endReasonOf("export_unavailable_here")).toBe("unavailable_here")
    expect(endReasonOf("tab_not_connected")).toBe("tab_not_connected")
    expect(endReasonOf("something the tab made up")).toBe("refused")
    expect(endReasonOf("__proto__")).toBe("refused")
  })
})

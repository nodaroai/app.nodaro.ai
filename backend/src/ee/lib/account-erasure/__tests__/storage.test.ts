import { beforeEach, describe, expect, it, vi } from "vitest"

const USER = "00000000-0000-4000-8000-0000000000b1"
const JOB = "00000000-0000-4000-8000-0000000000c1"

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  failTable: null as string | null,
}))
const objects = vi.hoisted(() => ({ byPrefix: {} as Record<string, string[]> }))
const owned = vi.hoisted(() => ({ theirs: new Set<string>() }))
const deletes = vi.hoisted(() => ({ calls: [] as string[][], editor: [] as string[] }))

vi.mock("@/lib/config.js", () => ({ config: { R2_PUBLIC_URL: "https://cdn.test" } }))

vi.mock("@/lib/supabase.js", () => {
  const query = (table: string) => {
    const filters: Array<(r: Record<string, unknown>) => boolean> = []
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      gt: (c: string, v: string) => (filters.push((r) => String(r[c]) > v), q),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
      order: () => q,
      limit: () => q,
      then: (res: (x: unknown) => unknown) =>
        res(
          db.failTable === table
            ? { data: null, error: { message: "boom" } }
            : { data: (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null },
        ),
    }
    return q
  }
  return { supabase: { from: (t: string) => query(t) } }
})

vi.mock("@/lib/storage.js", () => ({
  listObjectsByPrefix: vi.fn(async (p: string) => objects.byPrefix[p] ?? []),
}))
vi.mock("@/lib/key-ownership.js", () => ({
  keysUserMayDelete: vi.fn(async (_u: string, keys: string[]) => new Set(keys.filter((k) => owned.theirs.has(k)))),
}))
vi.mock("@/lib/storage-delete.js", () => ({
  deleteKeysRecordingFailures: vi.fn(async (keys: string[]) => {
    deletes.calls.push(keys)
    return { deleted: keys.length, errors: 0, notDeleted: [], kept: [], failed: [] }
  }),
}))
vi.mock("@/ee/lib/editor-projects/bucket.js", () => ({
  editorProjectsStore: () => ({ delete: async (k: string) => (deletes.editor.push(k), "deleted") }),
}))

import { accountPrefixes, deleteStorage, planStorage } from "../storage.js"

const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() } as never

beforeEach(() => {
  db.failTable = null
  db.tables = {
    characters: [{ id: "char-1", user_id: USER }],
    assets: [{ id: "a1", user_id: USER, r2_key: "uploads/images/asset.png", r2_url: null, metadata: { thumbnail_url: "https://cdn.test/uploads/images/asset_thumb.png" } }],
    jobs: [
      {
        id: JOB,
        user_id: USER,
        output_data: { url: `https://cdn.test/images/${JOB}.png`, input: "https://cdn.test/images/someone-elses.png" },
        restricted_output_data: null,
        server_output: { stored: { [`videos/${JOB}-master.mp4`]: 10 } },
      },
    ],
    editor_projects: [{ id: "p1", user_id: USER, blob_key: `editor-projects/${USER}/p1/a.json.gz` }],
    editor_project_versions: [{ project_id: "p1", blob_key: `editor-projects/${USER}/p1/v-1.json.gz` }],
  }
  objects.byPrefix = {
    [`uploads/image/${USER}/`]: [`uploads/image/${USER}/x.png`],
    [`telegram/${USER}/`]: [`telegram/${USER}/1-photo.jpg`],
    "character-training/char-1/": ["character-training/char-1/1.zip"],
  }
  owned.theirs = new Set(["uploads/images/asset.png", `images/${JOB}.png`, `videos/${JOB}-master.mp4`])
  deletes.calls = []
  deletes.editor = []
})

describe("account storage", () => {
  it("lists the account's own folders", () => {
    const p = accountPrefixes(USER)
    expect(p).toContain(`uploads/video/${USER}/`)
    expect(p).toContain(`uploads/handoff/audio/${USER}/`)
    expect(p).toContain(`user-clones/${USER}/`)
    expect(p).toContain(`telegram/${USER}/`)
    expect(p.every((x) => x.endsWith(`${USER}/`))).toBe(true)
  })

  it("plans folder objects whole, and row-named files only when provably theirs alone", async () => {
    const plan = await planStorage(USER, log)
    expect(new Set(plan.keys)).toEqual(
      new Set([
        `uploads/image/${USER}/x.png`,
        `telegram/${USER}/1-photo.jpg`,
        "character-training/char-1/1.zip",
        "uploads/images/asset.png",
        `images/${JOB}.png`,
        `videos/${JOB}-master.mp4`,
      ]),
    )
    // The thumbnail is not provably theirs alone: kept and counted. Another job's file is never a candidate.
    expect(plan.keptShared).toBe(1)
    expect(plan.keys).not.toContain("images/someone-elses.png")
    expect(plan.editorKeys).toEqual([`editor-projects/${USER}/p1/a.json.gz`, `editor-projects/${USER}/p1/v-1.json.gz`])
  })

  it("throws when the rows naming the files cannot be read: nothing is guessed", async () => {
    db.failTable = "jobs"
    await expect(planStorage(USER, log)).rejects.toThrow(/jobs could not be read/i)
  })

  it("deletes through the recording funnel and the editor bucket", async () => {
    const plan = await planStorage(USER, log)
    const out = await deleteStorage(plan, log)
    expect(deletes.calls.flat().sort()).toEqual([...plan.keys].sort())
    expect(deletes.editor).toEqual(plan.editorKeys)
    expect(out).toMatchObject({ deleted: plan.keys.length, editorDeleted: 2, editorFailed: 0, failed: [] })
  })
})

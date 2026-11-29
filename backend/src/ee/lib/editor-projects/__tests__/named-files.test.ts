/**
 * The names of our stored files a video-editor project's content holds
 * (decided 2026-11-23, migration 858): read on the heavy-work thread from the
 * exact text the backend stores, recorded with the save and with every version,
 * and read once for the projects saved before (named-files-backfill.ts). A job
 * deleted for good asks the database for them before it removes a file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { gzipSync } from "node:zlib"

const h = vi.hoisted(() => ({
  rpcCalls: [] as Array<[string, Record<string, unknown>]>,
  /** How editor_project_save answers: "new" knows p_named_files; "old" does not (a database before 858). */
  saveForm: "new" as "new" | "old",
  inserts: [] as Array<Record<string, unknown>>,
  versionsColumn: true,
  projects: [] as Array<{ id: string; user_id: string; blob_key: string | null; named_files: string[] | null }>,
  versions: [] as Array<{ id: string; project_id: string; blob_key: string; named_files: string[] | null }>,
  updates: [] as Array<{ table: string; values: Record<string, unknown>; filters: Array<[string, string, unknown]> }>,
}))

function selectChain(table: string) {
  const filters: Array<[string, string, unknown]> = []
  const rowsOf = () => (table === "editor_projects" ? h.projects : h.versions) as Array<Record<string, unknown>>
  const chain: Record<string, unknown> = {}
  const result = () => {
    let rows = rowsOf()
    for (const [op, col, value] of filters) {
      if (op === "is") rows = rows.filter((r) => r[col] === value)
      if (op === "gt") rows = rows.filter((r) => String(r[col]) > String(value))
      if (op === "in") rows = rows.filter((r) => (value as unknown[]).includes(r[col]))
    }
    return { data: [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id))), error: null }
  }
  chain.is = (col: string, value: unknown) => { filters.push(["is", col, value]); return chain }
  chain.gt = (col: string, value: unknown) => { filters.push(["gt", col, value]); return chain }
  chain.order = () => chain
  chain.limit = () => chain
  chain.in = (col: string, value: unknown) => { filters.push(["in", col, value]); return Promise.resolve(result()) }
  chain.then = (resolve: (v: unknown) => void) => resolve(result())
  return chain
}

vi.mock("../../../../lib/supabase.js", () => ({
  supabase: {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      h.rpcCalls.push([name, args])
      if (name === "editor_project_save") {
        if (h.saveForm === "old" && "p_named_files" in args) return { data: null, error: { code: "PGRST202", message: "Could not find the function public.editor_project_save" } }
        return { data: [{ revision: 2, saved: true, previous_blob_key: null }], error: null }
      }
      return { data: null, error: { message: `unexpected ${name}` } }
    }),
    from: vi.fn((table: string) => ({
      insert: (values: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            if (!h.versionsColumn && "named_files" in values) return { data: null, error: { code: "PGRST204", message: `Could not find the 'named_files' column of '${table}'` } }
            h.inserts.push({ table, ...values })
            return { data: { number: values.number, id: PROJECT, name: values.name, revision: 0 }, error: null }
          },
        }),
      }),
      select: () => selectChain(table),
      update: (values: Record<string, unknown>) => {
        const entry = { table, values, filters: [] as Array<[string, string, unknown]> }
        h.updates.push(entry)
        const chain: Record<string, unknown> = {}
        chain.eq = (col: string, value: unknown) => { entry.filters.push(["eq", col, value]); return chain }
        chain.is = (col: string, value: unknown) => { entry.filters.push(["is", col, value]); return chain }
        chain.then = (resolve: (v: unknown) => void) => resolve({ error: null })
        return chain
      },
    })),
  },
}))

import { __restartHeavyWorkersForTests, canonicalContent, fileNames } from "../heavy.js"
import { canonicalJson, contentHash } from "../canonical.js"
import { createProject, insertVersion, saveProject } from "../rows.js"
import { backfillEditorProjectNames } from "../named-files-backfill.js"
import { EditorProjectRefusal } from "../refusal.js"
import type { EditorProjectsStore } from "../bucket.js"

const USER = "aaaaaaaa-1111-4222-8333-444444444444"
const PROJECT = vi.hoisted(() => "bbbbbbbb-1111-4222-8333-444444444444")
const NAME = "0f8b2c4d-1111-4222-8333-444455556666.mp4"
const CONTENT = { clips: [{ src: `https://cdn.test/videos/${NAME}` }, { src: "https://elsewhere.test/a.mp4" }] }
const log = { warn: vi.fn(), info: vi.fn() } as never

beforeEach(() => {
  h.rpcCalls = []
  h.saveForm = "new"
  h.inserts = []
  h.versionsColumn = true
  h.projects = []
  h.versions = []
  h.updates = []
})
afterEach(async () => {
  await __restartHeavyWorkersForTests()
})

describe("the names a project's content holds, read on the heavy-work thread", () => {
  it("a save's canonical content answers the names its text holds", async () => {
    const text = canonicalJson(CONTENT)
    const result = await canonicalContent(gzipSync(Buffer.from(text, "utf8")), contentHash(text))
    expect(result.names).toEqual([NAME])
  })

  it("a stored file answers its names; one that does not inflate answers none (null)", async () => {
    expect(await fileNames(gzipSync(Buffer.from(JSON.stringify(CONTENT), "utf8")))).toEqual([NAME])
    expect(await fileNames(Buffer.from("not gzip"))).toBeNull()
  })
})

describe("the names are recorded with the content", () => {
  const save = (namedFiles?: readonly string[]) =>
    saveProject({ userId: USER, id: PROJECT, holder: "tab", hash: "a".repeat(64), sizeBytes: 10, blobKey: "k", ...(namedFiles ? { namedFiles } : {}) })

  it("a save passes them to editor_project_save", async () => {
    await save([NAME])
    expect(h.rpcCalls).toEqual([["editor_project_save", expect.objectContaining({ p_named_files: [NAME] })]])
  })

  it("a database without migration 858's form takes the save without them (their names are then unknown)", async () => {
    h.saveForm = "old"
    expect((await save([NAME])).saved).toBe(true)
    expect(h.rpcCalls.map(([, args]) => "p_named_files" in args)).toEqual([true, false])
  })

  it("a new project names nothing ([]), so it never holds back a deleted job's files; without the column it is made without it", async () => {
    await createProject(USER, "p")
    expect(h.inserts[0]).toMatchObject({ table: "editor_projects", named_files: [] })
    h.versionsColumn = false
    await createProject(USER, "p")
    expect(h.inserts[1]).not.toHaveProperty("named_files")
  })

  it("a version row carries them; a database without the column takes the row without them", async () => {
    const version = { number: 1, label: "v", author: "me", kind: "full" as const, base_number: null, content_hash: "a".repeat(64), size_bytes: 1, blob_key: "k", named_files: [NAME] }
    await insertVersion(PROJECT, version)
    expect(h.inserts[0]).toMatchObject({ named_files: [NAME] })
    h.versionsColumn = false
    await insertVersion(PROJECT, version)
    expect(h.inserts[1]).not.toHaveProperty("named_files")
  })
})

describe("the one-off read of projects saved before migration 858", () => {
  const projectKey = `editor-projects/${USER}/${PROJECT}/11111111-2222-4333-8444-555555555555.json.gz`
  const versionKey = `editor-projects/${USER}/${PROJECT}/v-11111111-2222-4333-8444-555555555556.json.gz`
  const store = (files: Record<string, Buffer | "fails" | "too-large">): EditorProjectsStore => ({
    put: vi.fn(),
    exists: vi.fn(),
    stream: vi.fn(),
    delete: vi.fn(),
    read: vi.fn(async (key: string) => {
      const file = files[key]
      if (file === "fails") throw new Error("storage down")
      if (file === "too-large") throw new EditorProjectRefusal(413, "too_large")
      return file ?? null
    }),
  })

  it("writes each row's names only while it still names that file and has none", async () => {
    h.projects = [{ id: PROJECT, user_id: USER, blob_key: projectKey, named_files: null }]
    h.versions = [{ id: "v1", project_id: PROJECT, blob_key: versionKey, named_files: null }]
    const gz = gzipSync(Buffer.from(JSON.stringify(CONTENT), "utf8"))
    const result = await backfillEditorProjectNames(store({ [projectKey]: gz, [versionKey]: gz }), log)
    expect(result).toEqual({ filled: 2, left: 0 })
    expect(h.updates).toEqual([
      { table: "editor_projects", values: { named_files: [NAME] }, filters: [["eq", "id", PROJECT], ["is", "named_files", null], ["eq", "blob_key", projectKey]] },
      { table: "editor_project_versions", values: { named_files: [NAME] }, filters: [["eq", "id", "v1"], ["eq", "blob_key", versionKey], ["is", "named_files", null]] },
    ])
  })

  it("a file that is gone, too large, or not the project's own names nothing; one that cannot be read now is left for the next pass", async () => {
    h.projects = [
      { id: PROJECT, user_id: USER, blob_key: projectKey, named_files: null },
      { id: "cccccccc-1111-4222-8333-444444444444", user_id: USER, blob_key: "elsewhere/x.json.gz", named_files: null },
    ]
    h.versions = [
      { id: "v1", project_id: PROJECT, blob_key: versionKey, named_files: null },
      { id: "v2", project_id: PROJECT, blob_key: `editor-projects/${USER}/${PROJECT}/v-11111111-2222-4333-8444-555555555557.json.gz`, named_files: null },
    ]
    const result = await backfillEditorProjectNames(store({ [projectKey]: "too-large", [versionKey]: "fails" }), log)
    expect(result).toEqual({ filled: 3, left: 1 })
    expect(h.updates.map((u) => u.values.named_files)).toEqual([[], [], []])
  })
})

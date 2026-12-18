// A project a connected app saves may name only the person's OWN media files (ee/lib/editor-projects/own-media.ts),
// on every route that makes content current: a whole save, a patch and a restore. Only what the save ADDS to the
// stored content is asked; an address the project already holds never fails an app's later save. "Not theirs" and
// "no such file" answer alike. A person's own saves are not held. The address rule itself (where a file is) is in
// `editor-projects-app-addresses.test.ts`.
// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase.js", async () => ({
  supabase: (await import("./editor-projects-media-owners.js")).supabaseWithMediaOwners((await import("./editor-projects-fakes.js")).fakeSupabase),
}))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import { db, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { MAX_ADDED_MEDIA_FILES } from "../../lib/editor-projects/own-media.js"
import { editorSavedForm } from "../../lib/editor-projects/__tests__/editor-saved-form.js"
import { OWNER, STRANGER, jobOf, mediaOwners, recordedBy, resetMediaOwners, uploadedBy } from "./editor-projects-media-owners.js"
import { ME, OTHER, TAB, asCaller, onAnotherInstance, envelope, heldProject, json, patchFile, putFile, saveWhole, savedText, startApp, stopApp, type Caller } from "./editor-projects-harness.js"

const OWN = "https://media.example.com"
const APP: Caller = { kind: "app", scopes: ["editor:read", "editor:write"] }
const SESSION: Caller = { kind: "session" }

const MY_JOB = "f0000000-0000-4000-8000-00000000a001"
const THEIR_JOB = "f0000000-0000-4000-8000-00000000b002"
/** Files on this deployment's storage, by who made them. */
const FILES = {
  myUpload: `${OWN}/uploads/videos/a0000000-0000-4000-8000-000000000001.mp4`,
  myOutput: `${OWN}/videos/${MY_JOB}.mp4`,
  myAgentUpload: `${OWN}/uploads/video/${OWNER}/a0000000-0000-4000-8000-000000000002.mp4`,
  theirUpload: `${OWN}/uploads/videos/b0000000-0000-4000-8000-000000000001.mp4`,
  theirOutput: `${OWN}/videos/${THEIR_JOB}.mp4`,
  theirAgentUpload: `${OWN}/uploads/video/${STRANGER}/b0000000-0000-4000-8000-000000000002.mp4`,
  myLibraryPointer: `${OWN}/uploads/videos/c0000000-0000-4000-8000-000000000001.mp4`,
  nowhere: `${OWN}/uploads/videos/d0000000-0000-4000-8000-000000000001.mp4`,
} as const
const keyOf = (url: string) => url.slice(OWN.length + 1)

let envBefore: { publicUrl: string | undefined; fallback: string | undefined }
beforeEach(async () => {
  envBefore = { publicUrl: process.env.R2_PUBLIC_URL, fallback: process.env.R2_PUBLIC_FALLBACK_DOMAIN }
  process.env.R2_PUBLIC_URL = OWN
  delete process.env.R2_PUBLIC_FALLBACK_DOMAIN
  resetMediaOwners()
  uploadedBy(OWNER, keyOf(FILES.myUpload))
  jobOf(OWNER, MY_JOB)
  uploadedBy(STRANGER, keyOf(FILES.theirUpload))
  jobOf(STRANGER, THEIR_JOB)
  recordedBy(OWNER, keyOf(FILES.myLibraryPointer))
  await startApp()
})
afterEach(async () => {
  await stopApp()
  if (envBefore.publicUrl === undefined) delete process.env.R2_PUBLIC_URL
  else process.env.R2_PUBLIC_URL = envBefore.publicUrl
  if (envBefore.fallback === undefined) delete process.env.R2_PUBLIC_FALLBACK_DOMAIN
  else process.env.R2_PUBLIC_FALLBACK_DOMAIN = envBefore.fallback
})

const entry = (assetUrl: string | null, name = "clip.mp4") => ({ ref: "", name, type: "video/mp4", assetUrl })
const project = (media: Record<string, unknown>, name = "Cut") => ({ format: 1, projectJson: { project: { name } }, media })

/** The database functions that write: a save, a claim, a release. */
const WRITES: ReadonlySet<string> = new Set(["editor_project_save", "editor_project_claim", "editor_project_release"])
const stateOf = () =>
  structuredClone({
    projects: db.projects,
    versions: db.versions,
    objects: [...storage.objects.keys()].sort(),
    puts: storage.puts.length,
    deleted: storage.deleted.length,
    writes: db.rpcCalls.filter((c) => WRITES.has(c.name)).length,
  })

function expectRefusedAt(res: { statusCode: number; body: string }, path: string) {
  expect(res.statusCode, res.body).toBe(422)
  const body = JSON.parse(res.body) as { error: string; message: string }
  expect(Object.keys(body).sort()).toEqual(["error", "message"])
  expect(body.error).toBe("address_not_allowed")
  expect(body.message.startsWith(`${path}: `), body.message).toBe(true)
  // Never the value.
  expect(res.body).not.toMatch(/https?:|uploads|videos/)
}

/**
 * A project of mine this tab holds whose saved content names `kept` (saved by the person's own session, which is not
 * held), with a version 1 holding `old` (also the session's): each route below sends `next`, as an app.
 */
async function scene(kept: Record<string, unknown>, old: Record<string, unknown> = kept): Promise<{ p: ProjectRow; base: ReturnType<typeof envelope> }> {
  const p = heldProject()
  let base = envelope(null)
  await asCaller(SESSION, async () => {
    await saveWhole(p, project(old, "Old"))
    expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Old", author: "you", holder: TAB })).statusCode).toBe(200)
    base = await saveWhole(p, project(kept))
  })
  return { p, base }
}

/** Each route that makes content current, sending content whose media are `media` (a restore: version 1's, set up by `scene`). */
const ROUTES: Readonly<Record<string, (s: Awaited<ReturnType<typeof scene>>, media: Record<string, unknown>) => ReturnType<typeof json>>> = {
  PUT: ({ p }, media) => {
    const next = envelope(project(media, "Next"))
    return putFile(p.id, next.gz, next.hash)
  },
  PATCH: ({ p, base }, media) => patchFile(p.id, [{ op: "replace", path: "/media", value: media }, { op: "replace", path: "/projectJson/project/name", value: "Next" }], base.hash, envelope(project(media, "Next")).hash),
  RESTORE: ({ p }) => json("POST", `/v1/editor-projects/${p.id}/versions/1/restore`, { holder: TAB }),
}

describe("a connected app's save may add only the person's own media files", () => {
  for (const [route, send] of Object.entries(ROUTES)) {
    for (const file of ["theirUpload", "theirOutput", "theirAgentUpload", "myLibraryPointer", "nowhere"] as const) {
      it(`${route}: adding ${file} is refused at its entry's path; nothing is stored, cut or released`, async () => {
        const media = { m1: entry(FILES.myUpload), m2: entry(FILES[file]) }
        const s = await scene({ m1: entry(FILES.myUpload) }, media)
        const before = stateOf()
        const text = savedText(s.p)
        const res = await asCaller(APP, () => send(s, media))
        expectRefusedAt(res, "media.m2.assetUrl")
        expect(stateOf()).toEqual(before)
        expect(savedText(s.p)).toBe(text)
        expect(s.p.holder_id).toBe(TAB)
      })
    }

    it(`${route}: another person's file and a file that does not exist are answered alike`, async () => {
      const answers: string[] = []
      for (const file of [FILES.theirUpload, FILES.theirOutput, FILES.nowhere]) {
        const media = { m2: entry(file) }
        const s = await scene({}, media)
        const res = await asCaller(APP, () => send(s, media))
        answers.push(`${res.statusCode} ${res.body}`)
      }
      expect(new Set(answers).size, answers.join("\n")).toBe(1)
    })

    it(`${route}: the person's own files, whoever made them (an upload, a job's output, an agent's upload), are stored`, async () => {
      const media = { m1: entry(FILES.myUpload), m2: entry(FILES.myOutput), m3: entry(FILES.myAgentUpload) }
      const s = await scene({}, media)
      const res = await asCaller(APP, () => send(s, media))
      expect(res.statusCode, res.body).toBe(200)
    })

    it(`${route}: the same content from the person's own session is stored`, async () => {
      const media = { m1: entry(FILES.theirUpload) }
      const s = await scene({}, media)
      const res = await asCaller(SESSION, () => send(s, media))
      expect(res.statusCode, res.body).toBe(200)
    })

    it(`${route}: a file the stored content already names is not asked again, under any media id`, async () => {
      // The person's own session put another person's file in the project; the app's save keeps it (moved to a new id).
      const kept = { m1: entry(FILES.theirUpload) }
      const media = { m9: entry(FILES.theirUpload, "renamed.mp4"), m2: entry(FILES.myUpload) }
      const s = await scene(kept, media)
      mediaOwners.asked.length = 0
      const res = await asCaller(APP, () => send(s, media))
      expect(res.statusCode, res.body).toBe(200)
      // Only what was added was asked: my upload, and nothing about the kept file.
      expect(mediaOwners.asked).toContain(keyOf(FILES.myUpload))
      expect(mediaOwners.asked.filter((v) => v.includes("b0000000"))).toEqual([])
    })

    it(`${route}: a lookup that fails stores nothing (500)`, async () => {
      const media = { m2: entry(FILES.myUpload) }
      const s = await scene({}, media)
      const before = stateOf()
      mediaOwners.failure = { message: "connection reset" }
      const res = await asCaller(APP, () => send(s, media))
      expect(res.statusCode, res.body).toBe(500)
      expect(stateOf()).toEqual(before)
    })
  }

  it("RESTORE: a version stored as a difference is asked as a whole version is", async () => {
    const FIXTURE = fileURLToPath(new URL("../../lib/editor-agent/__tests__/fixtures/realistic-project.json", import.meta.url))
    const value = editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8"))) as { media: Record<string, Record<string, unknown>>; projectJson: { project: { name: string } } }
    for (const m of Object.values(value.media)) if (typeof m.assetUrl === "string") uploadedBy(OWNER, keyOf(m.assetUrl))
    const id = Object.keys(value.media).sort()[0]!
    const theirs = structuredClone(value)
    theirs.media[id]!.assetUrl = FILES.theirUpload
    const later = structuredClone(value)
    later.projectJson.project.name = "Later"
    const p = heldProject()
    await asCaller(SESSION, async () => {
      await saveWhole(p, value)
      expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Base", author: "you", holder: TAB })).statusCode).toBe(200)
      await saveWhole(p, theirs)
      expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Theirs", author: "you", holder: TAB })).statusCode).toBe(200)
      await saveWhole(p, later)
    })
    expect(db.versions.find((v) => v.project_id === p.id && v.number === 2)?.kind).toBe("patch")
    const before = stateOf()
    const res = await asCaller(APP, () => json("POST", `/v1/editor-projects/${p.id}/versions/2/restore`, { holder: TAB }))
    expectRefusedAt(res, `media.${id}.assetUrl`)
    expect(stateOf()).toEqual(before)
  })

  it("a save that adds no media file asks nothing", async () => {
    const kept = { m1: entry(FILES.theirUpload), m2: entry(FILES.myUpload) }
    const s = await scene(kept)
    mediaOwners.reads.length = 0
    await asCaller(APP, async () => {
      expect((await ROUTES.PUT!(s, kept)).statusCode).toBe(200)
    })
    expect(mediaOwners.reads).toEqual([])
  })

  it("a save of the content already saved (a retry, a version cut, a release) adds nothing and asks nothing", async () => {
    const s = await scene({ m1: entry(FILES.theirUpload), m2: entry(FILES.myLibraryPointer) })
    const same = envelope(project({ m1: entry(FILES.theirUpload), m2: entry(FILES.myLibraryPointer) }))
    expect(same.hash).toBe(s.base.hash)
    mediaOwners.reads.length = 0
    await asCaller(APP, async () => {
      const res = await putFile(s.p.id, same.gz, same.hash, { "x-cut-version": "Kept", "x-release": "1" })
      expect(res.statusCode, res.body).toBe(200)
      expect(res.json()).toMatchObject({ saved: false, released: true })
    })
    expect(mediaOwners.reads).toEqual([])
  })

  // Two saves of the app's at once: one removes a file the project held, the other (judged against the content that
  // still held it) would put it back. The second lands only while the content it was judged against is still the
  // saved one; otherwise 409 base_mismatch, and its retry is judged against what is saved then.
  for (const [what, sent] of [
    ["the content it read again (the same hash, which asks nothing)", project({ m1: entry(FILES.theirUpload) })],
    ["changed content that keeps the file", project({ m1: entry(FILES.theirUpload) }, "Renamed")],
  ] as const) {
    it(`a whole save of ${what} does not land after another save removed the file`, async () => {
      const s = await scene({ m1: entry(FILES.theirUpload) })
      const removed = envelope(project({}, "Removed"))
      const next = envelope(sent)
      db.beforeSave = async () => {
        await onAnotherInstance(async () => {
          const res = await putFile(s.p.id, removed.gz, removed.hash)
          expect(res.statusCode, res.body).toBe(200)
        })
      }
      await asCaller(APP, async () => {
        const res = await putFile(s.p.id, next.gz, next.hash)
        expect(res.statusCode, res.body).toBe(409)
        expect(res.json()).toEqual({ error: "base_mismatch" })
      })
      expect(savedText(s.p)).toBe(removed.text)
      // The retry is judged against what is saved now, which no longer names the file.
      await asCaller(APP, async () => {
        expectRefusedAt(await putFile(s.p.id, next.gz, next.hash), "media.m1.assetUrl")
      })
    })
  }

  it("a person's own whole save still replaces whatever is saved (not fenced)", async () => {
    const s = await scene({ m1: entry(FILES.theirUpload) })
    const removed = envelope(project({}, "Removed"))
    const next = envelope(project({ m1: entry(FILES.theirUpload) }, "Renamed"))
    db.beforeSave = async () => {
      await onAnotherInstance(async () => {
        expect((await putFile(s.p.id, removed.gz, removed.hash)).statusCode).toBe(200)
      })
    }
    await asCaller(SESSION, async () => {
      const res = await putFile(s.p.id, next.gz, next.hash)
      expect(res.statusCode, res.body).toBe(200)
    })
    expect(savedText(s.p)).toBe(next.text)
  })

  it("a file the app removed is asked again when it is added back", async () => {
    const s = await scene({ m1: entry(FILES.theirUpload) })
    await asCaller(APP, async () => {
      const without = envelope(project({}, "Without"))
      expect((await putFile(s.p.id, without.gz, without.hash)).statusCode).toBe(200)
      const back = envelope(project({ m1: entry(FILES.theirUpload) }, "Back"))
      expectRefusedAt(await putFile(s.p.id, back.gz, back.hash), "media.m1.assetUrl")
    })
  })

  it("a project whose stored file is gone holds no address: every one the app names is asked", async () => {
    const s = await scene({ m1: entry(FILES.theirUpload) })
    storage.objects.delete(s.p.blob_key!)
    const next = envelope(project({ m1: entry(FILES.theirUpload) }, "Next"))
    await asCaller(APP, async () => {
      expectRefusedAt(await putFile(s.p.id, next.gz, next.hash), "media.m1.assetUrl")
    })
  })

  it("the first media id refused is named, in the ids' order, whatever order the client wrote them in", async () => {
    const p = heldProject()
    const media = { zz: entry(FILES.nowhere), aa: entry(FILES.theirUpload), mm: entry(FILES.myUpload) }
    const next = envelope(project(media))
    await asCaller(APP, async () => {
      expectRefusedAt(await putFile(p.id, next.gz, next.hash), "media.aa.assetUrl")
    })
  })

  it("an entry whose address is null names no file and is stored", async () => {
    const p = heldProject()
    const next = envelope(project({ m1: { ...entry(null), deviceOnly: true }, m2: entry(null) }))
    await asCaller(APP, async () => {
      const res = await putFile(p.id, next.gz, next.hash)
      expect(res.statusCode, res.body).toBe(200)
    })
    expect(savedText(p)).toBe(next.text)
  })

  it(`more than ${MAX_ADDED_MEDIA_FILES} distinct files added in one save is 422 too_complex, asked of nobody`, async () => {
    const p = heldProject()
    const media: Record<string, unknown> = {}
    for (let i = 0; i <= MAX_ADDED_MEDIA_FILES; i++) media[`m${i}`] = entry(`${OWN}/uploads/videos/a0000000-0000-4000-8000-${String(i).padStart(12, "0")}.mp4`)
    const next = envelope(project(media))
    await asCaller(APP, async () => {
      const res = await putFile(p.id, next.gz, next.hash)
      expect(res.statusCode, res.body).toBe(422)
      expect(res.json()).toMatchObject({ error: "too_complex" })
    })
    expect(mediaOwners.reads).toEqual([])
  })

  it("the files are judged as the project's owner's, the signed-in person", () => {
    expect(ME).toBe(OWNER)
    expect(OTHER).toBe(STRANGER)
  })
})

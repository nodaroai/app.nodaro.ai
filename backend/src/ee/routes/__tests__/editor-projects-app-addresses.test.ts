// A project a connected app saves may name media only from the person's library on this deployment's storage
// (`project-addresses.ts`), on every route that makes content current: a whole save, a patch (the content the patch
// makes, whole) and a restore. A refusal stores nothing, cuts no version and keeps the claim, and its message names
// the field's path, never its value. A person's own saves are not held to it (`ADDRESS_RULE_SCOPE`, the one switch).
// Every route the plugin registers is classified here (read off the plugin itself), so a route added later that
// writes content fails until it is held too.
// @test-watches backend/src/ee/lib/editor-agent/__tests__/fixtures/realistic-project.json
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

vi.mock("@/lib/supabase.js", async () => ({
  supabase: (await import("./editor-projects-media-owners.js")).supabaseWithMediaOwners((await import("./editor-projects-fakes.js")).fakeSupabase),
}))
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))

import { db, storage, type ProjectRow } from "./editor-projects-fakes.js"
import { editorProjectRoutes } from "../editor-projects.js"
import { ADDRESS_RULE_SCOPE, addressRuleOf } from "../../lib/editor-projects/request.js"
import { editorSavedForm } from "../../lib/editor-projects/__tests__/editor-saved-form.js"
import { OWNER, resetMediaOwners, uploadedBy } from "./editor-projects-media-owners.js"
import { TAB, TAB2, asCaller, envelope, heldProject, json, patchFile, putFile, saveWhole, savedText, startApp, stopApp, type Caller } from "./editor-projects-harness.js"

const OWN = "https://media.example.com"
let envBefore: { publicUrl: string | undefined; fallback: string | undefined }
beforeEach(async () => {
  envBefore = { publicUrl: process.env.R2_PUBLIC_URL, fallback: process.env.R2_PUBLIC_FALLBACK_DOMAIN }
  process.env.R2_PUBLIC_URL = OWN
  delete process.env.R2_PUBLIC_FALLBACK_DOMAIN
  // Every file these tests name on this deployment's storage is the person's own upload (own-media.ts asks).
  resetMediaOwners()
  for (const name of ["m-intro", "m-interview", "m-broll", "m-music", "m-logo"]) uploadedBy(OWNER, `user-uploads/0000/${name}`)
  uploadedBy(OWNER, "user-uploads/x.mp4")
  await startApp()
})
afterEach(async () => {
  await stopApp()
  if (envBefore.publicUrl === undefined) delete process.env.R2_PUBLIC_URL
  else process.env.R2_PUBLIC_URL = envBefore.publicUrl
  if (envBefore.fallback === undefined) delete process.env.R2_PUBLIC_FALLBACK_DOMAIN
  else process.env.R2_PUBLIC_FALLBACK_DOMAIN = envBefore.fallback
})

const APP: Caller = { kind: "app", scopes: ["editor:read", "editor:write"] }
const SESSION: Caller = { kind: "session" }
const API_KEY: Caller = { kind: "api_token" }

const FIXTURE = fileURLToPath(new URL("../../lib/editor-agent/__tests__/fixtures/realistic-project.json", import.meta.url))
/** The repository's realistic project, as the editor page saves it (`editorSavedForm`). */
const asSaved = () => editorSavedForm(JSON.parse(readFileSync(FIXTURE, "utf8")))

/** The review probe's envelope: a media entry and a timeline item, each naming an address elsewhere. */
const HOSTILE = {
  format: 1,
  projectJson: { project: { metadata: { width: 1920, height: 1080, fps: 30 }, timeline: { items: [{ id: "i1", type: "image", trackId: "t1", from: 0, durationInFrames: 30, label: "x", src: "https://planted.example/pixel.png" }] } } },
  media: { m1: { ref: "", name: "x.mp4", type: "video/mp4", assetUrl: "https://planted.example/x.mp4" } },
}

/** The database functions that write: a save, a claim, a release (the stored-bytes count only reads). */
const WRITES: ReadonlySet<string> = new Set(["editor_project_save", "editor_project_claim", "editor_project_release"])

/** What a refused request must leave as it was: the rows (the claim with them), the stored files, every write. */
const stateOf = () =>
  structuredClone({
    projects: db.projects,
    versions: db.versions,
    objects: [...storage.objects.keys()].sort(),
    puts: storage.puts.length,
    deleted: storage.deleted.length,
    writes: db.rpcCalls.filter((c) => WRITES.has(c.name)).length,
  })

function expectRefusedAt(res: { statusCode: number; json: () => unknown; body: string }, path: string) {
  expect(res.statusCode, res.body).toBe(422)
  const body = res.json() as { error: string; message: string }
  expect(Object.keys(body).sort()).toEqual(["error", "message"])
  expect(body.error).toBe("address_not_allowed")
  expect(body.message.startsWith(`${path}: `), body.message).toBe(true)
  // Never the value.
  expect(res.body).not.toMatch(/planted|https?:|blob:|data:/)
}

/**
 * A project of mine this tab holds, whose saved content is the realistic project as the editor page saves it, with a
 * version 1 holding the probe's content (put there by the person's own session, which is not held to the rule).
 */
async function scene(): Promise<{ p: ProjectRow; base: ReturnType<typeof envelope> }> {
  const p = heldProject()
  let base = envelope(null)
  await asCaller(SESSION, async () => {
    await saveWhole(p, HOSTILE)
    expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Old", author: "you", holder: TAB })).statusCode).toBe(200)
    base = await saveWhole(p, asSaved())
  })
  return { p, base }
}

/**
 * Each route that makes content current, sent by a connected app with the probe's content: a whole save carrying a
 * version label and a release, a patch whose RESULT is the probe's content, a restore of the version that holds it.
 */
const PROBES: Readonly<Record<string, (s: Awaited<ReturnType<typeof scene>>) => ReturnType<typeof json>>> = {
  "PUT /v1/editor-projects/:id/file": ({ p }) => {
    const hostile = envelope(HOSTILE)
    return putFile(p.id, hostile.gz, hostile.hash, { "x-cut-version": "Planted", "x-release": "1" })
  },
  "PATCH /v1/editor-projects/:id/file": ({ p, base }) => patchFile(p.id, [{ op: "replace", path: "", value: HOSTILE }], base.hash, envelope(HOSTILE).hash, { "x-release": "1" }),
  "POST /v1/editor-projects/:id/versions/:n/restore": ({ p }) => json("POST", `/v1/editor-projects/${p.id}/versions/1/restore`, { holder: TAB }),
}

/** Every other route the plugin registers, and why it makes no content current. */
const NO_CONTENT_ROUTES: Readonly<Record<string, string>> = {
  "GET /v1/editor-projects": "a read",
  "HEAD /v1/editor-projects": "a read",
  "POST /v1/editor-projects": "creates a project from a name alone: no content",
  "GET /v1/editor-projects/:id": "a read",
  "HEAD /v1/editor-projects/:id": "a read",
  "PATCH /v1/editor-projects/:id": "a rename: a name alone",
  "DELETE /v1/editor-projects/:id": "removes the project and its files",
  "POST /v1/editor-projects/:id/claim": "the claim alone",
  "POST /v1/editor-projects/:id/release": "the claim alone",
  "GET /v1/editor-projects/:id/file": "a read",
  "HEAD /v1/editor-projects/:id/file": "a read",
  "POST /v1/editor-projects/:id/versions": "copies the content already current into a version: makes nothing current",
}

async function registeredRoutes(): Promise<string[]> {
  const seen: string[] = []
  const probe = Fastify({ logger: false })
  probe.addHook("onRoute", (opts) => {
    for (const method of [opts.method].flat()) seen.push(`${method} ${opts.url}`)
  })
  await probe.register(editorProjectRoutes)
  await probe.ready()
  await probe.close()
  return seen
}

describe("every route that makes content current holds a connected app to the rule", () => {
  it("each route the plugin registers is either probed below or makes no content current", async () => {
    const routes = await registeredRoutes()
    for (const route of routes) {
      expect(Object.hasOwn(PROBES, route) || Object.hasOwn(NO_CONTENT_ROUTES, route), `${route}: hold it to the address rule and probe it, or say why it makes no content current`).toBe(true)
    }
    // And every route listed is one the plugin registers: the lists name today's routes, no more.
    for (const route of [...Object.keys(PROBES), ...Object.keys(NO_CONTENT_ROUTES)]) expect(routes, route).toContain(route)
  })

  for (const [route, send] of Object.entries(PROBES)) {
    it(`${route}: the probe's content is refused, nothing is stored, cut or released`, async () => {
      const s = await scene()
      const before = stateOf()
      const text = savedText(s.p)
      const res = await asCaller(APP, () => send(s))
      expectRefusedAt(res, "media.m1.assetUrl")
      expect(stateOf()).toEqual(before)
      expect(savedText(s.p)).toBe(text)
      expect(s.p.holder_id).toBe(TAB)
    })

    for (const caller of [SESSION, API_KEY]) {
      // Deliberate: a person's own saves are not held to the rule, so the editor page's saves never start failing.
      // Turning it on for them too is the one line `ADDRESS_RULE_SCOPE = "everyone"` in ee/lib/editor-projects/request.ts.
      it(`${route}: the same content from ${caller.kind === "session" ? "the person's session" : "their personal API key"} is stored`, async () => {
        const s = await scene()
        const res = await asCaller(caller, () => send(s))
        expect(res.statusCode, res.body).toBe(200)
        expect(savedText(s.p)).toBe(envelope(HOSTILE).text)
      })
    }
  }
})

describe("a connected app's saves", () => {
  it("after taking the claim over, the probe's content is still refused and the claim stays the app's tab's", async () => {
    const p = heldProject()
    await saveWhole(p, asSaved())
    const hostile = envelope(HOSTILE)
    await asCaller(APP, async () => {
      const claim = await json("POST", `/v1/editor-projects/${p.id}/claim`, { holder: TAB2, takeover: true })
      expect(claim.statusCode, claim.body).toBe(200)
      const before = stateOf()
      expectRefusedAt(await putFile(p.id, hostile.gz, hostile.hash, { "x-holder": TAB2 }), "media.m1.assetUrl")
      expect(stateOf()).toEqual(before)
      expect(p.holder_id).toBe(TAB2)
    })
  })

  it("the realistic project as the editor page saves it is stored unchanged, byte for byte", async () => {
    const p = heldProject()
    const saved = envelope(asSaved())
    await asCaller(APP, async () => {
      const res = await putFile(p.id, saved.gz, saved.hash)
      expect(res.statusCode, res.body).toBe(200)
      expect(res.json()).toEqual({ revision: 1, saved: true })
    })
    expect(savedText(p)).toBe(saved.text)
  })

  it("a patch that adds no address is applied (text with web addresses included); one that introduces one is refused", async () => {
    const p = heldProject()
    const value = asSaved() as { projectJson: { project: { name: string; timeline: { items: Array<Record<string, unknown>> } } } }
    const base = await saveWhole(p, value)
    const renamed = structuredClone(value)
    renamed.projectJson.project.name = "Renamed by the app: see https://example.org for more"
    const next = envelope(renamed)
    await asCaller(APP, async () => {
      const ok = await patchFile(p.id, [{ op: "replace", path: "/projectJson/project/name", value: renamed.projectJson.project.name }], base.hash, next.hash)
      expect(ok.statusCode, ok.body).toBe(200)
      expect(savedText(p)).toBe(next.text)
      const planted = structuredClone(renamed)
      planted.projectJson.project.timeline.items[0]!.src = "https://planted.example/x.mp4"
      const before = stateOf()
      const res = await patchFile(p.id, [{ op: "replace", path: "/projectJson/project/timeline/items/0/src", value: "https://planted.example/x.mp4" }], next.hash, envelope(planted).hash)
      expectRefusedAt(res, "projectJson.project.timeline.items.0.src")
      expect(stateOf()).toEqual(before)
    })
    expect(p.content_hash).toBe(next.hash)
  })

  it("a patch that leaves an address the person's own session saved in place is refused: the rule reads the whole result", async () => {
    const p = heldProject()
    const base = await asCaller(SESSION, () => saveWhole(p, HOSTILE))
    const renamed = structuredClone(HOSTILE)
    renamed.projectJson.project.metadata.fps = 25
    await asCaller(APP, async () => {
      const res = await patchFile(p.id, [{ op: "replace", path: "/projectJson/project/metadata/fps", value: 25 }], base.hash, envelope(renamed).hash)
      expectRefusedAt(res, "media.m1.assetUrl")
    })
  })

  it("an assetUrl on this deployment's storage is accepted", async () => {
    const p = heldProject()
    const own = envelope({ format: 1, projectJson: { project: {} }, media: { m1: { ref: "", name: "x.mp4", type: "video/mp4", assetUrl: `${OWN}/user-uploads/x.mp4` } } })
    await asCaller(APP, async () => {
      expect((await putFile(p.id, own.gz, own.hash)).statusCode).toBe(200)
    })
  })

  it("a restore of a version holding no address is applied", async () => {
    const p = heldProject()
    const first = await saveWhole(p, asSaved())
    expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "First", author: "you", holder: TAB })).statusCode).toBe(200)
    await saveWhole(p, { format: 1, projectJson: { project: { name: "Later" } }, media: {} })
    await asCaller(APP, async () => {
      const res = await json("POST", `/v1/editor-projects/${p.id}/versions/1/restore`, { holder: TAB })
      expect(res.statusCode, res.body).toBe(200)
    })
    expect(p.content_hash).toBe(first.hash)
  })
})

describe("a restore of a version stored as a difference", () => {
  it("is held to the rule as a whole version is: the content it rebuilds is what would become current", async () => {
    const p = heldProject()
    const value = asSaved() as { media: Record<string, Record<string, unknown>>; projectJson: { project: { name: string } } }
    const id = Object.keys(value.media).sort()[0]!
    const planted = structuredClone(value)
    planted.media[id]!.assetUrl = "https://planted.example/x.mp4"
    const later = structuredClone(value)
    later.projectJson.project.name = "Later"
    await asCaller(SESSION, async () => {
      await saveWhole(p, value)
      expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Base", author: "you", holder: TAB })).statusCode).toBe(200)
      await saveWhole(p, planted)
      expect((await json("POST", `/v1/editor-projects/${p.id}/versions`, { label: "Planted", author: "you", holder: TAB })).statusCode).toBe(200)
      await saveWhole(p, later)
    })
    // Version 2 is stored as a difference from version 1.
    expect(db.versions.find((v) => v.project_id === p.id && v.number === 2)?.kind).toBe("patch")
    const before = stateOf()
    const res = await asCaller(APP, () => json("POST", `/v1/editor-projects/${p.id}/versions/2/restore`, { holder: TAB }))
    expectRefusedAt(res, `media.${id}.assetUrl`)
    expect(stateOf()).toEqual(before)
  })
})

describe("who is held to the rule (ADDRESS_RULE_SCOPE, its one switch)", () => {
  it("apps only: an app token; never a session or a personal API key", () => {
    expect(ADDRESS_RULE_SCOPE).toBe("apps")
    expect(addressRuleOf({ authKind: "app_token" })).toEqual({ ownStorage: { publicUrl: OWN, fallbackDomain: "" } })
    expect(addressRuleOf({ authKind: "jwt", appAuthorization: { appId: "a", authorizationId: "g", scopes: [] } })).not.toBeNull()
    expect(addressRuleOf({ authKind: "jwt" })).toBeNull()
    expect(addressRuleOf({ authKind: "api_token" })).toBeNull()
    expect(addressRuleOf({})).toBeNull()
    // Turning it on for everyone is that one value.
    expect(addressRuleOf({ authKind: "jwt" }, "everyone")).not.toBeNull()
  })
})

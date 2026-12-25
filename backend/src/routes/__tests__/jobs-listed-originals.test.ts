/**
 * GET /v1/jobs/:id — a run of several clips or formats names, on each listed
 * video, the kept original its own step keeps (decided 2026-12-25):
 * `originalVideoUrl` beside the row's `url`, as a job's own output names it,
 * to the run's owner only. ONE read of the reader's own jobs, none for any
 * other job.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

const restricted = vi.hoisted(() => new Set<string>())

vi.mock("@/lib/config.js", () => ({
  config: { EDITION: "community", R2_PUBLIC_URL: "https://cdn.test", R2_PUBLIC_FALLBACK_DOMAIN: "" },
  isCloud: () => false,
  hasCredits: () => false,
  isCommunity: () => true,
  isBusiness: () => false,
  hasAdmin: () => false,
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/workflow-delete.js", () => ({ deleteJobWithPrivateMedia: vi.fn() }))
vi.mock("@/lib/content-restrictions.js", () => ({ isRestrictedAddress: async (url: string) => restricted.has(url) }))
// The owner's favorite/rating reads have their own tests (jobs-favorites-ratings).
vi.mock("@/lib/job-owner-state.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/job-owner-state.js")>()),
  jobOwnerStateFor: async () => new Map(),
}))

import { jobRoutes } from "../jobs.js"
import { supabase } from "../../lib/supabase.js"

const USER = "00000000-0000-4000-8000-000000000001"
const RUN = "00000000-0000-4000-8000-0000000000f1"
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const preview = (n: number) => `https://cdn.test/videos/${id(n)}.mp4`
const original = (n: number) => `https://cdn.test/videos/${id(n)}-master.mov`

type Row = Record<string, unknown>
let run: Row
let steps: Row[]
let originalReads: Array<{ ids: string[]; owner: unknown }>
let reader: { id: string; role?: string }

function runJob(output: Row, over: Row = {}): Row {
  return {
    id: RUN,
    status: "completed",
    progress: 100,
    input_data: { type: "clip-pack" },
    output_data: output,
    error_message: null,
    created_at: "2026-12-20T00:00:00Z",
    started_at: null,
    completed_at: "2026-12-20T00:10:00Z",
    user_id: USER,
    credits: 1,
    job_type: "clip-pack",
    workflow_execution_id: null,
    ...over,
  }
}
const ADMIN = "00000000-0000-4000-8000-000000000009"
const step = (n: number, keepsOriginal: boolean): Row => ({ id: id(n), user_id: USER, videoUrl: preview(n), originalVideoUrl: keepsOriginal ? original(n) : null })

let app: FastifyInstance
beforeEach(async () => {
  vi.clearAllMocks()
  restricted.clear()
  steps = []
  originalReads = []
  vi.mocked(supabase.from).mockImplementation((table: string) => {
    const call = { select: "", ids: [] as string[], owner: undefined as unknown }
    const proxy: Record<string, unknown> = new Proxy({}, {
      get(_t, prop) {
        if (prop === "single" || prop === "maybeSingle") return async () => ({ data: table === "jobs" ? run : null, error: null })
        if (prop === "then") {
          return (resolve: (v: unknown) => void) => {
            const asksOriginals = table === "jobs" && call.select.includes("originalVideoUrl:")
            if (asksOriginals) originalReads.push(call)
            resolve({ data: asksOriginals ? steps.filter((s) => call.ids.includes(String(s.id)) && s.user_id === call.owner) : [], error: null })
          }
        }
        if (prop === "select") return (s: string) => { call.select = s; return proxy }
        if (prop === "in") return (c: string, vals: string[]) => { if (c === "id") call.ids = vals; return proxy }
        if (prop === "eq") return (c: string, v: unknown) => { if (c === "user_id") call.owner = v; return proxy }
        return () => proxy
      },
    })
    return proxy as never
  })
  app = Fastify({ logger: false })
  reader = { id: USER }
  app.addHook("preHandler", async (req) => {
    req.userId = reader.id
    if (reader.role) req.userRole = reader.role as never
  })
  await app.register(async (instance) => { await jobRoutes(instance) })
  await app.ready()
})
afterEach(async () => { await app.close() })

async function read(): Promise<Row> {
  const res = await app.inject({ method: "GET", url: `/v1/jobs/${RUN}` })
  expect(res.statusCode).toBe(200)
  return res.json().data.output_data as Row
}

describe("GET /v1/jobs/:id — the kept original beside each listed clip and format", () => {
  it("a clip whose step keeps an original names it; one that keeps none, and an audio clip, do not", async () => {
    run = runJob({
      videoUrl: preview(1),
      clips: [{ url: preview(1), title: "One" }, { url: preview(2), title: "Two" }, { url: "https://cdn.test/audio/c.mp3", title: "Sound" }],
      formats: [{ format: "9:16", url: preview(3) }],
    })
    steps = [step(1, true), step(2, false), step(3, true)]
    const out = await read()
    expect(out.clips).toEqual([
      { url: preview(1), title: "One", originalVideoUrl: original(1) },
      { url: preview(2), title: "Two" },
      { url: "https://cdn.test/audio/c.mp3", title: "Sound" },
    ])
    expect(out.formats).toEqual([{ format: "9:16", url: preview(3), originalVideoUrl: original(3) }])
    expect(out.videoUrl).toBe(preview(1))
  })

  it("a restricted original is never named", async () => {
    run = runJob({ clips: [{ url: preview(1) }, { url: preview(2) }] })
    steps = [step(1, true), step(2, true)]
    restricted.add(original(1))
    expect((await read()).clips).toEqual([{ url: preview(1) }, { url: preview(2), originalVideoUrl: original(2) }])
  })

  it("fifty clips make ONE read of their steps' jobs", async () => {
    run = runJob({ clips: Array.from({ length: 50 }, (_, n) => ({ url: preview(n + 1) })) })
    steps = Array.from({ length: 50 }, (_, n) => step(n + 1, true))
    const out = await read()
    expect(originalReads).toHaveLength(1)
    expect(originalReads[0]!.ids).toHaveLength(50)
    expect(originalReads[0]!.owner).toBe(USER)
    expect((out.clips as Row[]).every((c) => typeof c.originalVideoUrl === "string")).toBe(true)
  })

  it("an admin reading another person's run is told of no original: the steps' jobs are not the reader's", async () => {
    reader = { id: ADMIN, role: "admin" }
    run = runJob({ clips: [{ url: preview(1) }] })
    steps = [step(1, true)]
    expect((await read()).clips).toEqual([{ url: preview(1) }])
    expect(originalReads.map((r) => r.owner)).toEqual([ADMIN])
  })

  it("a job with no list is answered as stored, with no read: its own original is its output's", async () => {
    run = runJob({ videoUrl: preview(1), originalVideoUrl: original(1) }, { input_data: { type: "text-to-video" }, job_type: "text-to-video" })
    expect(await read()).toEqual({ videoUrl: preview(1), originalVideoUrl: original(1) })
    expect(originalReads).toHaveLength(0)
  })

  it("an image job and a run still in progress are unchanged, with no read", async () => {
    run = runJob({ imageUrl: "https://cdn.test/images/a.png" }, { input_data: { type: "generate-image" }, job_type: "generate-image" })
    expect(await read()).toEqual({ imageUrl: "https://cdn.test/images/a.png" })
    run = runJob({ clips: [{ url: preview(1) }] }, { status: "processing" })
    steps = [step(1, true)]
    expect(await read()).toEqual({ clips: [{ url: preview(1) }] })
    expect(originalReads).toHaveLength(0)
  })
})

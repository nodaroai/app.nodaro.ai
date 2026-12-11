/**
 * A job's output as a share link, its card and a session's previews read it
 * (shared-job.ts, card-reads.ts, lib/generation-sessions.ts), where the
 * deployment hides its provider details (HIDE_PROVIDER_DETAILS,
 * lib/provider-details.ts): each reads the output through the shared
 * redaction and `jobOutputShown`, as every served job answer does. None of
 * them serves the output's sentences (a failure, a result's notices), so the
 * answers are the same with the variable on or unset, and none names a
 * provider the output's sentences named.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ row: null as object | null }))

vi.mock("../../supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../content-restriction-set.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../content-restriction-set.js")>()),
  restrictedKeysNow: () => new Set<string>(),
}))
vi.mock("../job-reads.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../job-reads.js")>()),
  findOwnerJob: async () => state.row,
}))

import { mediaOf, sharedModelOf, toSharedJob, type ShareJobRow } from "../shared-job.js"
import { readShareCardContent } from "../card-reads.js"
import { previewUrlOf } from "../../generation-sessions.js"
import type { ShareLinkRow } from "../types.js"

const NAMES = /\b(?:kie|replicate|fal)\b/i
const OWNER = "00000000-0000-4000-8000-000000000001"
const JOB_ID = "00000000-0000-4000-8000-0000000000a1"

/** A finished video whose output also carries sentences that name providers. */
const output = () => ({
  videoUrl: "https://cdn.example/videos/a1.mp4",
  thumbnailUrl: "https://cdn.example/images/a1-thumb.jpg",
  width: 1920,
  height: 1080,
  durationSec: 48.25,
  error: "KIE returned 500 on the third part",
  partial: { deliveredSec: 48.25, sourceSec: 120, parts: { delivered: 2, planned: 5 }, reason: "part_failed", message: "Replicate stopped: we remade the first 0:48 of 2:00." },
  unchanged: { message: "fal refused the face." },
})

function job(): ShareJobRow {
  return {
    id: JOB_ID,
    user_id: OWNER,
    status: "completed",
    job_type: "image-to-video",
    created_at: "2026-12-01T10:00:00.000Z",
    parent_job_id: null,
    restricted_at: null,
    force_private: null,
    deleted_at: null,
    title: "Morning walk",
    input_data: { type: "image-to-video", userPrompt: "a calm morning walk", aspectRatio: "16:9" },
    output_data: output(),
  }
}

const share: ShareLinkRow = {
  id: "s1",
  token: "T".repeat(43),
  owner_id: OWNER,
  kind: "job",
  target_id: JOB_ID,
  allow_copy: false,
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  revoked_at: null,
}

/** Every answer read from the job, in one value. */
async function answers(): Promise<Record<string, unknown>> {
  state.row = job()
  return {
    media: mediaOf(job().output_data),
    shared: toSharedJob(job(), { allowCopy: true }),
    card: await readShareCardContent(share),
    preview: previewUrlOf(job().output_data),
  }
}

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("a job's output as a share link, its card and a session preview read it", () => {
  it("unset: what each answered before (its media, sizes and pictures from the output)", async () => {
    const read = await answers()
    expect(read.media).toStrictEqual({ kind: "video", url: "https://cdn.example/videos/a1.mp4", urls: ["https://cdn.example/videos/a1.mp4"] })
    expect(read.shared).toMatchObject({ mediaKind: "video", outputUrl: "https://cdn.example/videos/a1.mp4", width: 1920, height: 1080, durationSec: 48.25 })
    expect(read.card).toMatchObject({ picture: { kind: "video", poster: "https://cdn.example/images/a1-thumb.jpg" } })
    expect(read.preview).toBe("https://cdn.example/images/a1-thumb.jpg")
  })

  it("hidden: the same answers, byte for byte, and none names a provider", async () => {
    const unset = JSON.stringify(await answers())
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const hidden = JSON.stringify(await answers())
    expect(hidden).toBe(unset)
    expect(hidden).not.toMatch(NAMES)
  })

  it("never changes the row it reads", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    await answers()
    expect(state.row).toStrictEqual(job())
  })
})

// The model a shared job names is part of its public answer (a 2xx, which no error net reads):
// its catalog name as discovery serves it.
describe("the model a shared job names", () => {
  /** A job run on a model whose catalog name says where it runs. */
  const routed = (): ShareJobRow => ({ ...job(), input_data: { type: "image-to-video", provider: "runway-kie", userPrompt: "a calm morning walk" } })

  it("unset: the catalog's name as written", () => {
    expect(toSharedJob(routed(), { allowCopy: true })?.model).toStrictEqual({ id: "runway-kie", name: "Runway (via KIE)" })
    expect(sharedModelOf({ provider: "runway-kie" })).toStrictEqual({ id: "runway-kie", name: "Runway (via KIE)" })
  })

  it("hidden: the name says no provider, the id stays as it is", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const shared = toSharedJob(routed(), { allowCopy: true })
    expect(shared?.model).toStrictEqual({ id: "runway-kie", name: "Runway" })
    expect(sharedModelOf({ provider: "runway-kie" })).toStrictEqual({ id: "runway-kie", name: "Runway" })
    // A name with nothing to hide reads as written either way.
    expect(sharedModelOf({ provider: "nano-banana-pro" })).toStrictEqual({ id: "nano-banana-pro", name: "Nano Banana Pro" })
  })
})

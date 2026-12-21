import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The finalize gate is FAIL-CLOSED and runs before anything is reserved: a
 * foreign, unknown, non-draft, non-Seedance, unfinished or relayed source is
 * refused with a coded 4xx, and a valid draft is priced from the SOURCE job.
 */

type Row = {
  created_at?: string
  id: string
  user_id: string | null
  status: string | null
  provider_task_id: string | null
  provider_kind: string | null
  relay_job_id?: string | null
  parent_job_id?: string | null
  input_data: Record<string, unknown> | null
  output_data: Record<string, unknown> | null
}

const db = vi.hoisted(() => ({ rows: [] as Row[], filters: [] as Array<[string, string]> }))
vi.mock("../supabase.js", () => {
  const chain = () => {
    const filters: Array<[string, string]> = []
    const q = {
      select: () => q,
      eq: (col: string, val: string) => { filters.push([col, val]); db.filters.push([col, val]); return q },
      limit: async () => ({
        data: db.rows.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v)),
        error: null,
      }),
    }
    return q
  }
  return { supabase: { from: () => chain() } }
})

const probe = vi.hoisted(() => ({ fn: (async () => 4.04) as (url: string) => Promise<number>, urls: [] as string[] }))
vi.mock("../../providers/video/ffmpeg-utils.js", () => ({
  // The video stream's length of a link, read through the probe guard.
  probeVideoStreamDurationSource: async (url: string) => {
    probe.urls.push(url)
    return probe.fn(url)
  },
}))
vi.mock("../ref-video-probe.js", () => ({ probeRefVideoDurations: async () => [6] }))
// Credits on by default (the cloud edition, as every test runs); one case turns them off.
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("../config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config.js")>()),
  hasCredits: () => edition.credits,
}))

import {
  measureSeedanceDraftRenderSec,
  resolveSeedanceDraftFinalize,
  seedanceDraftFinalizeBilledSec,
  seedanceDraftFinalizeQueuedBilledSec,
  seedanceDraftFinalizeStamp,
  seedanceDraftFinalizeReserveId,
  seedanceDraftFinalizeQueuedResolution,
  seedanceFinalizeAskedResolution,
  seedanceDraftFinalizeBaseCredits,
} from "../seedance-draft-finalize.js"
import { seedanceDraftFinalizeRefBilledSec } from "../../ee/billing/seedance2-ref-video-credits.js"

const USER = "user-a"
const DRAFT_ID = "11111111-2222-4333-8444-555555555555"

function draftRow(over: Partial<Row> = {}, input: Record<string, unknown> = {}): Row {
  return {
    id: DRAFT_ID,
    user_id: USER,
    status: "completed",
    provider_task_id: "task-draft",
    provider_kind: "kie-standard",
    input_data: { provider: "seedance-2-5", draft: true, resolution: "480p", duration: 4, ...input },
    output_data: { videoUrl: "https://cdn.example/draft.mp4" },
    ...over,
  }
}

beforeEach(() => {
  db.rows = []
  db.filters = []
  probe.fn = async () => 4.04
  probe.urls = []
  edition.credits = true
})

describe("resolveSeedanceDraftFinalize — refusals", () => {
  it("needs a task id or a job id", async () => {
    const r = await resolveSeedanceDraftFinalize({ userId: USER })
    expect(r).toMatchObject({ ok: false, status: 400, code: "draft_source_required" })
  })

  it("an unknown id is 404 (also a malformed job id, without a query)", async () => {
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "nope" })).toMatchObject({ ok: false, status: 404, code: "draft_not_found" })
    expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: "not-a-uuid" })).toMatchObject({ ok: false, status: 404 })
  })

  it("a child job reads exactly as an unknown draft, by job id and by task id", async () => {
    db.rows = [draftRow({ parent_job_id: "99999999-9999-4999-8999-999999999999" })]
    const missing = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: "aaaaaaaa-2222-4333-8444-555555555555" })
    expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })).toEqual(missing)
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toEqual(missing)
  })

  it("a worker-side handler's own request may finalize its child (allowChildSource)", async () => {
    db.rows = [draftRow({ parent_job_id: "99999999-9999-4999-8999-999999999999" })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID, allowChildSource: true })
    expect(r).toMatchObject({ ok: true, sourceJobId: DRAFT_ID })
  })

  it("another user's draft is refused (IDOR), by task id and by job id", async () => {
    db.rows = [draftRow({ user_id: "someone-else" })]
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toMatchObject({ ok: false, status: 403, code: "forbidden" })
    expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })).toMatchObject({ ok: false, status: 403 })
  })

  it("a Seedance 2.5 run made without Draft is not finalizable", async () => {
    db.rows = [draftRow({}, { draft: undefined })]
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toMatchObject({ ok: false, status: 422, code: "not_a_draft" })
  })

  it("another model's video is refused, even if it says draft", async () => {
    db.rows = [draftRow({}, { provider: "veo3.1", draft: true })]
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toMatchObject({ ok: false, status: 422, code: "not_a_seedance_draft" })
  })

  it("an unfinished or failed draft is refused", async () => {
    for (const status of ["processing", "failed", "pending"]) {
      db.rows = [draftRow({ status })]
      expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toMatchObject({ ok: false, status: 409, code: "draft_not_ready" })
    }
  })

  it("a draft relayed through a connected account is refused, saying so", async () => {
    db.rows = [draftRow({ provider_kind: "nodaro-cloud" })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: false, status: 409, code: "draft_not_finalizable" })
    expect((r as { message: string }).message).toMatch(/connected nodaro\.ai account/)
    db.rows = [{ ...draftRow(), relay_job_id: "cloud-job" } as Row]
    expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })).toMatchObject({ ok: false, code: "draft_not_finalizable" })
  })

  it("a draft the alternate route made is finalized on its route where one can, and refused where none can — never sent to the default upstream", async () => {
    const { setPluginServices, _resetPluginServicesForTests } = await import("../private-plugins/services-registry.js")
    const v1 = { accepts: () => null, start: async () => ({ taskRef: "t" }), poll: async () => ({ state: "running" as const }) }
    try {
      // This process's route predates per-model routing: refused, saying so.
      setPluginServices({ alternateRoutes: v1 })
      db.rows = [draftRow({ provider_kind: "alternate-route", provider_task_id: "alt:route-task-1" })]
      const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "alt:route-task-1" })
      expect(r).toMatchObject({ ok: false, status: 409, code: "draft_not_finalizable" })
      expect((r as { message: string }).message).toMatch(/another route/)
      // A route that routes per model: the plan names the draft's own route reference.
      setPluginServices({ alternateRoutes: { ...v1, prices: () => [] } })
      expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "alt:route-task-1" })).toMatchObject({ ok: true, draftTaskId: "alt:route-task-1" })
      const preview = draftRow({ created_at: new Date().toISOString(), provider_kind: "alternate-route", provider_task_id: "alt:preview" }, { provider: "kling-4-5-preview", duration: 45 })
      db.rows = [preview]
      const request = { userId: USER, sourceJobId: DRAFT_ID, finalizeProvider: "kling-4-5-preview-hd" }
      expect(await resolveSeedanceDraftFinalize(request)).toMatchObject({ ok: true, outputSec: 45, creditId: "kling-4-5-preview-hd:45s" })
      expect(await resolveSeedanceDraftFinalize({ ...request, finalizeProvider: "seedance-2-5-hd" })).toMatchObject({ ok: false, code: "draft_model_mismatch" })
      expect(await resolveSeedanceDraftFinalize({ ...request, userId: "other" })).toMatchObject({ ok: false, status: 403 })
      db.rows = [{ ...preview, created_at: new Date(Date.now() - 7 * 86400000).toISOString() }]
      expect(await resolveSeedanceDraftFinalize(request)).toMatchObject({ ok: false, code: "draft_not_finalizable" })
      // A route claim with no reference saved is never a draft to finalize.
      db.rows = [draftRow({ provider_kind: "alternate-route", provider_task_id: "alt:claimed" })]
      expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })).toMatchObject({ ok: false, code: "draft_not_finalizable" })
    } finally {
      _resetPluginServicesForTests()
    }
  })

  it("a draft with no recorded provider task is refused, without blaming a relay", async () => {
    db.rows = [draftRow({ provider_task_id: null })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })
    expect(r).toMatchObject({ ok: false, status: 409, code: "draft_not_finalizable" })
    expect((r as { message: string }).message).toMatch(/no provider task recorded/)
  })

  it("a voiced draft (its kind still the pickup sentinel) is finalizable once its task id is recorded", async () => {
    db.rows = [draftRow({ provider_kind: "pre-task" })]
    expect(await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })).toMatchObject({ ok: true })
  })

  it("a draft whose length cannot be read is refused, nothing priced", async () => {
    db.rows = [draftRow()]
    probe.fn = async () => { throw new Error("ffprobe failed") }
    expect(await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })).toMatchObject({ ok: false, status: 422, code: "invalid_media_duration" })
  })
})

describe("resolveSeedanceDraftFinalize — pricing from the source job", () => {
  it("a no-reference draft prices its delivered length", async () => {
    db.rows = [draftRow()]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID })
    expect(r).toEqual({
      ok: true,
      sourceJobId: DRAFT_ID,
      draftTaskId: "task-draft",
      outputSec: 4,
      hasRefVideo: false,
      refVideoDurationsSec: [],
      creditId: "seedance-2-5-hd:4s",
    })
  })

  it("a reference-video draft carries its own reservation probe", async () => {
    db.rows = [draftRow({}, { referenceVideoUrls: ["https://cdn.example/in.mp4"], refVideoDurationsSec: [4.04], duration: -1 })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, hasRefVideo: true, refVideoDurationsSec: [4.04], creditId: "seedance-2-5-hd:4s-ref" })
  })

  it("picks the draft among rows sharing a task id", async () => {
    db.rows = [
      draftRow({ id: "child", input_data: { provider: "veo-1080p" } }),
      draftRow(),
    ]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, sourceJobId: DRAFT_ID })
  })

  it("bills the RAW take recorded at completion, not an audio-muxed stored clip (no over-bill)", async () => {
    // A 4 s draft whose stored clip was muxed with a 10 s audio track
    // (amix duration=longest): the take KIE re-renders is still 4 s.
    db.rows = [draftRow({ output_data: { videoUrl: "https://cdn.example/muxed.mp4", draftRenderSec: 4.04 } })]
    probe.fn = async () => 10
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 4, creditId: "seedance-2-5-hd:4s" })
    expect(probe.urls).toEqual([])
  })

  it("an Auto-duration draft later loop-cut bills its full raw take (no under-bill)", async () => {
    db.rows = [draftRow(
      { output_data: { videoUrl: "https://cdn.example/cut.mp4", draftRenderSec: 12.04 } },
      { duration: -1, loopTrim: { enabled: true } },
    )]
    probe.fn = async () => 7.5
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 12, creditId: "seedance-2-5-hd:12s" })
  })

  it("an edit-mode reference draft bills its raw take with the reference-video row", async () => {
    db.rows = [draftRow(
      { output_data: { videoUrl: "https://cdn.example/edit.mp4", draftRenderSec: 9.04 } },
      { duration: -1, referenceVideoUrls: ["https://cdn.example/in.mp4"], refVideoDurationsSec: [9.04] },
    )]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 9, hasRefVideo: true, creditId: "seedance-2-5-hd:9s-ref" })
  })

  it("without a recorded take, reads the stored clip's VIDEO stream", async () => {
    // An Auto-length draft: its take (6 s) is within the 30 s its run held.
    db.rows = [draftRow({}, { duration: -1 })]
    probe.fn = async () => 6.04
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 6 })
    expect(r).not.toHaveProperty("takeSec")
    expect(probe.urls).toEqual(["https://cdn.example/draft.mp4"])
  })

  it("a take past what the draft's run held is billed at the hold, the take kept for the provider's bill (decided 2026-11-12)", async () => {
    // A fixed 4 s draft whose clip reads 6.04 s: its run held 4 s, so its finalize bills 4.
    db.rows = [draftRow()]
    probe.fn = async () => 6.04
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 4, takeSec: 6, creditId: "seedance-2-5-hd:4s" })
  })

  it("without a recorded take, a smart-loop-cut draft bills at least its requested length (the finalize renders the full take)", async () => {
    db.rows = [draftRow({}, { duration: 8, loopTrim: { enabled: true } })]
    probe.fn = async () => 6.5
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, outputSec: 8, creditId: "seedance-2-5-hd:8s" })
  })
})

describe("resolveSeedanceDraftFinalize — the draft's audio mux rides the plan", () => {
  it("a voiced draft carries its recorded voice-track recipe and the stored clip (fallback source)", async () => {
    const mux = { kind: "voice-track", audioUrl: "https://r2/track.mp3" }
    db.rows = [draftRow({ output_data: { videoUrl: "https://cdn.example/draft.mp4", draftRenderSec: 4.04, draftAudioMux: mux, voiceApplied: true } })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true, audioMux: mux, draftVideoUrl: "https://cdn.example/draft.mp4" })
  })

  it("a plain draft (recorded null) carries no mux", async () => {
    db.rows = [draftRow({ output_data: { videoUrl: "https://cdn.example/draft.mp4", draftRenderSec: 4.04, draftAudioMux: null } })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft" })
    expect(r).toMatchObject({ ok: true })
    expect(r).not.toHaveProperty("audioMux")
  })

  it("the workflow stamp carries the recipe to the worker", async () => {
    const mux = { kind: "voice-track", audioUrl: "https://r2/track.mp3" }
    db.rows = [draftRow({ output_data: { videoUrl: "https://cdn.example/draft.mp4", draftRenderSec: 4.04, draftAudioMux: mux } })]
    const payload: Record<string, unknown> = { provider: "seedance-2-5-hd", kieTaskId: "task-draft" }
    const stamp = await seedanceDraftFinalizeStamp("video-upscale", payload, USER)
    expect(stamp).toMatchObject({ ok: true, patch: { draftAudioMux: mux, draftVideoUrl: "https://cdn.example/draft.mp4" } })
    expect(payload).toStrictEqual({ provider: "seedance-2-5-hd", kieTaskId: "task-draft" })
  })

  it("a plain draft's patch has no mux keys at all (not undefined ones)", async () => {
    db.rows = [draftRow({ output_data: { videoUrl: "https://cdn.example/draft.mp4", draftRenderSec: 4.04, draftAudioMux: null } })]
    const stamp = await seedanceDraftFinalizeStamp("video-upscale", { provider: "seedance-2-5-hd", kieTaskId: "task-draft" }, USER)
    expect(stamp.ok && Object.keys(stamp.patch).sort()).toStrictEqual(
      ["draftHasRefVideo", "draftOutputSec", "draftRefVideoDurationsSec", "kieTaskId", "reservedCreditId", "sourceJobId"],
    )
  })
})

describe("the finish's size (decided 2026-12-19)", () => {
  it("a draft finished at 4K is priced at its 4K row and says so; at 1080p the plan is exactly as before", async () => {
    db.rows = [draftRow()]
    const at4k = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID, resolution: "4k" })
    expect(at4k).toEqual({
      ok: true, sourceJobId: DRAFT_ID, draftTaskId: "task-draft", outputSec: 4, hasRefVideo: false, refVideoDurationsSec: [],
      creditId: "seedance-2-5-hd:4s:4k", resolution: "4k",
    })
    for (const resolution of [undefined, "1080p", "720p", "2k"]) {
      const r = await resolveSeedanceDraftFinalize({ userId: USER, sourceJobId: DRAFT_ID, resolution })
      expect(r, String(resolution)).toEqual({ ok: true, sourceJobId: DRAFT_ID, draftTaskId: "task-draft", outputSec: 4, hasRefVideo: false, refVideoDurationsSec: [], creditId: "seedance-2-5-hd:4s" })
    }
  })

  it("a 4K reference-video finish bills its input + output seconds at the 4K rate", async () => {
    db.rows = [draftRow({}, { referenceVideoUrls: ["https://cdn.example/in.mp4"], refVideoDurationsSec: [4], duration: -1 })]
    const r = await resolveSeedanceDraftFinalize({ userId: USER, taskId: "task-draft", resolution: "4K" })
    expect(r).toMatchObject({ ok: true, creditId: "seedance-2-5-hd:4s:4k-ref", resolution: "4k" })
    if (!r.ok) throw new Error("expected a plan")
    expect(await seedanceDraftFinalizeBaseCredits(r)).toBe(3100)
    expect(await seedanceDraftFinalizeBaseCredits({ ...r, creditId: "seedance-2-5-hd:4s-ref" })).toBe(1900)
  })

  it("the workflow stamp reserves the size the node asks for", async () => {
    db.rows = [draftRow()]
    const stamp = await seedanceDraftFinalizeStamp("video-upscale", { provider: "seedance-2-5-hd", kieTaskId: "task-draft", targetResolution: "4k" }, USER)
    expect(stamp).toMatchObject({ ok: true, patch: { reservedCreditId: "seedance-2-5-hd:4s:4k" } })
  })

  it("the size asked is read only for the Seedance finish", () => {
    expect(seedanceFinalizeAskedResolution({ provider: "seedance-2-5-hd", targetResolution: "4k" })).toBe("4k")
    expect(seedanceFinalizeAskedResolution({ provider: "kling-4-5-preview-hd", targetResolution: "4k" })).toBeUndefined()
    expect(seedanceFinalizeAskedResolution({ provider: "topaz", targetResolution: "4k" })).toBeUndefined()
  })

  it("a queued finish renders at the size it was held at: the reserved id first, else the route's size", () => {
    expect(seedanceDraftFinalizeQueuedResolution({ provider: "seedance-2-5-hd", reservedCreditId: "seedance-2-5-hd:8s:4k" })).toBe("4k")
    expect(seedanceDraftFinalizeQueuedResolution({ provider: "seedance-2-5-hd", reservedCreditId: "seedance-2-5-hd:8s", targetResolution: "4k" })).toBe("1080p")
    expect(seedanceDraftFinalizeQueuedResolution({ provider: "seedance-2-5-hd", targetResolution: "4k" })).toBe("4k")
    expect(seedanceDraftFinalizeQueuedResolution({ provider: "seedance-2-5-hd" })).toBe("1080p")
    expect(seedanceDraftFinalizeQueuedResolution({ provider: "kling-4-5-preview-hd", targetResolution: "4k" })).toBe("1080p")
  })
})

describe("seedanceDraftFinalizeStamp (workflow run)", () => {
  it("returns the draft's task, the price row and the source as a patch — the payload itself is never mutated", async () => {
    db.rows = [draftRow()]
    const payload: Record<string, unknown> = { provider: "seedance-2-5-hd", kieTaskId: "task-draft" }
    const stamp = await seedanceDraftFinalizeStamp("video-upscale", payload, USER)
    expect(stamp).toMatchObject({ ok: true, patch: { sourceJobId: DRAFT_ID, kieTaskId: "task-draft", reservedCreditId: "seedance-2-5-hd:4s" } })
    expect(payload).toStrictEqual({ provider: "seedance-2-5-hd", kieTaskId: "task-draft" })
    const stamped = { ...payload, ...(stamp.ok ? stamp.patch : {}) }
    expect(seedanceDraftFinalizeReserveId("video-upscale", stamped)).toBe("seedance-2-5-hd:4s")
  })

  it("returns the route's refusal, and an empty patch for every other job", async () => {
    db.rows = [draftRow({ user_id: "someone-else" })]
    expect(await seedanceDraftFinalizeStamp("video-upscale", { provider: "seedance-2-5-hd", kieTaskId: "task-draft" }, USER))
      .toMatchObject({ ok: false, refusal: { code: "forbidden" } })
    const topaz: Record<string, unknown> = { provider: "topaz", videoUrl: "https://x/v.mp4" }
    expect(await seedanceDraftFinalizeStamp("video-upscale", topaz, USER)).toStrictEqual({ ok: true, patch: {} })
    expect(topaz).toStrictEqual({ provider: "topaz", videoUrl: "https://x/v.mp4" })
    expect(seedanceDraftFinalizeReserveId("video-upscale", topaz)).toBeUndefined()
  })
})

describe("measureSeedanceDraftRenderSec (recorded when a draft completes)", () => {
  it("measures the raw provider clip of a draft", async () => {
    probe.fn = async () => 4.04
    expect(await measureSeedanceDraftRenderSec({ draft: true, provider: "seedance-2-5", outputUrl: "https://kie.example/raw.mp4" })).toBe(4.04)
    expect(probe.urls).toEqual(["https://kie.example/raw.mp4"])
  })

  it("is undefined (and probes nothing) for a non-draft run or a model without drafts", async () => {
    expect(await measureSeedanceDraftRenderSec({ draft: undefined, provider: "seedance-2-5", outputUrl: "u" })).toBeUndefined()
    expect(await measureSeedanceDraftRenderSec({ draft: true, provider: "kling-3.0", outputUrl: "u" })).toBeUndefined()
    expect(probe.urls).toEqual([])
  })

  it("is undefined when the clip cannot be measured (the gate then reads the stored clip)", async () => {
    probe.fn = async () => { throw new Error("ffprobe failed") }
    expect(await measureSeedanceDraftRenderSec({ draft: true, provider: "seedance-2-5", outputUrl: "u" })).toBeUndefined()
  })
})

/**
 * The seconds a finalize's charge bills, carried to the worker so the 1080p
 * render records what the provider bills for them: the draft's output seconds
 * without a reference video, input + output (the ee rule) with one, nothing in
 * an edition without credits.
 */
describe("seedanceDraftFinalizeBilledSec", () => {
  it("without a reference video: the draft's output seconds", async () => {
    await expect(seedanceDraftFinalizeBilledSec({ hasRefVideo: false, outputSec: 8, refVideoDurationsSec: [] })).resolves.toBe(8)
  })

  it("with one: the ee figure, input + output", async () => {
    const plan = { hasRefVideo: true, outputSec: 4, refVideoDurationsSec: [4.6] }
    await expect(seedanceDraftFinalizeBilledSec(plan)).resolves.toBe(seedanceDraftFinalizeRefBilledSec(plan))
    await expect(seedanceDraftFinalizeBilledSec(plan)).resolves.toBe(9)
  })

  it("an edition without credits: undefined, whatever the draft", async () => {
    edition.credits = false
    await expect(seedanceDraftFinalizeBilledSec({ hasRefVideo: false, outputSec: 8, refVideoDurationsSec: [] })).resolves.toBeUndefined()
    await expect(seedanceDraftFinalizeBilledSec({ hasRefVideo: true, outputSec: 4, refVideoDurationsSec: [4.6] })).resolves.toBeUndefined()
  })
})

/**
 * The workflow run's patch lands in the job's input_data (node-executor builds
 * it from the payload the patch is merged into), so it carries no billed
 * seconds of its own: the worker derives them from the draft's fields the
 * patch already carries, by the same rule the route uses.
 */
describe("seedanceDraftFinalizeStamp — the worker derives the billed seconds from the patch's own fields", () => {
  const stampFor = async () => {
    const stamp = await seedanceDraftFinalizeStamp("video-upscale", { provider: "seedance-2-5-hd", kieTaskId: "task-draft" }, USER)
    if (!stamp.ok) throw new Error("expected a stamp")
    return stamp.patch as { draftOutputSec: number; draftHasRefVideo: boolean; draftRefVideoDurationsSec: unknown[] }
  }
  const derived = (patch: Awaited<ReturnType<typeof stampFor>>) => seedanceDraftFinalizeBilledSec({
    hasRefVideo: patch.draftHasRefVideo,
    outputSec: patch.draftOutputSec,
    refVideoDurationsSec: patch.draftRefVideoDurationsSec,
  })

  it("a plain draft: no billed seconds in the patch; its output seconds derive to 4", async () => {
    db.rows = [draftRow()]
    const patch = await stampFor()
    expect(patch).not.toHaveProperty("draftBilledSec")
    await expect(derived(patch)).resolves.toBe(4)
  })

  it("a reference-video draft: none in the patch either; its whole input seconds + its output derive to 8", async () => {
    db.rows = [draftRow({}, { referenceVideoUrls: ["https://cdn.example/in.mp4"], refVideoDurationsSec: [4.04], duration: -1 })]
    const patch = await stampFor()
    expect(patch).not.toHaveProperty("draftBilledSec")
    await expect(derived(patch)).resolves.toBe(8)
  })
})

/**
 * What the worker reads off a queued finalize: the route's billed seconds as
 * sent (queue only), else — a workflow run — derived from the stamp's draft
 * fields by the same rule. Nothing usable: none.
 */
describe("seedanceDraftFinalizeQueuedBilledSec", () => {
  it("a route payload: its billed seconds as sent, whatever else it carries", async () => {
    await expect(seedanceDraftFinalizeQueuedBilledSec({ draftBilledSec: 12, draftHasRefVideo: true })).resolves.toBe(12)
    await expect(seedanceDraftFinalizeQueuedBilledSec({ draftBilledSec: 12, draftOutputSec: 4, draftHasRefVideo: true, draftRefVideoDurationsSec: [4.6] })).resolves.toBe(12)
  })

  it("a workflow run's plain draft: its output seconds", async () => {
    await expect(seedanceDraftFinalizeQueuedBilledSec({ draftOutputSec: 4, draftHasRefVideo: false, draftRefVideoDurationsSec: [] })).resolves.toBe(4)
  })

  it("a workflow run's reference-video draft: whole input seconds + output, the route's own figure", async () => {
    const fields = { draftOutputSec: 4, draftHasRefVideo: true, draftRefVideoDurationsSec: [4.6] }
    await expect(seedanceDraftFinalizeQueuedBilledSec(fields)).resolves.toBe(9)
    await expect(seedanceDraftFinalizeQueuedBilledSec(fields)).resolves.toBe(
      await seedanceDraftFinalizeBilledSec({ hasRefVideo: true, outputSec: 4, refVideoDurationsSec: [4.6] }),
    )
  })

  it("nothing usable: none (a payload queued before either existed, or unusable seconds)", async () => {
    await expect(seedanceDraftFinalizeQueuedBilledSec({})).resolves.toBeUndefined()
    for (const bad of [0, -4, Number.NaN, "4", null]) {
      await expect(seedanceDraftFinalizeQueuedBilledSec({ draftBilledSec: bad, draftOutputSec: bad, draftHasRefVideo: false })).resolves.toBeUndefined()
    }
  })

  it("an edition without credits derives none (the route sends none there either)", async () => {
    edition.credits = false
    await expect(seedanceDraftFinalizeQueuedBilledSec({ draftOutputSec: 4, draftHasRefVideo: false, draftRefVideoDurationsSec: [] })).resolves.toBeUndefined()
  })
})

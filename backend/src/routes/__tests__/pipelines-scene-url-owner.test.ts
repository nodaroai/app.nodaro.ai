/**
 * A scene's storage urls reach a provider or an LLM only when they are the
 * pipeline owner's objects (decided 2026-10-07; migration 482).
 *
 * Two routes forward a stored scene's urls: the clip editor's re-animate
 * (the shot's keyframe is the video model's start frame) and the scene helper
 * LLMs (keyframes and last frames sent to vision critics and image
 * regeneration). A url on our storage that another user made, planted before
 * 482, is dropped from what they forward — and the stored scene keeps it.
 *
 * A re-animated shot that continues an earlier one forwards that shot's clip
 * too, by the same rule.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify from "fastify"

vi.mock("../../lib/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/config.js")>()),
  hasCredits: vi.fn(() => true),
  hasAdmin: vi.fn(() => true),
  isCommunity: vi.fn(() => false),
}))
vi.mock("../../middleware/credit-guard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../middleware/credit-guard.js")>()),
  paygSurfaceSpendHook: () => async () => undefined,
}))
vi.mock("../../ee/pipelines/pipeline-payer.js", () => ({
  getPipelineBillingContext: vi.fn(async (_sb: unknown, _pid: string, userId: string) => ({ payer: "user", userId })),
  stampPipelineConfig: vi.fn((cfg: Record<string, unknown> | null | undefined) => cfg ?? {}),
}))
vi.mock("../../ee/pipelines/scene-helper-credits.js", () => ({
  reserveHelperCredits: vi.fn(async () => ({ ok: true, usageLogId: "log-1" })),
  refundHelperCredits: vi.fn(async () => undefined),
}))
vi.mock("../../ee/pipelines/llms/helpers/fix-continuity.js", () => ({
  runFixContinuity: vi.fn(async () => ({ ok: true })),
}))
vi.mock("../../ee/pipelines/services/pipeline-animate-shot.js", () => ({
  pipelineAnimateShot: vi.fn(async () => ({ assetUrl: "https://media.test/videos/new-clip.mp4" })),
}))
vi.mock("../../ee/pipelines/services/pipeline-extract-frame.js", () => ({
  pipelineExtractFrame: vi.fn(async () => ({ assetUrl: "https://media.test/images/end-of-clip.png" })),
}))
vi.mock("../../ee/pipelines/continuity.js", () => ({
  allocateReferenceSlots: vi.fn(async () => []),
}))
vi.mock("../../ee/pipelines/queue.js", () => ({ enqueuePipelineRun: vi.fn(async () => undefined) }))
vi.mock("../../ee/pipelines/events.js", () => ({
  pipelineEvents: { publish: vi.fn(), subscribe: vi.fn(() => () => undefined) },
}))

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, updates: [] as Array<{ table: string; patch: Row }> }))

vi.mock("../../lib/supabase.js", () => {
  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = []
    const rows = () => (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    let patch: Row | null = null
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (p: Row) => {
        patch = p
        return chain
      },
      insert: async () => ({ data: null, error: null }),
      eq: (col: string, v: unknown) => {
        filters.push((r) => r[col] === v)
        return chain
      },
      in: (col: string, vs: unknown[]) => {
        filters.push((r) => vs.includes(r[col]))
        return chain
      },
      order: () => chain,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => {
        const hit = rows()
        if (patch) {
          db.updates.push({ table, patch })
          for (const r of hit) Object.assign(r, patch)
        }
        return Promise.resolve({ data: hit, error: null }).then(res)
      },
    }
    return chain
  }
  return { supabase: { from } }
})

import { pipelineAnimateShot } from "../../ee/pipelines/services/pipeline-animate-shot.js"
import { pipelineExtractFrame } from "../../ee/pipelines/services/pipeline-extract-frame.js"
import { runFixContinuity } from "../../ee/pipelines/llms/helpers/fix-continuity.js"
import { pipelinesRoutes } from "../pipelines.js"
import { sceneHelpersRoutes } from "../scene-helpers.js"
import {
  OWNER_ID,
  STORAGE_OWNER_ROWS,
  VICTIM_JOB_ID,
  ownerUrl,
  useStorageHost,
  victimUrl,
} from "../../test/storage-owner-tables.js"

const PIPELINE = "00000000-0000-4000-8000-000000000511"
const SCENE = "00000000-0000-4000-8000-000000000512"

function shot(id: string, fields: Row): Row {
  return {
    shot_id: id,
    camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
    shot_intent: { needs_multishot_reference: false, is_loopable: false, needs_music_suppression: true, is_match_cut: false },
    duration_seconds: 4,
    ...fields,
  }
}

function seed(): void {
  db.updates = []
  db.tables = {
    pipelines: [{ id: PIPELINE, user_id: OWNER_ID }],
    pipeline_stages: [{ pipeline_id: PIPELINE, stage_name: "script", output: { plan: { cast: [], locations: [], objects: [] } } }],
    pipeline_entities: [
      {
        id: SCENE,
        pipeline_id: PIPELINE,
        entity_type: "scene",
        stage_id: "stage-5",
        metadata: {
          scene_node_data: {
            scene_index: 1,
            video_model: "kling",
            cast_keys: [],
            shots: [
              // Planted before 482: the victim's generated image as keyframe
              // and as the last frame the next shot continues from.
              shot("s1", { keyframe_url: victimUrl(), last_frame_url: victimUrl() }),
              shot("s2", { keyframe_url: ownerUrl() }),
            ],
          },
        },
      },
    ],
    jobs: STORAGE_OWNER_ROWS.jobs.map((r) => ({ ...r })),
    assets: [],
  }
}

async function app(routes: typeof pipelinesRoutes) {
  const a = Fastify({ logger: false })
  a.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = OWNER_ID
  })
  await a.register(routes)
  await a.ready()
  return a
}

let restoreHost: () => void
beforeEach(() => {
  vi.clearAllMocks()
  restoreHost = useStorageHost()
  seed()
})
afterEach(() => restoreHost())

describe("POST …/shots/:shot_id/reanimate — the start frame is the owner's", () => {
  it("attacker: a keyframe url another user made is not sent as the start frame", async () => {
    const a = await app(pipelinesRoutes)
    const res = await a.inject({ method: "POST", url: `/v1/pipelines/${PIPELINE}/scenes/${SCENE}/shots/s1/reanimate` })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe("shot_missing_keyframe")
    expect(pipelineAnimateShot).not.toHaveBeenCalled()
    await a.close()
  })

  it("the owner's keyframe is sent, and the stored scene keeps every other shot as it was", async () => {
    const a = await app(pipelinesRoutes)
    const res = await a.inject({ method: "POST", url: `/v1/pipelines/${PIPELINE}/scenes/${SCENE}/shots/s2/reanimate` })
    expect(res.statusCode).toBe(200)
    const args = (pipelineAnimateShot as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      startFrameUrl: string
      sceneNodeData: unknown
    }
    expect(args.startFrameUrl).toBe(ownerUrl())
    expect(JSON.stringify(args.sceneNodeData)).not.toContain(VICTIM_JOB_ID)
    const written = db.updates.find((u) => u.table === "pipeline_entities")?.patch as {
      metadata: { scene_node_data: { shots: Row[] } }
    }
    expect(written.metadata.scene_node_data.shots[0]?.keyframe_url).toBe(victimUrl())
    expect(written.metadata.scene_node_data.shots[1]?.video_url).toBe("https://media.test/videos/new-clip.mp4")
    await a.close()
  })
})

describe("POST …/shots/:shot_id/reanimate — a shot whose lips were moved to its line", () => {
  it("the new clip is not marked as lip-synced, and the other shots keep their mark", async () => {
    const lips = { lipsynced_url: ownerUrl("video", "mp4", "-lips"), lipsynced_asset_id: "00000000-0000-4000-8000-000000000513" }
    const line = { dialogue_line: "Hello.", has_dialogue: true, actual_audio_duration_sec: 3 }
    db.tables.pipeline_entities![0]!.metadata = {
      scene_node_data: {
        scene_index: 1,
        video_model: "kling-turbo",
        cast_keys: [],
        shots: ["s1", "s2"].map((id) => shot(id, { keyframe_url: ownerUrl(), video_url: lips.lipsynced_url, ...line, ...lips })),
      },
    }
    const a = await app(pipelinesRoutes)
    const res = await a.inject({ method: "POST", url: `/v1/pipelines/${PIPELINE}/scenes/${SCENE}/shots/s2/reanimate` })
    await a.close()
    expect(res.statusCode).toBe(200)
    const { shots } = (db.updates.find((u) => u.table === "pipeline_entities")?.patch as { metadata: { scene_node_data: { shots: Row[] } } }).metadata.scene_node_data
    expect(shots[0]).toMatchObject(lips)
    expect(shots[1]).toMatchObject({ video_url: "https://media.test/videos/new-clip.mp4", ...line })
    expect(shots[1]).not.toHaveProperty("lipsynced_url")
    expect(shots[1]).not.toHaveProperty("lipsynced_asset_id")
  })
})

describe("POST …/shots/:shot_id/reanimate — a shot that continues an earlier one", () => {
  /** The scene of `seed()`, set to continue: s2 goes on from s1, whose clip is `clipUrl`. */
  function continuing(clipUrl: string | undefined, over: { scene?: Row; s2?: Row } = {}): void {
    db.tables.pipeline_entities![0]!.metadata = {
      scene_node_data: {
        scene_index: 1,
        shot_input_mode: "video_continuation",
        video_model: "seedance-2",
        cast_keys: [],
        shots: [
          shot("s1", { keyframe_url: ownerUrl(), video_url: clipUrl, last_frame_url: ownerUrl("image", "png", "-before-the-redo") }),
          shot("s2", { keyframe_url: ownerUrl(), extends_shot_id: "s1", ...over.s2 }),
        ],
        ...over.scene,
      },
    }
  }
  const redo = async (shotId: string) => {
    const a = await app(pipelinesRoutes)
    const res = await a.inject({ method: "POST", url: `/v1/pipelines/${PIPELINE}/scenes/${SCENE}/shots/${shotId}/reanimate` })
    await a.close()
    return res
  }
  const sent = () => vi.mocked(pipelineAnimateShot).mock.calls[0]?.[0] as { priorClipUrl?: string; priorLastFrameUrl?: () => Promise<string>; shot: { action?: string } }

  it("is made from that shot's clip as it is now, and the frame the clip ends on", async () => {
    continuing(ownerUrl("video", "mp4"))
    const res = await redo("s2")
    expect(res.statusCode).toBe(200)
    expect(sent().priorClipUrl).toBe(ownerUrl("video", "mp4"))
    // Not the stored last frame: that one stays behind when the earlier shot is made again.
    expect(await sent().priorLastFrameUrl!()).toBe("https://media.test/images/end-of-clip.png")
    expect(vi.mocked(pipelineExtractFrame).mock.calls[0]?.[0]).toMatchObject({ videoUrl: ownerUrl("video", "mp4"), mode: "last", pipelineEntityId: SCENE })
  })

  it("pays for no frame when the shot is refused: the frame is cut by the step that makes the shot, once it can be made", async () => {
    continuing(ownerUrl("video", "mp4"))
    vi.mocked(pipelineAnimateShot).mockRejectedValueOnce(new Error("Not enough credits"))
    const res = await redo("s2")
    expect(res.statusCode).toBe(502)
    expect(res.json().error).toEqual({ code: "reanimate_failed", detail: "Not enough credits" })
    expect(pipelineExtractFrame).not.toHaveBeenCalled()
  })

  it("follows the motion direction as the user left it: a continued shot is asked for by its action", async () => {
    continuing(ownerUrl("video", "mp4"), { s2: { action: "She runs.", motion_prompt: "Slow push in." } })
    expect((await redo("s2")).statusCode).toBe(200)
    expect(sent().shot.action).toBe("She runs.\n\nSlow push in.")
  })

  it("the first shot of such a scene takes no clip", async () => {
    continuing(ownerUrl("video", "mp4"))
    const res = await redo("s1")
    expect(res.statusCode).toBe(200)
    expect(pipelineExtractFrame).not.toHaveBeenCalled()
    expect(sent().priorClipUrl).toBeUndefined()
  })

  it.each<[string, string | undefined, Parameters<typeof continuing>[1], string]>([
    ["the earlier shot has no clip yet", undefined, {}, "continued_shot_has_no_clip"],
    ["attacker: the earlier clip is another user's", victimUrl("video", "mp4"), {}, "continued_shot_has_no_clip"],
    ["the model picked for the shot takes no clip", ownerUrl("video", "mp4"), { s2: { video_model: "kling-turbo" } }, "video_model_cannot_continue_a_clip"],
    ["it names a shot the scene does not have", ownerUrl("video", "mp4"), { s2: { extends_shot_id: "gone" } }, "continues_no_earlier_shot"],
  ])("refused, with nothing made, when %s", async (_name, clipUrl, over, code) => {
    continuing(clipUrl, over)
    const res = await redo("s2")
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe(code)
    expect(pipelineExtractFrame).not.toHaveBeenCalled()
    expect(pipelineAnimateShot).not.toHaveBeenCalled()
  })
})

describe("POST …/helpers/:name — a helper LLM is sent only the owner's urls", () => {
  it("attacker: fix_continuity never receives another user's keyframe or last frame", async () => {
    const a = await app(sceneHelpersRoutes)
    const res = await a.inject({
      method: "POST",
      url: `/v1/pipelines/${PIPELINE}/entities/${SCENE}/helpers/fix_continuity`,
      payload: { target_shot_id: "s2" },
    })
    expect(res.statusCode).toBe(200)
    const args = (runFixContinuity as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { scene: { shots: Row[] } }
    expect(JSON.stringify(args.scene)).not.toContain(VICTIM_JOB_ID)
    expect(args.scene.shots[1]?.keyframe_url).toBe(ownerUrl())
    await a.close()
  })
})

/**
 * The film editor's two synchronous shot generations (a keyframe re-roll, a
 * clip re-animate) reserve inside the call they await, and answer any throw
 * as their own 502. A deployment's external wallet that declined with its
 * reason or a next step answers as every reservation refusal does instead:
 * a 402 `external_wallet_denied` that names them, which the editor shows. A
 * decline that says neither, and every other failure, answers as before.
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
vi.mock("../../ee/pipelines/services/pipeline-animate-shot.js", () => ({ pipelineAnimateShot: vi.fn() }))
vi.mock("../../ee/pipelines/services/pipeline-generate-image.js", () => ({ pipelineGenerateImage: vi.fn() }))
vi.mock("../../ee/pipelines/continuity.js", () => ({ allocateReferenceSlots: vi.fn(async () => []) }))
vi.mock("../../ee/pipelines/queue.js", () => ({ enqueuePipelineRun: vi.fn(async () => undefined) }))
vi.mock("../../ee/pipelines/events.js", () => ({
  pipelineEvents: { publish: vi.fn(), subscribe: vi.fn(() => () => undefined) },
}))

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }))

vi.mock("../../lib/supabase.js", () => {
  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = []
    const rows = () => (db.tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: () => chain,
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
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
    }
    return chain
  }
  return { supabase: { from } }
})

import { pipelineAnimateShot } from "../../ee/pipelines/services/pipeline-animate-shot.js"
import { pipelineGenerateImage } from "../../ee/pipelines/services/pipeline-generate-image.js"
import { ExternalWalletError } from "../../ee/billing/external-wallet-client.js"
import { pipelinesRoutes } from "../pipelines.js"
import { OWNER_ID, STORAGE_OWNER_ROWS, ownerUrl, useStorageHost } from "../../test/storage-owner-tables.js"

const PIPELINE = "00000000-0000-4000-8000-000000000611"
const SCENE = "00000000-0000-4000-8000-000000000612"
const DECLINE = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example/upgrade" } as const

function seed(): void {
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
              {
                shot_id: "s1",
                camera: { shot_type: "wide", angle: "eye_level", motion: "static" },
                shot_intent: { needs_multishot_reference: false, is_loopable: false, needs_music_suppression: true, is_match_cut: false },
                duration_seconds: 4,
                keyframe_url: ownerUrl(),
                visual_keyframe_prompt: "a lighthouse at dusk",
              },
            ],
          },
        },
      },
    ],
    jobs: STORAGE_OWNER_ROWS.jobs.map((r) => ({ ...r })),
    assets: [],
  }
}

async function post(path: "regenerate-keyframe" | "reanimate") {
  const a = Fastify({ logger: false })
  a.addHook("preHandler", async (req) => {
    ;(req as unknown as { userId: string }).userId = OWNER_ID
  })
  await a.register(pipelinesRoutes)
  await a.ready()
  const res = await a.inject({ method: "POST", url: `/v1/pipelines/${PIPELINE}/scenes/${SCENE}/shots/s1/${path}` })
  await a.close()
  return res
}

const GENERATIONS = [
  { path: "regenerate-keyframe" as const, generate: () => pipelineGenerateImage, failedCode: "keyframe_regen_failed" },
  { path: "reanimate" as const, generate: () => pipelineAnimateShot, failedCode: "reanimate_failed" },
]

let restoreHost: () => void
beforeEach(() => {
  vi.clearAllMocks()
  restoreHost = useStorageHost()
  seed()
})
afterEach(() => restoreHost())

describe.each(GENERATIONS)("POST …/shots/:shot_id/$path — a deployment wallet's decline", ({ path, generate, failedCode }) => {
  it("that says why and offers a step answers as a reservation refusal, naming them", async () => {
    vi.mocked(generate()).mockRejectedValueOnce(new ExternalWalletError("external_wallet_denied", DECLINE))
    const res = await post(path)
    expect(res.statusCode).toBe(402)
    expect(res.json()).toEqual({
      error: { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", ...DECLINE },
    })
  })

  it("that says only why answers with its reason alone", async () => {
    vi.mocked(generate()).mockRejectedValueOnce(new ExternalWalletError("external_wallet_denied", { reason: "not_in_plan" }))
    const res = await post(path)
    expect(res.statusCode).toBe(402)
    expect(res.json().error).toEqual({ code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", reason: "not_in_plan" })
  })

  it("that says neither answers exactly as before: its own 502, the message as its detail", async () => {
    vi.mocked(generate()).mockRejectedValueOnce(new ExternalWalletError("external_wallet_denied"))
    const res = await post(path)
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ error: { code: failedCode, detail: "The shared wallet could not authorize this generation." } })
  })

  it("any other failure answers exactly as before", async () => {
    vi.mocked(generate()).mockRejectedValueOnce(new Error("provider timed out"))
    const res = await post(path)
    expect(res.statusCode).toBe(502)
    expect(res.json()).toEqual({ error: { code: failedCode, detail: "provider timed out" } })
  })
})

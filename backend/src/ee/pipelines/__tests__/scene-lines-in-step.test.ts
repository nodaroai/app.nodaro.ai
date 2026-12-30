/**
 * The voice of a lip-synced shot is heard while its lips move, in the shot and
 * in the scene it is joined into, rendered by the REAL ffmpeg. Each clip beeps
 * while its picture flashes, as a voice sounds while lips move; every beep of
 * the scene must still fall on its flash. The finished film:
 * `pipeline-final-merge-sound.test.ts`.
 *
 * Stood in: the models (a local clip each), the workers (Combine Videos' own
 * render runs on local files), the measuring before the charge, the uploads, the
 * job rows and the credits. Runs where ffmpeg is on PATH (Backend Tests install
 * the production-pinned build).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { spawnSync } from "node:child_process"
import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SceneNodeData } from "@nodaro/shared/pipeline"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { CLIP_SEC, expectBeepsOnTheirFlashes, writeFlashClip } from "../../../test/flash-and-beep.js"

const world = vi.hoisted(() => ({ dir: "" }))
/** The local file a stood-in storage address names. */
const fileOf = vi.hoisted(() => (url: string) => `${world.dir}/${url.split("/").pop()}`)

vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  downloadFile: async (url: string, dest: string) => copyFile(fileOf(url), dest),
  downloadEditingSource: async (url: string, dest: string) => copyFile(fileOf(url), dest),
}))
vi.mock("../../../lib/video-utility-length.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/video-utility-length.js")>()),
  measureVideoUtilityCharge: async () => ({ ok: true, secs: [2, 2, 2], fps: [24, 24, 24], units: 1 }),
  videoUtilityMeasuredBaseCredits: async () => 1,
}))
vi.mock("../../../lib/app-settings.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/app-settings.js")>()),
  getAppSettings: async () => ({ cost_markup_percent: 0, service_margin_percent: {} }),
}))
// The worker lane, with Combine Videos' own render behind it.
vi.mock("../services/_run-worker-job.js", () => ({
  runPipelineWorkerJob: async (args: { jobName: string; buildPayload: (jobId: string, usageLogId: string) => Record<string, unknown> }) => {
    expect(args.jobName).toBe("combine-videos")
    const { combineVideos } = await import("../../../providers/video/combine-videos.js")
    const { outputPath } = await combineVideos(args.buildPayload("job-join", "log") as unknown as Parameters<typeof combineVideos>[0])
    await copyFile(outputPath, fileOf("https://r2/scene.mp4"))
    return { jobId: "job-join", assetId: "scene-asset", assetUrl: "https://r2/scene.mp4", creditsSpent: 0 }
  },
}))
vi.mock("../services/pipeline-animate-shot.js", () => ({
  pipelineAnimateShot: async ({ shot }: { shot: { shot_id: string } }) => ({ jobId: "j", assetId: "clip", assetUrl: `https://r2/silent-${shot.shot_id}.mp4`, creditsSpent: 0, videoModel: "kling-turbo" }),
}))
vi.mock("../services/pipeline-generate-speech.js", () => ({
  pipelineGenerateSpeech: async () => ({ jobId: "j", assetId: "line", assetUrl: "https://r2/line.mp3", creditsSpent: 0, audioDurationSec: 1 }),
}))
vi.mock("../services/pipeline-lip-sync.js", () => ({
  pipelineLipSync: async ({ videoUrl }: { videoUrl: string }) => ({ jobId: "j", assetId: "lips", assetUrl: videoUrl.replace("silent-", "speaks-"), creditsSpent: 0 }),
}))
vi.mock("../continuity.js", () => ({
  extractLastFrame: vi.fn(),
  extractFramesForCritic: vi.fn(),
  allocateReferenceSlots: async () => [],
  prepareSceneRefContext: async () => ({ entitiesByTypeKey: new Map() }),
}))
vi.mock("../llms/image-critic.js", () => ({ runImageCritic: vi.fn() }))
vi.mock("../llms/video-critic.js", () => ({ runVideoCritic: vi.fn() }))

import { runSceneInternalPipeline } from "../scene-internal-pipeline.js"

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0
/** Real renders: a few seconds on a laptop, a few times that on a busy host. */
const REAL_MEDIA_TIMEOUT_MS = scaledTimeout(30_000)

const shot = (id: string, line: string | null) => ({
  shot_id: id, dialogue_line: line, duration_seconds: CLIP_SEC, keyframe_url: `https://r2/${id}.png`, visual_keyframe_prompt: id, motion_prompt: id,
  shot_intent: { needs_multishot_reference: false, is_loopable: false, needs_music_suppression: true, is_match_cut: false },
})

/** The joined scene of these shots on a model that makes silent clips: each line is spoken and the lips are moved to it. */
async function joinScene(shots: ReturnType<typeof shot>[]): Promise<void> {
  const data = { scene_index: 1, video_model: "kling-turbo", shot_input_mode: "first_frame", cast_keys: [], shots } as unknown as SceneNodeData
  const result = await runSceneInternalPipeline(
    { supabase: {} as never, pipelineId: "p1", userId: "u1" },
    { id: "scene-1", metadata: { scene_node_data: data } },
    { mode: "parallel", lipSyncEnabled: true, runImageCritic: false },
  )
  expect(result).toMatchObject({ ok: true, composite_video_url: "https://r2/scene.mp4" })
}

describe.skipIf(!hasFfmpeg)("a lip-synced line stays in step with its picture", () => {
  beforeAll(async () => {
    world.dir = await mkdtemp(join(tmpdir(), "scene-lines-"))
    for (const id of ["s1", "s2", "s3", "short"]) {
      await writeFlashClip(join(world.dir, `silent-${id}.mp4`))
      // The sound of the short one ends before its picture.
      await writeFlashClip(join(world.dir, `speaks-${id}.mp4`), id === "short" ? CLIP_SEC - 0.3 : CLIP_SEC)
    }
  }, REAL_MEDIA_TIMEOUT_MS)
  afterAll(async () => { if (world.dir) await rm(world.dir, { recursive: true, force: true }) })

  it("in each shot of a scene, the first ones included", async () => {
    await joinScene([shot("s1", "One."), shot("s2", "Two."), shot("s3", "Three.")])
    await expectBeepsOnTheirFlashes(join(world.dir, "scene.mp4"), [0, 1, 2])
  }, REAL_MEDIA_TIMEOUT_MS)

  it("next to a shot without sound, and after one whose sound ends early", async () => {
    await joinScene([shot("short", "One."), shot("s2", null), shot("s3", "Three.")])
    await expectBeepsOnTheirFlashes(join(world.dir, "scene.mp4"), [0, 2])
  }, REAL_MEDIA_TIMEOUT_MS)
})

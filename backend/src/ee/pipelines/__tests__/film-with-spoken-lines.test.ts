/**
 * The last steps of a film whose shots speak: the merge is told which scenes
 * say a line, and the music is as long as the film a long line made longer.
 * A film without a lip-synced line gets the music it was planned with, and
 * nothing of it is measured.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ShotSpec } from "@nodaro/shared/pipeline"

vi.mock("../music-timeline.js", () => ({ runMusicTimeline: vi.fn() }))
vi.mock("../services/pipeline-final-merge.js", () => ({ pipelineFinalMerge: vi.fn() }))
vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  probeVideoStreamDurationSource: vi.fn(),
}))

import { probeVideoStreamDurationSource } from "../../../providers/video/ffmpeg-utils.js"
import { runMusicTimeline } from "../music-timeline.js"
import { pipelineFinalMerge } from "../services/pipeline-final-merge.js"
import { STAGE_7_SUB_STEPS, type SubStepContext } from "../sub-steps/_step-registry.js"
import { OWNER_ID, ownerUrl, useStorageHost, victimUrl, withStorageOwnerTables } from "../../../test/storage-owner-tables.js"

const PLANNED_SEC = 30

type MadeShot = Pick<ShotSpec, "has_dialogue" | "lipsynced_url" | "actual_audio_duration_sec">
interface MadeScene {
  readonly model?: string
  readonly shots: readonly Partial<MadeShot>[]
  readonly url?: string
}

const LIP_SYNCED: Partial<MadeShot> = { has_dialogue: true, lipsynced_url: "https://r2/lips.mp4", actual_audio_duration_sec: 8 }
/** A line whose lip sync is off, or failed: it is in no clip. */
const NOT_LIP_SYNCED: Partial<MadeShot> = { has_dialogue: true, actual_audio_duration_sec: 8 }
/** The clip of a model that was given the voice. */
const MADE_TO_THE_VOICE: Partial<MadeShot> = { has_dialogue: true, lipsynced_url: "https://r2/clip.mp4" }
const NO_LINE: Partial<MadeShot> = {}

const database = {
  from: (table: string) =>
    table === "pipelines"
      ? { update: () => ({ eq: async () => ({ error: null }) }) }
      : { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) },
}

function filmOf(scenes: readonly MadeScene[], over: Partial<SubStepContext> = {}): SubStepContext {
  return {
    supabase: database as never,
    pipelineId: "p1",
    stageId: "stage-7",
    userId: OWNER_ID,
    mode: "auto",
    config: {},
    targetDurationSec: PLANNED_SEC,
    stageOutputAcc: {},
    completed: {},
    scenes: scenes.map((scene, i) => ({
      id: `scene-${i}`,
      entity_key: `scene_0${i}`,
      metadata: {
        scene_node_data: {
          video_model: scene.model ?? "kling-turbo",
          composite_video_url: scene.url ?? `https://r2/scene-${i}.mp4`,
          shots: scene.shots.map((made, n) => ({ shot_id: `shot_0${n}`, duration_seconds: 5, ...made })),
        },
      },
    })),
    ...over,
  }
}

const step = (key: string) => STAGE_7_SUB_STEPS.find((s) => s.key === key)!

let restoreHost: () => void
beforeEach(() => {
  vi.clearAllMocks()
  restoreHost = useStorageHost()
  vi.mocked(runMusicTimeline).mockResolvedValue({ enabled: true, musicAssetUrl: "https://r2/music.mp3", beatGrid: [], detectedBPM: 0, plannedBPM: 0, realignmentNeeded: false })
  vi.mocked(pipelineFinalMerge).mockResolvedValue({ finalAssetId: "film", finalAssetUrl: "https://r2/film.mp4", finalDurationSeconds: 30 })
})
afterEach(() => restoreHost())

describe("the merge is told which scenes say a line", () => {
  async function speaking(scenes: readonly MadeScene[]): Promise<unknown[]> {
    expect(await step("final_merge").run(filmOf(scenes))).toEqual({ kind: "continue" })
    return vi.mocked(pipelineFinalMerge).mock.calls[0]![0].scenes.map((s) => s.speaksLine)
  }

  it("a lip-synced clip, a clip made to its voice and a clip of a model that speaks do", async () => {
    expect(await speaking([
      { shots: [NO_LINE, LIP_SYNCED] },
      { model: "seedance-2", shots: [MADE_TO_THE_VOICE] },
      { model: "veo3_lite", shots: [{ has_dialogue: true }] },
      // Saved with a tier that is made as VEO 3.1 Lite now.
      { model: "veo3", shots: [{ has_dialogue: true }] },
    ])).toEqual([true, true, true, true])
  })

  it("a line in no clip, and a scene without one, do not", async () => {
    expect(await speaking([
      { shots: [NOT_LIP_SYNCED] },
      { model: "seedance-2", shots: [NOT_LIP_SYNCED] },
      { shots: [NO_LINE] },
      { model: "veo3_lite", shots: [NO_LINE] },
    ])).toEqual([false, false, false, false])
  })
})

describe("the music of a film whose lines make it longer", () => {
  const lengths = (byUrl: Record<string, number>) =>
    vi.mocked(probeVideoStreamDurationSource).mockImplementation(async (url) => {
      const sec = byUrl[url.split("/").pop()!]
      if (sec === undefined) throw new Error(`unreadable: ${url}`)
      return sec
    })
  async function musicSec(ctx: SubStepContext): Promise<number> {
    expect(await step("music").run(ctx)).toEqual({ kind: "continue" })
    return vi.mocked(runMusicTimeline).mock.calls[0]![0].totalDurationSec
  }

  it("plays as long as its scenes do", async () => {
    lengths({ "scene-0.mp4": 10, "scene-1.mp4": 17.25, "scene-2.mp4": 10 })
    expect(await musicSec(filmOf([{ shots: [NO_LINE] }, { shots: [LIP_SYNCED] }, { shots: [NO_LINE] }]))).toBeCloseTo(37.25, 5)
  })

  it("plays as long as planned when the scenes are not longer", async () => {
    lengths({ "scene-0.mp4": 10, "scene-1.mp4": 10 })
    expect(await musicSec(filmOf([{ shots: [LIP_SYNCED] }, { shots: [NO_LINE] }]))).toBe(PLANNED_SEC)
  })

  it("plays as long as planned when a scene cannot be read", async () => {
    lengths({ "scene-0.mp4": 40 })
    expect(await musicSec(filmOf([{ shots: [LIP_SYNCED] }, { shots: [NO_LINE] }]))).toBe(PLANNED_SEC)
  })

  it("only the owner's scenes are read", async () => {
    lengths({ [ownerUrl("video", "mp4").split("/").pop()!]: 41 })
    const ctx = filmOf(
      [{ shots: [LIP_SYNCED], url: ownerUrl("video", "mp4") }, { shots: [NO_LINE], url: victimUrl("video", "mp4") }],
      { supabase: withStorageOwnerTables(database) as never },
    )
    expect(await musicSec(ctx)).toBe(41)
    expect(vi.mocked(probeVideoStreamDurationSource).mock.calls).toEqual([[ownerUrl("video", "mp4")]])
  })

  it.each([
    ["a film without a line", [{ shots: [NO_LINE] }]],
    ["a film whose lines are in no clip", [{ shots: [NOT_LIP_SYNCED] }]],
    ["a film whose model makes each clip to its line", [{ model: "seedance-2", shots: [MADE_TO_THE_VOICE] }]],
    ["a film whose model speaks", [{ model: "veo3_lite", shots: [{ has_dialogue: true }] }]],
  ] satisfies [string, MadeScene[]][])("%s keeps the music it was planned with, unmeasured", async (_name, scenes) => {
    lengths({ "scene-0.mp4": 90 })
    expect(await musicSec(filmOf(scenes))).toBe(PLANNED_SEC)
    expect(probeVideoStreamDurationSource).not.toHaveBeenCalled()
  })

  it("nothing is measured for a film without music", async () => {
    lengths({ "scene-0.mp4": 90 })
    expect(await musicSec(filmOf([{ shots: [LIP_SYNCED] }], { config: { music_enabled: false } }))).toBe(PLANNED_SEC)
    expect(probeVideoStreamDurationSource).not.toHaveBeenCalled()
  })
})

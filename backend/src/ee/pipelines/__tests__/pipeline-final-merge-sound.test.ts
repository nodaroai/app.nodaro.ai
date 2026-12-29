/**
 * What is heard in a finished film, rendered by the REAL ffmpeg from small
 * scenes: one with a 440 Hz tone, one whose file has no sound at all and one
 * with a 1,320 Hz tone. In a film with a spoken line each tone is heard while
 * the picture of its own scene is on, whichever scene comes first and whichever
 * way they are joined, and a voice stays in step with its picture. A film
 * without a spoken line sounds as it always did.
 *
 * Stood in: the downloads (a copy of the local file), the upload (the film is
 * kept), the job row and the credits. Runs where ffmpeg is on PATH (Backend
 * Tests install the production-pinned build).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFile, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { CLIP_SEC, expectBeepsOnTheirFlashes, writeFlashClip } from "../../../test/flash-and-beep.js"

const world = vi.hoisted(() => ({ dir: "", film: "" }))

vi.mock("../../../providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../providers/video/ffmpeg-utils.js")>()),
  downloadFile: async (url: string, dest: string) => copyFile(join(world.dir, url.split("/").pop()!), dest),
}))
vi.mock("../../../lib/storage.js", () => ({
  uploadFileToR2: async (path: string) => {
    await copyFile(path, world.film)
    return "https://r2/final.mp4"
  },
}))
vi.mock("../../../lib/insert-job.js", () => ({ insertInternalJob: async () => ({ data: { id: "job-1" }, error: null }) }))
vi.mock("../../../lib/job-failure.js", () => ({ markJobFailed: async () => true }))
vi.mock("../../../lib/credits-job-lifecycle.js", () => ({ commitReservedCreditsForJob: async () => undefined, refundReservedCreditsForJob: async () => undefined }))
vi.mock("../../../workers/shared.js", () => ({ markJobCompletedDetailed: async () => "completed" }))
vi.mock("../../billing/credits.js", () => ({ CreditsService: { reserveCredits: async () => ({ usageLogId: "log-1", creditsReserved: 3, watermark: false }) } }))
vi.mock("../pipeline-payer.js", () => ({ getPipelineBillingContext: async (_db: unknown, _id: string, userId: string) => ({ payer: "user", userId }) }))

import { pipelineFinalMerge } from "../services/pipeline-final-merge.js"

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0
/** Real renders: well under a second each on a laptop, a few times that on a busy host. */
const REAL_MEDIA_TIMEOUT_MS = scaledTimeout(15_000)

const SCENE_SEC = 2
/** The tone each scene sounds, or nothing at all. */
const SCENES = { low: 440, silent: undefined, high: 1320 } as const
type Scene = keyof typeof SCENES
const COLOUR: Record<Scene, string> = { low: "red", silent: "blue", high: "green" }
/** The tones the music and the narrator sound. */
const MUSIC_HZ = 3300
const NARRATOR_HZ = 6600

const supabase = {
  from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "asset-1" }, error: null }) }) }) }),
} as never

interface Film {
  readonly transition: "hard_cut" | "dissolve"
  /** A clip of the film says a line. */
  readonly spokenLine: boolean
  readonly music?: boolean
  readonly narrator?: boolean
}

/** Makes the film of `scenes`, in that order, each joined to the next by the transition; its length. */
async function film(scenes: readonly (Scene | "speaker")[], how: Film): Promise<number> {
  const result = await pipelineFinalMerge({
    supabase,
    pipelineId: "p1",
    userId: "u1",
    scenes: scenes.map((scene, i) => ({
      sceneEntityId: scene,
      compositeUrl: `https://r2/${scene}.mp4`,
      speaksLine: how.spokenLine && scene !== "silent",
      shots: [{ shot_id: `shot_0${i}`, duration_seconds: SCENE_SEC, cut_decision: { in_offset_sec: 0, out_offset_sec: 0, transition_to_next: how.transition } }],
    })),
    musicAssetUrl: how.music ? "https://r2/music.m4a" : "",
    ...(how.narrator ? { narrationAssetUrl: "https://r2/narrator.m4a" } : {}),
    fadeOutDurationSec: 0.1,
  })
  return result.finalDurationSeconds
}

/** A tone this quiet is not in the film. */
const NOT_HEARD_DB = -60

/** How loud a tone is in the film between two times, in dB. */
function level(hz: number, fromSec: number, toSec: number): number {
  const { stderr } = spawnSync("ffmpeg", [
    "-nostdin", "-hide_banner", "-ss", String(fromSec), "-t", String(toSec - fromSec), "-i", world.film,
    "-vn", "-af", `bandpass=f=${hz}:width_type=h:w=80,volumedetect`, "-f", "null", "-",
  ])
  return Math.max(NOT_HEARD_DB, Number(/mean_volume: (-?[\d.]+) dB/.exec(stderr.toString())?.[1] ?? NOT_HEARD_DB))
}

/** Which of the two scenes' tones is heard in the film between two times. */
function heard(fromSec: number, toSec: number): string[] {
  return (["low", "high"] as const).filter((scene) => level(SCENES[scene], fromSec, toSec) > -40)
}

/** How loud the music and the narrator are while the second scene is on. */
const backgroundLevels = () => ({ music: level(MUSIC_HZ, 2.1, 2.9), narrator: level(NARRATOR_HZ, 2.1, 2.9) })
/** The same levels, to half a decibel. */
function expectSameLevels(got: ReturnType<typeof backgroundLevels>, want: ReturnType<typeof backgroundLevels>): void {
  expect(Math.abs(got.music - want.music), `music at ${got.music} dB, not ${want.music}`).toBeLessThan(0.5)
  expect(Math.abs(got.narrator - want.narrator), `narrator at ${got.narrator} dB, not ${want.narrator}`).toBeLessThan(0.5)
}

function writeTone(name: string, hz: number, sec: number): void {
  execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${hz}:sample_rate=44100:duration=${sec}`, "-c:a", "aac", join(world.dir, name)])
}

describe.skipIf(!hasFfmpeg)("a finished film is heard as its scenes are", () => {
  beforeAll(async () => {
    world.dir = await mkdtemp(join(tmpdir(), "film-sound-"))
    world.film = join(world.dir, "film.mp4")
    for (const scene of Object.keys(SCENES) as Scene[]) {
      const tone = SCENES[scene]
      execFileSync("ffmpeg", [
        "-nostdin", "-v", "error", "-y",
        "-f", "lavfi", "-i", `color=c=${COLOUR[scene]}:s=160x90:r=24:d=${SCENE_SEC}`,
        ...(tone === undefined ? [] : ["-f", "lavfi", "-i", `sine=frequency=${tone}:sample_rate=44100:duration=${SCENE_SEC}`, "-c:a", "aac"]),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
        join(world.dir, `${scene}.mp4`),
      ])
    }
    writeTone("music.m4a", MUSIC_HZ, 12)
    writeTone("narrator.m4a", NARRATOR_HZ, 12)
    await writeFlashClip(join(world.dir, "speaker.mp4"), CLIP_SEC)
  }, REAL_MEDIA_TIMEOUT_MS)
  afterAll(async () => { if (world.dir) await rm(world.dir, { recursive: true, force: true }) })
  beforeEach(async () => { await rm(world.film, { force: true }) })

  describe("a film with a spoken line", () => {
    it("joined by cuts, with a silent scene first", async () => {
      expect(await film(["silent", "low", "high"], { transition: "hard_cut", spokenLine: true })).toBeCloseTo(6, 0)
      expect(heard(0.2, 1.8)).toEqual([])
      expect(heard(2.2, 3.8)).toEqual(["low"])
      expect(heard(4.2, 5.8)).toEqual(["high"])
    }, REAL_MEDIA_TIMEOUT_MS)

    it("joined by cuts, with a silent scene in the middle", async () => {
      await film(["low", "silent", "high"], { transition: "hard_cut", spokenLine: true })
      expect(heard(0.2, 1.8)).toEqual(["low"])
      expect(heard(2.2, 3.8)).toEqual([])
      expect(heard(4.2, 5.8)).toEqual(["high"])
    }, REAL_MEDIA_TIMEOUT_MS)

    it("joined by dissolves, each of which the two scenes share for half a second", async () => {
      expect(await film(["low", "silent", "high"], { transition: "dissolve", spokenLine: true })).toBeCloseTo(5, 0)
      expect(heard(0.2, 1.4)).toEqual(["low"])
      expect(heard(2.1, 2.9)).toEqual([])
      expect(heard(3.6, 4.8)).toEqual(["high"])
    }, REAL_MEDIA_TIMEOUT_MS)

    it.each(["hard_cut", "dissolve"] as const)("the voice stays in step with its picture through a %s", async (transition) => {
      await film(["speaker", "speaker", "speaker"], { transition, spokenLine: true })
      await expectBeepsOnTheirFlashes(world.film, [0, 1, 2])
    }, REAL_MEDIA_TIMEOUT_MS)

    it.each([
      ["music", { music: true }],
      ["music and a narrator", { music: true, narrator: true }],
    ])("its scenes are heard through dissolves over %s, as loud as in a film joined by cuts", async (_name, background) => {
      // All its scenes have sound, so a film joined by cuts has always kept them.
      await film(["low", "high", "low"], { transition: "hard_cut", spokenLine: false, ...background })
      const byCuts = backgroundLevels()

      await film(["low", "high", "low"], { transition: "dissolve", spokenLine: true, ...background })
      expect(heard(0.2, 1.4)).toEqual(["low"])
      expect(heard(2.1, 2.9)).toEqual(["high"])
      expectSameLevels(backgroundLevels(), byCuts)
    }, REAL_MEDIA_TIMEOUT_MS)
  })

  describe("a film without a spoken line", () => {
    it.each([
      ["music", { music: true }],
      ["narrator", { narrator: true }],
      ["music and narrator", { music: true, narrator: true }],
    ])("its %s keep their level through dissolves", async (_name, background) => {
      // What such a film always was: a silent picture under its background.
      await film(["silent", "silent", "silent"], { transition: "dissolve", spokenLine: false, ...background })
      const alone = backgroundLevels()

      await film(["low", "high", "low"], { transition: "dissolve", spokenLine: false, ...background })
      expect(heard(0.2, 4.8)).toEqual([])
      expectSameLevels(backgroundLevels(), alone)
    }, REAL_MEDIA_TIMEOUT_MS)

    it("its music keeps its level when the first scene has no sound", async () => {
      await film(["silent", "silent", "silent"], { transition: "hard_cut", spokenLine: false, music: true })
      const alone = backgroundLevels()

      await film(["silent", "low", "high"], { transition: "hard_cut", spokenLine: false, music: true })
      expect(heard(0.2, 5.8)).toEqual([])
      expectSameLevels(backgroundLevels(), alone)
    }, REAL_MEDIA_TIMEOUT_MS)
  })
})

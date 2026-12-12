// @test-watches frontend/src/ee/lib/freecut-ai/edit-plan.ts frontend/src/ee/lib/freecut-ai/title-style.ts frontend/src/ee/lib/freecut-ai/run/broll.ts frontend/src/ee/lib/freecut-ai/run/titles.ts frontend/src/ee/lib/freecut-ai/run/picture.ts frontend/src/ee/lib/freecut-ai/run-ai-edit.ts frontend/src/ee/lib/freecut-ai/request-reading.ts
/**
 * The plan of an agent's Edit with AI run: what is refused before anything
 * reaches the tab, how one plan always hashes alike, and that the steps, the
 * looks, the layouts and the bounds restated here are the panel's own (read
 * from its source, which this server may not import).
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  BROLL_MAX,
  BROLL_MIN,
  CLIPS_MAX,
  CLIPS_MIN,
  EDIT_STEPS,
  LOOKS,
  MUSIC_STYLE_MAX,
  PICTURE_INSTRUCTION_MAX,
  PICTURE_SHOTS_MAX,
  PICTURE_SHOTS_MIN,
  PICTURE_WHAT_MAX,
  SPEAKER_LAYOUTS,
  TITLE_LOOKS,
  TITLES_MAX,
  TITLES_MIN,
  normalizedPlan,
  planHash,
  runPlan,
  runVideo,
} from "../run-plan.js"

/** The panel's files the plan restates, each named in full (as the @test-watches line above declares them). */
const PANEL_FILES = {
  "edit-plan.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/edit-plan.ts", import.meta.url),
  "title-style.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/title-style.ts", import.meta.url),
  "run/broll.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/run/broll.ts", import.meta.url),
  "run/titles.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/run/titles.ts", import.meta.url),
  "run/picture.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/run/picture.ts", import.meta.url),
  "run-ai-edit.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/run-ai-edit.ts", import.meta.url),
  "request-reading.ts": new URL("../../../../../../frontend/src/ee/lib/freecut-ai/request-reading.ts", import.meta.url),
} as const
const source = (path: keyof typeof PANEL_FILES) => readFileSync(fileURLToPath(PANEL_FILES[path]), "utf8")
/** The strings of `export const NAME = [ ... ]` in a source file. */
function listIn(text: string, name: string): string[] {
  const body = new RegExp(`export const ${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(text)?.[1]
  expect(body, `${name} is no longer written as a list`).toBeDefined()
  return [...body!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
}
/** The number of `export const NAME = n` (or `const NAME = n`) in a source file. */
function numberIn(text: string, name: string): number {
  const value = new RegExp(`(?:export )?const ${name}\\s*=\\s*([\\d_]+)`).exec(text)?.[1]
  expect(value, `${name} is no longer a number`).toBeDefined()
  return Number(value!.replace(/_/g, ""))
}

const issueOf = (value: unknown): string => {
  const parsed = runPlan.safeParse(value)
  return parsed.success ? "" : parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
}

describe("an agent's run plan", () => {
  it("takes the steps and each setting with its step", () => {
    const plan = {
      steps: ["captions", "pauses", "music", "color", "picture", "broll", "titles", "clips", "layout"],
      musicStyle: "calm piano, light percussion",
      look: "cool",
      picture: { instruction: "Replace the mug with a glass of water. Keep everything else the same.", what: "the mug" },
      pictureShots: 2,
      brollCount: 4,
      titleCount: 3,
      titleLook: "sticker",
      clips: 3,
      layout: "side",
    }
    expect(runPlan.safeParse(plan).success, issueOf(plan)).toBe(true)
    // A media file named in the style is fine, as in every text an agent sends.
    expect(runPlan.safeParse({ steps: ["music"], musicStyle: "like the beat of intro.mp3" }).success).toBe(true)
  })

  it("a plan with an unknown step, a setting without its step, or a web address in music_style is a validation error", () => {
    const refused: Array<[unknown, RegExp]> = [
      [{ steps: [] }, /steps/],
      [{ steps: ["teleport"] }, /steps/],
      [{ steps: ["pauses", "pauses"] }, /each step once/],
      [{ steps: ["pauses"], look: "warm" }, /look is taken only with the color step/],
      [{ steps: ["pauses"], musicStyle: "calm" }, /musicStyle is taken only with the music step/],
      [{ steps: ["broll"], titleCount: 3 }, /titleCount is taken only with the titles step/],
      [{ steps: ["pauses"], pictureShots: 2 }, /pictureShots is taken only with the picture step/],
      [{ steps: ["picture"] }, /picture\.instruction/],
      [{ steps: ["music"], musicStyle: "like https://example.com/song" }, /web address/],
      [{ steps: ["music"], musicStyle: "calm, see example.com" }, /web address/],
      [{ steps: ["music"], musicStyle: "www.example.org beats" }, /web address/],
      [{ steps: ["picture"], picture: { instruction: "Make it night", what: "see evil.com" } }, /web address/],
      [{ steps: ["picture"], picture: { instruction: "Put javascript:alert(1) on screen" } }, /web address/],
      [{ steps: ["music"], musicStyle: "calm\u0000piano" }, /printable/],
      [{ steps: ["music"], musicStyle: "calm piano" }, /printable/],
      [{ steps: ["music"], musicStyle: "x".repeat(MUSIC_STYLE_MAX + 1) }, /musicStyle/],
      [{ steps: ["picture"], picture: { instruction: "x".repeat(PICTURE_INSTRUCTION_MAX + 1) } }, /instruction/],
      [{ steps: ["picture"], picture: { instruction: "Make it night", what: "x".repeat(PICTURE_WHAT_MAX + 1) } }, /what/],
      [{ steps: ["color"], look: "sepia" }, /look/],
      [{ steps: ["layout"], layout: "wide" }, /layout/],
      [{ steps: ["clips"], clips: CLIPS_MAX + 1 }, /clips/],
      [{ steps: ["clips"], clips: 2.5 }, /clips/],
      [{ steps: ["broll"], brollCount: BROLL_MAX + 1 }, /brollCount/],
      [{ steps: ["titles"], titleCount: 0 }, /titleCount/],
      [{ steps: ["picture"], picture: { instruction: "Make it night" }, pictureShots: PICTURE_SHOTS_MAX + 1 }, /pictureShots/],
      // Nothing the plan does not know: an address or a request in words never rides along.
      [{ steps: ["music"], videoUrl: "https://example.com/v.mp4" }, /videoUrl|Unrecognized/],
      [{ steps: ["pauses"], request: "cut the pauses" }, /request|Unrecognized/],
      [{ steps: ["picture"], picture: { instruction: "Make it night", url: "https://example.com" } }, /url|Unrecognized/],
    ]
    for (const [plan, why] of refused) {
      expect(runPlan.safeParse(plan).success, JSON.stringify(plan)).toBe(false)
      expect(issueOf(plan), JSON.stringify(plan)).toMatch(why)
    }
  })

  it("a video is a media id, never an address", () => {
    for (const ok of ["m_1", "3f2c9a1e-7b6d-4c1a-9e2f-1a2b3c4d5e6f", "clip-01"]) expect(runVideo.safeParse(ok).success, ok).toBe(true)
    for (const bad of ["https://example.com/v.mp4", "../v", "a b", "", "x".repeat(129), "v.mp4"]) expect(runVideo.safeParse(bad).success, bad).toBe(false)
  })

  it("is taken in the cards' order, and one plan hashes alike whatever the order it was written in", () => {
    const a = runPlan.parse({ steps: ["music", "pauses"], musicStyle: "calm" })
    const b = runPlan.parse({ musicStyle: "calm", steps: ["pauses", "music"] })
    expect(normalizedPlan(a).steps).toEqual(["pauses", "music"])
    expect(planHash(a, null)).toBe(planHash(b, null))
    expect(planHash(a, "m_1")).toBe(planHash(b, "m_1"))
    // Another video, step or setting is another plan.
    expect(planHash(a, "m_1")).not.toBe(planHash(a, null))
    expect(planHash(a, "m_1")).not.toBe(planHash(a, "m_2"))
    expect(planHash(runPlan.parse({ steps: ["pauses", "music"], musicStyle: "loud" }), null)).not.toBe(planHash(a, null))
    expect(planHash(runPlan.parse({ steps: ["pauses"] }), null)).not.toBe(planHash(a, null))
    expect(planHash(a, null)).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("the plan's lists and bounds are the panel's own", () => {
  it("the steps, looks and layouts", () => {
    const editPlan = source("edit-plan.ts")
    expect([...EDIT_STEPS]).toEqual(listIn(editPlan, "EDIT_STEPS"))
    expect([...LOOKS]).toEqual(listIn(editPlan, "LOOKS"))
    expect([...SPEAKER_LAYOUTS]).toEqual(listIn(editPlan, "SPEAKER_LAYOUT_KINDS"))
    expect([...TITLE_LOOKS]).toEqual(listIn(source("title-style.ts"), "TITLE_LOOKS"))
  })

  it("the counts' bounds", () => {
    expect([BROLL_MIN, BROLL_MAX]).toEqual([numberIn(source("run/broll.ts"), "BROLL_MIN_SHOTS"), numberIn(source("run/broll.ts"), "BROLL_MAX_SHOTS")])
    expect([TITLES_MIN, TITLES_MAX]).toEqual([numberIn(source("run/titles.ts"), "TITLE_MIN"), numberIn(source("run/titles.ts"), "TITLE_MAX")])
    expect(PICTURE_SHOTS_MAX).toBe(numberIn(source("run/picture.ts"), "PICTURE_MAX_SHOTS"))
    // The run makes at least one shot: Math.max(1, opts.pictureShots ?? 1).
    expect(source("run-ai-edit.ts")).toMatch(new RegExp(`Math\\.max\\(${PICTURE_SHOTS_MIN}, opts\\.pictureShots \\?\\? 1\\)`))
    // The clips the panel makes: Math.min(6, Math.max(1, ...)).
    expect(source("request-reading.ts")).toMatch(new RegExp(`Math\\.min\\(${CLIPS_MAX}, Math\\.max\\(${CLIPS_MIN}, Math\\.round`))
  })

  it("an agent's texts fit what the run takes", () => {
    const reading = source("request-reading.ts")
    expect(MUSIC_STYLE_MAX).toBeLessThanOrEqual(numberIn(reading, "MAX_STYLE_CHARS"))
    expect(PICTURE_INSTRUCTION_MAX).toBeLessThanOrEqual(numberIn(reading, "MAX_INSTRUCTION_CHARS"))
    expect(reading).toMatch(new RegExp(`what: textOf\\(v\\.what, ${PICTURE_WHAT_MAX}\\)`))
  })
})

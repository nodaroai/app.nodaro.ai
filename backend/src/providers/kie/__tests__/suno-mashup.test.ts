/**
 * Song Mashup on KIE's market lane (`ai-music-api/mashup`, decided
 * 2026-12-05): the request body, what it sends when the run sings and when
 * it does not, and the market task it creates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: {
    KIE_API_KEY: "test-kie-key",
    KIE_API_BASE_URL: "https://api.kie.ai",
    NODE_ENV: "test",
    EDITION: "cloud",
  },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

import { SUNO_MASHUP_LYRICS_MAX, SUNO_MASHUP_STYLE_MAX, SUNO_TITLE_MAX } from "@nodaro/shared/models"
import {
  SUNO_MASHUP_FALLBACK_STYLE,
  SUNO_MASHUP_FALLBACK_TITLE,
  cutToUnits,
  sunoMashupInput,
  sunoMashupTextProblem,
} from "../suno-mashup.js"
import { SUNO_MASHUP_PROVIDER_COST_USD, sunoMashup } from "../suno-market.js"

const SONGS = ["https://cdn.example/a.mp3", "https://cdn.example/b.mp3"] as const

describe("sunoMashupInput", () => {
  it("sends the two songs, the model, the style, the title and the lyrics, with the voice as m / f", () => {
    expect(sunoMashupInput({ uploadUrlList: SONGS, model: "V5", style: "funk", title: "A x B", lyrics: " [Verse]\nla ", vocalGender: "female" })).toStrictEqual({
      upload_url_list: [...SONGS],
      model: "V5",
      style: "funk",
      title: "A x B",
      lyrics: "[Verse]\nla",
      vocal_gender: "f",
    })
  })

  it("with no lyrics sends no lyrics field (the provider then sings nothing)", () => {
    const body = sunoMashupInput({ uploadUrlList: SONGS, style: "funk", title: "T" })
    expect(body).not.toHaveProperty("lyrics")
    expect(body).not.toHaveProperty("vocal_gender")
    expect(body.model).toBe("V6")
  })

  it("fills the provider's required style and title, and cuts them to its limits", () => {
    expect(sunoMashupInput({ uploadUrlList: SONGS, style: " ", title: "" })).toMatchObject({ style: SUNO_MASHUP_FALLBACK_STYLE, title: SUNO_MASHUP_FALLBACK_TITLE })
    const body = sunoMashupInput({ uploadUrlList: SONGS, style: "s".repeat(SUNO_MASHUP_STYLE_MAX + 50), title: "t".repeat(SUNO_TITLE_MAX + 5) })
    expect((body.style as string).length).toBe(SUNO_MASHUP_STYLE_MAX)
    expect((body.title as string).length).toBe(SUNO_TITLE_MAX)
  })
})

describe("cutToUnits", () => {
  it("never cuts inside a character", () => {
    expect(cutToUnits("ab😀", 3)).toBe("ab")
    expect(cutToUnits("ab😀", 4)).toBe("ab😀")
    expect(cutToUnits("   ", 10)).toBeUndefined()
  })
})

describe("sunoMashupTextProblem", () => {
  it("refuses lyrics past the provider's limit and accepts them up to it", () => {
    expect(sunoMashupTextProblem({ lyrics: "x".repeat(SUNO_MASHUP_LYRICS_MAX) })).toBeNull()
    expect(sunoMashupTextProblem({ lyrics: "x".repeat(SUNO_MASHUP_LYRICS_MAX + 1) })).toMatch(/at most 5000/)
    expect(sunoMashupTextProblem({})).toBeNull()
  })
})

describe("sunoMashup", () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it("creates an ai-music-api/mashup task with the body above and returns both takes", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("/jobs/createTask")) return new Response(JSON.stringify({ code: 200, data: { taskId: "t-mash" } }), { status: 200 })
      if (url.includes("/jobs/recordInfo")) {
        return new Response(JSON.stringify({
          code: 200,
          data: {
            taskId: "t-mash",
            state: "success",
            response: { data: [
              { id: "m-1", audio_url: "https://cdn.example/m1.mp3", title: "A x B", duration: 180 },
              { id: "m-2", audio_url: "https://cdn.example/m2.mp3", title: "A x B", duration: 175 },
            ] },
          },
        }), { status: 200 })
      }
      throw new Error(`unexpected url ${url}`)
    })
    const onTaskCreated = vi.fn(async () => undefined)
    const promise = sunoMashup({ uploadUrlList: SONGS, style: "funk", title: "A x B", lyrics: "[Verse]\nla" }, { onTaskCreated })
    promise.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(600_000)
    const result = await promise
    const create = fetchMock.mock.calls.find(([url]) => String(url).includes("/jobs/createTask"))!
    expect(JSON.parse((create[1] as { body: string }).body)).toStrictEqual({
      model: "ai-music-api/mashup",
      input: { upload_url_list: [...SONGS], model: "V6", style: "funk", title: "A x B", lyrics: "[Verse]\nla" },
    })
    expect(onTaskCreated).toHaveBeenCalledWith("t-mash")
    expect(result.tracks.map((t) => t.id)).toStrictEqual(["m-1", "m-2"])
  })

  it("records KIE's charge for one request: 12 KIE credits, with or without lyrics", () => {
    expect(SUNO_MASHUP_PROVIDER_COST_USD).toBeCloseTo(0.06, 10)
  })
})

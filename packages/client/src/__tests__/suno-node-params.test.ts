import { describe, expect, expectTypeOf, it, vi } from "vitest"
import { createClient, StaticTokenAuth } from "../index.js"
import type {
  SunoAddInstrumentalParams, SunoAddVocalsParams, SunoCoverParams, SunoExtendParams,
  SunoGenerateParams, SunoMashupParams, SunoReplaceSectionParams, SunoSpeechParams,
  SunoUploadExtendParams, SunoLyricsParams, SunoMusicVideoParams, SunoSeparateParams,
  SunoStyleBoostParams, SunoConvertWavParams, SunoVoiceParams,
} from "../entries/nodes.js"
import type { SunoGenerateParams as RootGenerate } from "../index.js"

const midiUrl = "https://cdn.example/theme.mid"
const uploadUrl = "https://cdn.example/song.mp3"
const track = { taskId: "task", audioId: "take" }
const max = { model: "V6_1", maxMode: true } as const

function setup() {
  const posts: unknown[] = []
  const output = { audioUrl: uploadUrl, audioUrls: [uploadUrl] }
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push([new URL(url).pathname, JSON.parse(String(init.body))])
      return Response.json({ jobId: "job" })
    }
    return Response.json({ data: { id: "job", status: "completed", progress: 100, output_data: output } })
  })
  const { nodes } = createClient({
    baseUrl: "https://api.example.com", auth: new StaticTokenAuth("token"), fetch: fetchMock as unknown as typeof fetch,
  })
  return { nodes, posts, output }
}

describe("Suno node requests", () => {
  it("exports the same MIDI contract from both entries", () => {
    type LegacyMax = { model: "V5"; maxMode: true }
    expectTypeOf<LegacyMax & { prompt: string; uploadUrl: string }>().not.toMatchTypeOf<SunoCoverParams>()
    expectTypeOf<LegacyMax & { audioId: string }>().not.toMatchTypeOf<SunoExtendParams>()
    expectTypeOf<LegacyMax & { uploadUrl: string; continueAt: number }>().not.toMatchTypeOf<SunoUploadExtendParams>()
    expectTypeOf<LegacyMax & { uploadUrl: string }>().not.toMatchTypeOf<SunoAddInstrumentalParams>()
    expectTypeOf<LegacyMax & { uploadUrlList: [string, string] }>().not.toMatchTypeOf<SunoMashupParams>()
    expectTypeOf<{ model: "V6_1"; midiUrl: string; personaId: string }>().not.toMatchTypeOf<SunoGenerateParams>()
    expectTypeOf<RootGenerate>().toEqualTypeOf<SunoGenerateParams>()
    expectTypeOf<{ model: "V6"; midiUrl: string }>().not.toMatchTypeOf<SunoGenerateParams>()
    expectTypeOf<{ model: "V6_1"; midiUrl: string; maxMode: true }>().not.toMatchTypeOf<SunoGenerateParams>()
    expectTypeOf<{ prompt: string; maxMode: true }>().not.toMatchTypeOf<SunoGenerateParams>()
    expectTypeOf<{ mode: "script"; prompt: string }>().not.toMatchTypeOf<SunoSpeechParams>()
    expectTypeOf<SunoReplaceSectionParams["model"]>().toEqualTypeOf<"V6" | "V6_1" | undefined>()
  })

  it.each([
    ["generate", { model: "V6_1_WILD", midiUrl } satisfies SunoGenerateParams],
    ["generate", { prompt: "solo piano" } satisfies SunoGenerateParams],
    ["generate", { ...max, customMode: true, prompt: "jazz", instrumental: true } satisfies SunoGenerateParams],
    ["speech", { model: "V6_MINI", prompt: "weather report" } satisfies SunoSpeechParams],
    ["speech", { model: "V6_WILD", mode: "script", script: "Hello", variety: 0, backgroundMusic: false } satisfies SunoSpeechParams],
    ["cover", { ...max, uploadUrl, prompt: "jazz" } satisfies SunoCoverParams],
    ["extend", { ...max, audioId: "take", continueAt: 12 } satisfies SunoExtendParams],
    ["upload-extend", { ...max, uploadUrl, continueAt: 20 } satisfies SunoUploadExtendParams],
    ["replace-section", { ...max, ...track, infillStartS: 10, infillEndS: 18, prompt: "piano", tags: "jazz" } satisfies SunoReplaceSectionParams],
    ["add-vocals", { ...max, uploadUrl, prompt: "la la" } satisfies SunoAddVocalsParams],
    ["add-instrumental", { ...max, uploadUrl, style: "folk" } satisfies SunoAddInstrumentalParams],
    ["mashup", { ...max, uploadUrlList: [uploadUrl, "https://cdn.example/b.mp3"], vocals: "music-only" } satisfies SunoMashupParams],
    ["lyrics", { prompt: "a rainy day" } satisfies SunoLyricsParams],
    ["music-video", track satisfies SunoMusicVideoParams],
    ["convert-wav", track satisfies SunoConvertWavParams],
    ["separate", { taskId: "task" } satisfies SunoSeparateParams],
    ["separate", { audioUrl: uploadUrl } satisfies SunoSeparateParams],
    ["style-boost", { content: "folk" } satisfies SunoStyleBoostParams],
  ] as const)("%s keeps the same path and body with or without polling", async (operation, params) => {
    const { nodes, posts, output } = setup()
    const type = `suno-${operation}` as const
    const path = operation === "speech" ? "/v1/suno-speech" : `/v1/suno/${operation}`
    expect(await nodes.run(type, params)).toMatchObject({ jobId: "job" })
    expect(await nodes.runAndWait(type, params, { pollMs: 1 })).toMatchObject(output)
    expect(posts).toEqual([[path, params], [path, params]])
  })

  it("starts the voice verification step on its dedicated route", async () => {
    const { nodes, posts } = setup()
    const body = { taskId: "validation", verifyUrl: uploadUrl } satisfies SunoVoiceParams
    await nodes.run("suno-voice", body)
    expect(posts).toEqual([["/v1/suno/voice/generate", body]])
  })
})

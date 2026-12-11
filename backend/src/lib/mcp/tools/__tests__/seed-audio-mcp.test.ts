/**
 * Seed Audio 1.5 on the MCP tools: `generate_dialogue` (a scene prompt),
 * `dubbing` (a video), `separate_audio` and `video_sfx` each send the route
 * the body its Seed Audio lane reads, and refuse a field that is not the
 * chosen model's before the route (nothing reserved).
 */
import { describe, it, expect, beforeEach, vi } from "vitest"
import { registerVerbs } from "../verbs.js"
import { _resetRegistry } from "../../tasks.js"
import { buildServer, callTool, executeSession, stubRoute } from "./_helpers.js"

vi.mock("../../../supabase.js", () => {
  const chain: Record<string, unknown> = {
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: { mcp_preferences: {} }, error: null }),
  }
  return { supabase: { from: () => ({ select: () => chain }) } }
})

beforeEach(() => _resetRegistry())

async function run(route: string, tool: string, args: Record<string, unknown>) {
  const { fastify, received } = stubRoute("POST", route, { jobId: "j-seed" })
  const server = buildServer()
  registerVerbs({ server, session: executeSession(), fastify })
  const result = await callTool(server, tool, args)
  return { result, body: received.body }
}

const VIDEO = "https://cdn.example.com/clip.mp4"
const textOf = (r: { content: unknown[] }) => (r.content[0] as { text: string }).text

describe("generate_dialogue — Seed Audio 1.5", () => {
  it("sends the scene prompt, its references and the file, and no script", async () => {
    const { result, body } = await run("/v1/text-to-dialogue", "generate_dialogue", {
      model: "seed-audio-1-5",
      prompt: 'A cafe. She says: "Two coffees, please."',
      reference_audio_urls: ["https://cdn.example.com/voice.mp3"],
      output_format: "wav",
    })
    expect(result.isError).toBeUndefined()
    expect(body).toEqual(expect.objectContaining({
      provider: "seed-audio-1-5",
      prompt: 'A cafe. She says: "Two coffees, please."',
      referenceAudioUrls: ["https://cdn.example.com/voice.mp3"],
      outputFormat: "wav",
    }))
    expect(body?.dialogue).toBeUndefined()
  })

  it("refuses a Seed Audio call with no prompt, before the route", async () => {
    const { result, body } = await run("/v1/text-to-dialogue", "generate_dialogue", { model: "seed-audio-1-5" })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/prompt/)
    expect(body).toBeUndefined()
  })

  it("refuses a script model with no dialogue, and a Seed Audio field on a script model", async () => {
    const none = await run("/v1/text-to-dialogue", "generate_dialogue", {})
    expect(none.result.isError).toBe(true)
    expect(none.body).toBeUndefined()
    const mixed = await run("/v1/text-to-dialogue", "generate_dialogue", { dialogue: [{ text: "Hi.", voice_id: "Rachel" }], prompt: "x" })
    expect(mixed.result.isError).toBe(true)
    expect(mixed.body).toBeUndefined()
  })
})

describe("dubbing — Seed Audio 1.5", () => {
  it("dubs the video alone into a language of its list", async () => {
    const { result, body } = await run("/v1/dubbing", "dubbing", { model: "seed-audio-1-5-dubbing", video_url: VIDEO, target_language: "ja", output_format: "mp3" })
    expect(result.isError).toBeUndefined()
    expect(body).toEqual(expect.objectContaining({ provider: "seed-audio-1-5-dubbing", videoUrl: VIDEO, targetLanguage: "ja", outputFormat: "mp3" }))
  })

  it("refuses an audio source and a language outside its list, before the route", async () => {
    const audio = await run("/v1/dubbing", "dubbing", { model: "seed-audio-1-5-dubbing", audio_url: "https://cdn.example.com/a.mp3", target_language: "ja" })
    expect(audio.result.isError).toBe(true)
    expect(audio.body).toBeUndefined()
    const lang = await run("/v1/dubbing", "dubbing", { model: "seed-audio-1-5-dubbing", video_url: VIDEO, target_language: "he" })
    expect(lang.result.isError).toBe(true)
    expect(lang.body).toBeUndefined()
  })

  it("keeps ElevenLabs the default, and refuses output_format there", async () => {
    const el = await run("/v1/dubbing", "dubbing", { video_url: VIDEO, target_language: "es" })
    expect(el.result.isError).toBeUndefined()
    expect(el.body?.provider).toBeUndefined()
    const fmt = await run("/v1/dubbing", "dubbing", { video_url: VIDEO, target_language: "es", output_format: "wav" })
    expect(fmt.result.isError).toBe(true)
    expect(fmt.body).toBeUndefined()
  })
})

describe("separate_audio — Seed Audio 1.5", () => {
  it("sends the provider, prompt and file, without Demucs' levers", async () => {
    const { result, body } = await run("/v1/audio-separation", "separate_audio", {
      audio_url: "https://cdn.example.com/a.mp3", model: "seed-audio-1-5-separation", prompt: "the crowd", mode: "stems",
    })
    expect(result.isError).toBeUndefined()
    expect(body).toEqual(expect.objectContaining({ provider: "seed-audio-1-5-separation", prompt: "the crowd" }))
    expect(body?.mode).toBeUndefined()
  })

  it("refuses a Seed Audio field on Demucs", async () => {
    const { result, body } = await run("/v1/audio-separation", "separate_audio", { audio_url: "https://cdn.example.com/a.mp3", prompt: "x" })
    expect(result.isError).toBe(true)
    expect(body).toBeUndefined()
  })
})

describe("video_sfx", () => {
  it("runs MMAudio by default with the prompt", async () => {
    const { result, body } = await run("/v1/video-sfx", "video_sfx", { video_url: VIDEO, prompt: "rain" })
    expect(result.isError).toBeUndefined()
    expect(body).toEqual(expect.objectContaining({ videoUrl: VIDEO, prompt: "rain" }))
    expect(body?.provider).toBeUndefined()
  })

  it("runs Seed Audio 1.5 with its references and file", async () => {
    const { result, body } = await run("/v1/video-sfx", "video_sfx", {
      video_url: VIDEO, model: "seed-audio-1-5-v2a", prompt: 'He shouts: "Run!"', reference_audio_urls: ["https://cdn.example.com/v.mp3"], output_format: "wav",
    })
    expect(result.isError).toBeUndefined()
    expect(body).toEqual(expect.objectContaining({ provider: "seed-audio-1-5-v2a", referenceAudioUrls: ["https://cdn.example.com/v.mp3"], outputFormat: "wav" }))
  })

  it("refuses Seed Audio with no prompt, and a Seed Audio field on MMAudio", async () => {
    const noPrompt = await run("/v1/video-sfx", "video_sfx", { video_url: VIDEO, model: "seed-audio-1-5-v2a" })
    expect(noPrompt.result.isError).toBe(true)
    expect(noPrompt.body).toBeUndefined()
    const wrong = await run("/v1/video-sfx", "video_sfx", { video_url: VIDEO, output_format: "wav" })
    expect(wrong.result.isError).toBe(true)
    expect(wrong.body).toBeUndefined()
  })
})

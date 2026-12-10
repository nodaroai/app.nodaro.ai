import { describe, expect, it, vi } from "vitest"

// The builders are pure; the client is mocked so no request can leave.
vi.mock("../client.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../client.js")>()),
  runKieTask: vi.fn(),
}))

const { buildSeedAudioInput, seedAudioTracksOf, seedAudioKieCostUsd } = await import("../seed-audio.js")

const VOICE = "https://cdn.example.com/voice.mp3"
const IMAGE = "https://cdn.example.com/scene.png"
const VIDEO = "https://cdn.example.com/clip.mp4"
const AUDIO = "https://cdn.example.com/mix.wav"

describe("buildSeedAudioInput — each model's allow-listed body", () => {
  it("dialogue: the prompt, voices or an image, and wav only when asked", () => {
    expect(buildSeedAudioInput("seed-audio-1-5", { prompt: ' A: "Hi." ' })).toEqual({ prompt: 'A: "Hi."' })
    expect(buildSeedAudioInput("seed-audio-1-5", { prompt: 'A: "Hi."', referenceAudioUrls: [VOICE, ""], outputFormat: "wav" }))
      .toEqual({ prompt: 'A: "Hi."', reference_audio_urls: [VOICE], output_format: "wav" })
    expect(buildSeedAudioInput("seed-audio-1-5", { prompt: 'A: "Hi."', referenceImageUrl: IMAGE, outputFormat: "mp3" }))
      .toEqual({ prompt: 'A: "Hi."', reference_image_url: IMAGE })
  })

  it("dialogue: refuses voices with an image, more than 6 voices, and no prompt", () => {
    expect(() => buildSeedAudioInput("seed-audio-1-5", { prompt: 'A: "Hi."', referenceAudioUrls: [VOICE], referenceImageUrl: IMAGE })).toThrow(/not both/)
    expect(() => buildSeedAudioInput("seed-audio-1-5", { prompt: 'A: "Hi."', referenceAudioUrls: Array(7).fill(VOICE) })).toThrow(/at most 6/)
    expect(() => buildSeedAudioInput("seed-audio-1-5", { prompt: "   " })).toThrow(/needs a prompt/)
  })

  it("video to audio: the prompt and the video, never an image", () => {
    expect(buildSeedAudioInput("seed-audio-1-5-v2a", { prompt: '"Stop!"', videoUrl: VIDEO, referenceImageUrl: IMAGE }))
      .toEqual({ prompt: '"Stop!"', video_url: VIDEO })
    expect(() => buildSeedAudioInput("seed-audio-1-5-v2a", { prompt: '"Stop!"' })).toThrow(/needs a video/)
  })

  it("dubbing: the video and a language it dubs into, nothing else", () => {
    expect(buildSeedAudioInput("seed-audio-1-5-dubbing", { videoUrl: VIDEO, targetLanguage: "pt-BR", prompt: "ignored" }))
      .toEqual({ video_url: VIDEO, target_language: "pt-BR" })
    expect(() => buildSeedAudioInput("seed-audio-1-5-dubbing", { videoUrl: VIDEO, targetLanguage: "he" })).toThrow(/cannot dub/)
  })

  it("separation: the audio and an optional prompt", () => {
    expect(buildSeedAudioInput("seed-audio-1-5-separation", { audioUrl: AUDIO })).toEqual({ audio_url: AUDIO })
    expect(buildSeedAudioInput("seed-audio-1-5-separation", { audioUrl: AUDIO, prompt: "the piano", outputFormat: "wav" }))
      .toEqual({ audio_url: AUDIO, prompt: "the piano", output_format: "wav" })
  })
})

describe("seedAudioTracksOf", () => {
  it("names each track by its layer, in order", () => {
    const tracks = seedAudioTracksOf({
      resultUrls: ["https://kie.example/a.mp3", "https://kie.example/b.mp3", "https://kie.example/c.mp3"],
      resultObject: { layers_data: ["speaker", "sfx", "bgm"] },
    }, "Audio separation")
    expect(tracks).toEqual([
      { url: "https://kie.example/a.mp3", layer: "speaker" },
      { url: "https://kie.example/b.mp3", layer: "sfx" },
      { url: "https://kie.example/c.mp3", layer: "bgm" },
    ])
  })

  it("throws when the task names no audio", () => {
    expect(() => seedAudioTracksOf({ resultUrls: [] }, "Dubbing")).toThrow()
  })

  it("prices KIE credits in dollars, and nothing for none", () => {
    expect(seedAudioKieCostUsd(undefined)).toBeUndefined()
    expect(seedAudioKieCostUsd(100)).toBeGreaterThan(0)
  })
})

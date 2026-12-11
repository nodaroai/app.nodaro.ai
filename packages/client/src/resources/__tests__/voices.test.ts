import { describe, it, expect, vi } from "vitest"
import { createClient, StaticTokenAuth } from "../../index.js"

function mockOk<T>(body: T) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)
}
function make(fetchMock: ReturnType<typeof vi.fn>) {
  return createClient({
    baseUrl: "https://api.example.com",
    auth: new StaticTokenAuth("t"),
    fetch: fetchMock as unknown as typeof fetch,
  })
}

describe("voices resource", () => {
  it("list() GETs /v1/voices and returns voices[]", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockOk({ voices: [{ voice_id: "v1", name: "Rachel" }] }),
    )
    const c = make(fetchMock)
    const out = await c.voices.list()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voices")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(out).toEqual([{ voice_id: "v1", name: "Rachel" }])
  })

  it("searchLibrary() builds the querystring and returns { voices, hasMore }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ voices: [], hasMore: true }))
    const c = make(fetchMock)
    const out = await c.voices.searchLibrary({ search: "deep", gender: "male", page: 2, page_size: 30 })
    const url = fetchMock.mock.calls[0][0] as string
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(url).toMatch(/^https:\/\/api\.example\.com\/v1\/voices\/library\?/)
    expect(url).toContain("search=deep")
    expect(url).toContain("gender=male")
    expect(url).toContain("page=2")
    expect(out.hasMore).toBe(true)
  })

  it("searchLibrary() omits undefined params", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ voices: [], hasMore: false }))
    const c = make(fetchMock)
    await c.voices.searchLibrary({ search: "x" })
    const url = fetchMock.mock.calls[0][0] as string
    expect(url).not.toContain("gender=")
    expect(url).not.toContain("undefined")
  })

  it("listClones() GETs /v1/voice-clones and unwraps voiceClones[]", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockOk({
        voiceClones: [
          { id: "vc1", name: "My Voice", elevenlabsVoiceId: "el1", sampleAudioUrl: "https://r2/a.mp3", createdAt: "2026-06-01T00:00:00Z" },
        ],
      }),
    )
    const c = make(fetchMock)
    const out = await c.voices.listClones()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(out).toEqual([
      { id: "vc1", name: "My Voice", elevenlabsVoiceId: "el1", sampleAudioUrl: "https://r2/a.mp3", createdAt: "2026-06-01T00:00:00Z" },
    ])
  })

  it("createClone() (deprecated) still POSTs /v1/voice-clones/from-url so old callers receive the server's 410", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockOk({ id: "vc2", name: "Cloned", elevenlabsVoiceId: "el2", sampleAudioUrl: "https://r2/b.mp3", createdAt: "2026-06-02T00:00:00Z", jobId: "j1" }),
    )
    const c = make(fetchMock)
    const out = await c.voices.createClone({ name: "Cloned", audioUrl: "https://r2/b.mp3" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones/from-url")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ name: "Cloned", audioUrl: "https://r2/b.mp3" })
    expect(out.elevenlabsVoiceId).toBe("el2")
  })

  it("deleteClone() DELETEs /v1/voice-clones/:id", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(undefined))
    const c = make(fetchMock)
    await c.voices.deleteClone("vc1")
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones/vc1")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("DELETE")
  })

  it("saveDesign() POSTs the job and the name to /v1/voice-clones/from-design and answers the saved voice", async () => {
    const saved = {
      id: "vc3",
      name: "Narrator",
      description: "A warm, low narrator",
      elevenlabsVoiceId: "pNInz6obpgDQGcFmaJgB",
      sampleAudioUrl: "https://r2/design.mp3",
      source: "design",
      createdAt: "2026-12-01T10:00:00Z",
    }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk(saved))
    const c = make(fetchMock)
    const out = await c.voices.saveDesign({ jobId: "11111111-2222-4333-8444-555555555555", name: "Narrator" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones/from-design")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ jobId: "11111111-2222-4333-8444-555555555555", name: "Narrator" })
    expect(out).toEqual(saved)
    expect(out.source).toBe("design")
  })

  it("savedVoicesStatus() reads savedVoices off GET /v1/voice-clones", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ voiceClones: [], savedVoices: { enabled: true, limit: 2, used: 1 } }))
    const c = make(fetchMock)
    expect(await c.voices.savedVoicesStatus()).toEqual({ enabled: true, limit: 2, used: 1 })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
  })

  it("savedVoicesStatus() answers switched off for a server older than the field", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ voiceClones: [] }))
    const c = make(fetchMock)
    expect(await c.voices.savedVoicesStatus()).toEqual({ enabled: false, limit: 0, used: 0 })
  })

  it("recast() POSTs /v1/voice-changer-pro, forwarding output + analysis (the interactive fast-path)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-recast" }))
    const c = make(fetchMock)
    const analysis = {
      vocalsUrl: "https://r2/vocals.wav",
      speakers: [{ id: "spk_0", segments: [{ start: 0, end: 5 }] }],
      languageCode: "en",
    }
    const out = await c.voices.recast({ audioUrl: "https://r2/a.mp3", orderedVoices: ["Rachel"], output: "stems", analysis })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-changer-pro")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ audioUrl: "https://r2/a.mp3", orderedVoices: ["Rachel"], output: "stems", analysis })
    expect(out.jobId).toBe("j-recast")
  })

  it("analyze() POSTs /v1/voice-changer-pro/analyze and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-analyze" }))
    const c = make(fetchMock)
    const out = await c.voices.analyze({ videoUrl: "https://r2/clip.mp4", separationQuality: "best", suggestTitle: true })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-changer-pro/analyze")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ videoUrl: "https://r2/clip.mp4", separationQuality: "best", suggestTitle: true })
    expect(out.jobId).toBe("j-analyze")
  })

  it("exportMix() POSTs /v1/voice-changer-pro/export with the mixed tracks", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-export" }))
    const c = make(fetchMock)
    const input = {
      videoUrl: "https://r2/clip.mp4",
      tracks: [
        { url: "https://r2/spk0.wav", gain: 100, muted: false, kind: "voice" as const },
        { url: "https://r2/bg.wav", gain: 60, muted: false, kind: "background" as const },
      ],
      voiceFx: { preset: "hall" as const, wetDryMix: 30 },
    }
    const out = await c.voices.exportMix(input)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-changer-pro/export")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(input)
    expect(out.jobId).toBe("j-export")
  })

  it("change() forwards the new model / useSpeakerBoost / seed params", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-change" }))
    const c = make(fetchMock)
    await c.voices.change({ voiceId: "Rachel", audioUrl: "https://r2/a.mp3", model: "eleven_multilingual_sts_v2", useSpeakerBoost: false, seed: 42 })
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(JSON.parse(init.body)).toEqual({ voiceId: "Rachel", audioUrl: "https://r2/a.mp3", model: "eleven_multilingual_sts_v2", useSpeakerBoost: false, seed: 42 })
  })

  it("design() POSTs /v1/voice-design and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-design" }))
    const c = make(fetchMock)
    const out = await c.voices.design({ text: "x".repeat(120), voiceDescription: "a warm narrator", guidanceScale: 40 })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-design")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("POST")
    expect(out.jobId).toBe("j-design")
  })

  it("remix() POSTs /v1/voice-remix", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-remix" }))
    const c = make(fetchMock)
    await c.voices.remix({ text: "hello", voiceDescription: "a raspy detective" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-remix")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("POST")
  })

  it("textToDialogue() POSTs /v1/text-to-dialogue with the model, a stepless stability and similarity, verbatim", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-dlg" }))
    const c = make(fetchMock)
    const dialogue = [{ text: "Hi.", voice: "Rachel" }, { text: "Hello.", voice: "George" }]
    await c.voices.textToDialogue({ dialogue, provider: "elevenlabs-dialogue-v4", stability: 0.3, similarityBoost: 0.8 })
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/text-to-dialogue")
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ dialogue, provider: "elevenlabs-dialogue-v4", stability: 0.3, similarityBoost: 0.8 })
  })

  it("textToDialogue() without a model sends none (the route runs v3 dialogue)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-dlg" }))
    const c = make(fetchMock)
    await c.voices.textToDialogue({ dialogue: [{ text: "Hi.", voice: "Rachel" }], stability: 0.5 })
    const init = fetchMock.mock.calls[0][1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({ dialogue: [{ text: "Hi.", voice: "Rachel" }], stability: 0.5 })
  })

  it("textToDialogue() sends a Seed Audio 1.5 scene prompt as given", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-dlg" }))
    const c = make(fetchMock)
    const input = { provider: "seed-audio-1-5" as const, prompt: 'A cafe. "Two coffees."', referenceImageUrl: "https://r2/scene.png", outputFormat: "wav" as const }
    await c.voices.textToDialogue(input)
    const init = fetchMock.mock.calls[0][1] as { body: string }
    expect(JSON.parse(init.body)).toEqual(input)
  })

  it("dub() sends a Seed Audio 1.5 dub as given", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-dub" }))
    const c = make(fetchMock)
    await c.voices.dub({ provider: "seed-audio-1-5-dubbing", videoUrl: "https://r2/v.mp4", targetLanguage: "ja", outputFormat: "mp3" })
    const init = fetchMock.mock.calls[0][1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({ provider: "seed-audio-1-5-dubbing", videoUrl: "https://r2/v.mp4", targetLanguage: "ja", outputFormat: "mp3" })
  })

  it("dub() POSTs /v1/dubbing with the target language", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-dub" }))
    const c = make(fetchMock)
    await c.voices.dub({ audioUrl: "https://r2/a.mp3", targetLanguage: "es", numSpeakers: 2 })
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/dubbing")
    expect(JSON.parse(init.body)).toEqual({ audioUrl: "https://r2/a.mp3", targetLanguage: "es", numSpeakers: 2 })
  })

  it("createCloneFromFile() (deprecated) still POSTs multipart /v1/voice-clones so old callers receive the server's 410", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockOk({ id: "vc3", name: "Mine", elevenlabsVoiceId: "el3", sampleAudioUrl: "https://r2/s.mp3", createdAt: "2026-07-16T00:00:00Z" }),
    )
    const c = make(fetchMock)
    const out = await c.voices.createCloneFromFile({ name: "Mine", file: new Uint8Array([1, 2, 3]), filename: "s.mp3", contentType: "audio/mpeg" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voice-clones")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: unknown }
    expect(init.method).toBe("POST")
    expect(init.body).toBeInstanceOf(FormData)
    const fd = init.body as FormData
    expect(fd.get("name")).toBe("Mine")
    expect(fd.get("file")).toBeInstanceOf(Blob)
    expect(out.elevenlabsVoiceId).toBe("el3")
  })

  it("listFavorites() GETs /v1/voices/favorites and unwraps favorites[]", async () => {
    const favorite = { voiceId: "v1", voiceType: "library", name: "Rachel", previewUrl: null, createdAt: "2026-11-08T12:00:00.000Z" }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ favorites: [favorite] }))
    const c = make(fetchMock)
    const out = await c.voices.listFavorites()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voices/favorites")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("GET")
    expect(out).toEqual([favorite])
  })

  it("favorite() PUTs /v1/voices/favorites/:voiceId (encoded) with the kind and snapshot, never the id, in the body", async () => {
    const favorite = { voiceId: "a/b c", voiceType: "premade", name: "Rachel", previewUrl: "https://cdn/r.mp3", createdAt: "2026-11-08T12:00:00.000Z" }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ favorite }))
    const c = make(fetchMock)
    const out = await c.voices.favorite({ voiceId: "a/b c", voiceType: "premade", name: "Rachel", previewUrl: "https://cdn/r.mp3" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voices/favorites/a%2Fb%20c")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("PUT")
    expect(JSON.parse(init.body)).toEqual({ voiceType: "premade", name: "Rachel", previewUrl: "https://cdn/r.mp3" })
    expect(out).toEqual(favorite)
  })

  it("unfavorite() DELETEs /v1/voices/favorites/:voiceId (encoded)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ success: true }))
    const c = make(fetchMock)
    await expect(c.voices.unfavorite("a/b")).resolves.toBeUndefined()
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/voices/favorites/a%2Fb")
    expect((fetchMock.mock.calls[0][1] as { method: string }).method).toBe("DELETE")
  })
})

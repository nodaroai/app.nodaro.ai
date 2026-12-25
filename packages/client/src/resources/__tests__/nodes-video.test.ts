import { describe, it, expect, expectTypeOf, vi } from "vitest"
import type { SeedanceReferenceTaskType } from "@nodaro/shared/models"
import { createClient, StaticTokenAuth } from "../../index.js"
import type { GenerateVideoParams, LipSyncParams, NodeJobOutput, NodeQuote, RunNodeResult, TextToVideoParams, VideoToVideoParams, VideoUpscaleParams } from "../../entries/nodes.js"

type FetchMock = ReturnType<typeof vi.fn> & typeof fetch

function fetchAnswering(body: unknown): FetchMock {
  return vi.fn(() =>
    Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response),
  ) as unknown as FetchMock
}

function client(fetchMock: FetchMock) {
  return createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock })
}

function call(fetchMock: FetchMock, i: number) {
  const [url, init] = fetchMock.mock.calls[i] as [string, { method: string; body?: string; headers: Record<string, string> }]
  return { url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, headers: init.headers }
}

describe("LongCat Avatar 1.6", () => {
  const params = {
    provider: "longcat-avatar-1-6",
    imageUrl: "https://cdn.example.com/portrait.jpg",
    audioUrl: "https://cdn.example.com/voice.mp3",
    resolution: "480p",
    prompt: "Smile and nod",
    seed: 0,
  } satisfies LipSyncParams

  it("quotes and submits the same portrait and voice, preserving seed zero", async () => {
    const fetchMock = fetchAnswering({ jobId: "job-1" })
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ data: { reserve: 167 } }) } as Response)
    const { nodes } = client(fetchMock)
    expect(await nodes.quote("lip-sync", params)).toEqual({ reserve: 167 })
    await nodes.run("lip-sync", params)
    expect(call(fetchMock, 0)).toMatchObject({
      method: "POST", url: "https://api.example.com/v1/quote", body: { type: "lip-sync", params },
    })
    expect(call(fetchMock, 1)).toMatchObject({ method: "POST", url: "https://api.example.com/v1/lip-sync" })
    expect(call(fetchMock, 1).body).toEqual(params)
  })

  it("runAndWait leaves the default resolution to the server", async () => {
    const { provider, imageUrl, audioUrl } = params
    const minimal: LipSyncParams = { provider, imageUrl, audioUrl }
    const output = { videoUrl: "https://cdn.example.com/result.mp4" }
    const fetchMock = fetchAnswering({ data: { id: "job-1", status: "completed", progress: 100, output_data: output } })
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ jobId: "job-1" }) } as Response)
    const result = await client(fetchMock).nodes.runAndWait("lip-sync", minimal)
    expectTypeOf(result).toEqualTypeOf<NodeJobOutput>()
    expect(result).toEqual(output)
    expect(call(fetchMock, 0).body).toEqual(minimal)
  })

  it("types the required inputs and supported resolutions", () => {
    expectTypeOf<LipSyncParams>().toExtend<{ provider: "longcat-avatar-1-6"; imageUrl: string; audioUrl: string }>()
    expectTypeOf<LipSyncParams["resolution"]>().toEqualTypeOf<"480p" | "720p" | undefined>()
  })
})

const V2V: VideoToVideoParams = { videoUrl: "https://cdn.example.com/clip.mp4", prompt: "make it noir", provider: "luma-modify" }

describe("nodes.run — the typed video lanes take an Idempotency-Key", () => {
  it.each([
    ["text-to-video", "/v1/text-to-video", { prompt: "a fox" }],
    ["generate-video", "/v1/generate-video", { prompt: "a fox" }],
    ["video-to-video", "/v1/video-to-video", V2V],
  ] as const)("%s sends the key on POST %s", async (type, path, params) => {
    const fetchMock = fetchAnswering({ jobId: "job-1" })
    // Each literal type picks its typed overload; the third argument is accepted on all three.
    const res = await client(fetchMock).nodes.run(type as "text-to-video", params as never, { idempotencyKey: "k-1" })
    expect(res).toEqual({ jobId: "job-1" })
    const sent = call(fetchMock, 0)
    expect(sent.url).toBe(`https://api.example.com${path}`)
    expect(sent.headers["Idempotency-Key"]).toBe("k-1")
  })

  it("sends a key of its own when none is given", async () => {
    const fetchMock = fetchAnswering({ jobId: "job-1" })
    await client(fetchMock).nodes.run("video-to-video", V2V)
    expect(call(fetchMock, 0).headers["Idempotency-Key"]).toMatch(/^sdk-/)
    expect(call(fetchMock, 0).body).toEqual(V2V)
  })

  it("types video-to-video and accepts options on every video overload", () => {
    const nodes = client(fetchAnswering({})).nodes
    expectTypeOf(nodes.run("video-to-video", V2V, { idempotencyKey: "k" })).toEqualTypeOf<Promise<RunNodeResult>>()
    expectTypeOf(nodes.run("text-to-video", { prompt: "x" }, { idempotencyKey: "k" })).toEqualTypeOf<Promise<RunNodeResult>>()
    expectTypeOf(nodes.run("generate-video", {}, { idempotencyKey: "k" })).toEqualTypeOf<Promise<RunNodeResult>>()
    expectTypeOf<VideoToVideoParams["provider"]>().toEqualTypeOf<
      "wan" | "wan-flash" | "wan-videoedit" | "luma-modify" | "runway-aleph" | "happyhorse-edit" | "seedance-2-5" | "seedance-2-5-flash" | "seedance-2-6-flash" | "happywan" | "happywan-prime" | undefined
    >()
    expectTypeOf<VideoToVideoParams["videoUrl"]>().toEqualTypeOf<string>()
  })

  it("types the Seedance edit's reference lists", () => {
    expectTypeOf<VideoToVideoParams["referenceImageUrls"]>().toEqualTypeOf<string[] | undefined>()
    expectTypeOf<VideoToVideoParams["referenceVideoUrls"]>().toEqualTypeOf<string[] | undefined>()
    expectTypeOf<VideoToVideoParams["referenceAudioUrls"]>().toEqualTypeOf<string[] | undefined>()
  })
})

describe("nodes.run — Kling 4.5 Preview", () => {
  it("types the shared video options on both lanes", () => {
    type Options = { duration?: number; resolution?: string; aspectRatio?: string; sound?: boolean; generateAudio?: boolean }
    expectTypeOf<Pick<GenerateVideoParams, keyof Options>>().toEqualTypeOf<Options>()
    expectTypeOf<Pick<TextToVideoParams, keyof Options>>().toEqualTypeOf<Options>()
  })

  it("forwards a silent text draft, a frame pair and the draft job id", async () => {
    const fetchMock = fetchAnswering({ jobId: "draft-1" })
    const { nodes } = client(fetchMock)
    const text: TextToVideoParams = {
      provider: "kling-4-5-preview", prompt: "A lighthouse beam sweeps the bay",
      duration: 5, resolution: "480p", aspectRatio: "16:9", draft: true, generateAudio: false,
    }
    const frames: GenerateVideoParams = {
      provider: text.provider, imageUrl: "https://cdn.example.com/start.jpg", endFrameUrl: "https://cdn.example.com/end.jpg",
      duration: 3, resolution: "1080p", sound: true,
    }
    const draft = await nodes.run("text-to-video", text)
    await nodes.run("generate-video", frames)
    if (typeof draft.jobId !== "string") throw new Error("Missing draft job id")
    const finalize: VideoUpscaleParams = { provider: "kling-4-5-preview-hd", sourceJobId: draft.jobId }
    await nodes.run("video-upscale", finalize)
    expect(call(fetchMock, 0)).toMatchObject({ url: "https://api.example.com/v1/text-to-video", body: text })
    expect(call(fetchMock, 1)).toMatchObject({ url: "https://api.example.com/v1/generate-video", body: frames })
    expect(call(fetchMock, 2)).toMatchObject({ url: "https://api.example.com/v1/video-upscale", body: { ...finalize, sourceJobId: "draft-1" } })
  })
})

describe("nodes.run — Seedance 2.5 referenceTaskType", () => {
  const REFS = { provider: "seedance-2-5", referenceVideoUrls: ["https://cdn.example.com/a.mp4"] }

  it.each([
    ["generate-video", "/v1/generate-video", { prompt: "remove the sign", ...REFS, referenceTaskType: "edit" }],
    ["text-to-video", "/v1/text-to-video", { prompt: "keep going", ...REFS, referenceTaskType: "extend" }],
  ] as const)("%s sends it in the body on POST %s", async (type, path, params) => {
    const fetchMock = fetchAnswering({ jobId: "job-1" })
    await client(fetchMock).nodes.run(type as "text-to-video", params)
    const sent = call(fetchMock, 0)
    expect(sent.url).toBe(`https://api.example.com${path}`)
    expect(sent.body).toEqual(params)
    expect(sent.body.referenceTaskType).toBe(params.referenceTaskType)
  })

  it("types the same four values the platform takes", () => {
    expectTypeOf<NonNullable<GenerateVideoParams["referenceTaskType"]>>().toEqualTypeOf<SeedanceReferenceTaskType>()
    expectTypeOf<NonNullable<TextToVideoParams["referenceTaskType"]>>().toEqualTypeOf<SeedanceReferenceTaskType>()
  })
})

describe("nodes.quote", () => {
  const QUOTE: NodeQuote = {
    identifier: "seedance-2-5:auto:480p-ref",
    reserve: 1200,
    expected: 800,
    adjustments: [{ code: "ref_video_length", message: "Priced on a 10s reference clip." }],
    warnings: [],
  }

  it("posts { type, params } to /v1/quote and resolves the quote as sent", async () => {
    const fetchMock = fetchAnswering({ data: QUOTE })
    const params = { prompt: "edit it", provider: "seedance-2-5", duration: -1, referenceVideoUrls: ["https://cdn.example.com/a.mp4"] }
    const quote = await client(fetchMock).nodes.quote("text-to-video", params)
    expect(quote).toEqual(QUOTE)
    const sent = call(fetchMock, 0)
    expect(sent.url).toBe("https://api.example.com/v1/quote")
    expect(sent.method).toBe("POST")
    expect(sent.body).toEqual({ type: "text-to-video", params })
  })

  it("is typed for the video lanes and generic for the rest", () => {
    const nodes = client(fetchAnswering(QUOTE)).nodes
    expectTypeOf(nodes.quote("video-to-video", V2V)).toEqualTypeOf<Promise<NodeQuote>>()
    expectTypeOf(nodes.quote("video-upscale", { provider: "seedance-2-5-hd", sourceJobId: "j" })).toEqualTypeOf<Promise<NodeQuote>>()
    expectTypeOf(nodes.quote("generate-image", { prompt: "x" })).toEqualTypeOf<Promise<NodeQuote>>()
  })
})

it("posts typed PixVerse V7 Fusion inputs unchanged to generate-video", async () => {
  const params: GenerateVideoParams = {
    provider: "pixverse-v7", prompt: "@hero:image1 follows @video1 to @audio1 .",
    referenceImageUrls: ["https://cdn.example.com/hero.png"],
    referenceVideoUrls: ["https://cdn.example.com/move.mp4"],
    referenceAudioUrls: ["https://cdn.example.com/beat.wav"],
    duration: 4, resolution: "480p", aspectRatio: "16:9", sound: false,
  }
  const fetchMock = fetchAnswering({ jobId: "job-1" })
  await client(fetchMock).nodes.run("generate-video", params)
  expect(call(fetchMock, 0)).toMatchObject({ method: "POST", url: "https://api.example.com/v1/generate-video", body: params })
})

import { describe, it, expect, vi } from "vitest"
import { createClient, StaticTokenAuth } from "../../index.js"
import type { VideoOverlayRequest } from "@nodaro/shared/video"

function mockOk<T>(body: T) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)
}
function make(fetchMock: ReturnType<typeof vi.fn>) {
  return createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock as unknown as typeof fetch })
}

describe("media resource", () => {
  it("downloadVideo() POSTs /v1/download-video and returns { downloadId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ downloadId: "dl-1" }))
    const c = make(fetchMock)
    const out = await c.media.downloadVideo({ url: "https://youtu.be/x", maxHeight: 720, sectionStartSec: 30, sectionEndSec: 50 })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/download-video")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({ url: "https://youtu.be/x", maxHeight: 720, sectionStartSec: 30, sectionEndSec: 50 })
    expect(out.downloadId).toBe("dl-1")
  })

  it("downloadVideo() forwards requireAudio: false — the 'this clip really has no sound' opt-out", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ downloadId: "dl-2" }))
    const c = make(fetchMock)
    await c.media.downloadVideo({ url: "https://www.instagram.com/reel/abc/", requireAudio: false })
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({
      url: "https://www.instagram.com/reel/abc/",
      requireAudio: false,
    })
  })

  it("saveToStorage() POSTs /v1/save-to-storage", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j1" }))
    const c = make(fetchMock)
    await c.media.saveToStorage({ mediaUrl: "https://x/a.mp4", mediaType: "video" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/save-to-storage")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ mediaUrl: "https://x/a.mp4", mediaType: "video" })
  })

  it("trimVideo() POSTs /v1/trim-video with the range", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j2" }))
    const c = make(fetchMock)
    await c.media.trimVideo({ videoUrl: "https://x/v.mp4", startTime: 5, endTime: 20 })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/trim-video")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ videoUrl: "https://x/v.mp4", startTime: 5, endTime: 20 })
  })

  it("stillToVideo() POSTs /v1/still-to-video with image + audio + levers", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-stv" }))
    const c = make(fetchMock)
    const out = await c.media.stillToVideo({
      imageUrl: "https://x/still.png",
      audioUrl: "https://x/track.mp3",
      motion: "ken-burns",
      intensity: 4,
      resolution: "1080p",
      aspectRatio: "16:9",
      fps: 30,
      fit: "contain",
      padColor: "#101010",
    })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/still-to-video")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({
      imageUrl: "https://x/still.png",
      audioUrl: "https://x/track.mp3",
      motion: "ken-burns",
      intensity: 4,
      resolution: "1080p",
      aspectRatio: "16:9",
      fps: 30,
      fit: "contain",
      padColor: "#101010",
    })
    expect(out.jobId).toBe("j-stv")
  })

  it("slideshow() POSTs /v1/slideshow with images + levers", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-slides" }))
    const c = make(fetchMock)
    const out = await c.media.slideshow({
      imageUrls: ["https://x/a.png", "https://x/b.png", "https://x/c.png"],
      audioUrl: "https://x/track.mp3",
      imageDurations: [10, null, null],
      transition: "dissolve",
      transitionDuration: 0.5,
      motion: "alternate",
    })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/slideshow")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({
      imageUrls: ["https://x/a.png", "https://x/b.png", "https://x/c.png"],
      audioUrl: "https://x/track.mp3",
      imageDurations: [10, null, null],
      transition: "dissolve",
      transitionDuration: 0.5,
      motion: "alternate",
    })
    expect(out.jobId).toBe("j-slides")
  })

  it("trimAudio() POSTs /v1/trim-audio", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j3" }))
    const c = make(fetchMock)
    await c.media.trimAudio({ videoUrl: "https://x/v.mp4", audioFormat: "wav", startTime: 0, endTime: 10 })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/trim-audio")
  })

  it("splitMedia() POSTs /v1/split-media with the body verbatim and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-split" }))
    const c = make(fetchMock)
    const body = {
      videoUrl: "https://x/v.mp4",
      audioUrl: "https://x/a.mp3",
      chunkDuration: 30,
      minPartDuration: 10,
      audioFormat: "wav" as const,
    }
    const out = await c.media.splitMedia(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/split-media")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(out.jobId).toBe("j-split")
  })

  it("splitIntoLayers() POSTs /v1/split-into-layers with the body verbatim and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-layers" }))
    const c = make(fetchMock)
    const body = { imageUrl: "https://x/poster.png", maxLayers: 5, size: "2K" as const, prompt: "the title, the car, the sky" }
    const out = await c.media.splitIntoLayers(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/split-into-layers")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(out.jobId).toBe("j-layers")
  })

  it("splitIntoLayers() sends only the image when nothing else is set (the server defaults apply)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-layers2" }))
    const c = make(fetchMock)
    await c.media.splitIntoLayers({ imageUrl: "https://x/poster.png" })
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ imageUrl: "https://x/poster.png" })
  })

  it("segmentObjects() POSTs /v1/segment-objects with the body verbatim, the idempotency key as its header, and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-objects" }))
    const c = make(fetchMock)
    const body = { imageUrl: "https://x/desk.png", objects: ["the red mug", "the laptop"], placement: "centered" as const, resolution: "2K" as const }
    const out = await c.media.segmentObjects(body, { idempotencyKey: "seg-key-0001" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/segment-objects")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string; headers: Record<string, string> }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(init.headers["Idempotency-Key"]).toBe("seg-key-0001")
    expect(out.jobId).toBe("j-objects")
  })

  it("segmentObjects() sends a marked image alone when no object is named", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-objects2" }))
    const c = make(fetchMock)
    await c.media.segmentObjects({ imageUrl: "https://x/desk.png", markedImageUrl: "https://x/desk-marked.png" })
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({ imageUrl: "https://x/desk.png", markedImageUrl: "https://x/desk-marked.png" })
  })

  it("replaceAudio() POSTs /v1/replace-audio with the body verbatim and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-replace" }))
    const c = make(fetchMock)
    const body = { videoUrl: "https://x/talk.mp4", musicPrompt: "warm lo-fi piano", mode: "keep-speech" as const, musicVolume: 70, duckAmount: 60 }
    const out = await c.media.replaceAudio(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/replace-audio")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string; headers: Record<string, string> }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(init.headers["Idempotency-Key"]).toMatch(/^sdk-/)
    expect(out.jobId).toBe("j-replace")
  })

  it("replaceAudio() sends an idempotency key as the Idempotency-Key header", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-replace2" }))
    const c = make(fetchMock)
    await c.media.replaceAudio({ videoUrl: "https://x/talk.mp4", musicUrl: "https://x/song.mp3" }, { idempotencyKey: "retry-0001" })
    expect((fetchMock.mock.calls[0][1] as { headers: Record<string, string> }).headers["Idempotency-Key"]).toBe("retry-0001")
  })

  it("imageOverlay() POSTs /v1/image-overlay with the base + percent-placed layers and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j5" }))
    const c = make(fetchMock)
    const body = {
      imageUrl: "https://x/base.png",
      layers: [{ imageUrl: "https://x/logo.svg", anchor: "bottom-right" as const, x: -4, y: -6, width: 12, opacity: 0.95 }],
      outputFormat: "png" as const,
    }
    const out = await c.media.imageOverlay(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/image-overlay")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(out.jobId).toBe("j5")
  })

  it("videoOverlay() POSTs /v1/video-overlay with the base + timed layers and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-vo" }))
    const c = make(fetchMock)
    const body = {
      videoUrl: "https://x/base.mp4",
      layers: [
        { imageUrl: "https://x/card.png", start: 1.2, end: 2.6, preset: "card" as const },
        { imageUrl: "https://x/logo.png", start: 0, anchor: "top-left" as const, x: 4, y: 4, width: 12, zIndex: 3 },
      ],
      outputAspect: "9:16" as const,
      baseFit: "contain" as const,
      backgroundColor: "#000000",
    }
    const out = await c.media.videoOverlay(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/video-overlay")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    expect(out.jobId).toBe("j-vo")
  })

  it("videoOverlay() sends video layers with their sound, a layout and a base box as given", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-vo-video" }))
    const c = make(fetchMock)
    // Typed as the public request: a layer carries an image OR a video, a video layer may carry sound.
    const body: VideoOverlayRequest = {
      videoUrl: "https://x/base.mp4",
      layers: [
        { videoUrl: "https://x/guest.mp4", start: 0, sound: { volume: 0.8 }, corner: "top-left" },
        { imageUrl: "https://x/logo.png", start: 0, preset: "corner-badge" },
      ],
      outputAspect: "9:16",
      layout: "pip",
      baseBox: { anchor: "top", width: 100 },
    }
    const out = await c.media.videoOverlay(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/video-overlay")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual(body)
    expect(out.jobId).toBe("j-vo-video")
  })

  it("videoOverlay()'s request type takes one source per layer", () => {
    const both: VideoOverlayRequest = {
      videoUrl: "https://x/base.mp4",
      // @ts-expect-error — a layer is an image or a video, never both (the route refuses it: layer_two_sources)
      layers: [{ imageUrl: "https://x/a.png", videoUrl: "https://x/b.mp4", start: 0 }],
    }
    const stacked: VideoOverlayRequest = { videoUrl: "https://x/a.mp4", outputAspect: "9:16", layout: "stack-whole", layers: [{ videoUrl: "https://x/b.mp4", start: 0 }] }
    expect(both.layers).toHaveLength(1)
    expect(stacked.layout).toBe("stack-whole")
  })

  it("videoOverlay()'s request type takes a base box with only anchor and width (the route fills x, y and fit)", () => {
    const placed: VideoOverlayRequest = { videoUrl: "https://x/a.mp4", outputAspect: "9:16", baseBox: { anchor: "bottom", width: 100 }, layers: [{ imageUrl: "https://x/b.png", start: 0 }] }
    const noWidth: VideoOverlayRequest = {
      videoUrl: "https://x/a.mp4",
      outputAspect: "9:16",
      // @ts-expect-error — a base box needs its width (the route refuses it: incomplete_box)
      baseBox: { anchor: "bottom" },
      layers: [{ imageUrl: "https://x/b.png", start: 0 }],
    }
    expect(placed.baseBox).toEqual({ anchor: "bottom", width: 100 })
    expect(noWidth.baseBox).toEqual({ anchor: "bottom" })
  })

  it("suggestOverlayPlacement() POSTs /v1/image-overlay/suggest-placement and returns the placement synchronously", async () => {
    const placement = { anchor: "bottom-right" as const, x: -4, y: -6, width: 12, reason: "The corner is calm sky, clear of the rider." }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-place", placement }))
    const c = make(fetchMock)
    const body = { imageUrl: "https://x/base.png", intent: "a logo", layerAspect: 2.5, safeArea: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } }
    const out = await c.media.suggestOverlayPlacement(body)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/image-overlay/suggest-placement")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual(body)
    // The answer is in imageOverlay's own units — it drops straight onto a layer.
    expect(out.placement).toEqual(placement)
    expect(out.jobId).toBe("j-place")
  })

  it("imageCollage() POSTs /v1/image-collage with per-image size hints and returns { jobId }", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j4" }))
    const c = make(fetchMock)
    const out = await c.media.imageCollage({
      imageUrls: ["https://x/a.png", "https://x/b.png", "https://x/c.png"],
      imageSizes: [1, 0, 3],
      numbered: true,
      imageLabels: ["Wide", null, "Close-up"],
      badgePosition: "top-right",
      layout: "smart",
      resolution: "2K",
      aspectRatio: "16:9",
    })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/image-collage")
    const init = fetchMock.mock.calls[0][1] as { method: string; body: string }
    expect(init.method).toBe("POST")
    expect(JSON.parse(init.body)).toEqual({
      imageUrls: ["https://x/a.png", "https://x/b.png", "https://x/c.png"],
      imageSizes: [1, 0, 3],
      numbered: true,
      imageLabels: ["Wide", null, "Close-up"],
      badgePosition: "top-right",
      layout: "smart",
      resolution: "2K",
      aspectRatio: "16:9",
    })
    expect(out.jobId).toBe("j4")
  })

  it("videoMetadata() POSTs /v1/video-metadata and returns the metadata directly", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ durationSec: 212, width: 1280, height: 720, title: "Clip", isLive: false }))
    const c = make(fetchMock)
    const out = await c.media.videoMetadata({ url: "https://youtu.be/x" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/video-metadata")
    expect(out.durationSec).toBe(212)
    expect(out.height).toBe(720)
  })

  it("process POSTs the trim/crop body to /v1/media/process and returns the data envelope", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { url: "https://r2/cut.mp4", thumbnailUrl: "https://r2/cut.png", assetId: "a1", sizeBytes: 123, mimeType: "video/mp4", metadata: {} } }))
    const c = make(fetchMock)
    const input = { sourceUrl: "https://r2/src.mp4", type: "video" as const, trim: { startTime: 3, endTime: 48 }, deleteSource: true }
    const { data } = await c.media.process(input)
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/media/process")
    expect(fetchMock.mock.calls[0][1].method).toBe("POST")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(input)
    expect(data.url).toBe("https://r2/cut.mp4")
    expect(data.sizeBytes).toBe(123)
  })

  it("downloadVideo() passes exactSection through", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ downloadId: "dl-x" }))
    const c = make(fetchMock)
    await c.media.downloadVideo({ url: "https://youtu.be/x", sectionStartSec: 3, sectionEndSec: 15, exactSection: true })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      url: "https://youtu.be/x",
      sectionStartSec: 3,
      sectionEndSec: 15,
      exactSection: true,
    })
  })

  it("discard() POSTs { url } to /v1/media/discard and returns the data envelope", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { discarded: true } }))
    const c = make(fetchMock)
    const out = await c.media.discard({ url: "https://r2/cut.mp4" })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/media/discard")
    expect(fetchMock.mock.calls[0][1].method).toBe("POST")
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ url: "https://r2/cut.mp4" })
    expect(out.data.discarded).toBe(true)
  })

  it("process() waits out its own timeoutMs, longer than the client's default", async () => {
    // A cut that answers after 120 ms: the client's 40 ms default would abort it.
    const fetchMock = vi.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((resolve, reject) => {
          const t = setTimeout(() => resolve(mockOk({ data: { url: "https://r2/cut.mp4" } })), 120)
          init.signal.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("aborted", "AbortError")) })
        }),
    )
    const c = createClient({ baseUrl: "https://api.example.com", auth: new StaticTokenAuth("t"), fetch: fetchMock as unknown as typeof fetch, timeoutMs: 40 })
    const { data } = await c.media.process({ sourceUrl: "https://r2/src.mp4", type: "video" }, { timeoutMs: 1_000 })
    expect(data.url).toBe("https://r2/cut.mp4")
    await expect(c.media.process({ sourceUrl: "https://r2/src.mp4", type: "video" })).rejects.toThrow()
  })

  it("addCaptions() carries maxWordsPerLine through to the body, top-level AND on a segment", async () => {
    // The lever rides the plain `...rest` spread — nothing renames it, and a
    // segment carries its own copy so it can override the top-level cap.
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-cap" }))
    const c = make(fetchMock)
    await c.media.addCaptions({
      videoUrl: "https://x/clip.mp4",
      style: "word-highlight",
      maxWordsPerLine: 3,
      segments: [{ startMs: 0, endMs: 4000, maxWordsPerLine: 1 }],
    })
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/add-captions")
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({
      videoUrl: "https://x/clip.mp4",
      style: "word-highlight",
      maxWordsPerLine: 3,
      segments: [{ startMs: 0, endMs: 4000, maxWordsPerLine: 1 }],
    })
  })

  it("addCaptions() sends no maxWordsPerLine when none is given (an absent lever stays absent)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ jobId: "j-cap2" }))
    const c = make(fetchMock)
    await c.media.addCaptions({ videoUrl: "https://x/clip.mp4", style: "karaoke" })
    expect(JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body)).toEqual({
      videoUrl: "https://x/clip.mp4",
      style: "karaoke",
    })
  })
})

/** A Response whose body is an SSE stream emitting the given raw chunks. */
function mockSse(chunks: string[]) {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return Promise.resolve({ ok: true, status: 200, body } as unknown as Response)
}

describe("media.downloadVideoProgress", () => {
  it("GETs the progress endpoint with auth and yields each SSE event until the stream ends", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockSse([
        'data: {"phase":"downloading","percent":12}\n\n',
        'data: {"phase":"uploading","percent":100}\n\ndata: {"phase":"completed","percent":100,"videoUrl":"https://r2/x.mp4"}\n\n',
      ]),
    )
    const c = make(fetchMock)
    const events = []
    for await (const ev of c.media.downloadVideoProgress("dl-1")) events.push(ev)

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/download-video/progress/dl-1")
    const init = fetchMock.mock.calls[0][1] as { headers: Record<string, string> }
    expect(init.headers.Authorization).toBe("Bearer t")
    expect(events).toEqual([
      { phase: "downloading", percent: 12 },
      { phase: "uploading", percent: 100 },
      { phase: "completed", percent: 100, videoUrl: "https://r2/x.mp4" },
    ])
  })

  it("reassembles an SSE frame split across chunk boundaries", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      mockSse(['data: {"phase":"downloadi', 'ng","percent":55}\n', "\n"]),
    )
    const c = make(fetchMock)
    const events = []
    for await (const ev of c.media.downloadVideoProgress("dl-2")) events.push(ev)
    expect(events).toEqual([{ phase: "downloading", percent: 55 }])
  })

  it("throws the typed error on a non-OK response (expired download → 404)", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(
      Promise.resolve({
        ok: false,
        status: 404,
        json: async () => ({ error: { code: "not_found", message: "Download not found or expired" } }),
      } as unknown as Response),
    )
    const c = make(fetchMock)
    const iterate = async () => {
      for await (const ev of c.media.downloadVideoProgress("dl-gone")) void ev
    }
    await expect(iterate()).rejects.toThrow("Download not found or expired")
  })
  it("names THIS stream when the response carries no body", async () => {
    // The shared reader is told what to call the stream; the caller of a
    // progress endpoint should read about a progress stream, not a generic one.
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(Promise.resolve({ ok: true, status: 200, body: null } as unknown as Response))
    const c = make(fetchMock)
    const iterate = async () => {
      for await (const ev of c.media.downloadVideoProgress("dl-3")) void ev
    }
    await expect(iterate()).rejects.toThrow("progress stream has no response body")
  })
})

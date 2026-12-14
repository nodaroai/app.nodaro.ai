import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * `tk.providers.textToVideo` / `imageToVideo` call the KIE provider directly,
 * past the request hook and the workers that rewrite a retired video model
 * (RETIRED_VIDEO_PROVIDERS). A plugin that still names one (a saved Generate
 * Video Pro run, a Recast plan) gets the model it runs as, never a provider
 * refusal for an id the provider no longer has.
 */
const kie = vi.hoisted(() => ({
  textToVideo: vi.fn(),
  imageToVideo: vi.fn(),
}))
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("../../../providers/kie/video.js", async (importOriginal) => {
  class KieVideoProvider {
    textToVideo(...args: unknown[]) { return kie.textToVideo(...args) }
    imageToVideo(...args: unknown[]) { return kie.imageToVideo(...args) }
  }
  return { ...(await importOriginal<object>()), KieVideoProvider }
})
vi.mock("../../video-frame-dispatch.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  applyFrameFitAndDelivery: vi.fn(async (a: { imageUrl: string; endFrameUrl?: string; prompt: string; options: unknown }) => ({
    imageUrl: a.imageUrl,
    endFrameUrl: a.endFrameUrl,
    prompt: a.prompt,
    options: a.options,
  })),
}))

const { buildToolkit } = await import("../toolkit.js")

beforeEach(() => {
  kie.textToVideo.mockReset().mockResolvedValue({ url: "https://cdn.test/out.mp4" })
  kie.imageToVideo.mockReset().mockResolvedValue({ url: "https://cdn.test/out.mp4" })
})

describe("the toolkit's direct video calls run a retired model as the model it became", () => {
  it.each(["veo3.1", "veo3"])("textToVideo naming %s sends veo3_lite", async (retired) => {
    await buildToolkit().providers.textToVideo("a castle at dusk", retired, 8, "16:9")
    expect(kie.textToVideo).toHaveBeenCalledTimes(1)
    expect(kie.textToVideo.mock.calls[0]![1]).toBe("veo3_lite")
  })

  it.each(["veo3.1", "veo3"])("imageToVideo naming %s sends veo3_lite", async (retired) => {
    await buildToolkit().providers.imageToVideo("https://cdn.test/start.png", "she turns", retired, 8, "16:9")
    expect(kie.imageToVideo).toHaveBeenCalledTimes(1)
    expect(kie.imageToVideo.mock.calls[0]![2]).toBe("veo3_lite")
  })

  it("a live model is sent as named", async () => {
    await buildToolkit().providers.textToVideo("a castle at dusk", "kling-3.0", 5, "16:9")
    expect(kie.textToVideo.mock.calls[0]![1]).toBe("kling-3.0")
  })
})

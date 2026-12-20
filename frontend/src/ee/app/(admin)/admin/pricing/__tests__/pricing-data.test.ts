// @vitest-environment node
import { describe, it, expect } from "vitest"
import {
  FFMPEG_NODES,
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  detectCategory,
} from "../pricing-data"
import type { DBCategory } from "../pricing-data"

describe("FFMPEG_NODES", () => {
  it("has at least 5 nodes", () => {
    expect(FFMPEG_NODES.length).toBeGreaterThanOrEqual(5)
  })

  it("every node has name and description", () => {
    for (const node of FFMPEG_NODES) {
      expect(node.name).toBeTruthy()
      expect(node.description).toBeTruthy()
    }
  })
})

describe("detectCategory", () => {
  it("detects image models", () => {
    expect(detectCategory("nano-banana")).toBe("image")
    expect(detectCategory("flux-pro")).toBe("image")
    expect(detectCategory("gpt-image")).toBe("image")
    expect(detectCategory("grok")).toBe("image")
  })

  it("detects video models", () => {
    expect(detectCategory("veo3")).toBe("video")
    expect(detectCategory("kling-3.0")).toBe("video")
    expect(detectCategory("minimax")).toBe("video")
    expect(detectCategory("runway")).toBe("video")
  })

  it("detects the newer video SKUs and their composites", () => {
    expect(detectCategory("wan-3")).toBe("video")
    expect(detectCategory("wan-3-prime:30s:1080p")).toBe("video")
    expect(detectCategory("gemini-omni-video")).toBe("video")
    expect(detectCategory("gemini-omni-flash:4k:vref")).toBe("video")
    expect(detectCategory("happyhorse:5s:720p")).toBe("video")
    expect(detectCategory("vidu-q4:5s:720p")).toBe("video")
    expect(detectCategory("vidu-q4")).toBe("video")
  })

  it("does NOT sweep the Gemini LLM ids into the video bucket", () => {
    // The pattern is "gemini-omni", not a bare "gemini" — the Omni SKUs are
    // video models, the rest of the Gemini family are LLMs.
    expect(detectCategory("gemini-2.5-flash")).not.toBe("video")
    expect(detectCategory("gemini-3-pro")).not.toBe("video")
  })

  it("detects audio models", () => {
    expect(detectCategory("suno-generate")).toBe("audio")
    expect(detectCategory("elevenlabs-turbo")).toBe("audio")
    expect(detectCategory("gemini-3-8-flash-lite-tts")).toBe("audio")
    expect(detectCategory("gemini-2-5-pro-tts:per-1k-chars")).toBe("audio")
  })

  it("detects processing models", () => {
    expect(detectCategory("ffmpeg")).toBe("processing")
    expect(detectCategory("topaz")).toBe("processing")
  })

  it("returns 'other' for unknown models", () => {
    expect(detectCategory("unknown-model")).toBe("other")
    expect(detectCategory("")).toBe("other")
  })

  it("is case-insensitive", () => {
    expect(detectCategory("FLUX-PRO")).toBe("image")
    expect(detectCategory("VEO3")).toBe("video")
    expect(detectCategory("SUNO")).toBe("audio")
  })
})

describe("CATEGORY_LABELS", () => {
  it("has labels for all 5 categories", () => {
    const categories: DBCategory[] = ["image", "video", "audio", "processing", "other"]
    for (const cat of categories) {
      expect(CATEGORY_LABELS[cat]).toBeTruthy()
    }
  })
})

describe("CATEGORY_COLORS", () => {
  it("has colors for all 5 categories", () => {
    const categories: DBCategory[] = ["image", "video", "audio", "processing", "other"]
    for (const cat of categories) {
      expect(CATEGORY_COLORS[cat]).toMatch(/^text-/)
    }
  })
})

describe("detectCategory — new models", () => {
  it("detects speech-to-video as video", () => {
    expect(detectCategory("speech-to-video")).toBe("video")
  })

  it("detects suno-mashup as audio", () => {
    expect(detectCategory("suno-mashup")).toBe("audio")
  })

  it("detects ideogram-v3 as image", () => {
    expect(detectCategory("ideogram-v3")).toBe("image")
  })

  it("detects topaz-image-upscale as image", () => {
    expect(detectCategory("topaz-image-upscale")).toBe("image")
  })
})

import { describe, it, expect } from "vitest"

import * as kieModels from "../models.js"
import {
  getKieModelConfig,
  isKieSupported,
  getKieCost,
  getAllowedDurations,
  supportsEndFrame,
  getEndFrameParam,
  KIE_IMAGE_MODELS,
  KIE_MOTION_TRANSFER_MODELS,
  KIE_SPEECH_TO_VIDEO_MODELS,
  type KieModelConfig,
} from "../models.js"
import { IMAGE_EDIT_PROVIDERS } from "@nodaro/shared/models"

describe("seedType and seedRange — honoured by the KIE image lanes only", () => {
  // `seedType` and `seedRange` sit on the shared KieModelConfig, but only
  // kie/image.ts reads them. On a video/audio SKU the declaration would be
  // silently ignored and the seed would still go out as it came — the "seed
  // must be a string" failure, or a seed KIE refuses after the reservation.
  it("is declared on no SKU outside KIE_IMAGE_MODELS", () => {
    const tables = Object.entries(kieModels).filter(
      ([name]) => /^KIE_[A-Z0-9_]+_MODELS$/.test(name) && name !== "KIE_IMAGE_MODELS",
    )
    expect(tables.length).toBeGreaterThan(5) // the scan really saw the non-image tables
    const offenders = tables.flatMap(([name, table]) =>
      Object.entries(table as Record<string, KieModelConfig>)
        .filter(([, config]) => config.seedType !== undefined || config.seedRange !== undefined)
        .map(([key]) => `${name}.${key}`),
    )
    expect(
      offenders,
      "Route that lane's seed write through kieSeedForWire before declaring seedType on it",
    ).toEqual([])
  })
})

describe("getKieModelConfig", () => {
  it("returns config for image model nano-banana", () => {
    const config = getKieModelConfig("image", "nano-banana")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("nano-banana-pro")
    expect(config!.credits).toBe(4)
    expect(config!.cost).toBe(0.02)
  })

  it("has no config for the retired veo3 / veo3.1: they run as veo3_lite", () => {
    expect(getKieModelConfig("video", "veo3")).toBeNull()
    expect(getKieModelConfig("video", "veo3.1")).toBeNull()
    expect(getKieModelConfig("text-to-video", "veo3")).toBeNull()
    expect(getKieModelConfig("text-to-video", "veo3.1")).toBeNull()
  })

  it("returns config for video model veo3_lite", () => {
    const config = getKieModelConfig("video", "veo3_lite")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("veo3_lite")
    expect(config!.credits).toBe(30)
    expect(config!.cost).toBe(0.15)
    expect(config!.allowedDurations).toEqual([4, 6, 8])
  })

  it("returns config for tts model elevenlabs-turbo", () => {
    const config = getKieModelConfig("tts", "elevenlabs-turbo")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("elevenlabs/text-to-speech-turbo-2-5")
    expect(config!.credits).toBe(6)
  })

  it("returns null for unknown category/provider", () => {
    expect(getKieModelConfig("image", "nonexistent-model")).toBeNull()
    expect(getKieModelConfig("video", "nonexistent-model")).toBeNull()
    expect(getKieModelConfig("tts", "nonexistent-model")).toBeNull()
    // @ts-expect-error -- testing invalid category at runtime
    expect(getKieModelConfig("bogus-category", "nano-banana")).toBeNull()
  })
})

describe("isKieSupported", () => {
  it("returns true for a known model", () => {
    expect(isKieSupported("image", "nano-banana")).toBe(true)
    expect(isKieSupported("video", "kling")).toBe(true)
    expect(isKieSupported("music", "suno")).toBe(true)
  })

  it("returns false for an unknown model", () => {
    expect(isKieSupported("image", "nonexistent")).toBe(false)
    expect(isKieSupported("video", "nonexistent")).toBe(false)
    expect(isKieSupported("tts", "nonexistent")).toBe(false)
  })
})

describe("getKieCost", () => {
  it("returns cost for a known model", () => {
    expect(getKieCost("image", "nano-banana")).toBe(0.02)
    expect(getKieCost("video", "veo3_lite")).toBe(0.15)
    expect(getKieCost("music", "suno")).toBe(0.06)
  })

  it("returns 0 for an unknown model", () => {
    expect(getKieCost("image", "nonexistent")).toBe(0)
    expect(getKieCost("video", "nonexistent")).toBe(0)
  })
})

describe("getAllowedDurations", () => {
  it("returns [5, 10] for kling video", () => {
    expect(getAllowedDurations("video", "kling")).toEqual([5, 10])
  })

  it("returns [4, 6, 8] for veo3_lite video", () => {
    expect(getAllowedDurations("video", "veo3_lite")).toEqual([4, 6, 8])
  })
})

describe("supportsEndFrame", () => {
  it("returns true for minimax and veo3_lite, false for kling and grok-i2v", () => {
    expect(supportsEndFrame("video", "minimax")).toBe(true)
    expect(supportsEndFrame("video", "veo3_lite")).toBe(true)
    expect(supportsEndFrame("video", "kling")).toBe(false)
    expect(supportsEndFrame("video", "grok-i2v")).toBe(false)
  })
})

describe("getEndFrameParam", () => {
  it("returns correct param name per model, or undefined for array-format models", () => {
    expect(getEndFrameParam("video", "minimax")).toBe("end_image_url")
    expect(getEndFrameParam("video", "kling-turbo")).toBe("tail_image_url")
    // veo3_lite uses imageUrls array format -- no separate endFrameParam
    expect(getEndFrameParam("video", "veo3_lite")).toBeUndefined()
  })
})

describe("KIE_IMAGE_MODELS — ideogram-v3", () => {
  it("exists with correct model ID", () => {
    const config = KIE_IMAGE_MODELS["ideogram-v3"]
    expect(config).toBeDefined()
    expect(config.model).toBe("ideogram/v3-text-to-image")
  })

  it("is accessible via getKieModelConfig", () => {
    const config = getKieModelConfig("image", "ideogram-v3")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("ideogram/v3-text-to-image")
  })
})

describe("KIE_MOTION_TRANSFER_MODELS — kling-3.0", () => {
  it("exists with correct model ID", () => {
    const config = KIE_MOTION_TRANSFER_MODELS["kling-3.0"]
    expect(config).toBeDefined()
    expect(config.model).toBe("kling-3.0/motion-control")
  })

  it("is accessible via getKieModelConfig", () => {
    const config = getKieModelConfig("motion-transfer", "kling-3.0")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("kling-3.0/motion-control")
  })
})

describe("KIE_SPEECH_TO_VIDEO_MODELS — wan-s2v", () => {
  it("exists with correct model ID", () => {
    const config = KIE_SPEECH_TO_VIDEO_MODELS["wan-s2v"]
    expect(config).toBeDefined()
    expect(config.model).toBe("wan/2-2-a14b-speech-to-video-turbo")
  })

  it("is accessible via getKieModelConfig", () => {
    const config = getKieModelConfig("speech-to-video", "wan-s2v")
    expect(config).not.toBeNull()
    expect(config!.model).toBe("wan/2-2-a14b-speech-to-video-turbo")
  })
})


describe("maskEditColor (an inpainting mask read black = edit)", () => {
  // generateImage inverts a caller's white = change mask for such a SKU; the
  // editImage lane forwards mask_url verbatim, so a black-edit SKU reachable
  // there would edit everything BUT the painted area (Ideogram, 2026-10-19).
  it("is declared on no SKU the edit-image lane can send a mask to", () => {
    const blackEdit = Object.entries(KIE_IMAGE_MODELS).filter(([, c]) => c.maskEditColor === "black").map(([id]) => id)
    expect(blackEdit).toContain("ideogram-edit")
    expect(blackEdit.filter((id) => (IMAGE_EDIT_PROVIDERS as readonly string[]).includes(id))).toEqual([])
  })
})

describe("maskFormat / maskEditRedrawsOutside (a mask in a form of the model's own)", () => {
  const declaring = (pick: (c: KieModelConfig) => unknown) =>
    Object.entries(KIE_IMAGE_MODELS).filter(([, c]) => pick(c)).map(([id]) => id).sort()

  it("is declared on GPT Image 2.6 Flare's and Sunburst's edits and on Nano Banana 3, and on nothing else", () => {
    expect(declaring((c) => c.maskFormat)).toEqual(["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i", "nano-banana-3"])
    expect(KIE_IMAGE_MODELS["nano-banana-3"]!.maskFormat).toBe("white-edits-png")
    // Measured on GPT Image 2.6 only: Nano Banana 3's result is its own.
    expect(declaring((c) => c.maskEditRedrawsOutside)).toEqual(["gpt-image-2-6-flare-i2i", "gpt-image-2-6-sunburst-i2i"])
  })

  it("names the edited image of a model whose mask is sized to it (a mask is fitted to that list's first)", () => {
    for (const id of declaring((c) => c.maskFormat)) {
      const config = KIE_IMAGE_MODELS[id]!
      expect(config.imageParam, id).toBeDefined()
      for (const fields of Object.values(config.inputFieldsByFormat ?? {})) {
        if (fields.includes("mask_url")) expect(fields, id).toContain(config.imageParam)
      }
    }
  })

  // generateImage converts the mask; the editImage lane forwards mask_url as it is.
  it("is declared on no SKU the edit-image lane can send a mask to", () => {
    const declared = declaring((c) => c.maskFormat || c.maskEditRedrawsOutside)
    expect(declared.filter((id) => (IMAGE_EDIT_PROVIDERS as readonly string[]).includes(id))).toEqual([])
  })

  it("lets each such model send mask_url with a PNG, a JPEG or a WebP, never with a GIF or an SVG", () => {
    for (const id of declaring((c) => c.maskFormat)) {
      const byFormat = KIE_IMAGE_MODELS[id]!.inputFieldsByFormat!
      for (const format of ["png", "jpeg", "webp"]) expect(byFormat[format]).toContain("mask_url")
      for (const format of ["gif", "svg"]) expect(byFormat[format] ?? []).not.toContain("mask_url")
      for (const format of Object.keys(byFormat)) expect(byFormat[format]).not.toContain("markup")
    }
  })

  it("leaves the mask out of Economy's edit", () => {
    expect(KIE_IMAGE_MODELS["gpt-image-2-6-economy-i2i"]!.inputFieldsByFormat!.png).not.toContain("mask_url")
  })
})

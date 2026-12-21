import { describe, expect, it, vi } from "vitest"
import { applyNativeAutoAspect } from "../native-auto-aspect.js"

/**
 * The provider's last check of Seedream 5.5's edit at 3K (decided 2026-12-19):
 * "auto" or no ratio there is refused by the provider, so it is sent the fixed
 * ratio nearest the first input image, else 1:1. Nothing else is touched.
 */
const I2I = "seedream-5-5-i2i"
const SRC = "https://cdn.example.com/src.png"

const probeOf = (size: { width: number; height: number } | undefined) => vi.fn(async () => size)

describe("applyNativeAutoAspect", () => {
  it("a 3K edit with auto is sent the first image's nearest ratio: a 3:4 portrait gets 3:4", async () => {
    const input: Record<string, unknown> = { aspect_ratio: "auto", size: "3K" }
    const probe = probeOf({ width: 768, height: 1024 })
    await applyNativeAutoAspect(I2I, input, "3K", SRC, probe)
    expect(input.aspect_ratio).toBe("3:4")
    expect(probe).toHaveBeenCalledWith(SRC)
  })

  it("no ratio at all is answered the same way; a 1000x1000 image gets 1:1", async () => {
    const input: Record<string, unknown> = { size: "3K" }
    await applyNativeAutoAspect(I2I, input, "3k", SRC, probeOf({ width: 1000, height: 1000 }))
    expect(input.aspect_ratio).toBe("1:1")
  })

  it("an image whose size cannot be read, or no image, gets 1:1", async () => {
    const unread: Record<string, unknown> = { aspect_ratio: "auto" }
    await applyNativeAutoAspect(I2I, unread, "3K", SRC, probeOf(undefined))
    expect(unread.aspect_ratio).toBe("1:1")
    const none: Record<string, unknown> = { aspect_ratio: "" }
    const probe = probeOf({ width: 768, height: 1024 })
    await applyNativeAutoAspect(I2I, none, "3K", undefined, probe)
    expect(none.aspect_ratio).toBe("1:1")
    expect(probe).not.toHaveBeenCalled()
  })

  it("a named ratio is never replaced, and is never read for", async () => {
    const probe = probeOf({ width: 768, height: 1024 })
    const input: Record<string, unknown> = { aspect_ratio: "16:9" }
    await applyNativeAutoAspect(I2I, input, "3K", SRC, probe)
    expect(input.aspect_ratio).toBe("16:9")
    expect(probe).not.toHaveBeenCalled()
  })

  it("every other size keeps auto exactly, with no read", async () => {
    const probe = probeOf({ width: 768, height: 1024 })
    for (const size of ["1K", "1.5K", "2K", undefined]) {
      const input: Record<string, unknown> = { aspect_ratio: "auto" }
      await applyNativeAutoAspect(I2I, input, size, SRC, probe)
      expect(input.aspect_ratio, String(size)).toBe("auto")
    }
    expect(probe).not.toHaveBeenCalled()
  })

  it("every other model is left as it is, at any size", async () => {
    const probe = probeOf({ width: 768, height: 1024 })
    for (const model of ["seedream-5-5", "gpt-image-2-i2i", "minimax-h3-image-i2i", "nano-banana-pro"]) {
      const input: Record<string, unknown> = { aspect_ratio: "auto" }
      await applyNativeAutoAspect(model, input, "3K", SRC, probe)
      expect(input.aspect_ratio, model).toBe("auto")
    }
    expect(probe).not.toHaveBeenCalled()
  })
})

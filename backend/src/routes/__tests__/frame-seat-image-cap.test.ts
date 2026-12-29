import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))

const { frameSeatImageCap, assembleVideoConnectedReferences } = await import("../generate-video.js")

/**
 * The reference assembly reserves the seats a wired frame takes in the same
 * image list, so no `@image_N` directive is numbered onto a reference the
 * provider then drops to keep the frame.
 */
describe("frameSeatImageCap", () => {
  it("subtracts the start frame, and the end frame where the model takes one", () => {
    expect(frameSeatImageCap("seedance-2", true, false)).toBe(8)
    expect(frameSeatImageCap("seedance-2", true, true)).toBe(7)
    expect(frameSeatImageCap("vidu-q4", true, true)).toBe(14) // no end frame on Vidu Q4
    expect(frameSeatImageCap("gemini-omni-video", true, false)).toBe(6)
  })

  it("leaves the provider cap alone when no frame shares the list", () => {
    expect(frameSeatImageCap("seedance-2", false, false)).toBeUndefined()
    expect(frameSeatImageCap("kling", true, false)).toBeUndefined()
  })

  // Kling 4.5 Preview (decided 2026-12-27): 9 pictures on its reference request, the frames among them.
  it("reserves the frames' seats of Kling 4.5 Preview's 9 pictures, and attaches its wired references", () => {
    expect(frameSeatImageCap("kling-4-5-preview", true, false)).toBe(8)
    expect(frameSeatImageCap("kling-4-5-preview", true, true)).toBe(7)
    expect(frameSeatImageCap("kling-4-5-preview", false, false)).toBeUndefined()
    const connected = Array.from({ length: 9 }, (_, i) => ({ url: `https://cdn.example/ref-${i + 1}.png`, label: `ref ${i + 1}` }))
    const assemble = (imageCapOverride?: number) => assembleVideoConnectedReferences({
      prompt: "a street", provider: "kling-4-5-preview", connectedReferences: connected as never, referenceVideoCount: 0, referenceAudioCount: 0,
      ...(imageCapOverride !== undefined ? { imageCapOverride } : {}),
    }).referenceImageUrls
    // No frame: all 9. A start and an end frame: the first 7, so the frames keep their seats.
    expect(assemble()).toEqual(connected.map((c) => c.url))
    expect(assemble(7)).toEqual(connected.slice(0, 7).map((c) => c.url))
  })
})

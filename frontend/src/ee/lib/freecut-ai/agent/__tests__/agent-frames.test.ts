import { describe, expect, it, vi } from "vitest"
import { toBase64 } from "../agent-frames"
import { harness } from "./command-harness"

/**
 * Frames an agent asked for: rendered by the editor, sent to the server as
 * base64 JPEGs in the answer, with a contact sheet of them when asked.
 */
const frame = (seconds: number, bytes: number[]) => ({ seconds, frame: seconds * 30, width: 640, height: 360, buffer: new Uint8Array(bytes).buffer })

describe("toBase64", () => {
  it("encodes bytes as standard base64", () => {
    expect(toBase64(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer)).toBe("/9j/4A==")
    expect(toBase64(new Uint8Array(70_000).fill(65).buffer)).toBe(btoa("A".repeat(70_000)))
  })
})

describe("frames", () => {
  it("asks the editor for the times at the width, and answers the frames, their sheet and what each shows", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 12, sequenceId: "s", frames: [frame(1, [1, 2]), frame(5, [3])], warnings: ["font_missing"] })
    const reply = await h.answer("frames", { seconds: [1, 5], width: 480, sheet: true })
    expect(h.link.renderFrames).toHaveBeenCalledWith([1, 5], 480, expect.objectContaining({ timeoutMs: expect.any(Number) }))
    expect(h.deps.composeSheet).toHaveBeenCalledTimes(1)
    expect(reply).toEqual({
      commandId: expect.any(String),
      ok: true,
      result: {
        revision: 12,
        sequenceId: "s",
        frames: [
          { seconds: 1, frame: 30, width: 640, height: 360 },
          { seconds: 5, frame: 150, width: 640, height: 360 },
        ],
        warnings: ["font_missing"],
      },
      images: { frames: ["AQI=", "Aw=="], sheet: "AQID" },
    })
  })

  it("draws a sheet exactly when one was asked, a single frame included", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValue({ ok: true, revision: 1, frames: [frame(1, [1])] })
    expect((await h.answer("frames", { seconds: [1], width: 640, sheet: true }))?.images).toEqual({ frames: ["AQ=="], sheet: "AQID" })
    expect(h.deps.composeSheet).toHaveBeenCalledTimes(1)
    h.link.renderFrames.mockResolvedValue({ ok: true, revision: 1, frames: [frame(1, [1]), frame(2, [2])] })
    expect((await h.answer("frames", { seconds: [1, 2], width: 640, sheet: false }))?.images).toEqual({ frames: ["AQ==", "Ag=="] })
    expect((await h.answer("frames", { seconds: [1, 2], width: 640 }))?.images).toEqual({ frames: ["AQ==", "Ag=="] })
    expect(h.deps.composeSheet).toHaveBeenCalledTimes(1)
  })

  it("answers exactly as many frames as were asked: an editor answering another count sends nothing", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 1, frames: [frame(1, [1])] })
    const fewer = await h.answer("frames", { seconds: [1, 2], width: 640 })
    expect(fewer).toMatchObject({ ok: false, error: { code: "render_failed" } })
    expect(fewer?.images).toBeUndefined()
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 1, frames: [frame(1, [1]), frame(2, [2]), frame(3, [3])] })
    expect(await h.answer("frames", { seconds: [1, 2], width: 640 })).toMatchObject({ ok: false, error: { code: "render_failed" } })
  })

  it("refuses times it cannot render rather than dropping them", async () => {
    const h = harness()
    for (const seconds of [[1, "two"], [], [-1], Array.from({ length: 13 }, (_, i) => i), "1"]) {
      expect(await h.answer("frames", { seconds, width: 640 })).toMatchObject({ ok: false, error: { code: "invalid_command" } })
    }
    expect(h.link.renderFrames).not.toHaveBeenCalled()
  })

  it("never puts the server's own fields in the result", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 1, frames: [frame(1, [1])], urls: ["x"], image: "y" })
    const reply = await h.answer("frames", { seconds: [1], width: 640 })
    for (const key of ["image", "urls", "sheetUrl", "expiresAt"]) expect(reply?.result).not.toHaveProperty(key)
  })

  it("a sheet asked for that the browser could not draw sends nothing, since the server takes the frames only with it", async () => {
    const h = harness({ composeSheet: vi.fn(async () => null) })
    h.link.renderFrames.mockResolvedValue({ ok: true, revision: 1, frames: [frame(1, [1]), frame(2, [2])] })
    const reply = await h.answer("frames", { seconds: [1, 2], width: 640, sheet: true })
    expect(reply).toMatchObject({ ok: false, error: { code: "render_failed" } })
    expect(reply?.error?.message).toMatch(/sheet: false/)
    expect(reply?.images).toBeUndefined()
  })

  it("passes on the editor's refusals in the server's words", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValueOnce({ ok: false, error: "out_of_range", message: "Past the end", durationSeconds: 12.5 })
    expect(await h.answer("frames", { seconds: [20], width: 640 })).toMatchObject({ ok: false, error: { code: "out_of_range", details: { durationSeconds: 12.5 } } })
    h.link.renderFrames.mockResolvedValueOnce({ ok: false, error: "render_failed", message: "Decoder" })
    expect(await h.answer("frames", { seconds: [1], width: 640 })).toMatchObject({ ok: false, error: { code: "render_failed" } })
    h.link.renderFrames.mockResolvedValueOnce({ ok: false, error: "tab_hidden" })
    const hidden = await h.answer("frames", { seconds: [1], width: 640 })
    expect(hidden).toMatchObject({ ok: false, error: { code: "tab_hidden" } })
    expect(hidden?.error?.message).toMatch(/front/)
  })

  it("a frame over the 512 KiB the server takes is refused here, not sent", async () => {
    const h = harness()
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 1, frames: [{ ...frame(1, []), buffer: new Uint8Array(512 * 1024 + 1).buffer }] })
    const reply = await h.answer("frames", { seconds: [1], width: 640, sheet: false })
    expect(reply).toMatchObject({ ok: false, error: { code: "frames_too_large" } })
    expect(reply?.images).toBeUndefined()
  })

  it("frames too large to send in one answer are refused here, not sent", async () => {
    const h = harness()
    const big = new Uint8Array(400 * 1024)
    h.link.renderFrames.mockResolvedValueOnce({ ok: true, revision: 1, frames: Array.from({ length: 12 }, (_, i) => ({ ...frame(i, []), buffer: big.buffer.slice(0) })) })
    expect(await h.answer("frames", { seconds: Array.from({ length: 12 }, (_, i) => i), width: 640, sheet: false })).toMatchObject({ ok: false, error: { code: "frames_too_large" } })
  })
})

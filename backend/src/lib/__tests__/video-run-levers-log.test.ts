import { describe, it, expect } from "vitest"
import { videoGenerationRunNorm, videoGenerationRunNormLog } from "../video-run-levers.js"

/**
 * The workflow log line naming what a generation lane's normalization moved.
 * A Seedance 2.6 run with no picture asks "adaptive" and is moved to 16:9; a
 * node that declares an Edit or an Extend has its ratio settled once its clips
 * are measured, and when the declaration holds the clip's own shape is sent.
 * The line says so instead of naming 16:9 as what that edit runs at. Log only.
 */
describe("videoGenerationRunNormLog", () => {
  const norm = (data: Record<string, unknown>) => videoGenerationRunNorm("seedance-2-6-flash", data, false)

  it("a generation names the move as it is sent", () => {
    const { adjustments } = norm({ aspectRatio: "adaptive", resolution: "720p", duration: 8 })
    expect(adjustments.some((a) => a.field === "aspectRatio" && a.to === "16:9")).toBe(true)
    expect(videoGenerationRunNormLog("seedance-2-6-flash", adjustments, undefined)).toBe('aspectRatio "adaptive" → 16:9')
    expect(videoGenerationRunNormLog("seedance-2-6-flash", adjustments, "reference")).toBe('aspectRatio "adaptive" → 16:9')
  })

  it("a declared edit or extend names the ratio move as applying only if it does not hold", () => {
    const { adjustments } = norm({ aspectRatio: "adaptive", resolution: "720p", duration: 8 })
    expect(videoGenerationRunNormLog("seedance-2-6-flash", adjustments, "edit"))
      .toBe('aspectRatio "adaptive" → 16:9 (unless its edit holds: an edit keeps its clip\'s shape)')
    expect(videoGenerationRunNormLog("seedance-2-6-flash", adjustments, "extend"))
      .toBe('aspectRatio "adaptive" → 16:9 (unless its extend holds: an extend keeps its clip\'s shape)')
  })

  it("other moves are named as before; a model that takes no task type ignores the declaration", () => {
    const moves = [
      { field: "resolution", from: "4k", to: "1080p", reason: "" },
      { field: "aspectRatio", from: "UHD", to: "16:9", reason: "" },
    ] as Parameters<typeof videoGenerationRunNormLog>[1]
    expect(videoGenerationRunNormLog("seedance-2-6-flash", moves.slice(0, 1), "edit")).toBe('resolution "4k" → 1080p')
    expect(videoGenerationRunNormLog("happywan-prime", moves.slice(1), "extend")).toBe('aspectRatio "UHD" → 16:9')
  })
})

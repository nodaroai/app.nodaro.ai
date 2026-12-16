import { expect, it, vi } from "vitest"
import { traceAnalysis, recordAnalysisAttempt } from "../analysis-attempts.js"

const save = vi.fn(async () => {})

it("isolates parallel analyses and preserves unknown charges, validation retries and supplier costs even on failure", async () => {
  await Promise.all(["a", "b", "unrelated"].map(async id => {
    await expect(traceAnalysis(id === "unrelated" ? "other" : "video-analysis", id, save, async () => {
      recordAnalysisAttempt({ modelId: id, lane: "kie" }, "failed", 1, "high")
      await Promise.resolve()
      recordAnalysisAttempt({ modelId: id, lane: "direct-gemini", providerCost: 0.02 }, "invalid", 1)
      recordAnalysisAttempt({ modelId: id, lane: "kie", creditsUsd: 0.03, providerCost: 0.04 }, "ok", 2)
      throw new Error("stop")
    })).rejects.toThrow("stop")
  }))
  expect(save).toHaveBeenCalledTimes(2)
  for (const id of ["a", "b"]) expect(save).toHaveBeenCalledWith(id, [
    expect.objectContaining({ model: id, status: "failed", usd: null, basis: "unknown", effort: "high" }),
    expect.objectContaining({ model: id, status: "invalid", usd: 0.02, basis: "estimated" }),
    expect.objectContaining({ model: id, status: "ok", attempt: 2, usd: 0.03, basis: "reported" }),
  ])
})

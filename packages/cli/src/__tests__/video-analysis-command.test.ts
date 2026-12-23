import { expect, it, vi } from "vitest"
import { videoAnalysisCommand } from "../commands/video-analysis.js"

const llm = vi.hoisted(() => ({
  analyzeVideo: vi.fn(async () => ({ jobId: "analysis" })),
  videoAnalysisPrompts: vi.fn(async () => ({ jobId: "draft" })),
}))
vi.mock("../client.js", () => ({ buildClient: () => ({ llm }), handleError: (err: unknown) => { throw err } }))
vi.mock("../util.js", () => ({ reportQueuedJob: vi.fn() }))
const run = (...args: string[]) => videoAnalysisCommand().parseAsync(args, { from: "user" })

it("defaults to Smart and accepts Lite for a page link", async () => {
  await run("analyze", "file")
  expect(llm.analyzeVideo).toHaveBeenCalledWith({ videoUrl: "file", llmModel: "smart" })
  await run("analyze", "page", "--youtube", "--quality", "lite")
  expect(llm.analyzeVideo).toHaveBeenCalledWith({ youtubeUrl: "page", llmModel: "lite" })
  await run("analyze", "file", "--looks")
  expect(llm.analyzeVideo).toHaveBeenLastCalledWith({ videoUrl: "file", llmModel: "smart", variations: true })
  await run("analyze", "file", "--state-looks")
  expect(llm.analyzeVideo).toHaveBeenLastCalledWith({ videoUrl: "file", llmModel: "smart", variations: true, stateLooks: true })
})

it("passes ordered trims, reference categories, timing and the confirmed price", async () => {
  await run("prompts", "analysis", "--quote-credits", "70", "--range", "0:10", "--range", "15:30",
    "--use-refs", "character", "object", "--target-seconds", "20", "--max-seconds", "10", "--instructions", "Keep dialogue")
  expect(llm.videoAnalysisPrompts).toHaveBeenCalledWith({
    analysisJobId: "analysis", promptQuoteCredits: 70, ranges: [{ startSec: 0, endSec: 10 }, { startSec: 15, endSec: 30 }],
    references: ["character", "object"], targetSeconds: 20, maxSeconds: 10, instructions: "Keep dialogue",
  })
  await run("prompts", "analysis", "--quote-credits", "0")
  expect(llm.videoAnalysisPrompts).toHaveBeenLastCalledWith({ analysisJobId: "analysis", promptQuoteCredits: 0 })
})

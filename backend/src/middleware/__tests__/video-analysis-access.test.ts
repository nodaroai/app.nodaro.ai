import { resolveVideoAnalysisModel } from "@nodaro/shared/llm-models"
import Fastify from "fastify"
import { describe, expect, it, vi } from "vitest"
import { registerVideoAnalysisAccess } from "../video-analysis-access.js"

vi.mock("../../lib/config.js", () => ({ hasCredits: () => true }))
vi.mock("../../lib/availability-viewer.js", () => ({ viewerForUser: async (user: string) => ({ admin: user === "admin" }) }))
vi.mock("../../ee/billing/credits.js", () => ({
  CreditsService: { getBalance: async (id: string) => ({ effectiveTier: id, tier: "pro" }) },
}))

describe("Video Analysis access before probes and reservations", () => {
  const app = Fastify()
  app.addHook("preHandler", async req => { req.userId = req.headers.account as string })
  registerVideoAnalysisAccess(app)
  const url = "/v1/video-analysis"
  const draft = "/v1/llm/structured/jobs"
  const charged = vi.fn()
  for (const route of [url, draft, url + "/prompts"]) {
    app.post(route, { preHandler: async () => { charged() } }, async req => req.body)
  }
  const run = (account: string, llmModel?: unknown, nested = false) => app.inject({
    url: nested ? draft : url, method: "POST", headers: { account },
    payload: { videoUrl: "test", ...(nested ? { videoAnalysis: { llmModel } } : { llmModel }) },
  })
  it.each(["free", "payg", ""])("locks Smart for %s and accepts Lite", async account => {
    charged.mockClear()
    for (const mode of [undefined, "smart"]) {
      for (const nested of [false, true]) expect((await run(account, mode, nested)).statusCode).toBe(account ? 403 : 401)
    }
    expect(charged).not.toHaveBeenCalled()
    expect((await run(account, "lite")).statusCode).toBe(account ? 200 : 401)
  })
  it.each(["basic", "admin"])("defaults to Smart for %s", async account => {
    expect((await run(account)).json().llmModel).toBe("smart")
  })
  it.each(["fast", "pro", "mixed", "mixed-fast", "ultra", "gemini-3.1-pro"])("keeps %s for admins only", async mode => {
    charged.mockClear()
    for (const user of ["basic", "free"]) {
      for (const nested of [true, false]) expect((await run(user, mode, nested)).statusCode).toBe(400)
    }
    expect(charged).not.toHaveBeenCalled()
    expect((await run("admin", mode)).json().llmModel).toBe(resolveVideoAnalysisModel(mode))
  })
  it("does not gate prompt writing or plain drafting", async () => {
    for (const route of [draft, url + "/prompts"]) {
      expect((await app.inject({ url: route, method: "POST", headers: { account: "free" }, payload: { analysisJobId: "old" } })).statusCode).toBe(200)
    }
  })
})

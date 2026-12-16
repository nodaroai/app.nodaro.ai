import { beforeEach, expect, it, vi } from "vitest"
import type { FastifyRequest } from "fastify"
const { rpc, lookup, digest } = vi.hoisted(() => ({ rpc: vi.fn(), lookup: vi.fn(), digest: vi.fn() }))
vi.mock("node:crypto", () => ({ createHash: () => ({ update: () => ({ digest }) }) }))
vi.mock("../../../lib/supabase.js", () => ({ supabase: {
  rpc, from: () => ({ select() { return this }, eq() { return this }, is() { return this }, maybeSingle: lookup }),
} }))
import { analysisOffers, claimAnalysisOffer, checkPromptGrant, promptGrant, promptSource, isSmartCharge } from "../analysis-offers.js"

const source = "77bb34e7-852e-4d7e-b228-29848361314e"
const route = "/v1/llm/structured/jobs"
function request() {
  return { body: {
    origin: "video-analysis", schemaName: "video_prompts", llmModel: "claude-opus-5.5",
    input: JSON.stringify({ analysisId: source, shots: [{}], maxSeconds: 4, totalMs: 8000 }),
    system: "verified writer", jsonSchema: { type: "object", required: ["clips"], properties: {
      clips: { type: "array", items: { type: "object", required: ["endMs", "prompt"],
        properties: { endMs: { type: "integer" }, prompt: { type: "string" } } } },
    } },
  } } as unknown as FastifyRequest
}
beforeEach(() => {
  vi.clearAllMocks()
  lookup.mockResolvedValue({ data: { id: source } })
  digest.mockReturnValue("7934d01ddb7749f8fc4ccb4a925347b8f97520a0a07f09f4be89eefc74afbd4b")
})
it.each([true, false])("marks one verified request regardless of clip count (free %s)", async free => {
  rpc.mockResolvedValue({ data: { freePrompt: free } })
  const req = request()
  expect(await checkPromptGrant(req, route, "user")).toBe(free)
  expect(promptGrant(req)).toEqual({ source, free })
  expect(promptGrant(request())).toBeUndefined()
})
it("does not confer the rate from origin or schema name alone", async () => {
  const req = request()
  lookup.mockResolvedValueOnce({ data: null })
  expect(await checkPromptGrant(req, route, "user")).toBe(false)
  expect(promptGrant(req)).toBeUndefined()
  expect(promptSource({ ...req.body as object, jsonSchema: {} })).toBeUndefined()
  digest.mockReturnValue("different")
  expect(promptSource(req.body)).toBeUndefined()
})
it("excludes other payers and other analysis modes", async () => {
  expect(await analysisOffers("user", { payer: "workspace" } as never)).toBeNull()
  expect(await analysisOffers("user", { payer: "deployment" } as never)).toBeNull()
  expect(rpc).not.toHaveBeenCalled()
  expect(isSmartCharge("video-analysis:smart:5s")).toBe(true)
  expect(isSmartCharge("video-analysis:mixed:60s")).toBe(false)
})
it("uses only the approved amount and never substitutes a paid reservation for a lost free claim", async () => {
  rpc.mockResolvedValueOnce({ data: 100 }).mockResolvedValue({ data: null })
  expect(await claimAnalysisOffer("user","job",299)).toBe(100)
  expect(await claimAnalysisOffer("user","job2",299)).toBe(299)
  await expect(claimAnalysisOffer("user","job3",40,source)).rejects.toThrow()
})
it("never falls through to metered or paid pricing on a failed prompt lookup", async () => {
  lookup.mockResolvedValueOnce({ error: { code: "timeout" } })
  await expect(checkPromptGrant(request(), route, "user")).rejects.toThrow("source analysis")
  rpc.mockResolvedValueOnce({ error: { code: "timeout" } })
  await expect(checkPromptGrant(request(), route, "user")).rejects.toThrow("prompt pricing")
  rpc.mockResolvedValueOnce({ error: { code: "PGRST202" } })
  const req = request()
  expect(await checkPromptGrant(req, route, "user")).toBe(false)
  expect(promptGrant(req)).toEqual({ source, free: false })
})

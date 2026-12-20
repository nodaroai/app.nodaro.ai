import { beforeEach, expect, it, vi } from "vitest"
import type { FastifyRequest } from "fastify"
const { rpc, lookup, digest } = vi.hoisted(() => ({ rpc: vi.fn(), lookup: vi.fn(), digest: vi.fn() }))
vi.mock("node:crypto", () => ({ createHash: () => ({ update: () => ({ digest }) }) }))
vi.mock("../../../lib/supabase.js", () => ({ supabase: {
  rpc, from: () => ({ select() { return this }, eq() { return this }, in() { return this }, is() { return this }, maybeSingle: lookup }),
} }))
import { selectionCredits, writerQuote } from "../../billing/video-prompt-price.js"
import { promptCharge, analysisOffers, claimAnalysisOffer, checkPromptGrant, promptGrant, promptSource, isSmartCharge } from "../analysis-offers.js"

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
it.each([route, "/v1/video-analysis/prompts"].flatMap(path => [true, false].map(litePrompt => ({ path, litePrompt }))))(
  "shares the Lite offer on $path when eligible ($litePrompt)", async ({ path, litePrompt }) => {
  lookup.mockResolvedValueOnce({ data: { id: source, tier: "lite" } })
  rpc.mockResolvedValueOnce({ data: { freePrompt: true, litePrompt } })
  const req = request()
  expect(await checkPromptGrant(req, path, "user")).toBe(litePrompt)
  expect(promptGrant(req)).toEqual({ source, free: litePrompt })
  expect(isSmartCharge("video-analysis:lite:5s")).toBe(false)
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


function pricedRequest(seconds: number, quote?: number) {
  const req = request()
  const input = JSON.stringify({ analysisId: source, totalMs: Math.round(seconds * 1000), durationSec: seconds,
    targetSeconds: 45, maxSeconds: 15, selection: { startSec: 0, endSec: seconds },
    shots: [{ startSec: 0, endSec: seconds, source: { keepFromSec: 0, keepToSec: seconds } }] })
  Object.assign(req.body as object, { input, promptQuoteCredits: quote })
  return req
}

it.each([[25, 70], [52.112, 126], [15, 50], [600, 1220]])("prices %s seconds once independently of the target and clips", async (seconds, cost) => {
  const req = pricedRequest(seconds, cost)
  rpc.mockResolvedValue({ data: { freePrompt: false } })
  await checkPromptGrant(req, route, "user")
  expect(promptCharge(req, route)).toBe(cost)
  expect(writerQuote("video-prompt:" + Math.ceil(seconds) + "s")).toBe(cost)
})

it("adds disconnected intervals before rounding and refuses a forged shorter timeline", () => {
  const data = { totalMs: 2400, durationSec: 2.4, selection: { ranges: [[0, 1.2], [3, 4.2]] },
    shots: [{ startSec: 0, endSec: 1.2, source: { keepFromSec: 0, keepToSec: 1.2 } },
      { startSec: 1.2, endSec: 2.4, source: { keepFromSec: 3, keepToSec: 4.2 } }] }
  expect(selectionCredits(JSON.stringify(data))).toBe(26)
  expect(selectionCredits(JSON.stringify({ ...data, durationSec: 1, totalMs: 1000 }))).toBeUndefined()
  expect(selectionCredits(JSON.stringify({ ...data, selection: { startSec: 0, endSec: 3 } }))).toBeUndefined()
  expect(writerQuote("video-prompt:601s")).toBeUndefined()
  expect(writerQuote("video-prompt:0s")).toBeUndefined()
})

it.each([0, 40, undefined])("blocks a stale paid quote %s without blocking the free claim", async quote => {
  for (const freePrompt of [true, false]) {
    const req = pricedRequest(25, quote)
    rpc.mockResolvedValue({ data: { freePrompt } })
    expect(await checkPromptGrant(req, route, "user")).toBe(freePrompt)
    expect(promptCharge(req, route)).toBe(freePrompt ? 70 : null)
    expect(promptCharge(req, "/v1/llm/structured")).toBeUndefined()
  }
})

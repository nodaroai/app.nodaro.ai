/**
 * A cached Omni character is reused only under the content check's mode it
 * was minted in (decided 2026-12-10): one minted with the check off (its
 * pictures never asked) or in record (sent whatever the answer) never stands
 * in an enforced request. The check itself is stubbed: its own tests are
 * `providers/__tests__/content-check-kie-sends.test.ts`. Every fixture is invented.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { KIE_API_KEY: "test-kie-key", KIE_API_BASE_URL: "https://api.kie.ai", NODE_ENV: "test", EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
vi.mock("../../../lib/queue.js", () => ({ redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() } }))

const check = vi.hoisted(() => ({ mode: "off" as "off" | "record" | "enforce" }))
vi.mock("../../../lib/content-check-send.js", async (orig) => ({
  ...(await orig<typeof import("../../../lib/content-check-send.js")>()),
  kieRequestMode: async () => check.mode,
  kieSendInert: () => true,
}))

import { forgetOmniCharacters, omniCharacterCacheKey, resolveOmniCharacterIds, setOmniCharacterStore, _resetOmniCharacterMemoryForTests, type OmniCharacterStore } from "../omni-character.js"

const created = (id: string) =>
  new Response(JSON.stringify({ code: 200, msg: "success", data: { characterId: id } }), { status: 200, headers: { "Content-Type": "application/json" } })
const ref = { imageUrl: "https://cdn.example/portrait.png", description: "A woman with short silver hair" }
const meta = { modelKey: "gemini-omni-video" }

let fetchMock: ReturnType<typeof vi.fn>
let data: Map<string, string>

beforeEach(() => {
  check.mode = "off"
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  data = new Map()
  const store: OmniCharacterStore = { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), del: async (k) => void data.delete(k) }
  setOmniCharacterStore(store)
  _resetOmniCharacterMemoryForTests()
})
afterEach(() => vi.unstubAllGlobals())

describe("the Omni character cache and the content check's mode", () => {
  it("off, the key is the one it always was; on, each mode is a key of its own", () => {
    expect(omniCharacterCacheKey(ref, undefined, "off")).toBe(omniCharacterCacheKey(ref))
    const keys = new Set((["off", "record", "enforce"] as const).map((m) => omniCharacterCacheKey(ref, undefined, m)))
    expect(keys.size).toBe(3)
  })

  it("a character minted with the check off, or in record, is minted again (and checked) under enforce; then reused", async () => {
    fetchMock.mockResolvedValueOnce(created("minted-off")).mockResolvedValueOnce(created("minted-record")).mockResolvedValueOnce(created("minted-enforce"))
    expect((await resolveOmniCharacterIds([ref], meta)).ids).toEqual(["minted-off"])
    check.mode = "record"
    expect((await resolveOmniCharacterIds([ref], meta)).ids).toEqual(["minted-record"])
    check.mode = "enforce"
    expect(await resolveOmniCharacterIds([ref], meta)).toMatchObject({ ids: ["minted-enforce"], fromCache: [false] })
    expect(await resolveOmniCharacterIds([ref], meta)).toMatchObject({ ids: ["minted-enforce"], fromCache: [true] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    // Back off: the character minted with the check off is the one it reuses.
    check.mode = "off"
    expect((await resolveOmniCharacterIds([ref], meta)).ids).toEqual(["minted-off"])
  })

  it("a rejected id is forgotten under every mode", async () => {
    for (const mode of ["off", "record", "enforce"] as const) data.set(omniCharacterCacheKey(ref, undefined, mode), `id-${mode}`)
    await forgetOmniCharacters([ref], meta.modelKey)
    expect(data.size).toBe(0)
  })
})

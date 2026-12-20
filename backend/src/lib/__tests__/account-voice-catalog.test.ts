/**
 * The voices of the ElevenLabs account the deployment's key belongs to
 * (`lib/account-voice-catalog.ts`): the operator's own cloned, generated and
 * professional voices, listed for the speech picker on a self-hosted install.
 *
 * Gated: only with a key, and only where the key is the operator's own — on by
 * default off the cloud (`ELEVENLABS_ACCOUNT_VOICES=auto`), never on the cloud
 * unless forced on, never anywhere when forced off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const cfg = vi.hoisted(() => ({ key: "operator-key", edition: "community" as string, mode: "auto" as string }))

vi.mock("@/lib/config.js", () => ({
  config: {
    get ELEVENLABS_API_KEY() {
      return cfg.key
    },
    get ELEVENLABS_ACCOUNT_VOICES() {
      return cfg.mode
    },
    ELEVENLABS_BASE_URL: "https://api.elevenlabs.io",
  },
  isCloud: () => cfg.edition === "cloud",
}))

let fetchMock: ReturnType<typeof vi.fn>

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as unknown as Response
}

function rawVoice(id: string, extra: Record<string, unknown> = {}) {
  return {
    voice_id: id,
    name: `Voice ${id}`,
    preview_url: `https://storage.example/${id}.mp3`,
    category: "cloned",
    labels: { gender: "female", accent: "american", age: "young", description: "warm" },
    ...extra,
  }
}

async function load() {
  return import("../account-voice-catalog.js")
}

beforeEach(() => {
  vi.resetModules()
  cfg.key = "operator-key"
  cfg.edition = "community"
  cfg.mode = "auto"
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("accountVoicesEnabled", () => {
  it("is on by default for a self-hosted install with a key (community and business)", async () => {
    const { accountVoicesEnabled } = await load()
    expect(accountVoicesEnabled()).toBe(true)
    cfg.edition = "business"
    expect(accountVoicesEnabled()).toBe(true)
  })

  it("is off without a key", async () => {
    cfg.key = ""
    const { accountVoicesEnabled } = await load()
    expect(accountVoicesEnabled()).toBe(false)
  })

  it("is off by default on the cloud: the key is the platform's, not the user's", async () => {
    cfg.edition = "cloud"
    const { accountVoicesEnabled } = await load()
    expect(accountVoicesEnabled()).toBe(false)
  })

  it("`on` forces it on the cloud too, `off` turns it off everywhere", async () => {
    const { accountVoicesEnabled } = await load()
    cfg.edition = "cloud"
    cfg.mode = "on"
    expect(accountVoicesEnabled()).toBe(true)
    cfg.edition = "community"
    cfg.mode = "off"
    expect(accountVoicesEnabled()).toBe(false)
  })

  it("`on` without a key is still off: there is no account to list", async () => {
    cfg.mode = "on"
    cfg.key = ""
    const { accountVoicesEnabled } = await load()
    expect(accountVoicesEnabled()).toBe(false)
  })
})

describe("getAccountVoices", () => {
  it("lists nothing and asks nothing when disabled", async () => {
    cfg.edition = "cloud"
    const { getAccountVoices } = await load()
    expect(await getAccountVoices()).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reads the account's voices with the key and maps their labels; premade voices are left out", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        voices: [
          rawVoice("clone1"),
          rawVoice("gen1", { category: "generated", labels: { gender: "male" }, description: "a designed voice" }),
          rawVoice("premade1", { category: "premade" }),
          rawVoice("pro1", { category: "professional", preview_url: null, labels: undefined }),
        ],
        has_more: false,
      }),
    )
    const { getAccountVoices } = await load()
    const voices = await getAccountVoices()

    const url = new URL(String(fetchMock.mock.calls[0]?.[0]))
    expect(url.origin + url.pathname).toBe("https://api.elevenlabs.io/v2/voices")
    expect(url.searchParams.get("page_size")).toBe("100")
    expect(url.searchParams.get("category")).toBeNull()
    const headers = (fetchMock.mock.calls[0]?.[1] as RequestInit).headers as Record<string, string>
    expect(headers["xi-api-key"]).toBe("operator-key")

    expect(voices).toEqual([
      { voice_id: "clone1", name: "Voice clone1", preview_url: "https://storage.example/clone1.mp3", gender: "female", accent: "american", age: "young", description: "warm", use_case: "", category: "cloned" },
      { voice_id: "gen1", name: "Voice gen1", preview_url: "https://storage.example/gen1.mp3", gender: "male", accent: "", age: "", description: "a designed voice", use_case: "", category: "generated" },
      { voice_id: "pro1", name: "Voice pro1", preview_url: "", gender: "", accent: "", age: "", description: "", use_case: "", category: "professional" },
    ])
  })

  it("follows the next page token while there are more pages", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ voices: [rawVoice("a")], has_more: true, next_page_token: "tok-2" }))
      .mockResolvedValueOnce(jsonResponse({ voices: [rawVoice("b")], has_more: false }))
    const { getAccountVoices } = await load()
    const voices = await getAccountVoices()
    expect(voices.map((v) => v.voice_id)).toEqual(["a", "b"])
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.get("next_page_token")).toBe("tok-2")
  })

  it("stops after a bounded number of pages", async () => {
    let n = 0
    fetchMock.mockImplementation(async () => {
      n++
      return jsonResponse({ voices: [rawVoice(`v${n}`)], has_more: true, next_page_token: `t${n}` })
    })
    const { getAccountVoices, ACCOUNT_VOICES_MAX_PAGES } = await load()
    const voices = await getAccountVoices()
    expect(fetchMock).toHaveBeenCalledTimes(ACCOUNT_VOICES_MAX_PAGES)
    expect(voices).toHaveLength(ACCOUNT_VOICES_MAX_PAGES)
  })

  it("is cached: a second read asks nothing; concurrent reads share one request", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ voices: [rawVoice("a")], has_more: false }))
    const { getAccountVoices } = await load()
    const [x, y] = await Promise.all([getAccountVoices(), getAccountVoices()])
    expect(x).toEqual(y)
    await getAccountVoices()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("a different key is a different account: it is read again", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ voices: [rawVoice("a")], has_more: false }))
      .mockResolvedValueOnce(jsonResponse({ voices: [rawVoice("b")], has_more: false }))
    const { getAccountVoices } = await load()
    expect((await getAccountVoices()).map((v) => v.voice_id)).toEqual(["a"])
    cfg.key = "another-key"
    expect((await getAccountVoices()).map((v) => v.voice_id)).toEqual(["b"])
  })

  it("a failed read lists nothing and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, false, 401))
      .mockResolvedValueOnce(jsonResponse({ voices: [rawVoice("a")], has_more: false }))
    const { getAccountVoices } = await load()
    expect(await getAccountVoices()).toEqual([])
    expect((await getAccountVoices()).map((v) => v.voice_id)).toEqual(["a"])
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

// ---------------------------------------------------------------------------
// Characterization tests for the voice CATALOG routes:
//   GET /v1/voices          — full premade catalog (single upstream page of 100)
//   GET /v1/voices/library  — paginated shared/community voices
//
// These lock the wire contract the platform voice picker AND the VCP client
// consume, especially the paged form of /v1/voices/library (page / page_size /
// hasMore) and its no-param defaults. The route is a thin passthrough to
// ElevenLabs, so we mock global fetch and assert on the outgoing URL.
//
// The route module holds module-level caches (premade 6h TTL; shared 5-min TTL),
// so each test re-imports it via vi.resetModules() to start from a cold cache.
// The ElevenLabs key is read live from a getter backed by `cfgState`, so a test
// can flip it to "" to exercise the no-key branch.
// ---------------------------------------------------------------------------

// `business` gates the B4c voice-gender surface profile: surface-profile.ts's
// surfaceGateOpen() calls isBusiness()/isCloud() (imported from this same
// config module), reached now that /v1/voices filters by allowedGenders.
// Default false → the surface profile is the stock default (unrestricted), so
// every pre-existing test is byte-identical; a filter test flips it to true.
const cfgState = { key: "test-eleven-key" as string, business: false, cloud: false, accountVoices: "auto" as string }

vi.mock("@/lib/config.js", () => ({
  config: {
    get ELEVENLABS_API_KEY() {
      return cfgState.key
    },
    // The route builds its URLs from ELEVENLABS_BASE_URL; without it the
    // fetches under test are issued against "undefined/v2/voices".
    ELEVENLABS_BASE_URL: "https://api.elevenlabs.io",
    get ELEVENLABS_ACCOUNT_VOICES() {
      return cfgState.accountVoices
    },
  },
  isBusiness: () => cfgState.business,
  isCloud: () => cfgState.cloud,
}))

// The premade path registers a voice-id→name lookup as a side effect; stub it.
vi.mock("@/providers/kie/audio.js", () => ({
  registerVoiceLookup: vi.fn(),
}))

// The library listing records each served voice's gender for the voice lock
// (lib/library-voice-genders.ts) in Redis — an in-memory stand-in here.
const redisStore = vi.hoisted(() => ({ map: new Map<string, string>(), failNext: false }))
vi.mock("@/lib/queue-connection.js", () => ({
  redis: {
    get: vi.fn(async (key: string) => redisStore.map.get(key) ?? null),
    pipeline: vi.fn(() => {
      const ops: Array<[string, string]> = []
      const p = {
        set(key: string, value: string) {
          ops.push([key, value])
          return p
        },
        async exec() {
          if (redisStore.failNext) {
            redisStore.failNext = false
            throw new Error("redis down")
          }
          for (const [key, value] of ops) redisStore.map.set(key, value)
          return []
        },
      }
      return p
    }),
  },
}))

let app: FastifyInstance
let fetchMock: ReturnType<typeof vi.fn>

/** Build a Response-like object matching what the route reads (`ok`, `status`, `json`). */
function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response
}

/** Return the URL string of the Nth fetch call. */
function fetchUrl(n = 0): string {
  return String(fetchMock.mock.calls[n]?.[0] ?? "")
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.resetModules()
  cfgState.key = "test-eleven-key"
  cfgState.cloud = false
  cfgState.accountVoices = "auto"
  redisStore.map.clear()
  redisStore.failNext = false
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)

  const { voicesRoutes } = await import("../voices.js")
  app = Fastify({ logger: false })
  await app.register(async (instance) => {
    await voicesRoutes(instance)
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  vi.unstubAllGlobals()
})

// ═══════════════════════════════════════════════════════════════════════════
// GET /v1/voices — full premade catalog
// ═══════════════════════════════════════════════════════════════════════════

describe("GET /v1/voices", () => {
  it("returns the full premade list and maps ElevenLabs labels", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        voices: [
          {
            voice_id: "v-1",
            name: "Aria",
            preview_url: "https://cdn/aria.mp3",
            labels: { gender: "female", accent: "American", age: "young" },
            category: "premade",
          },
          {
            voice_id: "v-2",
            name: "Bill",
            preview_url: "https://cdn/bill.mp3",
            labels: { gender: "male", accent: "American", age: "old" },
            category: "premade",
          },
        ],
      }),
    )

    const res = await app.inject({ method: "GET", url: "/v1/voices" })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { voices: Array<Record<string, string>> }
    expect(body.voices).toHaveLength(2)
    expect(body.voices[0]).toMatchObject({ voice_id: "v-1", name: "Aria", gender: "female", accent: "American", age: "young" })
    // Upstream call fetches a single page of up to 100 premade voices.
    expect(fetchUrl()).toContain("category=premade")
    expect(fetchUrl()).toContain("page_size=100")
  })

  it("falls back to the static catalog (no fetch) when the API key is absent — and SAYS so (#647)", async () => {
    cfgState.key = ""
    const res = await app.inject({ method: "GET", url: "/v1/voices" })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { voices: unknown[]; keyMissing?: boolean; hint?: string }
    expect(body.voices.length).toBeGreaterThan(0) // static FALLBACK_VOICES — still usable for TTS via the connection
    expect(fetchMock).not.toHaveBeenCalled()
    // The honest half: the response admits the list is the keyless fallback,
    // with the shared phrasing (names the key, points at the keys screen, and
    // — on an install that is NOT connected — offers nodaro.ai as the other
    // way to generate; #863).
    expect(body.keyMissing).toBe(true)
    expect(body.hint).toContain("ELEVENLABS_API_KEY")
    expect(body.hint).toContain("Integrations → Model providers")
    expect(body.hint).toContain("connect nodaro.ai")
    expect(body.hint!.length).toBeLessThanOrEqual(200)
    // A cached "key missing" notice must not survive the key being added.
    expect(res.headers["cache-control"]).toBe("no-store")
  })

  it("an install already connected to nodaro.ai is not told to connect again (#863)", async () => {
    cfgState.key = ""
    // Same module generation as the route (vi.resetModules ran in beforeEach),
    // so this is the cache the route's hint reads.
    const { rememberNodaroConnected, _resetNodaroConnectedCacheForTests } = await import("@/lib/nodaro-connect-cache.js")
    try {
      rememberNodaroConnected(true)
      const res = await app.inject({ method: "GET", url: "/v1/voices" })
      const body = res.json() as { keyMissing?: boolean; hint?: string }
      expect(body.keyMissing).toBe(true)
      expect(body.hint).toContain("nodaro.ai connection")
      expect(body.hint).not.toContain("connect nodaro.ai")
      expect(body.hint).toContain("ELEVENLABS_API_KEY")
      expect(body.hint).toContain("Integrations → Model providers")
      expect(body.hint!.length).toBeLessThanOrEqual(200)

      // A known-disconnected install gets the offer, same as an unknown one.
      rememberNodaroConnected(false)
      const again = (await app.inject({ method: "GET", url: "/v1/voices" })).json() as { hint?: string }
      expect(again.hint).toContain("connect nodaro.ai")
      expect(again.hint).not.toContain("nodaro.ai connection")
    } finally {
      _resetNodaroConnectedCacheForTests()
    }
  })

  it("the keyless fallback can be auditioned: every current premade voice ships a public preview + description (#862)", async () => {
    cfgState.key = ""
    const res = await app.inject({ method: "GET", url: "/v1/voices" })
    const body = res.json() as { voices: Array<{ voice_id: string; name: string; preview_url: string; description: string }> }
    // Every entry describes itself — a label-less row is the "picker is just
    // poor" impression all over again.
    expect(body.voices.filter((v) => !v.description).map((v) => v.name)).toEqual([])
    // ElevenLabs retired these three from its catalog — nothing public to
    // play. Kept in the list only because stored node data names them. A new
    // preview-less entry must be a deliberate addition here, never an accident.
    const RETIRED_UPSTREAM = new Set(["Aria", "Charlotte", "Rachel"])
    const { resolveDirectVoiceId } = await import("@/providers/elevenlabs/direct-tts.js")
    for (const v of body.voices) {
      if (RETIRED_UPSTREAM.has(v.name)) continue
      // Public CDN objects, not the keyed /previews/audio endpoint (those URLs
      // carry a payload token) — and each one is THIS voice's object, keyed by
      // its ElevenLabs UUID, so a copy-paste swap cannot pass.
      expect(v.preview_url).toMatch(/^https:\/\/storage\.googleapis\.com\/eleven-public-prod\/premade\/voices\//)
      expect(v.preview_url).toContain(`/voices/${resolveDirectVoiceId(v.voice_id)}/`)
    }
    expect(body.voices.filter((v) => RETIRED_UPSTREAM.has(v.name)).every((v) => v.preview_url === "")).toBe(true)
    expect(body.voices.filter((v) => RETIRED_UPSTREAM.has(v.name))).toHaveLength(RETIRED_UPSTREAM.size)
  })

  it("does NOT carry the keyless marker when a key is configured", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [] }))
    const res = await app.inject({ method: "GET", url: "/v1/voices" })
    const body = res.json() as { keyMissing?: boolean; hint?: string }
    expect(body.keyMissing).toBeUndefined()
    expect(body.hint).toBeUndefined()
  })

  it("under a lock that allows neutral, still lists no premade voice whose gender is not labelled (B4c)", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male", "neutral"] } })
    fetchMock.mockResolvedValueOnce(jsonResponse({
      voices: [
        { voice_id: "a", name: "Adam", preview_url: "", labels: { gender: "male" } },
        { voice_id: "r", name: "River", preview_url: "", labels: { gender: "neutral" } },
        { voice_id: "x", name: "No label", preview_url: "" },
      ],
    }))
    try {
      const res = await app.inject({ method: "GET", url: "/v1/voices" })
      expect((res.json() as { voices: Array<{ name: string }> }).voices.map((v) => v.name)).toEqual(["Adam", "River"])
    } finally {
      delete process.env.NODARO_SURFACE_PROFILE
      cfgState.business = false
    }
  })

  it("filters the catalog to the surface profile's allowed voice genders (B4c)", async () => {
    // Business edition + a male-only lock → the premade catalog drops every
    // non-male voice. Keyless path so the FALLBACK_VOICES catalog is served
    // deterministically. Surface module is fresh per test (vi.resetModules),
    // so setting the env before the request is enough.
    cfgState.key = ""
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male"] } })
    try {
      const res = await app.inject({ method: "GET", url: "/v1/voices" })
      expect(res.statusCode).toBe(200)
      const body = res.json() as { voices: Array<{ name: string; gender: string }> }
      expect(body.voices.length).toBeGreaterThan(0)
      expect(body.voices.every((v) => v.gender === "male")).toBe(true)
      expect(body.voices.some((v) => v.name === "Rachel")).toBe(false)
    } finally {
      delete process.env.NODARO_SURFACE_PROFILE
    }
  })
})

describe("GET /v1/voices?model= — a named-voice model's own voices (decided 2026-11-12)", () => {
  it("a Gemini 3.8 model answers its 70 voices, each grouped by use, with no ElevenLabs call", async () => {
    const res = await app.inject({ method: "GET", url: "/v1/voices?model=gemini-3-8-flash-lite-tts" })
    expect(res.statusCode).toBe(200)
    const voices = (res.json() as { voices: Array<Record<string, string>> }).voices
    expect(voices).toHaveLength(70)
    expect(voices.find((v) => v.voice_id === "Fola")).toEqual({
      voice_id: "Fola", name: "Fola", preview_url: "", gender: "", accent: "", age: "", description: "", use_case: "call-center", category: "premade",
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("a Gemini 3.1 / 2.5 model answers its 30 voices, ungrouped", async () => {
    const voices = ((await app.inject({ method: "GET", url: "/v1/voices?model=gemini-2-5-pro-tts" })).json() as { voices: Array<{ voice_id: string; use_case: string }> }).voices
    expect(voices).toHaveLength(30)
    expect(voices.every((v) => v.use_case === "")).toBe(true)
    expect(voices.some((v) => v.voice_id === "Kore")).toBe(true)
  })

  it("an ElevenLabs model (or an unknown one) answers the premade list as before", async () => {
    cfgState.key = ""
    const plain = (await app.inject({ method: "GET", url: "/v1/voices" })).json() as { voices: unknown[] }
    const withModel = (await app.inject({ method: "GET", url: "/v1/voices?model=elevenlabs-v4" })).json() as { voices: unknown[] }
    const unknown = (await app.inject({ method: "GET", url: "/v1/voices?model=not-a-model" })).json() as { voices: unknown[] }
    expect(withModel.voices).toEqual(plain.voices)
    expect(unknown.voices).toEqual(plain.voices)
  })

  it("a deployment with a voice lock lists none of them: no Gemini voice has a known gender", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male", "female", "neutral"] } })
    try {
      const res = await app.inject({ method: "GET", url: "/v1/voices?model=gemini-3-8-flash-tts" })
      expect((res.json() as { voices: unknown[] }).voices).toEqual([])
    } finally {
      delete process.env.NODARO_SURFACE_PROFILE
      cfgState.business = false
    }
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// GET /v1/voices/library — paginated shared voices
// ═══════════════════════════════════════════════════════════════════════════

describe("GET /v1/voices/library", () => {
  it("no-param request defaults to page=0 & page_size=30 and returns { voices, hasMore }", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        voices: [{ voice_id: "lib-1", name: "Nova", preview_url: "", gender: "female" }],
        has_more: true,
      }),
    )

    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { voices: Array<Record<string, unknown>>; hasMore: boolean }

    // Backward-compat: no-param behavior — defaults baked into the upstream call.
    expect(fetchUrl()).toContain("page=0")
    expect(fetchUrl()).toContain("page_size=30")

    expect(body.hasMore).toBe(true)
    expect(body.voices).toHaveLength(1)
    expect(body.voices[0]).toMatchObject({ voice_id: "lib-1", name: "Nova" })
  })

  it("passes page and page_size straight through to ElevenLabs", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [], has_more: false }))

    await app.inject({ method: "GET", url: "/v1/voices/library?page=2&page_size=50" })
    expect(fetchUrl()).toContain("page=2")
    expect(fetchUrl()).toContain("page_size=50")
  })

  it("clamps page_size above 100 down to 100", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [], has_more: false }))

    await app.inject({ method: "GET", url: "/v1/voices/library?page=1&page_size=999" })
    expect(fetchUrl()).toContain("page_size=100")
    expect(fetchUrl()).not.toContain("page_size=999")
  })

  it("clamps a negative page_size up to the floor of 1", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [], has_more: false }))

    await app.inject({ method: "GET", url: "/v1/voices/library?page_size=-5" })
    expect(fetchUrl()).toContain("page_size=1")
  })

  it("treats page_size=0 as unset and falls back to the default 30", async () => {
    // Quirk worth locking: `parseInt('0') || 30` collapses 0 to the default,
    // so page_size=0 does NOT reach the Math.max(1, …) floor.
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [], has_more: false }))

    await app.inject({ method: "GET", url: "/v1/voices/library?page_size=0" })
    expect(fetchUrl()).toContain("page_size=30")
  })

  it("forwards the search + filter params for server-side filtering", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ voices: [], has_more: false }))

    await app.inject({
      method: "GET",
      url: "/v1/voices/library?search=warm%20narrator&gender=female&accent=british",
    })
    const url = fetchUrl()
    expect(url).toContain("search=warm")
    expect(url).toContain("gender=female")
    expect(url).toContain("accent=british")
  })

  it("maps upstream has_more:false to hasMore:false (last page)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ voices: [{ voice_id: "lib-9", name: "Last" }], has_more: false }),
    )

    const res = await app.inject({ method: "GET", url: "/v1/voices/library?page=3" })
    const body = res.json() as { hasMore: boolean }
    expect(body.hasMore).toBe(false)
  })

  it("returns an empty page when the API key is absent — and SAYS so (#647)", async () => {
    cfgState.key = ""
    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })
    expect(res.statusCode).toBe(200)
    const body = res.json() as { voices: unknown[]; hasMore: boolean; keyMissing?: boolean; hint?: string }
    expect(body.voices).toEqual([])
    expect(body.hasMore).toBe(false)
    expect(body.keyMissing).toBe(true)
    expect(body.hint).toContain("ELEVENLABS_API_KEY")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("returns an empty page (not a 500) when ElevenLabs errors", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({}, false, 502))
    const res = await app.inject({ method: "GET", url: "/v1/voices/library?page=7" })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ voices: [], hasMore: false })
  })
})

// ═══════════════════════════════════════════════════════════════════════════
// GET /v1/voices/library — the recommendation never names a denied model
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// GET /v1/voices/account — the voices of the key's own ElevenLabs account
// ═══════════════════════════════════════════════════════════════════════════

describe("GET /v1/voices/account", () => {
  const ACCOUNT = {
    voices: [
      { voice_id: "MyClone0000000000001", name: "My clone", preview_url: "https://storage.example/c.mp3", category: "cloned", labels: { gender: "male" } },
      { voice_id: "MyDesign000000000001", name: "My design", preview_url: "", category: "generated", labels: { gender: "female" } },
      { voice_id: "MyUnlabelled00000001", name: "Unlabelled", preview_url: "", category: "professional" },
      { voice_id: "Premade0000000000001", name: "Rachel", preview_url: "", category: "premade", labels: { gender: "female" } },
    ],
    has_more: false,
  }

  afterEach(() => {
    delete process.env.NODARO_SURFACE_PROFILE
    cfgState.business = false
  })

  it("lists the account's own voices (never its premade ones) on a self-hosted install with a key", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(ACCOUNT))
    const res = await app.inject({ method: "GET", url: "/v1/voices/account" })
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toMatch(/^private/)
    const body = res.json() as { enabled: boolean; voices: Array<{ voice_id: string }> }
    expect(body.enabled).toBe(true)
    expect(body.voices.map((v) => v.voice_id)).toEqual(["MyClone0000000000001", "MyDesign000000000001", "MyUnlabelled00000001"])
    expect(fetchUrl()).toContain("/v2/voices?")
  })

  it("on the cloud lists nothing and asks ElevenLabs nothing: the key is the platform's", async () => {
    cfgState.cloud = true
    const res = await app.inject({ method: "GET", url: "/v1/voices/account" })
    expect(res.json()).toEqual({ enabled: false, voices: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("without a key lists nothing and asks nothing", async () => {
    cfgState.key = ""
    const res = await app.inject({ method: "GET", url: "/v1/voices/account" })
    expect(res.json()).toEqual({ enabled: false, voices: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("ELEVENLABS_ACCOUNT_VOICES=off turns it off on a self-hosted install", async () => {
    cfgState.accountVoices = "off"
    const res = await app.inject({ method: "GET", url: "/v1/voices/account" })
    expect(res.json()).toEqual({ enabled: false, voices: [] })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("under a voice lock lists only voices of an allowed, labelled gender (B4c)", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male"] } })
    fetchMock.mockResolvedValueOnce(jsonResponse(ACCOUNT))
    const res = await app.inject({ method: "GET", url: "/v1/voices/account" })
    expect((res.json() as { voices: Array<{ name: string }> }).voices.map((v) => v.name)).toEqual(["My clone"])
  })
})

describe("GET /v1/voices/library — the voice lock (B4c)", () => {
  const PAGE = {
    voices: [
      { voice_id: "LibMale00000000000001", name: "Him", gender: "male" },
      { voice_id: "LibFemale000000000001", name: "Her", gender: "female" },
      { voice_id: "LibUnlabelled00000001", name: "Nobody knows" },
    ],
    has_more: false,
  }

  afterEach(() => {
    delete process.env.NODARO_SURFACE_PROFILE
    cfgState.business = false
  })

  function maleOnly() {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ voice: { allowedGenders: ["male"] } })
  }

  it("records the gender the library states for every served voice, before the filter, and lists only allowed ones", async () => {
    maleOnly()
    fetchMock.mockResolvedValueOnce(jsonResponse(PAGE))

    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { voices: Array<{ voice_id: string }> }).voices.map((v) => v.voice_id)).toEqual(["LibMale00000000000001"])
    expect(Object.fromEntries(redisStore.map)).toEqual({
      "voice-gender:library:LibMale00000000000001": "male",
      "voice-gender:library:LibFemale000000000001": "female",
    })
  })

  it("never fails the listing over a record it could not write (the voice is then unknown, and refused)", async () => {
    maleOnly()
    redisStore.failNext = true
    fetchMock.mockResolvedValueOnce(jsonResponse(PAGE))

    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })

    expect(res.statusCode).toBe(200)
    expect((res.json() as { voices: Array<{ voice_id: string }> }).voices.map((v) => v.voice_id)).toEqual(["LibMale00000000000001"])
  })

  it("records nothing and filters nothing when no lock is set", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(PAGE))

    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })

    expect((res.json() as { voices: unknown[] }).voices).toHaveLength(3)
    expect(redisStore.map.size).toBe(0)
  })
})

describe("GET /v1/voices/library — each voice's tone and languages", () => {
  it("carries the library's descriptive, primary language + locale, and every verified language code (primary first)", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        voices: [
          {
            voice_id: "lib-1",
            name: "Nova",
            descriptive: "cute",
            language: "en",
            locale: "en-US",
            verified_languages: [
              { language: "es", model_id: "eleven_v4" },
              { language: "en", model_id: "eleven_v4" },
              { language: "es", model_id: "eleven_v3" },
            ],
          },
          { voice_id: "lib-2", name: "Bare" },
        ],
        has_more: false,
      }),
    )

    const res = await app.inject({ method: "GET", url: "/v1/voices/library" })
    const voices = (res.json() as { voices: Array<Record<string, unknown>> }).voices
    expect(voices[0]).toMatchObject({ voice_id: "lib-1", descriptive: "cute", language: "en", locale: "en-US", verifiedLanguages: ["en", "es"] })
    // A voice the library leaves unlabelled: empty strings, never null or missing — like every other field.
    expect(voices[1]).toMatchObject({ voice_id: "lib-2", descriptive: "", language: "", locale: "", verifiedLanguages: [] })
  })
})

describe("GET /v1/voices/library — model availability", () => {
  type LibVoice = { voice_id: string; recommendedProvider?: string; verifiedProviders?: string[] }

  /** One upstream page with a voice per verified-model list. */
  function libraryPage(...modelLists: string[][]) {
    return jsonResponse({
      voices: modelLists.map((ids, i) => ({
        voice_id: `lib-${i}`,
        name: `Voice ${i}`,
        verified_languages: ids.map((model_id) => ({ model_id })),
      })),
      has_more: false,
    })
  }

  async function fetchLibrary(url = "/v1/voices/library"): Promise<LibVoice[]> {
    const res = await app.inject({ method: "GET", url })
    expect(res.statusCode).toBe(200)
    return (res.json() as { voices: LibVoice[] }).voices
  }

  afterEach(async () => {
    delete process.env.NODARO_SURFACE_PROFILE
    cfgState.business = false
    const { __resetAvailabilityOverridesForTests } = await import("@/lib/availability-override.js")
    __resetAvailabilityOverridesForTests()
  })

  it("a deployment that denies nothing recommends v4 first", async () => {
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4", "eleven_v3", "eleven_turbo_v2_5"]))
    const [voice] = await fetchLibrary()
    expect(voice.recommendedProvider).toBe("elevenlabs-v4")
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v4", "elevenlabs-v3", "elevenlabs-turbo"])
  })

  it("a voice verified only for eleven_v4_turbo is verified for v4 Turbo — never for Turbo v2.5 — and recommended on it", async () => {
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4_turbo"]))
    const [voice] = await fetchLibrary()
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v4-turbo"])
    expect(voice.recommendedProvider).toBe("elevenlabs-v4-turbo")
  })

  it("the verified order is v4, v3, v4 Turbo, Turbo v2.5, Multilingual v2 — v4 Turbo after v3, so the recommendation never drifts onto it", async () => {
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_multilingual_v2", "eleven_turbo_v2_5", "eleven_v4_turbo", "eleven_v3", "eleven_v4"]))
    const [voice] = await fetchLibrary()
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v4", "elevenlabs-v3", "elevenlabs-v4-turbo", "elevenlabs-turbo", "elevenlabs-multilingual"])
    expect(voice.recommendedProvider).toBe("elevenlabs-v4")
  })

  it("a deployment that denies v4 Turbo drops it and keeps the rest in order", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { deny: ["elevenlabs-v4-turbo"] } })
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4_turbo", "eleven_v3"]))
    const [voice] = await fetchLibrary()
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v3"])
    expect(voice.recommendedProvider).toBe("elevenlabs-v3")
  })

  it("a deployment that denies v4 recommends v3, and the rest keep their order", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { deny: ["elevenlabs-v4"] } })
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4", "eleven_v3", "eleven_turbo_v2_5"]))
    const [voice] = await fetchLibrary()
    expect(voice.recommendedProvider).toBe("elevenlabs-v3")
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v3", "elevenlabs-turbo"])
  })

  it("a models allow-list written before v4 existed denies v4 by omission", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({
      models: { allow: ["elevenlabs-v3", "elevenlabs-turbo", "elevenlabs-multilingual"] },
    })
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4", "eleven_v3"]))
    const [voice] = await fetchLibrary()
    expect(voice.recommendedProvider).toBe("elevenlabs-v3")
    expect(voice.verifiedProviders).toEqual(["elevenlabs-v3"])
  })

  it("a voice verified only for denied models carries no recommendation — the same shape as a voice verified for none", async () => {
    cfgState.business = true
    process.env.NODARO_SURFACE_PROFILE = JSON.stringify({ models: { deny: ["elevenlabs-v4"] } })
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4"], ["eleven_english_sts_v2"]))
    const [onlyDenied, verifiedForNone] = await fetchLibrary()
    expect(onlyDenied).not.toHaveProperty("recommendedProvider")
    expect(onlyDenied).not.toHaveProperty("verifiedProviders")
    expect(Object.keys(onlyDenied).sort()).toEqual(Object.keys(verifiedForNone).sort())
  })

  it("an admin availability change reaches a page already in the 5-minute cache", async () => {
    fetchMock.mockResolvedValueOnce(libraryPage(["eleven_v4", "eleven_v3"]))
    const [before] = await fetchLibrary("/v1/voices/library?search=cached")
    expect(before.recommendedProvider).toBe("elevenlabs-v4")

    // An admin saves an override that withholds v4 (same module generation as the route).
    const { __resetAvailabilityOverridesForTests } = await import("@/lib/availability-override.js")
    __resetAvailabilityOverridesForTests({ models: new Set(["elevenlabs-v3", "elevenlabs-turbo"]) })

    const [after] = await fetchLibrary("/v1/voices/library?search=cached")
    expect(fetchMock).toHaveBeenCalledTimes(1) // served from the cache
    expect(after.recommendedProvider).toBe("elevenlabs-v3")
    expect(after.verifiedProviders).toEqual(["elevenlabs-v3"])
  })
})

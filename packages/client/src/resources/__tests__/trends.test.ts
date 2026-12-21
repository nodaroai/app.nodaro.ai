import { describe, expect, expectTypeOf, it, vi } from "vitest"
import {
  createClient,
  StaticTokenAuth,
  TrendsResource,
  type TrendCard,
  type TrendDetail,
  type TrendOriginal,
  type TrendRun,
  type TrendRunRequest,
  type TrendRunUnchanged,
  type TrendSlotKind,
  type VideoRemakeFullQualityRefusalCode,
  type VideoRemakeJobOutput,
  type VideoRemakeUnchanged,
} from "../../index.js"
import * as trendsEntry from "../../entries/trends.js"

function mockOk<T>(body: T, status = 200) {
  return Promise.resolve({ ok: true, status, json: async () => body } as unknown as Response)
}

function mockNoContent() {
  return Promise.resolve({
    ok: true,
    status: 204,
    json: async () => {
      throw new Error("204 has no body")
    },
  } as unknown as Response)
}

function make(fetchMock: ReturnType<typeof vi.fn>) {
  return createClient({
    baseUrl: "https://api.example.com",
    auth: new StaticTokenAuth("t"),
    fetch: fetchMock as unknown as typeof fetch,
  })
}

function call(fetchMock: ReturnType<typeof vi.fn>, i = 0) {
  const url = new URL(fetchMock.mock.calls[i][0] as string)
  const init = fetchMock.mock.calls[i][1] as { method: string; body?: string; headers: Record<string, string> }
  return { url, init }
}

const card: TrendCard = {
  id: "t-1",
  slug: "dance-off",
  name: "Dance off",
  description: "Two people dance",
  tags: ["dance"],
  badges: ["trending"],
  cover: { videoUrl: "https://cdn.example.com/ex1.mp4", posterUrl: "https://cdn.example.com/ex1.jpg", width: 720, height: 1280 },
  original: { videoUrl: "https://cdn.example.com/original.mp4", posterUrl: "https://cdn.example.com/original.png", width: 720, height: 1280 },
  examples: [
    { videoUrl: "https://cdn.example.com/ex1.mp4", posterUrl: "https://cdn.example.com/ex1.jpg", width: 720, height: 1280 },
    { videoUrl: "https://cdn.example.com/ex2.mp4", width: 1280, height: 720 },
  ],
  needs: { person: 2, location: 1, product: 0, pet: 0 },
  durationSec: 12,
  isFavorite: false,
}

const original: TrendOriginal = {
  videoUrl: "https://cdn.example.com/original.mp4",
  posterUrl: "https://cdn.example.com/original.png",
  width: 720,
  height: 1280,
  durationSec: 12.04,
  previewStartSec: 0,
}

const detail: TrendDetail = {
  ...card,
  version: 3,
  previewSec: 4,
  engine: "nodaro-prism",
  engineName: "Nodaro Prism",
  resolutions: ["480p", "720p", "1080p"],
  original,
  slots: [
    { key: "lead", label: "Lead", kind: "person", required: true, hint: "A clear face", hintImageUrl: "https://cdn.example.com/hint.png", chips: ["outfit", "hair"], defaults: { outfit: "original" } },
    { key: "place", label: "Place", kind: "location", required: false, defaultImages: ["https://cdn.example.com/place-as-in-clip.png"], emptyFill: "default", chips: [] },
  ],
  examples: [
    { videoUrl: "https://cdn.example.com/ex1.mp4", width: 720, height: 1280, slots: { lead: ["https://cdn.example.com/a.png"] } },
  ],
}

const request: TrendRunRequest = {
  slots: {
    lead: { images: ["https://cdn.example.com/me.png"], body: "original", hair: "new" },
    pup: { images: ["https://cdn.example.com/dog.png"], coat: "original" },
  },
  example: 1,
  details: "{slot:lead} waves at the end",
  preview: true,
  resolution: "480p",
  draft: true,
  sessionId: "session-1",
  projectId: "project-1",
}

const run: TrendRun = {
  jobId: "job-1",
  status: "completed",
  progress: 100,
  error: null,
  createdAt: "2026-10-20T10:00:00.000Z",
  completedAt: "2026-10-20T10:03:00.000Z",
  trend: { id: "t-1", slug: "dance-off", version: 3, name: "Dance off" },
  example: 1,
  slots: [
    { key: "lead", label: "Lead", kind: "person", images: ["https://cdn.example.com/me.png"], fromExample: false, body: "original" },
    { key: "place", label: "Place", kind: "location", images: ["https://cdn.example.com/b.png"], fromExample: true },
  ],
  preview: false,
  resolution: "480p",
  draft: true,
  engine: "nodaro-prism",
  engineName: "Nodaro Prism",
  videoUrl: "https://cdn.example.com/out.mp4",
  posterUrl: null,
  creditsCharged: 7,
  fullQualityOf: null,
  fullQuality: null,
  fullQualityUntil: "2026-10-27T10:03:00.000Z",
}

describe("trends resource", () => {
  it("is attached to the client and exported from the root and @nodaro/sdk/trends", () => {
    const client = make(vi.fn())
    expect(client.trends).toBeInstanceOf(TrendsResource)
    expect(trendsEntry.TrendsResource).toBe(TrendsResource)
    const kind: TrendSlotKind = "pet"
    expect(kind).toBe("pet")
  })

  it("list GETs /v1/trends with no query by default and returns the page as sent", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [card], next: "c-2" }))
    const client = make(fetchMock)

    await expect(client.trends.list()).resolves.toEqual({ data: [card], next: "c-2" })

    const { url, init } = call(fetchMock)
    expect(init.method).toBe("GET")
    expect(url.pathname).toBe("/v1/trends")
    expect([...url.searchParams.keys()]).toEqual([])
  })

  it("list sends q, tag, locale, cursor, limit, and favorites: true as favorites=1", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [], next: null }))
    const client = make(fetchMock)

    await client.trends.list({ q: "dance", tag: "pets", favorites: true, locale: "he", cursor: "c-2", limit: 12 })

    const { url } = call(fetchMock)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "dance",
      tag: "pets",
      favorites: "1",
      locale: "he",
      cursor: "c-2",
      limit: "12",
    })
  })

  it("list leaves favorites out when it is false", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: [], next: null }))
    const client = make(fetchMock)

    await client.trends.list({ favorites: false })

    expect(call(fetchMock).url.searchParams.has("favorites")).toBe(false)
  })

  it("get GETs /v1/trends/:slug (with locale) and returns the trend", async () => {
    const fetchMock = vi.fn().mockReturnValue(mockOk({ data: detail }))
    const client = make(fetchMock)

    await expect(client.trends.get("dance-off")).resolves.toEqual(detail)
    await client.trends.get("dance-off", { locale: "he" })

    const first = call(fetchMock, 0)
    expect(first.init.method).toBe("GET")
    expect(first.url.pathname).toBe("/v1/trends/dance-off")
    expect([...first.url.searchParams.keys()]).toEqual([])
    expect(Object.fromEntries(call(fetchMock, 1).url.searchParams)).toEqual({ locale: "he" })
  })

  it("keeps the Wave Prime choice and delivered sizes", async () => {
    const prime: TrendDetail = { ...detail, engine: "nodaro-wave-prime", engineName: "Nodaro Wave Prime", deliveredResolution: true, resolutions: ["480p", "720p", "1080p", "4k"] }
    const fetchMock = vi.fn().mockReturnValue(mockOk({ data: prime }))
    await expect(make(fetchMock).trends.get("dance-off")).resolves.toMatchObject(prime)
  })

  it("get returns a Nodaro Pulse trend's engine, its name and its resolutions (no draft)", async () => {
    const lite: TrendDetail = { ...detail, engine: "nodaro-pulse", engineName: "Nodaro Pulse", resolutions: ["720p", "1080p"] }
    const fetchMock = vi.fn().mockReturnValue(mockOk({ data: lite }))
    await expect(make(fetchMock).trends.get("dance-off")).resolves.toMatchObject({ engine: "nodaro-pulse", engineName: "Nodaro Pulse", resolutions: ["720p", "1080p"] })
  })

  it("get returns the original and a slot's hint picture; a trend with no example has examples [] and its cover is the original", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: detail }))
    const got = await make(fetchMock).trends.get("dance-off")
    expect(got.original).toEqual(original)
    expect(got.slots[0]!.hintImageUrl).toBe("https://cdn.example.com/hint.png")
    // An optional slot's original look, as the route sends it; none on a required slot.
    expect(got.slots[1]!.defaultImages).toEqual(["https://cdn.example.com/place-as-in-clip.png"])
    expect(got.slots[0]).not.toHaveProperty("defaultImages")
    // What a run takes for the optional slot left empty, as the route says it; none on a required slot.
    expect(got.slots[1]!.emptyFill).toBe("default")
    expect(got.slots[0]).not.toHaveProperty("emptyFill")

    const { previewStartSec: _p, posterUrl: _q, ...bare } = original
    const noExample: TrendDetail = {
      ...detail,
      previewSec: null,
      cover: { videoUrl: bare.videoUrl, width: bare.width, height: bare.height },
      original: bare,
      examples: [],
    }
    const f2 = vi.fn().mockReturnValueOnce(mockOk({ data: noExample }))
    await expect(make(f2).trends.get("dance-off")).resolves.toEqual(noExample)

    // An older server, or a version with no display copy, sends no original.
    const { original: _o, ...older } = detail
    const olderDetail: TrendDetail = older
    const f3 = vi.fn().mockReturnValueOnce(mockOk({ data: olderDetail }))
    expect((await make(f3).trends.get("dance-off")).original).toBeUndefined()
  })

  it("a run of a trend with no example records example 0", async () => {
    const none: TrendRun = { ...run, example: 0, slots: [{ ...run.slots[0]! }, { key: "place", label: "Place", kind: "location", images: [], fromExample: false }] }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: none }))
    await expect(make(fetchMock).trends.getRun("job-1")).resolves.toMatchObject({ example: 0 })
  })

  it("encodes the slug into the path", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: detail }))
    const client = make(fetchMock)

    await client.trends.get("a/b")

    expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/v1/trends/a%2Fb")
  })

  it("estimate POSTs the request to /v1/trends/:slug/estimate and returns the quote", async () => {
    const quote = { expectedCredits: 30, holdCredits: 45, breakdown: { base: 20, motion: 25 } }
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: quote }))
    const client = make(fetchMock)

    await expect(client.trends.estimate("dance-off", request)).resolves.toEqual(quote)

    const { url, init } = call(fetchMock)
    expect(init.method).toBe("POST")
    expect(url.pathname).toBe("/v1/trends/dance-off/estimate")
    expect(JSON.parse(init.body as string)).toEqual(request)
  })

  it("estimate and run send previewJobId, and the quote carries privacyCredits", async () => {
    const quote = { expectedCredits: 30, holdCredits: 45, breakdown: { base: 20, motion: 25, privacy: 12 }, privacyCredits: 12 }
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(mockOk({ data: quote }))
      .mockReturnValueOnce(mockOk({ data: { jobId: "job-2" } }, 202))
    const client = make(fetchMock)
    const withPreview: TrendRunRequest = { ...request, previewJobId: "0b7d4b8e-3f1e-4c55-9d1a-6f2c1e9a7b10" }

    const got = await client.trends.estimate("dance-off", withPreview)
    expect(got.privacyCredits).toBe(12)
    await client.trends.run("dance-off", withPreview)

    for (const [, init] of fetchMock.mock.calls as Array<[string, RequestInit]>) {
      expect(JSON.parse(init.body as string).previewJobId).toBe("0b7d4b8e-3f1e-4c55-9d1a-6f2c1e9a7b10")
    }
  })

  it("run POSTs the request to /v1/trends/:slug/runs and returns the job id", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { jobId: "job-1" } }, 202))
    const client = make(fetchMock)

    await expect(client.trends.run("dance-off", request)).resolves.toEqual({ jobId: "job-1" })

    const { url, init } = call(fetchMock)
    expect(init.method).toBe("POST")
    expect(url.pathname).toBe("/v1/trends/dance-off/runs")
    expect(JSON.parse(init.body as string)).toEqual(request)
    expect(Object.keys(init.headers).map((k) => k.toLowerCase())).not.toContain("idempotency-key")
  })

  it("run sends the client app's origin in the body", async () => {
    const fetchMock = vi.fn().mockReturnValueOnce(mockOk({ data: { jobId: "job-1" } }, 202))
    const client = make(fetchMock)
    const withOrigin: TrendRunRequest = { ...request, origin: "tools" }

    await client.trends.run("dance-off", withOrigin)

    expect(JSON.parse(call(fetchMock).init.body as string)).toEqual({ ...request, origin: "tools" })
  })

  it("run sends idempotencyKey as the Idempotency-Key header (an empty one sends none)", async () => {
    const fetchMock = vi.fn().mockReturnValue(mockOk({ data: { jobId: "job-1" } }, 202))
    const client = make(fetchMock)

    await client.trends.run("dance-off", request, { idempotencyKey: "retry-key-0001" })
    await client.trends.run("dance-off", request, { idempotencyKey: "" })

    expect(call(fetchMock, 0).init.headers["Idempotency-Key"]).toBe("retry-key-0001")
    expect(Object.keys(call(fetchMock, 1).init.headers).map((k) => k.toLowerCase())).not.toContain("idempotency-key")
  })

  it("runs GETs /v1/trends/runs with trend, cursor and limit and returns the page as sent", async () => {
    const fetchMock = vi.fn().mockReturnValue(mockOk({ data: [run], next: null }))
    const client = make(fetchMock)

    await expect(client.trends.runs()).resolves.toEqual({ data: [run], next: null })
    await client.trends.runs({ trend: "dance-off", cursor: "c-2", limit: 5 })

    const first = call(fetchMock, 0)
    expect(first.init.method).toBe("GET")
    expect(first.url.pathname).toBe("/v1/trends/runs")
    expect([...first.url.searchParams.keys()]).toEqual([])
    expect(Object.fromEntries(call(fetchMock, 1).url.searchParams)).toEqual({ trend: "dance-off", cursor: "c-2", limit: "5" })
  })

  it("favorite PUTs and unfavorite DELETEs /v1/trends/:slug/favorite (204, nothing returned)", async () => {
    const fetchMock = vi.fn().mockImplementation(() => mockNoContent())
    const client = make(fetchMock)

    await expect(client.trends.favorite("dance-off")).resolves.toBeUndefined()
    await expect(client.trends.unfavorite("dance-off")).resolves.toBeUndefined()

    expect(call(fetchMock, 0).init.method).toBe("PUT")
    expect(call(fetchMock, 0).url.pathname).toBe("/v1/trends/dance-off/favorite")
    expect(call(fetchMock, 1).init.method).toBe("DELETE")
    expect(call(fetchMock, 1).url.pathname).toBe("/v1/trends/dance-off/favorite")
  })

  it('refuses the reserved slug "runs" on every slug method before any request', async () => {
    const fetchMock = vi.fn()
    const client = make(fetchMock)
    const request: TrendRunRequest = { slots: {} }
    for (const attempt of [
      () => client.trends.get("runs"),
      () => client.trends.estimate("runs", request),
      () => client.trends.run("runs", request),
      () => client.trends.favorite("runs"),
      () => client.trends.unfavorite("runs"),
    ]) {
      await expect(attempt()).rejects.toThrow(/"runs" is not a trend slug/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("trends signed out: the catalog, its tags and a trend's page are public", () => {
  /** An Auth with no credential at all — an app showing the catalog to a visitor who is not signed in. */
  const guest = (fetchMock: ReturnType<typeof vi.fn>) =>
    createClient({
      baseUrl: "https://api.example.com",
      auth: { getToken: async () => null },
      fetch: fetchMock as unknown as typeof fetch,
    })

  it("list, get and tags send no Authorization header and return the answer", async () => {
    const page = { data: [card], next: null }
    const tags = [{ tag: "dance", label: "Dance", count: 3 }]
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(mockOk(page))
      .mockReturnValueOnce(mockOk({ data: detail }))
      .mockReturnValueOnce(mockOk({ data: tags }))
    const client = guest(fetchMock)

    expect(await client.trends.list({ locale: "he" })).toEqual(page)
    expect(await client.trends.get("dance-off")).toEqual(detail)
    expect(await client.trends.tags()).toEqual(tags)

    expect([0, 1, 2].map((i) => call(fetchMock, i).url.pathname)).toEqual(["/v1/trends", "/v1/trends/dance-off", "/v1/trends/tags"])
    expect(call(fetchMock, 0).url.searchParams.get("locale")).toBe("he")
    for (const i of [0, 1, 2]) {
      expect(call(fetchMock, i).init.method).toBe("GET")
      expect(call(fetchMock, i).init.headers.Authorization).toBeUndefined()
    }
  })
})

describe("a run whose video came back unchanged: its types", () => {
  it("TrendRun.unchanged and a Video Remake job's output.unchanged are { message }, optional; the refusal code is named", () => {
    // Checked by `tsc -p packages/client/tsconfig.type-tests.json` (CI's SDK type tests): vitest does not typecheck.
    expectTypeOf<TrendRun["unchanged"]>().toEqualTypeOf<TrendRunUnchanged | undefined>()
    expectTypeOf<TrendRunUnchanged>().toEqualTypeOf<{ message: string }>()
    expectTypeOf<VideoRemakeJobOutput["unchanged"]>().toEqualTypeOf<VideoRemakeUnchanged | undefined>()
    expectTypeOf<VideoRemakeUnchanged>().toEqualTypeOf<{ message: string }>()
    expectTypeOf<"unchanged_no_full_quality">().toMatchTypeOf<VideoRemakeFullQualityRefusalCode>()
    expect(true).toBe(true)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import { promises as fs } from "node:fs"

// ---------------------------------------------------------------------------
// Mocks — hoisted before any route import
// ---------------------------------------------------------------------------

// The provider is the unit under its OWN tests (youtube-video.test.ts); here it
// is mocked so these tests pin the ROUTE contract: validation of the section
// params, exactly what the route passes through to the provider, and the
// post-upload asset bookkeeping.
vi.mock("@/providers/video/youtube-video.js", () => ({
  downloadYouTubeVideo: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/storage.js", () => ({
  uploadFileWithKeyToR2: vi.fn().mockResolvedValue("https://pub-test.r2.dev/videos/yt-x.mp4"),
  uploadBufferToR2: vi.fn().mockResolvedValue("https://pub-test.r2.dev/thumbnails/yt-x.jpg"),
}))

vi.mock("@/lib/supabase.js", () => ({
  supabase: { from: vi.fn() },
}))

vi.mock("@/utils/file-validation.js", () => ({
  updateStorageUsage: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return {
    safeUrlSchema: z.string().url(),
    isAllowedSocialVideoUrl: (url: string) => url.includes("youtube.com") || url.includes("youtu.be"),
    isDirectVideoFileUrl: (url: string) => /\.mp4($|[?#])/.test(url),
  }
})

// The DNS pre-resolve gate for direct-file hosts — mocked so tests never hit
// real DNS; individual tests flip it to exercise the reject path.
vi.mock("@/lib/safe-fetch.js", () => ({
  resolvesOnlyToPublicAddresses: vi.fn().mockResolvedValue(true),
}))

// The poster-frame fallback (ffmpeg) — mocked; the harness's downloaded "video"
// is fake bytes a real extraction would choke on.
vi.mock("@/utils/thumbnail.js", () => ({
  thumbnailFromLocalVideo: vi.fn().mockResolvedValue(Buffer.from("fake-png")),
}))

// The duration probe a direct file is held to (lib/media-import-length.ts) —
// mocked; the harness's downloaded "video" is fake bytes ffprobe cannot read.
vi.mock("@/providers/video/ffmpeg-utils.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/video/ffmpeg-utils.js")>()),
  getVideoDuration: vi.fn().mockResolvedValue(60),
}))

// The pre-download check (lib/media-import-precheck.ts, its own tests) — a
// fake that reads nothing, so the download goes ahead unless a test says so.
vi.mock("@/lib/media-import-precheck.js", () => ({
  precheckRemoteVideo: vi.fn().mockResolvedValue({ kind: "ok" }),
}))

vi.mock("@/lib/dynamic-origins.js", () => ({
  isOriginAllowedDynamic: vi.fn().mockResolvedValue(false),
}))

// The site's policy (lib/import-source-policy.ts) has its own tests; here a
// fake, so these tests pin the 403 the route answers when a site is refused.
vi.mock("@/lib/import-source-policy.js", () => ({
  ImportSourceError: class ImportSourceError extends Error {
    readonly code = "import_source_disabled"
    constructor() {
      super("This link can't be imported here.")
    }
  },
  assertImportSourceAllowed: vi.fn().mockResolvedValue(undefined),
}))

// The account's measures (lib/account-measures.ts) have their own tests; here
// a fake, so these tests pin the 403 the route answers when imports are blocked.
vi.mock("@/lib/account-measures.js", () => ({ assertImportsAllowed: vi.fn().mockResolvedValue(undefined) }))

// The content rights check (lib/content-rights.ts) has its own tests; here it
// is a fake so these tests pin what the route does with its answer: forwards
// the id to the download, and turns its refusal into a 403.
vi.mock("@/lib/content-rights.js", () => ({
  ContentRightsError: class ContentRightsError extends Error {
    constructor(readonly code: string, message: string) {
      super(message)
    }
  },
  checkRightsConfirmation: vi.fn().mockResolvedValue(null),
  consumeRightsConfirmation: vi.fn().mockResolvedValue(undefined),
  contentRightsRequired: vi.fn().mockResolvedValue(false),
  coversStandingAuthorization: (via: unknown) => via === "api" || via === "app" || via === "mcp",
  deriveAndConsumeConfirmation: vi.fn().mockResolvedValue(null),
  recordEvent: vi.fn().mockResolvedValue(true),
  contentHashOf: vi.fn().mockResolvedValue("ab".repeat(32)),
}))

// The count of imports without a confirmation (lib/unconfirmed-imports.ts) has
// its own tests; here a fake, so these tests pin which downloads are counted.
vi.mock("@/lib/unconfirmed-imports.js", () => ({ recordUnconfirmedImport: vi.fn().mockResolvedValue(undefined) }))

// ---------------------------------------------------------------------------
// Imports (after mocks)
// ---------------------------------------------------------------------------

import { downloadVideoRoutes, MAX_ACTIVE_DOWNLOADS_PER_USER } from "../download-video.js"
import { downloadYouTubeVideo } from "../../providers/video/youtube-video.js"
import { uploadFileWithKeyToR2, uploadBufferToR2 } from "../../lib/storage.js"
import { supabase } from "../../lib/supabase.js"
import { updateStorageUsage } from "../../utils/file-validation.js"
import { resolvesOnlyToPublicAddresses } from "../../lib/safe-fetch.js"
import { thumbnailFromLocalVideo } from "../../utils/thumbnail.js"
import { DownloadSlots } from "../../lib/download-slots.js"
import { setDownloadSlotsForTests } from "../../lib/download-slots-instance.js"
import { RedisDownloadLedger } from "../../lib/download-slot-ledger.js"
import { makeFakeDownloadClient, makeFakeDownloadStore } from "../../lib/__tests__/fake-download-redis.js"
import { ContentRightsError, checkRightsConfirmation, consumeRightsConfirmation, deriveAndConsumeConfirmation, recordEvent } from "../../lib/content-rights.js"
import { recordUnconfirmedImport } from "../../lib/unconfirmed-imports.js"
import { withLinkImportsOff } from "@/test/link-imports-off.js"
import { getVideoDuration } from "../../providers/video/ffmpeg-utils.js"
import {
  MEDIA_BITRATE_IMPLAUSIBLE_MESSAGE,
  MEDIA_IMPORT_MAX_BYTES,
  MEDIA_IMPORT_MAX_SEC,
  MEDIA_LENGTH_UNREADABLE_MESSAGE,
  MEDIA_TOO_LARGE_MESSAGE,
  MEDIA_TOO_LONG_MESSAGE,
  MediaImportLengthError,
} from "../../lib/media-import-length.js"
import { precheckRemoteVideo } from "../../lib/media-import-precheck.js"
import { activeDownloads } from "../../lib/video-download.js"

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001"
const YT_URL = "https://www.youtube.com/watch?v=abc123"
const FAKE_VIDEO_BYTES = "fake-video-bytes" // 16 bytes — the size the assets row must record

let app: FastifyInstance
let insertSpy: ReturnType<typeof vi.fn>

beforeEach(async () => {
  vi.clearAllMocks()

  // The background task stats + unlinks the downloaded file, so the provider
  // mock must actually produce it.
  vi.mocked(downloadYouTubeVideo).mockImplementation(async (opts) => {
    await fs.writeFile(opts.outPath, FAKE_VIDEO_BYTES)
  })

  insertSpy = vi.fn().mockResolvedValue({ error: null })
  vi.mocked(supabase.from).mockReturnValue({ insert: insertSpy } as never)

  app = Fastify({ logger: false })

  // Bypass auth — set userId from the request body for protected routes; a
  // `x-key: 1` header makes the call a personal API key's, and `x-app-scopes`
  // a connected app's with those scopes (space-separated).
  app.addHook("preHandler", async (req) => {
    const body = req.body as Record<string, unknown> | undefined
    if (typeof body?.userId === "string") {
      req.userId = body.userId
      const appScopes = req.headers["x-app-scopes"]
      if (typeof appScopes === "string") {
        req.appAuthorization = { appId: "app-1", authorizationId: "11111111-1111-4111-8111-111111111111", scopes: appScopes.split(" ") } as never
        req.authKind = "app_token"
      } else {
        req.authKind = req.headers["x-key"] === "1" ? "api_token" : "jwt"
      }
    }
  })

  await app.register(async (instance) => {
    await downloadVideoRoutes(instance)
  })

  await app.ready()
})

afterEach(async () => {
  await app.close()
})

function post(body: Record<string, unknown>) {
  return app.inject({
    method: "POST",
    url: "/v1/download-video",
    payload: { userId: TEST_USER_ID, ...body },
  })
}

// ---------------------------------------------------------------------------
// Tests — section param validation (both-or-neither, 0 <= start < end)
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — section param validation", () => {
  it("400 when only sectionStartSec is provided", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: 10 })
    expect(res.statusCode).toBe(400)
    const body = res.json()
    expect(body.error.code).toBe("validation_error")
    expect(JSON.stringify(body.error)).toContain("provided together")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("400 when only sectionEndSec is provided", async () => {
    const res = await post({ url: YT_URL, sectionEndSec: 20 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("400 when start >= end (equal and inverted)", async () => {
    for (const [start, end] of [[10, 10], [20, 10]]) {
      const res = await post({ url: YT_URL, sectionStartSec: start, sectionEndSec: end })
      expect(res.statusCode).toBe(400)
      expect(JSON.stringify(res.json().error)).toContain("less than sectionEndSec")
    }
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("400 when sectionStartSec is negative", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: -1, sectionEndSec: 10 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("400 when the section values are not numbers", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: "10", sectionEndSec: "20" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
  })

  it("401 without auth", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/download-video",
      payload: { url: YT_URL },
    })
    expect(res.statusCode).toBe(401)
  })
})

// ---------------------------------------------------------------------------
// Tests — provider passthrough
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — section passthrough to the provider", () => {
  it("passes the RAW (unpadded) section through — the ±3s pad belongs to the yt-dlp args builder", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: 10, sectionEndSec: 20 })
    expect(res.statusCode).toBe(200)
    expect(res.json().downloadId).toBeTruthy()

    // The download runs fire-and-forget in the background.
    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const opts = vi.mocked(downloadYouTubeVideo).mock.calls[0][0]
    expect(opts.url).toBe(YT_URL)
    expect(opts.section).toEqual({ startSec: 10, endSec: 20 })

    // Drain the background pipeline (storage tracking is its last async step)
    // so this download's tail can't leak into the next test's mocks.
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("exactSection marks the section exact for the provider (the editor's Video URL node)", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: 10, sectionEndSec: 70, exactSection: true })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const opts = vi.mocked(downloadYouTubeVideo).mock.calls[0][0]
    expect(opts.section).toEqual({ startSec: 10, endSec: 70, exact: true })

    // Drain — see above.
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("exactSection: false keeps the padded section every other client trims itself", async () => {
    const res = await post({ url: YT_URL, sectionStartSec: 10, sectionEndSec: 20, exactSection: false })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    expect(vi.mocked(downloadYouTubeVideo).mock.calls[0][0].section).toEqual({ startSec: 10, endSec: 20 })

    // Drain — see above.
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("400 when exactSection comes without a section, or is not a boolean", async () => {
    const lone = await post({ url: YT_URL, exactSection: true })
    expect(lone.statusCode).toBe(400)
    expect(JSON.stringify(lone.json().error)).toContain("exactSection applies to a section")
    const notBool = await post({ url: YT_URL, sectionStartSec: 10, sectionEndSec: 20, exactSection: "yes" })
    expect(notBool.statusCode).toBe(400)
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("no section params → provider called with section undefined (behavior unchanged)", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const opts = vi.mocked(downloadYouTubeVideo).mock.calls[0][0]
    expect(opts.section).toBeUndefined()

    // Drain — see above.
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })
})

// ---------------------------------------------------------------------------
// Tests — maxHeight validation, clamping, and passthrough to the provider
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — maxHeight", () => {
  async function maxHeightSeenByProvider(): Promise<number | undefined> {
    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const seen = vi.mocked(downloadYouTubeVideo).mock.calls[0][0].maxHeight
    // Drain the background pipeline so its tail can't leak into the next test.
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
    return seen
  }

  it("400 when maxHeight is not a number (strict body)", async () => {
    const res = await post({ url: YT_URL, maxHeight: "720" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("400 when maxHeight is a non-integer number (strict body)", async () => {
    const res = await post({ url: YT_URL, maxHeight: 720.5 })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("threads a valid maxHeight straight through to the provider", async () => {
    const res = await post({ url: YT_URL, maxHeight: 720 })
    expect(res.statusCode).toBe(200)
    expect(await maxHeightSeenByProvider()).toBe(720)
  })

  it("clamps a below-floor value up to 144", async () => {
    const res = await post({ url: YT_URL, maxHeight: 50 })
    expect(res.statusCode).toBe(200)
    expect(await maxHeightSeenByProvider()).toBe(144)
  })

  it("clamps an above-ceiling value down to 4320", async () => {
    const res = await post({ url: YT_URL, maxHeight: 10000 })
    expect(res.statusCode).toBe(200)
    expect(await maxHeightSeenByProvider()).toBe(4320)
  })

  it("no maxHeight → provider called with maxHeight undefined (behavior unchanged)", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)
    expect(await maxHeightSeenByProvider()).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// Tests — requireAudio (the import's silent-video policy)
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — requireAudio", () => {
  async function requireAudioSeenByProvider(): Promise<boolean | undefined> {
    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const seen = vi.mocked(downloadYouTubeVideo).mock.calls[0][0].requireAudio
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
    return seen
  }

  it("defaults to TRUE — every released client (Studio, Recast, the voice changer) sends nothing and must keep failing a silent import", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)
    expect(await requireAudioSeenByProvider()).toBe(true)
  })

  it("an explicit false reaches the provider — the editor's \"download it without sound\" retry", async () => {
    const res = await post({ url: YT_URL, requireAudio: false })
    expect(res.statusCode).toBe(200)
    expect(await requireAudioSeenByProvider()).toBe(false)
  })

  it("400 when requireAudio is not a boolean — a truthy string must not switch the policy off", async () => {
    const res = await post({ url: YT_URL, requireAudio: "false" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })
})
// ---------------------------------------------------------------------------
// Tests — the per-account cap on running downloads
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — running downloads per account", () => {
  /** Providers that never finish until released — a download that is RUNNING. */
  function hangingProvider() {
    const releases: Array<() => void> = []
    vi.mocked(downloadYouTubeVideo).mockImplementation(
      (opts) =>
        new Promise<void>((resolve) => {
          releases.push(() => {
            void fs.writeFile(opts.outPath, FAKE_VIDEO_BYTES).then(() => resolve())
          })
        }),
    )
    return releases
  }

  it("refuses the download past the cap with 429, and starts nothing for it", async () => {
    const releases = hangingProvider()
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER; i++) {
      expect((await post({ url: YT_URL })).statusCode).toBe(200)
    }
    const refused = await post({ url: YT_URL })
    expect(refused.statusCode).toBe(429)
    expect(refused.json().error.code).toBe("too_many_downloads")
    expect(downloadYouTubeVideo).toHaveBeenCalledTimes(MAX_ACTIVE_DOWNLOADS_PER_USER)

    releases.forEach((release) => release())
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalledTimes(MAX_ACTIVE_DOWNLOADS_PER_USER))
  })

  it("counts per ACCOUNT — one person at the cap does not block another", async () => {
    const releases = hangingProvider()
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER; i++) await post({ url: YT_URL })
    const other = await app.inject({
      method: "POST",
      url: "/v1/download-video",
      payload: { userId: "00000000-0000-4000-8000-000000000002", url: YT_URL },
    })
    expect(other.statusCode).toBe(200)

    releases.forEach((release) => release())
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalledTimes(MAX_ACTIVE_DOWNLOADS_PER_USER + 1))
  })

  it("a finished download frees its slot — the entry lingers for the progress stream but no longer counts", async () => {
    const releases = hangingProvider()
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER; i++) await post({ url: YT_URL })
    expect((await post({ url: YT_URL })).statusCode).toBe(429)

    releases[0]()
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalledTimes(1))
    expect((await post({ url: YT_URL })).statusCode).toBe(200)

    releases.forEach((release) => release())
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalledTimes(MAX_ACTIVE_DOWNLOADS_PER_USER + 1))
  })
})

// ---------------------------------------------------------------------------
// Tests — the cap is ONE count across processes (decided 2026-10-08): a run's
// download in the orchestrator process takes the same account slots.
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — the account's slots are shared with the orchestrator process", () => {
  function sharedWithOrchestrator() {
    const client = makeFakeDownloadClient(makeFakeDownloadStore())
    const ledger = new RedisDownloadLedger({ client: () => client, commandTimeoutMs: 50 })
    const make = () => new DownloadSlots({ ledger: async () => ledger, log: () => undefined })
    setDownloadSlotsForTests(make())
    return make() // the orchestrator process
  }
  afterEach(() => setDownloadSlotsForTests(undefined))

  it("answers 429 while the account's slots are taken by downloads in the OTHER process, and starts nothing", async () => {
    const orchestrator = sharedWithOrchestrator()
    const taken = []
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER; i++) taken.push(await orchestrator.tryAcquire(TEST_USER_ID, MAX_ACTIVE_DOWNLOADS_PER_USER))

    const refused = await post({ url: YT_URL })
    expect(refused.statusCode).toBe(429)
    expect(refused.json().error.code).toBe("too_many_downloads")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()

    taken[0]!.release()
    await vi.waitFor(async () => expect((await post({ url: YT_URL })).statusCode).toBe(200))
  })

  it("this route's downloads take slots the other process sees, and give them back when they end", async () => {
    const orchestrator = sharedWithOrchestrator()
    const releases: Array<() => void> = []
    vi.mocked(downloadYouTubeVideo).mockImplementation(
      (opts) => new Promise<void>((resolve) => releases.push(() => void fs.writeFile(opts.outPath, FAKE_VIDEO_BYTES).then(() => resolve()))),
    )
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER - 1; i++) expect((await post({ url: YT_URL })).statusCode).toBe(200)
    expect(await orchestrator.tryAcquire(TEST_USER_ID, MAX_ACTIVE_DOWNLOADS_PER_USER)).not.toBeNull() // the fourth
    expect(await orchestrator.tryAcquire(TEST_USER_ID, MAX_ACTIVE_DOWNLOADS_PER_USER)).toBeNull()

    releases.forEach((release) => release())
    await vi.waitFor(async () => expect(await orchestrator.tryAcquire(TEST_USER_ID, MAX_ACTIVE_DOWNLOADS_PER_USER)).not.toBeNull())
  })

  it("a request refused for another reason (an address that cannot be fetched) never holds a slot", async () => {
    const orchestrator = sharedWithOrchestrator()
    vi.mocked(resolvesOnlyToPublicAddresses).mockResolvedValueOnce(false)
    expect((await post({ url: "https://cdn.nodaro.ai/uploads/videos/5b3f3a3b.mp4" })).statusCode).toBe(400)
    for (let i = 0; i < MAX_ACTIVE_DOWNLOADS_PER_USER; i++) {
      expect(await orchestrator.tryAcquire(TEST_USER_ID, MAX_ACTIVE_DOWNLOADS_PER_USER)).not.toBeNull()
    }
  })
})

// ---------------------------------------------------------------------------
// Tests — direct video-file URLs (cdn-style links)
// ---------------------------------------------------------------------------

const DIRECT_URL = "https://cdn.nodaro.ai/uploads/videos/5b3f3a3b.mp4"

describe("POST /v1/download-video — direct video-file URLs", () => {
  it("accepts a direct .mp4 URL with no 500 MB cap: the 10 GiB import ceiling reaches the provider", async () => {
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    const opts = vi.mocked(downloadYouTubeVideo).mock.calls[0][0]
    expect(opts.url).toBe(DIRECT_URL)
    expect(opts.maxFilesizeBytes).toBe(MEDIA_IMPORT_MAX_BYTES)
    expect(MEDIA_IMPORT_MAX_BYTES).toBe(10 * 1024 ** 3)

    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("the link is pre-checked through the probe guard before anything is downloaded", async () => {
    await post({ url: DIRECT_URL })
    expect(precheckRemoteVideo).toHaveBeenCalledWith(DIRECT_URL)
    expect(vi.mocked(precheckRemoteVideo).mock.invocationCallOrder[0]!).toBeLessThan(
      (await vi.waitFor(() => vi.mocked(downloadYouTubeVideo).mock.invocationCallOrder[0]!)),
    )
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it.each([
    ["media_too_long", MEDIA_TOO_LONG_MESSAGE],
    ["media_too_large", MEDIA_TOO_LARGE_MESSAGE],
    ["media_bitrate_implausible", MEDIA_BITRATE_IMPLAUSIBLE_MESSAGE],
  ] as const)("a pre-check refusal (%s) answers 422 before any slot, confirmation or download", async (code, message) => {
    vi.mocked(precheckRemoteVideo).mockRejectedValueOnce(new MediaImportLengthError(code, message))
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(422)
    expect(res.json().error).toEqual({ code, message })
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()
  })

  it("a link the guard refuses at any hop (a redirect to a private address) is refused before downloading", async () => {
    vi.mocked(precheckRemoteVideo).mockResolvedValueOnce({ kind: "blocked" })
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(400)
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("a social link is never pre-checked", async () => {
    await post({ url: YT_URL })
    expect(precheckRemoteVideo).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("after download, a size the length cannot explain is refused (the downloaded file is the authority)", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      // 64 MiB claiming 0.1 s: (64 − 16) MiB × 8 / 0.1 s ≈ 4,000 Mbit/s, past the 2,500 Mbit/s video ceiling.
      vi.mocked(downloadYouTubeVideo).mockImplementationOnce(async (opts) => {
        await fs.writeFile(opts.outPath, Buffer.alloc(64 * 1024 * 1024))
      })
      vi.mocked(getVideoDuration).mockResolvedValueOnce(0.1)
      const res = await post({ url: DIRECT_URL })
      const { downloadId } = res.json() as { downloadId: string }
      await vi.waitFor(() => expect(activeDownloads.get(downloadId)?.phase).toBe("failed"))
      expect(activeDownloads.get(downloadId)?.error).toBe(MEDIA_BITRATE_IMPLAUSIBLE_MESSAGE)
      expect(uploadFileWithKeyToR2).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
    }
  })

  it("a direct file under 30 minutes is probed on disk and stored", async () => {
    vi.mocked(getVideoDuration).mockResolvedValueOnce(MEDIA_IMPORT_MAX_SEC - 1)
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(uploadFileWithKeyToR2).toHaveBeenCalledTimes(1))
    expect(getVideoDuration).toHaveBeenCalledTimes(1)
    expect(vi.mocked(getVideoDuration).mock.calls[0][0]).toMatch(/yt-video-[0-9a-f-]+\.mp4$/)
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("a direct file over 30 minutes fails before anything is stored, removes the temp file and notes the failure", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      vi.mocked(getVideoDuration).mockResolvedValueOnce(MEDIA_IMPORT_MAX_SEC + 1)
      const confirmationId = "22222222-2222-4222-8222-222222222222"
      vi.mocked(checkRightsConfirmation).mockResolvedValueOnce({ id: confirmationId } as never)
      const res = await post({ url: DIRECT_URL, confirmationId })
      expect(res.statusCode).toBe(200)
      const { downloadId } = res.json() as { downloadId: string }

      await vi.waitFor(() => expect(activeDownloads.get(downloadId)?.phase).toBe("failed"))
      expect(activeDownloads.get(downloadId)?.error).toBe(MEDIA_TOO_LONG_MESSAGE)
      await vi.waitFor(() =>
        expect(recordEvent).toHaveBeenCalledWith(
          expect.objectContaining({ confirmationId, kind: "download_failed", detail: { error: MEDIA_TOO_LONG_MESSAGE } }),
        ),
      )
      expect(uploadFileWithKeyToR2).not.toHaveBeenCalled()
      expect(insertSpy).not.toHaveBeenCalled()
      const outPath = vi.mocked(downloadYouTubeVideo).mock.calls[0][0].outPath
      await vi.waitFor(async () => expect(await fs.access(outPath).then(() => true, () => false)).toBe(false))
    } finally {
      errSpy.mockRestore()
    }
  })

  it("a direct file whose length cannot be read is refused too", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      vi.mocked(getVideoDuration).mockRejectedValueOnce(new Error("Could not determine duration"))
      const res = await post({ url: DIRECT_URL })
      const { downloadId } = res.json() as { downloadId: string }
      await vi.waitFor(() => expect(activeDownloads.get(downloadId)?.phase).toBe("failed"))
      expect(activeDownloads.get(downloadId)?.error).toBe(MEDIA_LENGTH_UNREADABLE_MESSAGE)
      expect(uploadFileWithKeyToR2).not.toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
    }
  })

  it("social URLs pass NO size cap and are not held to the 30-minute length (behavior unchanged)", async () => {
    vi.mocked(getVideoDuration).mockResolvedValue(MEDIA_IMPORT_MAX_SEC * 4)
    try {
      const res = await post({ url: YT_URL })
      expect(res.statusCode).toBe(200)

      await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
      expect(vi.mocked(downloadYouTubeVideo).mock.calls[0][0].maxFilesizeBytes).toBeUndefined()

      await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
      expect(getVideoDuration).not.toHaveBeenCalled()
    } finally {
      vi.mocked(getVideoDuration).mockResolvedValue(60)
    }
  })

  it("400 when a direct URL's host resolves to a private/reserved address", async () => {
    vi.mocked(resolvesOnlyToPublicAddresses).mockResolvedValueOnce(false)
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("social URLs skip the DNS pre-resolve (fixed reputable hosts)", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1))
    expect(resolvesOnlyToPublicAddresses).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("still 400s a URL that is neither social nor a direct video file", async () => {
    const res = await post({ url: "https://vimeo.com/12345" })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("validation_error")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Tests — poster-frame fallback when yt-dlp wrote no sidecar thumbnail
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — poster-frame fallback", () => {
  it("extracts a poster from the downloaded file when no sidecar thumbnail exists", async () => {
    // The provider mock writes ONLY the video file — no sidecar thumbnail, the
    // exact shape of a direct-file download (and of any source yt-dlp couldn't
    // fetch a thumbnail for).
    const res = await post({ url: DIRECT_URL })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(thumbnailFromLocalVideo).toHaveBeenCalledTimes(1))
    // Fed the still-on-disk downloaded file…
    expect(vi.mocked(thumbnailFromLocalVideo).mock.calls[0][0]).toMatch(/yt-video-[0-9a-f-]+\.mp4$/)
    // …and uploaded as the download's PNG poster.
    await vi.waitFor(() =>
      expect(uploadBufferToR2).toHaveBeenCalledWith(
        expect.any(Buffer),
        expect.stringMatching(/^thumbnails\/yt-[0-9a-f-]+\.png$/),
        "image/png",
      ),
    )
    await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
  })

  it("a poster-extraction failure must NOT fail the download (nice-to-have)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      vi.mocked(thumbnailFromLocalVideo).mockRejectedValueOnce(new Error("ffmpeg exploded"))
      const res = await post({ url: DIRECT_URL })
      expect(res.statusCode).toBe(200)

      // The download still completes its bookkeeping — video delivered.
      await vi.waitFor(() => expect(updateStorageUsage).toHaveBeenCalled())
    } finally {
      warnSpy.mockRestore()
    }
  })
})

// ---------------------------------------------------------------------------
// Tests — ownership row + storage accounting for the downloaded video
// ---------------------------------------------------------------------------

describe("POST /v1/download-video — asset bookkeeping", () => {
  it("a completed download creates exactly ONE assets row (owned by the requester) and increments storage", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    expect(supabase.from).toHaveBeenCalledExactlyOnceWith("assets")

    const row = insertSpy.mock.calls[0][0]
    expect(row).toMatchObject({
      user_id: TEST_USER_ID,
      type: "video",
      mime_type: "video/mp4",
      size_bytes: FAKE_VIDEO_BYTES.length,
      upload_source: "social_download",
      r2_url: "https://pub-test.r2.dev/videos/yt-x.mp4",
    })
    expect(row.r2_key).toMatch(/^videos\/yt-[0-9a-f-]+\.mp4$/)
    // The row must record EXACTLY the key the video was uploaded under —
    // deleteSource resolves ownership by r2_key, so any drift orphans the object.
    expect(vi.mocked(uploadFileWithKeyToR2).mock.calls[0][1]).toBe(row.r2_key)
    // Row only after the object exists in R2.
    expect(insertSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
      vi.mocked(uploadFileWithKeyToR2).mock.invocationCallOrder[0],
    )

    // Increment-only accounting: the real uploaded byte count, no reservation RPC.
    await vi.waitFor(() =>
      expect(updateStorageUsage).toHaveBeenCalledExactlyOnceWith(
        TEST_USER_ID,
        FAKE_VIDEO_BYTES.length,
      ),
    )
  })

  it("records the confirmation and the file's fingerprint on the row, and notes the download's end on the confirmation", async () => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e01"
    vi.mocked(checkRightsConfirmation).mockResolvedValueOnce({ id: confirmationId } as never)
    const res = await post({ url: YT_URL, confirmationId })
    expect(res.statusCode).toBe(200)
    expect(checkRightsConfirmation).toHaveBeenCalledWith(expect.objectContaining({ url: YT_URL, userId: TEST_USER_ID, confirmationId, lane: "route" }))
    expect(consumeRightsConfirmation).toHaveBeenCalledWith(expect.objectContaining({ confirmationId, url: YT_URL, lane: "route" }))
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    expect(insertSpy.mock.calls[0][0]).toMatchObject({ rights_confirmation_id: confirmationId, content_hash: "ab".repeat(32) })
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ confirmationId, kind: "download_completed" })))
    // A download that carried one is not among the ones counted without.
    expect(recordUnconfirmedImport).not.toHaveBeenCalled()
  })

  it("a site an admin disabled is refused with 403 before anything else, naming no site", async () => {
    const { ImportSourceError, assertImportSourceAllowed } = await import("../../lib/import-source-policy.js")
    vi.mocked(assertImportSourceAllowed).mockRejectedValueOnce(new ImportSourceError())
    const res = await post({ url: YT_URL, confirmationId: "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e03" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toEqual({ code: "import_source_disabled", message: "This link can't be imported here." })
    expect(checkRightsConfirmation).not.toHaveBeenCalled()
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("an account whose imports are blocked is refused with 403 imports_blocked, and nothing is spent or fetched", async () => {
    const { assertImportsAllowed } = await import("../../lib/account-measures.js")
    const { AccountMeasureError } = await import("../../lib/account-measure-error.js")
    vi.mocked(assertImportsAllowed).mockRejectedValueOnce(new AccountMeasureError("2026-12-03T10:00:00.000Z", "imports_blocked"))
    const res = await post({ url: YT_URL, confirmationId: "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e03" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error).toEqual({
      code: "imports_blocked",
      message: "Importing links is blocked on this account until 2026-12-03 (UTC). Content restrictions in your settings says why.",
    })
    expect(checkRightsConfirmation).not.toHaveBeenCalled()
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("a download without a confirmation records none, is counted as one, and is refused with 403 when the check refuses it", async () => {
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(200)
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    expect(insertSpy.mock.calls[0][0]).toMatchObject({ rights_confirmation_id: null })
    expect(recordUnconfirmedImport).toHaveBeenCalledExactlyOnceWith({
      userId: TEST_USER_ID,
      url: YT_URL,
      lane: "route",
      via: "session",
      appId: null,
      requestId: expect.any(String),
    })

    vi.mocked(checkRightsConfirmation).mockRejectedValueOnce(new ContentRightsError("rights_confirmation_required", "Confirm first"))
    const refused = await post({ url: YT_URL })
    expect(refused.statusCode).toBe(403)
    expect(refused.json().error).toEqual({ code: "rights_confirmation_required", message: "Confirm first" })
    // Refused before anything started: no second download, no slot taken, nothing consumed.
    expect(downloadYouTubeVideo).toHaveBeenCalledTimes(1)
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()
  })

  it("a key's download without a confirmation runs under the one derived from the standing authorization, and the file records it", async () => {
    const derived = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e09"
    vi.mocked(deriveAndConsumeConfirmation).mockResolvedValueOnce(derived)
    const res = await app.inject({ method: "POST", url: "/v1/download-video", headers: { "x-key": "1" }, payload: { userId: TEST_USER_ID, url: YT_URL } })
    expect(res.statusCode).toBe(200)
    expect(checkRightsConfirmation).toHaveBeenCalledWith(expect.objectContaining({ url: YT_URL, userId: TEST_USER_ID, via: "api" }))
    expect(deriveAndConsumeConfirmation).toHaveBeenCalledWith(expect.objectContaining({ userId: TEST_USER_ID, url: YT_URL, via: "api", appId: null, authorizationId: null }))
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(insertSpy).toHaveBeenCalledTimes(1))
    expect(insertSpy.mock.calls[0][0]).toMatchObject({ rights_confirmation_id: derived })
    await vi.waitFor(() => expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ confirmationId: derived, kind: "download_completed" })))
    // A session's download derives nothing, and is the only one counted without.
    await post({ url: YT_URL })
    expect(checkRightsConfirmation).toHaveBeenLastCalledWith(expect.objectContaining({ via: "session" }))
    expect(deriveAndConsumeConfirmation).toHaveBeenCalledTimes(1)
    expect(recordUnconfirmedImport).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ via: "session" }))
  })

  it("a connected app imports only with a scope that lets it write: one granted read scopes alone is refused before the rights check, one with a write scope stands on the authorization as the app", async () => {
    const readOnly = await app.inject({ method: "POST", url: "/v1/download-video", headers: { "x-app-scopes": "jobs:read presets:read" }, payload: { userId: TEST_USER_ID, url: YT_URL } })
    expect(readOnly.statusCode).toBe(403)
    expect(readOnly.json().error.code).toBe("insufficient_scope")
    expect(checkRightsConfirmation).not.toHaveBeenCalled()
    expect(deriveAndConsumeConfirmation).not.toHaveBeenCalled()

    vi.mocked(deriveAndConsumeConfirmation).mockResolvedValueOnce("7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e0a")
    const writer = await app.inject({ method: "POST", url: "/v1/download-video", headers: { "x-app-scopes": "jobs:read assets:write" }, payload: { userId: TEST_USER_ID, url: YT_URL } })
    expect(writer.statusCode).toBe(200)
    expect(deriveAndConsumeConfirmation).toHaveBeenCalledWith(
      expect.objectContaining({ via: "app", appId: "app-1", authorizationId: "11111111-1111-4111-8111-111111111111" }),
    )
  })

  it("a confirmation is spent only once the download is about to start: a refusal for another reason keeps it, a race on it gives the slot back", async () => {
    const confirmationId = "7f1d6c9a-7b1e-4c7a-9b1c-2f6b1a8d2e02"
    vi.mocked(checkRightsConfirmation).mockResolvedValue({ id: confirmationId } as never)
    vi.mocked(resolvesOnlyToPublicAddresses).mockResolvedValueOnce(false)
    const refused = await post({ url: "https://cdn.example.com/clip.mp4", confirmationId })
    expect(refused.statusCode).toBe(400)
    expect(consumeRightsConfirmation).not.toHaveBeenCalled()

    vi.mocked(consumeRightsConfirmation).mockRejectedValueOnce(new ContentRightsError("rights_confirmation_used", "Used already"))
    const raced = await post({ url: YT_URL, confirmationId })
    expect(raced.statusCode).toBe(403)
    expect(raced.json().error.code).toBe("rights_confirmation_used")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
    // The slot went back: the next download for the account starts at once.
    const next = await post({ url: YT_URL })
    expect(next.statusCode).toBe(200)
  })

  it("an insert failure must NOT fail the download — warn, no increment, video still delivered", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      insertSpy.mockResolvedValue({ error: { message: "insert exploded" } })

      const res = await post({ url: YT_URL })
      expect(res.statusCode).toBe(200)

      await vi.waitFor(() =>
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining("asset record insert failed"),
        ),
      )
      expect(updateStorageUsage).not.toHaveBeenCalled()
      // The background task's failure path always console.error-s
      // "[download-video] <id> failed:" — it must never have been entered.
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      warnSpy.mockRestore()
      errorSpy.mockRestore()
    }
  })
})

describe("POST /v1/download-video on a deployment that turned link imports off", () => {
  withLinkImportsOff()

  it("refuses before the site's policy, a slot or the download, with the one refusal", async () => {
    const { assertImportSourceAllowed } = await import("../../lib/import-source-policy.js")
    const res = await post({ url: YT_URL })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("link_imports_disabled")
    expect(assertImportSourceAllowed).not.toHaveBeenCalled()
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("a direct file on another site is refused the same way", async () => {
    const res = await post({ url: "https://example.com/clip.mp4" })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe("link_imports_disabled")
    expect(downloadYouTubeVideo).not.toHaveBeenCalled()
  })

  it("a file of this deployment's own storage is still downloaded", async () => {
    const res = await post({ url: "https://cdn.nodaro.test/uploads/videos/own.mp4" })
    expect(res.statusCode).toBe(200)
  })
})

// The progress stream is written raw (past lib/sse.ts), so each event passes the rule the stream
// funnel applies to an event's data: where the deployment hides its provider details, a failure
// names no provider; otherwise every byte as before.
describe("GET /v1/download-video/progress/:id — a failure's words where provider details are hidden", () => {
  const ID = "progress-hidden-1"
  const progress = () => app.inject({ method: "GET", url: `/v1/download-video/progress/${ID}` })
  const failed = () =>
    activeDownloads.set(ID, { userId: TEST_USER_ID, percent: 40, phase: "failed", error: "Apify actor failed: KIE_API_KEY is not set (https://api.apify.com/v2/x)" })

  afterEach(() => {
    activeDownloads.delete(ID)
    vi.unstubAllEnvs()
  })

  it("unset: the event as the download holds it", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
    failed()
    const res = await progress()
    expect(res.body).toBe(`data: ${JSON.stringify({ phase: "failed", percent: 40, error: "Apify actor failed: KIE_API_KEY is not set (https://api.apify.com/v2/x)" })}\n\n`)
  })

  it("hidden: the failure names no provider; its phase and percent as they were", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    failed()
    const res = await progress()
    expect(res.body).toBe(`data: ${JSON.stringify({ phase: "failed", percent: 40, error: "The provider actor failed: The provider key is not set (the provider)" })}\n\n`)
  })

  it("hidden: a finished download's links go on as they were", async () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    activeDownloads.set(ID, { userId: TEST_USER_ID, percent: 100, phase: "completed", videoUrl: "https://cdn.nodaro.test/videos/a.mp4", thumbnailUrl: "https://cdn.nodaro.test/images/a.jpg" })
    const res = await progress()
    expect(res.body).toBe(`data: ${JSON.stringify({ phase: "completed", percent: 100, videoUrl: "https://cdn.nodaro.test/videos/a.mp4", thumbnailUrl: "https://cdn.nodaro.test/images/a.jpg" })}\n\n`)
  })
})

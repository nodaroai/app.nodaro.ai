import { describe, it, expect, vi, beforeEach } from "vitest"

// ---- controllable provider -------------------------------------------------
const publishMock = vi.fn()
const commentMock = vi.fn()
const photoCopiesMock = vi.fn()
vi.mock("../tiktok-photos.js", async (original) => ({
  ...(await original<typeof import("../tiktok-photos.js")>()),
  tiktokPhotoCopies: (...args: unknown[]) => photoCopiesMock(...args),
}))
const testProvider = {
  id: "prov",
  label: "Prov",
  connectKind: "oauth2",
  capabilities: { schedule: true, comment: false, media: ["image"], refresh: "real" as string },
  oauth: {} as Record<string, unknown>,
  publisher: { publish: publishMock } as { publish: typeof publishMock; comment?: typeof commentMock },
  photoMaxBytes: undefined as number | undefined,
}
vi.mock("../providers/registry.js", () => ({
  getProvider: (id: string) => (id === "prov" || id === "tiktok" ? testProvider : null),
}))

const planProblemMock = vi.fn()
vi.mock("../tiktok-plan.js", () => ({ tiktokPlanProblem: (...args: unknown[]) => planProblemMock(...args) }))

// ---- crypto stand-ins (reversible, assertable) ------------------------------
vi.mock("../encryption.js", () => ({
  encryptToken: (s: string) => `enc:${s}`,
  decryptToken: (s: string) => s.replace(/^enc:/, ""),
}))

const refreshMock = vi.fn()
vi.mock("../oauth.js", () => ({
  refreshAccessToken: (...args: unknown[]) => refreshMock(...args),
}))

// ---- one refresh at a time (Redis) ------------------------------------------
vi.mock("../refresh-lock.js", () => ({ withRefreshLock: (_id: string, run: () => unknown) => run() }))

// ---- photo fitting (its own suite: photo-fit.test.ts) -------------------------
const fitRequestPhotosMock = vi.fn()
const discardPhotoCopiesMock = vi.fn()
vi.mock("../photo-fit.js", () => ({
  fitRequestPhotos: (...args: unknown[]) => fitRequestPhotosMock(...args),
  discardPhotoCopies: (...args: unknown[]) => discardPhotoCopiesMock(...args),
}))

// ---- recording supabase fake ------------------------------------------------
let connectionRows: Array<Record<string, unknown>> = []
const updates: Array<{ table: string; patch: Record<string, unknown> }> = []
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = (ret: unknown) => Object.assign(b, ret)
      chain({
        select: () => b,
        eq: () => b,
        limit: () => b,
        update: (patch: Record<string, unknown>) => {
          updates.push({ table, patch })
          return b
        },
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: table === "social_connections" ? connectionRows : [], error: null }).then(resolve),
      })
      return b
    },
  },
}))

import { executePublish, NotConnectedError, UnknownOutcomeError } from "../execute-publish.js"
import { BadBodyError, NotPublishedError, RefreshTokenError } from "../providers/types.js"

const future = new Date(Date.now() + 3600_000).toISOString()
const past = new Date(Date.now() - 3600_000).toISOString()

function conn(overrides: Record<string, unknown> = {}) {
  return {
    id: "c1",
    user_id: "u1",
    platform: "prov",
    access_token_encrypted: "enc:tok-live",
    refresh_token_encrypted: null,
    token_expires_at: future,
    metadata: {},
    ...overrides,
  }
}

beforeEach(() => {
  publishMock.mockReset()
  planProblemMock.mockReset().mockResolvedValue(null)
  refreshMock.mockReset()
  fitRequestPhotosMock.mockReset().mockImplementation(async (request: unknown) => ({ request, copies: [] }))
  discardPhotoCopiesMock.mockReset().mockResolvedValue(undefined)
  updates.length = 0
  connectionRows = []
  testProvider.capabilities.refresh = "real"
  testProvider.photoMaxBytes = undefined
})

describe("executePublish and the plan rule for TikTok", () => {
  const post = (platform: string, extraMetadata?: Record<string, unknown>) =>
    executePublish({
      userId: "u1", platform, jobId: "job-1", extraMetadata, billingContext: { payer: "user", userId: "u1" },
      request: { action: "post-video", mediaUrl: "https://media.test/v.mp4" },
    })
  beforeEach(() => {
    connectionRows = [conn()]
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1" })
  })

  it("sends nothing when the plan does not allow the post", async () => {
    planProblemMock.mockResolvedValue("needs a paid plan")
    const refused = post("tiktok")
    await expect(refused).rejects.toBeInstanceOf(BadBodyError)
    await expect(refused).rejects.toThrow("needs a paid plan")
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("asks with the payer and the video", async () => {
    await post("tiktok")
    expect(planProblemMock).toHaveBeenCalledWith({
      userId: "u1", billingContext: { payer: "user", userId: "u1" }, mediaUrl: "https://media.test/v.mp4",
    })
    expect(publishMock).toHaveBeenCalledOnce()
  })

  it("still follows a post that was already sent", async () => {
    planProblemMock.mockResolvedValue("needs a paid plan")
    await post("tiktok", { submittedPostId: "sent-1" })
    expect(publishMock).toHaveBeenCalledOnce()
  })

  it("does not ask for another network", async () => {
    await post("prov")
    expect(planProblemMock).not.toHaveBeenCalled()
  })
})

describe("executePublish", () => {
  it("publishes with the decrypted token and returns platform ids", async () => {
    connectionRows = [conn()]
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1", platformPostUrl: "https://x/p1" })

    const res = await executePublish({
      userId: "u1",
      platform: "prov",
      jobId: "job-1",
      request: { action: "post-image" },
    })
    expect(res).toEqual({ connectionId: "c1", platformPostId: "p1", platformPostUrl: "https://x/p1" })
    expect(publishMock).toHaveBeenCalledWith("tok-live", { action: "post-image" }, expect.any(Object))
  })

  it("throws NotConnectedError when no row matches", async () => {
    connectionRows = []
    await expect(
      executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } }),
    ).rejects.toBeInstanceOf(NotConnectedError)
  })

  it("wraps a mid-call throw as UnknownOutcomeError (never blind-retry)", async () => {
    connectionRows = [conn()]
    publishMock.mockRejectedValue(new Error("socket hang up"))
    await expect(
      executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } }),
    ).rejects.toBeInstanceOf(UnknownOutcomeError)
  })

  it("rethrows NotPublishedError untouched — a PROVEN non-publish is never 'may have published'", async () => {
    connectionRows = [conn()]
    publishMock.mockRejectedValue(
      new NotPublishedError("Instagram publish failed: media still not ready (code 9007)"),
    )

    const err = await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })
      .then(() => null)
      .catch((e) => e)

    expect(err).toBeInstanceOf(NotPublishedError)
    expect(err).not.toBeInstanceOf(UnknownOutcomeError)
    // The exact regression: 9007 used to reach the user as "MAY have been published".
    expect((err as Error).message).not.toMatch(/MAY have been published/)
  })

  it("rethrows a publisher-thrown BadBodyError untouched", async () => {
    connectionRows = [conn()]
    publishMock.mockRejectedValue(new BadBodyError("Instagram media processing failed (status_code=ERROR)"))
    await expect(
      executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } }),
    ).rejects.toBeInstanceOf(BadBodyError)
  })

  it("maps a definitive platform rejection to BadBodyError", async () => {
    connectionRows = [conn()]
    publishMock.mockResolvedValue({ success: false, error: "Caption too long" })
    await expect(
      executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } }),
    ).rejects.toBeInstanceOf(BadBodyError)
  })

  it("expired + no refresh on a reconnect provider -> RefreshTokenError(token_expired) + reconnect_needed", async () => {
    testProvider.capabilities.refresh = "reconnect"
    connectionRows = [conn({ token_expires_at: past })]

    const err = await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })
      .then(() => null)
      .catch((e) => e)
    expect(err).toBeInstanceOf(RefreshTokenError)
    expect((err as { code?: string }).code).toBe("token_expired")
    expect(updates.some((u) => u.table === "social_connections" && u.patch.reconnect_needed === true)).toBe(true)
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("expired + refresh succeeds -> publishes with the NEW token and stores it", async () => {
    connectionRows = [conn({ token_expires_at: past, refresh_token_encrypted: "enc:refresh-1" })]
    refreshMock.mockResolvedValue({ accessToken: "tok-new", refreshToken: "refresh-2", expiresIn: 3600 })
    publishMock.mockResolvedValue({ success: true })

    await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })

    expect(refreshMock).toHaveBeenCalledWith(testProvider, "refresh-1")
    expect(publishMock).toHaveBeenCalledWith("tok-new", expect.any(Object), expect.any(Object))
    const tokenUpdate = updates.find((u) => u.patch.access_token_encrypted === "enc:tok-new")
    expect(tokenUpdate).toBeDefined()
    expect(tokenUpdate!.patch.refresh_token_encrypted).toBe("enc:refresh-2")
    expect(tokenUpdate!.patch.reconnect_needed).toBe(false)
  })

  it("about to expire -> refreshed first when it can be, and used as it is when it cannot or the refresh fails", async () => {
    const soon = new Date(Date.now() + 60_000).toISOString()
    const publishedWith = async () => {
      publishMock.mockClear()
      await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })
      return publishMock.mock.calls[0][0]
    }
    publishMock.mockResolvedValue({ success: true })

    connectionRows = [conn({ token_expires_at: soon, refresh_token_encrypted: "enc:refresh-1" })]
    refreshMock.mockResolvedValueOnce({ accessToken: "tok-new", expiresIn: 3600 })
    expect(await publishedWith()).toBe("tok-new")
    refreshMock.mockRejectedValueOnce(new Error("busy"))
    expect(await publishedWith()).toBe("tok-live")

    refreshMock.mockClear()
    connectionRows = [conn({ token_expires_at: soon })]
    expect(await publishedWith()).toBe("tok-live")
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it("expired + refresh fails -> RefreshTokenError(refresh_failed)", async () => {
    connectionRows = [conn({ token_expires_at: past, refresh_token_encrypted: "enc:refresh-1" })]
    refreshMock.mockRejectedValue(new Error("invalid_grant"))

    const err = await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })
      .then(() => null)
      .catch((e) => e)
    expect(err).toBeInstanceOf(RefreshTokenError)
    expect((err as { code?: string }).code).toBe("refresh_failed")
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("decrypts the page token and merges extra metadata", async () => {
    connectionRows = [conn({ metadata: { page_access_token: "enc:page-tok", page_id: "pg" } })]
    publishMock.mockResolvedValue({ success: true })

    await executePublish({
      userId: "u1",
      platform: "prov",
      jobId: "job-1",
      request: { action: "post-image" },
      extraMetadata: { chatId: "42" },
    })
    const metadata = publishMock.mock.calls[0]![2] as Record<string, unknown>
    expect(metadata.page_access_token).toBe("page-tok")
    expect(metadata.page_id).toBe("pg")
    expect(metadata.chatId).toBe("42")
  })
})

describe("executePublish: photos over the network's byte limit", () => {
  const BIG = { action: "post-image", mediaUrl: "https://cdn.test/images/big.png" }
  const COPY = "https://cdn.test/tmp/provider-input/job-9/social-photo-1.jpg"

  it("fits the photos to the network's limit, in the job's scratch folder, and posts the fitted request", async () => {
    connectionRows = [conn()]
    testProvider.photoMaxBytes = 8_000_000
    const fitted = { action: "post-image", mediaUrl: COPY }
    fitRequestPhotosMock.mockResolvedValue({ request: fitted, copies: [COPY] })
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1" })

    await executePublish({ userId: "u1", platform: "prov", jobId: "job-9", request: BIG })

    expect(fitRequestPhotosMock).toHaveBeenCalledWith(BIG, 8_000_000, "job-9", { deadlineMs: undefined })
    expect(publishMock).toHaveBeenCalledWith("tok-live", fitted, expect.any(Object))
    expect(discardPhotoCopiesMock).toHaveBeenCalledWith([COPY], "job-9")
    // The copy goes only once the network has answered: it fetches the photo during the call.
    expect(publishMock.mock.invocationCallOrder[0]!).toBeLessThan(discardPhotoCopiesMock.mock.invocationCallOrder[0]!)
  })

  it("asks for no fitting on a network that declares no photo limit", async () => {
    connectionRows = [conn()]
    publishMock.mockResolvedValue({ success: true })

    await executePublish({ userId: "u1", platform: "prov", jobId: "job-9", request: BIG })

    expect(fitRequestPhotosMock).toHaveBeenCalledWith(BIG, undefined, "job-9", { deadlineMs: undefined })
    expect(publishMock).toHaveBeenCalledWith("tok-live", BIG, expect.any(Object))
  })

  it("holds the fitting to the deadline a caller that must answer has set", async () => {
    connectionRows = [conn()]
    testProvider.photoMaxBytes = 8_000_000
    publishMock.mockResolvedValue({ success: true })
    const deadline = Date.now() + 250_000

    await executePublish({
      userId: "u1",
      platform: "prov",
      jobId: "job-9",
      request: BIG,
      extraMetadata: { publishDeadlineMs: deadline },
    })

    expect(fitRequestPhotosMock).toHaveBeenCalledWith(BIG, 8_000_000, "job-9", { deadlineMs: deadline })
  })

  it("discards the copies when the call fails too", async () => {
    connectionRows = [conn()]
    testProvider.photoMaxBytes = 8_000_000
    fitRequestPhotosMock.mockResolvedValue({ request: { action: "post-image", mediaUrl: COPY }, copies: [COPY] })
    publishMock.mockRejectedValue(new Error("socket hang up"))

    await expect(executePublish({ userId: "u1", platform: "prov", jobId: "job-9", request: BIG })).rejects.toBeInstanceOf(
      UnknownOutcomeError,
    )
    expect(discardPhotoCopiesMock).toHaveBeenCalledWith([COPY], "job-9")
  })

  it("reports a photo it could not prepare as NOT published: the network was never called", async () => {
    connectionRows = [conn()]
    testProvider.photoMaxBytes = 8_000_000
    fitRequestPhotosMock.mockRejectedValue(new NotPublishedError("Could not store the photo. The post was NOT published."))

    const err = await executePublish({ userId: "u1", platform: "prov", jobId: "job-9", request: BIG })
      .then(() => null)
      .catch((e) => e)

    expect(err).toBeInstanceOf(NotPublishedError)
    expect(err).not.toBeInstanceOf(UnknownOutcomeError)
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("uses the token another call saved when its own refresh lost the race", async () => {
    connectionRows = [conn({ token_expires_at: past, refresh_token_encrypted: "enc:r1" })]
    refreshMock.mockImplementation(async () => {
      // The other call refreshed first: its new token is in the row, ours is refused.
      connectionRows = [conn({ access_token_encrypted: "enc:tok-new" })]
      throw new Error("invalid_grant")
    })
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1" })

    await executePublish({ userId: "u1", platform: "prov", jobId: "job-1", request: { action: "post-image" } })
    expect(publishMock).toHaveBeenCalledWith("tok-new", expect.anything(), expect.any(Object))
  })
})

describe("a first comment", () => {
  const send = (over: Record<string, unknown> = {}) =>
    executePublish({
      userId: "u1", platform: "prov", connectionId: "c1", jobId: "job-1",
      request: { action: "first-comment", caption: "more" }, commentOn: "99", ...over,
    })
  beforeEach(() => {
    connectionRows = [conn()]
    commentMock.mockReset().mockResolvedValue({ success: true, platformPostId: "100" })
    testProvider.publisher.comment = commentMock
  })

  it("is sent under its post, never as a post", async () => {
    await expect(send()).resolves.toMatchObject({ platformPostId: "100" })
    expect(commentMock).toHaveBeenCalledWith("tok-live", { postId: "99", text: "more" }, expect.any(Object))
    expect(publishMock).not.toHaveBeenCalled()
  })

  it.each([
    ["names no post", { commentOn: undefined }],
    ["has no words", { request: { action: "first-comment", caption: " " } }],
  ])("is refused when it %s", async (_why, over) => {
    await expect(send(over)).rejects.toBeInstanceOf(BadBodyError)
    expect(commentMock).not.toHaveBeenCalled()
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("is refused on a network that sends none", async () => {
    delete testProvider.publisher.comment
    await expect(send()).rejects.toBeInstanceOf(BadBodyError)
    expect(publishMock).not.toHaveBeenCalled()
  })

  it("is recorded before it is sent, and not sent when that fails", async () => {
    const onSending = vi.fn().mockRejectedValue(new Error("db down"))
    const err = await send({ extraMetadata: { onSending } }).catch((e: unknown) => e)
    expect(err).not.toBeInstanceOf(UnknownOutcomeError)
    expect(commentMock).not.toHaveBeenCalled()
  })

  it("that may have been added is an unknown outcome, in its own words", async () => {
    commentMock.mockRejectedValue(new Error("socket hang up"))
    const err = await send().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UnknownOutcomeError)
    expect((err as Error).message).toMatch(/comment MAY have been added/)
  })
})

describe("the pictures of a TikTok post", () => {
  const copies = ["https://cdn.test/copy.jpg"]
  const send = (extraMetadata?: Record<string, unknown>) =>
    executePublish({ userId: "u1", platform: "tiktok", jobId: "job-1", extraMetadata, request: { action: "post-image", mediaItems: [{ type: "photo", url: "https://cdn.test/a.png" }] } })
  beforeEach(() => {
    connectionRows = [conn()]
    photoCopiesMock.mockReset().mockImplementation(async (request: object) => ({ request: { ...request, mediaItems: [{ type: "photo", url: copies[0] }] }, copies }))
  })

  it("are judged by the plan rule, sent as copies, and the copies deleted once TikTok is done", async () => {
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1" })
    await send()
    expect(planProblemMock).toHaveBeenCalledWith(expect.objectContaining({ pictureUrls: ["https://cdn.test/a.png"] }))
    expect(publishMock.mock.calls[0]![1]).toMatchObject({ mediaItems: [{ url: copies[0] }] })
    expect(discardPhotoCopiesMock).toHaveBeenCalledWith(copies, "job-1")
  })

  it("are kept while TikTok may still be downloading them", async () => {
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1", processing: true })
    await send()
    publishMock.mockRejectedValue(new Error("socket hang up"))
    await expect(send()).rejects.toBeInstanceOf(UnknownOutcomeError)
    expect(discardPhotoCopiesMock).not.toHaveBeenCalled()
    publishMock.mockRejectedValue(new BadBodyError("refused"))
    await expect(send()).rejects.toBeInstanceOf(BadBodyError)
    expect(discardPhotoCopiesMock).toHaveBeenCalledOnce()
  })

  it("are not copied again for a post that was already sent", async () => {
    publishMock.mockResolvedValue({ success: true, platformPostId: "p1" })
    await send({ submittedPostId: "sent-1" })
    expect(photoCopiesMock).not.toHaveBeenCalled()
  })
})

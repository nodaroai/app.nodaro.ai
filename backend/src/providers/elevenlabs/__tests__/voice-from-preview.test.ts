/**
 * Saving a Voice Design preview as a voice at the speech provider, asking
 * whether the account holds a voice, and removing one: the request each sends,
 * and how each provider answer reads.
 *
 * The bodies marked OBSERVED are the provider's own answers, as it gave them on
 * 2026-12-01 (ids and request ids replaced). The others are shapes it documents
 * or wordings this file allows for.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { ELEVENLABS_API_KEY: "test-eleven-key", ELEVENLABS_BASE_URL: "https://api.elevenlabs.io", EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))
// The egress's pauses before re-sending a request that never left resolve at once.
vi.mock("@/lib/sleep.js", () => ({ sleep: vi.fn(async () => undefined) }))

import {
  createVoiceFromPreview,
  deleteProviderVoice,
  providerVoiceExists,
  saveFailureOf,
  VoiceAlreadySavedError,
  VoicePreviewBusyError,
  VoicePreviewGoneError,
  VoiceSaveFailedError,
  VoiceStoreFullError,
} from "../voice-from-preview.js"

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

const PREVIEW = "previewAAAAbbbbCCCC1"
const VOICE = "voiceDDDDeeeeFFFFggg2"
const INPUT = { generatedVoiceId: PREVIEW, name: "Narrator", description: "A warm, low narrator with a soft accent" }

/** OBSERVED: a preview the provider does not have. */
const UNKNOWN_PREVIEW = {
  detail: {
    type: "validation_error",
    code: "invalid_voice_id",
    message: `No voice preview found with generated_voice_id '${PREVIEW}'. Please check that you are sending the correct generated_voice_id.`,
    status: "invalid_generated_voice_id",
    request_id: "req_1",
    param: "generated_voice_id",
  },
}
/** OBSERVED: a preview that is already a voice of the account. */
const ALREADY_A_VOICE = {
  detail: {
    type: "validation_error",
    code: "invalid_parameters",
    message: `Voice '${PREVIEW}' has already been created.`,
    status: "invalid_parameters",
    request_id: "req_2",
    param: "generated_voice_id",
  },
}
/** OBSERVED: speech with an id the account holds no voice for (404). */
const VOICE_NOT_FOUND = {
  detail: { type: "not_found", code: "voice_not_found", message: `A voice with voice_id '${VOICE}' was not found.`, status: "voice_not_found", request_id: "req_3" },
}
/** OBSERVED: deleting a voice that is already gone (400). */
const VOICE_ALREADY_GONE = {
  detail: { type: "not_found", code: "voice_not_found", message: `A voice with ID '${VOICE}' was not found.`, status: "voice_does_not_exist", request_id: "req_4" },
}

describe("createVoiceFromPreview", () => {
  it("posts the preview, the name and the description, and answers the voice's id", async () => {
    fetchMock.mockResolvedValueOnce(json({ voice_id: VOICE, name: "Narrator", preview_url: "https://storage.example.com/p.mp3" }))
    const voice = await createVoiceFromPreview(INPUT)
    expect(voice).toEqual({ voiceId: VOICE, previewUrl: "https://storage.example.com/p.mp3" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("https://api.elevenlabs.io/v1/text-to-voice")
    expect(init.method).toBe("POST")
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("test-eleven-key")
    expect(JSON.parse(String(init.body))).toEqual({
      voice_name: "Narrator",
      voice_description: "A warm, low narrator with a soft accent",
      generated_voice_id: PREVIEW,
    })
  })

  it("answers no preview link when the provider sends none", async () => {
    fetchMock.mockResolvedValueOnce(json({ voice_id: VOICE, preview_url: null }))
    expect(await createVoiceFromPreview(INPUT)).toEqual({ voiceId: VOICE, previewUrl: null })
  })

  it.each([
    ["OBSERVED: the provider has no such preview", 400, UNKNOWN_PREVIEW],
    ["a 404", 404, { detail: { status: "voice_not_found", message: "not found" } }],
    ["a 400 that says the generated voice does not exist", 400, { detail: { status: "generated_voice_not_found", message: "The generated voice does not exist." } }],
    ["a 400 that says the preview expired", 400, { detail: { status: "invalid_request", message: "This voice preview has expired." } }],
    ["a validation answer naming the preview id", 422, { detail: [{ loc: ["body", "generated_voice_id"], msg: "Invalid id", type: "value_error" }] }],
  ])("reads %s as a preview that is no longer there", async (_label, status, body) => {
    fetchMock.mockResolvedValueOnce(json(body, status))
    await expect(createVoiceFromPreview(INPUT)).rejects.toBeInstanceOf(VoicePreviewGoneError)
  })

  it("OBSERVED: reads a preview that is already a voice as that, never as a preview that is gone", async () => {
    fetchMock.mockResolvedValueOnce(json(ALREADY_A_VOICE, 400))
    await expect(createVoiceFromPreview(INPUT)).rejects.toBeInstanceOf(VoiceAlreadySavedError)
  })

  it("does not blame the preview for a refusal about the name", async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: [{ loc: ["body", "voice_name"], msg: "String too long", type: "string_too_long", input: "a preview of the name" }] }, 422))
    await expect(createVoiceFromPreview(INPUT)).rejects.toBeInstanceOf(VoiceSaveFailedError)
    fetchMock.mockResolvedValueOnce(json({ detail: { type: "validation_error", code: "invalid_parameters", message: "voice_name is too long.", status: "invalid_parameters", param: "voice_name" } }, 400))
    await expect(createVoiceFromPreview(INPUT)).rejects.toBeInstanceOf(VoiceSaveFailedError)
  })

  it("reads the provider's 409 as a preview still being prepared", async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: { status: "generation_in_progress", message: "A generation for this preview is already in progress. Retry the request." } }, 409))
    await expect(createVoiceFromPreview(INPUT)).rejects.toBeInstanceOf(VoicePreviewBusyError)
  })

  it.each([
    ["no free voice slot", 400, { detail: { status: "voice_limit_reached", message: "You have reached your maximum amount of custom voices (30 / 30)." } }],
    ["no voice addition left this period", 400, { detail: { status: "voice_add_edit_limit_reached", message: "You have reached the limit of voice add/edit operations." } }],
  ])("reads %s as an account with no room, keeping the provider's words for the log", async (_label, status, body) => {
    fetchMock.mockResolvedValueOnce(json(body, status))
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceStoreFullError)
    expect((err as VoiceStoreFullError).internalDetails).toContain(String(status))
    expect((err as Error).message).not.toMatch(/30 \/ 30|add\/edit/)
  })

  it("a rate limit is not an account with no room", async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: { status: "rate_limit_exceeded", message: "voice_limit_reached soon" } }, 429))
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).status).toBe(429)
  })

  it("a refusal of the provider made no voice, and its words stay out of the message", async () => {
    fetchMock.mockResolvedValueOnce(json({ detail: { status: "internal", message: "boom" } }, 500))
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).status).toBe(500)
    expect((err as VoiceSaveFailedError).voiceMayExist).toBe(false)
    expect((err as VoiceSaveFailedError).internalDetails).toContain("boom")
    expect((err as Error).message).not.toContain("boom")
  })

  it("a call that never connected made no voice", async () => {
    // undici's own shape for a name that does not resolve: sent again, then given up.
    const notFound = Object.assign(new Error("getaddrinfo ENOTFOUND api.elevenlabs.io"), { code: "ENOTFOUND", syscall: "getaddrinfo" })
    fetchMock.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: notFound }))
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).status).toBeUndefined()
    expect((err as VoiceSaveFailedError).voiceMayExist).toBe(false)
    expect((err as VoiceSaveFailedError).internalDetails).toContain("ENOTFOUND")
  })

  // Provider network failures (decided 2026-12-10): a connection that dropped
  // after the request left may still have saved the voice.
  it("after the connection dropped mid-request, the voice may exist", async () => {
    const closed = Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" })
    fetchMock.mockRejectedValue(Object.assign(new TypeError("fetch failed"), { cause: closed }))
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).voiceMayExist).toBe(true)
    expect((err as VoiceSaveFailedError).internalDetails).toContain("UND_ERR_SOCKET")
  })

  it.each([
    ["an answer that is not JSON", () => new Response("<html>ok</html>", { status: 200 })],
    ["an answer with no voice id", () => json({ name: "Narrator" })],
  ])("after a success it cannot read (%s), the voice may exist", async (_label, response) => {
    fetchMock.mockResolvedValueOnce(response())
    const err = await createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).voiceMayExist).toBe(true)
  })

  it("after it gave up waiting, the voice may exist", async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")))
        }),
    )
    const pending = createVoiceFromPreview(INPUT).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(60_000)
    const err = await pending
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).voiceMayExist).toBe(true)
    expect((err as VoiceSaveFailedError).internalDetails).toMatch(/timed out after 60s/)
  })
})

describe("saveFailureOf", () => {
  it("reads the provider's own two refusals about the preview apart", () => {
    expect(saveFailureOf(400, JSON.stringify(UNKNOWN_PREVIEW))).toBeInstanceOf(VoicePreviewGoneError)
    expect(saveFailureOf(400, JSON.stringify(ALREADY_A_VOICE))).toBeInstanceOf(VoiceAlreadySavedError)
  })

  it("leaves an answer it does not know as a plain failure, with its status", () => {
    const err = saveFailureOf(400, JSON.stringify({ detail: { status: "something_else", message: "No." } }))
    expect(err).toBeInstanceOf(VoiceSaveFailedError)
    expect((err as VoiceSaveFailedError).status).toBe(400)
  })
})

describe("providerVoiceExists", () => {
  it("asks for the voice by its id, and says it is there", async () => {
    fetchMock.mockResolvedValueOnce(json({ voice_id: VOICE, name: "Narrator" }))
    expect(await providerVoiceExists(VOICE)).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`https://api.elevenlabs.io/v1/voices/${VOICE}`)
    expect(init.method).toBe("GET")
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("test-eleven-key")
  })

  it("OBSERVED: says it is not there for the provider's not-found answer", async () => {
    fetchMock.mockResolvedValueOnce(json(VOICE_NOT_FOUND, 404))
    expect(await providerVoiceExists(VOICE)).toBe(false)
  })

  it.each([
    ["the provider refuses the key", () => json({ detail: { status: "invalid_api_key" } }, 401)],
    ["the provider fails", () => json({ detail: "boom" }, 500)],
  ])("cannot say when %s", async (_label, response) => {
    fetchMock.mockResolvedValueOnce(response())
    expect(await providerVoiceExists(VOICE)).toBeUndefined()
  })

  it("cannot say when the provider is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("socket hang up"))
    expect(await providerVoiceExists(VOICE)).toBeUndefined()
  })
})

describe("deleteProviderVoice", () => {
  it("OBSERVED: deletes the voice by its id", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "ok" }))
    expect(await deleteProviderVoice(VOICE)).toBe(true)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`https://api.elevenlabs.io/v1/voices/${VOICE}`)
    expect(init.method).toBe("DELETE")
    expect((init.headers as Record<string, string>)["xi-api-key"]).toBe("test-eleven-key")
  })

  it("escapes an id it puts in the address", async () => {
    fetchMock.mockResolvedValueOnce(json({ status: "ok" }))
    await deleteProviderVoice("a/b?c")
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe("https://api.elevenlabs.io/v1/voices/a%2Fb%3Fc")
  })

  it("OBSERVED: a voice that is already gone counts as removed", async () => {
    fetchMock.mockResolvedValueOnce(json(VOICE_ALREADY_GONE, 400))
    expect(await deleteProviderVoice(VOICE)).toBe(true)
  })

  it.each([
    ["the provider refuses the key", () => json({ detail: { status: "invalid_api_key" } }, 401)],
    ["the provider fails", () => json({ detail: "boom" }, 500)],
  ])("is false when %s: the voice is still there", async (_label, response) => {
    fetchMock.mockResolvedValueOnce(response())
    expect(await deleteProviderVoice(VOICE)).toBe(false)
  })

  it("is false, and never throws, when the provider is unreachable", async () => {
    fetchMock.mockRejectedValueOnce(new Error("socket hang up"))
    expect(await deleteProviderVoice(VOICE)).toBe(false)
  })
})

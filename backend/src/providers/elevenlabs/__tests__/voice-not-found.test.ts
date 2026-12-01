/**
 * A voice the speech provider does not have: one clear sentence, the same on
 * every lane that names a voice (speech, voice changer, dialogue), final on its
 * first attempt, and never the provider's raw answer.
 */
import { describe, it, expect, vi, afterEach } from "vitest"

vi.mock("@/lib/config.js", () => ({
  config: { ELEVENLABS_API_KEY: "test-eleven-key", ELEVENLABS_BASE_URL: "https://api.elevenlabs.io", EDITION: "cloud" },
  hasCredits: () => true,
  isCloud: () => true,
  isCommunity: () => false,
  isBusiness: () => false,
  hasAdmin: () => true,
}))

import { isDeterministicJobError } from "../../../lib/deterministic-job-error.js"
import { isRetryableFailure } from "../../../lib/mcp/tools/_job-error.js"
import {
  VOICE_NOT_FOUND_CODE,
  VoiceNotFoundError,
  isVoiceNotFoundResponse,
  voiceNotFoundMessage,
} from "../voice-not-found.js"
import { directVoiceChanger } from "../voice-changer.js"
import { directElevenLabsDialogue } from "../direct-dialogue.js"
import { directElevenLabsTTS } from "../direct-tts.js"

const NOT_FOUND_BODY = JSON.stringify({ detail: { status: "voice_not_found", message: "A voice with the voice_id previewAAAAbbbbCCCC1 was not found." } })
const INVALID_ID_BODY = JSON.stringify({ detail: { status: "invalid_uid", message: "An invalid ID has been received: 'Narrator'. Make sure to provide a correct one." } })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("isVoiceNotFoundResponse", () => {
  it("reads the provider's two answers for a voice it does not have", () => {
    expect(isVoiceNotFoundResponse(404, NOT_FOUND_BODY)).toBe(true)
    expect(isVoiceNotFoundResponse(400, INVALID_ID_BODY)).toBe(true)
  })

  it("is not fooled by another failure", () => {
    expect(isVoiceNotFoundResponse(404, "not found")).toBe(false)
    expect(isVoiceNotFoundResponse(500, NOT_FOUND_BODY)).toBe(false)
    expect(isVoiceNotFoundResponse(429, JSON.stringify({ detail: { status: "too_many_concurrent_requests" } }))).toBe(false)
    expect(isVoiceNotFoundResponse(401, JSON.stringify({ detail: { status: "invalid_api_key" } }))).toBe(false)
  })
})

describe("voiceNotFoundMessage", () => {
  it("names the voice and says a Voice Design id is a preview", () => {
    const message = voiceNotFoundMessage("previewAAAAbbbbCCCC1")
    expect(message).toContain('Voice "previewAAAAbbbbCCCC1" was not found')
    expect(message).toContain("Voice Design is a preview, not a voice")
    expect(message).toContain("Pick a different voice")
  })

  it("speaks of a voice in general when the lane cannot name which one", () => {
    expect(voiceNotFoundMessage(undefined)).toMatch(/^A voice in this request was not found/)
  })

  it("never carries the provider's raw answer", () => {
    expect(voiceNotFoundMessage("abc")).not.toMatch(/[{}]|detail|status/)
  })
})

describe("VoiceNotFoundError", () => {
  it("is final on its first attempt and carries a code", () => {
    const err = new VoiceNotFoundError("Narrator")
    expect(err.code).toBe(VOICE_NOT_FOUND_CODE)
    expect(err.voice).toBe("Narrator")
    expect(err.message).toBe(voiceNotFoundMessage("Narrator"))
    expect(isDeterministicJobError(err)).toBe(true)
    expect(err).toBeInstanceOf(VoiceNotFoundError)
  })

  it("reads as a failure the same request will repeat", () => {
    expect(isRetryableFailure(new VoiceNotFoundError("Narrator").message)).toBe(false)
    expect(isRetryableFailure(voiceNotFoundMessage(undefined))).toBe(false)
  })
})

describe("the lanes that name a voice", () => {
  it("the voice changer answers a missing voice with the sentence, not the provider's JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(NOT_FOUND_BODY, { status: 404 })))
    const failure = await directVoiceChanger(Buffer.from("input"), "previewAAAAbbbbCCCC1").catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(VoiceNotFoundError)
    expect((failure as Error).message).toBe(voiceNotFoundMessage("previewAAAAbbbbCCCC1"))
    expect((failure as Error).message).not.toContain("detail")
  })

  it("the voice changer answers a name that is no voice id the same way", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(INVALID_ID_BODY, { status: 400 })))
    await expect(directVoiceChanger(Buffer.from("input"), "Narrator")).rejects.toThrow(voiceNotFoundMessage("Narrator"))
  })

  it("the voice changer keeps every other failure as it was", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream exploded", { status: 500 })))
    await expect(directVoiceChanger(Buffer.from("input"), "Rachel")).rejects.toThrow(/Voice Changer failed \(500\): upstream exploded/)
  })

  it("speech answers a missing voice with the same sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(NOT_FOUND_BODY, { status: 404 })))
    const failure = await directElevenLabsTTS("hi", "previewAAAAbbbbCCCC1").catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(VoiceNotFoundError)
    expect((failure as Error).message).toBe(voiceNotFoundMessage("previewAAAAbbbbCCCC1"))
  })

  it("speech answers a name that is no voice id the same way", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(INVALID_ID_BODY, { status: 400 })))
    await expect(directElevenLabsTTS("hi", "Narrator")).rejects.toThrow(voiceNotFoundMessage("Narrator"))
  })

  it("a dialogue answers a missing voice without naming one it cannot tell", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(NOT_FOUND_BODY, { status: 404 })))
    const failure = await directElevenLabsDialogue([
      { text: "Hello", voice: "Rachel" },
      { text: "Hi", voice: "previewAAAAbbbbCCCC1" },
    ]).catch((err: unknown) => err)
    expect(failure).toBeInstanceOf(VoiceNotFoundError)
    expect((failure as Error).message).toBe(voiceNotFoundMessage(undefined))
  })
})

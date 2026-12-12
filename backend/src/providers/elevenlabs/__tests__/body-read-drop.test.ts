/**
 * A connection that drops while an ElevenLabs answer's body arrives (decided
 * 2026-12-11). The request was answered, so for a call that starts paid work
 * (speech, a transcript, a dub) the work was made and billed: the failure is a
 * typed `ProviderTransportError` carrying the may-have-started-work mark (the
 * worker ends the job once, refunded, instead of sending it again,
 * `workers/ambiguous-send.ts`), with a readable message and none of the
 * transport's words. A read (a dub's status) drops like any other read. A
 * malformed body is not a network failure and keeps its own error.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("../../../lib/config.js", () => ({ config: { ELEVENLABS_API_KEY: "test-key" }, isBusiness: () => false, isCloud: () => false, hasCredits: () => false }))
vi.mock("../../../lib/sleep.js", () => ({ sleep: vi.fn(async () => undefined) }))

import { directElevenLabsTTS, directElevenLabsTTSWithTimestamps } from "../direct-tts.js"
import { directSpeechToText } from "../direct-stt.js"
import { pollDubbingStatus, startDubbing } from "../dubbing.js"
import { isProviderTransportError } from "../../transport-error.js"
import { mayHaveStartedProviderWork } from "../../../lib/network-errors.js"
import { providerDetailOf } from "../../../lib/provider-error-detail.js"
import { userFacingMessage } from "../../../lib/user-facing-error.js"

/** What undici throws when the connection closes in the middle of a body. */
const terminated = () => Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }) })

/** A 200 whose body is cut while it arrives (every way of reading it). */
function cutAnswer(contentType: string): Response {
  const res = new Response("partial", { status: 200, headers: { "content-type": contentType } })
  vi.spyOn(res, "arrayBuffer").mockRejectedValue(terminated())
  vi.spyOn(res, "json").mockRejectedValue(terminated())
  vi.spyOn(res, "text").mockRejectedValue(terminated())
  return res
}

let voice = 0
/** A fresh voice per call: the stored-settings lookup is cached per voice. */
const freshVoice = () => `BodyCutVoice${String(++voice).padStart(8, "0")}`

/** `fetch`: the voice-settings lookup is unavailable, every other call answers `answer()`. */
function stubFetch(answer: () => Response) {
  const sends: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).endsWith("/settings")) return new Response("unavailable", { status: 500 })
      sends.push(String(url))
      return answer()
    }),
  )
  return sends
}

async function failureOf(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => {
      throw new Error("expected a failure")
    },
    (e: unknown) => e,
  )
}

/** The failure is typed, marked, sent once, and names nothing of the transport where the owner reads it. */
function expectMarkedOnce(err: unknown, sends: string[]) {
  expect(isProviderTransportError(err)).toBe(true)
  expect(mayHaveStartedProviderWork(err)).toBe(true)
  expect(sends).toHaveLength(1)
  const shown = `${userFacingMessage(err, err instanceof Error ? err.message : String(err))} ${providerDetailOf(err) ?? ""}`
  for (const word of ["terminated", "other side closed", "UND_ERR", "elevenlabs"]) expect(shown).not.toContain(word)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("an ElevenLabs answer cut while its body arrives", () => {
  it("speech bytes: marked, sent once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const sends = stubFetch(() => cutAnswer("audio/mpeg"))
    expectMarkedOnce(await failureOf(directElevenLabsTTS("Hello", freshVoice(), "elevenlabs-v3")), sends)
  })

  it("speech with timings: a cut body is marked; a malformed one is 'no audio', not a network failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const sends = stubFetch(() => cutAnswer("application/json"))
    expectMarkedOnce(await failureOf(directElevenLabsTTSWithTimestamps("Hello", freshVoice(), "elevenlabs-v3")), sends)

    stubFetch(() => new Response("{not json", { status: 200, headers: { "content-type": "application/json" } }))
    const malformed = await failureOf(directElevenLabsTTSWithTimestamps("Hello", freshVoice(), "elevenlabs-v3"))
    expect((malformed as Error).message).toMatch(/returned no audio/)
    expect(isProviderTransportError(malformed)).toBe(false)
    expect(mayHaveStartedProviderWork(malformed)).toBe(false)
  })

  it("a transcript: marked, sent once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const sends = stubFetch(() => cutAnswer("application/json"))
    expectMarkedOnce(await failureOf(directSpeechToText("https://cdn.example/a.wav")), sends)
  })

  it("a dub's start: marked, sent once, and no task is saved from a body that never arrived", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const sends = stubFetch(() => cutAnswer("application/json"))
    const onTaskCreated = vi.fn(async () => undefined)
    const err = await failureOf(startDubbing({ bytes: Buffer.from([1, 2, 3]) }, "es", undefined, { onTaskCreated }))
    expectMarkedOnce(err, sends)
    expect(onTaskCreated).not.toHaveBeenCalled()
  })

  it("a dub's status read drops like any read: typed, never marked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    stubFetch(() => cutAnswer("application/json"))
    const err = await failureOf(pollDubbingStatus("dub-1"))
    expect(isProviderTransportError(err)).toBe(true)
    expect(mayHaveStartedProviderWork(err)).toBe(false)
  })
})

/**
 * The video director's real wiring voices its script through POST /v1/text-to-speech
 * with the default speech model — the same model a request that names none runs on —
 * so the director and the route can never disagree about which model voiced the cut.
 */
import { describe, it, expect, vi } from "vitest"
import { DEFAULT_TTS_PROVIDER } from "@nodaro/shared/models"

vi.mock("@/services/shot-sequence/baker.js", () => ({ bakeShotSequence: vi.fn() }))

import { defaultDirectorDeps } from "../orchestrate.js"

describe("defaultDirectorDeps().createSpeechJob", () => {
  it("asks the text-to-speech route for the default speech model (ElevenLabs v4), with timings", async () => {
    const inject = vi.fn().mockResolvedValue({ statusCode: 200, body: JSON.stringify({ jobId: "tts-1" }) })
    const deps = defaultDirectorDeps({ inject } as never)

    await expect(deps.createSpeechJob("Voice-over line.", "user-1")).resolves.toEqual({ jobId: "tts-1" })

    expect(DEFAULT_TTS_PROVIDER).toBe("elevenlabs-v4")
    expect(inject).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "POST",
        url: "/v1/text-to-speech",
        payload: { text: "Voice-over line.", provider: DEFAULT_TTS_PROVIDER, userId: "user-1", withTimestamps: true },
      }),
    )
  })
})

describe("defaultDirectorDeps(): a step's refused request", () => {
  const refusal = { reason: "insufficient_funds", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
  const refused = (error: Record<string, unknown>) =>
    defaultDirectorDeps({ inject: vi.fn().mockResolvedValue({ statusCode: 402, body: JSON.stringify({ error }) }) } as never)

  it("a deployment wallet's decline that said why rides the error as the job's credits hint, beside the same message", async () => {
    const err = await refused({ code: "external_wallet_denied", message: "The shared wallet could not authorize this generation.", ...refusal })
      .createSpeechJob("Voice-over line.", "user-1").catch((e: unknown) => e) as Error & { failureHint?: unknown }
    expect(err.message).toMatch(/^\/v1\/text-to-speech failed \(402\): /)
    expect(err.failureHint).toEqual({ kind: "credits", code: "external_wallet_denied", ...refusal })
  })

  it.each([
    ["a decline that said nothing", { code: "external_wallet_denied", message: "The shared wallet could not authorize this generation." }],
    ["another refusal", { code: "insufficient_credits", message: "Not enough credits.", ...refusal }],
  ])("%s carries no hint: the step fails exactly as before", async (_name, error) => {
    const err = await refused(error).createSpeechJob("Voice-over line.", "user-1").catch((e: unknown) => e) as Error
    expect(err.message).toBe(`/v1/text-to-speech failed (402): ${JSON.stringify({ error })}`)
    expect(err).not.toHaveProperty("failureHint")
  })
})

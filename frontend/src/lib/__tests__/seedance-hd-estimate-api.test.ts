/**
 * Seedance 2.5 HD's finish size on the wire (decided 2026-12-19): the price
 * estimate and the finalize itself name the size only at 4K, so a 1080p
 * request is byte for byte the one sent before 4K existed.
 */
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) } }) }))

import { estimateSeedanceHdCredits, videoUpscaleApi } from "../api"

const PLANNED = { provider: "seedance-2-5", resolution: "480p", duration: 5, draft: true, referenceVideoUrls: ["https://cdn.example/ref.mp4"] }

/** Answer every request with `body` and record what each one sent. */
function stubFetch(body: unknown): Array<{ url: string; body: unknown }> {
  const sent: Array<{ url: string; body: unknown }> = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    sent.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined })
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
  }))
  return sent
}

afterEach(() => vi.unstubAllGlobals())

describe("estimateSeedanceHdCredits", () => {
  it("sends targetResolution only at 4K", async () => {
    const sent = stubFetch({ data: { credits: 10, minimum: false } })
    await estimateSeedanceHdCredits({ taskId: "task-draft", targetResolution: "4k" })
    await estimateSeedanceHdCredits({ plannedDraft: PLANNED, targetResolution: "4k" })
    await estimateSeedanceHdCredits({ targetResolution: "4k" })
    expect(sent.map((s) => s.body)).toEqual([
      { taskId: "task-draft", targetResolution: "4k" },
      { plannedDraft: PLANNED, targetResolution: "4k" },
      { targetResolution: "4k" },
    ])
    expect(sent.every((s) => s.url.endsWith("/v1/credits/seedance-hd-estimate"))).toBe(true)
  })

  it("at 1080p, or with no size, the request is the one it always was", async () => {
    const sent = stubFetch({ data: { credits: 10, minimum: true } })
    await estimateSeedanceHdCredits({ taskId: "task-draft", targetResolution: "1080p" })
    await estimateSeedanceHdCredits({ taskId: "task-draft" })
    await estimateSeedanceHdCredits({ plannedDraft: PLANNED })
    await estimateSeedanceHdCredits()
    await estimateSeedanceHdCredits({ minimumProvider: "kling-4-5-preview-hd" })
    expect(sent.map((s) => s.body)).toEqual([
      { taskId: "task-draft" },
      { taskId: "task-draft" },
      { plannedDraft: PLANNED },
      {},
      { minimumProvider: "kling-4-5-preview-hd" },
    ])
  })
})

describe("videoUpscaleApi for a Seedance 2.5 HD finish", () => {
  it("carries the 4K size it is given, and none when it is given none", async () => {
    const sent = stubFetch({ jobId: "j1" })
    await videoUpscaleApi({ userId: "u1", provider: "seedance-2-5-hd", kieTaskId: "task-draft", targetResolution: "4k" })
    await videoUpscaleApi({ userId: "u1", provider: "seedance-2-5-hd", kieTaskId: "task-draft" })
    expect(sent.map((s) => s.body)).toEqual([
      { userId: "u1", provider: "seedance-2-5-hd", kieTaskId: "task-draft", targetResolution: "4k" },
      { userId: "u1", provider: "seedance-2-5-hd", kieTaskId: "task-draft" },
    ])
  })
})

import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * POST /v1/generate-image, an Ideogram 4.6 Dev edit that follows its source's
 * size (the ratio on Auto, or not named): the picture the run sends first is
 * stored on this install and read before the balance check, so the check, the
 * reservation and the send all see one file (decided 2026-12-27). A picture
 * that cannot be stored or read refuses the request before anything is held.
 */
const mocks = vi.hoisted(() => ({ storeAutoSource: vi.fn() }))
vi.mock("../../lib/auto-source-input.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/auto-source-input.js")>()),
  storeAutoSource: mocks.storeAutoSource,
}))

import type { FastifyReply, FastifyRequest } from "fastify"
import { modelCreditIdentifier, prepareGenerateImageAutoSources, resolveImageCreditIdentifier } from "../generate-image-credit-id.js"
import { OutsideInputTooLargeError } from "../../lib/outside-input-copy.js"
import { AUTO_SOURCE_MAX_BYTES } from "../../lib/auto-source-input.js"

const SRC = "https://pictures.example.org/src.png"
const BASE = "https://pictures.example.org/base.png"
const COPY = "https://cdn.example.com/tmp/provider-input/outside-input-1.png"
const SMALL = { width: 1024, height: 768 }
const LARGE = { width: 3000, height: 4000 }
const T2I = "ideogram-4-6-dev"

const request = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ body, userId: "u1", ...extra } as unknown as FastifyRequest)
const replyOf = () => {
  const sent: { status?: number; body?: unknown } = {}
  const reply = { status: (code: number) => { sent.status = code; return reply }, send: (body: unknown) => { sent.body = body; return reply } }
  return { reply: reply as unknown as FastifyReply, sent }
}
const stores = (size: { width: number; height: number }) => mocks.storeAutoSource.mockImplementation(async (url: string) => ({ url: COPY, size, copied: true, from: url }))
const checked = async (body: Record<string, unknown>) => {
  const req = request(body)
  const { reply, sent } = replyOf()
  await prepareGenerateImageAutoSources(req, reply)
  return sent.status !== undefined ? sent : resolveImageCreditIdentifier(req)
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe("the generate-image check of an Ideogram 4.6 Dev edit that follows its source", () => {
  it("stores the picture it will send first, once, and prices the stored copy's size", async () => {
    stores(SMALL)
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC, BASE] })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(mocks.storeAutoSource).toHaveBeenCalledTimes(1)
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(SRC, { userId: "u1", quote: false })
    stores(LARGE)
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "1K", referenceImageUrls: [SRC] })).toBe("ideogram-4-6-dev-i2i:4K")
  })

  it("a base image is the picture sent first: it is the one stored", async () => {
    stores(SMALL)
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", baseImageUrl: BASE, referenceImageUrls: [SRC] })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(BASE, expect.anything())
    expect(mocks.storeAutoSource).not.toHaveBeenCalledWith(SRC, expect.anything())
  })

  it("no ratio named follows the source too: the picture is stored, and the size asked is the price", async () => {
    stores(LARGE)
    expect(await checked({ provider: T2I, prompt: "x", resolution: "2K", referenceImageUrls: [SRC] })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(mocks.storeAutoSource).toHaveBeenCalledTimes(1)
  })

  it("a quote reads the picture and stores nothing", async () => {
    stores(SMALL)
    const req = request({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] }, { quoteOnly: true })
    await prepareGenerateImageAutoSources(req, replyOf().reply)
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(SRC, { userId: "u1", quote: true })
  })

  it("a picture that cannot be stored refuses the request before the check, with its reason", async () => {
    mocks.storeAutoSource.mockRejectedValue(new OutsideInputTooLargeError(AUTO_SOURCE_MAX_BYTES))
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] })).toMatchObject({
      status: 400,
      body: { error: { code: "input_too_large" } },
    })
  })

  it("an error that is not a refusal of the picture goes on as it is", async () => {
    mocks.storeAutoSource.mockRejectedValue(new Error("boom"))
    await expect(checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] })).rejects.toThrow("boom")
  })

  it("stores nothing when the run does not follow a picture: a named ratio, no picture, another model, a url it may not fetch", async () => {
    stores(SMALL)
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "3:4", resolution: "2K", referenceImageUrls: [SRC] })).toBe("ideogram-4-6-dev-i2i:2K")
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "1K" })).toBe("ideogram-4-6-dev:1K")
    expect(await checked({ provider: "flux-3-klein", prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] })).toBe("flux-3-klein-i2i:2K")
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: ["http://169.254.169.254/latest"] })).toBe("ideogram-4-6-dev-i2i:4K")
    expect(await checked({ provider: T2I, prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [42] })).toBe("ideogram-4-6-dev-i2i:4K")
    expect(mocks.storeAutoSource).not.toHaveBeenCalled()
  })

  it("a fan-out prices the model's own job from the same stored picture", async () => {
    stores(SMALL)
    const body = { models: [T2I, "flux-3-klein"], prompt: "x", aspectRatio: "auto", resolution: "2K", referenceImageUrls: [SRC] }
    const req = request(body)
    await prepareGenerateImageAutoSources(req, replyOf().reply)
    expect(body.models.map((model) => modelCreditIdentifier(req, body, model))).toEqual(["ideogram-4-6-dev-i2i:2K", "flux-3-klein-i2i:2K"])
    expect(mocks.storeAutoSource).toHaveBeenCalledTimes(1)
  })
})

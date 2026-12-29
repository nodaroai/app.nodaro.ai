import { beforeEach, describe, expect, it, vi } from "vitest"

/**
 * POST /v1/image-to-image, an Ideogram 4.6 Dev edit that follows its source's
 * size (the ratio on Auto, or not named): the source is stored on this install
 * and read before the balance check (decided 2026-12-27), so the check, the
 * reservation and the send see one file. A source that is refused answers the
 * request before anything is held.
 */
const mocks = vi.hoisted(() => ({ storeAutoSource: vi.fn(), probeImageDisplaySize: vi.fn() }))
vi.mock("../../lib/auto-source-input.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/auto-source-input.js")>()),
  storeAutoSource: mocks.storeAutoSource,
}))
vi.mock("../../lib/image-source-size.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/image-source-size.js")>()),
  probeImageDisplaySize: mocks.probeImageDisplaySize,
}))

import type { FastifyReply, FastifyRequest } from "fastify"
import { prepareImageToImageAutoSource, readImageSourceSize } from "../image-to-image.js"
import { resolveImageToImageCreditIdentifier } from "../image-to-image-credit-id.js"
import { LinkImportsDisabledError } from "../../lib/link-imports.js"

const SRC = "https://pictures.example.org/src.png"
const COPY = "https://cdn.example.com/tmp/provider-input/outside-input-1.png"
const I2I = "ideogram-4-6-dev-i2i"
const request = (body: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ body, userId: "u1", ...extra } as unknown as FastifyRequest)
const replyOf = () => {
  const sent: { status?: number; body?: unknown } = {}
  const reply = { status: (code: number) => { sent.status = code; return reply }, send: (body: unknown) => { sent.body = body; return reply } }
  return { reply: reply as unknown as FastifyReply, sent }
}
const checked = async (body: Record<string, unknown>) => {
  const req = request(body)
  const { reply, sent } = replyOf()
  await readImageSourceSize(req)
  await prepareImageToImageAutoSource(req, reply)
  return sent.status !== undefined ? sent : { id: resolveImageToImageCreditIdentifier(req), req }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe("the image-to-image check of an Ideogram 4.6 Dev edit that follows its source", () => {
  it("stores the source and prices the stored copy's size; the header of the caller's link is never read for it", async () => {
    mocks.storeAutoSource.mockResolvedValue({ url: COPY, size: { width: 1024, height: 768 }, copied: true })
    const small = await checked({ provider: I2I, prompt: "x", imageUrl: SRC, aspectRatio: "auto", resolution: "2K" }) as { id: string; req: FastifyRequest }
    expect(small.id).toBe("ideogram-4-6-dev-i2i:2K")
    expect(small.req.imageAutoSources?.get(SRC)).toMatchObject({ url: COPY })
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(SRC, { userId: "u1", quote: false })
    expect(mocks.probeImageDisplaySize).not.toHaveBeenCalled()
    mocks.storeAutoSource.mockResolvedValue({ url: COPY, size: { width: 3000, height: 4000 }, copied: true })
    expect(await checked({ provider: I2I, prompt: "x", imageUrl: SRC, aspectRatio: "auto", resolution: "1K" })).toMatchObject({ id: "ideogram-4-6-dev-i2i:4K" })
  })

  it("no ratio named follows the source too: stored for the send, priced at the size asked", async () => {
    mocks.storeAutoSource.mockResolvedValue({ url: COPY, size: { width: 3000, height: 4000 }, copied: true })
    expect(await checked({ provider: I2I, prompt: "x", imageUrl: SRC, resolution: "2K" })).toMatchObject({ id: "ideogram-4-6-dev-i2i:2K" })
    expect(mocks.storeAutoSource).toHaveBeenCalledTimes(1)
  })

  it("a refused source answers before the check", async () => {
    mocks.storeAutoSource.mockRejectedValue(new LinkImportsDisabledError())
    expect(await checked({ provider: I2I, prompt: "x", imageUrl: SRC, aspectRatio: "auto" })).toMatchObject({ status: 403, body: { error: { code: "link_imports_disabled" } } })
  })

  it("stores nothing for a named ratio or another model", async () => {
    await checked({ provider: I2I, prompt: "x", imageUrl: SRC, aspectRatio: "3:4" })
    await checked({ provider: "flux-3-klein-i2i", prompt: "x", imageUrl: SRC, aspectRatio: "auto" })
    await checked({ provider: I2I, prompt: "x", imageUrl: "http://169.254.169.254/x", aspectRatio: "auto" })
    expect(mocks.storeAutoSource).not.toHaveBeenCalled()
  })
})

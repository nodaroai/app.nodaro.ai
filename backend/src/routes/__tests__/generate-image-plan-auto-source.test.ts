import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyBaseLogger } from "fastify"

/**
 * The plan of an Ideogram 4.6 Dev edit that follows its source's size prices
 * and sends ONE file: the stored copy of the first picture the job sends
 * (decided 2026-12-27). It takes the copy the credit check stored, looked up
 * by the picture itself; when its first picture is not the one the check
 * stored (the references assembled to another), it stores that one before
 * anything is reserved. So the reservation can never be priced on a picture
 * other than the one sent.
 */
const mocks = vi.hoisted(() => ({ storeAutoSource: vi.fn() }))
vi.mock("../../lib/auto-source-input.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/auto-source-input.js")>()),
  storeAutoSource: mocks.storeAutoSource,
}))

import { planImageJob } from "../generate-image-plan.js"
import type { GenerateImageData } from "../generate-image-body.js"
import type { AutoSourceStored } from "../../lib/auto-source-input.js"
import { OutsideInputWrongKindError } from "../../lib/outside-input-copy.js"

const log = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as FastifyBaseLogger
const A = "https://pictures.example.org/a.png"
const B = "https://pictures.example.org/b.png"
const COPY_A = "https://cdn.example.com/tmp/provider-input/outside-input-a.png"
const COPY_B = "https://cdn.example.com/tmp/provider-input/outside-input-b.png"
const SMALL = { width: 1024, height: 768 }
const LARGE = { width: 3000, height: 4000 }

const plan = (data: Partial<GenerateImageData>, assembledRefs: string[] | undefined, autoSources?: Map<string, AutoSourceStored>) => {
  const full = { prompt: "the same poster in snow", provider: "ideogram-4-6-dev", ...data } as GenerateImageData
  return planImageJob({
    data: full,
    assembled: { queueReferenceImageUrls: assembledRefs, basePrompt: full.prompt, negativePrompt: undefined, styleReferencesSent: undefined },
    resolvedLora: null,
    identityText: null,
    userDirection: undefined,
    log,
    autoSources,
    userId: "u1",
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.storeAutoSource.mockImplementation(async (url: string) => ({ url: url === A ? COPY_A : COPY_B, size: url === A ? SMALL : LARGE, copied: true }))
})

describe("the plan of an edit that follows its source's size", () => {
  it("takes the copy the check stored of the same picture: nothing is stored twice", async () => {
    const stored = new Map([[A, { url: COPY_A, size: SMALL, copied: true }]])
    const p = await plan({ aspectRatio: "auto", resolution: "2K" }, [A, B], stored)
    expect(mocks.storeAutoSource).not.toHaveBeenCalled()
    expect(p.creditIdentifier).toBe("ideogram-4-6-dev-i2i:2K")
    expect(p.queueData).toMatchObject({ autoSourceUrl: A, autoSourceStoredUrl: COPY_A, referenceImageUrls: [A, B] })
    expect(p.inputData).toMatchObject({ autoSourceUrl: A, autoSourceStoredUrl: COPY_A })
  })

  it("when the references assembled to another first picture than the check stored, it stores THAT one and prices it", async () => {
    // The check read A (small); the job sends B first (large).
    const stored = new Map([[A, { url: COPY_A, size: SMALL, copied: true }]])
    const p = await plan({ aspectRatio: "auto", resolution: "2K" }, [B, A], stored)
    expect(mocks.storeAutoSource).toHaveBeenCalledTimes(1)
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(B, { userId: "u1" })
    expect(p.creditIdentifier).toBe("ideogram-4-6-dev-i2i:4K")
    expect(p.queueData).toMatchObject({ autoSourceUrl: B, autoSourceStoredUrl: COPY_B })
  })

  it("a base image is the first picture sent", async () => {
    const p = await plan({ aspectRatio: "auto", resolution: "2K", baseImageUrl: A }, [B])
    expect(mocks.storeAutoSource).toHaveBeenCalledWith(A, { userId: "u1" })
    expect(p.creditIdentifier).toBe("ideogram-4-6-dev-i2i:2K")
  })

  it("no ratio named: the picture is stored for the send, and the size asked is the price", async () => {
    const p = await plan({ resolution: "1K" }, [B])
    expect(p.creditIdentifier).toBe("ideogram-4-6-dev-i2i:1K")
    expect(p.queueData).toMatchObject({ autoSourceUrl: B, autoSourceStoredUrl: COPY_B })
  })

  it("a picture already stored here carries no stamp: its own link is the file sent", async () => {
    const own = "https://cdn.example.com/u/p.png"
    mocks.storeAutoSource.mockResolvedValue({ url: own, size: SMALL, copied: false })
    const p = await plan({ aspectRatio: "auto", resolution: "2K" }, [own])
    expect(p.queueData.autoSourceStoredUrl).toBeUndefined()
    expect(p.inputData.autoSourceUrl).toBeUndefined()
  })

  it("a refused picture is thrown to the route: nothing is planned", async () => {
    mocks.storeAutoSource.mockRejectedValue(new OutsideInputWrongKindError("image"))
    await expect(plan({ aspectRatio: "auto", resolution: "2K" }, [A])).rejects.toBeInstanceOf(OutsideInputWrongKindError)
  })

  it("stores nothing for a named ratio, for text to image, or for another model", async () => {
    await plan({ aspectRatio: "3:4", resolution: "2K" }, [A])
    await plan({ aspectRatio: "auto", resolution: "2K" }, undefined)
    await plan({ provider: "gpt-image-2", aspectRatio: "1:1" }, ["https://cdn.example.com/ref.png"])
    expect(mocks.storeAutoSource).not.toHaveBeenCalled()
  })
})

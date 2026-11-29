import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import sharp from "sharp"

vi.mock("@/lib/url-validator.js", async () => {
  const { z } = await import("zod")
  return { safeUrlSchema: z.string().url() }
})
vi.mock("@/lib/safe-fetch.js", () => ({ safeFetch: vi.fn() }))
vi.mock("@/lib/storage.js", () => ({ uploadBufferToR2: vi.fn() }))

import { splitImageRoutes, SPLIT_IMAGE_MAX_BYTES } from "../split-image.js"
import { safeFetch } from "../../lib/safe-fetch.js"
import { uploadBufferToR2 } from "../../lib/storage.js"

/** 300×600: the top row's picture ends on a straight line at 264 (44%). */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect width="300" height="600" fill="#ccc"/>
  <rect x="20" y="20" width="200" height="244" fill="#111"/><rect x="120" y="285" width="30" height="300" fill="#111"/></svg>`

let app: FastifyInstance
let sizes: ReadonlyArray<readonly [number, number]>

beforeEach(async () => {
  vi.clearAllMocks()
  sizes = []
  const png = await sharp(Buffer.from(svg)).png().toBuffer()
  vi.mocked(safeFetch).mockResolvedValue(new Response(new Uint8Array(png)) as never)
  vi.mocked(uploadBufferToR2).mockImplementation(async (buffer, key) => {
    const { width, height } = await sharp(buffer as Buffer).metadata()
    sizes = [...sizes, [width!, height!]]
    return `https://cdn.example.com/${key}`
  })
  app = Fastify({ logger: false })
  await app.register(splitImageRoutes)
  await app.ready()
})

afterEach(async () => {
  await app.close()
})

const split = (extra: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url: "/v1/split-image",
    payload: { imageUrl: "https://example.com/sheet.png", gridCols: 1, gridRows: 2, names: ["face", "body"], ...extra },
  })

describe("POST /v1/split-image limits", () => {
  it("refuses a file over the size limit without reading it all", async () => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const endless = new ReadableStream<Uint8Array>({ pull: (controller) => { sent += chunk.length; controller.enqueue(chunk) } })
    vi.mocked(safeFetch).mockResolvedValue(new Response(endless) as never)
    const res = await split({})
    expect(sent).toBeLessThan(SPLIT_IMAGE_MAX_BYTES + 4 * chunk.length)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe("image_too_large")
    expect(sizes).toEqual([])
  })

  it("refuses a small file of too many pixels, in both modes", async () => {
    const png = await sharp({ create: { width: 10_100, height: 10_000, channels: 3, background: "#ccc" } }).png().toBuffer()
    for (const rowCut of ["equal", "gap"]) {
      vi.mocked(safeFetch).mockResolvedValue(new Response(new Uint8Array(png)) as never)
      const res = await split({ rowCut })
      expect(res.statusCode).toBe(400)
      expect(res.json().error.code).toBe("image_too_large")
    }
    expect(sizes).toEqual([])
  }, 60_000)
})

describe("POST /v1/split-image rowCut", () => {
  it("cuts equal rows by default and answers no rowsFound", async () => {
    const res = await split({})
    expect(res.statusCode).toBe(200)
    expect(sizes).toEqual([[300, 300], [300, 300]])
    expect(res.json()).not.toHaveProperty("rowsFound")
  })

  it("cuts uneven rows at their own boundary, keeping the whole image", async () => {
    const res = await split({ rowCut: "gap" })
    expect(res.statusCode).toBe(200)
    expect(res.json().rowsFound).toBe(true)
    expect(sizes).toEqual([[300, 264], [300, 336]])
  })

  it("refuses an unknown rowCut", async () => {
    expect((await split({ rowCut: "auto" })).statusCode).toBe(400)
  })
})

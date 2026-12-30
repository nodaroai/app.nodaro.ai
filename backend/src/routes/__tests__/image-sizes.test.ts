/**
 * `POST /v1/uploads/image-sizes` answers the pixel size of stored pictures by
 * address (decided 2026-12-29). It reads only a file of this install's own
 * storage, through the reader a run's hold uses, and never fetches any other
 * address: such an address is answered as not known.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"
import sharp from "sharp"

const net = vi.hoisted(() => ({
  calls: [] as Array<{ url: string; range?: string; followRedirects?: boolean }>,
  files: new Map<string, Buffer>(),
  answer: undefined as undefined | ((url: string, signal?: AbortSignal) => Promise<Response>),
}))

// The one way a reader reaches a file. Every request is recorded, so a test can show none was made.
vi.mock("@/lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/safe-fetch.js")>()),
  safeFetch: vi.fn(async (url: string, init?: { headers?: Record<string, string>; followRedirects?: boolean; signal?: AbortSignal }) => {
    net.calls.push({ url, range: init?.headers?.Range, followRedirects: init?.followRedirects })
    if (net.answer) return net.answer(url, init?.signal)
    const bytes = net.files.get(url)
    return bytes ? new Response(new Uint8Array(bytes), { status: 206 }) : new Response("no", { status: 404 })
  }),
}))
vi.mock("@/middleware/rate-limit.js", () => ({ rateLimiter: () => async () => {} }))

const { imageSizesRoutes, IMAGE_SIZES_MAX_URLS, IMAGE_SIZES_DEADLINE_MS, IMAGE_SIZES_PER_MINUTE, IMAGE_SIZES_MAX_BYTES_PER_REQUEST, storedImageSizeAnswer } = await import("../image-sizes.js")
const { forgetProbedImageSizes, probeImageDisplaySize, SOURCE_SIZE_MAX_READ_BYTES } = await import("../../lib/image-source-size.js")

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 30, g: 90, b: 200 } } })
const OWN = "https://media.test/uploads/images/a.png"
const TURNED = "https://media.test/uploads/images/turned.jpg"

let app: FastifyInstance
let user: string | undefined

beforeEach(async () => {
  vi.stubEnv("R2_PUBLIC_URL", "https://media.test")
  net.calls.length = 0
  net.files.clear()
  net.answer = undefined
  forgetProbedImageSizes()
  user = "11111111-1111-4111-8111-111111111111"
  net.files.set(OWN, await picture(3840, 2160).png().toBuffer())
  // A phone photo stored on its side: shown 300 wide, 400 tall.
  net.files.set(TURNED, await picture(400, 300).withMetadata({ orientation: 6 }).jpeg().toBuffer())
  app = Fastify({ logger: false })
  app.addHook("preHandler", async (req) => {
    if (user) req.userId = user
  })
  await app.register(async (i) => imageSizesRoutes(i))
  await app.ready()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await app.close()
})

const ask = (urls: unknown) => app.inject({ method: "POST", url: "/v1/uploads/image-sizes", payload: { urls } })

describe("POST /v1/uploads/image-sizes", () => {
  it("answers each stored picture's size in the order asked, EXIF orientation applied, from a ranged read", async () => {
    const res = await ask([TURNED, OWN])
    expect(res.statusCode).toBe(200)
    expect(res.headers["cache-control"]).toBe("no-store")
    expect(res.json()).toEqual({ data: [{ url: TURNED, width: 300, height: 400 }, { url: OWN, width: 3840, height: 2160 }] })
    expect(net.calls.map((c) => c.url).sort()).toEqual([OWN, TURNED].sort())
    // One ranged request each, of at most the header cap, that follows no redirect.
    for (const call of net.calls) expect(call).toMatchObject({ range: `bytes=0-${SOURCE_SIZE_MAX_READ_BYTES - 1}`, followRedirects: false })
    expect(SOURCE_SIZE_MAX_READ_BYTES).toBe(512 * 1024)
  })

  it("never fetches an address that is not a file of our own storage: it is answered as not known", async () => {
    const outside = [
      "https://example.org/p.png",
      "http://169.254.169.254/latest/meta-data/",
      "http://localhost:6379/",
      "https://media.test.evil.example/uploads/a.png",
      "https://media.test@evil.example/uploads/a.png",
      "https://media.test/cdn-cgi/image/width=10/https://example.org/p.png",
      "https://media.test/uploads/%2e%2e/a.png",
      "https://media.test\\@evil.example/a.png",
      "file:///etc/passwd",
      "not a url",
    ]
    const res = await ask(outside)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ data: outside.map((url) => ({ url })) })
    expect(net.calls).toEqual([])
  })

  it("a stored file that is missing, or is no picture, is not known", async () => {
    net.files.set("https://media.test/uploads/x.bin", Buffer.from("not a picture"))
    const res = await ask(["https://media.test/uploads/gone.png", "https://media.test/uploads/x.bin", OWN])
    expect(res.json().data).toEqual([{ url: "https://media.test/uploads/gone.png" }, { url: "https://media.test/uploads/x.bin" }, { url: OWN, width: 3840, height: 2160 }])
  })

  it("reads an address asked twice in one request once, and remembers nothing between requests", async () => {
    expect((await ask([OWN, OWN])).json().data).toEqual([{ url: OWN, width: 3840, height: 2160 }, { url: OWN, width: 3840, height: 2160 }])
    expect(net.calls.filter((c) => c.url === OWN)).toHaveLength(1)
    // The key is written again with another picture: the next ask reads it.
    net.files.set(OWN, await picture(800, 600).png().toBuffer())
    expect((await ask([OWN])).json().data).toEqual([{ url: OWN, width: 800, height: 600 }])
    expect(net.calls.filter((c) => c.url === OWN)).toHaveLength(2)
  })

  it("is the reading a run makes of the same file before it holds credits", async () => {
    for (const url of [OWN, TURNED]) {
      const held = await probeImageDisplaySize(url)
      expect(held).toBeDefined()
      expect(await storedImageSizeAnswer(url)).toEqual({ url, ...held })
    }
  })

  it("an address with a query or a fragment is not known, and nothing is fetched: a variant of an address is never another read", async () => {
    const variants = [`${OWN}?cb=1`, `${OWN}?`, `${OWN}#x`, `${OWN}?X-Amz-Signature=abc`, `${OWN}#`]
    expect((await ask(variants)).json().data).toEqual(variants.map((url) => ({ url })))
    expect(net.calls).toEqual([])
  })

  it("a file under a prefix nobody reads by address is not known, and nothing is fetched", async () => {
    const hidden = [
      "https://media.test/evidence/r1/images/a.png",
      "https://media.test/held/content-check/j1/t/a.png",
      // Spellings a storage host may read as the same key.
      "https://media.test//evidence/r1/images/a.png",
      "https://media.test///held/content-check/j1/t/a.png",
      "https://media.test/./evidence/r1/images/a.png",
      "https://media.test/uploads/../evidence/r1/images/a.png",
      "https://media.test/uploads//images/a.png",
      "https://media.test/%2Fevidence/r1/images/a.png",
      "https://media.test/evidence%2Fr1/images/a.png",
      "https://media.test/%65vidence/r1/images/a.png",
      "https://media.test/Evidence/r1/images/a.png",
      "https://media.test/uploads/images/",
    ]
    for (const url of hidden) net.files.set(url, await picture(10, 10).png().toBuffer())
    expect((await ask(hidden)).json().data).toEqual(hidden.map((url) => ({ url })))
    expect(net.calls).toEqual([])
  })

  it("a redirect is answered as not known and its target is never asked", async () => {
    net.answer = async () => new Response(null, { status: 302, headers: { location: "https://example.org/p.png" } })
    expect((await ask([OWN])).json().data).toEqual([{ url: OWN }])
    expect(net.calls).toEqual([expect.objectContaining({ url: OWN, followRedirects: false })])
  })

  it("a missing file is asked for once: no second try, no other address", async () => {
    const gone = "https://media.test/uploads/gone.png"
    expect((await ask([gone])).json().data).toEqual([{ url: gone }])
    expect(net.calls.map((c) => c.url)).toEqual([gone])
  })

  it("tells a size that could not be read this time from one there is none of", async () => {
    const busy = "https://media.test/uploads/busy.png"
    const limited = "https://media.test/uploads/limited.png"
    const broken = "https://media.test/uploads/broken.png"
    const gone = "https://media.test/uploads/gone.png"
    const text = "https://media.test/uploads/notes.png"
    const elsewhere = "https://example.org/p.png"
    net.files.set(text, Buffer.from("not a picture at all"))
    net.answer = async (url) => {
      if (url === busy) return new Response("busy", { status: 503 })
      if (url === limited) return new Response("slow down", { status: 429 })
      if (url === broken) throw new Error("socket hang up")
      const bytes = net.files.get(url)
      return bytes ? new Response(new Uint8Array(bytes), { status: 206 }) : new Response("no", { status: 404 })
    }
    const res = await ask([busy, limited, broken, gone, text, elsewhere, "https://media.test/evidence/r1/a.png", "https://media.test/uploads/a.png?v=2"])
    expect(res.json().data).toEqual([
      // The storage failed or was busy: ask again later.
      { url: busy, retry: true },
      { url: limited, retry: true },
      { url: broken, retry: true },
      // No such file, no picture, not ours, never read: asking again says the same.
      { url: gone },
      { url: text },
      { url: elsewhere },
      { url: "https://media.test/evidence/r1/a.png" },
      { url: "https://media.test/uploads/a.png?v=2" },
    ])
  })

  it("a storage that does not answer costs one deadline for the whole request, and every address is then to be asked again", async () => {
    vi.useFakeTimers()
    try {
      net.answer = (_url, signal) => new Promise<Response>((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }))
      const urls = Array.from({ length: IMAGE_SIZES_MAX_URLS }, (_, i) => `https://media.test/uploads/slow-${i}.png`)
      const pending = ask(urls)
      await vi.advanceTimersByTimeAsync(IMAGE_SIZES_DEADLINE_MS + 50)
      const res = await pending
      expect(res.statusCode).toBe(200)
      expect(res.json().data).toEqual(urls.map((url) => ({ url, retry: true })))
      // Each address was asked at most once, however long it hung.
      expect(net.calls.length).toBeLessThanOrEqual(IMAGE_SIZES_MAX_URLS)
    } finally {
      vi.useRealTimers()
    }
    expect(IMAGE_SIZES_DEADLINE_MS).toBeLessThanOrEqual(5_000)
  })

  it("the most one account can make it read in a minute", () => {
    expect(IMAGE_SIZES_PER_MINUTE).toBe(30)
    expect(IMAGE_SIZES_MAX_URLS).toBe(20)
    expect(IMAGE_SIZES_PER_MINUTE * IMAGE_SIZES_MAX_BYTES_PER_REQUEST).toBe(600 * 512 * 1024)
  })

  it("refuses a body that is not 1 to the limit of addresses, and a caller who is not signed in", async () => {
    for (const urls of [[], "x", [7], [""], Array.from({ length: IMAGE_SIZES_MAX_URLS + 1 }, (_, i) => `https://media.test/uploads/${i}.png`), ["x".repeat(2049)]]) {
      const res = await ask(urls)
      expect(res.statusCode, JSON.stringify(urls).slice(0, 40)).toBe(400)
      expect(res.json().error.code).toBe("validation_error")
    }
    expect((await app.inject({ method: "POST", url: "/v1/uploads/image-sizes", payload: {} })).statusCode).toBe(400)
    expect((await ask(Array.from({ length: IMAGE_SIZES_MAX_URLS }, (_, i) => `https://example.org/${i}.png`))).statusCode).toBe(200)
    user = undefined
    const res = await ask([OWN])
    expect(res.statusCode).toBe(401)
    expect(net.calls).toEqual([])
  })

  it("the one answer never throws", async () => {
    expect(await storedImageSizeAnswer("https://example.org/p.png")).toEqual({ url: "https://example.org/p.png" })
    expect(await storedImageSizeAnswer(OWN)).toEqual({ url: OWN, width: 3840, height: 2160 })
  })
})

/** The card of a link is read from the page itself; whatever the page is, there is a card. */
import { beforeEach, describe, expect, it, vi } from "vitest"

const net = vi.hoisted(() => ({ fetch: vi.fn(), chunks: vi.fn() }))
vi.mock("../../../lib/safe-fetch.js", () => ({ safeFetch: net.fetch }))
vi.mock("../../../lib/safe-fetch-bytes.js", () => ({ boundedPublicChunks: net.chunks }))

import { previewFrom, readLinkPreview, readPreviewPicture, webAddress } from "../link-preview.js"

const PAGE = new URL("https://news.test/a/b")
const html = (body: string | Uint8Array, type = "text/html; charset=utf-8", status = 200) =>
  new Response(body as BodyInit, { status, headers: { "content-type": type } })

beforeEach(() => {
  net.fetch.mockReset()
  net.chunks.mockReset()
})

describe("previewFrom", () => {
  it("reads the page's own card, in any attribute order, as plain text", () => {
    expect(previewFrom(`<head><meta content="Tom &amp; Jerry&#39;s" property="og:title"><meta property='og:description' content='A
      <b>line</b>'><meta property="og:image" content="/p.png?a=1&amp;b=2"></head>`, PAGE)).toEqual({
      title: "Tom & Jerry's", description: "A <b>line</b>", pictureUrl: "https://news.test/p.png?a=1&b=2",
    })
  })
  it("falls back to the title and description every page has, then to the host", () => {
    expect(previewFrom(`<title>Plain</title><meta name="description" content="About">`, PAGE)).toEqual({ title: "Plain", description: "About" })
    expect(previewFrom("<p>nothing</p>", PAGE)).toEqual({ title: "news.test" })
  })
  it("is quick on a page written to be slow", () => {
    const started = performance.now()
    for (const page of ["<meta ".repeat(160_000), `<meta ${"a".repeat(1_000_000)}`, "<title".repeat(160_000), `<meta ${"a ".repeat(500_000)}`]) {
      expect(previewFrom(page, PAGE)).toEqual({ title: "news.test" })
    }
    expect(performance.now() - started).toBeLessThan(5_000)
  })
  it("cuts long words and drops a picture that is not a web address", () => {
    const card = previewFrom(`<meta property="og:title" content="${"x".repeat(999)}"><meta property="og:image" content="javascript:alert(1)">`, PAGE)
    expect(card.title).toHaveLength(200)
    expect(card).not.toHaveProperty("pictureUrl")
  })
})

describe("readLinkPreview", () => {
  it("reads the page through the guarded fetch, with a time limit", async () => {
    net.fetch.mockResolvedValue(html("<title>Hi</title>"))
    expect(await readLinkPreview(PAGE)).toEqual({ title: "Hi" })
    expect(net.fetch).toHaveBeenCalledWith(PAGE.href, expect.objectContaining({ timeoutMs: 8_000 }))
  })
  it("reads a page in its own alphabet", async () => {
    net.fetch.mockResolvedValue(html(Uint8Array.from([...Buffer.from("<title>"), 0xf9, 0xec, 0xe5, 0xed, ...Buffer.from("</title>")]), "text/html; charset=windows-1255"))
    expect((await readLinkPreview(PAGE)).title).toBe("שלום")
  })
  it.each([
    ["blocked or unreachable", () => net.fetch.mockRejectedValue(new Error("blocked"))],
    ["missing", () => net.fetch.mockResolvedValue(html("<title>404</title>", "text/html", 404))],
    ["not a page", () => net.fetch.mockResolvedValue(html("%PDF", "application/pdf"))],
  ])("gives the host's name for a page that is %s", async (_why, arrange) => {
    arrange()
    expect(await readLinkPreview(PAGE)).toEqual({ title: "news.test" })
  })
  it("stops reading a page that never ends", async () => {
    let sent = 0
    net.fetch.mockResolvedValue(new Response(new ReadableStream({ pull: (c) => { sent += 1; c.enqueue(new Uint8Array(100_000)) } }), { headers: { "content-type": "text/html" } }))
    expect(await readLinkPreview(PAGE)).toEqual({ title: "news.test" })
    expect(sent).toBeLessThan(15)
  })
})

it("takes only a picture LinkedIn does, and none on any failure", async () => {
  const png = Buffer.from("89504e470d0a1a0a00000000", "hex")
  net.chunks.mockImplementation(async function* () { yield png })
  expect(await readPreviewPicture("https://news.test/p.png")).toEqual({ bytes: png, contentType: "image/png" })
  net.chunks.mockImplementation(async function* () { yield Buffer.from("<svg/>") })
  expect(await readPreviewPicture("https://news.test/p.svg")).toBeNull()
  net.chunks.mockImplementation(() => { throw new Error("too large") })
  expect(await readPreviewPicture("https://news.test/p.png")).toBeNull()
})

it("knows a web address", () => {
  expect(webAddress(" https://a.test/x ")?.href).toBe("https://a.test/x")
  for (const bad of ["ftp://a.test", "javascript:alert(1)", "a.test", "", null]) expect(webAddress(bad)).toBeNull()
})

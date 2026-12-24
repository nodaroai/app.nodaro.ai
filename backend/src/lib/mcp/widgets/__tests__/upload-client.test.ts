import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { linkUploadClientScript } from "../upload-client.js"
import { UPLOAD_LINK_HEADER } from "../../../upload-link-address.js"

/**
 * The upload code of an MCP upload link (the upload page and the upload
 * widget), run as the browser runs it: the script is evaluated with a stand-in
 * `XMLHttpRequest` whose answers each test gives, so the route it picks, the
 * requests it sends, what it keeps in the tab and the result it reports are the
 * script's own.
 */

const MIB = 1024 * 1024
const ASSET = "0b7c7a4e-0000-4000-8000-00000000a551"
const LINK = `${Buffer.from(JSON.stringify({ assetId: ASSET, kind: "video" })).toString("base64url")}.c2ln`
const PAGE = `https://up.test/v1/upload-page/video#${LINK}`

interface Sent {
  readonly method: string
  readonly url: string
  readonly body: unknown
  readonly headers: Record<string, string>
}

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | "error" | "hang"

interface Link {
  base: string
  token: string
}

interface Client {
  send(opts: Record<string, unknown>): { cancel(): void; done: Promise<Record<string, unknown>>; route: string }
  linkFrom(address: string): Link | null
  unfinished(link: Link | null): string | null
  routeOf(file: { size: number }, kind: string, limits: unknown, baseLimit: number): { route: string; limitBytes?: number }
  laneNote(kind: string, limits: unknown): string | null
  storedAlready(link: Link | null, limits: unknown): boolean
}

let sent: Sent[]
let answer: (req: Sent) => Answer | Promise<Answer>
/** Called right after a request's answer is delivered (before the script's own follow-up runs). */
let afterLoad: ((req: Sent) => void) | null = null

class FakeXhr {
  status = 0
  responseText = ""
  /** The script's bound on the request (ms; 0: none): a request left unanswered times out after it. */
  timeout = 0
  private method = ""
  private url = ""
  private sentHeaders: Record<string, string> = {}
  private headers: Record<string, string> = {}
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  ontimeout?: () => void
  private aborted = false
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.sentHeaders[name] = value
  }
  getResponseHeader(name: string) {
    return this.headers[name.toLowerCase()] ?? null
  }
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  send(body: unknown) {
    const parsed = typeof body === "string" ? (JSON.parse(body) as unknown) : body
    const req = { method: this.method, url: this.url, body: parsed, headers: this.sentHeaders }
    sent.push(req)
    void Promise.resolve(answer(req)).then((a) => {
      if (this.aborted) return
      if (a === "hang") {
        if (this.timeout > 0) setTimeout(() => { if (!this.aborted) this.ontimeout?.() }, this.timeout)
        return
      }
      if (a === "error") return this.onerror?.()
      const size = body instanceof Blob ? body.size : 0
      if (size > 0) this.upload.onprogress?.({ lengthComputable: true, loaded: size, total: size })
      this.status = a.status
      this.responseText = a.body === undefined ? "" : JSON.stringify(a.body)
      this.headers = Object.fromEntries(Object.entries(a.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
      this.onload?.()
      afterLoad?.(req)
    })
  }
}

/** A tab's sessionStorage, as a map. */
class FakeStorage {
  readonly items = new Map<string, string>()
  getItem(k: string) {
    return this.items.get(k) ?? null
  }
  setItem(k: string, v: string) {
    this.items.set(k, v)
  }
  removeItem(k: string) {
    this.items.delete(k)
  }
}

let storage: FakeStorage | "throws"

function loadClient(): Client {
  const html = linkUploadClientScript()
  const body = html.replace(/^<script>/, "").replace(/<\/script>$/, "")
  const win: Record<string, unknown> = {}
  Object.defineProperty(win, "sessionStorage", {
    get() {
      if (storage === "throws") throw new Error("SecurityError: storage is not available in this frame")
      return storage
    },
  })
  new Function("window", "location", "XMLHttpRequest", body)(win, { href: PAGE, origin: "https://up.test" }, FakeXhr)
  return win.NodaroLinkUpload as Client
}

const limits = (thresholdBytes: number | null) => ({
  direct: { image: { maxBytes: 25 * MIB }, audio: { maxBytes: 50 * MIB }, video: { maxBytes: 500 * MIB } },
  large: { available: true, kinds: ["video", "audio"], maxBytes: 10 * 1024 * MIB, maxDurationSeconds: 1800, thresholdBytes },
})

/** A file of `size` bytes, with `name` and `type`. */
const fileOf = (size: number, name = "long.mp4", type = "video/mp4") => new File([new Uint8Array(size)], name, { type })

const PART = 16 * MIB
const SIZE = 40 * MIB // parts of 16, 16 and 8 MiB

function openAnswer(received: number[] = [], token = "UPLOAD-TOKEN") {
  return {
    status: 200,
    body: {
      state: "open",
      token,
      partSize: PART,
      partUrls: [1, 2, 3].map((n) => `https://store.test/part/${n}`),
      received: received.map((n) => ({ partNumber: n, sizeBytes: n < 3 ? PART : 8 * MIB })),
    },
  }
}

const DONE = { status: 200, body: { ok: true, url: "https://cdn.test/uploads/handoff/video/u/k", bytes: SIZE, mime: "video/mp4", asset_id: ASSET } }

/** The lane's happy answers, with `over` taking a request first. */
function lane(over?: (req: Sent) => Answer | undefined): (req: Sent) => Answer {
  return (req) => {
    const own = over?.(req)
    if (own) return own
    if (req.url.endsWith("/large/start")) return openAnswer()
    if (req.url.startsWith("https://store.test/part/")) return { status: 200 }
    if (req.url.endsWith("/large/complete")) return DONE
    if (req.url.endsWith("/large/abort")) return { status: 200, body: { data: { aborted: true } } }
    if (req.url.endsWith("/send")) return { status: 200, body: { ok: true, url: "https://cdn.test/one", asset_id: ASSET } }
    return { status: 500 }
  }
}

beforeEach(() => {
  afterLoad = null
  sent = []
  answer = lane()
  storage = new FakeStorage()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("the link", () => {
  const client = loadClient()

  it("is read from the address's fragment, or (a link minted before) its path; anything else is no link", () => {
    expect(client.linkFrom(PAGE)).toEqual({ base: "https://up.test/v1/upload-page", token: LINK })
    expect(client.linkFrom(`https://up.test/v1/upload-page/${LINK}`)).toEqual({ base: "https://up.test/v1/upload-page", token: LINK })
    expect(client.linkFrom("https://up.test/v1/upload-page/video")).toBeNull()
    expect(client.linkFrom("https://up.test/elsewhere#x.y")).toBeNull()
  })
})

describe("the route a file takes", () => {
  const client = loadClient()

  it("with the deployment's automatic lane use off, nothing goes through the lane: over the direct limit is refused, as before", () => {
    expect(client.routeOf({ size: 100 * MIB }, "video", limits(null), 500 * MIB)).toMatchObject({ route: "direct" })
    expect(client.routeOf({ size: 600 * MIB }, "video", limits(null), 500 * MIB)).toMatchObject({ route: "refused", limitBytes: 500 * MIB })
    expect(client.laneNote("video", limits(null))).toBeNull()
  })

  it("with it on, a video or audio file over the threshold (or its direct limit, when lower) goes through the lane, up to its largest file", () => {
    const on = limits(64 * MIB)
    expect(client.routeOf({ size: 64 * MIB }, "video", on, 500 * MIB)).toMatchObject({ route: "direct" })
    expect(client.routeOf({ size: 64 * MIB + 1 }, "video", on, 500 * MIB)).toMatchObject({ route: "lane" })
    expect(client.routeOf({ size: 51 * MIB }, "audio", on, 50 * MIB)).toMatchObject({ route: "lane" })
    expect(client.routeOf({ size: 11 * 1024 * MIB }, "video", on, 500 * MIB)).toMatchObject({ route: "refused", limitBytes: 10 * 1024 * MIB })
    // Images never take the lane.
    expect(client.routeOf({ size: 30 * MIB }, "image", on, 25 * MIB)).toMatchObject({ route: "refused", limitBytes: 25 * MIB })
    expect(client.laneNote("video", on)).toBe("Larger files, up to 10 GB and 30 minutes long, are sent in parts.")
    expect(client.laneNote("image", on)).toBeNull()
  })

  it("without the server's limits, the limit the page was made with decides", () => {
    expect(client.routeOf({ size: 100 * MIB }, "video", null, 500 * MIB)).toMatchObject({ route: "direct" })
    expect(client.routeOf({ size: 501 * MIB }, "video", null, 500 * MIB)).toMatchObject({ route: "refused", limitBytes: 500 * MIB })
  })
})

describe("sending through the lane", () => {
  const send = (file = fileOf(SIZE), extra: Record<string, unknown> = {}) => {
    const client = loadClient()
    return client.send({ link: client.linkFrom(PAGE), file, kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB, ...extra })
  }

  it("starts with the link in the body, puts every part, completes, and answers the link's file", async () => {
    const progress: Array<[number, number]> = []
    const sending = send(fileOf(SIZE), { onProgress: (a: number, b: number) => progress.push([a, b]) })
    expect(sending.route).toBe("lane")
    expect(await sending.done).toEqual({ ok: true, url: DONE.body.url, assetId: ASSET })
    expect(sent[0]).toMatchObject({ method: "POST", url: "https://up.test/v1/upload-page/large/start", body: { link: LINK, filename: "long.mp4", mimeType: "video/mp4", sizeBytes: SIZE } })
    const puts = sent.filter((r) => r.method === "PUT")
    expect(puts.map((r) => r.url).sort()).toEqual([1, 2, 3].map((n) => `https://store.test/part/${n}`))
    expect(puts.map((r) => (r.body as Blob).size).sort((a, b) => a - b)).toEqual([8 * MIB, PART, PART])
    expect(sent.at(-1)).toMatchObject({ method: "POST", url: "https://up.test/v1/upload-page/large/complete", body: { token: "UPLOAD-TOKEN" } })
    // No request carries the link in its address.
    expect(sent.filter((r) => r.url.includes(LINK))).toEqual([])
    // Progress never went back, sat under 100 % until the server had the file, and reached it then.
    for (let i = 1; i < progress.length; i++) expect(progress[i]![0]).toBeGreaterThanOrEqual(progress[i - 1]![0])
    expect(progress.slice(0, -1).every(([a, b]) => a < b)).toBe(true)
    expect(progress.at(-1)).toEqual([SIZE, SIZE])
  })

  it("sends an empty type when the browser reports none (the server reads it from the name)", async () => {
    await send(fileOf(SIZE, "long.mkv", "")).done
    expect(sent[0]!.body).toMatchObject({ filename: "long.mkv", mimeType: "" })
  })

  it("a reloaded page's start gets the parts storage holds back, and sends only the others", async () => {
    answer = lane((req) => (req.url.endsWith("/large/start") ? openAnswer([1, 2]) : undefined))
    const states: string[] = []
    const result = await send(fileOf(SIZE), { onState: (s: string) => states.push(s) }).done
    expect(result.ok).toBe(true)
    expect(sent.filter((r) => r.method === "PUT").map((r) => r.url)).toEqual(["https://store.test/part/3"])
    expect(states).toEqual(["resumed", "finishing"])
  })

  it("a file the link already stored answers at once, nothing sent", async () => {
    answer = lane((req) =>
      req.url.endsWith("/large/start") ? { status: 200, body: { state: "completed", data: { url: "https://cdn.test/x", assetId: ASSET } } } : undefined,
    )
    expect(await send().done).toEqual({ ok: true, url: "https://cdn.test/x", assetId: ASSET })
    expect(sent.filter((r) => r.method === "PUT")).toEqual([])
  })

  it("a part that fails after another got through is tried again, and progress does not go back", async () => {
    vi.useFakeTimers()
    let failures = 0
    answer = lane((req) => (req.url === "https://store.test/part/2" && failures++ === 0 ? { status: 500 } : undefined))
    const progress: number[] = []
    const done = send(fileOf(SIZE), { onProgress: (a: number) => progress.push(a) }).done
    await vi.advanceTimersByTimeAsync(2000)
    expect((await done).ok).toBe(true)
    expect(sent.filter((r) => r.url === "https://store.test/part/2")).toHaveLength(2)
    for (let i = 1; i < progress.length; i++) expect(progress[i]!).toBeGreaterThanOrEqual(progress[i - 1]!)
  })

  it("a part that keeps failing ends in a failure Retry can take up, and the upload stays open (no abort)", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const done = send().done
    await vi.advanceTimersByTimeAsync(10_000)
    const result = await done
    expect(result).toMatchObject({ ok: false, lost: true })
    expect(sent.filter((r) => r.url === "https://store.test/part/2")).toHaveLength(3)
    expect(sent.some((r) => r.url.endsWith("/large/abort"))).toBe(false)
    expect(sent.some((r) => r.url.endsWith("/large/complete"))).toBe(false)
  })

  it("Cancel stops the parts and gives the upload up on the server", async () => {
    let cancel = () => {}
    answer = lane((req) => {
      if (req.url === "https://store.test/part/1") {
        cancel()
        return "hang"
      }
      return undefined
    })
    const sending = send()
    cancel = sending.cancel
    const result = await sending.done
    expect(result).toMatchObject({ ok: false, cancelled: true })
    expect(sent.find((r) => r.url.endsWith("/large/abort"))!.body).toEqual({ token: "UPLOAD-TOKEN" })
    expect(sent.some((r) => r.url.endsWith("/large/complete"))).toBe(false)
  })

  it("Cancel during a start's wait (the link busy) sends no start again", async () => {
    vi.useFakeTimers()
    answer = lane((req) =>
      req.url.endsWith("/large/start") ? { status: 409, body: { error: { code: "upload_in_progress", message: "busy" } }, headers: { "retry-after": "3" } } : undefined,
    )
    const sending = send()
    await vi.advanceTimersByTimeAsync(100)
    sending.cancel()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    expect(sent.filter((r) => r.url.endsWith("/large/start"))).toHaveLength(1)
  })

  it("Cancel during a part's retry wait tries the part no more and gives the upload up", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const sending = send()
    await vi.advanceTimersByTimeAsync(100)
    sending.cancel()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    expect(sent.filter((r) => r.url === "https://store.test/part/2")).toHaveLength(1)
    expect(sent.filter((r) => r.url.endsWith("/large/abort"))).toHaveLength(1)
  })

  it("Cancel while the start is answered gives the upload it opened up at once", async () => {
    let cancel = () => {}
    afterLoad = (req) => {
      if (req.url.endsWith("/large/start")) cancel()
    }
    const sending = send()
    cancel = sending.cancel
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    expect(sent.filter((r) => r.method === "PUT")).toEqual([])
    expect(sent.filter((r) => r.url.endsWith("/large/abort")).map((r) => r.body)).toEqual([{ token: "UPLOAD-TOKEN" }])
  })

  it("asks complete again while the server is completing", async () => {
    vi.useFakeTimers()
    let asked = 0
    answer = lane((req) =>
      req.url.endsWith("/large/complete") && asked++ === 0
        ? { status: 409, body: { error: { code: "upload_completing", message: "busy" } }, headers: { "retry-after": "1" } }
        : undefined,
    )
    const done = send().done
    await vi.advanceTimersByTimeAsync(2000)
    expect((await done).ok).toBe(true)
    expect(asked).toBe(2)
  })

  it("a refusal is reported with the server's own message", async () => {
    answer = lane((req) =>
      req.url.endsWith("/large/complete") ? { status: 422, body: { error: { code: "media_too_long", message: "Too long." } } } : undefined,
    )
    expect(await send().done).toMatchObject({ ok: false, message: "Too long.", code: "media_too_long", status: 422 })
  })
})

describe("Retry, Cancel and a busy link", () => {
  const sendWith = (client: Client, file: File) =>
    client.send({ link: client.linkFrom(PAGE), file, kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB })
  /** The parts answer of an open upload whose storage holds `received`. */
  const partsAnswer = (received: number[]) => ({
    status: 200,
    body: {
      data: {
        state: "open",
        partSize: PART,
        partCount: 3,
        received: received.map((n) => ({ partNumber: n, sizeBytes: n < 3 ? PART : 8 * MIB })),
        missing: [1, 2, 3].filter((n) => !received.includes(n)).map((n) => ({ partNumber: n, sizeBytes: n < 3 ? PART : 8 * MIB, url: `https://store.test/part/${n}?again` })),
      },
    },
  })

  it("a Retry in the same page goes on with the upload's own token (even once the link has expired): the parts it lacks, then complete; no new start", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const file = fileOf(SIZE)
    const first = sendWith(client, file).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await first).toMatchObject({ ok: false, lost: true })
    vi.useRealTimers()

    sent = []
    // The link has expired: a start would be refused; the upload's token still answers.
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return { status: 403, body: { error: { code: "invalid_token", message: "Link expired or invalid." } } }
      if (req.url.endsWith("/large/parts")) return partsAnswer([1, 3])
      return undefined
    })
    expect(await sendWith(client, file).done).toEqual({ ok: true, url: DONE.body.url, assetId: ASSET })
    expect(sent.map((r) => r.url)).toEqual([
      "https://up.test/v1/upload-page/large/parts",
      "https://store.test/part/2?again",
      "https://up.test/v1/upload-page/large/complete",
    ])
    expect(sent[0]!.body).toEqual({ token: "UPLOAD-TOKEN" })
    // Nothing new kept in the tab: the token is held in memory only.
    expect(JSON.stringify([...(storage as FakeStorage).items])).not.toContain("UPLOAD-TOKEN")
  })

  it("a Retry whose parts request finds the server busy keeps the upload's token: no start (refused past the link's hour), and the next Retry goes on", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const file = fileOf(SIZE)
    const first = sendWith(client, file).done
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    vi.useRealTimers()
    sent = []
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return { status: 403, body: { error: { code: "invalid_token", message: "Link expired or invalid." } } }
      if (req.url.endsWith("/large/parts")) return { status: 503, body: { error: { code: "large_upload_busy", message: "busy" } } }
      return undefined
    })
    expect(await sendWith(client, file).done).toMatchObject({ ok: false, lost: true })
    expect(sent.some((r) => r.url.endsWith("/large/start"))).toBe(false)
    sent = []
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return { status: 403, body: { error: { code: "invalid_token", message: "Link expired or invalid." } } }
      if (req.url.endsWith("/large/parts")) return partsAnswer([1, 3])
      return undefined
    })
    expect((await sendWith(client, file).done).ok).toBe(true)
    expect(sent.some((r) => r.url.endsWith("/large/start"))).toBe(false)
  })

  it("a complete answered 503 (the server could not read the link's state) is asked again", async () => {
    vi.useFakeTimers()
    let busy = 1
    answer = lane((req) =>
      req.url.endsWith("/large/complete") && busy-- > 0 ? { status: 503, body: { error: { code: "large_upload_busy", message: "busy" } }, headers: { "retry-after": "3" } } : undefined,
    )
    const done = sendWith(loadClient(), fileOf(SIZE)).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await done).toEqual({ ok: true, url: DONE.body.url, assetId: ASSET })
    expect(sent.filter((r) => r.url.endsWith("/large/complete"))).toHaveLength(2)
  })

  it("a complete that never answers still ends (every request is bounded), keeping the upload's token for a Retry", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url.endsWith("/large/complete") ? "hang" : undefined))
    const client = loadClient()
    const file = fileOf(SIZE)
    const done = sendWith(client, file).done
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
    expect(await done).toMatchObject({ ok: false, lost: true })
    vi.useRealTimers()
    sent = []
    answer = lane((req) => (req.url.endsWith("/large/parts") ? { status: 200, body: { data: { state: "completing" } } } : undefined))
    expect((await sendWith(client, file).done).ok).toBe(true)
    expect(sent.map((r) => r.url)).toEqual(["https://up.test/v1/upload-page/large/parts", "https://up.test/v1/upload-page/large/complete"])
  })

  it("Cancel ends even when the abort by the link never answers", async () => {
    vi.useFakeTimers()
    let release: (() => void) | null = null
    const rest = lane((req) => (req.url.endsWith("/large/abort") ? "hang" : undefined))
    answer = (req) => (req.url.endsWith("/large/start") ? new Promise<Answer>((r) => { release = () => r("error") }) : rest(req))
    const sending = sendWith(loadClient(), fileOf(SIZE))
    await vi.advanceTimersByTimeAsync(0)
    sending.cancel()
    release!()
    await vi.advanceTimersByTimeAsync(30 * 60 * 1000)
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
  })

  it("a complete still being completed past its deadline keeps the upload's token: a later Retry finds the stored file", async () => {
    vi.useFakeTimers()
    answer = lane((req) =>
      req.url.endsWith("/large/complete") ? { status: 409, body: { error: { code: "upload_completing", message: "busy" } }, headers: { "retry-after": "60" } } : undefined,
    )
    const client = loadClient()
    const file = fileOf(SIZE)
    const done = sendWith(client, file).done
    await vi.advanceTimersByTimeAsync(11 * 60 * 1000)
    expect(await done).toMatchObject({ ok: false, lost: true, code: "upload_completing" })
    vi.useRealTimers()
    sent = []
    answer = lane((req) => (req.url.endsWith("/large/parts") ? { status: 200, body: { data: { state: "completed" } } } : undefined))
    expect(await sendWith(client, file).done).toEqual({ ok: true, url: DONE.body.url, assetId: ASSET })
    expect(sent[0]).toMatchObject({ url: "https://up.test/v1/upload-page/large/parts", body: { token: "UPLOAD-TOKEN" } })
  })

  it("a Retry whose upload can no longer go on (its token refused) starts again", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const file = fileOf(SIZE)
    const first = sendWith(client, file).done
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    vi.useRealTimers()
    sent = []
    answer = lane((req) => (req.url.endsWith("/large/parts") ? { status: 400, body: { error: { code: "invalid_token", message: "expired" } } } : undefined))
    expect((await sendWith(client, file).done).ok).toBe(true)
    expect(sent.map((r) => r.url.replace(/^https:\/\/[^/]+/, "")).slice(0, 2)).toEqual(["/v1/upload-page/large/parts", "/v1/upload-page/large/start"])
  })

  it("a Retry with another file starts again (the held upload is not asked)", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const first = sendWith(client, fileOf(SIZE, "a.mp4")).done
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    vi.useRealTimers()
    sent = []
    answer = lane()
    expect((await sendWith(client, fileOf(SIZE, "b.mp4")).done).ok).toBe(true)
    expect(sent.some((r) => r.url.endsWith("/large/parts"))).toBe(false)
    expect(sent[0]!.url).toBe("https://up.test/v1/upload-page/large/start")
  })

  it("Cancel while the start is out (its answer never read) gives the link's open upload up by the link", async () => {
    let cancel = () => {}
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) {
        queueMicrotask(() => cancel())
        return "hang"
      }
      return undefined
    })
    const client = loadClient()
    const sending = sendWith(client, fileOf(SIZE))
    cancel = sending.cancel
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    expect(sent.filter((r) => r.url.endsWith("/large/abort")).map((r) => r.body)).toEqual([{ link: LINK }])
    expect(sent.filter((r) => r.url.includes(LINK))).toEqual([])
  })

  it("abort by the link is asked again while the upload is still being opened, a few times at most", async () => {
    vi.useFakeTimers()
    let cancel = () => {}
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) {
        queueMicrotask(() => cancel())
        return "hang"
      }
      if (req.url.endsWith("/large/abort")) return { status: 409, body: { error: { code: "upload_in_progress", message: "busy" } }, headers: { "retry-after": "1" } }
      return undefined
    })
    const client = loadClient()
    const sending = sendWith(client, fileOf(SIZE))
    cancel = sending.cancel
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    expect(sent.filter((r) => r.url.endsWith("/large/abort"))).toHaveLength(5)
  })

  it("a link kept busy past the start's deadline ends with a message and Retry, not a wait without end", async () => {
    vi.useFakeTimers()
    answer = lane((req) =>
      req.url.endsWith("/large/start") ? { status: 409, body: { error: { code: "upload_completing", message: "busy" } }, headers: { "retry-after": "3" } } : undefined,
    )
    const done = sendWith(loadClient(), fileOf(SIZE)).done
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
    expect(await done).toMatchObject({ ok: false, busy: true, message: "The link is busy with another upload. Please try again in a moment." })
    const starts = sent.filter((r) => r.url.endsWith("/large/start")).length
    expect(starts).toBeGreaterThan(30)
    expect(starts).toBeLessThanOrEqual(41)
  })
})

describe("a link that already stored its file", () => {
  it("a send told so drops the tab's note and says the file was uploaded", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const link = client.linkFrom(PAGE)
    const first = client.send({ link, file: fileOf(SIZE, "holiday.mp4"), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    await first
    vi.useRealTimers()
    expect(loadClient().unfinished(link)).toBe("holiday.mp4")

    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return { status: 409, body: { error: { code: "token_already_used", message: "This upload link has already been used." } } }
      if (req.url.endsWith("/large/limits")) return { status: 200, body: { data: { ...limits(16 * MIB), link: { stored: true } } } }
      return undefined
    })
    const reloaded = loadClient()
    const result = await reloaded.send({ link, file: fileOf(SIZE, "holiday.mp4"), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    expect(result).toMatchObject({ ok: false, alreadyStored: true, message: "A file was already uploaded through this link." })
    expect(reloaded.unfinished(link)).toBeNull()
  })

  it("'used' with the server not confirming a stored file is reported as the refusal it is (no 'uploaded'), and the note stays", async () => {
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return { status: 409, body: { error: { code: "token_already_used", message: "This upload link has already been used." } } }
      if (req.url.endsWith("/large/limits")) return { status: 200, body: { data: { ...limits(16 * MIB), link: { stored: false } } } }
      return undefined
    })
    const client = loadClient()
    const link = client.linkFrom(PAGE)
    const result = await client.send({ link, file: fileOf(SIZE, "holiday.mp4"), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    expect(result).toMatchObject({ ok: false, code: "token_already_used", message: "This upload link has already been used." })
    expect(result.alreadyStored).toBeUndefined()
    expect(sent.some((r) => r.url.endsWith("/large/limits"))).toBe(true)
  })

  it("the limits saying so drop the tab's note; otherwise it stays", () => {
    const s = storage as FakeStorage
    s.setItem(`upload-link:${ASSET}`, JSON.stringify({ key: ASSET, name: "holiday.mp4" }))
    const client = loadClient()
    const link = client.linkFrom(PAGE)
    expect(client.storedAlready(link, { ...limits(null), link: { stored: false } })).toBe(false)
    expect(client.storedAlready(link, limits(null))).toBe(false)
    expect(client.unfinished(link)).toBe("holiday.mp4")
    expect(client.storedAlready(link, { ...limits(null), link: { stored: true } })).toBe(true)
    expect(client.unfinished(link)).toBeNull()
  })
})

describe("when storage cannot be reached from here (the frame's policy, or the bucket's cross-origin rule)", () => {
  const unreachable = lane((req) => (req.url.startsWith("https://store.test/part/") ? "error" : undefined))

  it("a file the one-request upload takes goes that way: the lane's upload given up first, the same link, one file", async () => {
    answer = unreachable
    const client = loadClient()
    const states: string[] = []
    // The lane on at 16 MiB; the file (40 MiB) is within the direct limit (500 MiB).
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(SIZE), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB, onState: (s: string) => states.push(s) }).done
    expect(result).toEqual({ ok: true, url: "https://cdn.test/one", assetId: ASSET })
    const order = sent.map((r) => r.url.replace("https://up.test/v1/upload-page", "").replace(/https:\/\/store\.test\/part\/\d/, "PUT"))
    expect(order.filter((u) => u !== "PUT")).toEqual(["/large/start", "/large/abort", "/send"])
    expect(order.indexOf("/large/abort")).toBeLessThan(order.indexOf("/send"))
    expect(states).toEqual(["direct"])
  })

  it("a larger file ends with a message that says so, and the lane's upload is given up", async () => {
    answer = unreachable
    const client = loadClient()
    // A deployment whose one-request limit (20 MiB) is under the file (40 MiB).
    const low = { ...limits(16 * MIB), direct: { ...limits(16 * MIB).direct, video: { maxBytes: 20 * MIB } } }
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(SIZE), kind: "video", limits: low, baseLimit: 500 * MIB }).done
    expect(result).toMatchObject({ ok: false, unreachable: true })
    expect(String(result.message)).toContain("20 MB")
    expect(sent.some((r) => r.url.endsWith("/send"))).toBe(false)
    expect(sent.filter((r) => r.url.endsWith("/large/abort"))).toHaveLength(1)
  })

  it("never falls back once a part got through (a resumed upload): the failure is Retry's", async () => {
    vi.useFakeTimers()
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) return openAnswer([1])
      return req.url.startsWith("https://store.test/part/") ? "error" : undefined
    })
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(SIZE), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await done).toMatchObject({ ok: false, lost: true })
    expect(sent.some((r) => r.url.endsWith("/send"))).toBe(false)
  })
})

describe("sending in one request", () => {
  it("posts the form with the link's token in a header, never in the address, with progress, and answers its file", async () => {
    answer = () => ({ status: 200, body: { ok: true, url: "https://cdn.test/a", asset_id: ASSET } })
    const client = loadClient()
    const file = fileOf(2 * MIB, "clip.mp4")
    const sending = client.send({ link: client.linkFrom(PAGE), file, kind: "video", limits: limits(null), baseLimit: 500 * MIB })
    expect(sending.route).toBe("direct")
    expect(await sending.done).toEqual({ ok: true, url: "https://cdn.test/a", assetId: ASSET })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: "POST", url: "https://up.test/v1/upload-page/send", headers: { [UPLOAD_LINK_HEADER]: LINK } })
    expect(sent[0]!.body).toBeInstanceOf(FormData)
  })

  it("a file over the limit is refused before a byte is sent", async () => {
    const client = loadClient()
    const sending = client.send({ link: client.linkFrom(PAGE), file: fileOf(3 * MIB), kind: "video", limits: null, baseLimit: 2 * MIB })
    expect(await sending.done).toMatchObject({ ok: false, refused: true, limitBytes: 2 * MIB })
    expect(sent).toEqual([])
  })

  const UNAVAILABLE = { status: 503, body: { error: { code: "upload_unavailable", message: "Uploads are unavailable for a moment. Please try again." } }, headers: { "Retry-After": "2" } }

  it("a 503 with Retry-After (nothing stored) is sent again after its wait, the same file to the same link", async () => {
    vi.useFakeTimers()
    let calls = 0
    answer = () => (++calls === 1 ? UNAVAILABLE : { status: 200, body: { ok: true, url: "https://cdn.test/a", asset_id: ASSET } })
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(1_000)
    expect(sent).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await done).toEqual({ ok: true, url: "https://cdn.test/a", assetId: ASSET })
    expect(sent).toHaveLength(2)
    expect(sent.every((r) => r.url === "https://up.test/v1/upload-page/send" && r.headers[UPLOAD_LINK_HEADER] === LINK)).toBe(true)
    expect(sent[1]!.body).toBeInstanceOf(FormData)
  })

  it("a 503 that keeps coming is asked a few times, then reported (Retry can take it up)", async () => {
    vi.useFakeTimers()
    answer = () => UNAVAILABLE
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    const result = await done
    expect(result).toMatchObject({ ok: false, code: "upload_unavailable" })
    expect(result.final).toBeUndefined()
    expect(sent).toHaveLength(3)
  })

  it("another 503 (the server's upload memory full) is the answer, not sent again by this path", async () => {
    answer = () => ({ status: 503, body: { error: { code: "uploads_busy", message: "busy" } }, headers: { "Retry-After": "2" } })
    const client = loadClient()
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    expect(result).toMatchObject({ ok: false, code: "uploads_busy" })
    expect(sent).toHaveLength(1)
  })

  it("the retry deadline starts at the first 503, not before a slow first send", async () => {
    vi.useFakeTimers()
    let calls = 0
    // The first send takes longer than the whole busy deadline before it is answered.
    answer = () => (++calls === 1 ? new Promise((r) => setTimeout(() => r(UNAVAILABLE), 3 * 60 * 1000)) : { status: 200, body: { ok: true, url: "https://cdn.test/a", asset_id: ASSET } })
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000 + 2_500)
    expect(await done).toMatchObject({ ok: true })
    expect(sent).toHaveLength(2)
  })

  const sendsTo = (url: string) => sent.filter((r) => r.url === url).length
  const SEND = "https://up.test/v1/upload-page/send"
  const LIMITS = "https://up.test/v1/upload-page/large/limits"
  const stored = (yes: boolean) => ({ status: 200, body: { data: { ...limits(null), link: { stored: yes } } } })

  it("no answer at all (a refusal before the body is read) is sent again once the limits say the link holds no file", async () => {
    vi.useFakeTimers()
    let sends = 0
    answer = (req) => (req.url === LIMITS ? stored(false) : ++sends === 1 ? "error" : { status: 200, body: { ok: true, url: "https://cdn.test/a", asset_id: ASSET } })
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(2_500)
    expect(await done).toEqual({ ok: true, url: "https://cdn.test/a", assetId: ASSET })
    expect(sendsTo(SEND)).toBe(2)
    expect(sendsTo(LIMITS)).toBe(1)
  })

  it("no answer, and the limits say a file landed: reported as uploaded, never stored twice", async () => {
    answer = (req) => (req.url === LIMITS ? stored(true) : "error")
    const client = loadClient()
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    expect(result).toMatchObject({ ok: false, alreadyStored: true })
    expect(sendsTo(SEND)).toBe(1)
  })

  it("Cancel while the limits are checked after a lost send ends at once, and that check is bounded", async () => {
    vi.useFakeTimers()
    answer = (req) => (req.url === LIMITS ? "hang" : "error")
    const client = loadClient()
    const sending = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB })
    await vi.advanceTimersByTimeAsync(100)
    expect(sendsTo(LIMITS)).toBe(1)
    sending.cancel()
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    // Without Cancel, an unanswered check ends after its own timeout as a network error, nothing sent again.
    const again = loadClient().send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB })
    await vi.advanceTimersByTimeAsync(10_500)
    expect(await again.done).toMatchObject({ ok: false, lost: true })
    expect(sendsTo(SEND)).toBe(2)
  })

  it("a resend after a lost send told the link is in progress checks again after its wait: a file that landed meanwhile is reported as uploaded", async () => {
    vi.useFakeTimers()
    let checks = 0
    answer = (req) => {
      if (req.url === LIMITS) return stored(++checks > 1)
      return sendsTo(SEND) === 1 ? "error" : { status: 409, body: { error: { code: "upload_in_progress", message: "busy" } }, headers: { "Retry-After": "2" } }
    }
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await done).toMatchObject({ ok: false, alreadyStored: true })
    expect(sendsTo(SEND)).toBe(2)
    expect(sendsTo(LIMITS)).toBeGreaterThanOrEqual(2)
  })

  it("the 2-minute deadline is checked again right before a resend: a check of the limits that runs past it sends nothing more", async () => {
    vi.useFakeTimers()
    let sends = 0
    answer = (req) => {
      // The check of the limits answers late (within its own bound), after the deadline has passed.
      if (req.url === LIMITS) return new Promise((r) => setTimeout(() => r(stored(false)), 9_000))
      sends++
      // The first send is refused for a moment (the deadline starts: 2 minutes); the second gets no answer at 1:57.
      if (sends === 1) return UNAVAILABLE
      if (sends === 2) return new Promise((r) => setTimeout(() => r("error"), 115_000))
      return { status: 200, body: { ok: true, url: "https://cdn.test/a", asset_id: ASSET } }
    }
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(3 * 60 * 1000)
    expect(await done).toMatchObject({ ok: false, lost: true })
    expect(sendsTo(SEND)).toBe(2)
    expect(sendsTo(LIMITS)).toBe(1)
  })

  it("no answer, and the limits cannot be read: a network error, not sent again", async () => {
    answer = (req) => (req.url === LIMITS ? "error" : "error")
    const client = loadClient()
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    expect(result).toMatchObject({ ok: false, lost: true })
    expect(sendsTo(SEND)).toBe(1)
  })

  it("no answer every time: three sends at most, then a network error", async () => {
    vi.useFakeTimers()
    answer = (req) => (req.url === LIMITS ? stored(false) : "error")
    const client = loadClient()
    const done = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await done).toMatchObject({ ok: false, lost: true })
    expect(sendsTo(SEND)).toBe(3)
  })

  it("a 503 without Retry-After is the answer, not sent again", async () => {
    answer = () => ({ status: 503, body: UNAVAILABLE.body })
    const client = loadClient()
    const result = await client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB }).done
    expect(result).toMatchObject({ ok: false, code: "upload_unavailable" })
    expect(sent).toHaveLength(1)
  })

  it("Cancel during the wait after a 503 sends nothing more", async () => {
    vi.useFakeTimers()
    answer = () => UNAVAILABLE
    const client = loadClient()
    const sending = client.send({ link: client.linkFrom(PAGE), file: fileOf(MIB, "a.png", "image/png"), kind: "image", limits: limits(null), baseLimit: 25 * MIB })
    await vi.advanceTimersByTimeAsync(500)
    sending.cancel()
    expect(await sending.done).toMatchObject({ ok: false, cancelled: true })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(sent).toHaveLength(1)
  })
})

describe("what the tab keeps", () => {
  it("only the link's Media id and the file's name, while the upload is unfinished; nothing once it is stored", async () => {
    vi.useFakeTimers()
    answer = lane((req) => (req.url === "https://store.test/part/2" ? { status: 500 } : undefined))
    const client = loadClient()
    const link = client.linkFrom(PAGE)
    const done = client.send({ link, file: fileOf(SIZE, "holiday.mp4"), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await done).ok).toBe(false)
    const s = storage as FakeStorage
    expect([...s.items.keys()]).toEqual([`upload-link:${ASSET}`])
    expect(JSON.parse(s.items.get(`upload-link:${ASSET}`)!)).toEqual({ key: ASSET, name: "holiday.mp4" })
    // Nothing of the link, its token or any address.
    expect(JSON.stringify([...s.items])).not.toContain(LINK)
    expect(JSON.stringify([...s.items])).not.toContain("https://")
    // A reloaded page asks which file to pick again.
    expect(loadClient().unfinished(link)).toBe("holiday.mp4")

    vi.useRealTimers()
    answer = lane()
    expect((await loadClient().send({ link, file: fileOf(SIZE, "holiday.mp4"), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done).ok).toBe(true)
    expect(s.items.size).toBe(0)
  })

  it("a frame with no storage keeps nothing and never fails for it", async () => {
    storage = "throws"
    const client = loadClient()
    const link = client.linkFrom(PAGE)
    expect(client.unfinished(link)).toBeNull()
    expect((await client.send({ link, file: fileOf(SIZE), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done).ok).toBe(true)
  })
})

describe("bounded waits and a link that can take no file", () => {
  const send = (file = fileOf(SIZE)) => {
    const client = loadClient()
    return client.send({ link: client.linkFrom(PAGE), file, kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB })
  }

  it("a Cancel during the start gives the upload up by the link for at most 30 seconds in all, however its asks go", async () => {
    vi.useFakeTimers()
    let cancel = () => {}
    answer = lane((req) => {
      if (req.url.endsWith("/large/start")) {
        cancel()
        return "hang"
      }
      if (req.url.endsWith("/large/abort")) return "hang"
      return undefined
    })
    const sending = send()
    cancel = sending.cancel
    let result: Record<string, unknown> | null = null
    void sending.done.then((r) => { result = r })
    await vi.advanceTimersByTimeAsync(31_000)
    expect(result).toMatchObject({ ok: false, cancelled: true })
    const aborts = sent.filter((r) => r.url.endsWith("/large/abort"))
    expect(aborts.length).toBeGreaterThanOrEqual(1)
    expect(aborts.length).toBeLessThanOrEqual(5)
    expect(aborts.every((r) => (r.body as { link?: string }).link === LINK)).toBe(true)
  })

  it("a start answered 503 with Retry-After is asked again a few times, and goes on when the server answers", async () => {
    vi.useFakeTimers()
    let starts = 0
    answer = lane((req) =>
      req.url.endsWith("/large/start") && starts++ < 2
        ? { status: 503, body: { error: { code: "upload_unavailable", message: "a moment" } }, headers: { "retry-after": "2" } }
        : undefined,
    )
    const done = send().done
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await done).ok).toBe(true)
    expect(sent.filter((r) => r.url.endsWith("/large/start"))).toHaveLength(3)
  })

  it("a start that keeps answering 503 stops after its few tries with the server's message", async () => {
    vi.useFakeTimers()
    answer = lane((req) =>
      req.url.endsWith("/large/start") ? { status: 503, body: { error: { code: "upload_unavailable", message: "a moment" } }, headers: { "retry-after": "2" } } : undefined,
    )
    const done = send().done
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await done).toMatchObject({ ok: false, message: "a moment", status: 503 })
    expect(sent.filter((r) => r.url.endsWith("/large/start"))).toHaveLength(3)
  })

  it("a 503 without Retry-After is not asked again", async () => {
    answer = lane((req) => (req.url.endsWith("/large/start") ? { status: 503, body: { error: { code: "x", message: "down" } } } : undefined))
    expect(await send().done).toMatchObject({ ok: false, status: 503 })
    expect(sent.filter((r) => r.url.endsWith("/large/start"))).toHaveLength(1)
  })

  it("a start told the link is spent fails for good: no Retry is offered (final)", async () => {
    answer = lane((req) =>
      req.url.endsWith("/large/start") ? { status: 409, body: { error: { code: "upload_link_spent", message: "Ask for a new link." } } } : undefined,
    )
    expect(await send().done).toMatchObject({ ok: false, code: "upload_link_spent", final: true })
  })

  it("a complete told the link is spent is not final: a Retry starts again, and that start makes the link usable", async () => {
    const client = loadClient()
    let completes = 0
    answer = lane((req) =>
      req.url.endsWith("/large/complete") && completes++ === 0
        ? { status: 409, body: { error: { code: "upload_link_spent", message: "spent" } } }
        : undefined,
    )
    const first = await client.send({ link: client.linkFrom(PAGE), file: fileOf(SIZE), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    expect(first).toMatchObject({ ok: false, code: "upload_link_spent" })
    expect(first.final).toBeUndefined()
    const retry = await client.send({ link: client.linkFrom(PAGE), file: fileOf(SIZE), kind: "video", limits: limits(16 * MIB), baseLimit: 500 * MIB }).done
    expect(retry.ok).toBe(true)
    expect(sent.filter((r) => r.url.endsWith("/large/start"))).toHaveLength(2)
  })

  it("the one-request upload told the link is spent fails for good too", async () => {
    const client = loadClient()
    answer = lane((req) => (req.url.endsWith("/send") ? { status: 409, body: { error: { code: "upload_link_spent", message: "spent" } } } : undefined))
    const small = fileOf(MIB, "a.png", "image/png")
    const result = await client.send({ link: client.linkFrom(PAGE), file: small, kind: "image", limits: limits(16 * MIB), baseLimit: 25 * MIB }).done
    expect(result).toMatchObject({ ok: false, code: "upload_link_spent", final: true })
  })
})

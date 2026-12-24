/**
 * The editor's large uploads (`lib/sdk-upload.ts`) against real local HTTP
 * servers: one stands in for the API, one for storage. The lane itself is the
 * SDK's (`uploads.upload`); what is held here is how the editor uses it:
 *
 *  - the file goes up in parts, in the editor's workspace, with its progress;
 *  - an interrupted upload, picked again (a new page: a new client and a new
 *    `File` of the same bytes), sends only the parts storage does not hold,
 *    under the same retry key, which is all the store keeps;
 *  - a cancel gives the upload up on the server and rejects with the caller's reason;
 *  - a lost answer to `complete` is asked again, never followed by an abort;
 *  - the lane closed at start: a file the direct route takes goes there;
 *  - no failure carries the retry key.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { webcrypto } from "node:crypto"
import type { AddressInfo } from "node:net"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { ClientOptions } from "@nodaro/sdk/client"
import type { UploadResumeStore } from "@nodaro/sdk/uploads"
import { EDITOR_RESUME_PREFIX, SdkUploadFailed, uploadFailureOf, uploadWithSdk } from "../sdk-upload"
import { StorageExceededError, uploadFile } from "../api"
import { UploadLaneError, UploadNotSentError, UploadTooLargeError } from "../upload-limits"
import { queryClient } from "../query-client"
import { useLocaleStore } from "../locale-store"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"

// The editor's own upload (`uploadFile`) runs against these servers too: its SDK client is pointed at them.
const app = vi.hoisted(() => ({ options: { baseUrl: "", auth: { getToken: () => Promise.resolve("session-token") } }, workspace: null as string | null }))
// Read when used, so a test with new options has a new client (and the limits it keeps).
vi.mock("@/lib/nodaro-client", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  get NODARO_CLIENT_OPTIONS() {
    return app.options
  },
}))
vi.mock("@/lib/workspace-context", async (importOriginal) => ({ ...(await importOriginal<object>()), getActiveWorkspaceId: () => app.workspace }))
vi.mock("@/lib/supabase", () => ({
  createClient: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: null } }) } }),
}))

const PART = 1000
const THRESHOLD = 2500
const DIRECT = 5000
const WORKSPACE = "ws_123"
const TOKEN = "session-token"

interface Upload {
  readonly key: string | undefined
  readonly token: string
  readonly sizeBytes: number
  readonly parts: Map<number, number>
  completed?: Record<string, unknown>
  aborted: boolean
}

interface Behaviour {
  /** A part's answer status by its number and try (1-based); undefined stores it. */
  part?: (partNumber: number, attempt: number) => number | undefined
  /** Called when a part arrives. */
  onPart?: (partNumber: number) => void
  /** How many `complete` answers are lost (the work done, the connection cut). */
  loseCompleteAnswers?: number
  /** The deployment's switch for automatic lane use; on (`THRESHOLD`) unless set to null. */
  thresholdBytes?: number | null
  /** The start answers this instead (nothing opened). */
  start?: { readonly status: number; readonly body: unknown }
  /** The limits are not read: their request fails. */
  limitsFail?: boolean
  /** The start answers this for a key, instead of opening (undefined: opens as usual). */
  startFor?: (key: string | undefined) => { readonly status: number; readonly body: unknown } | undefined
  /** `POST /v1/upload` answers this instead of storing the file. */
  direct?: { readonly status: number; readonly body: unknown }
  /** How many `POST /v1/upload` answers are lost after the file was stored (the connection cut). */
  loseDirectAnswers?: number
}

interface Servers {
  readonly api: string
  readonly log: string[]
  readonly uploads: Upload[]
  readonly startKeys: Array<string | undefined>
  /** Files stored by `POST /v1/upload`, by the retry key they came with. */
  readonly directStores: Array<{ readonly key: string | undefined; readonly sizeBytes: number }>
  /** Every API request's workspace and auth headers. */
  readonly headers: Array<{ path: string; workspace: string | undefined; auth: string | undefined }>
  close(): Promise<void>
}

const body = async (req: IncomingMessage): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

/** The page runs on another origin than both servers, as the editor's page does with storage: they answer it. */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key, X-Nodaro-Workspace, X-Nodaro-Client",
  "Access-Control-Expose-Headers": "ETag",
}

const send = (res: ServerResponse, status: number, value: unknown): void => {
  res.writeHead(status, { "Content-Type": "application/json", ...CORS })
  res.end(JSON.stringify(value))
}

/** A preflight: answered, and not logged. */
function preflight(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== "OPTIONS") return false
  res.writeHead(204, CORS)
  res.end()
  return true
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const stored = (u: Pick<Upload, "token" | "sizeBytes">) => ({
  url: `https://cdn.example.com/${u.token}.mp4`,
  thumbnailUrl: `https://cdn.example.com/${u.token}.jpg`,
  assetId: `asset_${u.token}`,
  category: "video",
  filename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: u.sizeBytes,
  metadata: { width: 1920, height: 1080, durationSeconds: 4 },
  r2Key: `uploads/${u.token}.mp4`,
})

async function startServers(behaviour: Behaviour = {}): Promise<Servers> {
  const log: string[] = []
  const uploads: Upload[] = []
  const startKeys: Array<string | undefined> = []
  const directStores: Servers["directStores"] = []
  let lostDirect = 0
  const headers: Servers["headers"] = []
  const tries = new Map<string, number>()
  let tokens = 0
  let lost = 0

  const storage = createServer(async (req, res) => {
    if (preflight(req, res)) return
    const [, , token, n] = (req.url ?? "").split("/")
    const partNumber = Number(n)
    log.push(`PUT part ${partNumber}`)
    behaviour.onPart?.(partNumber)
    const bytes = await body(req)
    const attempt = (tries.get(`${token}:${partNumber}`) ?? 0) + 1
    tries.set(`${token}:${partNumber}`, attempt)
    const refused = behaviour.part?.(partNumber, attempt)
    if (refused !== undefined) return send(res, refused, {})
    uploads.find((u) => u.token === token)?.parts.set(partNumber, bytes.length)
    res.writeHead(200, { ETag: `"${token}-${partNumber}"`, ...CORS })
    res.end()
  })
  const storageUrl = await listen(storage)

  const api = createServer(async (req, res) => {
    if (preflight(req, res)) return
    const url = new URL(req.url ?? "", "http://x")
    const raw = await body(req)
    const json = raw.length > 0 && req.headers["content-type"]?.includes("json") ? (JSON.parse(raw.toString()) as Record<string, unknown>) : {}
    const key = req.headers["idempotency-key"] as string | undefined
    headers.push({ path: url.pathname, workspace: req.headers["x-nodaro-workspace"] as string | undefined, auth: req.headers.authorization })
    if (url.pathname !== "/v1/uploads/limits") log.push(`${req.method} ${url.pathname}`)
    if (url.pathname === "/v1/uploads/limits") {
      if (behaviour.limitsFail) return send(res, 503, { error: { code: "internal_error", message: "unavailable" } })
      return send(res, 200, {
        data: {
          direct: { video: { maxBytes: DIRECT, mimeTypes: ["video/mp4"] } },
          large: { available: true, kinds: ["video", "audio"], maxBytes: 100_000, maxDurationSeconds: 1800, thresholdBytes: behaviour.thresholdBytes === undefined ? THRESHOLD : behaviour.thresholdBytes, uploadOrigin: storageUrl },
        },
      })
    }
    if (url.pathname === "/v1/upload" && behaviour.direct) return send(res, behaviour.direct.status, behaviour.direct.body)
    if (url.pathname === "/v1/upload") {
      directStores.push({ key, sizeBytes: raw.length })
      if (lostDirect < (behaviour.loseDirectAnswers ?? 0)) {
        lostDirect++
        req.socket.destroy()
        return
      }
      return send(res, 200, { data: stored({ token: "direct", sizeBytes: raw.length }) })
    }
    if (url.pathname.startsWith("/v1/uploads/by-key/")) {
      const asked = decodeURIComponent(url.pathname.slice("/v1/uploads/by-key/".length))
      const found = directStores.find((d) => d.key === asked)
      return found ? send(res, 200, { data: stored({ token: "direct", sizeBytes: found.sizeBytes }) }) : send(res, 404, { error: { code: "not_found", message: "Not found" } })
    }
    if (url.pathname === "/v1/uploads/large/start") {
      startKeys.push(key)
      if (behaviour.start) return send(res, behaviour.start.status, behaviour.start.body)
      const answer = behaviour.startFor?.(key)
      if (answer) return send(res, answer.status, answer.body)
      const held = key === undefined ? undefined : uploads.find((u) => u.key === key && !u.aborted)
      if (held?.completed) return send(res, 200, { state: "completed", data: held.completed })
      const upload: Upload = held ?? { key, token: `tok${++tokens}`, sizeBytes: json.sizeBytes as number, parts: new Map(), aborted: false }
      if (!held) uploads.push(upload)
      const partUrls = Array.from({ length: Math.ceil(upload.sizeBytes / PART) }, (_, i) => `${storageUrl}/part/${upload.token}/${i + 1}`)
      const received = [...upload.parts].map(([partNumber, sizeBytes]) => ({ partNumber, sizeBytes }))
      return send(res, 200, { state: "open", token: upload.token, partSize: PART, partUrls, received })
    }
    if (url.pathname === "/v1/uploads/large/complete") {
      const upload = uploads.find((u) => u.token === json.token)
      if (!upload || upload.aborted) return send(res, 400, { error: { code: "upload_not_found", message: "This upload no longer exists. Start the upload again." } })
      const total = [...upload.parts.values()].reduce((a, b) => a + b, 0)
      if (total !== upload.sizeBytes) return send(res, 400, { error: { code: "upload_incomplete", message: "parts missing" } })
      upload.completed ??= stored(upload)
      if (lost < (behaviour.loseCompleteAnswers ?? 0)) {
        lost++
        req.socket.destroy()
        return
      }
      return send(res, 200, { data: upload.completed })
    }
    if (url.pathname === "/v1/uploads/large/abort") {
      const upload = uploads.find((u) => u.token === json.token)
      if (upload && !upload.completed) upload.aborted = true
      return send(res, 200, { data: { aborted: true } })
    }
    return send(res, 404, {})
  })
  const apiUrl = await listen(api)

  return {
    api: apiUrl,
    log,
    uploads,
    startKeys,
    directStores,
    headers,
    close: async () => {
      for (const s of [api, storage]) {
        s.closeAllConnections()
        await new Promise<void>((resolve) => s.close(() => resolve()))
      }
    },
  }
}

/** A resume store over a Map, as `sessionStorage` would hold it. */
function memoryStore(): UploadResumeStore & { readonly items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    load: (id) => items.get(id) ?? null,
    save: (id, key) => void items.set(id, key),
    clear: (id) => void items.delete(id),
  }
}

/** The editor's client options for these servers (a new object: a new page's client). */
const clientFor = (servers: Servers): ClientOptions => ({ baseUrl: servers.api, auth: { getToken: () => Promise.resolve(TOKEN) } })

/** The same picked file, as a page (or a later pick) sees it: same name, bytes and last-modified time. */
const BYTES = new Uint8Array(4500).map((_, i) => i % 251)
const pick = () => new File([BYTES], "clip.mp4", { type: "video/mp4", lastModified: 1_700_000_000_000 })
/** A file over the direct limit: only the lane takes it. */
const big = () => new File([new Uint8Array(DIRECT + 1)], "big.mp4", { type: "video/mp4", lastModified: 1 })

const parts = (log: string[]) => log.filter((l) => l.startsWith("PUT part")).map((l) => Number(l.split(" ")[2]))

let open: Servers | undefined
// The test DOM's Blob has no arrayBuffer(), which every browser has: read it the way the test DOM can.
const hadArrayBuffer = typeof Blob.prototype.arrayBuffer === "function"
beforeAll(() => {
  if (hadArrayBuffer) return
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(this)
    })
  }
})
afterAll(() => {
  if (!hadArrayBuffer) delete (Blob.prototype as { arrayBuffer?: unknown }).arrayBuffer
})
beforeEach(() => {
  // The test DOM has no `crypto.subtle`, which a browser page (https or localhost) has: the SDK makes the file's
  // resume id with it, and without it does not resume at all.
  if (!globalThis.crypto?.subtle) vi.stubGlobal("crypto", webcrypto)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await open?.close()
  open = undefined
})

describe("the editor's large upload", () => {
  it("sends the file in parts, in the editor's workspace, with progress that never goes down", async () => {
    const servers = (open = await startServers())
    const progress: number[] = []
    const result = await uploadWithSdk(pick(), {
      client: clientFor(servers),
      workspaceId: WORKSPACE,
      resume: memoryStore(),
      onProgress: (loaded, total) => {
        expect(total).toBe(4500)
        progress.push(loaded)
      },
    })

    expect(result).toMatchObject({ url: "https://cdn.example.com/tok1.mp4", metadata: { width: 1920, height: 1080 } })
    expect(parts(servers.log).sort()).toEqual([1, 2, 3, 4, 5])
    expect(servers.log.filter((l) => !l.startsWith("PUT"))).toEqual(["POST /v1/uploads/large/start", "POST /v1/uploads/large/complete"])
    for (const h of servers.headers) expect(h).toMatchObject({ workspace: WORKSPACE, auth: `Bearer ${TOKEN}` })
    expect(progress.at(-1)).toBe(4500)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
  })

  it("an interrupted upload, picked again on a new page, sends only the missing parts under the same key", async () => {
    const servers = (open = await startServers({ part: (n, attempt) => (n === 4 && attempt === 1 ? 403 : undefined) }))
    const store = memoryStore()

    const first = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store }).catch((e: unknown) => e)
    expect(first).toBeInstanceOf(SdkUploadFailed)
    expect((first as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interrupted" })
    // The store keeps the retry key alone, under the file's id.
    expect([...store.items.values()]).toEqual([servers.startKeys[0]])
    expect(servers.log).not.toContain("POST /v1/uploads/large/abort")
    const sentFirst = parts(servers.log).filter((n) => n !== 4)

    servers.log.length = 0
    const second = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store })

    expect(second).toMatchObject({ url: "https://cdn.example.com/tok1.mp4" })
    expect(servers.startKeys).toEqual([servers.startKeys[0], servers.startKeys[0]])
    expect(parts(servers.log).sort()).toEqual([1, 2, 3, 4, 5].filter((n) => !sentFirst.includes(n)))
    expect(servers.uploads).toHaveLength(1)
    // Done: the key is forgotten.
    expect(store.items.size).toBe(0)
  })

  it("a cancel rejects with the caller's reason and gives the upload up on the server", async () => {
    const ac = new AbortController()
    const reason = new DOMException("cancelled", "AbortError")
    const servers = (open = await startServers({ onPart: () => ac.abort(reason) }))
    const store = memoryStore()

    await expect(uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store, signal: ac.signal })).rejects.toBe(reason)

    expect(servers.log).toContain("POST /v1/uploads/large/abort")
    expect(servers.log).not.toContain("POST /v1/uploads/large/complete")
    expect(store.items.size).toBe(0)
  })

  it(
    "a lost answer to complete is asked again, and the upload is never given up",
    async () => {
      const servers = (open = await startServers({ loseCompleteAnswers: 1 }))
      const result = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() })

      expect(result).toMatchObject({ url: "https://cdn.example.com/tok1.mp4" })
      expect(servers.log.filter((l) => l === "POST /v1/uploads/large/complete")).toHaveLength(2)
      expect(servers.log).not.toContain("POST /v1/uploads/large/abort")
      expect(servers.uploads).toHaveLength(1)
    },
    scaledTimeout(15_000),
  )

  it("the lane closed at start: a file the direct route takes goes there, in the workspace", async () => {
    const servers = (open = await startServers({ start: { status: 409, body: { error: { code: "large_upload_unavailable", message: "Large uploads are closed here." } } } }))
    const result = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() })

    expect(result).toMatchObject({ url: "https://cdn.example.com/direct.mp4" })
    expect(servers.log).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload"])
    expect(servers.headers.find((h) => h.path === "/v1/upload")).toMatchObject({ workspace: WORKSPACE })
  })

  it("the lane closed at start: a file only the lane takes is told so", async () => {
    const servers = (open = await startServers({ start: { status: 409, body: { error: { code: "large_upload_unavailable", message: "Large uploads are closed here." } } } }))
    const big = new File([new Uint8Array(DIRECT + 1)], "big.mp4", { type: "video/mp4", lastModified: 1 })
    const err = await uploadWithSdk(big, { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "unavailable" })
    expect(servers.log).toEqual(["POST /v1/uploads/large/start"])
  })

  it("the switch off: a file over its direct limit is refused by the SDK too, never sent through the lane", async () => {
    const servers = (open = await startServers({ thresholdBytes: null }))
    const big = new File([new Uint8Array(DIRECT + 1)], "big.mp4", { type: "video/mp4", lastModified: 1 })
    const err = await uploadWithSdk(big, { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "tooLarge", limitBytes: DIRECT, uploadKind: "video" })
    expect(servers.log).toEqual([])
  })

  it("a full storage is told apart from another refusal of the file's size", async () => {
    const full = (open = await startServers({ start: { status: 413, body: { error: { code: "storage_limit_exceeded", message: "Storage limit exceeded", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "pro" } } } }))
    const err = await uploadWithSdk(pick(), { client: clientFor(full), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)
    expect((err as SdkUploadFailed).failure).toMatchObject({ kind: "storageFull", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "pro" })
    await full.close()

    const other = (open = await startServers({ start: { status: 413, body: { error: { code: "upload_exceeds_server_budget", message: "This file is too large for this server to accept." } } } }))
    const refused = await uploadWithSdk(pick(), { client: clientFor(other), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)
    expect((refused as SdkUploadFailed).failure).toEqual({ kind: "refused", code: "upload_exceeds_server_budget", serverMessage: "This file is too large for this server to accept.", status: 413 })
  })

  it.each([
    [429, "too_many_open_uploads", { kind: "lane", reason: "tooManyOpen" }],
    [503, "large_upload_busy", { kind: "lane", reason: "busy" }],
    [422, "media_too_long", { kind: "lane", reason: "tooLong" }],
  ] as const)("a start refused %s %s, for a file only the lane takes, is worded and carries no retry key", async (status, code, failure) => {
    const servers = (open = await startServers({ start: { status, body: { error: { code, message: "refused" } } } }))
    const err = await uploadWithSdk(big(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(SdkUploadFailed)
    expect((err as SdkUploadFailed).failure).toEqual(failure)
    expect(servers.log).toEqual(["POST /v1/uploads/large/start"])
    const key = servers.startKeys[0]!
    expect(key).toBeTruthy()
    expect((err as { idempotencyKey?: unknown }).idempotencyKey).toBeUndefined()
    expect(JSON.stringify(err) + String(err) + (err as Error).stack).not.toContain(key)
  })

  it.each([
    [429, "too_many_open_uploads"],
    [429, "rate_limited"],
    [503, "large_upload_busy"],
  ] as const)("a start refused %s %s, for a file the direct route takes, sends it there", async (status, code) => {
    const servers = (open = await startServers({ start: { status, body: { error: { code, message: "refused" } } } }))
    const result = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() })

    expect(result).toMatchObject({ url: "https://cdn.example.com/direct.mp4" })
    expect(servers.log).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload"])
  })

  it("a 413 with no reason is a file too large, never the SDK's own words", async () => {
    const servers = (open = await startServers({ start: { status: 413, body: {} } }))
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "tooLarge", limitBytes: null, uploadKind: null })
  })
})

describe("a file only the lane takes is never sent whole", () => {
  const plan = { route: "lane", directTakes: false, kind: "video", directLimitBytes: DIRECT } as const

  it("the SDK's limits not read: refused as too large, nothing sent", async () => {
    const servers = (open = await startServers({ limitsFail: true }))
    const err = await uploadWithSdk(big(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore(), plan }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "tooLarge", limitBytes: DIRECT, uploadKind: "video" })
    expect(servers.log).toEqual([])
  })

  it("the SDK reads the limits otherwise (the switch off since): refused as too large, nothing sent", async () => {
    const servers = (open = await startServers({ thresholdBytes: null }))
    const err = await uploadWithSdk(big(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore(), plan }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "tooLarge", limitBytes: DIRECT, uploadKind: "video" })
    expect(servers.log).toEqual([])
  })

  it("a type the SDK gives no kind (planned for the lane by an older reading): refused as too large, nothing sent", async () => {
    const servers = (open = await startServers())
    const mkv = new File([new Uint8Array(DIRECT + 1)], "big.mkv", { type: "video/x-matroska", lastModified: 1 })
    const err = await uploadWithSdk(mkv, { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore(), plan }).catch((e: unknown) => e)

    expect((err as SdkUploadFailed).failure).toEqual({ kind: "tooLarge", limitBytes: DIRECT, uploadKind: "video" })
    expect(servers.log).toEqual([])
  })

  it("the SDK agrees: the file goes through the lane", async () => {
    const servers = (open = await startServers())
    await uploadWithSdk(big(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore(), plan })

    expect(servers.log.filter((l) => !l.startsWith("PUT"))).toEqual(["POST /v1/uploads/large/start", "POST /v1/uploads/large/complete"])
  })
})

describe("an interruption promises a resume only where the key was kept", () => {
  const failPart4 = { part: (n: number) => (n === 4 ? 403 : undefined) }

  it("no store: the neutral sentence", async () => {
    const servers = (open = await startServers(failPart4))
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: null }).catch((e: unknown) => e)
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("no crypto.subtle (a page not served over https): the neutral sentence, and nothing stored", async () => {
    vi.stubGlobal("crypto", { getRandomValues: webcrypto.getRandomValues.bind(webcrypto), randomUUID: webcrypto.randomUUID.bind(webcrypto) })
    const servers = (open = await startServers(failPart4))
    const store = memoryStore()
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store }).catch((e: unknown) => e)
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
    expect(store.items.size).toBe(0)
  })

  it("a store that throws: the neutral sentence", async () => {
    const servers = (open = await startServers(failPart4))
    const throwing: UploadResumeStore = {
      load: () => null,
      save: () => {
        throw new Error("storage full")
      },
      clear: () => undefined,
    }
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: throwing }).catch((e: unknown) => e)
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it(
    "a store that does not answer in time: the neutral sentence",
    async () => {
      const servers = (open = await startServers(failPart4))
      const silent: UploadResumeStore = { load: () => null, save: () => new Promise<void>(() => undefined), clear: () => undefined }
      const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: silent }).catch((e: unknown) => e)
      expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
    },
    scaledTimeout(15_000),
  )

  it("a store that answers late: the neutral sentence (never a promise the SDK may not keep)", async () => {
    const servers = (open = await startServers(failPart4))
    const slow: UploadResumeStore = { load: () => null, save: () => new Promise<void>((resolve) => setTimeout(resolve, 1_200)), clear: () => undefined }
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: slow }).catch((e: unknown) => e)
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("a failure on the direct route the file fell back to: the neutral sentence, though the key is kept", async () => {
    const servers = (open = await startServers({
      start: { status: 409, body: { error: { code: "large_upload_unavailable", message: "closed" } } },
      direct: { status: 503, body: { error: { code: "internal_error", message: "unavailable" } } },
    }))
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: memoryStore() }).catch((e: unknown) => e)
    // The lane's start, then the direct route (whose upload the SDK then looks up by its key): no part was sent.
    expect(servers.log.slice(0, 2)).toEqual(["POST /v1/uploads/large/start", "POST /v1/upload"])
    expect(parts(servers.log)).toEqual([])
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("a key the store gave back but the SDK then dropped is not counted as kept", async () => {
    const stale = "11111111-1111-4111-8111-111111111111"
    const servers = (open = await startServers({
      ...failPart4,
      startFor: (key) => (key === stale ? { status: 422, body: { error: { code: "idempotency_key_reused", message: "used for another file" } } } : undefined),
    }))
    // It gives back an old key, then cannot keep the new one.
    const store: UploadResumeStore = {
      load: () => stale,
      save: () => {
        throw new Error("storage full")
      },
      clear: () => undefined,
    }
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store }).catch((e: unknown) => e)
    expect(servers.startKeys[0]).toBe(stale)
    expect(servers.startKeys).toHaveLength(2)
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("a value the store gives back that is no retry key (the SDK passes over it) is not counted as kept", async () => {
    const servers = (open = await startServers(failPart4))
    const store: UploadResumeStore = {
      load: () => "short",
      save: () => {
        throw new Error("storage full")
      },
      clear: () => undefined,
    }
    const err = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE, resume: store }).catch((e: unknown) => e)
    expect(servers.startKeys[0]).not.toBe("short")
    expect((err as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("an error of no known kind: the neutral sentence, even with a store", () => {
    expect(uploadFailureOf(new TypeError("failed at https://storage.example.com/part?sig=x"), true)).toEqual({ kind: "lane", reason: "interruptedRetry" })
  })

  it("the tab's sessionStorage by default: the key alone is kept under the editor's prefix, and the same file resumes", async () => {
    sessionStorage.clear()
    const servers = (open = await startServers({ part: (n, attempt) => (n === 4 && attempt === 1 ? 403 : undefined) }))
    const first = await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE }).catch((e: unknown) => e)
    expect((first as SdkUploadFailed).failure).toEqual({ kind: "lane", reason: "interrupted" })
    const entries = Object.keys(sessionStorage).map((k) => [k, sessionStorage.getItem(k)])
    expect(entries).toHaveLength(1)
    expect(entries[0]![0]!.startsWith(EDITOR_RESUME_PREFIX)).toBe(true)
    // Named by a digest of the file's id: no file name, size or content digest is written.
    expect(entries[0]![0]!.slice(EDITOR_RESUME_PREFIX.length)).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(entries)).not.toContain("clip.mp4")
    expect(entries[0]![1]).toBe(servers.startKeys[0])

    servers.log.length = 0
    await uploadWithSdk(pick(), { client: clientFor(servers), workspaceId: WORKSPACE })
    expect(servers.startKeys).toEqual([servers.startKeys[0], servers.startKeys[0]])
    expect(parts(servers.log)).toEqual([4])
    expect(sessionStorage.length).toBe(0)
  })
})

describe("the editor's uploadFile, end to end", () => {
  it("plans a file over the threshold for the lane, sends it in parts, and an interruption resumes from the tab's store", async () => {
    sessionStorage.clear()
    queryClient.clear()
    useLocaleStore.setState({ locale: "en" })
    const servers = (open = await startServers({ part: (n, attempt) => (n === 2 && attempt === 1 ? 403 : undefined) }))
    app.options.baseUrl = servers.api
    // The editor's own requests (the limits, a direct upload) go to its own origin: here, the API server.
    const realFetch = globalThis.fetch
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      realFetch(typeof input === "string" && input.startsWith("/") ? servers.api + input : input, init),
    )

    const first = await uploadFile(pick()).catch((e: unknown) => e)
    expect(first).toBeInstanceOf(UploadLaneError)
    expect((first as Error).message).toBe("The upload of clip.mp4 was interrupted. Try again to continue from where it stopped.")
    expect(servers.log).toContain("POST /v1/uploads/large/start")
    expect(servers.log).not.toContain("POST /v1/upload")
    expect(Object.keys(sessionStorage).every((k) => k.startsWith(EDITOR_RESUME_PREFIX))).toBe(true)
    expect(sessionStorage.length).toBe(1)
    const stored = [...servers.uploads[0]!.parts.keys()]

    servers.log.length = 0
    const result = await uploadFile(pick())
    expect(result).toMatchObject({ url: "https://cdn.example.com/tok1.mp4", metadata: { width: 1920 } })
    // Only the parts storage did not hold are sent again.
    expect(parts(servers.log).sort()).toEqual([1, 2, 3, 4, 5].filter((n) => !stored.includes(n)))
    expect(parts(servers.log)).toContain(2)
    expect(servers.uploads).toHaveLength(1)
    expect(sessionStorage.length).toBe(0)
  })
})

describe("the editor's uploadFile on the direct route, end to end (through the SDK)", () => {
  /** Points the editor at these servers: its SDK client, and its own requests (the limits). */
  async function editorAt(behaviour: Behaviour): Promise<Servers> {
    sessionStorage.clear()
    queryClient.clear()
    useLocaleStore.setState({ locale: "en" })
    const servers = (open = await startServers(behaviour))
    app.options = { ...app.options, baseUrl: servers.api }
    const realFetch = globalThis.fetch
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      realFetch(typeof input === "string" && input.startsWith("/") ? servers.api + input : input, init),
    )
    return servers
  }
  /** A file the direct route takes, under the lane's threshold. */
  const small = () => new File([new Uint8Array(2000).map((_, i) => i % 7)], "clip.mp4", { type: "video/mp4", lastModified: 5 })

  afterEach(() => {
    app.workspace = null
  })

  it("sends the file in one request, in the editor's workspace, signed in, under a retry key, with its bytes counted to the end", async () => {
    app.workspace = WORKSPACE
    const servers = await editorAt({})
    const seen: Array<[number, number]> = []
    const result = await uploadFile(small(), undefined, { onProgress: (loaded, total) => seen.push([loaded, total]) })
    expect(result).toMatchObject({ url: "https://cdn.example.com/direct.mp4" })
    expect(servers.log).toEqual(["POST /v1/upload"])
    const upload = servers.headers.find((h) => h.path === "/v1/upload")!
    expect(upload).toMatchObject({ workspace: WORKSPACE, auth: `Bearer ${TOKEN}` })
    expect(servers.directStores).toHaveLength(1)
    expect(servers.directStores[0]!.key).toMatch(/^[A-Za-z0-9_.:-]{8,200}$/)
    // Never down, and the whole file at the end.
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every(([loaded], i) => i === 0 || loaded >= seen[i - 1]![0])).toBe(true)
    expect(seen.at(-1)).toEqual([2000, 2000])
    // The key is forgotten once the file is stored.
    expect(sessionStorage.length).toBe(0)
  })

  it("an answer lost after the file was stored is found by its key: one stored file, never two", async () => {
    const servers = await editorAt({ loseDirectAnswers: 1 })
    const result = await uploadFile(small())
    expect(result).toMatchObject({ url: "https://cdn.example.com/direct.mp4" })
    expect(servers.directStores).toHaveLength(1)
    expect(servers.log.filter((l) => l.startsWith("GET /v1/uploads/by-key/"))).toHaveLength(1)
  })

  it("a file over its direct limit (the switch off) is refused before a byte is sent", async () => {
    const servers = await editorAt({ thresholdBytes: null })
    const err = await uploadFile(big()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadTooLargeError)
    expect(err).toMatchObject({ sizeBytes: DIRECT + 1, limitBytes: DIRECT, kind: "video" })
    expect(servers.log).toEqual([])
  })

  it("a full storage is a full storage, and a file too large is too large, each in the editor's words", async () => {
    let servers = await editorAt({ direct: { status: 413, body: { error: { code: "storage_limit_exceeded", message: "Storage limit exceeded", usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "free" } } } })
    const full = await uploadFile(small()).catch((e: unknown) => e)
    expect(full).toBeInstanceOf(StorageExceededError)
    expect(full).toMatchObject({ usedBytes: 9, quotaBytes: 10, remainingBytes: 1, tier: "free" })
    expect(full).not.toBeInstanceOf(UploadTooLargeError)
    await servers.close()

    servers = await editorAt({ direct: { status: 400, body: { error: { code: "validation_error", message: "File too large", reason: "file_too_large", limitBytes: 1500, kind: "video" } } } })
    const tooLarge = await uploadFile(small()).catch((e: unknown) => e)
    expect(tooLarge).toBeInstanceOf(UploadTooLargeError)
    expect(tooLarge).not.toBeInstanceOf(StorageExceededError)
    expect(tooLarge).toMatchObject({ sizeBytes: 2000, limitBytes: 1500, kind: "video" })
  })

  it("no answer at all: not sent, and no error of the SDK's (or its key) gets out", async () => {
    const servers = await editorAt({})
    app.options = { ...app.options, baseUrl: "http://127.0.0.1:9" }
    const err = await uploadFile(small()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadNotSentError)
    expect(String((err as Error).message)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/)
    expect(servers.directStores).toHaveLength(0)
  })
})

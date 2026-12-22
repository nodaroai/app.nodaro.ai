/**
 * A real HTTP server on 127.0.0.1 that reads an upload's body slowly, the way
 * a slow connection delivers it, so the SDK's upload timing can be tested
 * against a real socket: it reads one chunk, waits `tickMs`, reads the next.
 * It can stop reading part-way (a connection that stalls) and wait before it
 * answers (a server still processing the file).
 *
 * `GET /v1/uploads/limits`, which the SDK reads before an upload, is answered
 * on its own ({@link UploadServerBehaviour.limits}; a server older than the
 * route by default) and counted in `limitsReads`, never in `received`.
 */
import http from "node:http"
import type { AddressInfo } from "node:net"

export interface UploadServerBehaviour {
  /** The wait between two reads of the body, in ms. */
  readonly tickMs: number
  /** Stops reading for good once this many bytes have arrived. */
  readonly stallAfterBytes?: number
  /** The wait between the body's last byte and the answer, in ms. */
  readonly answerDelayMs?: number
  /** Keeps the body's bytes (for a small one). */
  readonly keepBody?: boolean
  /** Answers the first request with this redirect, once its body has arrived. */
  readonly redirect?: { readonly status: number; readonly location: string }
  /** The answer to `GET /v1/uploads/limits`; a 404 (a server older than the route) when absent. */
  readonly limits?: LimitsAnswer
  /**
   * The answer to a request once its body has arrived, in place of the stored
   * file's (`{ data }`); undefined keeps that one.
   */
  readonly answer?: (upload: ReceivedUpload) => { readonly status: number; readonly body: unknown } | undefined
}

/** How the server answers `GET /v1/uploads/limits`. */
export interface LimitsAnswer {
  readonly status: number
  readonly body?: unknown
  /** Its `Cache-Control` header, when it sends one. */
  readonly cacheControl?: string
  /** The wait before the answer, in ms. */
  readonly delayMs?: number
}

export interface ReceivedUpload {
  readonly method: string
  readonly path: string
  readonly headers: http.IncomingHttpHeaders
  bytes: number
  /** When each chunk arrived, ms after the request did. */
  readonly arrivals: number[]
  readonly chunks: Buffer[]
  /** Whether the whole body arrived. */
  complete: boolean
  /** Whether the client closed the connection before an answer. */
  closedEarly: boolean
}

export interface UploadServer {
  readonly url: string
  readonly received: ReceivedUpload[]
  /** How many times `GET /v1/uploads/limits` was asked. */
  readonly limitsReads: { count: number }
  close(): Promise<void>
}

export const UPLOAD_ANSWER = {
  url: "https://cdn.example.com/uploads/videos/v.mp4",
  assetId: "asset_1",
  thumbnailUrl: null,
  category: "video",
  filename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 0,
  r2Key: "uploads/videos/v.mp4",
}

export async function startUploadServer(behaviour: UploadServerBehaviour): Promise<UploadServer> {
  const received: ReceivedUpload[] = []
  const limitsReads = { count: 0 }
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (ms: number, fn: () => void): void => {
    const t = setTimeout(() => {
      timers.delete(t)
      fn()
    }, ms)
    timers.add(t)
  }

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/v1/uploads/limits") {
      limitsReads.count++
      const answer = behaviour.limits ?? { status: 404, body: { error: { code: "not_found", message: "Route not found" } } }
      later(answer.delayMs ?? 0, () => {
        if (res.destroyed) return
        res.writeHead(answer.status, {
          "Content-Type": "application/json",
          ...(answer.cacheControl !== undefined ? { "Cache-Control": answer.cacheControl } : {}),
        })
        res.end(JSON.stringify(answer.body ?? {}))
      })
      return
    }
    const startedAt = Date.now()
    const upload: ReceivedUpload = {
      method: req.method ?? "",
      path: req.url ?? "",
      headers: req.headers,
      bytes: 0,
      arrivals: [],
      chunks: [],
      complete: false,
      closedEarly: false,
    }
    received.push(upload)
    // The socket, not the response: a paused request may never see its own close.
    req.socket.once("close", () => {
      if (!res.writableEnded) upload.closedEarly = true
    })
    req.on("data", (chunk: Buffer) => {
      upload.bytes += chunk.length
      upload.arrivals.push(Date.now() - startedAt)
      if (behaviour.keepBody) upload.chunks.push(chunk)
      req.pause()
      if (behaviour.stallAfterBytes !== undefined && upload.bytes >= behaviour.stallAfterBytes) return
      later(behaviour.tickMs, () => req.resume())
    })
    req.on("end", () => {
      upload.complete = true
      if (behaviour.redirect && received.length === 1) {
        res.writeHead(behaviour.redirect.status, { Location: behaviour.redirect.location })
        res.end()
        return
      }
      later(behaviour.answerDelayMs ?? 0, () => {
        if (res.destroyed) return
        const own = behaviour.answer?.(upload)
        if (own) {
          res.writeHead(own.status, { "Content-Type": "application/json" })
          res.end(JSON.stringify(own.body))
          return
        }
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify(upload.path === "/v1/upload-json" ? { url: "https://cdn.example.com/doc.json" } : { data: { ...UPLOAD_ANSWER, sizeBytes: upload.bytes } }))
      })
    })
  })
  // Small socket buffers keep the bytes "sent" close to the bytes read.
  server.on("connection", (socket) => socket.setNoDelay(true))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    limitsReads,
    close: async () => {
      for (const t of timers) clearTimeout(t)
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

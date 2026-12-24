import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"
import { config } from "./config.js"

/**
 * The large-upload lane's token (`routes/large-upload.ts`): what
 * `POST /v1/uploads/large/start` hands the browser and `/complete` / `/abort`
 * take back. HMAC-signed and expiring, like the upload-proxy token
 * (`routes/upload-proxy.ts`), but with its OWN HKDF-derived key: a token of one
 * purpose can never verify as the other's (a proxy token names a key it may
 * PUT bytes to; this one names a multipart upload the server will finish and
 * bill). It is not single-use — `/complete` is made safe against a repeat by
 * its own claim on the upload id.
 */
const LARGE_UPLOAD_SIGNING_KEY = Buffer.from(
  hkdfSync("sha256", config.INTERNAL_ORCHESTRATOR_SECRET, "", "nodaro-large-upload-token-v1", 32),
)

export interface LargeUploadTokenPayload {
  readonly v: 1
  readonly userId: string
  readonly key: string
  readonly uploadId: string
  readonly sizeBytes: number
  readonly partSize: number
  readonly mimeType: string
  readonly filename: string
  readonly category: "video" | "audio"
  /**
   * The Media id the file is recorded under, minted at start (the uuid in its
   * key). Absent from a token signed before it was added: /complete then
   * mints one.
   */
  readonly assetId?: string
  /**
   * Started with an `Idempotency-Key`: `assetId` is derived from the key, so
   * another upload sent with it may already have recorded the file (checked
   * before the parts are joined). Absent otherwise.
   */
  readonly keyed?: true
  /**
   * Opened through an MCP upload link (`POST /v1/upload-page/large/start`,
   * routes/upload-link-large.ts) rather than by a signed-in caller: only that
   * lane's routes take it, and only those routes' tokens are taken there.
   */
  readonly via?: "upload-link"
  /** The MCP client that minted the link (an upload link's token only): the Media file's `source_detail`. */
  readonly client?: string
  /** The link's own id (its single-use mark), so a cancelled or refused upload can give the link back (an upload link's token only). */
  readonly linkId?: string
  /**
   * The value this upload wrote into the link's single-use mark (an upload
   * link's token only, routes/upload-proxy.ts `largeUploadClaim`): its abort or
   * a refusal for good gives the link back only while the mark is still this.
   */
  readonly linkClaim?: string
  /**
   * When the link expires, epoch milliseconds (an upload link's token only): its mark lives as long, so a mark gone
   * after then is the link's expiry, not the link given back.
   */
  readonly linkExp?: number
  /**
   * A random id written into the joined object's metadata (lib/large-upload-storage.ts `createLargeUpload`): an
   * object at the key without it is not this upload's join. Absent from a token signed before it was added.
   */
  readonly objectTag?: string
  /**
   * Started with a key: the digest its start entry is named by (lib/large-upload-start-key.ts), never the key itself,
   * so a completion can ask whether this is still the key's newest upload. Absent otherwise, and from older tokens.
   */
  readonly startKeyDigest?: string
  /** Expiry, epoch milliseconds. */
  readonly exp: number
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function hmac(data: string): string {
  return createHmac("sha256", LARGE_UPLOAD_SIGNING_KEY).update(data).digest("base64url")
}

export function signLargeUploadToken(payload: LargeUploadTokenPayload): string {
  const data = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  return `${data}.${hmac(data)}`
}

function isPayload(value: unknown): value is LargeUploadTokenPayload {
  if (!value || typeof value !== "object") return false
  const p = value as Record<string, unknown>
  return (
    p.v === 1 &&
    typeof p.userId === "string" &&
    typeof p.key === "string" &&
    typeof p.uploadId === "string" &&
    typeof p.sizeBytes === "number" &&
    typeof p.partSize === "number" &&
    typeof p.mimeType === "string" &&
    typeof p.filename === "string" &&
    (p.category === "video" || p.category === "audio") &&
    typeof p.exp === "number" &&
    (p.assetId === undefined || (typeof p.assetId === "string" && UUID_RE.test(p.assetId))) &&
    (p.keyed === undefined || p.keyed === true) &&
    (p.via === undefined || p.via === "upload-link") &&
    (p.client === undefined || typeof p.client === "string") &&
    (p.linkId === undefined || typeof p.linkId === "string") &&
    (p.linkClaim === undefined || typeof p.linkClaim === "string") && (p.linkExp === undefined || typeof p.linkExp === "number") &&
    (p.objectTag === undefined || typeof p.objectTag === "string") &&
    (p.startKeyDigest === undefined || (typeof p.startKeyDigest === "string" && /^[0-9a-f]{64}$/.test(p.startKeyDigest)))
  )
}

/** The payload of a token this lane signed and that has not expired; null otherwise. */
export function verifyLargeUploadToken(token: string, now: number = Date.now()): LargeUploadTokenPayload | null {
  const dot = token.indexOf(".")
  if (dot <= 0) return null
  const data = token.slice(0, dot)
  const sigBuf = Buffer.from(token.slice(dot + 1), "utf8")
  const expBuf = Buffer.from(hmac(data), "utf8")
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(data, "base64url").toString("utf8"))
    if (!isPayload(parsed)) return null
    if (now > parsed.exp) return null
    return parsed
  } catch {
    return null
  }
}

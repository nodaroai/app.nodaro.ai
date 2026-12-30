import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { rateLimiter } from "../middleware/rate-limit.js"
import { SOURCE_SIZE_DEADLINE_MS, SOURCE_SIZE_MAX_READ_BYTES, probeOwnStoredImage } from "../lib/image-source-size.js"
import { isOwnStoredFileUrl } from "../lib/own-storage-url.js"
import { r2KeyFromPublicUrl } from "../lib/r2-public-key.js"
import { EVIDENCE_STORAGE_PREFIX } from "../lib/evidence-keys.js"
import { HELD_STORAGE_PREFIX } from "../lib/held-keys.js"

/**
 * POST /v1/uploads/image-sizes: the pixel size of stored pictures, by address
 * (decided 2026-12-29). What an estimate priced by its source picture asks
 * before a run, so no size has to be kept with a workflow, where its writer
 * could set it.
 *
 * Read-only. Each address is answered `{ url, width, height }`, or `{ url }`
 * when its size is not known.
 *
 * Own storage only, by construction. An address is read only when it is a
 * file of this install's own storage (`isOwnStoredFileUrl`, the strict test:
 * the storage's own public address, in its one normal form, never a transform
 * that can name another host), carries no query and no fragment (a stored
 * file's address has neither), its key is plain segments (no empty one, no
 * dot segment, no escape), and it is not under a prefix nobody may read (a
 * restricted file's evidence copy, a result held for review). The one request
 * made for it does not follow a redirect. Every other address is answered as
 * not known and nothing is fetched for it.
 *
 * The size is read as a run's hold reads a stored file (the leading bytes
 * through a ranged request, the same decode, EXIF orientation applied), so
 * the two cannot disagree on a file. A file whose leading bytes do not state
 * its size is answered as not known here; the run may still decode it whole,
 * and the estimate then keeps its larger figure. Nothing is remembered
 * between asks: a stored key can be written again.
 *
 * Bounded. One request reads at most `IMAGE_SIZES_MAX_URLS` files, each at
 * most `SOURCE_SIZE_MAX_READ_BYTES` (512 KiB; most headers are in the first
 * 64 KiB), asked once (a missing file is not known at once), all within
 * `IMAGE_SIZES_DEADLINE_MS`: an address not answered by then is not known.
 * A caller may ask `IMAGE_SIZES_PER_MINUTE` times a minute, so at the very
 * most 600 files and about 300 MiB read a minute for one account.
 *
 * Whose pictures: any publicly served stored file the caller holds the
 * address of. That file is served at that address by the storage's public
 * host, so its size tells the caller nothing they could not read from the
 * file itself. No row is read, and nothing about the file's owner is
 * answered.
 */

/** The most addresses one request may ask about. */
export const IMAGE_SIZES_MAX_URLS = 20
/** How many are read at once. */
const READS_AT_ONCE = 10
/** One deadline for a whole request: a little over one file's own (`SOURCE_SIZE_DEADLINE_MS`). */
export const IMAGE_SIZES_DEADLINE_MS = SOURCE_SIZE_DEADLINE_MS + 1_000
/** How often one account may ask in a minute. */
export const IMAGE_SIZES_PER_MINUTE = 30
/** The most one request can read, for the figures above. */
export const IMAGE_SIZES_MAX_BYTES_PER_REQUEST = IMAGE_SIZES_MAX_URLS * SOURCE_SIZE_MAX_READ_BYTES
/** Prefixes of our own storage that nobody reads by address. */
const UNREADABLE_PREFIXES: readonly string[] = [EVIDENCE_STORAGE_PREFIX, HELD_STORAGE_PREFIX]

const body = z.object({
  urls: z
    .array(z.string().min(1).max(2048))
    .min(1)
    .max(IMAGE_SIZES_MAX_URLS)
    .describe(`The addresses of stored pictures, at most ${IMAGE_SIZES_MAX_URLS}.`),
})

const sizeEntry = z.object({
  url: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  retry: z.literal(true).optional().describe("Present when the size could not be read this time (the storage did not answer, or the request's deadline passed first): ask again later."),
})

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/uploads/image-sizes",
  description:
    "The pixel size of stored pictures, by address: for each, `{ url, width, height }` (EXIF orientation applied), or `{ url }` when the size is not known, or `{ url, retry: true }` when it could not be read this time. " +
    "Only a file of this install's own storage is read; any other address is answered as not known and is never fetched. Read-only.",
  security: [{ bearerAuth: [] }],
  request: { body: { content: { "application/json": { schema: body } } } },
  responses: {
    200: { description: "One entry per address asked, in the order asked", content: { "application/json": { schema: z.object({ data: z.array(sizeEntry) }) } } },
    400: { description: "Malformed body" },
    401: { description: "Unauthorized" },
    429: { description: "Too many requests" },
  },
})

const imageSizesRateLimit = rateLimiter({ windowMs: 60_000, max: IMAGE_SIZES_PER_MINUTE, keyPrefix: "image-sizes" })

export type ImageSizeAnswer = { readonly url: string; readonly width?: number; readonly height?: number; readonly retry?: true }

/** True for an address this route never reads: not a plain key of our own storage, or under a prefix nobody reads by address. */
function refusedAddress(url: string): boolean {
  // The storage address as `isOwnStoredFileUrl` reads it: the environment value, which is the configured one.
  const key = r2KeyFromPublicUrl(url, process.env.R2_PUBLIC_URL)
  // A stored key is plain segments: an empty one (`//evidence/…`), a dot segment or an escape is no key we
  // wrote, and could spell a prefix nobody reads so that the check below does not see it.
  if (key === null || key.split("/").some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("%") || segment.includes("\\"))) return true
  return UNREADABLE_PREFIXES.some((prefix) => key.toLowerCase().startsWith(prefix))
}

/** The answer for an address that was not read, or whose read did not finish: refused for good, or to be asked again. */
function unreadAnswer(url: string): ImageSizeAnswer {
  return refusedAddress(url) || url.includes("?") || url.includes("#") || !isOwnStoredFileUrl(url) ? { url } : { url, retry: true }
}

/**
 * One address's answer: its stored file's size; the address alone when there is none to know (a refused
 * address, no such file, no picture); or the address with `retry` when the read did not finish. Never throws,
 * never reads another host.
 */
export async function storedImageSizeAnswer(url: string, signal?: AbortSignal): Promise<ImageSizeAnswer> {
  if (refusedAddress(url)) return { url }
  const read = await probeOwnStoredImage(url, signal).catch(() => ({ size: undefined, settled: false }))
  if (read.size && read.size.width > 0 && read.size.height > 0) return { url, width: read.size.width, height: read.size.height }
  return read.settled ? { url } : unreadAnswer(url)
}

export async function imageSizesRoutes(app: FastifyInstance): Promise<void> {
  app.post("/v1/uploads/image-sizes", { preHandler: imageSizesRateLimit }, async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    const parsed = body.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: `urls must be a list of 1 to ${IMAGE_SIZES_MAX_URLS} addresses.` } })
    }
    reply.header("cache-control", "no-store")
    // Each distinct address is read once, a few at a time, all within one deadline.
    const distinct = [...new Set(parsed.data.urls)]
    const answers = new Map<string, ImageSizeAnswer>()
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), IMAGE_SIZES_DEADLINE_MS)
    try {
      for (let at = 0; at < distinct.length && !deadline.signal.aborted; at += READS_AT_ONCE) {
        const read = await Promise.all(distinct.slice(at, at + READS_AT_ONCE).map((url) => storedImageSizeAnswer(url, deadline.signal)))
        for (const answer of read) answers.set(answer.url, answer)
      }
    } finally {
      clearTimeout(timer)
    }
    return reply.send({ data: parsed.data.urls.map((url) => answers.get(url) ?? unreadAnswer(url)) })
  })
}

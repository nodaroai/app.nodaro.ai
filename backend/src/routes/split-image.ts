import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { safeUrlSchema } from "../lib/url-validator.js"
import { safeFetch } from "../lib/safe-fetch.js"
import sharp from "sharp"
import { findRowCuts } from "../lib/row-gaps.js"
import { readBodyCapped } from "../lib/media-import.js"
import { DOWNSCALE_INPUT_PIXEL_CEILING } from "../lib/image-pixel-fit.js"
import { uploadBufferToR2 } from "../lib/storage.js"
import { randomUUID } from "node:crypto"
import { formatZodError } from "../lib/zod-error.js"

/** The largest file the route reads into memory. */
export const SPLIT_IMAGE_MAX_BYTES = 60 * 1024 * 1024

export const splitImageBody = z.object({
  imageUrl: safeUrlSchema,
  gridCols: z.number().int().min(1).max(6),
  gridRows: z.number().int().min(1).max(6),
  names: z.array(z.string().min(1)).min(1).max(36),
  rowCut: z.enum(["equal", "gap"]).optional(),
})

interface RowBands {
  readonly bands: readonly { readonly top: number; readonly height: number }[]
  /** Only for `gap`: whether every boundary had a clear gap. */
  readonly rowsFound?: boolean
}

/** Each row's top and height: equal rows, or (`gap`) rows that end where the sheet's own do. */
async function rowBands(image: Buffer, height: number, rows: number, rowCut: "equal" | "gap"): Promise<RowBands> {
  const equal = Math.floor(height / rows)
  if (rowCut === "equal") {
    return { bands: Array.from({ length: rows }, (_, row) => ({ top: row * equal, height: equal })) }
  }
  const { cuts, found } = await findRowCuts(image, rows)
  const edges = [0, ...cuts, height]
  return { bands: edges.slice(0, -1).map((top, row) => ({ top, height: edges[row + 1]! - top })), rowsFound: found }
}

function imageTooLarge(reply: FastifyReply, message: string): FastifyReply {
  return reply.status(400).send({ error: { code: "image_too_large", message } })
}

function isBlockedUpstreamUrlError(error: unknown): boolean {
  return error instanceof Error && (
    error.message.startsWith("safeFetch: blocked") ||
    error.message.includes("private/reserved IP")
  )
}

export async function splitImageRoutes(app: FastifyInstance) {
  app.post("/v1/split-image", { config: { slowRoute: true } }, async (req, reply) => {
    const parsed = splitImageBody.safeParse(req.body)
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: "validation_error", ...formatZodError(parsed.error) },
      })
    }

    const { imageUrl, gridCols, gridRows, names, rowCut = "equal" } = parsed.data
    const expectedCount = gridCols * gridRows
    if (names.length !== expectedCount) {
      return reply.status(400).send({
        error: {
          code: "validation_error",
          message: `Expected ${expectedCount} names for ${gridCols}x${gridRows} grid, got ${names.length}`,
        },
      })
    }

    try {
      // safeFetch: the route takes a user-supplied imageUrl, splits it into
      // grid cells, and uploads each cell to R2 where the caller gets URLs
      // back. Without DNS-aware SSRF protection, an internal endpoint that
      // returns image-looking bytes would be exfiltrated tile-by-tile.
      const response = await safeFetch(imageUrl, { timeoutMs: 60_000 })
      if (!response.ok) {
        throw new Error(`Failed to download image: ${response.status}`)
      }
      const imageBuffer = await readBodyCapped(response, SPLIT_IMAGE_MAX_BYTES)
      if (!imageBuffer) return imageTooLarge(reply, `The image is larger than ${SPLIT_IMAGE_MAX_BYTES / (1024 * 1024)} MB`)
      // The header alone: the size is judged before any pixel is decoded.
      const metadata = await sharp(imageBuffer, { limitInputPixels: false }).metadata()

      if (!metadata.width || !metadata.height) {
        throw new Error("Could not read image dimensions")
      }

      if (metadata.width * metadata.height > DOWNSCALE_INPUT_PIXEL_CEILING) {
        return imageTooLarge(reply, `The image has more than ${DOWNSCALE_INPUT_PIXEL_CEILING / 1_000_000} million pixels`)
      }

      const cellWidth = Math.floor(metadata.width / gridCols)
      const { bands, rowsFound } = await rowBands(imageBuffer, metadata.height, gridRows, rowCut)
      const batchId = randomUUID()

      const results: { name: string; url: string }[] = []

      for (let row = 0; row < gridRows; row++) {
        for (let col = 0; col < gridCols; col++) {
          const index = row * gridCols + col
          const name = names[index]
          const left = col * cellWidth
          const { top, height } = bands[row]!

          const croppedBuffer = await sharp(imageBuffer)
            .extract({ left, top, width: cellWidth, height })
            .png()
            .toBuffer()

          const key = `characters/${batchId}/${name.toLowerCase().replace(/\s+/g, "-")}.png`
          const url = await uploadBufferToR2(croppedBuffer, key, "image/png")
          results.push({ name, url })
        }
      }

      return { images: results, ...(rowsFound === undefined ? {} : { rowsFound }) }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error"
      const isBlocked = isBlockedUpstreamUrlError(err)
      return reply.status(isBlocked ? 400 : 500).send({
        error: {
          code: isBlocked ? "validation_error" : "internal_error",
          message: isBlocked ? "URL resolves to a blocked address" : message,
        },
      })
    }
  })
}

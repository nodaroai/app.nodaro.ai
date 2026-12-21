import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { ADVERTISED_UPLOAD_KINDS, directUploadLimit } from "../lib/upload-limits.js"
import {
  LARGE_UPLOAD_KINDS,
  LARGE_UPLOAD_MAX_BYTES,
  LARGE_UPLOAD_MAX_DURATION_SEC,
  largeUploadLaneOpen,
} from "../lib/large-upload-storage.js"
import { uploadTypesOf } from "../utils/file-validation.js"

/**
 * GET /v1/uploads/limits: what this deployment's uploads take, so a client can
 * check a file before it sends a byte and choose how to send it, without a
 * number of its own.
 *
 *   direct.<kind>  the largest file of that kind `POST /v1/upload` takes in one
 *                  request (`maxBytes`, lib/upload-limits.ts: the kind's limit,
 *                  lowered by the deployment's UPLOAD_DIRECT_MAX_MB) and the
 *                  types it takes as that kind (`mimeTypes`). The MCP upload
 *                  links take the same sizes.
 *   large          the large-upload lane (`POST /v1/uploads/large/*`, bytes
 *                  straight to storage): whether it is open here (`available`;
 *                  closed while an upload policy is registered), its kinds, its
 *                  largest file and its longest one.
 *
 * Additive: new fields may be added at any level, and a new kind under
 * `direct`; the fields here never change meaning. The numbers are the
 * deployment's, the same for every caller; answered from memory.
 */

const kindLimits = z.object({
  maxBytes: z.number().int().positive().describe("The largest file of this kind one request takes, in bytes."),
  mimeTypes: z.array(z.string()).describe("The types `POST /v1/upload` takes as this kind."),
})

const limitsResponse = z.object({
  data: z.object({
    direct: z
      .object(Object.fromEntries(ADVERTISED_UPLOAD_KINDS.map((kind) => [kind, kindLimits])) as Record<(typeof ADVERTISED_UPLOAD_KINDS)[number], typeof kindLimits>)
      .describe("`POST /v1/upload` (and the MCP upload links), per kind."),
    large: z
      .object({
        available: z.boolean().describe("Whether the large-upload lane is open on this deployment."),
        kinds: z.array(z.enum(LARGE_UPLOAD_KINDS)).describe("The kinds of file the lane takes."),
        maxBytes: z.number().int().positive().describe("The largest file the lane takes, in bytes."),
        maxDurationSeconds: z.number().int().positive().describe("The longest file the lane takes, in seconds; its length must be readable."),
      })
      .describe("The large-upload lane (`POST /v1/uploads/large/start`): the file goes straight to storage in parts."),
  }),
})

export type UploadLimitsResponse = z.infer<typeof limitsResponse>

/** How long a client may keep the answer: it changes only when the deployment's settings do (a restart). */
const CACHE_CONTROL = "private, max-age=300"

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/uploads/limits",
  description:
    "What this deployment's uploads take: per kind, the largest file `POST /v1/upload` takes in one request and its types; " +
    "and the large-upload lane (`POST /v1/uploads/large/start`): whether it is open here, its kinds, its largest and longest file. " +
    "Check a file against it before sending. New fields may be added; cacheable for 5 minutes.",
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: "The limits", content: { "application/json": { schema: limitsResponse } } },
    401: { description: "Unauthorized" },
  },
})

/** The answer, from the settings this process booted with and the lane's state now. */
export function uploadLimits(): UploadLimitsResponse {
  return {
    data: {
      direct: Object.fromEntries(
        ADVERTISED_UPLOAD_KINDS.map((kind) => [kind, { maxBytes: directUploadLimit(kind), mimeTypes: [...uploadTypesOf(kind)] }]),
      ) as UploadLimitsResponse["data"]["direct"],
      large: {
        available: largeUploadLaneOpen(),
        kinds: [...LARGE_UPLOAD_KINDS],
        maxBytes: LARGE_UPLOAD_MAX_BYTES,
        maxDurationSeconds: LARGE_UPLOAD_MAX_DURATION_SEC,
      },
    },
  }
}

export async function uploadLimitsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/uploads/limits", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    return reply.header("Cache-Control", CACHE_CONTROL).send(uploadLimits())
  })
}

import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { ADVERTISED_UPLOAD_KINDS, directUploadLimit, largeUploadThresholdBytes } from "../lib/upload-limits.js"
import {
  LARGE_UPLOAD_KINDS,
  LARGE_UPLOAD_MAX_BYTES,
  LARGE_UPLOAD_MAX_DURATION_SEC,
  largeUploadLaneOpen,
  largeUploadOrigin,
} from "../lib/large-upload-storage.js"
import { EXTENSION_MIME, MIME_ALIASES, UNINFORMATIVE_MIME_TYPES, uploadTypesOf } from "../utils/file-validation.js"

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
 *   typeResolution how the server reads a file's type (resolveUploadMime): its
 *                  other spellings of the types it takes (`aliases`), the
 *                  declared types that say nothing (`uninformative`), and for
 *                  those, the file name's extension and the type it is taken
 *                  as (`extensions`). A client reads a file's kind with them
 *                  exactly as the server does, without a copy of its own.
 *   large          the large-upload lane (`POST /v1/uploads/large/*`, bytes
 *                  straight to storage): whether it is open here (`available`;
 *                  closed while an upload policy is registered), its kinds, its
 *                  largest file and its longest one, and the size above which
 *                  a client sends a file of those kinds there on its own
 *                  (`thresholdBytes`; null unless LARGE_UPLOAD_AUTO is on), and
 *                  the origin parts are sent to (`uploadOrigin`, for a page's
 *                  `connect-src`; null while the lane is closed).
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
    typeResolution: z
      .object({
        aliases: z.record(z.string(), z.string()).describe("Other spellings of the types `POST /v1/upload` takes, and the type each is read as."),
        uninformative: z.array(z.string()).describe("Declared types that say nothing about the file: its name's extension decides."),
        extensions: z.record(z.string(), z.string()).describe("A file name's extension (lowercase, no dot), and the type it is read as when the declared type says nothing."),
      })
      .describe("How a file's type is read: the declared type without parameters, lowercased; else an alias; else, when the declared type says nothing, the name's extension. Its kind is the `direct` entry that lists the type."),
    large: z
      .object({
        available: z.boolean().describe("Whether the large-upload lane is open on this deployment."),
        kinds: z.array(z.enum(LARGE_UPLOAD_KINDS)).describe("The kinds of file the lane takes."),
        maxBytes: z.number().int().positive().describe("The largest file the lane takes, in bytes."),
        maxDurationSeconds: z.number().int().positive().describe("The longest file the lane takes, in seconds; its length must be readable."),
        thresholdBytes: z
          .number()
          .int()
          .positive()
          .nullable()
          .describe(
            "When set, a client sends a file of a lane kind larger than this, or than its kind's `direct` limit when that is lower, through the lane. " +
              "Null: a client uses the lane only when its caller asks for it (the SDK's `uploadLarge`), never on its own.",
          ),
        uploadOrigin: z
          .string()
          .nullable()
          .describe(
            "The origin (scheme and host only) every part is sent to, for a page whose Content-Security-Policy must allow it in `connect-src` " +
              "before it sends parts. Null while the lane is closed.",
          ),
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
    "how a file's type is read (aliases, uninformative types, extensions); " +
    "and the large-upload lane (`POST /v1/uploads/large/start`): whether it is open here, its kinds, its largest and longest file. " +
    "Check a file against it before sending. New fields may be added; cacheable for 5 minutes.",
  security: [{ bearerAuth: [] }],
  responses: {
    200: { description: "The limits", content: { "application/json": { schema: limitsResponse } } },
    401: { description: "Unauthorized" },
  },
})

/** The answer, from the settings this process booted with and the lane's state now. */
export function uploadLimits(uploadOrigin: string | null): UploadLimitsResponse {
  return {
    data: {
      direct: Object.fromEntries(
        ADVERTISED_UPLOAD_KINDS.map((kind) => [kind, { maxBytes: directUploadLimit(kind), mimeTypes: [...uploadTypesOf(kind)] }]),
      ) as UploadLimitsResponse["data"]["direct"],
      typeResolution: {
        aliases: { ...MIME_ALIASES },
        uninformative: [...UNINFORMATIVE_MIME_TYPES],
        extensions: { ...EXTENSION_MIME },
      },
      large: {
        available: largeUploadLaneOpen(),
        kinds: [...LARGE_UPLOAD_KINDS],
        maxBytes: LARGE_UPLOAD_MAX_BYTES,
        maxDurationSeconds: LARGE_UPLOAD_MAX_DURATION_SEC,
        thresholdBytes: largeUploadLaneOpen() ? largeUploadThresholdBytes() : null,
        uploadOrigin: largeUploadLaneOpen() ? uploadOrigin : null,
      },
    },
  }
}

export async function uploadLimitsRoutes(app: FastifyInstance): Promise<void> {
  app.get("/v1/uploads/limits", async (req, reply) => {
    if (!req.userId) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    }
    return reply.header("Cache-Control", CACHE_CONTROL).send(uploadLimits(await largeUploadOrigin()))
  })
}

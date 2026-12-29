// The price of an Image to 3D run before it starts (POST /v1/quote): the run
// route's own body and pricing chain, declared once. route.ts registers the
// same chain as its preHandlers, so a quote and a run read one schema and one
// resolver — the row of the run's geometry quality and texture
// (imageModel3dHoldCreditId). The file format, the face count, the geometry
// detail and the number of photos do not change the price.
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  IMAGE_MODEL3D_DETAILS,
  IMAGE_MODEL3D_QUALITIES,
  IMAGE_MODEL3D_TEXTURES,
  imageModel3dHoldCreditId,
  imageModel3dProblem,
  imageModel3dProblemPath,
  imageModel3dProblemText,
} from "@nodaro/render-rules"
import { MODEL3D_FORMATS } from "@nodaro/shared/media"
import type { UnitQuote } from "../kit.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { formatZodError } from "../../lib/zod-error.js"
import { descriptor } from "./descriptor.generated.js"

const oneOf = (values: readonly string[]) => z.enum(values as unknown as [string, ...string[]])

// One front photo of the object and up to five more views, the geometry
// quality, the texture, the file format and, optionally, a face count and a
// geometry detail. The caller is req.userId (auth), never the body. Which
// settings go together (a geometry detail from High quality up, STL without a
// texture, a face count inside the quality's range) is judged by
// `imageModel3dProblem` (in validateImageTo3d), the one rule the workflow
// payload refuses with too. `sessionId` and `origin` are not declared: the job
// funnel (insertJob) reads both off the raw body, as on every job-creating
// route. An undeclared key is dropped by the parse, so it is never held,
// stored on the job or sent — the provider refuses a key it does not know.
function buildBody() {
  return z.object({
    frontImageUrl: safeUrlSchema,
    backImageUrl: safeUrlSchema.optional(),
    leftImageUrl: safeUrlSchema.optional(),
    rightImageUrl: safeUrlSchema.optional(),
    topImageUrl: safeUrlSchema.optional(),
    bottomImageUrl: safeUrlSchema.optional(),
    geometryQuality: oneOf(IMAGE_MODEL3D_QUALITIES).optional(),
    texture: oneOf(IMAGE_MODEL3D_TEXTURES).optional(),
    fileFormat: oneOf(MODEL3D_FORMATS).optional(),
    faceCount: z.number().optional(),
    geometryDetail: oneOf(IMAGE_MODEL3D_DETAILS).optional(),
    userId: z.string().uuid().optional(),
  })
}

let body: ReturnType<typeof buildBody> | undefined

/** POST /v1/image-to-3d's body (built on first use: a unit module runs no code while it loads). */
export function imageTo3dBody(): ReturnType<typeof buildBody> {
  body ??= buildBody()
  return body
}

/**
 * Validate FIRST, so a request the model would refuse hears the 400 that names
 * its field rather than a 402, and is never held: a geometry detail below High
 * quality, STL with a texture, a face count outside the quality's range or not
 * a whole number.
 */
async function validateImageTo3d(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const parsed = imageTo3dBody().safeParse(req.body)
  if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const problem = imageModel3dProblem(parsed.data)
  if (problem) {
    const message = imageModel3dProblemText(problem)
    return reply.status(400).send({ error: { code: "validation_error", message, issues: [{ path: imageModel3dProblemPath(problem), message }] } })
  }
  return undefined
}

export const quote: UnitQuote = {
  body: imageTo3dBody,
  pricing: {
    prechecks: [validateImageTo3d],
    // The row a run holds and is charged, from its settings — the route, the workflow payload and the estimates read the same rule.
    modelResolver: (req) => imageModel3dHoldCreditId(descriptor.type, req.body as Record<string, unknown> | undefined),
  },
}

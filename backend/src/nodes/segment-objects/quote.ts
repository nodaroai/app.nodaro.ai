// The price of a Segment Objects run before it starts (POST /v1/quote): the run
// route's own body and pricing chain, declared once. route.ts registers the
// same chain as its preHandlers, so a quote and a run read one schema and one
// resolver — the hold, one row per object named (else the most one run
// returns) at its resolution (objectSegmentHoldCreditId).
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  OBJECT_SEGMENT_MAX_OBJECTS,
  OBJECT_SEGMENT_PLACEMENTS,
  OBJECT_SEGMENT_RESOLUTIONS,
  objectSegmentHoldCreditId,
  objectSegmentImagesHeld,
  objectSegmentObjects,
  objectSegmentProblem,
  objectSegmentProblemPath,
  objectSegmentProblemText,
  objectSegmentResolution,
} from "@nodaro/render-rules"
import type { UnitQuote } from "../kit.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { formatZodError } from "../../lib/zod-error.js"
import { isQuoting, noteAdjustment, noteWarning } from "../../lib/price-notes.js"
import { descriptor } from "./descriptor.generated.js"

// One picture, what to cut out of it — its names (`objects`) and/or a marked
// copy of it (`markedImageUrl`) — where each cutout sits, its resolution and
// optional extra instructions. The caller is req.userId (auth), never the
// body. The names' count and lengths, the need for names or a marked copy and
// the instructions' length are judged by `objectSegmentProblem` (in
// validateSegmentObjects), the one rule the workflow payload refuses with too.
// `sessionId` and `origin` are not declared: the job funnel (insertJob) reads
// both off the raw body, as on every job-creating route. An undeclared key is
// dropped by the parse, so it is never held, stored on the job or sent.
function buildBody() {
  return z.object({
    imageUrl: safeUrlSchema,
    markedImageUrl: safeUrlSchema.optional(),
    objects: z.array(z.string()).optional(),
    placement: z.enum(OBJECT_SEGMENT_PLACEMENTS as unknown as [string, ...string[]]).optional(),
    resolution: z.enum(OBJECT_SEGMENT_RESOLUTIONS as unknown as [string, ...string[]]).optional(),
    prompt: z.string().optional(),
    userId: z.string().uuid().optional(),
  })
}

let body: ReturnType<typeof buildBody> | undefined

/** POST /v1/segment-objects' body (built on first use: a unit module runs no code while it loads). */
export function segmentObjectsBody(): ReturnType<typeof buildBody> {
  body ??= buildBody()
  return body
}

/**
 * Validate FIRST, so a malformed request hears the 400 that names its problem
 * rather than a 402 — no names and no marked copy, more than 6 names, a blank
 * or over-long one, over-long instructions — before anything is held. On a
 * quote it also says what the price is: the hold, the most the run can cost,
 * settled to the cutouts it returns.
 */
async function validateSegmentObjects(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const parsed = segmentObjectsBody().safeParse(req.body)
  if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const problem = objectSegmentProblem(parsed.data, parsed.data.markedImageUrl !== undefined)
  if (problem) {
    const message = objectSegmentProblemText(problem)
    return reply.status(400).send({ error: { code: "validation_error", message, issues: [{ path: objectSegmentProblemPath(problem), message }] } })
  }
  if (!isQuoting(req)) return undefined
  const images = objectSegmentImagesHeld(parsed.data)
  const resolution = objectSegmentResolution(parsed.data.resolution)
  noteAdjustment(req, {
    code: "max_images",
    message: objectSegmentObjects(parsed.data.objects)
      ? `Priced as ${images} cutout${images === 1 ? "" : "s"} at ${resolution}: one per object named, and a run is never charged for more than this.`
      : `Priced as ${OBJECT_SEGMENT_MAX_OBJECTS} cutouts at ${resolution}, the most one run returns: with a marked image and no names, the model decides what the marks hold, and a run is never charged for more than this.`,
  })
  noteWarning(req, {
    code: "settles_to_actual",
    message: "This is the most the run can cost: it is charged per cutout it returns, and the difference is refunded when it finishes.",
  })
  return undefined
}

export const quote: UnitQuote = {
  body: segmentObjectsBody,
  pricing: {
    prechecks: [validateSegmentObjects],
    // The row a run holds, from its settings — the route, the workflow payload and the estimates read the same rule.
    modelResolver: (req) => objectSegmentHoldCreditId(descriptor.type, req.body as Record<string, unknown> | undefined),
  },
}

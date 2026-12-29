// The price of a Texture a Mesh run before it starts (POST /v1/quote): the run
// route's own body and pricing chain, declared once. route.ts registers the
// same chain as its preHandlers, so a quote and a run read one schema and one
// resolver — the row of the run's texture size (meshTextureHoldCreditId). The
// file format, the UV setting and the number of photos do not change the
// price.
//
// Two steps, in the order the guard runs them:
//   - `prechecks`, ahead of the guard: the body, the settings, the link's
//     spelling, the link-import switch (403 for an outside link on a
//     deployment that fetches none) and the link as it was given asked of the
//     content restrictions. They read no file and fetch nothing.
//   - `beforePricing`, inside the guard (past an app token's scope, the model
//     and node denies and a repeated Idempotency-Key; before the balance and
//     any reservation): a model ALREADY ON THE DEPLOYMENT'S STORAGE is judged
//     — a GLB by its stored name, within the size limit by storage's own
//     record. Nothing is fetched.
// A link to anywhere else is not read by a request at all (decided
// 2026-12-28): a copy can take minutes, so the JOB makes it, after the hold
// (worker.ts), and a link that cannot be used fails the job with a full
// refund. POST /v1/quote runs the same two steps: for a link it reads nothing
// (the price does not depend on the file) and stores nothing.
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import {
  MESH_TEXTURE_FORMATS,
  MESH_TEXTURE_LINK_MAX_BYTES,
  MESH_TEXTURE_MODEL_FIELD,
  MESH_TEXTURE_RESOLUTIONS,
  meshTextureHoldCreditId,
  meshTextureLinkProblem,
  meshTextureProblem,
  meshTextureProblemPath,
  meshTextureProblemText,
} from "@nodaro/render-rules"
import type { UnitQuote } from "../kit.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { CONTENT_RESTRICTED_MESSAGE, restrictedInputKey } from "../../lib/content-restriction-gate.js"
import { linkImportRefusal } from "../../lib/link-imports.js"
import { glbInputRefusal, inspectGlbInput } from "../../lib/model3d-input.js"
import { isOwnStoredFileUrl } from "../../lib/own-storage-url.js"
import { safeUrlSchema } from "../../lib/url-validator.js"
import { formatZodError } from "../../lib/zod-error.js"
import { descriptor } from "./descriptor.generated.js"

const oneOf = (values: readonly string[]) => z.enum(values as unknown as [string, ...string[]])

// The model to texture (a link to a GLB file), one front photo of the same
// object and up to five more views, the texture size, the file format and,
// optionally, whether the model's own UV layout is kept. The caller is
// req.userId (auth), never the body. `sessionId` and `origin` are not
// declared: the job funnel (insertJob) reads both off the raw body, as on
// every job-creating route. An undeclared key is dropped by the parse, so it
// is never held, stored on the job or sent — the provider refuses a key it
// does not know.
function buildBody() {
  return z.object({
    [MESH_TEXTURE_MODEL_FIELD]: safeUrlSchema,
    frontImageUrl: safeUrlSchema,
    backImageUrl: safeUrlSchema.optional(),
    leftImageUrl: safeUrlSchema.optional(),
    rightImageUrl: safeUrlSchema.optional(),
    topImageUrl: safeUrlSchema.optional(),
    bottomImageUrl: safeUrlSchema.optional(),
    textureResolution: oneOf(MESH_TEXTURE_RESOLUTIONS).optional(),
    fileFormat: oneOf(MESH_TEXTURE_FORMATS).optional(),
    preserveUv: z.boolean().optional(),
    userId: z.string().uuid().optional(),
  })
}

let body: ReturnType<typeof buildBody> | undefined

/** POST /v1/texture-a-mesh's body (built on first use: a unit module runs no code while it loads). */
export function textureAMeshBody(): ReturnType<typeof buildBody> {
  body ??= buildBody()
  return body
}

const refuse = (reply: FastifyReply, path: string, message: string) =>
  reply.status(400).send({ error: { code: "validation_error", message, issues: [{ path, message }] } })

/**
 * Validate FIRST, so a request the model would refuse hears the 400 that names
 * its field rather than a 402, and is never held: a setting outside the
 * model's own, a model that is not a link to a GLB by its spelling, a link
 * that names a file an administrator restricted. Reads the body alone: no
 * file, no fetch.
 */
async function validateTextureAMesh(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const parsed = textureAMeshBody().safeParse(req.body)
  if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const problem = meshTextureProblem(parsed.data)
  if (problem) return refuse(reply, meshTextureProblemPath(problem), meshTextureProblemText(problem))
  const link = (parsed.data as Record<string, unknown>)[MESH_TEXTURE_MODEL_FIELD] as string
  const linkProblem = meshTextureLinkProblem(link)
  if (linkProblem) return refuse(reply, MESH_TEXTURE_MODEL_FIELD, linkProblem.problem)
  // A deployment that fetches no outside link: known from its switch, with no fetch (the worker asks again).
  const linksOff = linkImportRefusal(link)
  if (linksOff) return reply.status(403).send({ error: linksOff })
  // The link as it was given: the job that copies it would give it a new address no restriction names.
  if (await restrictedInputKey({ [MESH_TEXTURE_MODEL_FIELD]: link }, { userId: req.userId })) {
    return reply.status(422).send({ error: { code: "job_blocked", message: CONTENT_RESTRICTED_MESSAGE } })
  }
  return undefined
}

/**
 * The credit guard's `beforePricing` step: a model already on the deployment's
 * storage, judged past the guard's own gates and before anything is priced or
 * held (its stored name, its size: one lookup, nothing fetched or stored). A
 * link to anywhere else is left to the job.
 */
async function judgeStoredModel(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  // The precheck already answered a body that does not parse.
  const parsed = textureAMeshBody().safeParse(req.body)
  if (!parsed.success) return undefined
  const link = (parsed.data as Record<string, unknown>)[MESH_TEXTURE_MODEL_FIELD] as string
  // No caller: the route answers it.
  const userId = req.userId
  if (!userId || !isOwnStoredFileUrl(link)) return undefined
  try {
    await inspectGlbInput(link, { userId, maxBytes: MESH_TEXTURE_LINK_MAX_BYTES })
  } catch (err) {
    const refusal = glbInputRefusal(err)
    if (refusal) return reply.status(refusal.status).send({ error: { code: refusal.code, message: refusal.message } })
    return sendInternalError(reply, req, err)
  }
  return undefined
}

export const quote: UnitQuote = {
  body: textureAMeshBody,
  pricing: {
    prechecks: [validateTextureAMesh],
    opts: { beforePricing: judgeStoredModel },
    // The row a run holds and is charged, from its texture size — the route, the workflow payload and the estimates read the same rule.
    modelResolver: (req) => meshTextureHoldCreditId(descriptor.type, req.body as Record<string, unknown> | undefined),
  },
}

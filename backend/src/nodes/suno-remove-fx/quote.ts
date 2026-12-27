// The price of a Remove FX run before it starts (POST /v1/quote): the run
// route's own body and pricing chain, declared once. route.ts registers the
// same chain as its preHandlers, so a quote and a run read one schema and one
// price — the node's flat row, for the run's two dry files. The run's source
// rule lives here too: the route, the workflow payload and the worker read it.
import type { FastifyReply, FastifyRequest } from "fastify"
import { z } from "zod"
import type { UnitQuote } from "../kit.js"
import { linkImportRefusal } from "../../lib/link-imports.js"
import { resolveSunoOwnTrackSource } from "../../lib/suno-id-source.js"
import { unusableLinkError } from "../../lib/unusable-link.js"
import { isAllowedSocialVideoUrl, safeUrlSchema } from "../../lib/url-validator.js"
import { formatZodError } from "../../lib/zod-error.js"
import { descriptor } from "./descriptor.generated.js"

export const SUNO_REMOVE_FX_NO_SOURCE_MESSAGE =
  "Pass the audio to clean as audioUrl (a link to its file), or a track of a finished Suno task as taskId and audioId."
export const SUNO_REMOVE_FX_IDS_TOGETHER_MESSAGE = "Pass a Suno track's taskId and audioId together."
export const SUNO_REMOVE_FX_SOCIAL_LINK_MESSAGE =
  "Pass a direct link to the audio file: a page on a social site cannot be sent as the audio."

/** What a run cleans: an audio file by its link, or a track of a finished Suno task by its ids. Never both. */
export type SunoRemoveFxRun =
  | { readonly audioUrl: string; readonly taskId?: never; readonly audioId?: never }
  | { readonly taskId: string; readonly audioId: string; readonly audioUrl?: never }

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined)

/**
 * The source a run sends (decided 2026-12-27): the audio file when the request
 * carries one — every wired chain and every upload, which works for any audio,
 * whoever made it and however old — else a finished task's track by its ids
 * (the API form; the caller's own task only, checked by the prechecks below).
 * Null when there is neither.
 */
export function sunoRemoveFxRunOf(v: Readonly<Record<string, unknown>>): SunoRemoveFxRun | null {
  const audioUrl = text(v.audioUrl)
  if (audioUrl) return { audioUrl }
  const taskId = text(v.taskId)
  const audioId = text(v.audioId)
  return taskId && audioId ? { taskId, audioId } : null
}

/**
 * Why a link passed as the audio cannot be sent, or null: a link two parsers
 * would read differently, or a page on a social site (the provider fetches a
 * FILE). The same answer on the route (a 400, before anything is held) and in
 * the worker for a workflow run (refunded).
 */
export function sunoRemoveFxLinkProblem(url: string): string | null {
  const unusable = unusableLinkError(url)
  if (unusable) return unusable.message
  if (isAllowedSocialVideoUrl(url)) return SUNO_REMOVE_FX_SOCIAL_LINK_MESSAGE
  return null
}

// `audioUrl`: any audio. `taskId` + `audioId`: a track of a finished Suno task,
// read only when no file is sent. The caller is req.userId (auth), never the
// body. `sessionId` / `origin` are read by the job funnel (insertJob).
function buildBody() {
  return z.object({
    audioUrl: safeUrlSchema.optional(),
    taskId: z.string().min(1).max(200).optional(),
    audioId: z.string().min(1).max(200).optional(),
    userId: z.string().uuid().optional(),
  }).superRefine((b, ctx) => {
    if (b.audioUrl) {
      const problem = sunoRemoveFxLinkProblem(b.audioUrl)
      if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["audioUrl"], message: problem })
      return
    }
    if (!b.taskId !== !b.audioId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [b.taskId ? "audioId" : "taskId"], message: SUNO_REMOVE_FX_IDS_TOGETHER_MESSAGE })
    } else if (!sunoRemoveFxRunOf(b)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["audioUrl"], message: SUNO_REMOVE_FX_NO_SOURCE_MESSAGE })
    }
  })
}

let body: ReturnType<typeof buildBody> | undefined

/** POST /v1/<type>'s body (built on first use: a unit module runs no code while it loads). */
export function sunoRemoveFxBody(): ReturnType<typeof buildBody> {
  body ??= buildBody()
  return body
}

/**
 * Validate FIRST, so a malformed request hears the 400 that names its problem
 * rather than a 402; then, for a file, the deployment's link-import switch
 * (a link it does not import is refused, 403), and for ids alone, whose task
 * it is (another account's is refused, 403) — before anything is held, on a
 * run and on a quote alike.
 */
async function validateSunoRemoveFx(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  const parsed = sunoRemoveFxBody().safeParse(req.body)
  if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
  const run = sunoRemoveFxRunOf(parsed.data)
  if (run?.audioUrl !== undefined) {
    const refusal = linkImportRefusal(run.audioUrl)
    if (refusal) return reply.status(403).send({ error: refusal })
    return undefined
  }
  if (run) {
    // Ids alone: only a track or stem of the caller's own finished Suno run
    // (lib/suno-id-source.ts). Another account's task is refused here, before
    // the guard, the job row and the hold — on a run and on a quote alike.
    const userId = req.userId
    if (!userId) return reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
    const source = await resolveSunoOwnTrackSource({ taskId: run.taskId, audioId: run.audioId, userId })
    if (!source.ok) return reply.status(source.status).send({ error: { code: source.code, message: source.message } })
  }
  return undefined
}

export const quote: UnitQuote = {
  body: sunoRemoveFxBody,
  pricing: {
    prechecks: [validateSunoRemoveFx],
    // Flat: every run holds the node's own row (price.ee.ts), both dry files included.
    modelResolver: () => descriptor.type,
  },
}

import type { FastifyReply, FastifyRequest } from "fastify"
import { hasCredits } from "./config.js"
import { videoRequestReferencePictureCount } from "./video-request-norm.js"

export function kling45NeedsRoute(input: Readonly<Record<string, unknown>>): boolean {
  return input.draft === true || (input.generateAudio ?? input.sound) === false
}

/** What a caller knows of the run beside the request's own settings. */
export interface Kling45RunFacts {
  /** How many reference pictures the run sends, where its wiring says (a workflow run); else read off the request. */
  readonly referencePictures?: number
  /**
   * The prompt the run sends, where the caller holds it composed: a string
   * (blank included), or `undefined` for none. Left out (`null`) where the
   * prompt is not known yet, which checks nothing about it.
   */
  readonly prompt?: string | null
}

/** The body fields of a direct request whose handler may still write prompt text after the prechecks. */
const PROMPT_WRITING_FIELDS = ["direction", "subject", "injectCharacterContext"] as const
const PROMPT_WRITING_LISTS = ["connectedReferences", "describedReferences"] as const

/**
 * The prompt a direct request sends, as far as its prechecks can tell: its
 * `prompt`, or `null` (not known yet) when the handler may still write prompt
 * text from another field: assembled references, folded direction or subject,
 * a character's description.
 */
export function kling45RequestPrompt(input: Readonly<Record<string, unknown>>): string | null {
  if (typeof input.prompt === "string" && input.prompt.trim()) return input.prompt
  if (PROMPT_WRITING_FIELDS.some((f) => input[f] !== undefined && input[f] !== null && input[f] !== false)) return null
  if (PROMPT_WRITING_LISTS.some((f) => Array.isArray(input[f]) && (input[f] as unknown[]).length > 0)) return null
  return ""
}

/**
 * What is wrong with a Kling 4.5 Preview request, if anything, said before
 * anything is held. `run`: what the caller knows of the run beside the
 * request's settings (`Kling45RunFacts`); its pictures default to what the
 * request carries (`videoRequestReferencePictureCount`).
 *  - A draft and a silent run exist only through the alternate route, which
 *    takes no reference picture for this model, so neither is taken beside
 *    pictures (decided 2026-12-27).
 *  - The reference request needs a prompt, so pictures with a prompt known to
 *    be empty are refused here and not at the send, after a hold.
 */
export function kling45Problem(provider: string, input: Readonly<Record<string, unknown>>, run: Kling45RunFacts = {}): string | undefined {
  if (provider !== "kling-4-5-preview") return
  const referencePictures = run.referencePictures ?? videoRequestReferencePictureCount(input)
  const optional = kling45NeedsRoute(input)
  if (optional && referencePictures > 0) return "Draft and silent generation take no reference pictures. Remove the reference pictures, or turn Draft off and keep the sound on."
  if (referencePictures > 0 && "prompt" in run && run.prompt !== null && !run.prompt?.trim()) return "A video from reference pictures needs a prompt. Add a prompt, or remove the reference pictures."
  const min = optional ? 4 : 3
  const seconds = Number(input.duration ?? 5)
  if (!Number.isInteger(seconds) || seconds < min || seconds > 45) return `Choose a whole length from ${min} to 45 seconds.`
  if (optional && !hasCredits()) return "Draft and silent generation are unavailable here."
  if (optional && /^(auto|adaptive)$/i.test(String(input.aspectRatio))) return "Choose a fixed aspect ratio for a draft or silent video."
  if (optional && !input.draft && input.resolution === "480p") return "For silent generation, choose Draft or 1080p."
}

export async function checkKling45(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const input = req.body as Record<string, unknown> | undefined
  if (input?.provider !== "kling-4-5-preview") return
  const message = kling45Problem(input.provider, input, { prompt: kling45RequestPrompt(input) }) ??
    (kling45NeedsRoute(input) && !(typeof input.prompt === "string" && input.prompt.trim()) ? "A draft or silent video needs a prompt." : undefined)
  if (message) return reply.status(400).send({ error: { code: "validation_error", message } })
}

import type { FastifyReply, FastifyRequest } from "fastify"
import { hasCredits } from "./config.js"

export function kling45NeedsRoute(input: Readonly<Record<string, unknown>>): boolean {
  return input.draft === true || (input.generateAudio ?? input.sound) === false
}

export function kling45Problem(provider: string, input: Readonly<Record<string, unknown>>): string | undefined {
  if (provider !== "kling-4-5-preview") return
  const optional = kling45NeedsRoute(input)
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
  const message = kling45Problem(input.provider, input) ??
    (kling45NeedsRoute(input) && !(typeof input.prompt === "string" && input.prompt.trim()) ? "A draft or silent video needs a prompt." : undefined)
  if (message) return reply.status(400).send({ error: { code: "validation_error", message } })
}

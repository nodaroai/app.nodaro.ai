import type { FastifyReply, FastifyRequest } from "fastify"
import { KLING_3_PROVIDER, kling3Clip, kling3SettingsAsRun, type Kling3ClipSettings } from "@nodaro/shared/models"

/**
 * Kling 3.0 multi-shot runs on the server. Such a run renders its shots'
 * lengths added up, always with sound (`kling3Clip`, the rule its runner sends
 * by). Both video routes and the workflow run write that clip into the request
 * before it is priced, so the price, the free-credit limits, the hold, the job
 * and the queue all read the clip that is rendered. Shots that cannot make one
 * (a shot without a length, a total outside 3 to 15 seconds, shots that are not
 * a list) are refused at the same place, before anything is held.
 */

/** Why a run's shots cannot be rendered. Undefined for shots that can, and for every run that is not a Kling 3.0 multi-shot one. */
export function kling3ShotsProblem(provider: unknown, settings: Kling3ClipSettings): string | undefined {
  return provider === KLING_3_PROVIDER ? kling3Clip(settings).problem : undefined
}

/**
 * The pricing pre-check of /v1/text-to-video, and of /v1/generate-video for a
 * run without a character voice, so `POST /v1/quote` answers as the run does.
 * It reads the body as sent, before the route's schema. Every request that is
 * not a Kling 3.0 multi-shot one is left as it is.
 */
export async function kling3ShotsPreHandler(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const body = req.body
  if (!body || typeof body !== "object" || Array.isArray(body)) return
  const b = body as Record<string, unknown>
  const message = kling3ShotsProblem(b.provider, b)
  if (message) return reply.status(400).send({ error: { code: "validation_error", message } })
  req.body = kling3SettingsAsRun(b.provider, b)
}

/**
 * A workflow node's settings, saying the clip its run renders. Throws the
 * reason when its shots cannot make one: the node fails before anything is held.
 */
export function kling3NodeSettingsAsRun(provider: string, data: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const problem = kling3ShotsProblem(provider, data)
  if (problem) throw new Error(`${problem} Nothing was charged.`)
  return kling3SettingsAsRun(provider, data)
}

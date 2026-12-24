/**
 * Where Video Remake offers its `listed` engines and choices (Nodaro Wave,
 * Nodaro Wave Prime; lib/video-remake-offer.ts), per environment:
 *
 *   GET /v1/admin/video-remake/offer   { data: VideoRemakeOfferView }
 *   PUT /v1/admin/video-remake/offer   { offer } → { data: VideoRemakeOfferView }
 *
 * `VideoRemakeOfferView = { offer, ids, environments }`: the saved row (`{}`
 * until saved), the listed ids in order with their names and types, and
 * every recorded environment (`engine_environments`) with, per id, whether
 * that environment's engine package runs it (an engine among its `engines`,
 * a choice in its `castSwap.choices`; an older package: none). An id is
 * offered in an environment only where that environment is listed AND its
 * package runs it (`offeredVideoRemakeEngines`, lib/cast-swap-engines.ts).
 *
 * The PUT is strict: an id that is not listed, an environment no engine
 * recorded, or a malformed entry is 400 and writes nothing. Admin-only,
 * audited. NOT a section of the stored settings sets: loading or saving a set
 * never changes where an engine is offered. The generic settings route
 * refuses the key (admin-settings.ts `DEDICATED_SETTING_ROUTES`).
 */
import type { FastifyInstance, FastifyReply } from "fastify"
import { NODARO_MOTION_ENGINE_NAMES, videoRemakeChoiceFrom, videoRemakeChoiceOf, type NodaroMotionEngine } from "@nodaro/shared/models"
import { z } from "zod"
import { invalidateSettingsCache } from "../../lib/app-settings.js"
import { videoRemakeIdDeclared } from "../../lib/cast-swap-engines.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { supabase } from "../../lib/supabase.js"
import {
  VIDEO_REMAKE_OFFER_IDS,
  VIDEO_REMAKE_OFFER_KEY,
  VIDEO_REMAKE_OFFER_LISTED_IDS,
  parseVideoRemakeOffer,
  videoRemakeOfferSchema,
  type VideoRemakeOffer,
  type VideoRemakeOfferId,
} from "../../lib/video-remake-offer.js"
import { formatZodError } from "../../lib/zod-error.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { audit } from "./admin-trends-lifecycle.js"

/** The `admin_actions` target of a save: the row, under an id of its own. */
export const VIDEO_REMAKE_OFFER_AUDIT_TARGET = "00000000-0000-4000-8000-00000000a1e0"

export interface VideoRemakeOfferView {
  offer: VideoRemakeOffer
  ids: { id: VideoRemakeOfferId; name: string; type: "engine" | "choice" }[]
  environments: { id: string; runs: Record<string, boolean> }[]
}

const body = z.strictObject({ offer: videoRemakeOfferSchema })

export const idView = (id: VideoRemakeOfferId): VideoRemakeOfferView["ids"][number] => {
  const choice = videoRemakeChoiceFrom(id)
  return choice
    ? { id, name: videoRemakeChoiceOf(choice).name, type: "choice" }
    : { id, name: NODARO_MOTION_ENGINE_NAMES[id as NodaroMotionEngine], type: "engine" }
}

/** The saved offer row, `{}` until saved. */
export async function readStoredOffer(): Promise<VideoRemakeOffer> {
  const { data, error } = await supabase.from("app_settings").select("value").eq("key", VIDEO_REMAKE_OFFER_KEY).maybeSingle()
  if (error) throw new Error(error.message)
  return (data ? parseVideoRemakeOffer(data.value) : null) ?? {}
}

/** Every recorded environment, and whether its package runs each engine and choice id (the listed ones and every other). */
async function environmentsView(): Promise<VideoRemakeOfferView["environments"]> {
  const envs = await listEngineEnvironments()
  return envs.map((env) => ({
    id: env.env,
    runs: Object.fromEntries(VIDEO_REMAKE_OFFER_IDS.map((id) => [id, videoRemakeIdDeclared(env.supports.castSwap, id)])),
  }))
}

async function view(offer?: VideoRemakeOffer): Promise<VideoRemakeOfferView> {
  const [stored, environments] = await Promise.all([offer ?? readStoredOffer(), environmentsView()])
  return { offer: stored, ids: VIDEO_REMAKE_OFFER_LISTED_IDS.map(idView), environments }
}

const refuse = (reply: FastifyReply, message: string) => reply.status(400).send({ error: { code: "validation_error", message } })

export function registerVideoRemakeOfferRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-remake/offer", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to read where Video Remake's engines are offered")
    }
  })

  app.put("/v1/admin/video-remake/offer", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    try {
      const [recorded, before] = await Promise.all([listEngineEnvironments().then((envs) => new Set(envs.map((env) => env.env))), readStoredOffer()])
      const offer: VideoRemakeOffer = {}
      for (const id of VIDEO_REMAKE_OFFER_LISTED_IDS) {
        const entry = parsed.data.offer[id]
        if (!entry) continue
        // An environment an engine recorded, or one this id already lists (kept until it is unticked, even where no
        // engine reports it any more).
        const unknown = entry.environments.filter((env) => !recorded.has(env) && !(before[id]?.environments ?? []).includes(env))
        if (unknown.length > 0) return refuse(reply, `No engine has recorded the environment ${unknown.map((env) => `"${env}"`).join(", ")}.`)
        offer[id] = { environments: [...new Set(entry.environments)] }
      }
      const { error } = await supabase.from("app_settings").upsert(
        { key: VIDEO_REMAKE_OFFER_KEY, value: offer, updated_at: new Date().toISOString(), updated_by: req.userId! },
        { onConflict: "key" },
      )
      if (error) throw new Error(error.message)
      invalidateSettingsCache()
      await audit(req, "update_video_remake_offer", "app_setting", VIDEO_REMAKE_OFFER_AUDIT_TARGET, { key: VIDEO_REMAKE_OFFER_KEY, before, after: offer })
      return { data: await view(offer) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save where Video Remake's engines are offered")
    }
  })
}

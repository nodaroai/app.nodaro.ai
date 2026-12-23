/**
 * Which Video Remake engines and choices Nodaro Tools shows
 * (lib/video-remake-tools-shown.ts), per environment:
 *
 *   GET /v1/admin/video-remake/tools-shown   { data: VideoRemakeToolsShownView }
 *   PUT /v1/admin/video-remake/tools-shown   { shown } → { data: VideoRemakeToolsShownView }
 *
 * It never changes what a run may name: the API and the MCP tools follow
 * `/v1/admin/video-remake/offer` alone. The view lists every engine and choice
 * and, per recorded environment, the ids shown there (its saved ones, else the
 * default) and whether each is offered there. The PUT replaces the row; an
 * environment no engine recorded is 400 and writes nothing. Admin-only,
 * audited, and not a section of the stored settings sets.
 */
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { invalidateSettingsCache } from "../../lib/app-settings.js"
import { videoRemakeIdDeclared } from "../../lib/cast-swap-engines.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { supabase } from "../../lib/supabase.js"
import { VIDEO_REMAKE_OFFER_IDS, offeredUnderRule, type VideoRemakeOfferId } from "../../lib/video-remake-offer.js"
import {
  VIDEO_REMAKE_TOOLS_SHOWN_KEY,
  parseVideoRemakeToolsShown,
  toolsShownIn,
  videoRemakeToolsShownSchema,
  type VideoRemakeToolsShown,
} from "../../lib/video-remake-tools-shown.js"
import { formatZodError } from "../../lib/zod-error.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { audit } from "./admin-trends-lifecycle.js"
import { idView, readStoredOffer } from "./admin-video-remake-offer.js"

/** The `admin_actions` target of a save: the row, under an id of its own. */
export const VIDEO_REMAKE_TOOLS_SHOWN_AUDIT_TARGET = "00000000-0000-4000-8000-00000000a1e1"

export interface VideoRemakeToolsShownView {
  ids: ReturnType<typeof idView>[]
  environments: { id: string; shown: readonly VideoRemakeOfferId[]; offered: Record<string, boolean> }[]
}

const body = z.strictObject({ shown: videoRemakeToolsShownSchema })

async function readStored(): Promise<VideoRemakeToolsShown | null> {
  const { data, error } = await supabase.from("app_settings").select("value").eq("key", VIDEO_REMAKE_TOOLS_SHOWN_KEY).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? parseVideoRemakeToolsShown(data.value) : null
}

async function view(saved?: VideoRemakeToolsShown): Promise<VideoRemakeToolsShownView> {
  const [row, offer, envs] = await Promise.all([saved ?? readStored(), readStoredOffer(), listEngineEnvironments()])
  return {
    ids: VIDEO_REMAKE_OFFER_IDS.map(idView),
    environments: envs.map((env) => ({
      id: env.env,
      shown: toolsShownIn(row, env.env),
      offered: Object.fromEntries(VIDEO_REMAKE_OFFER_IDS.map((id) => [id, offeredUnderRule(id, videoRemakeIdDeclared(env.supports.castSwap, id), offer, env.env)])),
    })),
  }
}

export function registerVideoRemakeToolsShownRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-remake/tools-shown", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to read which Video Remake engines Tools shows")
    }
  })

  app.put("/v1/admin/video-remake/tools-shown", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    try {
      const [envs, before] = await Promise.all([listEngineEnvironments(), readStored()])
      const known = new Set([...envs.map((env) => env.env), ...Object.keys(before ?? {})])
      const unknown = Object.keys(parsed.data.shown).filter((env) => !known.has(env))
      if (unknown.length > 0) {
        return reply.status(400).send({ error: { code: "validation_error", message: `No engine has recorded the environment ${unknown.map((env) => `"${env}"`).join(", ")}.` } })
      }
      // Each list in the table's order, each id once.
      const shown: VideoRemakeToolsShown = Object.fromEntries(
        Object.entries(parsed.data.shown).map(([env, ids]) => [env, VIDEO_REMAKE_OFFER_IDS.filter((id) => ids.includes(id))]),
      )
      const { error } = await supabase.from("app_settings").upsert(
        { key: VIDEO_REMAKE_TOOLS_SHOWN_KEY, value: shown, updated_at: new Date().toISOString(), updated_by: req.userId! },
        { onConflict: "key" },
      )
      if (error) throw new Error(error.message)
      invalidateSettingsCache()
      await audit(req, "update_video_remake_tools_shown", "app_setting", VIDEO_REMAKE_TOOLS_SHOWN_AUDIT_TARGET, { key: VIDEO_REMAKE_TOOLS_SHOWN_KEY, before, after: shown })
      return { data: await view(shown) }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save which Video Remake engines Tools shows")
    }
  })
}

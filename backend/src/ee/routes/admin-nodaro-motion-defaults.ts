import { NODARO_MOTION_ENGINES, NODARO_MOTION_ENGINE_NAMES } from "@nodaro/shared/models"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { getAppSettings, invalidateSettingsCache } from "../../lib/app-settings.js"
import { sendInternalError } from "../../lib/http-errors.js"
import { getPluginSupports } from "../../lib/private-plugins/supports-registry.js"
import { supabase } from "../../lib/supabase.js"
import {
  parseVideoRemakeDefaults,
  storedVideoRemakeDefaults,
  VIDEO_REMAKE_DEFAULTS_KEY,
  videoRemakeDefaultStylesOf,
  videoRemakeDefaultsOf,
  videoRemakeDefaultsSchema,
} from "../../lib/video-remake-defaults.js"
import { deliveredResolutionsOffered } from "../../lib/video-remake-delivered-resolution.js"
import { configuredStart, START_KEYS, videoRemakeFormStartSchema } from "../../lib/video-remake-form-start.js"
import { qualityOffered } from "../../lib/video-remake-quality.js"
import { enginePreciseUpscale } from "../../lib/video-remake-upscale-choice.js"
import { formatZodError } from "../../lib/zod-error.js"
import { defineNodaroMotionSettingsSection } from "../lib/nodaro-motion-settings-section.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { audit } from "./admin-trends-lifecycle.js"

const AUDIT_TARGET = "00000000-0000-4000-8000-00000000a11a"

const FORM_START_TARGET = "00000000-0000-4000-8000-00000000a11b"
const formStartBody = z.strictObject({ surface: z.enum(["browser", "mcp", "api"]).default("browser"), formStart: videoRemakeFormStartSchema })

async function readStored() {
  const { data, error } = await supabase.from("app_settings").select("value").eq("key", VIDEO_REMAKE_DEFAULTS_KEY).maybeSingle()
  if (error) throw new Error(error.message)
  return data ? parseVideoRemakeDefaults(data.value) : null
}

export const NODARO_MOTION_DEFAULTS_SECTION = defineNodaroMotionSettingsSection({
  key: "defaults",
  path: "/v1/admin/video-remake/defaults",
  label: "Run defaults",
  body: z.strictObject({ defaults: videoRemakeDefaultsSchema }),
  // Stored, held in a set and exported without an engine left at its base (`storedVideoRemakeDefaults`).
  prepare: (body) => ({ value: { defaults: storedVideoRemakeDefaults(body.defaults) } }),
  readLive: async () => ({ defaults: storedVideoRemakeDefaults(await readStored()) }),
})

async function view() {
  const [stored, settings] = await Promise.all([readStored(), getAppSettings()])
  const cs = getPluginSupports().castSwap
  const precise = enginePreciseUpscale(settings.nodaro_motion_precise_upscale, cs)
  return {
    defaults: videoRemakeDefaultsOf(stored),
    formStart: configuredStart(settings, "browser"),
    mcpStart: configuredStart(settings, "mcp"),
    apiStart: configuredStart(settings, "api"),
    engines: NODARO_MOTION_ENGINES.map((id) => ({ id, name: NODARO_MOTION_ENGINE_NAMES[id] })),
    // The styles each engine's default may take (what a save of another refuses): the Style select offers these only.
    styles: Object.fromEntries(NODARO_MOTION_ENGINES.map((id) => [id, videoRemakeDefaultStylesOf(id)])),
    resolutions: deliveredResolutionsOffered(cs, precise),
    quality: qualityOffered(cs, precise),
  }
}

export function registerVideoRemakeDefaultsRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-remake/defaults", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to read Video Remake defaults")
    }
  })
  app.put("/v1/admin/video-remake/form-start", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = formStartBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    try {
      const key = START_KEYS[parsed.data.surface]
      const { formStart } = parsed.data
      const { data, error: readError } = await supabase.from("app_settings").select("value").eq("key", key).maybeSingle()
      if (readError) throw new Error(readError.message)
      const { error } = await supabase.from("app_settings").upsert({
        key, value: formStart, updated_at: new Date().toISOString(), updated_by: req.userId!,
      }, { onConflict: "key" })
      if (error) throw new Error(error.message)
      invalidateSettingsCache()
      await audit(req, "update_video_remake_form_start", "app_setting", FORM_START_TARGET, { key, surface: parsed.data.surface, before: data?.value ?? null, after: formStart })
      return { data: { formStart } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save Video Remake defaults")
    }
  })
  app.put("/v1/admin/video-remake/defaults", { preHandler: requireAdmin }, async (req, reply) => {
    const parsed = NODARO_MOTION_DEFAULTS_SECTION.body.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    try {
      const before = await readStored()
      const defaults = storedVideoRemakeDefaults(parsed.data.defaults)
      const { error } = await supabase.from("app_settings").upsert({
        key: VIDEO_REMAKE_DEFAULTS_KEY, value: defaults, updated_at: new Date().toISOString(), updated_by: req.userId!,
      }, { onConflict: "key" })
      if (error) throw new Error(error.message)
      invalidateSettingsCache()
      await audit(req, "update_video_remake_defaults", "app_setting", AUDIT_TARGET, { key: VIDEO_REMAKE_DEFAULTS_KEY, before, after: defaults })
      return { data: await view() }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save Video Remake defaults")
    }
  })
}

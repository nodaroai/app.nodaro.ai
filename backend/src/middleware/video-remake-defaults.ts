import type { FastifyInstance } from "fastify"
import { nodaroMotionEngineFrom } from "@nodaro/shared/models"
import { getAppSettings, settingsReadFailed } from "../lib/app-settings.js"
import { getPluginSupports } from "../lib/private-plugins/supports-registry.js"
import { offeredVideoRemakeDefaults, type VideoRemakeDefaults } from "../lib/video-remake-defaults.js"
import { deliveredResolutionsOffered, type VideoRemakeResolutions, type VideoRemakeDeliveredSize } from "../lib/video-remake-delivered-resolution.js"
import { castSwapSpelling } from "../lib/video-remake-paths.js"
import { qualityOffered, type VideoRemakeQualityOffered } from "../lib/video-remake-quality.js"
import { enginePreciseUpscale } from "../lib/video-remake-upscale-choice.js"

const ROUTES = new Set(["/v1/cast-swap", "/v1/cast-swap/estimate", "/v1/cast-swap/intent"])

export function withVideoRemakeDefaults(
  body: Record<string, unknown>,
  defaults: VideoRemakeDefaults,
  resolutions: VideoRemakeResolutions,
  quality: VideoRemakeQualityOffered,
): Record<string, unknown> {
  if (body.trendRun !== undefined || body.clipKind === "previz") return body
  const engine = body.engine === undefined ? "nodaro-prism" : nodaroMotionEngineFrom(body.engine)
  const entry = engine && defaults[engine]
  if (!engine || !entry) return body
  const additions: Record<string, unknown> = {}
  if (body.style === undefined && entry.style !== undefined) additions.style = entry.style
  if (body.draft !== true && body.quality !== "draft") {
    if (body.resolution === undefined && entry.resolution !== undefined) additions.resolution = entry.resolution
    const size = body.resolution ?? entry.resolution ?? resolutions[engine]?.[0]
    if (body.quality === undefined && entry.quality !== undefined && quality[engine]?.includes(size as VideoRemakeDeliveredSize)) {
      additions.quality = entry.quality
    }
  }
  return Object.keys(additions).length ? { ...body, ...additions } : body
}

/** Both direct API spellings and the internal requests the MCP tools send use this hook before pricing. */
export function registerVideoRemakeDefaultsHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (req) => {
    if (req.method !== "POST" || !ROUTES.has(castSwapSpelling(req.routeOptions?.url ?? ""))) return
    const body = req.body
    if (!body || typeof body !== "object" || Array.isArray(body)) return
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return
    const cs = getPluginSupports().castSwap
    const precise = enginePreciseUpscale(settings.nodaro_motion_precise_upscale, cs)
    const resolutions = deliveredResolutionsOffered(cs, precise)
    const quality = qualityOffered(cs, precise)
    const defaults = offeredVideoRemakeDefaults(settings.video_remake_defaults, resolutions, quality)
    req.body = withVideoRemakeDefaults(body as Record<string, unknown>, defaults, resolutions, quality)
  })
}

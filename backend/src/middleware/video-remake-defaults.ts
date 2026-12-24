import type { FastifyInstance } from "fastify"
import { castSwapEngineOfRun, nodaroMotionEngineFrom } from "@nodaro/shared/models"
import { getAppSettings, settingsReadFailed } from "../lib/app-settings.js"
import { getPluginSupports } from "../lib/private-plugins/supports-registry.js"
import { offeredVideoRemakeDefaults, type VideoRemakeDefaults } from "../lib/video-remake-defaults.js"
import { deliveredResolutionsOffered, type VideoRemakeResolutions, type VideoRemakeDeliveredSize } from "../lib/video-remake-delivered-resolution.js"
import { enginesTakingPreviz } from "../lib/nodaro-motion-previz.js"
import { castSwapSpelling } from "../lib/video-remake-paths.js"
import { qualityOffered, type VideoRemakeQualityOffered } from "../lib/video-remake-quality.js"
import { enginePreciseUpscale } from "../lib/video-remake-upscale-choice.js"
import { videoRemakeOfferedIn } from "../lib/cast-swap-engines.js"
import { requestStart, type VideoRemakeFormStart } from "../lib/video-remake-form-start.js"
import { internalSecretMatches } from "../lib/internal-caller.js"
import { firstHeaderValue } from "../lib/request-helpers.js"
import { IMPORT_VIA_HEADER } from "../lib/import-via.js"

const PLAN = "/v1/cast-swap/plan-roles"
const ROUTES = new Set(["/v1/cast-swap", "/v1/cast-swap/estimate", "/v1/cast-swap/intent", PLAN])

const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

/** Whether a role or a fixed reference of the body brings a picture. Read before validation, so any shape is tolerated. */
function bringsPictures(body: Record<string, unknown>): boolean {
  return [...listOf(body.roles), ...listOf(body.references)].some((item) => listOf((item as { images?: unknown } | null)?.images).length > 0)
}

/**
 * A 3D previz clip that names no engine and brings no picture runs on Nodaro Wave, where it is offered and takes one:
 * it makes real people and places of the clip's models from the words alone. With a picture, or anything Wave does not
 * take (a draft, a MOV), the engine stays the one of an omitted `engine`, Nodaro Prism. This follows neither the admin's
 * starting engine nor Wave's saved run defaults. An omitted size stays the one Prism delivers: Wave's own smallest is
 * lower. The SAME object when there is nothing to add.
 */
export function withPrevizDefaultEngine(body: Record<string, unknown>, waveTakesPreviz: boolean, resolutions: VideoRemakeResolutions): Record<string, unknown> {
  if (!waveTakesPreviz || body.clipKind !== "previz" || body.engine !== undefined || body.trendRun !== undefined) return body
  if (body.draft === true || body.quality === "draft" || body.editOutputFormat === "mov" || bringsPictures(body)) return body
  const size = resolutions["nodaro-prism"]?.[0]
  const keepsSize = body.resolution === undefined && size !== undefined && resolutions["nodaro-wave"]?.includes(size)
  return { ...body, engine: castSwapEngineOfRun("nodaro-wave"), ...(keepsSize ? { resolution: size } : {}) }
}

export function withVideoRemakeDefaults(
  body: Record<string, unknown>,
  defaults: VideoRemakeDefaults,
  resolutions: VideoRemakeResolutions,
  quality: VideoRemakeQualityOffered,
  start?: VideoRemakeFormStart,
): Record<string, unknown> {
  if (body.trendRun !== undefined || body.clipKind === "previz") return body
  const draft = body.draft === true || body.quality === "draft"
  const selected = draft ? undefined : start
  const engine = body.engine === undefined ? selected?.engine ?? "nodaro-prism" : nodaroMotionEngineFrom(body.engine)
  const entry = engine && defaults[engine]
  if (!engine || !entry) return body
  const additions: Record<string, unknown> = {}
  // The earlier engine hook already normalized an explicit id. Only add an offered engine, in the same vocabulary.
  if (body.engine === undefined && selected) additions.engine = castSwapEngineOfRun(engine)
  const style = selected?.engine === engine ? selected.style : entry.style
  if (body.style === undefined && style !== undefined) additions.style = style
  if (!draft) {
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
    const route = castSwapSpelling(req.routeOptions?.url ?? "")
    if (req.method !== "POST" || !ROUTES.has(route)) return
    const body = req.body
    if (!body || typeof body !== "object" || Array.isArray(body)) return
    const settings = await getAppSettings()
    if (settingsReadFailed(settings)) return
    const cs = getPluginSupports().castSwap
    // preValidation precedes the auth hook. Only trust the MCP marker on a verified internal request.
    const mcp = req.headers[IMPORT_VIA_HEADER] === "mcp" && internalSecretMatches(firstHeaderValue(req.headers["x-internal-orchestrator-secret"]))
    const { engines } = videoRemakeOfferedIn(settings, cs)
    const start = requestStart(settings, mcp ? "mcp" : "api", engines, cs)
    if (route === PLAN) {
      // The role planner takes an engine, never a style, quality or size.
      const plan = body as Record<string, unknown>
      if (start && plan.engine === undefined && plan.clipKind !== "previz") req.body = { ...plan, engine: castSwapEngineOfRun(start.engine) }
      return
    }
    const precise = enginePreciseUpscale(settings.nodaro_motion_precise_upscale, cs)
    const resolutions = deliveredResolutionsOffered(cs, precise)
    if ((body as Record<string, unknown>).clipKind === "previz") {
      const wave = engines.includes("nodaro-wave") && enginesTakingPreviz(cs).includes("nodaro-wave")
      req.body = withPrevizDefaultEngine(body as Record<string, unknown>, wave, resolutions)
      return
    }
    const quality = qualityOffered(cs, precise)
    const defaults = offeredVideoRemakeDefaults(settings.video_remake_defaults, resolutions, quality)
    req.body = withVideoRemakeDefaults(body as Record<string, unknown>, defaults, resolutions, quality, start)
  })
}

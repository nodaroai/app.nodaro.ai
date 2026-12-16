import type { FastifyInstance } from "fastify"
import {
  NODARO_MOTION_ENGINE_NAMES,
  castSwapEngineFrom,
  nodaroMotionEngineOf,
  videoRemakeChoiceFrom,
  videoRemakeChoiceOf,
  videoRemakeFlashEngineFrom,
} from "@nodaro/shared/models"
import { offeredVideoRemakeChoices, offeredVideoRemakeEngines } from "../lib/cast-swap-engines.js"
import { castSwapSpelling } from "../lib/video-remake-paths.js"
import { FLASH_NOT_OFFERED, flashChoiceOffered, flashNotOfferedMessage } from "../lib/video-remake-flash.js"

/**
 * A Video Remake run or quote (`POST /v1/video-remake`, `POST
 * /v1/video-remake/estimate`, or the same under `/v1/cast-swap`, all served by the Cast Swap engine of the cloud
 * plugin) naming its engine in any vocabulary — the public ids
 * (`"nodaro-prism"`, `"nodaro-pulse"`, `"nodaro-wave"`), the earlier ones (`"motion-prism"`,
 * `"motion-pulse"`, `"motion-pro"`, `"motion-lite"`) or the internal ones —
 * reaches the engine as the INTERNAL id (`castSwapEngineFrom`), the one every
 * engine version takes.
 *
 * So a REST, SDK or CLI caller may send the current public ids whatever
 * plugin the environment pins: an engine from before a rename refuses the ids
 * that came after it, and the platform's own sends (MCP, trends) already use
 * the internal ids. A value that names no engine is left
 * as it is, for the engine's own refusal. Before every route's own hooks and
 * handler, as the retired-video-provider rewrite is.
 *
 * ONLY WHAT IS OFFERED HERE (`offeredVideoRemakeEngines`, lib/cast-swap-engines.ts):
 * an engine named by any of its ids that this deployment does not offer is
 * refused here, 503 `engine_unavailable`, before anything is read, quoted or
 * held. That is an engine the loaded package does not declare (which drops an
 * engine it does not know and would run Nodaro Prism), and a `listed` engine
 * (Nodaro Wave) wherever the deployment has not switched it on, by its
 * internal id too (`happywan`).
 *
 * A FLASH CHOICE (`"nodaro-prism-flash"`, `"nodaro-pulse-flash"`, 2026-11-22)
 * is never rewritten (the base engine's internal id would silently drop it):
 * it reaches the engine as it is while this deployment offers it
 * (`flashChoiceOffered`: the engine declares it AND the admin's Offer Flash is
 * on for its engine), and is refused here otherwise, 409 `flash_not_offered`,
 * before anything is read or held — the same refusal the engine gives, so an
 * engine from before Flash never answers a vaguer one.
 *
 * ANY OTHER CHOICE (`"nodaro-wave-prime"`) reaches the engine as written while
 * it is offered here (`offeredVideoRemakeChoices`: its engine offered, the
 * package declaring it, the deployment listing it), and is refused otherwise,
 * 503 `engine_unavailable`.
 *
 * A ROUTE THAT ONLY READS `engine` to shape its answer (`POST
 * /v1/cast-swap/plan-roles`, and `POST /v1/cast-swap/intent`, which takes the
 * estimate's body; or either under `/v1/video-remake`): an engine or a
 * choice other than Flash that is not offered here is refused the same way;
 * everything else reaches it exactly as sent (no id is rewritten there, and a
 * Flash id keeps the route's own answer).
 */
const ENGINE_ROUTES: ReadonlySet<string> = new Set(["/v1/cast-swap", "/v1/cast-swap/estimate"])
const ENGINE_READING_ROUTES: ReadonlySet<string> = new Set(["/v1/cast-swap/plan-roles", "/v1/cast-swap/intent"])

const unavailable = (name: string) => ({ error: { code: "engine_unavailable", message: `${name} is not available on this deployment yet.` } })

export function registerNodaroMotionEngineHook(app: FastifyInstance): void {
  app.addHook("preValidation", async (req, reply) => {
    if (req.method !== "POST") return
    const route = castSwapSpelling(req.routeOptions?.url ?? "")
    const runs = ENGINE_ROUTES.has(route)
    if (!runs && !ENGINE_READING_ROUTES.has(route)) return
    const body = req.body
    if (!body || typeof body !== "object" || Array.isArray(body)) return
    const named = (body as { engine?: unknown }).engine
    if (!runs) {
      // Refused where not offered; never rewritten, and a Flash id left to the route.
      if (videoRemakeFlashEngineFrom(named) !== undefined) return
      const other = videoRemakeChoiceFrom(named)
      if (other !== undefined) {
        return (await offeredVideoRemakeChoices()).includes(other) ? undefined : reply.status(503).send(unavailable(videoRemakeChoiceOf(other).name))
      }
      const read = castSwapEngineFrom(named)
      if (read === undefined || (await offeredVideoRemakeEngines()).includes(nodaroMotionEngineOf(read))) return
      return reply.status(503).send(unavailable(NODARO_MOTION_ENGINE_NAMES[nodaroMotionEngineOf(read)]))
    }
    const flash = videoRemakeFlashEngineFrom(named)
    if (flash !== undefined) {
      if (await flashChoiceOffered(flash)) return
      return reply.status(409).send({ error: { code: FLASH_NOT_OFFERED, message: flashNotOfferedMessage(flash) } })
    }
    const choice = videoRemakeChoiceFrom(named)
    if (choice !== undefined) {
      if ((await offeredVideoRemakeChoices()).includes(choice)) return
      return reply.status(503).send(unavailable(videoRemakeChoiceOf(choice).name))
    }
    const internal = castSwapEngineFrom(named)
    if (internal === undefined) return
    const engine = nodaroMotionEngineOf(internal)
    if (!(await offeredVideoRemakeEngines()).includes(engine)) return reply.status(503).send(unavailable(NODARO_MOTION_ENGINE_NAMES[engine]))
    if (internal !== named) req.body = { ...(body as Record<string, unknown>), engine: internal }
  })
}

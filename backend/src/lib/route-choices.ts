/**
 * THE choices of a routable video model that are hidden right now: the ONE host
 * function every surface reads (docs/design/alternate-routes.md, "Choices a
 * route cannot serve"). The editor's answer (`GET /v1/surface/availability`),
 * `GET /v1/models`, MCP `list_models` and `get_app_inputs`, `POST /v1/quote`,
 * the estimates, the run's admission on both reservation lanes, the
 * orchestrator's check before a run's first node and every lane that starts an
 * app run all ask {@link routeChoicesNow}; `__tests__/route-choices-surfaces.test.ts`
 * fails a surface that stops asking.
 *
 * The route service is the source of truth (`PluginAlternateRoutesService.routeChoices`,
 * answered from its own snapshot): per model, the values of each setting that NO
 * path of the model's routing can serve (`cannotServe`; a path that ends on the
 * default provider serves every value the default provider offers), and whether
 * a route-priced request the route declines is refused (`exclusive: true`) or
 * falls back to the default provider (`exclusive: false`). Whenever it answers
 * for a model, the values it names are hidden, whatever `exclusive` says; a
 * model whose fallback is the default provider is answered with none. Where the
 * saved routing policy puts a model on the route and the answer is not
 * exclusive, a request the route declines for its own settings runs on the
 * default provider at the default price ({@link RouteChoicesNow.fallsBackToDefault}).
 * A model it says nothing of keeps today's behaviour: nothing hidden, and a
 * routed request the route declines is refused.
 *
 * ONE source for every process of an environment, as the route's listing is
 * (lib/alternate-route-prices.ts): a process that loaded the plugins asks its
 * service, and publishes what it read beside the listing whenever it changes
 * (`video_route_listing`, per environment); a process that loads no plugin (the
 * standalone orchestrator) reads that published copy.
 *
 * Inert by construction: Community and Business read nothing; with no route
 * service, or one without `routeChoices`, nothing is read and nothing is hidden;
 * a member that throws or answers anything else says nothing of that model.
 */
import { VIDEO_ROUTE_SWITCHABLE_TASK_TYPES, parseRouteHiddenChoices, routeTakesReferencePictures, routeTakesReferenceTaskType, type RouteChoiceSetting, type RouteHiddenChoices, type RouteTaskTypeSwitches } from "@nodaro/render-rules"
import { hasCredits } from "./config.js"
import { getPluginServices, pluginServicesLoaded } from "./private-plugins/services-registry.js"
import type { PluginAlternateRoutesService } from "./private-plugins/types.js"
import { getRuntimeEnv } from "./runtime-env.js"
import { hasNoDefaultProvider } from "./route-only-models.js"
import { ROUTABLE_VIDEO_MODELS } from "./video-route-policy.js"

// The settings and their store are loaded only when the published copy is read or
// written, so a surface that imports this module loads no database client with it.
const appSettings = () => import("./app-settings.js").then((m) => m.getAppSettings())

/** The app_settings row the choices are published under (beside the route's listing, one entry per environment). */
const LISTING_KEY = "video_route_listing"

/** What the route service says of one model, normalized. */
export interface RouteModelChoices {
  /** True: a route-priced request the route declines is refused. False: it falls back to the default provider. */
  readonly exclusive: boolean
  /** The values of each setting no path of the model's routing can serve; null when it names none. */
  readonly cannotServe: RouteHiddenChoices | null
}

/** The answer every surface reads. */
export interface RouteChoicesNow {
  /** The choices hidden for `model` now (the values its answer names, whatever `exclusive` says), or null when none are. `service` is accepted for the callers that know it; the answer is per model. */
  hiddenFor(model: string, service?: string): RouteHiddenChoices | null
  /** Whether some request of `model` may have choices hidden. False: nothing about a request of the model needs to be read. */
  mayHide(model: string): boolean
  /**
   * Whether the route says it does NOT take `model` exclusively: a routed request
   * of it the route declines for its own settings runs on the default provider,
   * at the default price, never refused. False when the route says nothing of the
   * model (today's refusal stands) or takes it exclusively.
   */
  fallsBackToDefault(model: string): boolean
  /** Every model with hidden choices (what a listing and the editor show). */
  readonly byModel: Readonly<Record<string, RouteHiddenChoices>>
}

const NOTHING_SAID: RouteChoicesNow = Object.freeze({
  hiddenFor: () => null,
  mayHide: () => false,
  fallsBackToDefault: () => false,
  byModel: Object.freeze({}),
})

/** One model's answer from the route service, or null (none, a throw, or an answer it cannot read). */
function serviceAnswerFor(service: PluginAlternateRoutesService, model: string): RouteModelChoices | null {
  let raw: unknown
  try {
    raw = service.routeChoices?.(model)
  } catch (err) {
    console.warn(`[route-choices] routeChoices(${model}) threw; nothing is said of it: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
  return routeModelChoicesOf(raw)
}

/** An untrusted answer (the service's, or a published copy's) as the host reads it; null unless it states `exclusive` as a boolean. */
export function routeModelChoicesOf(raw: unknown): RouteModelChoices | null {
  if (typeof raw !== "object" || raw === null) return null
  const { exclusive, cannotServe } = raw as { exclusive?: unknown; cannotServe?: unknown }
  if (typeof exclusive !== "boolean") return null
  return { exclusive, cannotServe: parseRouteHiddenChoices(cannotServe) }
}

/** Every routable model's answer from this process's service (a model it says nothing of is left out). */
function serviceAnswers(service: PluginAlternateRoutesService): Readonly<Record<string, RouteModelChoices>> {
  const out: Record<string, RouteModelChoices> = {}
  for (const model of ROUTABLE_VIDEO_MODELS) {
    const answer = serviceAnswerFor(service, model)
    if (answer) out[model] = answer
  }
  return out
}

/** The published answers of THIS environment, from the listing row's value. */
export function publishedRouteChoices(raw: unknown, env = getRuntimeEnv()): Readonly<Record<string, RouteModelChoices>> {
  const entry = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>)[env] : undefined
  const choices = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>).choices : undefined
  if (typeof choices !== "object" || choices === null) return {}
  const out: Record<string, RouteModelChoices> = {}
  for (const model of ROUTABLE_VIDEO_MODELS) {
    const answer = routeModelChoicesOf((choices as Record<string, unknown>)[model])
    if (answer) out[model] = answer
  }
  return out
}

/**
 * `hidden` without what a request the route never takes asks (decided
 * 2026-12-10): a reference task type the model's route does not take
 * (`routeTakesReferenceTaskType`, @nodaro/render-rules — HappyWan's `edit`,
 * where this environment's switch is off) runs on the default provider
 * whatever the routing says, so the route's answer cannot hide it, nor the
 * mode it makes (`v2v`, an edit's mode, `routeChoiceMode`); nor reference
 * pictures the route takes none of (`routeTakesReferencePictures`). Null when nothing
 * is left. Pure: `switches` is read by the caller.
 */
function withoutDefaultOnlyRequests(model: string, hidden: RouteHiddenChoices | null, switches?: RouteTaskTypeSwitches): RouteHiddenChoices | null {
  if (!hidden) return null
  const out: Partial<Record<RouteChoiceSetting, readonly string[]>> = {}
  for (const setting of Object.keys(hidden) as RouteChoiceSetting[]) {
    const values = (hidden[setting] ?? []).filter((v) => {
      if (setting === "referenceTaskType") return routeTakesReferenceTaskType(model, v, switches)
      if (setting === "mode" && v === "v2v") return routeTakesReferenceTaskType(model, "edit", switches)
      // Reference pictures the route takes none of (Kling 4.5 Preview's, decided 2026-12-27).
      if (setting === "input" && v === "reference-image") return routeTakesReferencePictures(model, switches)
      return true
    })
    if (values.length > 0) out[setting] = values
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * The view over a set of answers. Pure. `switches`: this environment's
 * switches of the route's switchable task types (`routeTaskTypeSwitchesHere`);
 * absent, every switch off.
 */
export function routeChoicesFrom(answers: Readonly<Record<string, RouteModelChoices>>, switches?: RouteTaskTypeSwitches): RouteChoicesNow {
  if (Object.keys(answers).length === 0) return NOTHING_SAID
  const answerOf = (model: string) => (Object.hasOwn(answers, model) ? answers[model] : undefined)
  // Hidden whenever the model is answered for: the answer names only what no path can serve.
  const byModel: Record<string, RouteHiddenChoices> = {}
  for (const model of Object.keys(answers)) {
    const hidden = withoutDefaultOnlyRequests(model, answers[model]!.cannotServe, switches)
    if (hidden) byModel[model] = hidden
  }
  const hiddenFor = (model: string): RouteHiddenChoices | null => (Object.hasOwn(byModel, model) ? byModel[model]! : null)
  return {
    hiddenFor,
    mayHide: (model) => hiddenFor(model) !== null,
    // A model served only by a route never falls back: it has no default provider (lib/route-only-models.ts, `route-not-exclusive`).
    fallsBackToDefault: (model) => !hasNoDefaultProvider(model) && answerOf(model)?.exclusive === false,
    byModel: Object.freeze(byModel),
  }
}

/** The JSON of the answers last published (or found published) by this process. */
let lastPublished: string | null = null

/** A stable text of a set of answers, so a key order never reads as a change. */
function answersText(answers: Readonly<Record<string, RouteModelChoices>>): string {
  return JSON.stringify(Object.keys(answers).sort().map((m) => [m, answers[m]!.exclusive, answers[m]!.cannotServe]))
}

/**
 * Publish this process's answers for its environment when they changed since
 * it last did (the orchestrator reads them; lib/alternate-route-prices.ts keeps
 * the listing in the same entry). Best effort: never throws, never waits.
 */
function publishWhenChanged(answers: Readonly<Record<string, RouteModelChoices>>): void {
  const text = answersText(answers)
  if (text === lastPublished) return
  lastPublished = text
  const env = getRuntimeEnv()
  void import("./video-route-policy-store.js").then(({ updateSettingsRow }) => updateSettingsRow(LISTING_KEY, (raw) => {
    const all = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    if (answersText(publishedRouteChoices(all, env)) === text) return undefined
    const entry = typeof all[env] === "object" && all[env] !== null ? (all[env] as Record<string, unknown>) : {}
    return { ...all, [env]: { ...entry, choices: answers } }
  })).catch((err: unknown) => {
    lastPublished = null
    console.warn(`[route-choices] publishing the route's choices failed: ${err instanceof Error ? err.message : String(err)}`)
  })
}

/** This process's answers as they are published beside the listing (lib/alternate-route-prices.ts `routeListingSnapshotOf`). */
export function routeChoicesSnapshot(): Readonly<Record<string, RouteModelChoices>> {
  const service = getPluginServices().alternateRoutes
  return service && typeof service.routeChoices === "function" ? serviceAnswers(service) : {}
}

/**
 * This environment's switches of the switchable task types of the models
 * `answers` names; nothing read (and the settings reader never loaded) when
 * none of them has one.
 */
async function switchesFor(answers: Readonly<Record<string, RouteModelChoices>>): Promise<RouteTaskTypeSwitches | undefined> {
  const models = Object.keys(answers)
  if (!VIDEO_ROUTE_SWITCHABLE_TASK_TYPES.some((p) => models.includes(p.model))) return undefined
  const { routeTaskTypeSwitchesHere } = await import("./video-route-task-type-switches.js")
  return routeTaskTypeSwitchesHere(models)
}

/**
 * THE choices hidden right now, and which models fall back to the default
 * provider (see the module's comment). Never throws. Community / Business:
 * nothing, nothing read. A process with the plugins: its route service's
 * answers (nothing read when it has no `routeChoices`). A process without them:
 * its environment's published answers.
 */
export async function routeChoicesNow(): Promise<RouteChoicesNow> {
  if (!hasCredits()) return NOTHING_SAID
  try {
    if (pluginServicesLoaded()) {
      const service = getPluginServices().alternateRoutes
      if (!service || typeof service.routeChoices !== "function") return NOTHING_SAID
      const answers = serviceAnswers(service)
      publishWhenChanged(answers)
      return routeChoicesFrom(answers, await switchesFor(answers))
    }
    const settings = await appSettings()
    const answers = publishedRouteChoices(settings.video_route_listing)
    return routeChoicesFrom(answers, await switchesFor(answers))
  } catch (err) {
    console.warn(`[route-choices] the hidden choices could not be read; nothing is hidden: ${err instanceof Error ? err.message : String(err)}`)
    return NOTHING_SAID
  }
}

/** Test seam. */
export function _resetRouteChoicesForTests(): void {
  lastPublished = null
}

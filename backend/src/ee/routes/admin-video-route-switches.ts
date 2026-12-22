/**
 * Admin → Video route: the alternate route's switches, per environment
 * (registered by `adminVideoRouteRoutes`, admin-video-route.ts, so it shares
 * its edition gate and is not served where a deployment hides its provider
 * details). Admin-only.
 *
 *   GET /v1/admin/video-routes/switches   { data: VideoRouteSwitchesView }
 *   PUT /v1/admin/video-routes/switches   { taskTypes, retry }: save both rows (audit-logged); answers the same view
 *
 * The rows, one per setting, each naming the environments it is on in by the
 * name each environment calls itself (`getRuntimeEnv()`): staging and
 * production share the database, so one row holds every environment's answer.
 *
 * - `video_route_task_types` (lib/video-route-task-types.ts): which
 *   switchable task types (`routeSwitchableTaskTypes`, @nodaro/render-rules:
 *   HappyWan's and HappyWan Prime's `edit`) the route takes, per model.
 * - `video_route_retry` (lib/video-route-retry.ts): whether a run the route
 *   accepted and then failed is run again on the default provider.
 *
 * A row with one malformed entry reads as never saved (every switch off), so
 * a save is validated whole before either row is written. A pair the route
 * cannot be switched to take is refused, unless it is a pair the stored row
 * already holds, sent back as saved: a row may hold a pair a later build added,
 * which this build neither shows (the view lists only the pairs it can switch)
 * nor drops (a save keeps every stored pair it does not know). An environment
 * is refused unless an engine recorded it (`engine_environments`) or its entry
 * already lists it (kept until it is unticked); `local`, what a process with
 * no environment name calls itself, is never added. The generic settings route
 * refuses both keys (admin-settings.ts `DEDICATED_SETTING_ROUTES`). The rows
 * are written one after the other (task types, then retry), each audited as it
 * lands (`admin_actions` `update_video_route_switches`: the key, before and
 * after); a write that fails answers 500 naming the rows saved and not saved.
 */
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { VIDEO_ROUTE_SWITCHABLE_TASK_TYPES, isRouteSwitchableTaskType } from "@nodaro/render-rules"
import { formatZodError } from "../../lib/zod-error.js"
import { sendInternalError } from "../../lib/http-errors.js"
import {
  VIDEO_ROUTE_TASK_TYPES_KEY,
  parseVideoRouteTaskTypes,
  videoRouteTaskTypesSchema,
  type VideoRouteTaskTypes,
} from "../../lib/video-route-task-types.js"
import { VIDEO_ROUTE_RETRY_KEY, parseVideoRouteRetry, videoRouteRetrySchema, type VideoRouteRetry } from "../../lib/video-route-retry.js"
import { readSettingsRowValue, updateSettingsRow } from "../../lib/video-route-policy-store.js"
import { DEFAULT_RUNTIME_ENV } from "../../lib/runtime-env.js"
import { listEngineEnvironments } from "../lib/engine-environments.js"
import { requireAdmin } from "../middleware/require-admin.js"
import { requirePlatformOperator } from "../middleware/require-platform-operator.js"
import { audit } from "./admin-trends-lifecycle.js"

/** Every save of the switches is filed under this fixed id (their own, beside the routing policy's). */
export const VIDEO_ROUTE_SWITCHES_AUDIT_TARGET = "00000000-0000-4000-8000-00000000d0e2"

/** The page's view, as GET and PUT answer it. */
export interface VideoRouteSwitchesView {
  /** model → task type → where the route takes it. Never saved: `{}`, every switch off. */
  taskTypes: VideoRouteTaskTypes
  /** Where a run the route accepted and failed is run again on the default provider. Never saved: none. */
  retry: VideoRouteRetry
  /** The pairs the route can be switched to take. */
  switchable: { model: string; taskType: string }[]
  /** The recorded environments, then any other a saved row names. */
  environments: string[]
}

/** An environment as each one names itself: no empty or padded name, which no environment answers to. */
const environmentName = z.string().min(1).refine((s) => s.trim() === s, "an environment name has no leading or trailing space")
const namedEnvironments = z.object({ environments: z.array(environmentName) })

const putBody = z.strictObject({
  taskTypes: videoRouteTaskTypesSchema.pipe(z.record(z.string(), z.record(z.string(), namedEnvironments))),
  retry: videoRouteRetrySchema.pipe(namedEnvironments),
})

/** Each environment once, in order: the row as it is stored. */
function onceEach(environments: readonly string[]): string[] {
  return [...new Set(environments)].sort()
}

function storedTaskTypes(taskTypes: VideoRouteTaskTypes): VideoRouteTaskTypes {
  return Object.fromEntries(
    Object.entries(taskTypes).map(([model, byTaskType]) => [
      model,
      Object.fromEntries(Object.entries(byTaskType).map(([taskType, entry]) => [taskType, { environments: onceEach(entry.environments) }])),
    ]),
  )
}

function switchablePairs(): { model: string; taskType: string }[] {
  return VIDEO_ROUTE_SWITCHABLE_TASK_TYPES.map((p) => ({ model: p.model, taskType: p.taskType }))
}

/** The pairs of `taskTypes` the route can (`switchable`) or cannot be switched to take: what this build shows and writes, or keeps as stored. */
function pairsOf(taskTypes: VideoRouteTaskTypes, switchable: boolean): VideoRouteTaskTypes {
  const kept = Object.entries(taskTypes).flatMap(([model, byTaskType]) => {
    const entries = Object.entries(byTaskType).filter(([taskType]) => isRouteSwitchableTaskType(model, taskType) === switchable)
    return entries.length > 0 ? [[model, Object.fromEntries(entries)] as const] : []
  })
  return Object.fromEntries(kept)
}

/**
 * The pairs of `taskTypes` the route cannot be switched to take, as "model:
 * task type" — except one the stored row holds with the same environments,
 * sent back as it was saved (it is kept, never written from the body).
 */
function notSwitchable(taskTypes: VideoRouteTaskTypes, stored: VideoRouteTaskTypes): string[] {
  return Object.entries(pairsOf(taskTypes, false)).flatMap(([model, byTaskType]) =>
    Object.entries(byTaskType)
      .filter(([taskType, entry]) => {
        const saved = stored[model]?.[taskType]
        return !saved || onceEach(saved.environments).join("\n") !== onceEach(entry.environments).join("\n")
      })
      .map(([taskType]) => `${model}: ${taskType}`),
  )
}

/** `switched`, with every pair of `kept` beside it, model by model. */
function withKept(kept: VideoRouteTaskTypes, switched: VideoRouteTaskTypes): VideoRouteTaskTypes {
  const models = new Set([...Object.keys(switched), ...Object.keys(kept)])
  return Object.fromEntries([...models].map((model) => [model, { ...kept[model], ...switched[model] }]))
}

/**
 * The environments of `environments` a save may not add to an entry that
 * lists `listed` now: one no engine recorded, and `local` (every process with
 * no environment name answers to it). One the entry already lists is kept, so
 * a row saved before an environment stopped recording never locks the page.
 */
function notAddable(environments: readonly string[], listed: readonly string[], recorded: ReadonlySet<string>): string[] {
  return environments.filter((env) => !listed.includes(env) && (env === DEFAULT_RUNTIME_ENV || !recorded.has(env)))
}

async function view(): Promise<VideoRouteSwitchesView> {
  const [rawTaskTypes, rawRetry, recorded] = await Promise.all([
    readSettingsRowValue(VIDEO_ROUTE_TASK_TYPES_KEY),
    readSettingsRowValue(VIDEO_ROUTE_RETRY_KEY),
    listEngineEnvironments(),
  ])
  // As the readers read them: a malformed row is never saved (every switch off). Only the pairs this build can switch are shown.
  const taskTypes = pairsOf(parseVideoRouteTaskTypes(rawTaskTypes) ?? {}, true)
  const retry = parseVideoRouteRetry(rawRetry) ?? { environments: [] }
  const named = new Set(recorded.map((e) => e.env))
  const others = new Set<string>()
  for (const byTaskType of Object.values(taskTypes)) for (const entry of Object.values(byTaskType)) for (const env of entry.environments) others.add(env)
  for (const env of retry.environments) others.add(env)
  return {
    taskTypes,
    retry,
    switchable: switchablePairs(),
    environments: [...named, ...[...others].filter((env) => !named.has(env)).sort()],
  }
}

export function registerVideoRouteSwitchesRoutes(app: FastifyInstance): void {
  app.get("/v1/admin/video-routes/switches", { preHandler: requireAdmin }, async (req, reply) => {
    try {
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Failed to read the video route's switches")
    }
  })

  app.put("/v1/admin/video-routes/switches", { preHandler: requirePlatformOperator }, async (req, reply) => {
    const parsed = putBody.safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(parsed.error) } })
    let stored: { taskTypes: VideoRouteTaskTypes; retry: VideoRouteRetry }
    let recorded: Set<string>
    try {
      const [rawTaskTypes, rawRetry, envs] = await Promise.all([
        readSettingsRowValue(VIDEO_ROUTE_TASK_TYPES_KEY),
        readSettingsRowValue(VIDEO_ROUTE_RETRY_KEY),
        listEngineEnvironments(),
      ])
      stored = { taskTypes: parseVideoRouteTaskTypes(rawTaskTypes) ?? {}, retry: parseVideoRouteRetry(rawRetry) ?? { environments: [] } }
      recorded = new Set(envs.map((e) => e.env))
    } catch (e) {
      return sendInternalError(reply, req, e, "Could not save the video route's switches: nothing was saved. Try again.")
    }
    const refused = notSwitchable(parsed.data.taskTypes, stored.taskTypes)
    if (refused.length > 0) {
      const takes = switchablePairs().map((p) => `${p.model}: ${p.taskType}`).join(", ")
      return reply.status(400).send({
        error: { code: "not_switchable", message: `The alternate route cannot be switched to take ${refused.join(", ")}. It can be switched for ${takes}.` },
      })
    }
    const switched = storedTaskTypes(pairsOf(parsed.data.taskTypes, true))
    const unknown = onceEach([
      ...Object.entries(switched).flatMap(([model, byTaskType]) =>
        Object.entries(byTaskType).flatMap(([taskType, entry]) => notAddable(entry.environments, stored.taskTypes[model]?.[taskType]?.environments ?? [], recorded)),
      ),
      ...notAddable(parsed.data.retry.environments, stored.retry.environments, recorded),
    ])
    if (unknown.length > 0) {
      const unrecorded = unknown.filter((env) => env !== DEFAULT_RUNTIME_ENV)
      const messages = [
        ...(unrecorded.length > 0 ? [`No environment has recorded itself as ${unrecorded.map((env) => `"${env}"`).join(", ")}, so no switch can be turned on there.`] : []),
        ...(unknown.includes(DEFAULT_RUNTIME_ENV) ? [`"${DEFAULT_RUNTIME_ENV}" is what a process with no environment name calls itself, so no switch is turned on for it.`] : []),
      ]
      return reply.status(400).send({ error: { code: "validation_error", message: messages.join(" ") } })
    }
    const retry: VideoRouteRetry = { environments: onceEach(parsed.data.retry.environments) }
    const rows: ReadonlyArray<{ key: string; value: (current: unknown) => unknown }> = [
      // The pairs this build can switch, as sent; every stored pair it does not know, as it is stored now.
      { key: VIDEO_ROUTE_TASK_TYPES_KEY, value: (current) => withKept(pairsOf(parseVideoRouteTaskTypes(current) ?? {}, false), switched) },
      { key: VIDEO_ROUTE_RETRY_KEY, value: () => retry },
    ]
    const saved: string[] = []
    for (const { key, value } of rows) {
      try {
        let before: unknown = null
        let after: unknown = null
        // A compare-and-set on the row's `updated_at` (updateSettingsRow), which drops the kept settings; it writes or throws.
        await updateSettingsRow(key, (current) => ((before = current), (after = value(current))))
        saved.push(key)
        await audit(req, "update_video_route_switches", "app_setting", VIDEO_ROUTE_SWITCHES_AUDIT_TARGET, { key, before, after })
      } catch (e) {
        const notSaved = rows.map((r) => r.key).filter((k) => !saved.includes(k))
        const message =
          saved.length === 0
            ? "Could not save the video route's switches: nothing was saved. Try again."
            : "Saved which runs the alternate route takes, but not the retry on the default provider. Reload and save the retry again."
        return sendInternalError(reply, req, e, message, { saved, notSaved })
      }
    }
    try {
      return { data: await view() }
    } catch (e) {
      return sendInternalError(reply, req, e, "Saved the video route's switches, but could not read them back. Reload to see them.")
    }
  })
}

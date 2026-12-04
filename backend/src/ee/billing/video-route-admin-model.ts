/**
 * One model's routing choice, read and changed from outside the Admin ->
 * Video route page: a plugin's admin panel, through the toolkit
 * (`tk.adminVideoRoute`, lib/private-plugins/types.ts). The saved policy row
 * stays the one store; a change here goes through the page's own rules:
 *   - only a platform admin may make it, and it is audited as theirs;
 *   - only a routable model can be set;
 *   - a change that adds or widens routing needs the routed-video schema
 *     proven whole (removing a route never asks);
 *   - an environment's first save keeps what the route takes today
 *     (`legacyRouting`), so no traffic moves without anyone choosing it;
 *   - a compare-and-set write, so a concurrent save is never lost.
 */
import { supabase } from "../../lib/supabase.js"
import { checkIsAdmin } from "../../lib/admin-check.js"
import { getPluginServices } from "../../lib/private-plugins/services-registry.js"
import { readVideoRoutePolicy, updateSettingsRow } from "../../lib/video-route-policy-store.js"
import { videoRouteSchemaState } from "../../lib/video-route-schema.js"
import {
  defaultVideoRoutePolicy,
  isRoutableVideoModel,
  parseVideoRoutePolicy,
  routingWidens,
  videoRoutePolicyKey,
  type VideoRouteModelSetting,
  type VideoRoutePolicy,
} from "../../lib/video-route-policy.js"

/** The audit target of the routing policy (the same as Admin -> Video route's). */
const VIDEO_ROUTE_AUDIT_TARGET = "00000000-0000-4000-8000-00000000d0e1"

/** The saved per-model choices; empty when nothing is saved. Read fresh. */
export async function readRoutedModels(): Promise<Readonly<Record<string, VideoRouteModelSetting>>> {
  const { policy } = await readVideoRoutePolicy()
  return policy?.models ?? {}
}

/** The policy an environment's first save starts from: nothing routed, except what the route takes today. */
function firstPolicy(): VideoRoutePolicy {
  const base = defaultVideoRoutePolicy()
  let today: ReadonlyArray<{ model: string; service: string }> = []
  try {
    today = getPluginServices().alternateRoutes?.legacyRouting?.() ?? []
  } catch {
    today = []
  }
  const models: Record<string, VideoRouteModelSetting> = {}
  for (const { model, service } of today) {
    if (!isRoutableVideoModel(model)) continue
    const current = models[model] ?? { route: "default" as const }
    models[model] = { ...current, services: { ...(current.services ?? {}), [service]: "alternate" } }
  }
  return { ...base, models }
}

function withModel(policy: VideoRoutePolicy, model: string, setting: VideoRouteModelSetting | null): VideoRoutePolicy {
  const { [model]: _old, ...others } = policy.models
  return { ...policy, models: setting ? { ...others, [model]: setting } : others }
}

/**
 * Sets one model's choice (null = back to the default route), as `actorUserId`.
 * Throws when the actor is not a platform admin, the model is not routable,
 * the setting is malformed, or a widening change meets a schema not proven
 * whole. Nothing is written in any of those cases.
 */
export async function setRoutedModel(model: string, setting: VideoRouteModelSetting | null, actorUserId: string): Promise<void> {
  if (!(await checkIsAdmin(actorUserId))) throw new Error("Only a platform admin may change the video routing")
  if (!isRoutableVideoModel(model)) throw new Error(`${model} is not a routable video model`)
  // The setting is validated by the policy's own parser: a malformed one is dropped by it.
  if (setting && !parseVideoRoutePolicy({ ...defaultVideoRoutePolicy(), models: { [model]: setting } })?.models[model]) {
    throw new Error(`The routing setting for ${model} is malformed`)
  }
  let before: VideoRoutePolicy | null = null
  let after: VideoRoutePolicy | null = null
  let written = false
  // The change is decided on the row it is written over: a save made meanwhile is read again and
  // this change applied to it (its widening checked again), never overwritten.
  for (let attempt = 0; attempt < 3 && !written; attempt++) {
    const current = await readVideoRoutePolicy()
    if (routingWidens(current.policy, withModel(current.policy ?? firstPolicy(), model, setting))) {
      const schema = await videoRouteSchemaState({ fresh: true })
      if (schema.status !== "whole") throw new Error("A route cannot be added here yet: the routed-video schema is not proven whole")
    }
    await updateSettingsRow(videoRoutePolicyKey(), (raw, rowUpdatedAt) => {
      if (rowUpdatedAt !== current.updatedAt) return undefined
      before = raw === null ? null : parseVideoRoutePolicy(raw)
      after = withModel(before ?? firstPolicy(), model, setting)
      written = true
      return after
    })
  }
  if (!written) throw new Error("The video routing kept changing while it was being saved; nothing was saved. Try again.")
  const { error } = await supabase.from("admin_actions").insert({
    admin_user_id: actorUserId,
    action: "update_video_route_policy",
    target_type: "app_setting",
    target_id: VIDEO_ROUTE_AUDIT_TARGET,
    payload: { key: videoRoutePolicyKey(), before, after, model, via: "plugin admin panel" },
  })
  if (error) console.warn(`[video-route] the routing change of ${model} was saved but its audit row failed: ${error.message}`)
}

import { hasCredits } from "../lib/config.js"
import { getPluginServices } from "../lib/private-plugins/services-registry.js"
import { videoRouteChoiceFor } from "../lib/video-route-policy.js"
import type { FastifyInstance } from "fastify"
import {
  effectiveDeniedNodeTypes,
  effectiveDeniedModelIds,
  effectiveDeniedModelModes,
  effectiveDeniedWebScrapeSources,
  effectiveWorlds,
  modelRestrictionConfigured,
  nodesHiddenFromUsers,
  webScrapeSourcesHiddenFromUsers,
} from "../lib/surface-deny.js"
import { viewerForUser } from "../lib/availability-viewer.js"
import { routeChoicesNow } from "../lib/route-choices.js"
import { registeredUgcClipCeilingSec } from "../lib/private-plugins/ugc-clip-ceiling-registry.js"
import { draftFinishRequest, routeFinishLongestSec } from "../lib/route-draft-finish.js"

/** Only expose optional controls when both generation lanes accept them.
 * accepts is a local capability check. No task is submitted. */
async function klingPreviewControls() {
  if (!hasCredits()) return {}
  try {
    const route = getPluginServices().alternateRoutes
    if (!route?.prices) return {}
    const model = "kling-4-5-preview"
    const { getVideoRouteSettings } = await import("../ee/billing/video-route-settings.js")
    const { video_route_policy: policy } = await getVideoRouteSettings(model)
    const fixed = route.platformRouteDrafts === true && route.platformRouteWanted?.(model) === true
    const offered = (draft: boolean) => (["text-to-video", "image-to-video"] as const).every(jobType =>
      (fixed || videoRouteChoiceFor(policy, model, jobType, undefined) === "alternate") && !!route.accepts({
        model, jobType, jobId: "availability", parent: null, kind: "generate", service: jobType,
        resolution: draft ? "480p" : "1080p", draft, generateAudio: draft, aspectRatio: "16:9",
        durationSec: 5, outputSec: 5, prompt: "A wave breaks.",
        ...(jobType === "image-to-video" ? { firstFrameUrl: "https://frame.invalid/start.png" } : {}),
        referenceImageUrls: [], referenceAudioUrls: [], referenceVideoUrls: [],
      }))
    return { klingPreview: { draft: offered(true), silent: offered(false) } }
  } catch { return {} }
}

/**
 * Whether a Seedance 2.5 draft is finished at 4K here (decided 2026-12-22),
 * where this deployment's Seedance 2.5 drafts are made on the alternate route
 * (its platform-priced routing takes drafts, or the policy sends both
 * generation lanes to it), read from that route at every length a finish is
 * sent with (`routeFinishLongestSec`, lib/route-draft-finish.ts, the reading
 * admission refuses by):
 *   - `{ seedanceDraftFinish4k: false }` where it finishes them at 1080p but
 *     not at 4K;
 *   - `{ seedanceDraftFinish4kMaxSec: N }` where it finishes at 4K only drafts
 *     up to N seconds (decided 2026-12-23), the server refusing a longer one
 *     by name before anything is held.
 * Nothing otherwise (a route that finishes every draft at 4K, or takes no
 * finish at all), so every other answer is the one it always was. `accepts`
 * is a local capability check: no task is started.
 */
async function seedanceDraftFinishControls() {
  if (!hasCredits()) return {}
  try {
    const route = getPluginServices().alternateRoutes
    if (!route?.prices) return {}
    const model = "seedance-2-5"
    const { getVideoRouteSettings } = await import("../ee/billing/video-route-settings.js")
    const { video_route_policy: policy } = await getVideoRouteSettings(model)
    const fixed = route.platformRouteDrafts === true && route.platformRouteWanted?.(model) === true
    const draftsOnRoute = fixed || (["text-to-video", "image-to-video"] as const).every((jobType) => videoRouteChoiceFor(policy, model, jobType, undefined) === "alternate")
    if (!draftsOnRoute) return {}
    const witness = draftFinishRequest({
      jobId: "availability", model, parent: null, service: "video-upscale",
      draftRouteTaskRef: "availability", size: "4k", outputSec: 8,
    })
    const longest = routeFinishLongestSec(route, witness)
    return longest === "never" ? { seedanceDraftFinish4k: false as const } : longest !== undefined ? { seedanceDraftFinish4kMaxSec: longest } : {}
  } catch { return {} }
}

/** The switched-on task types (loaded on first use, as route-choices.ts loads the settings): a read that fails names none. */
const switchedOnHere = (): Promise<Record<string, string[]>> =>
  import("../lib/video-route-task-type-switches.js").then((m) => m.routeTaskTypesSwitchedOnHere()).catch(() => ({}))

/**
 * The EFFECTIVE node/model availability for this deployment (B5) — the
 * browser mirror of the three-layer funnel lib/surface-deny.ts resolves
 * (edition/code → surface-profile factory → admin runtime override). The
 * static profile in /config.js cannot carry the runtime override, so the
 * picker and model dropdowns fetch this once and layer it over their local
 * profile fallback. The backend stays the authority either way: a stale
 * browser list is cosmetic (write/run still refuse).
 *
 * PER VIEWER (nodes). The admin switch hides a node from users, not from the
 * admins who run the deployment: an admin's `denied` list omits what the switch
 * withholds, and `hiddenFromUsers` names it so the picker can mark those — a
 * workflow built on one must not be mistaken for something users can run. A
 * non-admin always gets an empty `hiddenFromUsers`. The answer depends on the
 * caller, hence `private, no-store`.
 *
 * `webScrapeSources` is the same answer for a capability that lives INSIDE a
 * node: Web Scrape's Instagram source follows the Instagram node, and the
 * source dropdown hides what this lists. The rule itself stays here, in
 * lib/surface-deny.ts — the browser is told the result, never the mapping.
 *
 * `worlds` is the same answer for the shared header's worlds: every world, in
 * the profile's display order, enabled when the profile's `worlds.allow` lets
 * it through and every node type it runs is available to this viewer (the
 * table of which node types each world runs is shared data,
 * @nodaro/shared/runtime-config).
 *
 * `models.restricted` says whether the deployment RESTRICTS models
 * (`modelRestrictionConfigured`: a profile `models.allow` / `models.deny`, or a
 * models override that leaves a model off). `models.denied` alone cannot say
 * it: it also carries the rows an admin switched off, which a deployment with
 * no restriction has too, and a house model the install does not serve, which
 * withholds only itself. The editor starts a new node on an offered model only
 * where this is true, so a deployment that restricts nothing keeps every
 * node's default exactly as it is.
 *
 * `models.deniedModes` names the modes of an offered model this install
 * cannot run (`effectiveDeniedModelModes`, `<model id>:<mode>`), so the
 * editor prices a node that names no mode in the mode its run takes and does
 * not offer one its run refuses.
 *
 * `models.hiddenChoices` names, per model, the values of each setting it is
 * not offered right now (lib/route-choices.ts: no path of its routing can
 * serve them): the editor's dropdowns, quick strips and a
 * published app's fields leave them out, and a node that already holds one
 * keeps it and shows it as unavailable. Present only where some model hides
 * something, so every other answer is the one it always was.
 *
 * `models.ugcClipCeilingSec` is the longest clip, in seconds, of the video
 * models this deployment's UGC Clip renders with (its plugin registers them,
 * `lib/private-plugins/ugc-clip-ceiling-registry.ts`, decided 2026-12-09): the
 * editor plans each UGC Clip at it, as the server's quote and listing do, so a
 * Trim, Loop, Combine Videos or Video SFX after one is quoted alike on both.
 * Present only when registered; absent, both plan at the catalog's longest clip.
 *
 * `models.routeTaskTypes` names, per model, the task types the alternate route
 * is switched on to take in this environment, beyond those it always takes
 * (`video_route_task_types`, lib/video-route-task-type-switches.ts: HappyWan's
 * and Prime's edit): the editor's quotes read the shared rule
 * (`routeTakesReferenceTaskType`) with these switches, so a switched-on edit is
 * priced as the route's, as its run is held. Present only where one is on.
 *
 * `models.seedanceDraftFinish4k` is false where a Seedance 2.5 draft made here
 * cannot be finished at 4K (`seedanceDraftFinishControls`): the editor then
 * withholds Video Upscale's Seedance 2.5 HD 4K. `models.seedanceDraftFinish4kMaxSec`
 * is the longest such draft finished at 4K where only shorter ones are: the
 * editor withholds 4K from a finish of a longer draft. Both absent everywhere else.
 */
export async function surfaceAvailabilityRoutes(app: FastifyInstance) {
  app.get("/v1/surface/availability", async (req, reply) => {
    const [viewer, choices, switchedOn] = await Promise.all([viewerForUser(req.userId), routeChoicesNow(), switchedOnHere()])
    const hiddenChoices = Object.keys(choices.byModel).length > 0 ? { hiddenChoices: choices.byModel } : {}
    const routeTaskTypes = Object.keys(switchedOn).length > 0 ? { routeTaskTypes: switchedOn } : {}
    const ugcClipCeilingSec = registeredUgcClipCeilingSec()
    const ugcCeiling = ugcClipCeilingSec !== undefined ? { ugcClipCeilingSec } : {}
    return reply.header("Cache-Control", "private, no-store").send({
      nodes: {
        denied: effectiveDeniedNodeTypes(viewer),
        hiddenFromUsers: viewer.admin ? nodesHiddenFromUsers() : [],
      },
      models: { denied: effectiveDeniedModelIds(), restricted: modelRestrictionConfigured(), deniedModes: effectiveDeniedModelModes(), ...hiddenChoices, ...await klingPreviewControls(), ...await seedanceDraftFinishControls(), ...routeTaskTypes, ...ugcCeiling },
      webScrapeSources: {
        denied: effectiveDeniedWebScrapeSources(viewer),
        hiddenFromUsers: viewer.admin ? webScrapeSourcesHiddenFromUsers() : [],
      },
      worlds: effectiveWorlds(viewer),
    })
  })
}

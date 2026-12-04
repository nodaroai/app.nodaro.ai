/**
 * A routable video request that makes a choice its model is not offered right
 * now (lib/route-choices.ts): read on the request admission builds from the
 * job's inputs (`admissionRouteRequest`, the person's own inputs before the
 * send seats them, every unset setting filled by `routeRequestSettings`), so a
 * value a field mapping wrote at run time, a wired input and the mode they
 * make are judged as the run would send them, by the ONE reading every check
 * before the run shares (`routeChoiceAskOf`, `@nodaro/render-rules` route-choices.ts).
 *
 * What is judged is decided by ONE function the editor reads too
 * (`routeChoiceJudgedSettings`): the settings a person picks (size, length,
 * shape, sound, reference mode, the inputs wired) on a generation run (the
 * image-to-video and text-to-video lanes: every Generate Video node and its API
 * and MCP twins); a declared edit or extend by its mode and reference mode; a
 * voiced run and every other lane (an extend, a lip sync) by its mode alone,
 * since the platform sets its size and length itself. A draft asks the
 * draft's size and the 1080p its finalize renders at.
 */
import {
  hiddenRouteChoiceOf,
  routeChoiceAskOf,
  type HiddenRouteChoice,
  type RouteChoiceAsk,
  type RouteChoiceWiring,
  type RouteHiddenChoices,
} from "@nodaro/render-rules"
import type { PluginAlternateRouteRequest } from "../../lib/private-plugins/types.js"

/** What a request wires, in the shared rule's terms. */
function wiringOf(req: PluginAlternateRouteRequest): RouteChoiceWiring {
  return {
    firstFrame: Boolean(req.firstFrameUrl),
    lastFrame: Boolean(req.lastFrameUrl),
    referenceImages: req.referenceImageUrls.length,
    referenceVideos: req.referenceVideoUrls.length,
    referenceAudios: req.referenceAudioUrls.length,
    keyframes: req.keyframes?.length ?? 0,
  }
}

/** What a request asks for, in the settings' words; `voiced`: the job speaks dialogue in its characters' voices (`routeRequestVoiced` of its inputs). */
export function routeChoiceAskOfRequest(req: PluginAlternateRouteRequest, voiced = false): RouteChoiceAsk {
  return routeChoiceAskOf({
    model: req.model,
    lane: req.jobType,
    wiring: wiringOf(req),
    referenceTaskType: req.referenceTaskType,
    draft: req.draft,
    voiced,
    settings: {
      ...(req.resolution !== undefined ? { resolution: req.resolution } : {}),
      ...(req.durationSec !== undefined ? { durationSec: req.durationSec } : {}),
      ...(req.aspectRatio !== undefined ? { aspectRatio: req.aspectRatio } : {}),
      generateAudio: req.generateAudio === true,
    },
  })
}

/** The first hidden choice a request makes, or null. */
export function hiddenChoiceOfRequest(hidden: RouteHiddenChoices | null | undefined, req: PluginAlternateRouteRequest, voiced = false): HiddenRouteChoice | null {
  return hidden ? hiddenRouteChoiceOf(hidden, routeChoiceAskOfRequest(req, voiced)) : null
}

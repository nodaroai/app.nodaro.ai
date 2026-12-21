/**
 * The provider of the models served only by a route (catalog entries marked
 * `routeOnly`, decided 2026-12-21; docs/design/alternate-routes.md, "Models
 * served only by a route"). Such a model has no default provider: the router
 * hands every call that names one here, by the flag, and never walks a
 * provider chain for it (providers/router.ts), so no KIE, Replicate or Nodaro
 * Cloud request can be made for it.
 *
 * Each call builds the route's own request (video: `routeOnlyVideoBody`; image:
 * the prompt, its images and the call's settings) and hands it to the route as
 * the job's stored decision directs (lib/alternate-route.ts through the video
 * send's one wrapper, `sendRouteOnlyVideo`; lib/image-route.ts). The route's
 * result is the run's. Every other answer — no decision, no route service, a
 * request the route did not take as decided — fails the run with its credits
 * returned (lib/route-only-models.ts); there is nothing to fall back to.
 */
import type {
  ImageEditingProvider,
  ImageGenerationProvider,
  ImageToVideoProvider,
  ProviderCapability,
  ProviderOptions,
  ProviderResult,
  ReconcileOpts,
  TextToVideoProvider,
} from "../provider.interface.js"
import { routeOnlyKindOf } from "@nodaro/render-rules"
import { routeOnlyFailure } from "../../lib/route-only-models.js"
import { routeOnlyVideoBody, type RouteOnlyVideoCall } from "./video-request.js"

/** The capabilities a model served only by a route is run under, by its kind. */
const CAPABILITIES_OF_KIND: Readonly<Record<"video" | "image", ReadonlySet<ProviderCapability>>> = {
  video: new Set<ProviderCapability>(["image-to-video", "text-to-video"]),
  image: new Set<ProviderCapability>(["image-generation", "image-editing"]),
}

/** Whether this provider runs `model` under `capability`: a model served only by a route, of the capability's kind. */
export function routeOnlyServesCapability(capability: ProviderCapability, model: string): boolean {
  const kind = routeOnlyKindOf(model)
  return kind !== undefined && CAPABILITIES_OF_KIND[kind].has(capability)
}

const jobIdOf = (reconcileOpts: ReconcileOpts | undefined): string | undefined =>
  reconcileOpts?.routeJob?.jobId ?? reconcileOpts?.imageRouteJob?.jobId

export class RouteOnlyProvider implements ImageToVideoProvider, TextToVideoProvider, ImageGenerationProvider, ImageEditingProvider {
  async imageToVideo(
    imageUrl: string | undefined,
    prompt?: string,
    model?: string,
    duration?: number,
    endFrameUrl?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    return this.sendVideo({ model: model ?? "", prompt, imageUrl, endFrameUrl, duration, options }, reconcileOpts)
  }

  async textToVideo(
    prompt: string,
    model?: string,
    duration?: number,
    aspectRatio?: string,
    options?: ProviderOptions,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    return this.sendVideo({ model: model ?? "", prompt, duration, aspectRatio, options }, reconcileOpts)
  }

  async generateImage(
    prompt: string,
    referenceImageUrls?: string[],
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    return this.sendImage(model ?? "", prompt, referenceImageUrls ?? [], extraParams, reconcileOpts)
  }

  async editImage(
    imageUrl: string,
    prompt?: string,
    model?: string,
    extraParams?: Record<string, unknown>,
    reconcileOpts?: ReconcileOpts,
  ): Promise<ProviderResult> {
    return this.sendImage(model ?? "", prompt ?? "", [imageUrl], extraParams, reconcileOpts)
  }

  private async sendVideo(call: RouteOnlyVideoCall, reconcileOpts: ReconcileOpts | undefined): Promise<ProviderResult> {
    if (routeOnlyKindOf(call.model) !== "video") throw routeOnlyFailure(call.model, "router-chain", "it is not a video model served only by a route", jobIdOf(reconcileOpts))
    // A voiced run's first send carries its dialogue track (the voiced-video lane): read as admission
    // read the job. Its later send (the plain clip) is asked of the route again as it is.
    const routeJob = reconcileOpts?.routeJob
    const voiced = routeJob?.jobType === "voiced-video" && (routeJob.send ?? 1) === 1
    const built = routeOnlyVideoBody({ ...call, voiced })
    if ("uncarried" in built) {
      throw routeOnlyFailure(call.model, "send-uncarried-setting", `its call carries settings the route request cannot (${built.uncarried.join(", ")})`, jobIdOf(reconcileOpts))
    }
    // Loaded on a send only: the video module reaches the media and storage clients.
    const { sendRouteOnlyVideo } = await import("../kie/video.js")
    return sendRouteOnlyVideo({ provider: call.model, taskModel: call.model, body: built.body, reconcileOpts })
  }

  private async sendImage(
    model: string,
    prompt: string,
    images: readonly string[],
    settings: Record<string, unknown> | undefined,
    reconcileOpts: ReconcileOpts | undefined,
  ): Promise<ProviderResult> {
    const jobId = jobIdOf(reconcileOpts)
    if (routeOnlyKindOf(model) !== "image") throw routeOnlyFailure(model, "router-chain", "it is not an image model served only by a route", jobId)
    // Loaded on a send only, like the video module.
    const [{ takeImageRoute }, { isSendDefault }, { ensureImageForProvider }, { ROUTED_IMAGE_FORMATS, routedSendConverts }] = await Promise.all([
      import("../../lib/image-route.js"),
      import("../../lib/alternate-route.js"),
      import("../kie/video.js"),
      import("../kie/routed-media.js"),
    ])
    // Every input image in a format the route takes (JPEG or PNG), as a routed video's images are
    // (providers/kie/routed-media.ts): a copy of our own of one whose link names another format.
    const accepted = new Set(ROUTED_IMAGE_FORMATS)
    const inputImageUrls = await Promise.all(images.map((url, i) => ensureImageForProvider(url, model, {
      context: "Image generation",
      acceptedFormats: accepted,
      inputLabel: images.length > 1 ? `input image #${i + 1}` : "input image",
      reencode: routedSendConverts(url, "image"),
    })))
    const answer = await takeImageRoute({ model, prompt, inputImageUrls, settings, body: { prompt }, reconcileOpts })
    if (answer !== null && !isSendDefault(answer)) return answer
    throw routeOnlyFailure(model, "image-send-not-taken", "the route did not take the run", jobId)
  }
}

/** The one instance. */
export const routeOnlyProvider = new RouteOnlyProvider()

/**
 * What the router hands its executor (providers/router.ts): a provider
 * instance in the registry's shape, its video and image modules both this
 * provider.
 */
export const ROUTE_ONLY_PROVIDER_INSTANCE: Readonly<{ video: RouteOnlyProvider; image: RouteOnlyProvider }> = Object.freeze({
  video: routeOnlyProvider,
  image: routeOnlyProvider,
})

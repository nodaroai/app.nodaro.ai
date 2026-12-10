/**
 * The content check at the alternate route's sends (docs/design/content-check.md):
 * each send of a request to the route is checked ONCE, before anything about
 * it is written: before the job's claim (a video job's, an image job's), and
 * before a plugin's segment's start is recorded on its parent's ledger.
 *
 * A {@link CheckedRouteSend} is what that check answers: the request to send,
 * its texts as the check answered them. Its constructor is private, so only
 * the check makes one; a route's claim takes one as its proof
 * (`lib/alternate-route.ts`, `lib/image-route.ts`), and every start sends
 * `sent.request` (`__tests__/video-route-send-sites.test.ts`,
 * `__tests__/image-route-send-sites.test.ts`).
 *
 * The verdict is reused, never asked again, for the same request: a send's
 * second start after a refusal sends the same `CheckedRouteSend`, and a send
 * started again after a wait for room (a new loop turn, which builds its
 * request again) is handed the first verdict and its texts through a
 * {@link RouteSendMemo} its loop holds, as long as the checked fields of the
 * request are the ones that were checked. A run picked up again by another
 * process holds no memo and is checked again.
 *
 * A block throws a routed {@link ContentCheckBlockedError} (final, refunded,
 * with the block's own sentence, never sent to the default route) before any
 * claim, so a blocked request leaves nothing on the job that a recovery could
 * send. What the check reads: the prompt; the first and last frames, the
 * reference pictures and keyframes; the reference videos. Never a voice clip
 * or an edit's mask.
 */
import type { PluginAlternateImageRequest, PluginAlternateRouteRequest } from "./private-plugins/types.js"
import { checkSupplierSendOutcome, isContentCheckBlocked, routedContentCheckBlock, sendCheckItems, type SendCheckFields } from "./content-check-send.js"
import { JobBlockedError, jobBlockOf } from "./job-policy.js"
import type { ContentCheckActiveMode } from "./content-check.js"

/** The fields of a video route request the check reads (built to the request's shape). */
export const ROUTE_VIDEO_REQUEST_FIELDS: SendCheckFields = {
  texts: ["prompt"],
  images: ["firstFrameUrl", "lastFrameUrl", "referenceImageUrls", "keyframeUrls"],
  videos: ["referenceVideoUrls"],
}

/** The fields of an image route request the check reads: never the mask. */
export const ROUTE_IMAGE_REQUEST_FIELDS: SendCheckFields = {
  texts: ["prompt"],
  images: ["inputImageUrls"],
}

/** Where a send loop keeps its first verdict, so a later turn of the same send is not checked again. */
export interface RouteSendMemo<T> {
  last?: CheckedRouteSend<T>
}

/** A video request in the shape the check reads: its keyframes' pictures as a list of addresses. */
function videoCheckShape(req: PluginAlternateRouteRequest): Record<string, unknown> {
  return { ...req, keyframeUrls: (req.keyframes ?? []).map((k) => k.url) }
}

/** What the check read of a request: its items, in order. Equal keys, equal checked content. */
function checkedKeyOf(shape: Readonly<Record<string, unknown>>, fields: SendCheckFields): string {
  return JSON.stringify(sendCheckItems(shape, fields).items)
}

interface CheckOf<T extends { prompt: string }> {
  readonly shape: (req: T) => Record<string, unknown>
  readonly fields: SendCheckFields
  /** What the request makes: the texts the check answers are fitted and guarded as that kind's prompts are. */
  readonly kind: "image" | "video"
}

const VIDEO: CheckOf<PluginAlternateRouteRequest> = { shape: videoCheckShape, fields: ROUTE_VIDEO_REQUEST_FIELDS, kind: "video" }
const IMAGE: CheckOf<PluginAlternateImageRequest> = { shape: (req) => req as unknown as Record<string, unknown>, fields: ROUTE_IMAGE_REQUEST_FIELDS, kind: "image" }

/** A route request the content check passed: the request to send. Only {@link CheckedRouteSend.video} and {@link CheckedRouteSend.image} make one. */
export class CheckedRouteSend<T> {
  private constructor(
    /** The request to send: the texts as the check answered them. */
    readonly request: T,
    private readonly checkedKey: string,
    /**
     * The check answered texts other than the request's own. A default send
     * after this one (a fallback, a run that steps aside) must carry them too,
     * or not go at all.
     */
    readonly textsAnswered: boolean,
    /**
     * The mode the check asked about this request ran in (the route's switch
     * and the request hook were on), else null. A default send of it after the
     * route has its texts asked again only where this mode does not cover the
     * default provider's own (`SavedDefaultRequest.checkedIn`).
     */
    readonly checkedIn: ContentCheckActiveMode | null,
  ) {}

  /** Whether a check was asked about this request. */
  get checked(): boolean {
    return this.checkedIn !== null
  }

  /** Checks a video route request once (or takes `memo`'s verdict for the same request). Throws a routed block. */
  static video(memo: RouteSendMemo<PluginAlternateRouteRequest>, req: PluginAlternateRouteRequest, ctx: { jobId: string }): Promise<CheckedRouteSend<PluginAlternateRouteRequest>> {
    return CheckedRouteSend.checked(VIDEO, memo, req, ctx)
  }

  /** Checks an image route request once (or takes `memo`'s verdict for the same request). Throws a routed block. */
  static image(memo: RouteSendMemo<PluginAlternateImageRequest>, req: PluginAlternateImageRequest, ctx: { jobId: string }): Promise<CheckedRouteSend<PluginAlternateImageRequest>> {
    return CheckedRouteSend.checked(IMAGE, memo, req, ctx)
  }

  private static async checked<T extends { prompt: string; jobType: string; model: string }>(
    of: CheckOf<T>,
    memo: RouteSendMemo<T>,
    req: T,
    ctx: { jobId: string },
  ): Promise<CheckedRouteSend<T>> {
    const key = checkedKeyOf(of.shape(req), of.fields)
    const prior = memo.last
    if (prior && prior.checkedKey === key) {
      const prompt = prior.request.prompt
      return new CheckedRouteSend(prompt === req.prompt ? req : { ...req, prompt }, key, prompt !== req.prompt, prior.checkedIn)
    }
    let answered: Record<string, unknown>
    let checkedIn: ContentCheckActiveMode | null
    try {
      const outcome = await checkSupplierSendOutcome("alternate-route", of.shape(req), { check: of.fields }, { jobId: ctx.jobId, jobType: req.jobType, model: req.model, kind: of.kind })
      answered = outcome.request
      checkedIn = outcome.checked ? (outcome.mode ?? "record") : null
    } catch (err) {
      const block = jobBlockOf(err)
      if (!block) throw err
      console.warn(`[content-check] job ${ctx.jobId}: the request to the alternate route was stopped before it was claimed`)
      // The check's own block, or the content guard's on the texts it answered: either ends the routed run where it is.
      throw isContentCheckBlocked(err) ? routedContentCheckBlock(err) : Object.assign(new JobBlockedError(block), { routedFailure: true as const })
    }
    const prompt = typeof answered.prompt === "string" ? answered.prompt : req.prompt
    const sent = new CheckedRouteSend(prompt === req.prompt ? req : { ...req, prompt }, key, prompt !== req.prompt, checkedIn)
    memo.last = sent
    return sent
  }
}

/**
 * The shape a Muse Video 2.0 run follows when its request names none: the
 * declared ratio nearest its start frame's measured size (decided 2026-12-19,
 * as MAGI-2's). One call for the send (`runMuseVideo2`, providers/kie/video.ts)
 * and admission (ee/billing/video-route-admission.ts `measuredRouteRequest`),
 * so the request the route is asked with and the one it is sent carry the same
 * shape.
 *
 * Undefined when the request names a shape (or `auto`), when there is no
 * frame, or when the frame cannot be measured (the 16:9 default then applies;
 * it never fails the run).
 */
import { probeImageSource } from "../../lib/image-source-probe.js"
import { museVideo2FrameAspect, museVideo2NamesShape } from "./muse-video-2.js"

export async function probeMuseVideo2FrameAspect(frameUrl: string | undefined, aspectRatio: string | undefined): Promise<string | undefined> {
  if (!frameUrl || museVideo2NamesShape(aspectRatio)) return undefined
  const size = await probeImageSource(frameUrl).then((probe) => probe.size, () => undefined)
  return museVideo2FrameAspect(size?.width, size?.height)
}

/**
 * The shape a MAGI-2 reference run follows when its request names none: the
 * declared ratio nearest its frame's measured size (decided 2026-11-27). One
 * call for the send (`runMagi2`, providers/kie/video.ts) and admission
 * (ee/billing/video-route-admission.ts `consultRoute`), so the request the
 * route is asked with and the one it is sent carry the same `aspect_ratio`.
 *
 * Undefined when the request names a shape, when there is no frame, or when
 * the frame cannot be measured (the 16:9 default then applies; it never fails
 * the run).
 */
import { probeImageSource } from "../../lib/image-source-probe.js"
import { magi2FrameAspect, magi2NamesShape } from "./magi-2.js"

export async function probeMagi2FrameAspect(frameUrl: string | undefined, aspectRatio: string | undefined): Promise<string | undefined> {
  if (!frameUrl || magi2NamesShape(aspectRatio)) return undefined
  const size = await probeImageSource(frameUrl).then((probe) => probe.size, () => undefined)
  return magi2FrameAspect(size?.width, size?.height)
}

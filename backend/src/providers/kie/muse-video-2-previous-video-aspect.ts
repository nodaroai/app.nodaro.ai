/**
 * The shape a Muse Video 2.0 Extend Video run follows (decided 2026-12-20):
 * the declared ratio nearest its previous video's measured size, as a
 * generation follows its start frame (`muse-video-2-frame-aspect.ts`). The
 * extension is joined onto the source, so it is made at the source's shape;
 * the run names none itself (the recipe's `extend` runs at "adaptive").
 *
 * Undefined when the request names a shape (or `auto`), when there is no
 * previous video, or when it cannot be measured (the 16:9 default then
 * applies; it never fails the run). Its own file, apart from the frame probe,
 * so admission's import of that one never loads ffprobe.
 */
import { probeVideoOverlayBaseSource } from "../video/ffmpeg-utils.js"
import { museVideo2FrameAspect, museVideo2NamesShape } from "./muse-video-2.js"

export async function probeMuseVideo2PreviousVideoAspect(videoUrl: string | undefined, aspectRatio: string | undefined): Promise<string | undefined> {
  if (!videoUrl || museVideo2NamesShape(aspectRatio)) return undefined
  const probe = await probeVideoOverlayBaseSource(videoUrl).catch(() => undefined)
  if (!probe) return undefined
  // The DISPLAY size (a rotation tag already applied), its pixels' own shape counted.
  return museVideo2FrameAspect(probe.width * (probe.sar > 0 ? probe.sar : 1), probe.height)
}

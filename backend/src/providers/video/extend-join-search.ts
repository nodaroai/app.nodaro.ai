/**
 * Where the source's last frame is in an extension's answer, by the smart-cut
 * matcher Combine Videos uses (`getSmartCutMatcher`, the cloud plugin's
 * engine; decided 2026-12-21). `extend-joined-match.ts` reads the answer and
 * places its cut from what this finds.
 *
 * The matcher compares the LAST frames of one clip (`prev`) with the FIRST
 * frames of another (`next`) and names its best pair; it searches each clip's
 * frames less two (its own clamp), with no other limit. So it is given:
 *
 * - **`prev`: the source's ending.** The last second of the tail that was sent
 *   (its last frame is the source's, in the very picture the model was sent),
 *   searched over ONE frame, its last: the answer is searched for that frame.
 * - **`next`: the stretch of the answer to search.** Frames [from, to) of the
 *   answer's picture, cut by frame at its own rate (no rate conversion, so the
 *   matcher's index is the answer's own frame), with two frames more past the
 *   window (`PROXY_MARGIN_FRAMES`, as the stitch's proxies carry) so the
 *   matcher's clamp leaves the whole window searched.
 *
 * Both are made at one small size with the tail's displayed shape
 * ({@link JOIN_PROXY_WIDTH} wide; the matcher scales each to its own compare
 * width and compares them byte for byte, so two shapes would not line up): the
 * tail scaled to it, the answer covered and centre-cropped to it, as the
 * stitch fits an extension to its source. Every proxy decodes a picture of
 * the source's size or the model's, so each encode is admitted at the launch
 * the tail's cut reserves.
 *
 * No matcher registered (non-cloud editions, a plugin that lags): no search
 * (`sourceEndingSearch` is undefined), no proxy, no ffmpeg run.
 */
import { join } from "node:path"
import { getSmartCutMatcher } from "./smart-cut.js"
import { probeVideoOverlayBase, runFfmpeg, type FfmpegLaunchOptions } from "./ffmpeg-utils.js"
import { PROXY_MARGIN_FRAMES, stitchProxyArgs } from "./extend-stitch-args.js"
import type { FrameWindow, PlaceMatch, SourceEndingSearch } from "./extend-joined-match.js"

/** The proxies' width (their height keeps the tail's displayed shape): more than the matcher compares at, so its own downscale decides. */
export const JOIN_PROXY_WIDTH = 384

/** A size of even sides. */
export interface ProxySize {
  readonly width: number
  readonly height: number
}

/** The proxies' size for a tail that plays at `displayWidth` × `height` (pure): {@link JOIN_PROXY_WIDTH} wide, its height to its shape, both even. */
export function joinProxySize(displayWidth: number, height: number): ProxySize {
  const h = Math.max(2, 2 * Math.round((JOIN_PROXY_WIDTH * height) / displayWidth / 2))
  return { width: JOIN_PROXY_WIDTH, height: h }
}

/** The tail's last second at the proxies' size, square pixels: the matcher reads its last frame (pure). */
export function endingProxyArgs(tailPath: string, size: ProxySize, output: string): string[] {
  const args = stitchProxyArgs(tailPath, `scale=${size.width}:${size.height},setsar=1`, output)
  return ["-y", "-sseof", "-1", ...args.slice(1)]
}

/** Frames [from, to) of the answer's picture by frame, at its own rate, covered and centre-cropped to the proxies' size (pure). */
export function answerProxyArgs(answerPath: string, from: number, to: number, size: ProxySize, output: string): string[] {
  const { width: w, height: h } = size
  const span = `trim=${from > 0 ? `start_frame=${from}:` : ""}end_frame=${to},setpts=PTS-STARTPTS`
  return stitchProxyArgs(answerPath, `${span},scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1`, output)
}

/** The matcher's best pair, as the answer's frame it matched (a window of `prev` one frame: its trim from the end is 0). */
export function placeOf(window: FrameWindow, trimStartFrames: number, psnr: number, matched: boolean): PlaceMatch {
  return { matched, psnrDb: psnr, frame: window.from + Math.max(0, trimStartFrames - 1) }
}

/**
 * A search of the answer at `answerPath` (local) for the last frame of the
 * tail that was sent (`tailPath`, local), its proxies written into `workDir`
 * (the caller removes it), each ffmpeg run admitted at `launch`. Undefined when
 * no matcher is registered. The tail's proxy is made once, at the first search.
 */
export function sourceEndingSearch(args: {
  tailPath: string
  answerPath: string
  workDir: string
  launch?: FfmpegLaunchOptions
}): SourceEndingSearch | undefined {
  const matcher = getSmartCutMatcher()
  if (!matcher) return undefined
  const { tailPath, answerPath, workDir, launch } = args
  let ending: Promise<{ path: string; size: ProxySize }> | undefined
  const endingProxy = (): Promise<{ path: string; size: ProxySize }> => (ending ??= (async () => {
    const seen = await probeVideoOverlayBase(tailPath)
    const size = joinProxySize(seen.width * (seen.sar > 0 ? seen.sar : 1), seen.height)
    const path = join(workDir, "join-search-ending.mp4")
    await runFfmpeg(endingProxyArgs(tailPath, size, path), undefined, launch)
    return { path, size }
  })())
  let searches = 0
  return {
    async find(window: FrameWindow): Promise<PlaceMatch> {
      const { path: prev, size } = await endingProxy()
      const next = join(workDir, `join-search-${searches++}.mp4`)
      await runFfmpeg(answerProxyArgs(answerPath, window.from, window.to + PROXY_MARGIN_FRAMES, size, next), undefined, launch)
      const best = await matcher(prev, next, 1, window.to - window.from, "best-pair")
      return placeOf(window, best.trimStartFrames, best.psnr, best.matched)
    },
  }
}

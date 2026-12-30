import { videoDefaultResolution } from "@nodaro/shared/models"
import { seedance2RefVideoChargedHoldQuote } from "../billing/seedance2-ref-video-quote.js"

/**
 * The credits a shot made from an earlier shot's clip (`shot-continuation.ts`)
 * holds, and is estimated at. The clip is a reference video, whose seconds are
 * billed with the shot's own, so this is what any run with that clip as its
 * reference holds (`seedance2RefVideoChargedHoldQuote`, the reservation's own
 * rule): no price, and no limit, of its own.
 *
 * `durationSec` is the length the shot is asked for; `clipSec` that of the
 * clip it goes on from, NaN when it cannot be measured (counted as the longest
 * the model takes). The settlement charges what was delivered and returns the
 * rest.
 */
export async function continuedShotCredits(args: { videoModel: string; durationSec: number; clipSec: number }): Promise<number> {
  const { hold } = await seedance2RefVideoChargedHoldQuote({
    provider: args.videoModel,
    // A film names no resolution, so the shot renders at the model's default.
    resolution: videoDefaultResolution(args.videoModel),
    duration: args.durationSec,
    durationsSec: [args.clipSec],
  })
  return hold
}

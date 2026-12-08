import { VIDEO_REF_VIDEO_DURATION_LIMITS } from "@nodaro/shared/models"

/**
 * The seconds a reference-video run of a model that bills on its own
 * per-second row (`billsReferenceVideoOnOutputLadder`: Wan 3.0 and Prime)
 * is billed for: the output seconds PLUS the reference clips' total seconds,
 * rounded UP to a whole second (a 5 s output with a 3.2 s clip bills 9 s),
 * never more than the provider's input + output cap
 * (`VIDEO_REF_VIDEO_DURATION_LIMITS[provider].maxWithOutputSec`, 30 s), past
 * which the provider refuses the run and bills nothing. The cap only bites
 * on a clip that could not be measured, counted at its worst case.
 *
 * Core and pure, so the charge (ee `billedRefVideoSeconds`, and the default
 * send's charge in `ee/billing/default-send-charge.ts`) and the send's cost
 * (`wan3SendCostUsd` in `providers/kie/default-send-cost.ts`: the recorded
 * provider cost and the default send's check) read ONE rule.
 */
export function refVideoLadderBilledSec(provider: string, outputSec: number, inputSec: number): number {
  // The tiny epsilon keeps a float sum (5 + 3.0000000001) from adding a second.
  const seconds = Math.ceil(outputSec + inputSec - 1e-9)
  const cap = VIDEO_REF_VIDEO_DURATION_LIMITS[provider]?.maxWithOutputSec
  return cap === undefined ? seconds : Math.min(seconds, cap)
}

/**
 * The model and length a video node's own run sends: the ones the node shows
 * and is priced at. Both the run (`execute-node.ts`) and the question the
 * server prices it by (`seedance-ref-quote.ts`) name them here, so the price
 * asked for is the price of the clip that runs.
 *
 * The default model's pair for a node that stores no model; a stored length as
 * the seconds the run renders (`videoRunLength`), as a workflow run makes of
 * it, so one stored as text ("10") or longer than any model renders starts too.
 * With none stored, none is sent: the server takes the model's own default.
 */
import { applyDefaultVideoSelection } from "@nodaro/shared/models"
import { videoRunLength, type VideoQuoteLane, type VideoRunSettings } from "@nodaro/render-rules"

export function videoSelectionSent(
  lane: VideoQuoteLane,
  data: VideoRunSettings & { readonly provider?: string | null },
): { provider: string; duration: number | undefined } {
  const { provider, duration } = applyDefaultVideoSelection({ provider: data.provider, duration: data.duration })
  return { provider, duration: duration == null ? undefined : videoRunLength(provider, lane, { ...data, duration }) }
}

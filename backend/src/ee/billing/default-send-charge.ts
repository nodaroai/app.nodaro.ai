// @registry-enumerates prices the one credit id it builds from a send via getModelCreditCostFromDB — a credit id, not a node type, so not a @registry-lookup
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { isWan3Provider } from "@nodaro/shared/models"
import { getModelCreditBaseCost, getModelCreditCostFromDB } from "./credits.js"
import { applyServiceMarkup } from "./service-margin.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { refVideoLadderBilledSec } from "../../lib/ref-video-ladder-seconds.js"
import { sendOutputSec, wan3ReferenceSec, type DefaultSendFacts } from "../../providers/kie/default-send-cost.js"

/**
 * What a customer is charged for ONE default send of a routable video model,
 * from the request body about to be sent: the price id the existing builder
 * makes from the send's own settings (`videoGenerationCreditId`: length,
 * resolution, the draft rule, sound), and that id's charged price through the
 * very lookup a reservation charges at (`getModelCreditCostFromDB`: the
 * deployment's price row, else the static one, marked up and rounded up). An
 * Auto run (length 0 or below) is priced at the model's longest length, as its
 * order is.
 *
 * A Wan 3.0 send with reference clips is charged for their seconds too, as its
 * run is held: the row of `ceil(output + clips)` seconds (at most 30), each
 * clip at its measured length (`facts`) and a clip not measured at the most
 * the model takes (`wan3ReferenceSec`, the hold's own rule), marked up at the
 * send's own price id.
 *
 * Null when the id cannot be built with confidence from the body: a run with a
 * reference video on a model whose reference runs price on rows of their own
 * (every routable model but Wan 3.0, whose rows have no reference dimension),
 * or one whose length is not known. The default send's cost check
 * (lib/default-run-gate.ts) is then not made for it.
 */
export async function defaultSendChargedCredits(
  provider: string,
  body: Readonly<Record<string, unknown>>,
  /** What the runner knows beside the body: the measured reference clips a Wan 3.0 send is charged for. */
  facts: DefaultSendFacts = {},
): Promise<{ readonly priceId: string; readonly chargedCredits: number } | null> {
  const priceId = defaultSendPriceId(provider, body)
  if (priceId === null) return null
  const rowId = defaultSendChargeRowId(provider, body, facts)
  if (rowId === null) return null
  if (rowId === priceId) {
    const priced = await getModelCreditCostFromDB(priceId)
    return { priceId, chargedCredits: priced.creditCost }
  }
  // A Wan 3.0 send with reference clips is charged as its run is held: the
  // stored row of ceil(output + clips) seconds, marked up once at the run's
  // own price id (the routes' `computeCredits`, `pricedWithStoredRows`).
  const base = (await getModelCreditBaseCost(rowId)).creditCost
  return { priceId, chargedCredits: applyServiceMarkup(base, await getAppSettings(), priceId) }
}

/**
 * The row a default send's charge reads its BASE credits from: its own price
 * id ({@link defaultSendPriceId}), except a Wan 3.0 send with reference clips,
 * which is charged at the row of `ceil(output + clips)` seconds (the run's own
 * rule, `refVideoLadderBilledSec`, at most 30; a clip not measured at the most
 * the model takes, as the run is held). Null when the price id cannot be
 * built. Pure.
 */
export function defaultSendChargeRowId(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts = {}): string | null {
  const priceId = defaultSendPriceId(provider, body)
  if (priceId === null) return null
  const rowId = wan3ReferenceRowId(provider, body, facts)
  return rowId === undefined ? priceId : rowId
}

/**
 * The row a Wan 3.0 send with reference clips is charged at (the run's own
 * rule, `refVideoLadderBilledSec`: output + the clips' seconds by
 * `wan3ReferenceSec` — measured, else the most the model takes — rounded up,
 * at most 30); undefined for every other send (its own price id is its price);
 * null when the output's length is not known.
 */
function wan3ReferenceRowId(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts): string | null | undefined {
  if (!isWan3Provider(provider)) return undefined
  const refSec = wan3ReferenceSec(provider, body, facts)
  if (refSec === 0) return undefined
  const outputSec = sendOutputSec(provider, body)
  if (outputSec === undefined) return null
  const resolution = typeof body.resolution === "string" && body.resolution !== "" ? body.resolution : undefined
  return videoGenerationCreditId({ provider, duration: refVideoLadderBilledSec(provider, outputSec, refSec), resolution, hasVideoRef: true })
}

/** The price id of a default send, built from its body (see {@link defaultSendChargedCredits}); null when it cannot be. Pure. */
export function defaultSendPriceId(provider: string, body: Readonly<Record<string, unknown>>): string | null {
  const hasVideoRef = Array.isArray(body.reference_video_urls) && body.reference_video_urls.length > 0
  if (hasVideoRef && !isWan3Provider(provider)) return null
  const duration = sendOutputSec(provider, body)
  if (duration === undefined) return null
  const resolution = typeof body.resolution === "string" && body.resolution !== "" ? body.resolution : undefined
  const sound = typeof body.generate_audio === "boolean" ? body.generate_audio : typeof body.audio === "boolean" ? body.audio : undefined
  return videoGenerationCreditId({
    provider,
    duration,
    resolution,
    draft: body.draft === true,
    hasVideoRef,
    nodeType: typeof body.first_frame_url === "string" ? "image-to-video" : "text-to-video",
    ...(sound !== undefined ? { generateAudio: sound } : {}),
  })
}

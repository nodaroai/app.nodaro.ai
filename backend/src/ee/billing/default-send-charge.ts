// @registry-enumerates prices the one credit id it builds from a send via getModelCreditCostFromDB — a credit id, not a node type, so not a @registry-lookup
import { referenceVideoInputPartCreditId, videoGenerationCreditId, videoHdrAddonCreditId } from "@nodaro/shared/credits"
import { billsReferenceVideoInputPart, isMinimaxH3Provider, billsReferenceVideoOnOutputLadder } from "@nodaro/shared/models"
import { getModelCreditBaseCost, getModelCreditCostFromDB } from "./credits.js"
import { minimaxH3BaseCreditsFromDurations } from "./minimax-h3-credits.js"
import { applyServiceMarkup } from "./service-margin.js"
import { getAppSettings } from "../../lib/app-settings.js"
import { refVideoInputPartBilledSec, refVideoLadderBilledSec } from "../../lib/ref-video-ladder-seconds.js"
import { heldReferenceSec, minimaxH3ExtraImages, sendOutputSec, wan3ReferenceSec, type DefaultSendFacts } from "../../providers/kie/default-send-cost.js"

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
 * (every routable model but Wan 3.0, MiniMax H3 and HappyWan, whose rows have
 * no reference dimension: a MiniMax H3 send with references is charged as its
 * run is held, by `minimaxH3ReferenceBase`, a HappyWan one with its input
 * part's row beside its own, by `referenceInputPartRowId`),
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
  // An HDR send (HappyWan Prime at 4K) is charged its add-on row beside the
  // clip's, on the output seconds, marked up once with it as its run is held
  // (`withVideoHdrAddon`).
  const hdrRowId = defaultSendHdrAddonRowId(provider, body)
  if (hdrRowId !== undefined) {
    const partId = referenceInputPartRowId(provider, body, facts)
    const rows = await Promise.all([priceId, hdrRowId, ...(partId !== undefined ? [partId] : [])].map((id) => getModelCreditBaseCost(id)))
    return { priceId, chargedCredits: applyServiceMarkup(rows.reduce((sum, r) => sum + r.creditCost, 0), await getAppSettings(), priceId) }
  }
  // A MiniMax H3 send with references is charged as its run is held: its size's
  // per-second base × output + clips (a clip not measured at the most it can be),
  // plus each image past the free ones, marked up once at the send's own price id.
  const h3Base = minimaxH3ReferenceBase(provider, body, facts)
  if (h3Base !== undefined) return { priceId, chargedCredits: applyServiceMarkup(h3Base, await getAppSettings(), priceId) }
  // A HappyWan send with reference clips is charged as its run is held: its
  // own row plus the input part's row of the clips' seconds (a clip not
  // measured at the most it can be), marked up once at the send's own price id.
  const partRowId = referenceInputPartRowId(provider, body, facts)
  if (partRowId !== undefined) {
    const [output, input] = await Promise.all([getModelCreditBaseCost(priceId), getModelCreditBaseCost(partRowId)])
    return { priceId, chargedCredits: applyServiceMarkup(output.creditCost + input.creditCost, await getAppSettings(), priceId) }
  }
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
  const rowId = ladderReferenceRowId(provider, body, facts)
  return rowId === undefined ? priceId : rowId
}

/**
 * The row a Wan 3.0 send with reference clips is charged at (the run's own
 * rule, `refVideoLadderBilledSec`: output + the clips' seconds by
 * `wan3ReferenceSec` — measured, else the most the model takes — rounded up,
 * at most 30); undefined for every other send (its own price id is its price);
 * null when the output's length is not known.
 */
function ladderReferenceRowId(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts): string | null | undefined {
  if (!billsReferenceVideoOnOutputLadder(provider)) return undefined
  const refSec = wan3ReferenceSec(provider, body, facts)
  if (refSec === 0) return undefined
  const outputSec = sendOutputSec(provider, body)
  if (outputSec === undefined) return null
  const size = provider === "pixverse-v7" ? body.quality ?? body.resolution : body.resolution
  const resolution = typeof size === "string" && size !== "" ? size : undefined
  return videoGenerationCreditId({ provider, duration: refVideoLadderBilledSec(provider, outputSec, refSec), resolution, hasVideoRef: true })
}

/**
 * The input part's row a HappyWan send with reference clips is charged at
 * beside its own price id (the run's own rule, `refVideoInputPartBilledSec`:
 * the clips' seconds by `heldReferenceSec` — measured, else the most the model
 * takes — rounded up, at most 45); undefined for every other send. Pure.
 */
export function referenceInputPartRowId(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts = {}): string | undefined {
  if (!billsReferenceVideoInputPart(provider)) return undefined
  const refSec = heldReferenceSec(provider, body, facts)
  if (refSec === 0) return undefined
  const resolution = typeof body.resolution === "string" && body.resolution !== "" ? body.resolution : undefined
  return referenceVideoInputPartCreditId(provider, refVideoInputPartBilledSec(provider, refSec), resolution)
}

/**
 * The BASE credits a MiniMax H3 send with references is held at (the run's own
 * rule, `minimaxH3BaseCreditsFromDurations`: each clip at its measured length,
 * one not measured at the most it can be, and each image past the free ones);
 * undefined for every other send, a MiniMax H3 one without reference clips or
 * extra images included (its own price id is its price). Pure.
 */
export function minimaxH3ReferenceBase(provider: string, body: Readonly<Record<string, unknown>>, facts: DefaultSendFacts = {}): number | undefined {
  if (!isMinimaxH3Provider(provider)) return undefined
  const clips = Array.isArray(body.reference_video_urls) ? body.reference_video_urls.length : 0
  const images = Array.isArray(body.reference_image_urls) ? body.reference_image_urls.length : 0
  if (clips === 0 && minimaxH3ExtraImages(body) === 0) return undefined
  const outputSec = sendOutputSec(provider, body)
  if (outputSec === undefined) return undefined
  const measured = facts.referenceVideoSec?.length === clips ? facts.referenceVideoSec : undefined
  return minimaxH3BaseCreditsFromDurations({
    outputDurationSec: outputSec,
    // A clip not measured is NaN, which the hold's rule counts at its worst case.
    durationsSec: Array.from({ length: clips }, (_, i) => measured?.[i] ?? Number.NaN),
    referenceImageCount: images,
    resolution: typeof body.resolution === "string" ? body.resolution : undefined,
  })
}

/**
 * The HDR add-on row a default send is charged beside its own price id
 * (`videoHdrAddonCreditId`: a model with HDR, a send that says
 * `dynamic_range: "hdr"`, at a size HDR renders at), on the send's output
 * seconds; undefined for every other send. Pure.
 */
export function defaultSendHdrAddonRowId(provider: string, body: Readonly<Record<string, unknown>>): string | undefined {
  const outputSec = sendOutputSec(provider, body)
  if (outputSec === undefined) return undefined
  const resolution = typeof body.resolution === "string" && body.resolution !== "" ? body.resolution : undefined
  return videoHdrAddonCreditId(provider, outputSec, resolution, body.dynamic_range)
}

/** The price id of a default send, built from its body (see {@link defaultSendChargedCredits}); null when it cannot be. Pure. */
export function defaultSendPriceId(provider: string, body: Readonly<Record<string, unknown>>): string | null {
  const hasVideoRef = Array.isArray(body.reference_video_urls) && body.reference_video_urls.length > 0
  // Wan 3.0, MiniMax H3 and HappyWan price a reference run on the send's own id (their charge adds the clips' seconds).
  if (hasVideoRef && !billsReferenceVideoOnOutputLadder(provider) && !isMinimaxH3Provider(provider) && !billsReferenceVideoInputPart(provider)) return null
  const duration = sendOutputSec(provider, body)
  if (duration === undefined) return null
  const size = provider === "pixverse-v7" ? body.quality ?? body.resolution : body.resolution
  const resolution = typeof size === "string" && size !== "" ? size : undefined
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

// @registry-enumerates prices the one credit id it builds from a send via getModelCreditCostFromDB — a credit id, not a node type, so not a @registry-lookup
import { videoGenerationCreditId } from "@nodaro/shared/credits"
import { isWan3Provider } from "@nodaro/shared/models"
import { getModelCreditCostFromDB } from "./credits.js"
import { sendOutputSec } from "../../providers/kie/default-send-cost.js"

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
 * Null when the id cannot be built with confidence from the body: a run with a
 * reference video on a model whose reference runs price on rows of their own
 * (every routable model but Wan 3.0, whose rows have no reference dimension),
 * or one whose length is not known. The default send's cost check
 * (lib/default-run-gate.ts) is then not made for it.
 */
export async function defaultSendChargedCredits(
  provider: string,
  body: Readonly<Record<string, unknown>>,
): Promise<{ readonly priceId: string; readonly chargedCredits: number } | null> {
  const priceId = defaultSendPriceId(provider, body)
  if (priceId === null) return null
  const priced = await getModelCreditCostFromDB(priceId)
  return { priceId, chargedCredits: priced.creditCost }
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

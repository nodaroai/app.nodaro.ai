/**
 * What a run that names no setting is charged: the price the pricing page
 * states for a model's default request. A bare id is not always what such a
 * run is charged under: a video model's run is priced at the length and size
 * it renders when none is named (a HappyHorse clip at `happyhorse:5s:720p`), a
 * text-to-video run of some models at an id of its own (`wan-t2v`), and an
 * image model's at the size and input images its run sends. So the page asks
 * the funnels each run is priced through, never the bare id's own row
 * (decided on 6 December 2026).
 *
 * A video request that names no setting is priced twice over: an editor node
 * fills the size its menu shows (`videoGenerationCreditId`), while a request
 * through the API, the SDK or MCP is priced by the route's own normalization
 * (`resolveVideoRequestNorm`), which can land on a dearer size (Seedance 2 and
 * 2.5: 480p in the editor, 720p through the API). The page states the dearer,
 * so no request that names no setting is ever charged more than it says.
 */
import { buildVideoCreditModelIdentifier, resolveImageGenCreditIdentifier, videoGenerationCreditId } from "@nodaro/shared/credits"
import type { ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import type { PricingPageStartsFrom } from "@nodaro/shared/pricing-page"
import { resolveVideoRequestNorm } from "../../../lib/video-request-norm.js"

type Entry = Pick<ModelCatalogEntry, "id" | "kind" | "modes">

/** What one way of running a request that names no setting is charged: from text or from an image (none for a model that is neither). */
export interface NoSettingsCharge {
  readonly from?: PricingPageStartsFrom
  readonly priceId: string
  /** Null: it cannot be priced right now. */
  readonly credits: number | null
}

type VideoNodeType = "text-to-video" | "image-to-video"

/**
 * The ids a video run of `nodeType` that names no setting may be charged
 * under: an editor node's (the size its menu shows filled in) and a route's
 * (the request as the API, the SDK and MCP send it: nothing but the model).
 */
function videoIdsOf(provider: string, nodeType: VideoNodeType): readonly string[] {
  const norm = resolveVideoRequestNorm({ provider })
  const route = buildVideoCreditModelIdentifier(provider, norm.duration, { sound: undefined, generateAudio: undefined }, nodeType, undefined, norm.resolution, false)
  return [...new Set([videoGenerationCreditId({ provider, nodeType }), route])]
}

/** The dearest of `ids`, priced; null credits where one of them cannot be priced. */
function dearest(ids: readonly string[], chargedOf: (priceId: string) => number | null): { readonly priceId: string; readonly credits: number | null } {
  const priced = ids.map((priceId) => ({ priceId, credits: chargedOf(priceId) }))
  if (priced.some((p) => p.credits === null)) return { priceId: ids[0]!, credits: null }
  return priced.reduce((a, b) => ((b.credits as number) > (a.credits as number) ? b : a))
}

/**
 * What a run of `entry` that names no setting is charged, one charge per way
 * it runs: a video model's from text and from an image (each its modes have),
 * each the dearer of an editor run and an API request; an image model's as
 * Generate Image prices it with no input image (`resolveImageGenCreditIdentifier`),
 * or as an edit with its one source image on a model that only edits; any
 * other model's its bare id.
 */
export function noSettingsCharges(entry: Entry, chargedOf: (priceId: string) => number | null): readonly NoSettingsCharge[] {
  if (entry.kind === "video") {
    const ways: Array<[PricingPageStartsFrom, VideoNodeType]> = [
      ...(entry.modes.includes("t2v") ? [["text", "text-to-video"] as [PricingPageStartsFrom, VideoNodeType]] : []),
      ...(entry.modes.includes("i2v") || !entry.modes.includes("t2v") ? [["image", "image-to-video"] as [PricingPageStartsFrom, VideoNodeType]] : []),
    ]
    return ways.map(([from, nodeType]) => ({ from, ...dearest(videoIdsOf(entry.id, nodeType), chargedOf) }))
  }
  if (entry.kind === "image") {
    const fromText = entry.modes.includes("t2i")
    const priceId = resolveImageGenCreditIdentifier({ provider: entry.id, refCount: fromText ? 0 : 1 })
    return [{ from: fromText ? "text" : "image", priceId, credits: chargedOf(priceId) }]
  }
  return [{ priceId: entry.id, credits: chargedOf(entry.id) }]
}

/**
 * The charge the page states for a request of `entry` that names no setting
 * where it states one figure (a card, Admin -> Pricing page): the dearest of
 * its ways of running, so a customer is never charged more than the page says.
 * Null credits where one of them cannot be priced right now.
 */
export function noSettingsCharge(entry: Entry, chargedOf: (priceId: string) => number | null): NoSettingsCharge {
  const charges = noSettingsCharges(entry, chargedOf)
  if (charges.some((c) => c.credits === null)) return { priceId: charges[0]?.priceId ?? entry.id, credits: null }
  return charges.reduce((a, b) => ((b.credits as number) > (a.credits as number) ? b : a))
}

/**
 * Whether the full table states `entry`'s request that names no setting once
 * per way of running: where they are charged differently (a run from text
 * dearer than one from an image).
 */
export function noSettingsSplit(charges: readonly NoSettingsCharge[]): boolean {
  return charges.length > 1 && charges.every((c) => c.credits !== null) && new Set(charges.map((c) => c.credits)).size > 1
}

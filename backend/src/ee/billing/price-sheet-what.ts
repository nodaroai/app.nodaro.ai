/**
 * What a price id prices, as the admin price sheet names it beside the id
 * (`PriceSheetRow.what`): the model of the catalog the id belongs to, by its
 * name, and the request the id's own parts state (seconds, size, level, with
 * a reference or with sound) with what one price buys.
 *
 * The model is the catalog entry whose id is the longest one the price id is
 * its own (`isOwnPriceId`: the id itself, or the id followed by its parts), so
 * of two models where one id goes on from the other's, the one that fits more
 * of the price id is the model. The request is read by the pricing page's own
 * reader (pricing-page/setting.ts), so the two screens never read one id two
 * ways: a part that reader does not know leaves `clean` false.
 *
 * Data only: nothing here prices, saves or refuses anything.
 */
import { MODEL_CATALOG, type ModelCatalogEntry } from "@nodaro/shared/model-catalog"
import type { PluginPriceSheetWhat } from "../../lib/private-plugins/types.js"
import { kindOf, readRequest } from "./pricing-page/setting.js"

/** What a price id prices; the type a plugin reads it as (the contract's, so the two cannot differ). */
export type PriceSheetWhat = PluginPriceSheetWhat

/** What the reader needs of a catalog entry. */
type Entry = Pick<ModelCatalogEntry, "id" | "kind" | "modes" | "label" | "defaultDuration" | "defaultResolution">

/**
 * A reader of price ids over `catalog`: what `priceId` prices, or null for an
 * id of no model in it.
 */
export function priceWhatReader(catalog: ReadonlyArray<Entry>): (priceId: string) => PriceSheetWhat | null {
  const byId = new Map(catalog.map((entry) => [entry.id, entry]))
  /** The entry with the longest id that is `priceId` or its head before a ":" (every id `isOwnPriceId` holds for, longest first). */
  const modelOf = (priceId: string): Entry | undefined => {
    for (let end = priceId.length; end > 0; end = priceId.lastIndexOf(":", end - 1)) {
      const entry = byId.get(priceId.slice(0, end))
      if (entry) return entry
    }
    return undefined
  }
  return (priceId) => {
    const entry = modelOf(priceId)
    if (!entry) return null
    const { setting, unit, clean } = readRequest(entry, priceId)
    return {
      modelId: entry.id,
      modelName: entry.label,
      kind: kindOf(entry),
      seconds: setting.seconds,
      resolution: setting.resolution,
      quality: setting.quality,
      withReference: setting.withReference,
      withAudio: setting.withAudio,
      unit,
      clean,
    }
  }
}

let ownCatalog: ((priceId: string) => PriceSheetWhat | null) | undefined

/** What `priceId` prices in the platform's own catalog (every model of it, the ones no picker offers too: each has a price an admin sees). */
export function priceSheetWhatOf(priceId: string): PriceSheetWhat | null {
  ownCatalog ??= priceWhatReader(Object.values(MODEL_CATALOG))
  return ownCatalog(priceId)
}

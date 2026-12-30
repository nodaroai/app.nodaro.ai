import { WAN_VIDEOEDIT_MAX_SEC, WAN_VIDEOEDIT_MIN_SEC, wanVideoEditCreditId } from "@nodaro/shared/credits"
import { canonicalVideoProvider } from "@nodaro/shared/models"

/** A whole run of Wan 2.7 VideoEdit named by a four-second row and its units, as it was quoted before each second had a row. */
const WAN_EDIT_RATE_QUOTE = /^wan-videoedit:(720p|1080p):per-4s:(\d+(?:\.\d+)?)u$/

/** The row of the seconds a {@link WAN_EDIT_RATE_QUOTE} names; undefined for any other id, or a length no run has. */
function wanEditRateQuoteAsSeconds(identifier: string): string | undefined {
  const [, resolution, units] = WAN_EDIT_RATE_QUOTE.exec(identifier) ?? []
  const seconds = Number(units) * 4
  if (!Number.isInteger(seconds) || seconds < WAN_VIDEOEDIT_MIN_SEC || seconds > WAN_VIDEOEDIT_MAX_SEC) return undefined
  return wanVideoEditCreditId(seconds, resolution)
}

/**
 * The id `identifier` is priced as: an id naming a retired video model
 * (`RETIRED_VIDEO_PROVIDERS`, its first `:` segment) spelled with the model it
 * runs as — `seedance-2-extend:8s:720p` is `seedance-2-5-extend:8s:720p` —, a
 * whole run of Wan 2.7 VideoEdit in its earlier spelling as the row of its
 * seconds — `wan-videoedit:1080p:per-4s:1.5u` is `wan-videoedit:6s:1080p` —
 * and every other id as it is. A retired model runs as that model, so every
 * price read (the single lookup and the batch table, `ee/billing/credits.ts`)
 * and every markup (the margin lookup, `ee/billing/service-margin.ts`) reads
 * the id it runs as: a quote, a reservation and a settle that name the old
 * spelling agree with each other and with the model it runs as, and a stale
 * row or margin left under the old spelling is never read.
 */
export function pricedAsId(identifier: string): string {
  const edit = identifier.startsWith("wan-videoedit:") ? wanEditRateQuoteAsSeconds(identifier) : undefined
  if (edit) return edit
  const colon = identifier.indexOf(":")
  const model = colon === -1 ? identifier : identifier.slice(0, colon)
  const runsAs = canonicalVideoProvider(model)
  return runsAs === model ? identifier : `${runsAs}${identifier.slice(model.length)}`
}

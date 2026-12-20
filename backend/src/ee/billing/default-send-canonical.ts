// @registry-enumerates walks the price ids its own canonical sends build (via defaultSendPriceId) — credit ids, not node types, so not a @registry-lookup
import { DEFAULT_SEND_COST } from "../../providers/kie/default-send-cost.js"
import { defaultSendPriceId } from "./default-send-charge.js"

/**
 * The CANONICAL default sends of every model whose default send's cost is told
 * (providers/kie/default-send-cost.ts): each length and resolution its price
 * rows are built for, a draft where the model has one, and an Auto length. The
 * one list both the price-row check (`__tests__/default-send-cover-scope.test.ts`)
 * walks and {@link canonicalSendOf} reads a price id back from, so there is one
 * decoder: a price id names the send whose own body builds it
 * (`defaultSendPriceId`), never a second parse of the id.
 */
export interface CanonicalSend {
  readonly provider: string
  readonly body: Readonly<Record<string, unknown>>
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

export const CANONICAL_DEFAULT_SENDS: readonly CanonicalSend[] = Object.freeze([
  ...["wan-3", "wan-3-prime"].flatMap((provider) => [
    ...range(2, 30).flatMap((duration) => ["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration, resolution } }))),
    ...["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration: -1, resolution } })),
  ]),
  // HappyWan and Prime: 2-45 s at the three sizes, and an Auto length (priced at 45 s).
  ...["happywan", "happywan-prime"].flatMap((provider) => [
    ...range(2, 45).flatMap((duration) => ["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration, resolution } }))),
    ...["480P", "720P", "1080P"].map((resolution) => ({ provider, body: { prompt: "p", duration: -1, resolution } })),
  ]),
  // Prime at 4K (decided 2026-12-19), which says its range on every send: 2-45 s and Auto, SDR
  // (an HDR send prices on the same row, its add-on beside it: `defaultSendHdrAddonRowId`).
  ...[...range(2, 45), -1].map((duration) => ({ provider: "happywan-prime", body: { prompt: "p", duration, resolution: "4K", dynamic_range: "sdr" } })),
  ...[...range(4, 30), -1].flatMap((duration) => [
    ...["480p", "720p", "1080p", "4k"].map((resolution) => ({ provider: "seedance-2-5", body: { prompt: "p", duration, resolution } })),
    { provider: "seedance-2-5", body: { prompt: "p", duration, resolution: "480p", draft: true } },
    ...["480p", "720p"].map((resolution) => ({ provider: "seedance-2-5-flash", body: { prompt: "p", duration, resolution } })),
  ]),
  // PixVerse sends the output size as quality. Longer rows include Fusion input seconds.
  ...range(3, 60).flatMap((duration) => ["480p", "720p", "1080p", "2k"].map((quality) => ({ provider: "pixverse-v7", body: { prompt: "p", duration, quality } }))),
  // Kling drafts and silent runs require an alternate route.
  ...range(3, 45).flatMap((duration) => ["480p", "1080p"].map((resolution) => ({ provider: "kling-4-5-preview", body: { prompt: "p", duration, resolution } }))),
  // MiniMax H3: 4-15 s at 2K and 768P (the sizes its adapter sends); it takes no Auto length.
  ...range(4, 15).flatMap((duration) => ["2K", "768P"].map((resolution) => ({ provider: "minimax-h3", body: { prompt: "p", duration, resolution } }))),
  // Muse Video 2.0: 4-30 s at 720p (its only size), and an Auto length (priced at 30 s).
  ...[...range(4, 30), -1].map((duration) => ({ provider: "muse-video-2", body: { prompt: "p", duration, resolution: "720p" } })),
])

let byPriceId: ReadonlyMap<string, CanonicalSend> | null = null

/** The price id → its canonical send (the first send that builds it: a plain run before a draft or an Auto length). */
function sendsByPriceId(): ReadonlyMap<string, CanonicalSend> {
  if (byPriceId) return byPriceId
  const map = new Map<string, CanonicalSend>()
  for (const send of CANONICAL_DEFAULT_SENDS) {
    if (!Object.hasOwn(DEFAULT_SEND_COST, send.provider)) continue
    const id = defaultSendPriceId(send.provider, send.body)
    if (id !== null && !map.has(id)) map.set(id, send)
  }
  byPriceId = map
  return map
}

/** The canonical send a price id prices, or null when no canonical send builds it (it cannot be read back with confidence). */
export function canonicalSendOf(priceId: string): CanonicalSend | null {
  return sendsByPriceId().get(priceId) ?? null
}

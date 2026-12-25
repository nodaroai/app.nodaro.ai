import { canonicalVideoProvider, retiredVeoExtendTierOf, veoExtendTier } from "@nodaro/shared/models"
import { isVeoExtendNode } from "@/lib/retired-choices"

/**
 * A node saved with a retired video model (`RETIRED_VIDEO_PROVIDERS`, e.g.
 * Seedance 1.5 → Seedance 2 Mini) loads carrying the model it now runs as, so
 * its picker, its quoted price and its run all name one model. The server
 * makes the same rewrite on every run and request; this is the editor's copy
 * of the stored value. Idempotent; unchanged nodes pass through by reference.
 *
 * It spreads the node's data, so what the node remembers of the retired model
 * (`__retiredChoices`, written before it by `rememberRetiredChoices` in the
 * workflow store's load) is left as it is; it neither reads nor needs it.
 */
export function migrateRetiredVideoProviders<T extends { readonly data?: unknown }>(nodes: ReadonlyArray<T>): T[] {
  return nodes.map((node) => {
    const data = node.data as Record<string, unknown> | undefined
    const provider = data?.provider
    const runsAs = canonicalVideoProvider(provider)
    return runsAs === provider ? node : ({ ...node, data: { ...data, provider: runsAs } } as T)
  })
}

/**
 * The editor's load (decided 2026-12-15): a VEO Extend node saved on a retired
 * tier (`model: "fast"` or `"quality"`, any letter case: `RETIRED_VEO_EXTEND_TIERS`)
 * loads on the tier it runs as, Lite (`model: "lite"`), as every run and price
 * already reads it. Lite, no tier, another extend model's node and any other
 * node's `model` are left exactly as stored. Idempotent; unchanged nodes pass
 * through by reference.
 *
 * It runs after the load has remembered the tier (`rememberRetiredChoices`:
 * `__retiredChoices.model`, the note under the model), and spreads the node's
 * data, so that memory rides through.
 */
export function migrateRetiredVeoExtendTiers<T extends { readonly type?: string; readonly data?: unknown }>(nodes: ReadonlyArray<T>): T[] {
  return nodes.map((node) => {
    const data = node.data
    if (!isVeoExtendNode(node.type, data) || retiredVeoExtendTierOf(data.model) === undefined) return node
    return { ...node, data: { ...data, model: veoExtendTier(data.model) } } as T
  })
}

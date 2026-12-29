// The quote asks how many clips a wire brings: this hands the reader in.
import "@/components/editor/workflow-editor/video-run-start"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useSeedanceRefQuoteState } from "@/hooks/use-model-credit-cost"
import { parseSeedanceRefQuoteKey, seedanceRefQuoteKey, seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import type { WorkflowEdge, WorkflowNode } from "@/types/nodes"

/** What a video node shows for its price. */
export interface NodeVideoPrice {
  /** The figure on the node, when there is one exact figure. */
  readonly credits: number | undefined
  /** "min–max" on the node while a reference clip's length is not known yet. */
  readonly creditsRange: { readonly min: number; readonly max: number } | undefined
  /** The figure on the Run button: never below what the run reserves (0 = none shown). */
  readonly runCredits: number
  /** The price comes from the server's reference-video quote (not a row). */
  readonly quoted: boolean
}

/**
 * The credit override for a Run button that otherwise prices a model id (the
 * settings panel's GenerateButton): a quoted node's Run figure — the quote, or
 * 0 (no figure) while it loads — else the override it already had.
 */
export function runButtonCreditOverride(
  price: Pick<NodeVideoPrice, "quoted" | "runCredits">,
  otherwise: number | undefined,
): number | undefined {
  return price.quoted ? price.runCredits : otherwise
}

/**
 * What stands in for a run quote that failed for a moment (a rate limit, a
 * server or network failure), from the request its key names:
 *   - a run that sends no reference clip: its row price (`row`), the price the
 *     node lists for these settings;
 *   - a run with reference clips asked of `/v1/quote` (a routable model's
 *     Run): the same request's reference-video estimate, which needs no prompt
 *     (`fallbackKey`) — never the row, which is below what such a run holds;
 *   - any other: nothing (no figure).
 */
export function transientQuoteFallback(quoteKey: string): { row: true } | { fallbackKey: string } | undefined {
  const request = parseSeedanceRefQuoteKey(quoteKey)
  if (!request) return undefined
  const sendsClips = request.referenceVideoUrls.length > 0 || (request.unknownReferenceVideos ?? 0) > 0 || !!request.soundtrackAudioUrl || request.unknownSoundtrack === true
  if (!sendsClips) return { row: true }
  if (!request.runQuote) return undefined
  const { runQuote: _run, ...estimate } = request
  return { fallbackKey: seedanceRefQuoteKey(estimate) }
}

/**
 * The price a Generate Video / Video to Video node shows. A Seedance run with
 * reference video(s) is billed input + output seconds, so it is priced by the
 * server from the probed clips (`useSeedanceRefQuoteState`) — exactly what a
 * run of this node reserves:
 *
 * - quote exact, or a range whose two ends are one figure (the wired clips
 *   already fill the model's clip total) → that figure, on the node and the Run
 *   button;
 * - a clip not produced yet → the range "shortest clip – worst case" on the
 *   node (priced by the video's length) and the worst case on the Run button;
 * - quote loading, or refused by the server → no figure at all, rather than a
 *   row price below what the run reserves;
 * - quote failed for a moment → `transientQuoteFallback`: the row price for a
 *   run with no reference clip, the prompt-free reference-video estimate of a
 *   run with clips. Never a figure for other settings: each key's own answer.
 *
 * Any other node keeps `rowCredits`, its credit id's row price.
 */
export function useNodeVideoPrice(nodeId: string, rowCredits: number): NodeVideoPrice {
  const quoteKey = useWorkflowStore((s) => {
    const node = s.nodes.find((n) => n.id === nodeId)
    return node ? seedanceRefQuoteKeyFor(node as WorkflowNode, s.nodes as WorkflowNode[], s.edges as WorkflowEdge[]) : undefined
  })
  const { quote, failure } = useSeedanceRefQuoteState(quoteKey)
  const fallback = failure === "transient" && quoteKey !== undefined ? transientQuoteFallback(quoteKey) : undefined
  const fallbackQuote = useSeedanceRefQuoteState(fallback && "fallbackKey" in fallback ? fallback.fallbackKey : undefined).quote
  if (quoteKey === undefined) return { credits: rowCredits, creditsRange: undefined, runCredits: rowCredits, quoted: false }
  const shown = quote ?? fallbackQuote
  if (!shown) {
    if (fallback && "row" in fallback) return { credits: rowCredits, creditsRange: undefined, runCredits: rowCredits, quoted: true }
    return { credits: undefined, creditsRange: undefined, runCredits: 0, quoted: true }
  }
  if (shown.exact || shown.min === shown.credits) return { credits: shown.credits, creditsRange: undefined, runCredits: shown.credits, quoted: true }
  return { credits: undefined, creditsRange: { min: shown.min, max: shown.credits }, runCredits: shown.credits, quoted: true }
}

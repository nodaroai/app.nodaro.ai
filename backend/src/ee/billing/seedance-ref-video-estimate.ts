import { seedanceFinalizeDraftQuote, type SeedanceFinalizeDraftOptions } from "@nodaro/render-rules"
import type { ChargedPriceTable, EstimateEdge, EstimateNode } from "./credits.js"
import { plannedSeedanceDraftFinalizePlan, seedance2RefVideoQuote } from "./seedance2-ref-video-quote.js"
import { existingDraftPriceKey, PriceNotConfiguredError } from "./credits.js"
import { seedanceDraftFinalizeRefBaseCredits } from "./seedance2-ref-video-credits.js"
import { seedanceRefVideoEstimateInput } from "./seedance-ref-video-estimate-input.js"

/**
 * Seedance reference-video runs in the server's workflow estimates (the run
 * estimate and the published-app listing).
 *
 * Such a run is held at `unit × (Σ clips + held output)`
 * (`seedance2RefVideoHeldOutputSec`), so the estimate prices it through the
 * reservation's own quote arithmetic
 * (`seedance2RefVideoQuote`, the one `POST /v1/credits/seedance-ref-estimate`
 * uses), from the clips' probed lengths:
 *
 *  - a clip whose file the estimate knows — an upload the run sends as it is —
 *    is probed by the async pre-pass (`withUploadClipLengths`, fed
 *    `refVideoClipSources`), once per URL (a listing re-prices without
 *    re-probing);
 *  - any other clip (a generation's output, an upload the app user replaces,
 *    no pre-pass, as in the static base estimate) is priced at the provider's
 *    worst case — never below what the run reserves.
 *
 * Two nodes make this call: Generate Video (and the legacy Image/Text to Video
 * nodes) with a clip on a reference-video handle, and Video to Video's Seedance
 * edit lane (its source clip IS reference video 1). Mirrors the editor's
 * `frontend/src/lib/seedance-ref-quote.ts`. Which request a node makes and
 * which clips it sends is read in `seedance-ref-video-estimate-input.ts`.
 */

/**
 * The charged credits of one run of `node` when its price follows reference
 * clips, else undefined. `prices.uploadClipSec` holds the lengths the
 * pre-pass probed; a clip not there is the worst case.
 */
export function seedanceRefVideoEstimateCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  prices: ChargedPriceTable,
  /** A Kling 4.0 HDR run's add-on, in BASE credits (0 without one): marked up with the clip's price, as the run holds it. */
  hdrAddonBase = 0,
): number | undefined {
  const input = seedanceRefVideoEstimateInput(node, nodes, edges, prices)
  if (!input) return undefined
  return seedance2RefVideoQuote({
    hdrAddonBase,
    provider: input.provider,
    resolution: input.resolution,
    duration: input.duration,
    draft: input.draft,
    referenceTaskType: input.referenceTaskType,
    durationsSec: input.durationsSec,
    unknownClips: input.unknownClips,
    videoTrim: input.videoTrim,
    charge: (identifier, base) => prices.charge(identifier, base),
    // A model priced on its own ladder (Wan 3.0) reads the table's rows: the admin's, as its run is held.
    rowBase: (identifier) => prices.base(identifier),
  }).credits
}

/**
 * A Seedance 2.5 HD finalize (Video Upscale, provider `seedance-2-5-hd`) in the
 * server's workflow estimates — the run estimate, the published-app listing
 * and the balance checks (decided 2026-11-12). Which node is the draft, and
 * whether the run makes it, is the shared rule the editor's Run total reads
 * too (`seedanceFinalizeDraftQuote`, @nodaro/render-rules):
 *
 *  - the run MAKES the draft: priced at the length the draft's run reserves
 *    for, which is also the most the finalize bills for output — so the
 *    figure is a true ceiling:
 *    - no reference video: the finalize row for its priced length
 *      (`seedance-2-5-hd:{N}s`), its charged price;
 *    - reference video(s): the draft's request as its own estimate reads it
 *      ({@link seedanceRefVideoEstimateInput}: an uploaded clip at its probed
 *      length, any other at the worst case), priced as a finalize of that
 *      draft (`plannedSeedanceDraftFinalizePlan`) and marked up once at the
 *      finalize's id — the reference lane of
 *      `seedanceDraftFinalizeChargedCredits`, step for step. The editor gets
 *      this figure from `POST /v1/credits/seedance-hd-estimate`
 *      (`plannedDraft`), which prices the same plan;
 *  - the draft EXISTS: its exact price, as the finalize's own gate prices it,
 *    when the estimate resolved it (`prices.seedanceDrafts`, by task id — a
 *    run-set estimate of the user's own run); else as before.
 *
 * Undefined for every other node, for a finalize with no draft wired, and for
 * an existing draft the estimate could not price: priced as before.
 */
export function seedanceDraftFinalizeEstimateCredits(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  prices: ChargedPriceTable,
): number | undefined {
  const quote = seedanceFinalizeDraftQuoteOf(node, nodes, edges, rerunIds, { stateTaskIdOf: prices.seedanceDrafts?.stateTaskIdOf })
  if (!quote) return undefined
  if (quote.kind === "existing") return prices.seedanceDrafts?.credits.get(existingDraftPriceKey(quote.taskId, quote.resolution))
  if (!quote.hasRefVideo) {
    const base = prices.base(quote.creditId)
    return base === undefined ? undefined : prices.charge(quote.creditId, base)
  }
  const draft = seedanceRefVideoEstimateInput(quote.draft as EstimateNode, nodes, edges, prices)
  if (!draft) return undefined
  const plan = plannedSeedanceDraftFinalizePlan({
    provider: draft.provider,
    resolution: draft.resolution,
    duration: draft.duration,
    referenceTaskType: draft.referenceTaskType,
    durationsSec: draft.durationsSec,
    unknownClips: draft.unknownClips,
  }, quote.resolution)
  // A routed model's HD row is the route's whole-run price: listed as it is, never the per-second formula.
  if (prices.routes?.(plan.creditId)) {
    const base = prices.base(plan.creditId)
    if (base === undefined) throw new PriceNotConfiguredError(plan.creditId)
    return prices.charge(plan.creditId, base)
  }
  return prices.charge(plan.creditId, seedanceDraftFinalizeRefBaseCredits({ ...plan, ...(quote.resolution === "4k" ? { resolution: quote.resolution } : {}) }))
}

/** {@link seedanceFinalizeDraftQuote} on an estimate's graph (nodes and edges without an id or a source left out). */
export function seedanceFinalizeDraftQuoteOf(
  node: EstimateNode,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  options: SeedanceFinalizeDraftOptions = {},
): ReturnType<typeof seedanceFinalizeDraftQuote> {
  if (node.type !== "video-upscale" || node.id === undefined || !edges) return undefined
  const graphNodes = nodes.flatMap((n) => (n.id === undefined ? [] : [{ ...n, id: n.id }]))
  const graphEdges = edges.flatMap((e) => (e.source === undefined ? [] : [{ ...e, source: e.source }]))
  return seedanceFinalizeDraftQuote({ ...node, id: node.id }, graphNodes, graphEdges, rerunIds, options)
}

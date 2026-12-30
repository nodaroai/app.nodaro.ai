/**
 * The LIVE credit estimate for running a presented workflow / published app —
 * the one computation every app-runner surface prices from, so the desktop
 * runner and the mobile runner cannot quote different numbers for one run.
 *
 * It matters because this number GATES the run: the runner refuses to start
 * when the spendable balance is below it. The mobile shell used to gate on the
 * store's seeded figure alone — the server's `estimateWorkflowCredits`, which
 * then priced a per-output-minute render (Apply EDL) as ONE minute and knew
 * nothing about fan-out (it reads the shared rules since decided 2026-10-07,
 * but knows nothing of the user's inputs) — while only the desktop
 * `PresentationView` ever computed the live figure. A podcast app on a phone
 * passed the precheck, charged Transcribe and Edit Plan, then had its render
 * reserve refused.
 *
 * What it prices: run-time input values are merged over the snapshot nodes
 * through `mergeNodeInputOverrides` (a swapped media input also drops the
 * saved media-bound `metadata`, so a publisher's recorded length can't price a
 * caller's file, and the items entered into a List stand in for the rows it was
 * saved with, as in the run itself); every executable node re-runs, so `rerunIds` is the whole
 * set and any upstream planner re-plans; the graph is then priced by the
 * editor's own whole-run estimate (`estimateWholeRun`): each node — each of
 * several providers at its own price — at its live model price (or the
 * cold-cache fallback) × fan-out × repeat × output minutes. Uncached model
 * prices (every provider's) are prefetched, then the total recomputes.
 *
 * Returns the BASE figure (0 until the first compute). Callers apply the app's
 * monetization markup — and fall back to the seeded server figure, which is
 * ALREADY marked up, so that fallback must not be marked up again.
 *
 * Core, on purpose: the live price cache lives under `@/ee`, so the two cache
 * functions are INJECTED rather than imported (the `estimate-run-credits.ts`
 * pattern) — the already-allowlisted callers pass them in.
 */
import { useStoredImageSizesVersion } from "@/hooks/use-stored-image-sizes-version"
import { useEffect, useMemo, useRef, useState } from "react"
import { EDIT_PLAN_MAX_MINUTES } from "@nodaro/shared/edl"
import { getInputNodes, mergeExposedSettings, mergeNodeInputOverrides, parseHandleId } from "@nodaro/shared/apps"
import { resolveVideoLinkOutput } from "@nodaro/shared/video"
import { estimateWholeRun, wholeRunExecutable } from "@/components/editor/workflow-editor/estimate-run-credits"
import { areAllInputsFilled } from "@/components/presentation/helpers"
import { emptyPictureInputs } from "@/lib/component-credits"
import { chosenRecordingUrl } from "@/lib/run-price"
import { withSavedCells } from "@/components/editor/workflow-editor/priced-run"
import { RUN_WAITS_FOR_INPUT } from "@/components/editor/workflow-editor/video-run-start"
import { withoutMediaLength } from "@nodaro/render-rules"
import { useComponentPrices } from "@/hooks/use-component-credits"
import { isQuoteKey } from "@/hooks/use-model-credit-cost"
import { useEditPlanModes } from "@/lib/edit-plan-modes"
import { useSurfaceAvailability } from "@/lib/surface-availability"
import type { ComponentNodeData, WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { withEnteredRows } from "@/lib/entered-rows"
import { isMultiColumnList } from "@/lib/list-loop-migration"
import { isNodeOf, withNodeData } from "@/lib/workflow-node"

export interface LiveRunEstimateDeps {
  /** The cached live price for a model identifier, or undefined when not yet fetched. */
  readonly getCachedCredits: (modelId: string) => number | undefined
  /** Fetch the live prices for these identifiers into the cache. */
  readonly prefetchModelCredits: (modelIds: string[]) => Promise<unknown>
  /** The server has reported this id priced nowhere (not asked again). Absent = never. */
  readonly isModelUnpriced?: (modelId: string) => boolean
}

export interface LiveRunEstimateArgs {
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
  /** Run-time input values keyed by node id (a published app's inputs). */
  readonly inputValues?: Record<string, Record<string, unknown>>
  /** False on editions without credits — nothing is computed and 0 is returned. */
  readonly enabled: boolean
  /**
   * False for a visitor who is not signed in: the server prices a component's
   * run (`lib/component-credits.ts`) and quotes a whole run (a Generate Video Pro
   * video) for a signed-in person only.
   */
  readonly signedIn?: boolean
  /**
   * The lengths (seconds) read for the recordings the user chose, by url
   * (`useChosenRecordingLengths`): a chosen recording is priced at its own
   * length, never at the creator's sample's (decided 2026-10-07).
   */
  readonly mediaLengths?: ReadonlyMap<string, number>
}

/** Debounce for input changes — a plain text keystroke must not trigger the
 *  O(N²·E) fan-out recompute. The first compute runs immediately. */
export const LIVE_ESTIMATE_DEBOUNCE_MS = 300

/**
 * The nodes as the run will see them: run-time inputs merged over the
 * snapshot. Exported so a caller that needs the same view (e.g. to read a
 * merged node) does not re-derive it differently.
 */
export function applyRunInputValues(
  nodes: WorkflowNode[],
  inputValues: Record<string, Record<string, unknown>> | undefined,
  mediaLengths?: ReadonlyMap<string, number>,
): WorkflowNode[] {
  if (!inputValues) return nodes
  return nodes.map((n) => {
    const vals = inputValues[n.id]
    if (!vals) return n
    const merged = withEnteredRows(mergeNodeInputOverrides(n.type, n.data as Record<string, unknown>, vals))
    // A recording the user chose replaces the creator's sample: no length the
    // sample carried describes it (`withoutMediaLength`), only the one read for
    // this very file, stamped with its url so the reader trusts it for that url alone.
    const chosen = chosenRecordingUrl(n, inputValues)
    // The sample it replaces: an upload's `url`; a Video URL's resolved output
    // (its file, else its link) — the creator's own link, left as it is, keeps
    // the length the creator measured.
    const nodeData = n.data as Record<string, unknown>
    const sample = n.type === "youtube-video" ? resolveVideoLinkOutput(nodeData) : nodeData.url
    if (chosen === undefined || chosen === sample) return withNodeData(n, merged)
    // A length not known (the browser cannot read the file, or the read is
    // still pending) is the longest recording (decision #3) for EVERY length
    // reader — not only Edit Plan and Apply EDL, which take that ceiling on
    // their own, but a Trim / Loop / Combine / Video SFX on the recording, which
    // would otherwise price their 8-second fallback while the server reserves
    // the probed length (review round F2, decided 2026-10-07). Video SFX caps
    // itself at its longest row.
    const length = mediaLengths?.get(chosen) ?? EDIT_PLAN_MAX_MINUTES * 60
    const data = withoutMediaLength(merged)
    // Both places a length is read from: `duration` (the Trim / Loop / Combine
    // estimators, `extractVideoDurationFromNode`) and the url-bound `metadata`
    // (Edit Plan and Apply EDL, `mediaLengthSecOf`).
    data.duration = length
    data.metadata = { ...((data.metadata as Record<string, unknown> | undefined) ?? {}), durationSeconds: length, mediaUrl: chosen }
    return withNodeData(n, data)
  })
}

/**
 * `nodes` with each app input its user has not filled yet marked
 * (`RUN_WAITS_FOR_INPUT`), by the rule that keeps the page's Run disabled
 * (`areAllInputsFilled`): the run starts once it is filled, so a start frame
 * the user has still to add is priced as given, not as a run from text. Its
 * Lists are read with the cells they hold (`withSavedCells`). A List of one
 * column waits while all its rows are blank, and a run passes over blank rows:
 * none of them is counted before one is filled. A table waits for every cell,
 * so each of its rows is a run to come. Only with the user's input values:
 * without them it is a run the editor starts, and nothing waits.
 */
function withAwaitedInputs(nodes: WorkflowNode[], { nodes: appNodes, edges, inputValues }: Pick<LiveRunEstimateArgs, "nodes" | "edges" | "inputValues">): WorkflowNode[] {
  if (!inputValues) return nodes
  const waiting = new Set(getInputNodes(appNodes, true).filter((n) => !areAllInputsFilled([n], inputValues, { nodes: appNodes, edges })).map((n) => n.id))
  const cleared = nodes.map((n) => (waiting.has(n.id) && n.type === "list" && !isMultiColumnList(n.data as Record<string, unknown>) ? withNodeData(n, { ...n.data, rows: [] } as typeof n.data) : n))
  return markedAsFilled(withSavedCells(cleared), waiting)
}

/** `nodes` with these ones marked (`RUN_WAITS_FOR_INPUT`): what they hand on comes with the run, not from the graph. */
function markedAsFilled(nodes: WorkflowNode[], filled: ReadonlySet<string>): WorkflowNode[] {
  if (filled.size === 0) return nodes
  return nodes.map((n) => (filled.has(n.id) ? withNodeData(n, { ...n.data, [RUN_WAITS_FOR_INPUT]: true } as WorkflowNode["data"]) : n))
}

/**
 * The graph of the run an app's inputs start, as the estimate prices it: the
 * nodes with the user's values and the inputs still to fill, and every node the
 * run makes. What the page's cards read a setting's options from (a video size
 * its model renders only from a picture).
 */
export function runGraphOf(args: Pick<LiveRunEstimateArgs, "nodes" | "edges" | "inputValues">): RunGraph {
  return wholeRunGraph(withAwaitedInputs(applyRunInputValues(args.nodes, args.inputValues), args), args.edges)
}

/** A graph, and every node a whole run of it makes. */
interface RunGraph {
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
  readonly rerunIds: ReadonlySet<string>
}
const wholeRunGraph = (nodes: WorkflowNode[], edges: WorkflowEdge[]): RunGraph =>
  ({ nodes, edges, rerunIds: new Set(wholeRunExecutable(nodes).map((n) => n.id)) })

/**
 * The graph of the run a Component node starts, for the cards of its settings:
 * the version it runs (`published`) with the settings chosen on the node. A
 * picture input the workflow gives (`wires`: the workflow's own) is marked as
 * filled; one it leaves empty is as the version has it, by the rule its price
 * is asked by (`emptyPictureInputs`): an Upload Image keeps its creator's
 * sample, a Sub-workflow Input brings a picture only while another of its
 * picture ports is given.
 */
export function componentRunGraphOf(
  published: Pick<RunGraph, "nodes" | "edges">,
  component: { readonly id: string; readonly data: ComponentNodeData },
  wires: ReadonlyArray<WorkflowEdge>,
): RunGraph {
  const { id, data } = component
  const metadata = data.componentMetadata
  const empty = new Set(emptyPictureInputs(id, data, wires))
  const given = (metadata?.inputs ?? []).filter((input) => input.type === "image" && !empty.has(input.id)).map((input) => parseHandleId(input.id).nodeId)
  const nodes = applyRunInputValues(withSavedCells(published.nodes), metadata ? mergeExposedSettings({}, data.exposedSettings ?? {}, metadata) : undefined)
  return wholeRunGraph(markedAsFilled(nodes, new Set(given)), published.edges)
}

/** The nodes as the estimate prices them: with the user's values, and the inputs still to fill marked. */
const pricedNodesOf = (args: Pick<LiveRunEstimateArgs, "nodes" | "edges" | "inputValues" | "mediaLengths">): WorkflowNode[] =>
  withAwaitedInputs(applyRunInputValues(args.nodes, args.inputValues, args.mediaLengths), args)

const NO_NODES: WorkflowNode[] = []

/**
 * One synchronous pass over the graph with whatever prices are cached: the
 * run-time inputs merged in, then the editor's own whole-run estimate
 * (`estimateWholeRun` — the Execute-workflow badge, the run's confirm and
 * precheck), so the runner prices each of several providers, each run and
 * each output minute exactly as they do, and asks for every provider's price.
 */
export function computeLiveRunEstimate(
  args: Omit<LiveRunEstimateArgs, "enabled">,
  getCachedCredits: LiveRunEstimateDeps["getCachedCredits"],
  isModelUnpriced: NonNullable<LiveRunEstimateDeps["isModelUnpriced"]> = () => false,
): { total: number; estimate: boolean; uncachedModelIds: string[] } {
  return estimateWholeRun(pricedNodesOf(args), args.edges, getCachedCredits, isModelUnpriced)
}

/** The live figure, and whether it holds a metered LLM call's ESTIMATE (shown `≈`). */
export interface LiveRunFigure {
  readonly total: number
  readonly estimate: boolean
}

const NO_FIGURE: LiveRunFigure = { total: 0, estimate: false }

/** The live BASE figure (see the module comment). */
export function useLiveRunEstimate(args: LiveRunEstimateArgs, deps: LiveRunEstimateDeps): number {
  return useLiveRunFigure(args, deps).total
}

/**
 * {@link useLiveRunEstimate}, plus whether the figure holds a metered LLM
 * call's estimate — any metered node in the run makes its Run label `≈N`.
 */
export function useLiveRunFigure(args: LiveRunEstimateArgs, deps: LiveRunEstimateDeps): LiveRunFigure {
  const { nodes, edges, inputValues, enabled, signedIn, mediaLengths } = args
  const [estimate, setEstimate] = useState<LiveRunFigure>(NO_FIGURE)
  // Edit Plan's id follows the server's per-minute answer, which can land after
  // the nodes (the runner seeds it from the app detail, the dashboard asks the
  // capabilities route): recompute when it does.
  const editPlanModesVersion = useEditPlanModes()
  // What this install runs (`GET /v1/surface/availability`) lands after the
  // nodes too, and decides the mode a node with none is priced in (Nodaro
  // Video Upscale: Sharp where Transparent cannot run): recompute when it does.
  const availabilityVersion = useSurfaceAvailability()
  // A stored picture's size the server answers after the nodes (lib/stored-image-sizes.ts) moves a price read from it.
  const storedImageSizes = useStoredImageSizesVersion()
  // So does the price of a component's own run, with the words the app's user gives it.
  const asksComponents = enabled && signedIn !== false && nodes.some((n) => isNodeOf(n, "component"))
  const componentNodes = useMemo(() => (asksComponents ? pricedNodesOf({ nodes, edges, inputValues, mediaLengths }) : NO_NODES), [asksComponents, nodes, edges, inputValues, mediaLengths])
  const componentPrices = useComponentPrices(componentNodes, componentNodes, edges)
  const firstRunRef = useRef(true)
  // Read through a ref so a caller passing fresh function identities each
  // render does not re-trigger the effect (only the graph and inputs should).
  const depsRef = useRef(deps)
  depsRef.current = deps

  useEffect(() => {
    if (!enabled) return
    let cancelled = false

    const compute = () => {
      const { getCachedCredits, prefetchModelCredits, isModelUnpriced } = depsRef.current
      const first = computeLiveRunEstimate({ nodes, edges, inputValues, mediaLengths }, getCachedCredits, isModelUnpriced)
      const figureOf = (r: { total: number; estimate: boolean }): LiveRunFigure => ({ total: r.total, estimate: r.estimate })
      if (first.uncachedModelIds.length === 0) {
        setEstimate(figureOf(first))
        return
      }
      // Quote what is known now, then the exact figure once prices land.
      setEstimate(figureOf(first))
      const askable = signedIn === false ? first.uncachedModelIds.filter((id) => !isQuoteKey(id)) : first.uncachedModelIds
      prefetchModelCredits(askable).then(() => {
        if (cancelled) return
        setEstimate(figureOf(computeLiveRunEstimate({ nodes, edges, inputValues, mediaLengths }, getCachedCredits, isModelUnpriced)))
      })
    }

    // The very first estimate runs immediately so the initial render is not
    // blank; later input changes coalesce behind the debounce.
    if (firstRunRef.current) {
      firstRunRef.current = false
      compute()
      return () => {
        cancelled = true
      }
    }
    const timer = setTimeout(compute, LIVE_ESTIMATE_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [nodes, edges, inputValues, enabled, signedIn, mediaLengths, editPlanModesVersion, availabilityVersion, componentPrices, storedImageSizes])

  return estimate
}

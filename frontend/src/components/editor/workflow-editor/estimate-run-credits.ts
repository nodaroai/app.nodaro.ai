/**
 * Estimate the credit cost of running a set of executable nodes — the single
 * source of truth for the Execute-workflow button badge (`estimateWholeRun`),
 * the pre-run credit precheck, the run-confirmation gate, the Run-from-here
 * price and the app runner's live estimate (`computeLiveRunEstimate`, which
 * prices the user's inputs through `estimateWholeRun`). Uses the COST
 * multiplier (fan-out × repeat × per-output-minute units), and each of several
 * providers on a node at its own price, so list-driven runs, multi-provider
 * nodes and per-minute renders are priced for everything they will reserve —
 * this number gates the run. The stored listing and the server's run estimate
 * read the same rules.
 *
 * The ids to fetch prices for come from here too (`runModelIds`): each of
 * several providers' own, or a cold cache prices the second provider at the
 * coarse node-type row.
 *
 * The per-model cached cost is injected (`cachedCost`) rather than imported, so
 * this stays in CORE — the live-cost cache lives under `@/ee` (credits are an
 * enterprise concern) and only the already-allowlisted callers reach into it.
 */
import { usecaseMulticamOffered } from "@/lib/use-case-multicam-viewer"
import { usecaseFramesWithheld } from "@/lib/use-case-frames-viewer"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { getModelIdentifier } from "@/components/editor/config-panels/helpers"
import { componentStoredEstimate, llmNodePriceIds, meteredModeProbeId, scrapeAnalysisPriceIds, scrapeAnalysisRunCredits } from "@/lib/llm-price-ids"
import { isModelEstimate, isModelRefused, refusedModelMessage } from "@/hooks/use-model-credit-cost"
import { nodeTypeDefaultLabel } from "@/components/editor/config-panel-label"
import { NODE_CREDIT_COSTS, countVideoPro, estimateNodeCredits, getCostFactors, isExecutableNode, videoToVideoClipRowOf, type RunCreditLine } from "./types"
import { previewRunnable } from "./preview-gate"
import { EXTEND_VIDEO_DEFAULT_PROVIDER, geminiOmniExtendEstimateSource, isNodaroVideoUpscaleModeCreditId, movedToCalendar, nodeProviders, SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE, ownFourKSourceRule, seedanceExtend4kSourceProblem, TOPAZ_VIDEO_UNIT_CREDIT_ID, withSettingsWired } from "@nodaro/render-rules"
import { canonicalVideoProvider } from "@nodaro/shared/models"
import { catalogModelLabel } from "@/lib/catalog-model-text"
import { isExpandedClone } from "@nodaro/shared/workflow"
import { USE_CASE_FEE_STATIC_CREDITS, creditsOfRuns, expandUseCaseNodes, shapesOf, isUseCaseNodeType, usecaseFeeCreditId, withUseCaseMembers, type RunGroup, type UseCaseExpansion } from "@nodaro/render-rules"
import { speechPriceIdsFor } from "@/lib/speech-estimate"
import { unitQuoteIdFor, upperUnits } from "@/lib/unit-quote"
import { carriedEdges } from "./carried-edges"
import { providerVariants } from "./node-run-count"
import { runIdsOf, runsInBrowser, type RunEngine } from "./priced-run"
import { runLinesUnpriced, type RunUnpriced } from "./run-unpriced"
import { seedanceRefQuoteKeyFor } from "@/lib/seedance-ref-quote"
import { groupsOfRuns, runsAreAlike, viewOfRuns, type RunView } from "@/lib/priced-groups"
import { videoProQuoteKey } from "@/lib/video-pro-quote"
import { seedanceHdQuoteIdFor } from "@/lib/seedance-hd-quote"
import { stillVideoCredits, STILL_VIDEO_RATE } from "@nodaro/render-rules"
import { audioIsolationQuotedSec, audioIsolationQuote, lipSyncQuoteIsEstimate, motionTransferPriceIds, motionTransferQuote, nodaroVideoUpscaleRefusedSec, videoToVideoQuote, voiceChangerQuote } from "@/lib/video-utility-estimate"
import { NODARO_VIDEO_UPSCALE_MAX_SEC } from "@nodaro/shared/models"
import { tx } from "@/lib/i18n"
import { nodeStartFrameOnlyProblem, startFrameOnlyText, wiredVideoFrames } from "@/lib/video-start-frame-only"
import { hdrAddonCreditIdOf, hdrResolutionText } from "@/lib/video-hdr"
import { applyDefaultVideoSelection, videoHdrResolutionProblem } from "@nodaro/shared/models"
import { uiResolutionFill } from "@nodaro/shared/video"
// @registry-lookup prices each node of a run by its own type (NODE_CREDIT_COSTS / estimateNodeCredits)

/**
 * A node's name as a confirm shows it: its label, or — when it has none — its
 * type's default label ("Apply EDL", never "apply-edl"). Still the stored
 * English string: the dialog localizes it at render, as the canvas header does.
 */
export function runNodeLabel(node: Pick<WorkflowNode, "type" | "data">): string {
  const label = (node.data as { label?: unknown } | undefined)?.label
  return typeof label === "string" && label.trim() !== "" ? label : nodeTypeDefaultLabel(node.type ?? "")
}

/**
 * One line per node the run executes: its label, how many times it runs and
 * how many units each run prices, and its credits. The total
 * (`estimateRunCredits`) is the sum of these lines — one code path, so the
 * Render final confirm's breakdown can never disagree with its total
 * (U1, decided 2026-10-06). `engine` makes the run: the browser only a node's own.
 */
export function estimateRunCreditLines(
  executable: WorkflowNode[],
  allNodes: WorkflowNode[],
  rawEdges: WorkflowEdge[],
  cachedCost: (modelId: string) => number | undefined,
  engine: RunEngine = "server",
): RunCreditLine[] {
  // A use-case node is priced as the chain it builds plus its fee, on the
  // expanded graph (the server's own expansion) — use-case lines below.
  const expanded = expandedForEditor(allNodes, rawEdges)
  if (expanded) return usecaseRunLines(executable, allNodes, rawEdges, expanded, cachedCost, engine)
  // Priced on the graph the run executes: a Teleport pair passes on exactly
  // what entered it (carried-edges.ts; the server estimate does the same).
  const edges = carriedEdges(allNodes, rawEdges)
  // A run stops at a Preview render: what it gates never runs and is never
  // billed in this run, so it is never priced here either.
  const runs = previewRunnable(executable, allNodes, edges)
  // The executable set is exactly what re-runs: an upstream planner inside it
  // re-plans (its canvas result is stale); one outside it keeps its result, so a
  // single-node / run-from-here render is priced on the plan that will render.
  const rerunIds = runIdsOf(executable, engine)
  return runs.map((node) => {
    const quantity = getCostFactors(node, allNodes, edges, rerunIds)
    // A publishing step whose post was moved to the Calendar step publishes nothing.
    if (movedToCalendar(node)) return { nodeId: node.id, label: runNodeLabel(node), quantity, credits: 0 }
    const views = unlikeRunsOf(node, allNodes, edges, rerunIds)
    const made: OneRun[] = []
    const runIn = (view: RunView, isMade: boolean): number => {
      const run = oneRunIn(view, quantity.fanOut, rerunIds, cachedCost)
      if (isMade) made.push(run)
      return run.credits
    }
    // Runs that get the same inputs cost the same: each group of them at its own price.
    const credits = views
      ? creditsOfRuns(views.groups, views.model, (group) => runIn(viewOfRuns(group, node, allNodes, edges), group.runs > 0))
      : runIn({ node, nodes: allNodes, edges }, true) * quantity.fanOut
    const unpriced = made.find((run) => run.unpriced)
    // Both factors are shown by the confirm; the units are already in the price of a run.
    return {
      nodeId: node.id,
      label: runNodeLabel(node),
      quantity,
      credits,
      ...(made.some((run) => run.estimate) ? { estimate: true as const } : {}),
      ...(unpriced ? { unpriced: true as const, ...(unpriced.unpricedMessage ? { unpricedMessage: unpriced.unpricedMessage } : {}) } : {}),
    }
  })
}

/**
 * The groups of a node's runs that do not all cost the same, and the model it
 * runs, for the values a setting may have that only its run knows. Undefined where
 * one price stands for all runs: that of the canvas as it is.
 */
function unlikeRunsOf(node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[], rerunIds: ReadonlySet<string>): { readonly groups: readonly RunGroup[]; readonly model: unknown } | undefined {
  const groups = groupsOfRuns(node, allNodes, edges, rerunIds)
  if (runsAreAlike(groups)) return undefined
  const { provider } = withSettingsWired(node, allNodes, edges).data as { readonly provider?: string }
  return { groups, model: node.type === "generate-video" ? applyDefaultVideoSelection({ provider }).provider : provider }
}

/** Every view of the canvas that the runs of this node are priced on. */
function viewsPriced(node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[], rerunIds: ReadonlySet<string>): readonly RunView[] {
  const unlike = unlikeRunsOf(node, allNodes, edges, rerunIds)
  if (!unlike) return [{ node, nodes: allNodes, edges }]
  return unlike.groups.flatMap((group) => shapesOf(group, unlike.model)).map((shape) => viewOfRuns(shape, node, allNodes, edges))
}

/** The units one run of the view's node is priced at, exactly: whole ones, unless it is counted in parts of one. */
function exactUnitsIn({ node, nodes, edges }: RunView, rerunIds: ReadonlySet<string>): number {
  const { exactUnits, units } = getCostFactors(node, nodes, edges, rerunIds)
  return exactUnits ?? units
}

/** One run of a node, every model of it counted. */
interface OneRun {
  readonly credits: number
  /** Its price is one the server only estimates: shown `≈` (spec §8.5). */
  readonly estimate?: true
  /** It is refused before anything is held, or its model has no price: it adds nothing, and the line says why. */
  readonly unpriced?: true
  readonly unpricedMessage?: string
}

/**
 * The price of one run of the view's node, of the `runs` the node makes. A
 * per-unit node (minutes of a render, seconds of a retake, …) is priced as the
 * WHOLE run the server charges — its `<rate>:<units>u` price, never the one-unit
 * price × the units, which rounds up per unit. Each of several providers is
 * priced at its own price: the run's own expansion, read through
 * `@nodaro/render-rules`' `providersOfRun`, the rule the stored listing and the
 * server's run estimate read too (decided 2026-10-07).
 */
function oneRunIn({ node, nodes, edges }: RunView, runs: number, rerunIds: ReadonlySet<string>, cachedCost: (modelId: string) => number | undefined): OneRun {
  // A Nodaro Video Upscale of a clip the graph knows is past its 60-second limit: the run is
  // refused before anything is held, so it is priced nowhere — the rule the server's run
  // estimate reads (`nodaroVideoUpscaleRefusesLength`) — and the line says why.
  const refusedSec = nodaroVideoUpscaleRefusedSec(node, nodes, edges, rerunIds)
  if (refusedSec !== undefined) {
    return { credits: 0, unpriced: true, unpricedMessage: tx("vidcfg.nodaroUpscaleTooLong", { max: NODARO_VIDEO_UPSCALE_MAX_SEC, d: Math.ceil(refusedSec * 10) / 10 }) }
  }
  const variants = providerVariants(node, nodes, edges, runs)
  const units = exactUnitsIn({ node, nodes, edges }, rerunIds)
  // A metered call on a model the server refuses to price (R49): no figure — never the tier's —
  // and the server's sentence for the refusal, which every total this line is in shows.
  const unpricedId = variants.map((v) => getModelIdentifier(v, edges, nodes, rerunIds)).find((id) => isModelRefused(id))
  // A run the editor's Run refuses before calling the server: a start-frame-only size (Grok Imagine
  // Video 1.5 at 1080p), HDR at a size without it, or a Seedance 2.5 Extend at 4K of a source the
  // graph knows is under 4K (decided 2026-11-25; the rule the server's run estimate reads,
  // `seedanceExtend4kSourceProblem`). It carries no credits, so no total counts a run nobody is
  // charged for, and the line shows the refusal's own sentence.
  const asRun = withSettingsWired(node, nodes, edges)
  const refusal = startFrameOnlyRefusal(asRun, edges) ?? hdrResolutionRefusal(asRun) ?? extend4kRefusal(node, nodes, edges, rerunIds)
  const unpricedMessage = unpricedId !== undefined ? refusedModelMessage(unpricedId) : refusal
  return {
    credits: refusal !== undefined ? 0 : variants.reduce((sum, v) => sum + oneRunCost(v, nodes, edges, rerunIds, cachedCost, units), 0),
    ...(isMeteredEstimate(node, edges, nodes, rerunIds, cachedCost) ? { estimate: true as const } : {}),
    ...(unpricedId !== undefined || refusal !== undefined ? { unpriced: true as const, ...(unpricedMessage ? { unpricedMessage } : {}) } : {}),
  }
}

/**
 * The sentence a Generate Video node's run is refused with for HDR at a size
 * that does not render it (Kling 4.0 at 720p, `videoHdrResolutionProblem`),
 * judged on the settings it runs with, else undefined.
 */
function hdrResolutionRefusal(node: WorkflowNode): string | undefined {
  if (node.type !== "generate-video") return undefined
  const data = (node.data ?? {}) as Record<string, unknown>
  const provider = applyDefaultVideoSelection({ provider: data.provider as string | undefined }).provider
  const problem = videoHdrResolutionProblem(provider, { resolution: (data.resolution as string | undefined) ?? uiResolutionFill(provider), dynamicRange: data.dynamicRange })
  return problem ? hdrResolutionText(provider, problem) : undefined
}

/**
 * The sentence a video node's run is refused with for a resolution that takes
 * a start frame only, judged on the settings it runs with and what is wired into it
 * (the editor's Run refuses it before calling the server), else undefined.
 */
function startFrameOnlyRefusal(node: WorkflowNode, edges: WorkflowEdge[]): string | undefined {
  if (node.type !== "generate-video" && node.type !== "image-to-video") return undefined
  const data = (node.data ?? {}) as { provider?: unknown; resolution?: unknown; duration?: unknown }
  const provider = typeof data.provider === "string" ? data.provider : undefined
  const problem = nodeStartFrameOnlyProblem(provider, data, wiredVideoFrames(node.id, edges))
  return problem && provider ? startFrameOnlyText(provider, problem, "vidcfg.startFrameOnlyResolution") : undefined
}

/**
 * The sentence a Seedance 2.5 or HappyWan Prime Extend run is refused with when
 * it asks for 4K and the graph knows its source is not 4K for that model
 * (`seedanceExtend4kSourceProblem`: its short side under 2160; on HappyWan Prime,
 * a shape outside its own 4K sizes', or under both the short side and their
 * pixels — `ownFourKSourceRule`), else undefined. A source of unknown size is
 * left to the server's own probe.
 */
function extend4kRefusal(node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[], rerunIds: ReadonlySet<string>): string | undefined {
  if (node.type !== "extend-video") return undefined
  const data = (node.data ?? {}) as { provider?: unknown; resolution?: unknown }
  const provider = canonicalVideoProvider(String(data.provider ?? EXTEND_VIDEO_DEFAULT_PROVIDER))
  const frame = geminiOmniExtendEstimateSource(node, allNodes, edges, rerunIds).frame
  if (!frame || seedanceExtend4kSourceProblem(provider, data.resolution, frame) === undefined) return undefined
  const own = ownFourKSourceRule(provider)
  if (own) {
    return tx("vidcfg.extend4kNeedsOwn4kSource", {
      model: catalogModelLabel(provider),
      narrow: own.narrowest.ratio,
      wide: own.widest.ratio,
      min: SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE,
      size: `${own.smallest.width}×${own.smallest.height}`,
      w: frame.width,
      h: frame.height,
    })
  }
  return tx("vidcfg.extend4kNeeds4kSource", {
    model: catalogModelLabel(provider),
    min: SEEDANCE_EXTEND_4K_MIN_SHORT_SIDE,
    w: frame.width,
    h: frame.height,
  })
}

/** Is `node` priced at a metered LLM estimate the server returned (and is it cached)? */
function isMeteredEstimate(
  node: WorkflowNode,
  edges: WorkflowEdge[],
  allNodes: WorkflowNode[],
  rerunIds: ReadonlySet<string>,
  cachedCost: (modelId: string) => number | undefined,
): boolean {
  // A scrape whose analysis is priced per call: an estimate while that price is (the server's rule).
  if (scrapeAnalysisRunCredits(node, cachedCost) !== undefined) return true
  // A Component priced at its published listing, whose listing holds a metered LLM estimate (the flag
  // the server served beside the price, stored on the node): the server marks its line `≈` too — only
  // while it prices LLM calls per model (the mode probe answered as an estimate), as the server gates it.
  if (node.type === "component") return componentStoredEstimate(node) && isModelEstimate(meteredModeProbeId())
  // A Topaz Video Upscale is metered: quoted from its target and the length the graph gives, held
  // at what the measured clip needs and charged the units Topaz reports — its line is an estimate.
  // A Nodaro Video Upscale is priced by the clip's measured length, which the graph only estimates.
  if (node.type === "video-upscale") {
    const id = getModelIdentifier(node, edges, allNodes, rerunIds)
    return id === TOPAZ_VIDEO_UNIT_CREDIT_ID || isNodaroVideoUpscaleModeCreditId(id)
  }
  // A Lip Sync charged per second of its audio, quoted before its audio's length is known
  // (15 s): an estimate — the run measures the audio and holds what it costs.
  if (node.type === "lip-sync") return lipSyncQuoteIsEstimate(node, allNodes, edges, rerunIds)
  // A Motion Transfer whose driving video's length the graph does not know is quoted at the most
  // its orientation runs (10 s / 30 s): an estimate — the run measures the video before it holds anything.
  if (node.type === "motion-transfer") return !motionTransferQuote(node, allNodes, edges, rerunIds).lengthKnown
  // A Video to Video on HappyHorse Edit / Wan 2.7 VideoEdit whose clip's length the graph does not know is
  // quoted at the model's longest clip: an estimate — the run reads the clip before it holds anything.
  if (node.type === "video-to-video") {
    const clip = videoToVideoQuote(node, allNodes, edges, videoToVideoClipRowOf, rerunIds)
    if (clip) return !clip.lengthKnown
  }
  // An Audio Isolation whose audio's length the graph does not know is quoted at the 30-minute
  // cap: an estimate — the run reads the audio before it holds anything.
  if (node.type === "still-to-video") return audioIsolationQuotedSec(node, allNodes, edges, rerunIds) === undefined
  if (node.type === "audio-isolation") return !audioIsolationQuote(node, allNodes, edges, rerunIds).lengthKnown
  // A Voice Changer whose audio's length the graph does not know is quoted at the 5-minute
  // cap: an estimate — the run reads the audio (a video's sound) before it holds anything.
  if (node.type === "voice-changer") return !voiceChangerQuote(node, allNodes, edges, rerunIds).lengthKnown
  if (!llmNodePriceIds(node)) return false
  const id = getModelIdentifier(node, edges, allNodes, rerunIds)
  return isModelEstimate(id) && cachedCost(id) !== undefined
}

/** Whether any of a run's lines is an estimate — the run's total then is one too. */
export function runLinesAreEstimate(lines: readonly RunCreditLine[]): boolean {
  return lines.some((line) => line.estimate === true)
}

/**
 * The credit ids a run of `executable` is priced at — each of several
 * providers' own — plus a speech node's unit row and the price of its whole
 * request (until they are cached, `getModelIdentifier` quotes the flat row, so
 * a surface could never learn that the server prices speech by length, nor
 * what it charges). What every surface that prices a run fetches before it
 * computes again.
 */
export function runModelIds(
  executable: WorkflowNode[],
  allNodes: WorkflowNode[],
  rawEdges: WorkflowEdge[],
  /** Who makes the run (`estimateRunCreditLines`): the prices it reads are asked for. */
  engine: RunEngine = "server",
): string[] {
  // A use-case node: its chain's ids on the expanded graph, and its fee's.
  const expanded = expandedForEditor(allNodes, rawEdges)
  if (expanded) {
    return [...new Set([
      ...runModelIds(expandedRun(executable, expanded), expanded.nodes, expanded.edges, engine),
      ...executable.flatMap((n) => (isUseCaseNodeType(n.type) && paysFee(expanded, n.id) ? [usecaseFeeCreditId(n.type)] : [])),
    ])]
  }
  // The wires the lines are priced on, so each id they read is asked for.
  const edges = carriedEdges(allNodes, rawEdges)
  const runs = previewRunnable(executable, allNodes, edges)
  const rerunIds = runIdsOf(executable, engine)
  return [...new Set([
    ...runs.flatMap((node) => viewsPriced(node, allNodes, edges, rerunIds).flatMap((view) => idsOfRun(view, getCostFactors(node, allNodes, edges, rerunIds).fanOut, rerunIds))),
  ].filter((id): id is string => Boolean(id)))]
}

/** The price ids of one run of the view's node, of the `runs` the node makes. */
function idsOfRun({ node, nodes, edges }: RunView, runs: number, rerunIds: ReadonlySet<string>): Array<string | undefined> {
  const units = exactUnitsIn({ node, nodes, edges }, rerunIds)
  return [
    ...providerVariants(node, nodes, edges, runs).flatMap((v) => {
      const id = getModelIdentifier(v, edges, nodes, rerunIds)
      // A metered LLM node: BOTH its price ids in the one batch — the server
      // answers the metered key as an estimate, or (rollback) `missing`, and
      // that answer decides which the node is priced at (`llm-price-ids.ts`).
      const llm = llmNodePriceIds(v)
      // A scrape with analysis: its fixed scrape and its whole analysis's quote — the server answers the
      // quote as an estimate (metered) or `missing` (rollback), which decides how the run is priced.
      const scrape = scrapeAnalysisPriceIds(v)
      // A per-unit run: also the whole run's price — the figure it is charged.
      // A Seedance reference-video run, a Pro video: its quote, the server's
      // price of the whole run (`wholeRunQuoteKeyOf`). A Pro video also asks
      // for the rows it is counted from while there is no quote of it.
      // A Component holding a stored estimate flag: the mode probe, so the flag is read only while metered.
      const probe = componentStoredEstimate(v) ? [meteredModeProbeId()] : []
      // A Seedance 2.5 HD finalize of a draft this run makes: its row, or the server's quote of it, at the finalize's size.
      // A Motion Transfer: its rate row, the whole-run quote of it and its floor row — both figures its floor rule compares.
      const motion = v.type === "motion-transfer" ? motionTransferPriceIds(v, nodes, edges, rerunIds) : []
      const proRows = countedFromRows(v, nodes, edges, () => undefined).unpricedRows
      return [id, hdrAddonCreditIdOf(v, nodes, edges), ...(llm ? [llm.key, llm.tierId] : []), ...(scrape ? [scrape.fixedId, scrape.quoteId] : []), ...probe, ...motion, ...proRows, unitQuoteIdFor(id, units), wholeRunQuoteKeyOf(v, nodes, edges, rerunIds), seedanceHdQuoteIdFor(v, nodes, edges, rerunIds)]
    }),
    ...speechPriceIdsFor([node], nodes, edges),
  ]
}

/**
 * The provider ids a saved workflow names — each of several providers on a
 * node, not only `data.provider` — for the price prefetch on load.
 */
export function savedProviderIds(nodes: ReadonlyArray<Pick<WorkflowNode, "type" | "data">>): string[] {
  return [...new Set(nodes.flatMap((n) => {
    const data = n.data as Record<string, unknown>
    const provider = typeof data.provider === "string" && data.provider !== "" ? [data.provider] : []
    return [...provider, ...(nodeProviders(n.type, data) ?? [])]
  }))]
}

/** The nodes a whole-workflow run executes before the stop rule: every executable node, never an expanded clone. */
export function wholeRunExecutable(nodes: WorkflowNode[]): WorkflowNode[] {
  return nodes.filter((n) => isExecutableNode(n) && !isExpandedClone(n))
}

/**
 * A whole-workflow run (every executable node re-runs, planners included;
 * a Preview render still gates what follows it): its estimate with the prices
 * cached now, and the ids still to fetch. The Execute-workflow badge, and the
 * app runner's live estimate over the user's inputs, are this.
 */
export function estimateWholeRun(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  cachedCost: (modelId: string) => number | undefined,
  /** The server has reported this id priced nowhere: not asked again. */
  isModelUnpriced: (modelId: string) => boolean = () => false,
): { total: number; estimate: boolean; unpriced?: RunUnpriced; uncachedModelIds: string[] } {
  const executable = wholeRunExecutable(nodes)
  const lines = estimateRunCreditLines(executable, nodes, edges, cachedCost)
  const unpriced = runLinesUnpriced(lines)
  return {
    total: sumRunCreditLines(lines),
    // Any metered node in the run makes its total an estimate (`≈`).
    estimate: runLinesAreEstimate(lines),
    // A node the server refuses to price: the total leaves it out, and says so.
    ...(unpriced ? { unpriced } : {}),
    uncachedModelIds: runModelIds(executable, nodes, edges).filter((m) => cachedCost(m) === undefined && !isModelUnpriced(m)),
  }
}

/**
 * The key of the server's price of `node`'s whole run, every second and segment
 * of it counted: a Generate Video Pro run, or a run priced from the clips it
 * sends (`seedanceRefQuoteKeyFor`). Undefined for a run priced from its row.
 */
function wholeRunQuoteKeyOf(node: WorkflowNode, allNodes: WorkflowNode[], edges: WorkflowEdge[], rerunIds: ReadonlySet<string>): string | undefined {
  if (node.type !== "generate-video-pro") return seedanceRefQuoteKeyFor(node, allNodes, edges, rerunIds)
  const hasOpeningVideo = edges.some((e) => e.target === node.id && e.targetHandle === "videoReferences")
  return videoProQuoteKey(withSettingsWired(node, allNodes, edges).data, hasOpeningVideo, !runsInBrowser(rerunIds))
}

/** A Pro video's run counted from its price rows (`countVideoPro`), and the rows among them that have no price here. */
function countedFromRows(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  cachedCost: (modelId: string) => number | undefined,
): { readonly credits: number; readonly unpricedRows: readonly string[] } {
  const unpricedRows: string[] = []
  const credits = countVideoPro(node, allNodes, edges, (rowId) => {
    const price = cachedCost(rowId)
    if (price === undefined) unpricedRows.push(rowId)
    return price
  })
  return { credits: credits ?? 0, unpricedRows }
}

/**
 * The price of one run of `node` (one provider) at `units` of its price row:
 * the server's price for the whole run when it is cached (what the run is
 * charged — marked up and rounded up once), else one unit's price × the units
 * rounded up, never below it.
 */
function oneRunCost(
  node: WorkflowNode,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
  cachedCost: (modelId: string) => number | undefined,
  units: number,
): number {
  // A Seedance run with reference video(s) is billed input + output seconds:
  // the server's quote from the probed clips is what it reserves (with a clip
  // not produced yet, the most it can reserve). So is its quote of a Pro video.
  // Either is the price of the whole run, its units counted. Uncached → the row below.
  const wholeQuoteKey = wholeRunQuoteKeyOf(node, allNodes, edges, rerunIds)
  const wholeQuote = wholeQuoteKey === undefined ? undefined : cachedCost(wholeQuoteKey)
  if (wholeQuote !== undefined) return wholeQuote
  // A Seedance 2.5 HD finalize of a draft this run makes is charged by that
  // draft: quoted at the length the draft's run reserves for and the size the
  // finalize renders at — its `seedance-2-5-hd:{N}s` row (`…:4k` at 4K), or (a
  // draft with reference videos) the server's quote of it, asked at that size.
  // Uncached → the row below, as before.
  const hdQuoteId = seedanceHdQuoteIdFor(node, allNodes, edges, rerunIds)
  const hdQuote = hdQuoteId === undefined ? undefined : cachedCost(hdQuoteId)
  if (hdQuote !== undefined) return hdQuote * upperUnits(units)
  // A scrape whose analysis is priced per call (metered): fixed + the whole analysis's quote (the server's figure).
  const scrape = scrapeAnalysisRunCredits(node, cachedCost)
  if (scrape !== undefined) return scrape
  const modelId = getModelIdentifier(node, edges, allNodes, rerunIds)
  // Kling 4.0 HDR: its add-on's own row on top of the clip's, as the run holds both.
  const hdrId = hdrAddonCreditIdOf(node, allNodes, edges)
  const hdr = hdrId === undefined ? 0 : (cachedCost(hdrId) ?? NODE_CREDIT_COSTS[hdrId] ?? 0) * upperUnits(units)
  const quoteId = unitQuoteIdFor(modelId, units)
  const whole = quoteId === undefined ? undefined : cachedCost(quoteId)
  if (whole !== undefined) return whole + hdr
  return oneUnitCost(node, modelId, allNodes, edges, rerunIds, cachedCost) * upperUnits(units) + hdr
}

/** The price of one unit of one run of `node` (one provider), priced at `modelId`. */
function oneUnitCost(
  node: WorkflowNode,
  modelId: string,
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  rerunIds: ReadonlySet<string>,
  cachedCost: (modelId: string) => number | undefined,
): number {
  const cached = cachedCost(modelId)
  // A Pro node's id is its model's, the price of one clip: with no quote, its run is counted from its rows. A row
  // with no live price counts at its listed one, which can be less than the run holds: never below the model's own.
  const { credits, unpricedRows } = countedFromRows(node, allNodes, edges, cachedCost)
  const whole = unpricedRows.length === 0 ? credits : Math.max(credits, cached ?? 0)
  if (whole > 0) return whole
  if (modelId === STILL_VIDEO_RATE) {
    const seconds = audioIsolationQuotedSec(node, allNodes, edges, rerunIds)
    return stillVideoCredits(cached ?? 2, node.data.resolution, seconds ?? 60)
  }
  if (cached !== undefined) return cached
  // A metered key the server refuses to price (a model with no rate, R49): the run would be refused,
  // so it is priced nowhere here — never at a NODE_CREDIT_COSTS row or the node's tier estimate.
  if (isModelRefused(modelId)) return 0
  // Cold cache: prefer the row for the identifier this run will actually
  // reserve on. `getModelIdentifier` is already renderer- and graph-aware
  // (add-captions:kinetic vs add-captions), so skipping straight to the node
  // type quoted the cheap variant's price for a run that reserves the dear one.
  const row = NODE_CREDIT_COSTS[modelId]
  if (row !== undefined) return row
  // Then the node's own estimate (a Component's published price, a Video
  // Analysis bucket, …) — what the badge and the app runner always read, so
  // the confirm cannot quote a different cold-cache figure (decided
  // 2026-10-07). A node priced nowhere keeps the 1-credit floor.
  const own = estimateNodeCredits({ id: node.id, type: node.type, data: node.data as Record<string, unknown> }, edges, allNodes, rerunIds)
  return own > 0 ? own : (NODE_CREDIT_COSTS[node.type ?? ""] ?? 1)
}

/** The total of a run's lines. */
export function sumRunCreditLines(lines: readonly RunCreditLine[]): number {
  return lines.reduce((sum, line) => sum + line.credits, 0)
}

export function estimateRunCredits(
  executable: WorkflowNode[],
  allNodes: WorkflowNode[],
  edges: WorkflowEdge[],
  cachedCost: (modelId: string) => number | undefined,
  engine?: RunEngine,
): number {
  return sumRunCreditLines(estimateRunCreditLines(executable, allNodes, edges, cachedCost, engine))
}

// ---------------------------------------------------------------------------
// Use-case nodes (Tighten Episode, decided 2026-10-13)
// ---------------------------------------------------------------------------

interface ExpandedGraph {
  readonly expansion: UseCaseExpansion<WorkflowNode, WorkflowEdge>
  readonly nodes: WorkflowNode[]
  readonly edges: WorkflowEdge[]
}

/**
 * The graph with every use-case node replaced by the chain it builds, wired to
 * its real source — `@nodaro/render-rules`' `expandUseCaseNodes`, the one
 * expansion the server's run estimate and the listing read too, at its default
 * (`first-run`: a review-on node up to its preview; a node running its Render
 * final: its final chain from the render on, no fee). In the editor's node and
 * edge shape (inner ids are `<node>::<id>`). `null` when there is none.
 */
/**
 * The editor viewer's expansion flags: several recordings and a master only
 * for a viewer who may use Speaker Map, an `auto` framing source as the even
 * split only for one Speaker Frames is withheld from — so the run reads what
 * the quote prices, and every editor surface that names a run's steps (the
 * Render final footer) names the ones the quote prices.
 */
export function usecaseEditorExpandOptions(): { readonly multicam: boolean; readonly framesWithheld?: true } {
  return { multicam: usecaseMulticamOffered(), ...(usecaseFramesWithheld() ? { framesWithheld: true as const } : {}) }
}

function expandedForEditor(nodes: WorkflowNode[], edges: WorkflowEdge[]): ExpandedGraph | null {
  const expansion = expandUseCaseNodes(nodes, edges, usecaseEditorExpandOptions())
  if (!expansion.expanded) return null
  return {
    expansion,
    nodes: expansion.nodes.map((n) => ("position" in n ? n : ({ ...n, position: { x: 0, y: 0 } } as unknown as WorkflowNode))),
    edges: expansion.edges.map((e, i) => ("id" in e && e.id ? e : ({ ...e, id: `uc-x-${i}` } as unknown as WorkflowEdge))),
  }
}

/** Whether the run of use-case node `nodeId` pays its fee (a Render final does not: the run it finishes did). */
const paysFee = (expanded: ExpandedGraph, nodeId: string): boolean => expanded.expansion.fees.some((f) => f.nodeId === nodeId)

/**
 * What a run of `executable` executes on the expanded graph: a use-case node's
 * inner steps in its place. Only executable steps — an unwired node keeps its
 * placeholder recording, which hands on a file and runs nothing (the server
 * prices it at nothing too).
 */
function expandedRun(executable: WorkflowNode[], expanded: ExpandedGraph): WorkflowNode[] {
  const runIds = withUseCaseMembers(new Set(executable.map((n) => n.id)), expanded.expansion.members)
  return expanded.nodes.filter((n) => runIds.has(n.id) && isExecutableNode(n))
}

/**
 * The run's lines on the expanded graph, a use-case node's inner steps folded
 * into ONE line of its own: its steps (each at the runs it makes — an Each wire
 * into the node fans its steps out already) plus its fee once per run the node
 * makes (the server's `usecaseFeesTotal`) — none for a Render final, which
 * finishes a run that paid it. Every other node keeps its line,
 * priced on the expanded graph — a step after the node reads the chain's render.
 */
function usecaseRunLines(
  executable: WorkflowNode[],
  allNodes: WorkflowNode[],
  rawEdges: WorkflowEdge[],
  expanded: ExpandedGraph,
  cachedCost: (modelId: string) => number | undefined,
  engine: RunEngine,
): RunCreditLine[] {
  const inner = new Map(
    estimateRunCreditLines(expandedRun(executable, expanded), expanded.nodes, expanded.edges, cachedCost, engine).map((l) => [l.nodeId, l] as const),
  )
  const edges = carriedEdges(allNodes, rawEdges)
  const rerunIds = runIdsOf(executable, engine)
  return executable.flatMap((node): RunCreditLine[] => {
    const type = node.type
    if (!isUseCaseNodeType(type)) {
      const line = inner.get(node.id)
      return line ? [line] : []
    }
    const members = expanded.expansion.members.get(node.id) ?? []
    const steps = members.reduce((sum, id) => sum + (inner.get(id)?.credits ?? 0), 0)
    const estimate = members.some((id) => inner.get(id)?.estimate === true)
    // An inner step the server refuses to price: the node's line leaves it out, and says so.
    const unpriced = runLinesUnpriced(members.flatMap((id) => inner.get(id) ?? []))
    const quantity = { ...getCostFactors(node, allNodes, edges, rerunIds), units: 1, unitKind: null }
    const feeId = usecaseFeeCreditId(type)
    const fee = !paysFee(expanded, node.id) ? 0 : cachedCost(feeId) ?? NODE_CREDIT_COSTS[feeId] ?? USE_CASE_FEE_STATIC_CREDITS
    return [{
      nodeId: node.id,
      label: runNodeLabel(node),
      quantity,
      credits: steps + fee * quantity.fanOut,
      ...(estimate ? { estimate: true as const } : {}),
      ...(unpriced ? { unpriced: true as const, ...(unpriced.message ? { unpricedMessage: unpriced.message } : {}) } : {}),
    }]
  })
}

/**
 * What a Run of use-case node `nodeId` alone is quoted at — its line of the
 * run's own estimate, so the node's pill and Run button, the Execute badge,
 * the confirm and the precheck can never disagree. 0 for any other node.
 */
export function usecaseNodeCredits(
  nodeId: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  cachedCost: (modelId: string) => number | undefined,
): number {
  const node = nodes.find((n) => n.id === nodeId)
  if (!node || !isUseCaseNodeType(node.type)) return 0
  return estimateRunCreditLines([node], nodes, edges, cachedCost, "browser").find((l) => l.nodeId === nodeId)?.credits ?? 0
}

import { countRefModalityEdges } from "@nodaro/shared/workflow"
import {
  VideoProRunRefusedError, editVideoProLevers, editVideoProPricingArgs, generateVideoProLevers, generateVideoProPricingArgs, generateVideoProReserveBase, generateVideoProRouteArgs,
} from "../../lib/generate-video-pro-run.js"
import { isSourceNode } from "../../services/workflow-engine/execution-graph.js"
import { heldNodeOutput } from "../../services/workflow-engine/output-extractor.js"
import type { ChargedPriceTable, EstimateEdge, EstimateNode } from "./credits.js"
import { editVideoProPricingFrom, probeEditedVideo, type EditVideoProPricing } from "./edit-video-pro-credits.js"
import { generateVideoProPricingFrom } from "./generate-video-pro-credits.js"
import { PriceNotConfiguredError } from "./price-not-configured.js"
import type { RefVideoRowBase } from "./seedance2-ref-video-credits.js"
import { cachedByUrl, knownClipUrl, readWithin } from "./upload-clip-lengths.js"

/**
 * What a Generate Video Pro or an Edit Video Pro node holds when its workflow
 * runs, for every estimate of a saved graph: the closed form the run reserves
 * with, over the levers its payload carries (lib/generate-video-pro-run.ts)
 * and the rows of the estimate's price table, or the route's figure where the
 * admin routed the model for the service. credits.ts reads this module, so it
 * hands the code's own rows in (`codeRow`) and is never imported here.
 */

/** The video each Edit Video Pro node cuts into, as its file reads, by the node's id. */
export type EditedVideos = ReadonlyMap<string, NonNullable<EditVideoProPricing["probe"]>>

/** The longest an estimate waits for the files of the videos its nodes edit; one not read by then is priced as unknown. */
const EDITED_VIDEOS_WITHIN_MS = 10_000

/** One file's size and length, cached; null when it could not be read in the time an estimate has. */
const editedVideoOf = cachedByUrl((url) => probeEditedVideo(url, AbortSignal.timeout(EDITED_VIDEOS_WITHIN_MS)), (video) => video === null)

/**
 * The credits `node` (as its run reads it: `videoNodeAsRun`, the settings other
 * nodes give it) holds, or undefined for any other node — and for a run priced
 * nowhere, whose own row then stands as for any node. A run its own price
 * refuses stops before it holds anything: 0.
 */
export function videoProEstimateCredits(node: EstimateNode, edges: ReadonlyArray<EstimateEdge> | undefined, prices: ChargedPriceTable, codeRow: RefVideoRowBase): number | undefined {
  if (node.type !== "generate-video-pro" && node.type !== "edit-video-pro") return undefined
  const data = node.data ?? {}
  try {
    return node.type === "generate-video-pro" ? generateCredits(node, data, edges, prices, codeRow) : editCredits(node, data, prices, codeRow)
  } catch (err) {
    if (err instanceof VideoProRunRefusedError) return 0
    if (err instanceof PriceNotConfiguredError) return undefined
    throw err
  }
}

function generateCredits(node: EstimateNode, data: Record<string, unknown>, edges: ReadonlyArray<EstimateEdge> | undefined, prices: ChargedPriceTable, codeRow: RefVideoRowBase): number {
  const given = generateVideoProLevers(data)
  // A listing stands for the lengths its app's users type: a sample text that names none is priced as no length set.
  const levers = prices.listing && Number.isNaN(given.duration) ? { ...given, duration: undefined } : given
  // The default route's rows: a routed model's are the route's in the table itself.
  const rows = prices.unrouted ?? prices
  const pricing = generateVideoProPricingFrom(generateVideoProPricingArgs(levers), { code: codeRow, stored: (id) => rows.base(id) })
  const extendVideoUrl = node.id !== undefined && countRefModalityEdges(edges ?? [], node.id, "video") > 0
  const routed = levers.planOnly ? undefined : prices.routedProRun?.({ service: "generate-video-pro", pricing, args: generateVideoProRouteArgs({ ...levers, extendVideoUrl }) })
  return routed ?? prices.charge(node.type, generateVideoProReserveBase(levers, pricing))
}

function editCredits(node: EstimateNode, data: Record<string, unknown>, prices: ChargedPriceTable, codeRow: RefVideoRowBase): number | undefined {
  const args = editVideoProPricingArgs(editVideoProLevers(data))
  if (!args) return undefined
  // A video not read (made in this run, replaced by an app's user, unreadable): the most the edit can hold.
  const pricing = editVideoProPricingFrom(args, (node.id === undefined ? undefined : prices.editedVideos?.get(node.id)) ?? null, codeRow)
  // The run refuses a span past the end of its video.
  if (pricing.spanExceedsSource) return 0
  return prices.routedProRun?.({ service: "edit-video-pro", pricing, provider: args.provider }) ?? prices.charge(node.type, pricing.reserveBase)
}

/**
 * `prices` with the videos the graph's Edit Video Pro nodes cut into, read off
 * their files as the run's reservation reads them: an upload, the take of a
 * node outside `rerunIds` (it keeps what it made), or the node's own video.
 * Each file is read once, however many nodes edit it. Not read, and so priced
 * at the most the edit can hold: a video this run makes, one in `replaceable`
 * (the app user's file takes its place), and one that does not answer in time.
 */
export async function withEditedVideos(
  prices: ChargedPriceTable,
  nodes: ReadonlyArray<EstimateNode>,
  edges: ReadonlyArray<EstimateEdge> | undefined,
  rerunIds: ReadonlySet<string>,
  replaceable?: ReadonlySet<string>,
): Promise<ChargedPriceTable> {
  const files = nodes.flatMap((node) => {
    const url = node.type === "edit-video-pro" ? editedVideoUrl(node, nodes, edges ?? [], rerunIds, replaceable) : undefined
    return url === undefined ? [] : [{ id: node.id!, url }]
  })
  const read = files.length === 0 ? undefined : await readWithin(files.map(({ url }) => url), editedVideoOf, EDITED_VIDEOS_WITHIN_MS)
  const editedVideos: EditedVideos = new Map(files.flatMap(({ id, url }) => {
    const video = read?.get(url)
    return video ? [[id, video] as const] : []
  }))
  if (editedVideos.size === 0) return prices
  return { ...prices, editedVideos, ...(prices.unrouted ? { unrouted: { ...prices.unrouted, editedVideos } } : {}) }
}

/** The file the node's run edits, where the graph already holds it (as the run reads it: the wired video, else the node's own). */
function editedVideoUrl(
  node: EstimateNode, nodes: ReadonlyArray<EstimateNode>, edges: ReadonlyArray<EstimateEdge>, rerunIds: ReadonlySet<string>, replaceable: ReadonlySet<string> | undefined,
): string | undefined {
  if (!node.id) return undefined
  const usable = (url: unknown): string | undefined => (typeof url === "string" && url.trim() !== "" ? url.trim() : undefined)
  const wire = edges.filter((e) => e.target === node.id && e.targetHandle === "video").at(-1)
  if (!wire) return usable(node.data?.videoUrl)
  const source = nodes.find((n) => n.id === wire.source)
  if (!source?.id || replaceable?.has(source.id)) return undefined
  // An upload hands its own file on in every run; any other source, a List of videos, hands on more than one size.
  if (isSourceNode(source.type)) return knownClipUrl(source)
  if (rerunIds.has(source.id)) return undefined
  return usable(heldNodeOutput({ id: source.id, type: source.type, data: source.data ?? {} }, wire.sourceHandle))
}

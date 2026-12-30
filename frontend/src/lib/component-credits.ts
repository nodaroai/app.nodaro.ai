/**
 * What a Component node's run costs: the one figure its badge, its Run buttons,
 * every total it is part of and the balance check read. The node stores its
 * component's price with every input given, a text as one line of words. What a
 * run is given can change that: some video models charge more from text than from
 * a picture, a text that fills a List makes a run of each of its lines, a voice is
 * priced by the length of its words. So the server is asked for the node's own run
 * (`askedComponentRun`) while an input is empty (nothing wired into it, nothing
 * set), and always for a component that takes a text. Every figure holds the
 * creator's fee, as the run is charged: `componentRunPrice` is the one place an
 * answer gets it.
 *
 * The answers live in the query cache, each under the very request it answers, and
 * every reader finds them there. Whoever shows a figure keeps them asked for: the
 * node (`useComponentCredits`), a run's total (`useComponentPrices`). A run's
 * confirmation and balance check wait for them (`componentPricesIn`,
 * ugc-run-estimate.ts).
 */
import { hashKey } from "@tanstack/react-query"
import { chosenComponentSettings } from "@nodaro/shared/apps"
import { estimateComponentCredits, type ComponentEstimate } from "@/lib/api"
import { listedAppCredits } from "@/lib/app-listing-price"
import { oncePerNode, pricedGraph } from "@/lib/priced-graph"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { RUN_WAITS_FOR_INPUT } from "@/lib/run-engine"
import { REFERENCE } from "@/lib/speech-estimate"
import { createWorkflowNode, expectNodeOf, isNodeOf } from "@/lib/workflow-node"
import type { ComponentNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"

type Wire = { readonly target: string; readonly targetHandle?: string | null }

/** How long a request stands before it is sent: a text typed into the node makes a new one with every letter. */
const SETTLE_MS = 400

/** Resolves once the request has stood `SETTLE_MS`; rejects when it is dropped first (a newer one took its place, or nothing shows its price any more). */
const settled = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, SETTLE_MS)
    signal.addEventListener("abort", () => {
      clearTimeout(timer)
      reject(signal.reason)
    }, { once: true })
  })

/** The component's picture inputs the node leaves empty, by id. */
export function emptyPictureInputs(nodeId: string, data: ComponentNodeData, edges: ReadonlyArray<Wire>): string[] {
  const wired = new Set(edges.flatMap((e) => (e.target === nodeId ? [e.targetHandle] : [])))
  return (data.componentMetadata?.inputs ?? []).flatMap((input) =>
    input.type === "image" && !wired.has(`in_${input.id}`) && !data.exposedSettings?.[`${input.id}:${input.fieldKey}`] ? [input.id] : [],
  )
}

/** A run of a Component node, as the server is asked for its price. */
export interface AskedComponentRun {
  /** The node, the words its text inputs are known to be given among its settings. */
  readonly data: ComponentNodeData
  /** The inputs it leaves empty, by id. */
  readonly empty: string[]
}

const takesText = (data: ComponentNodeData): boolean => (data.componentMetadata?.inputs ?? []).some((input) => input.type === "text")

const askedRunOf = oncePerNode((node, { nodes, edges }): AskedComponentRun | undefined => {
  const { id, data } = expectNodeOf(node, "component")
  if (!data.appSlug) return undefined
  const settings = { ...data.exposedSettings }
  const empty: string[] = []
  for (const input of data.componentMetadata?.inputs ?? []) {
    const key = `${input.id}:${input.fieldKey}`
    const wires = edges.filter((e) => e.target === id && e.targetHandle === `in_${input.id}`)
    const words = input.type === "text" ? wiredWords(wires, nodes) : wires.length > 0 ? undefined : ""
    if (words === undefined) delete settings[key]
    else if (words) settings[key] = words
    else if (!settings[key]) empty.push(input.id)
  }
  return empty.length > 0 || takesText(data) ? { data: { ...data, exposedSettings: settings }, empty } : undefined
})

/** The words a text input's wires bring, those of the last that brings any, as a run reads them; "" when none does. Undefined when a run is still to write some of them. */
function wiredWords(wires: readonly WorkflowEdge[], nodes: readonly WorkflowNode[]): string | undefined {
  let words = ""
  for (const { source } of wires) {
    const from = nodes.find((n) => n.id === source)
    const text: unknown = isNodeOf(from, "text-prompt") && !(RUN_WAITS_FOR_INPUT in from.data) ? (from.data.text ?? "") : undefined
    if (typeof text !== "string" || REFERENCE.test(text)) return undefined
    words = text.trim() || words
  }
  return words
}

/**
 * The node's run as the server is asked for its price, read from the canvas around
 * it: an input with a wire is given what the wire brings, whatever is typed there.
 * Undefined when the stored price is that of its run: every input given, no text
 * among them.
 */
export const askedComponentRun = (nodeId: string, data: ComponentNodeData, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[]): AskedComponentRun | undefined =>
  askedRunOf(createWorkflowNode("component", data, { id: nodeId, position: { x: 0, y: 0 } }), pricedGraph(nodes, edges))

/**
 * What is set on the node, as a run of it sends it (component-executor.ts), so every
 * price is asked at what will run: a model, a sound or a size nobody chose
 * (`chosenComponentSettings`) and an input typed into and cleared again are not sent,
 * and the component keeps its own value there.
 */
export function sentSettings(metadata: ComponentNodeData["componentMetadata"] | undefined, settings: Record<string, unknown>): Record<string, unknown> {
  const inputs = new Set((metadata?.inputs ?? []).map((input) => `${input.id}:${input.fieldKey}`))
  const chosen = chosenComponentSettings(settings, metadata?.exposedSettings ?? [])
  return Object.fromEntries(Object.entries(chosen).filter(([key, value]) => value !== "" || !inputs.has(key)))
}

/** What a component's run is charged: the server's figures, each with the creator's fee the run pays. */
export type ComponentRunPrice = Omit<ComponentEstimate, "creatorFee">

/** Asks what a run of the component is charged at these settings. */
export async function componentRunPrice(...asked: Parameters<typeof estimateComponentCredits>): Promise<ComponentRunPrice> {
  const { creatorFee, ...priced } = await estimateComponentCredits(...asked)
  if (!creatorFee) return priced
  const withFee = (credits: number) => listedAppCredits({ base: credits }, { enabled: true, ...creatorFee })
  return {
    ...priced,
    estimatedCredits: withFee(priced.estimatedCredits),
    ...(priced.estimatedCreditsWithoutPictures !== undefined ? { estimatedCreditsWithoutPictures: withFee(priced.estimatedCreditsWithoutPictures) } : {}),
  }
}

/** The key of what one component costs with these inputs left empty: at `settings`, or (without them) at any. */
const priceKey = (data: ComponentNodeData | undefined, emptyInputs: readonly string[], settings?: object) =>
  queryKeys.credits.component({ appSlug: data?.appSlug, pinnedVersion: data?.pinnedVersion || undefined, emptyInputs: hashKey(emptyInputs) }, settings)

/** The component's price with everything the node has set, its texts too, and these inputs left empty. */
export function componentEstimateQuery(data: ComponentNodeData | undefined, emptyInputs: string[]) {
  const exposedSettings = sentSettings(data?.componentMetadata, data?.exposedSettings ?? {})
  const request = { appSlug: data?.appSlug ?? "", pinnedVersion: data?.pinnedVersion || undefined, exposedSettings, emptyInputs }
  return {
    queryKey: priceKey(data, emptyInputs, exposedSettings),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      await settled(signal)
      return componentRunPrice(request, { signal })
    },
    staleTime: 30_000,
    retry: false as const,
  }
}

/** What the server is asked for the components among `executable`, in the graph their run reads: each question once. */
export function componentPriceQueries(
  executable: readonly WorkflowNode[],
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): ReturnType<typeof componentEstimateQuery>[] {
  const asked = new Map<string, ReturnType<typeof componentEstimateQuery>>()
  for (const node of executable) {
    const run = isNodeOf(node, "component") ? askedComponentRun(node.id, node.data, nodes, edges) : undefined
    if (!run) continue
    const query = componentEstimateQuery(run.data, run.empty)
    asked.set(hashKey(query.queryKey), query)
  }
  return [...asked.values()]
}

/**
 * The newest answer for the node's component with these inputs left empty, whatever
 * its settings and its texts were: what the figure holds while one that just changed
 * is priced (`componentCreditsNow`).
 */
export function lastComponentAnswer(data: ComponentNodeData, emptyInputs: readonly string[]): ComponentRunPrice | undefined {
  const answered = queryClient.getQueryCache().findAll({ queryKey: priceKey(data, emptyInputs) }).filter((q) => q.state.data !== undefined)
  return answered.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state.data as ComponentRunPrice | undefined
}

/**
 * The price of a run the server was asked for: the stored one until it answers, and
 * never below that. Only its words can make a run cheaper, so for a component that
 * takes a text the answer is the price; not where the length of a recording adds to
 * it, which the stored price counts at its longest and the answer does not know.
 */
export function componentRunCredits(data: ComponentNodeData, priced: ComponentRunPrice | undefined): number {
  const answer = priced?.estimatedCreditsWithoutPictures ?? priced?.estimatedCredits ?? 0
  return answer > 0 && takesText(data) && !priced?.estimatedCreditsGrowWithLength ? answer : Math.max(data.estimatedCredits ?? 0, answer)
}

/**
 * The figure of a run whose own price may still be missing: asked for, or refused. Until
 * it is there, the most of the stored price and the last answer: the words may have
 * changed since that one, and more of them can make more runs than it counted.
 */
export function componentCreditsNow(data: ComponentNodeData, run: AskedComponentRun, priced: ComponentRunPrice | undefined): number {
  return priced ? componentRunCredits(data, priced) : Math.max(data.estimatedCredits ?? 0, componentRunCredits(data, lastComponentAnswer(run.data, run.empty)))
}

/** The figure the node shows (`useComponentCredits`), for a reader outside React. With no wires known, the stored price. */
export function getCachedComponentCredits(nodeId: string, data: ComponentNodeData, edges: readonly WorkflowEdge[] | undefined, nodes: readonly WorkflowNode[] = []): number {
  const run = edges && askedComponentRun(nodeId, data, nodes, edges)
  if (!run) return data.estimatedCredits ?? 0
  return componentCreditsNow(data, run, queryClient.getQueryData<ComponentRunPrice>(componentEstimateQuery(run.data, run.empty).queryKey))
}

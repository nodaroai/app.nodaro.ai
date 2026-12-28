/**
 * What a Component node's run costs: the one figure its badge, its Run buttons,
 * every total it is part of and the balance check read. The node stores its
 * component's price with every picture given. Some video models charge more from
 * text than from a picture, so while one of its picture inputs is empty (nothing
 * wired into it, nothing set) the server is asked what a run without that picture
 * costs, and the figure is the dearer of the two. Both hold the creator's fee, as
 * the run is charged: `componentRunPrice` is the one place an answer gets it.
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
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { isNodeOf } from "@/lib/workflow-node"
import type { ComponentNodeData, WorkflowNode } from "@/types/nodes"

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

/** The key of what one component costs with these picture inputs left empty: at `settings`, or (without them) at any. */
const priceKey = (data: ComponentNodeData | undefined, emptyInputs: readonly string[], settings?: object) =>
  queryKeys.credits.component({ appSlug: data?.appSlug, pinnedVersion: data?.pinnedVersion || undefined, emptyInputs: hashKey(emptyInputs) }, settings)

/**
 * The component's price with everything the node has set (a typed text included:
 * a voice is priced by the length of its text), these picture inputs left empty.
 */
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

/** What the server is asked for the components among `nodes` that leave a picture out, each question once. */
export function componentPriceQueries(nodes: readonly WorkflowNode[], edges: ReadonlyArray<Wire>): ReturnType<typeof componentEstimateQuery>[] {
  const asked = new Map<string, ReturnType<typeof componentEstimateQuery>>()
  for (const node of nodes) {
    if (!isNodeOf(node, "component") || !node.data.appSlug) continue
    const empty = emptyPictureInputs(node.id, node.data, edges)
    if (empty.length === 0) continue
    const query = componentEstimateQuery(node.data, empty)
    asked.set(hashKey(query.queryKey), query)
  }
  return [...asked.values()]
}

/**
 * The newest answer for the node's component with these inputs left empty, whatever
 * its settings were: what the figure holds while a setting just changed is priced,
 * rather than dropping to the price with the pictures.
 */
export function lastComponentAnswer(data: ComponentNodeData, emptyInputs: readonly string[]): ComponentRunPrice | undefined {
  const answered = queryClient.getQueryCache().findAll({ queryKey: priceKey(data, emptyInputs) }).filter((q) => q.state.data !== undefined)
  return answered.sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state.data as ComponentRunPrice | undefined
}

/** The price of a run that leaves a picture out: never below the stored one, which it is until the server answers. */
export const creditsWithoutPictures = (data: ComponentNodeData, priced: ComponentRunPrice | undefined): number =>
  Math.max(data.estimatedCredits ?? 0, priced?.estimatedCreditsWithoutPictures ?? priced?.estimatedCredits ?? 0)

/** The figure the node shows (`useComponentCredits`), for a reader outside React. With no wires known, the stored price. */
export function getCachedComponentCredits(nodeId: string, data: ComponentNodeData, edges: ReadonlyArray<Wire> | undefined): number {
  const empty = edges ? emptyPictureInputs(nodeId, data, edges) : []
  if (empty.length === 0) return data.estimatedCredits ?? 0
  return creditsWithoutPictures(data, queryClient.getQueryData<ComponentRunPrice>(componentEstimateQuery(data, empty).queryKey) ?? lastComponentAnswer(data, empty))
}

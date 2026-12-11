import { useCallback, useSyncExternalStore } from "react"
import type { QueryCache, QueryCacheNotifyEvent } from "@tanstack/react-query"
import { BILLING_SURFACE_QUERY_KEY, type BillingSurface } from "@/lib/billing-surface"
import { labelWithoutProviderMentions, withoutProviderMentions } from "@/lib/provider-names"
import { runtimeProviderDetailsHidden } from "@/lib/runtime-config"

/**
 * Whether this deployment hides its provider details. /config.js says so from
 * the first render (`runtimeProviderDetailsHidden`); else the billing surface
 * the app already cached under `BILLING_SURFACE_QUERY_KEY` does
 * (`providerDetailsHidden`), never fetched here. `useBillingSurface()` loads it
 * on every shell (the sidebar, the editor, the app runner); until one of the
 * two says so, this answers `false`, as every deployment that does not hide
 * them does.
 *
 * For the code that cannot ask `useProviderDetailsHidden()`: the text funnels
 * every component shares (the dictionary, the model descriptions) and the
 * screens rendered without a query client in their tests. It reads the query
 * cache directly, so it needs no provider, and it re-renders its callers when
 * the surface arrives.
 *
 * The app's query client is imported once this module has loaded, never with
 * it: the dictionary (lib/i18n) imports this module, so a static import would
 * build the client in every module that translates, and a test that mocks
 * @tanstack/react-query without its QueryClient could not load the dictionary.
 */

let hidden = false
const listeners = new Set<() => void>()

function notify(): void {
  listeners.forEach((listener) => listener())
}

function isSurfaceKey(key: readonly unknown[]): boolean {
  return key.length === BILLING_SURFACE_QUERY_KEY.length && BILLING_SURFACE_QUERY_KEY.every((part, i) => key[i] === part)
}

function hiddenIn(data: unknown): boolean {
  return (data as Partial<BillingSurface> | undefined)?.providerDetailsHidden === true
}

function onCacheEvent(event: QueryCacheNotifyEvent): void {
  // A surface dropped from the cache keeps the last answer: the setting is the deployment's and does not change while the page is open.
  if (event.type !== "added" && event.type !== "updated") return
  if (!isSurfaceKey(event.query.queryKey)) return
  const data: unknown = event.query.state.data
  if (data === undefined || hiddenIn(data) === hidden) return
  hidden = hiddenIn(data)
  notify()
}

/** Follows the surface in the app's query cache from now on, starting from what it holds already. */
function followSurface(cache: QueryCache): void {
  cache.subscribe(onCacheEvent)
  const data: unknown = cache.find({ queryKey: BILLING_SURFACE_QUERY_KEY, exact: true })?.state.data
  if (data === undefined || hiddenIn(data) === hidden) return
  hidden = hiddenIn(data)
  notify()
}

void import("@/lib/query-client").then(
  ({ queryClient }) => {
    try {
      followSurface(queryClient.getQueryCache())
    } catch {
      // A test that stands a stub in for the query client has no cache: nothing is hidden there.
    }
  },
  () => {
    // A test whose @tanstack/react-query has no QueryClient builds no query client: nothing is hidden there.
  },
)

/** Non-React: whether /config.js or the cached surface says this deployment hides its provider details. */
export function providerDetailsHiddenNow(): boolean {
  return runtimeProviderDetailsHidden() === true || hidden
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const configuredBeforeHydration = (): boolean => runtimeProviderDetailsHidden() === true

/** The hook twin of {@link providerDetailsHiddenNow}; needs no QueryClientProvider. */
export function useProviderDetailsHiddenFromCache(): boolean {
  return useSyncExternalStore(subscribe, providerDetailsHiddenNow, configuredBeforeHydration)
}

/** A sentence the app wrote, as this deployment shows it: the same string unless it hides its provider details. */
export function providerSafeCopy(text: string, providerDetailsHidden: boolean = providerDetailsHiddenNow()): string {
  return providerDetailsHidden ? withoutProviderMentions(text) : text
}

/** A label or a short description (a noun phrase), as this deployment shows it. */
export function providerSafeLabel(text: string, providerDetailsHidden: boolean = providerDetailsHiddenNow()): string {
  return providerDetailsHidden ? labelWithoutProviderMentions(text) : text
}

/** Hook: {@link providerSafeLabel} bound to the setting; a new function when the setting arrives. */
export function useProviderSafeLabel(): (text: string) => string {
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  return useCallback((text: string) => providerSafeLabel(text, providerDetailsHidden), [providerDetailsHidden])
}

import { useCallback } from "react"
import { getModel } from "@nodaro/shared/model-catalog"
import { providerDetailsHiddenNow, providerSafeLabel, useProviderDetailsHiddenFromCache } from "@/lib/provider-details-cache"

/**
 * The one way the app reads a catalog model's name or description to show it.
 *
 * The catalog (`MODEL_CATALOG`, `@nodaro/shared`) is written for the platform
 * and its published package, and a few of its texts say which provider serves
 * a model ("Runway (via KIE)", "… routed through KIE."). A deployment that hides
 * its provider details shows them without that (lib/provider-names.ts, the same
 * phrases the server drops from the model text it serves); every other one
 * shows the catalog's text as written, the same string.
 *
 * A screen never reads `getModel(id).label` or `.description` itself:
 * lib/__tests__/catalog-model-text-sites.test.ts fails a read that skips this.
 */

/** The name of catalog model `id` as this deployment shows it; `id` itself for a model the catalog does not know. */
export function catalogModelLabel(id: string, providerDetailsHidden: boolean = providerDetailsHiddenNow()): string {
  const label = getModel(id)?.label
  return label === undefined ? id : shownCatalogText(label, providerDetailsHidden)
}

/** The description of catalog model `id` as this deployment shows it; undefined for a model the catalog does not know. */
export function catalogModelDescription(
  id: string,
  providerDetailsHidden: boolean = providerDetailsHiddenNow(),
): string | undefined {
  const description = getModel(id)?.description
  return description === undefined ? undefined : shownCatalogText(description, providerDetailsHidden)
}

/**
 * A catalog label or description that a shared builder read off the catalog
 * (a model tree's variant, `buildModelTree`), as this deployment shows it.
 */
export function shownCatalogText(text: string, providerDetailsHidden: boolean = providerDetailsHiddenNow()): string {
  return providerSafeLabel(text, providerDetailsHidden)
}

/** Hook: {@link catalogModelLabel} bound to the setting; a new function when the setting arrives. */
export function useCatalogModelLabel(): (id: string) => string {
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  return useCallback((id: string) => catalogModelLabel(id, providerDetailsHidden), [providerDetailsHidden])
}

/** Hook: {@link shownCatalogText} bound to the setting; a new function when the setting arrives. */
export function useShownCatalogText(): (text: string) => string {
  const providerDetailsHidden = useProviderDetailsHiddenFromCache()
  return useCallback((text: string) => shownCatalogText(text, providerDetailsHidden), [providerDetailsHidden])
}

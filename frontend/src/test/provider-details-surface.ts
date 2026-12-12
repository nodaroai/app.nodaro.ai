import { act } from "@testing-library/react"
import { queryClient } from "@/lib/query-client"
import { BILLING_SURFACE_DEFAULT, BILLING_SURFACE_QUERY_KEY } from "@/lib/billing-surface"

/**
 * Leaves the deployment's billing surface in the app's query cache as
 * `useBillingSurface()` does once it has loaded: a deployment that hides its
 * provider details, or one that does not. Every reader of the setting
 * (lib/provider-details-cache.ts) follows it. A test that hides them shows
 * them again after itself.
 */
export function standProviderDetailsHidden(hidden: boolean): void {
  act(() => {
    queryClient.setQueryData(
      BILLING_SURFACE_QUERY_KEY,
      hidden ? { ...BILLING_SURFACE_DEFAULT, providerDetailsHidden: true } : BILLING_SURFACE_DEFAULT,
    )
  })
}

import { useBillingSurface } from "@/hooks/use-billing-surface"
import { runtimeProviderDetailsHidden } from "@/lib/runtime-config"

/**
 * Whether this deployment hides its provider details — which provider served a
 * generation, what it cost, the routing between providers — from everyone who
 * uses it, its admins included (the server's `HIDE_PROVIDER_DETAILS`). Two say
 * so, and either is enough: /config.js from the first render
 * (`runtimeProviderDetailsHidden`), and `GET /v1/billing/surface` once it has
 * loaded. The server is the gate: it neither serves the screens nor answers
 * the fields there. The admin site reads this only to leave out what the
 * server will not answer. Until one of them says so it is `false`, as on every
 * deployment that does not hide them.
 */
export function useProviderDetailsHidden(): boolean {
  const { surface } = useBillingSurface()
  return runtimeProviderDetailsHidden() === true || surface.providerDetailsHidden === true
}

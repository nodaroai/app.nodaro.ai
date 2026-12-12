import type { ReactNode } from "react"
import { useBillingSurface } from "@/hooks/use-billing-surface"
import { useProviderDetailsHidden } from "@/hooks/use-provider-details-hidden"
import { runtimeProviderDetailsHidden } from "@/lib/runtime-config"
import { ProviderDetailsHiddenNotice } from "./provider-details-hidden-notice"

/**
 * Whether the deployment hides its provider details, as far as is known yet:
 * `hidden` once /config.js or the surface says so; `shown` once /config.js was
 * written without saying so, or the surface has answered without saying so;
 * `unknown` while neither has (no written /config.js, and the surface still
 * loading). Where the surface cannot be read, the details are shown as on
 * every other deployment, unless /config.js said they are hidden.
 */
function useProviderDetailsAnswer(): "hidden" | "shown" | "unknown" {
  const { isLoading } = useBillingSurface()
  const hidden = useProviderDetailsHidden()
  const configured = runtimeProviderDetailsHidden()
  if (hidden || configured === true) return "hidden"
  return configured === false || !isLoading ? "shown" : "unknown"
}

/**
 * An admin page whose every figure names a provider, what it cost or the
 * routing between providers. Where the deployment hides its provider details
 * the server serves none of that page's data, so the page says so
 * (`ProviderDetailsHiddenNotice`) and its body, the part that asks for the
 * data, is never mounted.
 *
 * Such a page is reached by its address (the menu does not list it there), so
 * it is often opened before the deployment's surface has answered whether the
 * details are hidden. /config.js answers from the first render; where it
 * cannot (a dev server, a /config.js that was not written), nothing is mounted
 * until the surface has answered: no request the server would refuse goes
 * out, and nothing (a copy stored in the browser included) is shown for a
 * moment.
 */
export function ProviderDetailPage({ title, children }: { readonly title?: string; readonly children: ReactNode }) {
  const answer = useProviderDetailsAnswer()
  if (answer === "hidden") return <ProviderDetailsHiddenNotice title={title} />
  return answer === "shown" ? <>{children}</> : null
}

/**
 * For a page that stays but leaves some figures out where the deployment hides
 * its provider details (a supplier's name, a provider's cost, a word about the
 * routing): whether it may show them. Only once it is known that the
 * deployment does not hide them (from /config.js at the first render, else
 * from the surface), so a page never shows one for a moment while it loads.
 */
export function useProviderDetailsShown(): boolean {
  return useProviderDetailsAnswer() === "shown"
}

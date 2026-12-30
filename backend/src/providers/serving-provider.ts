/**
 * Which provider of the platform's own chain runs a model, answered without
 * running anything: the walk the router makes (router.ts `walkChainAndExecute`
 * over the chain `buildRoutingDecision` builds), whose first provider that
 * declares the model serves it. For a screen that names that provider (a
 * plugin's admin panel, `tk.providers.defaultFor`).
 *
 * Each provider in the chain is asked through `providerInfoInForce`
 * (providers/declared.ts): the registry where this process holds the provider
 * (the video worker registers them all at boot), else the provider's own
 * declaration under the key rule registration follows (the API server holds a
 * provider only once a key change registered it there). So both processes
 * give one answer, and a provider whose key is not in force serves nothing in
 * either. It reads declarations only: no provider client is reached.
 *
 * `model` is the id the router is handed (a provider's `supportedModels`
 * entry). An id a handler resolves before the router (an alias, a retired id
 * it maps onward) and a model a handler calls without the router answer
 * null. With the Nodaro Cloud connection registered here and put first in the
 * chain (its precedence "nodaro"), it is the answer for what it serves. Not
 * seen: a send an alternate route takes over (the route's own choice, made
 * per request), and the runs of a model its first provider leaves to the next
 * one (`ProviderInfo.takesRun`: Kling 3 Omni's frames sent together with
 * reference images). The answer is of the model, so it names the first.
 */
import { buildRoutingDecision } from "./config.js"
import { providerInfoInForce } from "./declared.js"
import type { ProviderCapability, ProviderInfo } from "./provider.interface.js"
import { declaresModel } from "./registry.js"

/** The provider that runs `model` for `capability` on the platform's own chain, or null when none of it does. */
export async function defaultProviderOf(capability: ProviderCapability, model: string): Promise<ProviderInfo | null> {
  const { providerChain } = await buildRoutingDecision(capability, model)
  for (const id of providerChain) {
    const info = providerInfoInForce(id)
    if (info && declaresModel(info, capability, model)) return info
  }
  return null
}

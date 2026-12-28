import type { ProviderCapability, ProviderInfo, ProviderRun } from "./provider.interface.js"

/**
 * Whether a provider's declaration lists `model` for `capability`, and takes
 * `run` of it: the test the router's walk makes of each provider in the chain
 * (`supportsModel`). A capability the declaration does not have (an unknown
 * one included) lists nothing. Without a run (a question about the model, not
 * about one run of it) the list alone answers.
 */
export function declaresModel(info: ProviderInfo, capability: ProviderCapability, model: string, run?: ProviderRun): boolean {
  const models: unknown = Object.hasOwn(info.supportedModels, capability) ? info.supportedModels[capability] : undefined
  if (!Array.isArray(models) || !models.includes(model)) return false
  return run === undefined || info.takesRun === undefined || info.takesRun(capability, model, run)
}

interface RegisteredProvider {
  info: ProviderInfo
  instance: unknown // The actual provider object implementing capability interfaces
}

class ProviderRegistry {
  private providers = new Map<string, RegisteredProvider>()

  // Register a provider
  register(info: ProviderInfo, instance: unknown): void {
    this.providers.set(info.id, { info, instance })
    console.log(
      `[ProviderRegistry] Registered: ${info.name} (${info.capabilities.join(", ")})`
    )
  }

  // Remove a provider — the router skips unregistered providers, so this is
  // how a cleared key stops a provider from claiming models it can no longer
  // serve. No-op for an unknown id.
  unregister(providerId: string): void {
    if (this.providers.delete(providerId)) {
      console.log(`[ProviderRegistry] Unregistered: ${providerId}`)
    }
  }

  // Get a specific provider by id
  getProvider(providerId: string): unknown | null {
    return this.providers.get(providerId)?.instance ?? null
  }

  // Get provider info
  getProviderInfo(providerId: string): ProviderInfo | null {
    return this.providers.get(providerId)?.info ?? null
  }

  // Find all providers that support a capability
  getProvidersForCapability(
    capability: ProviderCapability
  ): Array<{ id: string; instance: unknown }> {
    const result: Array<{ id: string; instance: unknown }> = []
    for (const [id, provider] of this.providers) {
      if (provider.info.capabilities.includes(capability)) {
        result.push({ id, instance: provider.instance })
      }
    }
    return result
  }

  // Check if a specific provider supports a specific model for a capability,
  // and takes the given run of it
  supportsModel(
    providerId: string,
    capability: ProviderCapability,
    model: string,
    run?: ProviderRun
  ): boolean {
    const provider = this.providers.get(providerId)
    return provider ? declaresModel(provider.info, capability, model, run) : false
  }

  // List all registered providers
  listProviders(): ProviderInfo[] {
    return Array.from(this.providers.values()).map((p) => p.info)
  }
}

// Singleton
export const providerRegistry = new ProviderRegistry()

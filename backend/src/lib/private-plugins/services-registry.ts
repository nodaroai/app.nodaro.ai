import type { PluginServices } from "./types.js"

/**
 * LEAF module (imports only a type): the merged `services` of the loaded
 * private plugins, set by every `loadPrivatePlugins()` outcome (load.ts) and
 * read by the core seams through `getPluginServices()`. Deliberately a module
 * singleton rather than threaded state: a seam (an auth hook, a billing
 * resolver) has no path back to the loader's return value, and both boot
 * paths that register seams — the API server and the workers — call
 * `loadPrivatePlugins()` exactly once at startup.
 *
 * Kept apart from load.ts (which re-exports the getter) so a seam that only
 * READS the services does not load the loader and, through it, the whole
 * plugin toolkit — the same split as engine-registry.ts / supports-registry.ts.
 */
let pluginServices: PluginServices = {}
/** Whether this process ran `loadPrivatePlugins()` at all (any outcome). */
let loaded = false

/**
 * The private plugins' service surface, or `{}` when no plugin provided one
 * (community/business, a plugin-version lag, or a load that failed under
 * `PRIVATE_MODULES=optional`). Core seams MUST treat an absent member as
 * "this feature does not exist here" and return their inert answer.
 */
export function getPluginServices(): PluginServices {
  return pluginServices
}

/**
 * Whether this process loaded the plugins (whatever the outcome — `{}` on a
 * community install is a load too). The standalone orchestrator never does:
 * a seam that runs there asks this container's API instead (the house models,
 * `lib/house-models-served.ts`), and must not read an empty `{}` here as
 * "the plugin serves nothing".
 */
export function pluginServicesLoaded(): boolean {
  return loaded
}

/** Written only by load.ts — every load outcome, and the gen-skills stand-in. */
export function setPluginServices(services: PluginServices): void {
  pluginServices = services
  loaded = true
}

let pluginJobTypes: readonly string[] = []
let pluginJobTypeSet: ReadonlySet<string> = new Set()

/** The job types the loaded plugins handle (their handlers' names): the services an admin may route a plugin's child jobs for. */
export function getPluginJobTypes(): readonly string[] {
  return pluginJobTypes
}

/**
 * Whether the loaded plugins handle jobs of this type (one of their handlers'
 * names). False in a process that loaded no plugin: community and business,
 * a failed load, and the standalone orchestrator, which never loads them.
 */
export function isPluginJobType(type: string): boolean {
  return pluginJobTypeSet.has(type)
}

/** Written only by load.ts, with every load outcome. */
export function setPluginJobTypes(types: readonly string[]): void {
  pluginJobTypes = Object.freeze([...types].sort())
  pluginJobTypeSet = new Set(pluginJobTypes)
}

/** Test seam: back to a process that never loaded the plugins (the standalone orchestrator). */
export function _resetPluginServicesForTests(): void {
  pluginServices = {}
  pluginJobTypes = []
  pluginJobTypeSet = new Set()
  loaded = false
}

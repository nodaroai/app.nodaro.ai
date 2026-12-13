// @registry-enumerates registers plugin prices into STATIC_CREDIT_COSTS (registerStaticCreditCosts checks each id against the whole table)
import type { FastifyInstance } from "fastify"
import { hasCredits } from "../config.js"
import { buildToolkit, toolkitForPlugin, type BuildToolkitOptions } from "./toolkit.js"
import { daemonListProblem } from "./daemons.js"
import {
  notePluginJobTypes,
  notePluginLoadFailed,
  registerPluginJobLanes,
  undeclaredPluginJobTypes,
} from "../concurrency-lanes/registry.js"
import type { LaneClass } from "../concurrency-lanes/types.js"
import { CONTRACT_VERSION } from "./types.js"
import type {
  NodaroPrivatePlugin,
  PluginAdminPanel,
  PluginDaemon,
  PluginEngines,
  PluginHandlerFn,
  PluginNodeVoiceReader,
  PluginServices,
  PluginSupports,
  PluginToolkit,
  PrivatePluginsModule,
  PromptTable,
  RecipeTable,
} from "./types.js"

/**
 * The ONLY place the `@nodaroai/cloud-plugins` package name literal appears
 * in this codebase. It's passed to `importer` as a plain string ARGUMENT —
 * never written as a statically-analyzable `import("@nodaroai/cloud-plugins")`
 * specifier — so `tsc` never tries to resolve it as a real module. The
 * package is proprietary and, per Stage 1, isn't installed in every
 * environment that type-checks this file: community/business builds (and
 * this file's own test suite) never install it; only cloud builds do, via
 * the Dockerfile registry install added in Task 12.
 */
const PRIVATE_PLUGINS_PACKAGE = "@nodaroai/cloud-plugins"

export interface LoadPrivatePluginsOpts {
  /**
   * Fastify app to register plugin routes on. When omitted, `registerRoutes`
   * is never called (handlers are still collected) — the video worker
   * process (Stage 1 Task 10) only needs handlers, not an HTTP app.
   */
  app?: FastifyInstance
  /**
   * The app the plugins' `tk.http.workerRequest` reaches, for a process with
   * no `app` of its own: the video worker passes `getWorkerApp`
   * (`worker-app.ts`). The loader never calls it — the worker warms it at
   * boot itself, once plugins loaded. Never registers routes —
   * only `app` does. When omitted, `workerRequest` is bound to `app`, and is
   * absent when neither is given.
   */
  workerApp?: () => Promise<FastifyInstance>
  /** Injectable for tests. Defaults to `process.exit`. */
  exit?: (code: number) => never
  /** Injectable for tests. Defaults to a real dynamic `import()`. */
  importer?: (name: string) => Promise<unknown>
  /**
   * Injectable override for the assembled toolkit. Defaults to
   * `buildToolkit()` (Task 9's real assembly). Lets Task 8's tests exercise
   * the loader without depending on Task 9.
   */
  toolkit?: PluginToolkit
  /**
   * Collect every plugin's `daemons(tk)` into `result.daemons`. ONLY the
   * daemon host (`plugin-daemons.ts`) sets this — the API server and the
   * workers never construct a daemon.
   */
  daemons?: boolean
}

export interface LoadPrivatePluginsResult {
  handlers: Record<string, PluginHandlerFn>
  loaded: string[]
  /**
   * Additive (S8). Merged from each loaded plugin's `engines(tk)` via
   * `Object.assign` — last write wins per named engine, mirroring how
   * `handlers` is already merged above.
   */
  engines: PluginEngines
  /**
   * Additive (S9). Merged from each loaded plugin's `prompts()` via
   * `Object.assign` — last write wins per key, mirroring `handlers`/`engines`.
   * ALSO forwarded into `ee/pipelines/llms/prompt-registry.ts` via
   * `applyPipelinePrompts()` (below) so every `run*()` wrapper's
   * `getPipelinePrompt()` call resolves. Still returned here too — kept for
   * callers that want to inspect what was loaded without reaching into ee/.
   */
  prompts: PromptTable
  /**
   * Merged from each loaded plugin's `services(tk)` — the capabilities core
   * SEAMS delegate to. Unlike `engines`/`handlers` (which the caller threads
   * into a worker), these are also published to a module-level accessor,
   * `getPluginServices()`, because a seam runs inside a request or a route
   * that has no reference to this result.
   */
  services: PluginServices
  /**
   * Merged from each loaded plugin's `recipes()` — last write wins per recipe
   * name. Also published to `getPluginRecipes()` (a leaf registry, so the
   * `get_recipe` MCP tool reads it without importing this loader's toolkit
   * graph).
   */
  recipes: RecipeTable
  /**
   * Merged from each loaded plugin's `supports()` — what the plugin's own
   * handlers can do (plugin → host). Read by the worker that runs those
   * handlers (`video-worker.ts` gates edit-plan modes on it). Also published
   * to `getPluginSupports()` (a leaf registry), which the API server's
   * `GET /v1/edit-plan/capabilities` reads at request time. Empty after a
   * failed load and on community/business: no plugin, nothing declared.
   */
  supports: PluginSupports
  /**
   * Present only when `opts.daemons` asked for it: every plugin's daemons,
   * in plugin order, already validated as a hostable list (unique, well-formed
   * names). Absent after a failed load — the host reads that as none.
   */
  daemons?: PluginDaemon[]
  /**
   * The loaded module's `pluginBuildId` (`@nodaroai/cloud-plugins@<version>`,
   * v0.7.3+), or null when it exports none. Present only after a successful
   * load; absent on community/business and after a failed load. The API
   * server records it per environment (`ee/lib/engine-environments.ts`).
   */
  pluginBuildId?: string | null
}

export { getPluginServices } from "./services-registry.js"
import { setPluginJobTypes, setPluginServices } from "./services-registry.js"
export { getPluginEngines } from "./engine-registry.js"
import { setPluginEngines } from "./engine-registry.js"
import { markingEngineFailures } from "../plugin-engine-failure.js"
export { getPluginRecipes } from "./recipe-registry.js"
import { setPluginRecipes } from "./recipe-registry.js"
export { getPluginSupports } from "./supports-registry.js"
import { setPluginSupports } from "./supports-registry.js"
import { setPluginNodeVoiceReaders } from "./node-voices-registry.js"
export { getPluginAdminPanels } from "./admin-panels-registry.js"
import { adminPanelOf, adminPanelProblem, setPluginAdminPanels } from "./admin-panels-registry.js"
import { adoptPluginContentChecker, adoptPluginSupplierLabels, clearContentChecker, registerContentCheckTools } from "../content-check.js"
import { adoptPluginProviderNames } from "../provider-names.js"
import { adoptUgcClipModels, clearUgcClipCeiling } from "./ugc-clip-ceiling-registry.js"
import { runOverlayChecksAfterPlugins } from "../overlay/after-plugins.js"

/**
 * Publish stand-in services without loading a plugin, for a process that only
 * ENUMERATES what core registers when a plugin is present: the MCP docs
 * generator (gen-skills), whose Nodaro Cloud capture must see the tools
 * production registers with the cloud plugin loaded (the workspace tools ask
 * for `orgs`). Enumeration builds tool schemas and never runs a handler, so
 * nothing published here is ever called. Never called on a boot path.
 */
export function publishStandInPluginServices(services: PluginServices): void {
  setPluginServices(services)
}

function emptyResult(): LoadPrivatePluginsResult {
  // Every early return routes through here — community/business, a failed
  // load, an optional-mode skip — so clearing the published surface here is
  // what makes `getPluginServices()`'s contract true. Assigning only on the
  // success path would leave a previous load's services readable after a
  // later one failed.
  setPluginServices({})
  setPluginJobTypes([])
  setPluginEngines({})
  setPluginRecipes({})
  setPluginSupports({})
  setPluginNodeVoiceReaders(new Map())
  setPluginAdminPanels([])
  clearContentChecker()
  clearUgcClipCeiling()
  adoptPluginProviderNames(undefined)
  // Fresh object per call — loadPrivatePlugins() is called from more than
  // one boot path (app.ts + video-worker.ts, Task 10), and callers merge
  // into `handlers` (e.g. Object.assign(allHandlers, handlers)). Sharing one
  // mutable object across calls would alias that merge across processes.
  return { handlers: {}, loaded: [], engines: {}, prompts: {}, services: {}, recipes: {}, supports: {} }
}

function isOptionalMode(): boolean {
  return process.env.PRIVATE_MODULES === "optional"
}

/**
 * Shared fail path for every private-plugin load failure (import rejection,
 * contractVersion mismatch, malformed module shape). Cloud edition is fatal
 * (`exit(1)`) after a logged error, UNLESS `PRIVATE_MODULES=optional`, in
 * which case it warns and continues with no plugins loaded. Centralizing
 * this here means every current and future failure mode gets the same
 * escape-hatch semantics for free, instead of re-deriving the branch at each
 * call site.
 */
function handleLoadFailure(
  reason: string,
  exit: (code: number) => never,
): LoadPrivatePluginsResult {
  // Nothing was checked: the plugin job types stay unrecorded, and the
  // enforcement precondition says the load failed in this process.
  notePluginLoadFailed()
  if (isOptionalMode()) {
    console.warn(
      `[private-plugins] ${reason} — PRIVATE_MODULES=optional, continuing without private plugins.`,
    )
    return emptyResult()
  }
  console.error(
    `[private-plugins] FATAL: ${reason}. Cloud edition requires ${PRIVATE_PLUGINS_PACKAGE} to boot. ` +
      "Set PRIVATE_MODULES=optional to boot in a degraded mode without it (private-plugin features unavailable).",
  )
  exit(1)
  // `exit` is typed as never-returning, but an injected test double doesn't
  // actually terminate the process — return explicitly so control flow
  // stops here in both the real process.exit path and in tests.
  return emptyResult()
}

/**
 * Lazily assembles (and memoizes) the toolkit handed to plugins — only built
 * if a loaded plugin actually needs one, and never rebuilt once built.
 */
function makeToolkitGetter(
  override: PluginToolkit | undefined,
  options: BuildToolkitOptions,
): () => PluginToolkit {
  let toolkit = override
  return () => {
    if (!toolkit) toolkit = buildToolkit(options)
    return toolkit
  }
}

/** `workerRequest`'s app: the worker's provider, else the API app, else none. */
function workerAppOf(opts: LoadPrivatePluginsOpts): BuildToolkitOptions["workerApp"] {
  if (opts.workerApp) return opts.workerApp
  const app = opts.app
  return app ? async () => app : undefined
}

/**
 * Loads private plugins from `@nodaroai/cloud-plugins` (proprietary, closed
 * source — see `nodaroai/nodaro-cloud-plugins`).
 *
 * - community/business (`hasCredits()` false): no-op, `importer` is never
 *   called, resolves `{ handlers: {}, loaded: [], engines: {}, prompts: {} }`.
 * - cloud, load succeeds: registers each plugin's routes on `opts.app` (if
 *   given), merges each plugin's handlers, applies each plugin's
 *   `staticCreditCosts()` via the credits service's additive registration
 *   hook, merges each plugin's `engines(tk)` into `result.engines`, collects
 *   each plugin's `prompts()` into `result.prompts`, AND forwards those same
 *   prompts into `ee/pipelines/llms/prompt-registry.ts` via
 *   `applyPipelinePrompts()`.
 * - cloud, load fails (import rejects, wrong `contractVersion`, or a
 *   malformed module shape): fatal — logs and calls `exit(1)` — UNLESS
 *   `PRIVATE_MODULES=optional`, in which case it warns and continues with no
 *   plugins loaded.
 *
 * Call once from `app.ts` (with `app` set, to register routes) and once
 * from the video worker (without `app`, for handlers only) — see Stage 1
 * Task 10.
 */
export async function loadPrivatePlugins(
  opts: LoadPrivatePluginsOpts = {},
): Promise<LoadPrivatePluginsResult> {
  const result = await loadPrivatePluginsOnce(opts)
  // Every outcome: the overlay's preset packs are judged now on the house
  // models they name, which read as unserved until this load (lib/overlay/load.ts).
  await runOverlayChecksAfterPlugins()
  return result
}

async function loadPrivatePluginsOnce(opts: LoadPrivatePluginsOpts): Promise<LoadPrivatePluginsResult> {
  if (!hasCredits()) {
    // No plugins in this edition: recorded, so the enforcement precondition
    // "every plugin job type declares its lane" reads as met, not unknown.
    notePluginJobTypes([])
    return emptyResult()
  }

  const importer = opts.importer ?? ((name: string) => import(name))
  const exit = opts.exit ?? process.exit

  let rawModule: unknown
  try {
    rawModule = await importer(PRIVATE_PLUGINS_PACKAGE)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return handleLoadFailure(`failed to load ${PRIVATE_PLUGINS_PACKAGE}: ${detail}`, exit)
  }

  const mod = (
    rawModule && typeof rawModule === "object" ? rawModule : {}
  ) as Partial<PrivatePluginsModule>

  if (mod.contractVersion !== CONTRACT_VERSION) {
    return handleLoadFailure(
      `${PRIVATE_PLUGINS_PACKAGE} contractVersion mismatch (expected ${CONTRACT_VERSION}, got ${JSON.stringify(mod.contractVersion)})`,
      exit,
    )
  }
  if (!Array.isArray(mod.plugins)) {
    return handleLoadFailure(`${PRIVATE_PLUGINS_PACKAGE} exported no plugins[] array`, exit)
  }

  // RUNTIME VERSION VISIBILITY (job dbf95612 post-mortem): the ONE question
  // that couldn't be answered from outside the container was "which plugin
  // build is this process actually executing?" — the image's install log and
  // the registry both said one thing while runtime behavior suggested
  // another. `pluginBuildId` ships from the plugin (v0.7.3+); older builds
  // log "pre-0.7.3" so silence is impossible either way.
  const buildId = (mod as { pluginBuildId?: unknown }).pluginBuildId
  console.log(
    `[private-plugins] loaded ${typeof buildId === "string" ? buildId : `${PRIVATE_PLUGINS_PACKAGE} (pre-0.7.3, no pluginBuildId)`}`,
  )

  const plugins: NodaroPrivatePlugin[] = mod.plugins
  const workerApp = workerAppOf(opts)
  const getToolkit = makeToolkitGetter(opts.toolkit, workerApp ? { workerApp } : {})
  const handlers: Record<string, PluginHandlerFn> = {}
  const loaded: string[] = []
  const contributedEngines: PluginEngines = {}
  const prompts: PromptTable = {}
  const services: PluginServices = {}
  const recipes: RecipeTable = {}
  const supports: PluginSupports = {}
  let daemons: readonly PluginDaemon[] = []
  // Each job type's declared lane, by handler key, last write wins. Applied
  // to the registry only after every plugin loaded: a load that fails part
  // way reports no plugins, and must record none of their types.
  const jobLanes = new Map<string, unknown>()
  // Each node type's voice reader, last write wins; published, like the
  // lanes, only once every plugin loaded.
  const nodeVoiceReaders = new Map<string, PluginNodeVoiceReader>()
  // The admin panels, in plugin order (the first declaration of an id wins);
  // published, like the voice readers, only once every plugin loaded.
  let adminPanels: readonly PluginAdminPanel[] = []
  // Every plugin's provider names, in plugin order: a later plugin's services
  // replace an earlier one's members, but a name one plugin hides stays hidden.
  let providerNames: readonly unknown[] = []

  for (const plugin of plugins) {
    let ownTypes: string[] = []
    // A capability that THROWS while being constructed is a load failure like
    // any other, and must inherit the same semantics: fatal on cloud, and
    // survivable under PRIVATE_MODULES=optional. Without this the rejection
    // escapes `loadPrivatePlugins` entirely — app.ts awaits it with no catch —
    // so a plugin built against a newer host would take the API server down
    // at boot, past the escape hatch, with a raw stack instead of the curated
    // message. That is the documented ordering hazard (a CLOUD_PLUGINS_VERSION
    // bumped against a stale main) turning from "silently no-ops" into "does
    // not boot".
    try {
      if (opts.app && plugin.registerRoutes) {
        await plugin.registerRoutes(opts.app, toolkitForPlugin(getToolkit(), plugin.name))
      }
      if (plugin.handlers) {
        const pluginHandlers = plugin.handlers(toolkitForPlugin(getToolkit(), plugin.name))
        Object.assign(handlers, pluginHandlers)
        ownTypes = Object.keys(pluginHandlers ?? {})
        // A plugin that takes over a handler takes over its lane too: an
        // earlier plugin's declaration for it no longer describes it.
        for (const type of ownTypes) jobLanes.delete(type)
      }
      if (plugin.staticCreditCosts) {
        await applyStaticCreditCosts(plugin.staticCreditCosts())
      }
      if (plugin.engines) {
        Object.assign(contributedEngines, plugin.engines(toolkitForPlugin(getToolkit(), plugin.name)))
      }
      if (plugin.services) {
        const pluginServices = plugin.services(toolkitForPlugin(getToolkit(), plugin.name))
        Object.assign(services, pluginServices)
        const names: unknown = pluginServices?.providerNames
        if (Array.isArray(names)) providerNames = [...providerNames, ...names]
      }
      if (plugin.recipes) {
        Object.assign(recipes, plugin.recipes())
      }
      if (plugin.supports) {
        Object.assign(supports, plugin.supports())
      }
      if (plugin.prompts) {
        const pluginPrompts = plugin.prompts()
        Object.assign(prompts, pluginPrompts)
        await applyPipelinePrompts(pluginPrompts)
      }
      if (opts.daemons && plugin.daemons) {
        const contributed: unknown = plugin.daemons(toolkitForPlugin(getToolkit(), plugin.name))
        if (!Array.isArray(contributed)) throw new Error("daemons() must return a list")
        const next = [...daemons, ...(contributed as PluginDaemon[])]
        const problem = daemonListProblem(next)
        if (problem) throw new Error(problem)
        daemons = next
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      return handleLoadFailure(`plugin "${plugin.name}" failed to initialise: ${detail}`, exit)
    }
    for (const [type, cls] of Object.entries(ownJobLanes(plugin, ownTypes))) jobLanes.set(type, cls)
    for (const [type, reader] of Object.entries(readNodeVoices(plugin))) nodeVoiceReaders.set(type, reader)
    adminPanels = [...adminPanels, ...readAdminPanels(plugin, adminPanels)]
    loaded.push(plugin.name)
  }

  applyJobLanes(Object.keys(handlers), jobLanes)

  // The engines as every caller receives them, from the result and from the
  // registry alike: each function notes what it throws as an engine failure
  // (lib/plugin-engine-failure.ts), so a built-in step that calls one keeps
  // the engine's words for admins. Made once: both hand out the same objects.
  const engines = markingEngineFailures(contributedEngines)

  setPluginServices(services)
  // The content check's registry: in every process that loads plugins (the API
  // server and the workers). A checker that cannot run is refused with a log.
  // With a checker, the host tools it may use, loaded only when it calls one (never by the run itself).
  if (adoptPluginContentChecker(services.contentChecker)) {
    registerContentCheckTools(async () => (await import("../content-check-tools.js")).buildContentCheckTools)
  }
  // The names the admin page shows for the suppliers (after the checker: its adoption clears them).
  adoptPluginSupplierLabels(services.contentCheckSupplierLabels)
  // The providers' and suppliers' names a deployment that hides its provider details keeps out of
  // what it shows: every plugin's, in order, each once (a name is dropped there only when not plain text).
  adoptPluginProviderNames(providerNames)
  // The video models UGC Clip renders with: read once, validated against the catalog (never a load failure).
  adoptUgcClipModels(services.ugc)
  setPluginJobTypes(Object.keys(handlers))
  setPluginEngines(engines)
  setPluginRecipes(recipes)
  setPluginSupports(supports)
  setPluginNodeVoiceReaders(nodeVoiceReaders)
  setPluginAdminPanels(adminPanels)
  return {
    handlers,
    loaded,
    engines,
    prompts,
    services,
    recipes,
    supports,
    ...(opts.daemons ? { daemons: [...daemons] } : {}),
    pluginBuildId: typeof buildId === "string" ? buildId : null,
  }
}

/**
 * A plugin's `jobLanes()` declaration, or none. Never fails the load: a
 * declaration that throws or is not a plain object is logged and dropped, and
 * the plugin's types run as coordinators (which cannot deadlock). The
 * entries themselves are validated by the registry, one by one.
 */
function readJobLanes(plugin: NodaroPrivatePlugin): Record<string, unknown> {
  if (!plugin.jobLanes) return {}
  let declared: unknown
  try {
    declared = plugin.jobLanes()
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    console.warn(`[private-plugins] plugin "${plugin.name}" jobLanes() threw: ${detail} — its job types run as coordinators`)
    return {}
  }
  if (declared === null || typeof declared !== "object" || Array.isArray(declared)) {
    console.warn(`[private-plugins] plugin "${plugin.name}" jobLanes() returned no object — its job types run as coordinators`)
    return {}
  }
  return declared as Record<string, unknown>
}

/**
 * The entries of a plugin's declaration for job types its OWN `handlers()`
 * returns. Any other key is refused (logged): a plugin declares only what it
 * runs, so it can neither reclassify a core job nor another plugin's type.
 */
function ownJobLanes(plugin: NodaroPrivatePlugin, ownTypes: readonly string[]): Record<string, unknown> {
  const own = new Set(ownTypes)
  const kept: Record<string, unknown> = {}
  for (const [type, cls] of Object.entries(readJobLanes(plugin))) {
    if (own.has(type)) kept[type] = cls
    else console.warn(`[private-plugins] plugin "${plugin.name}" declares a lane for job type "${type}", which its handlers() do not return — ignored`)
  }
  return kept
}

/**
 * A plugin's `nodeVoices()` declaration: the voice reader of each node type it
 * serves, or none. Never fails the load: a declaration that throws or is not
 * a plain object is logged and dropped, and so is an entry that is not a
 * function. Under the deployment's voice lock a speech node left without a
 * reader is refused (fail closed); with no lock nothing reads them.
 */
function readNodeVoices(plugin: NodaroPrivatePlugin): Record<string, PluginNodeVoiceReader> {
  if (!plugin.nodeVoices) return {}
  let declared: unknown
  try {
    declared = plugin.nodeVoices()
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    console.warn(`[private-plugins] plugin "${plugin.name}" nodeVoices() threw: ${detail} — its nodes have no voice reader`)
    return {}
  }
  if (declared === null || typeof declared !== "object" || Array.isArray(declared)) {
    console.warn(`[private-plugins] plugin "${plugin.name}" nodeVoices() returned no object — its nodes have no voice reader`)
    return {}
  }
  const kept: Record<string, PluginNodeVoiceReader> = {}
  for (const [type, reader] of Object.entries(declared as Record<string, unknown>)) {
    if (typeof reader === "function") kept[type] = reader as PluginNodeVoiceReader
    else console.warn(`[private-plugins] plugin "${plugin.name}" nodeVoices() entry for "${type}" is not a function — ignored`)
  }
  return kept
}

/**
 * The admin panels a plugin declares (`adminPanels()`) that the host accepts,
 * given the panels earlier plugins already declared. Never fails the load: a
 * declaration that throws or is not a list is logged and dropped, and so is an
 * entry with a bad id, a route outside `/v1/admin/`, or an id already taken
 * (`adminPanelProblem`); the plugin's other entries stand.
 */
function readAdminPanels(plugin: NodaroPrivatePlugin, earlier: readonly PluginAdminPanel[]): PluginAdminPanel[] {
  if (!plugin.adminPanels) return []
  let declared: unknown
  try {
    declared = plugin.adminPanels()
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    console.warn(`[private-plugins] plugin "${plugin.name}" adminPanels() threw: ${detail} — it offers no admin panel`)
    return []
  }
  if (!Array.isArray(declared)) {
    console.warn(`[private-plugins] plugin "${plugin.name}" adminPanels() returned no list — it offers no admin panel`)
    return []
  }
  const accepted = declared.reduce<{ panels: readonly PluginAdminPanel[]; ids: ReadonlySet<string> }>(
    (acc, entry: unknown) => {
      const problem = adminPanelProblem(entry, acc.ids)
      if (problem) {
        console.warn(`[private-plugins] plugin "${plugin.name}" adminPanels(): ${problem} — refused`)
        return acc
      }
      const panel = adminPanelOf(entry)
      return { panels: [...acc.panels, panel], ids: new Set([...acc.ids, panel.id]) }
    },
    { panels: [], ids: new Set(earlier.map((panel) => panel.id)) },
  )
  return [...accepted.panels]
}

/**
 * Records this process's plugin job types (every merged handler key) and then
 * their declared lanes, and lists at boot the types left undeclared — each
 * one an unmet enforcement precondition.
 */
function applyJobLanes(handlerKeys: string[], declared: ReadonlyMap<string, unknown>): void {
  notePluginJobTypes(handlerKeys)
  // Unvalidated here on purpose: registerPluginJobLanes refuses an invalid class.
  registerPluginJobLanes(Object.fromEntries(declared) as Record<string, LaneClass>)
  const undeclared = undeclaredPluginJobTypes()
  if (undeclared.length > 0) {
    console.warn(
      `[private-plugins] ${undeclared.length} plugin job type(s) declare no concurrency lane and run as coordinators: ${undeclared.join(", ")}`,
    )
  }
}

/**
 * Additive registration of a plugin's static credit cost fallbacks into
 * `ee/billing/credits.ts`'s STATIC_CREDIT_COSTS. Dynamic `import()` gated on
 * `hasCredits()` — mirrors the `middleware/credit-guard.ts` shim pattern so
 * core (`lib/private-plugins/`) never STATICALLY imports `ee/` (enforced by
 * `tools/check-ee-imports.mjs`).
 */
async function applyStaticCreditCosts(costs: Record<string, number>): Promise<void> {
  if (!hasCredits()) return
  const { registerStaticCreditCosts } = await import("../../ee/billing/credits.js")
  registerStaticCreditCosts(costs)
}

/**
 * Additive registration of a plugin's pipeline doctrine prompts into
 * `ee/pipelines/llms/prompt-registry.ts`. Dynamic `import()` gated on
 * `hasCredits()` — mirrors `applyStaticCreditCosts` above exactly, so core
 * (`lib/private-plugins/`) never STATICALLY imports `ee/` (enforced by
 * `tools/check-ee-imports.mjs`).
 */
async function applyPipelinePrompts(prompts: PromptTable): Promise<void> {
  if (!hasCredits()) return
  const { registerPipelinePrompts } = await import("../../ee/pipelines/llms/prompt-registry.js")
  registerPipelinePrompts(prompts)
}

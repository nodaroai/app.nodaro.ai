/**
 * Child-process entry for gen-skills: capture the MCP tool surface of the
 * edition this process was started as, and write it as JSON.
 *
 *   capture-tool-surface.ts <out.json>
 *
 * Spawned by tool-surface.ts, which sets the whole environment (the edition
 * and flags being documented) — see there for why. Not run by hand.
 */
import { writeFileSync } from "node:fs"
import { z } from "zod"
import { ALL_SCOPES } from "../../../src/lib/scopes.js"
import { config } from "../../../src/lib/config.js"
import { publishStandInPluginServices } from "../../../src/lib/private-plugins/load.js"
import { setPluginEngines } from "../../../src/lib/private-plugins/engine-registry.js"
import { setPluginSupports } from "../../../src/lib/private-plugins/supports-registry.js"
import { captureMcpToolSchemas } from "./capture-mcp-schemas.js"
import { assumeLlmMeteredSchemaReadyForDocs } from "../../../src/lib/llm-metered-schema-gate.js"
import type { PluginEngines, PluginServices } from "../../../src/lib/private-plugins/types.js"
import type { Edition, ToolGate, ToolSurface } from "./tool-surface.js"

const outPath = process.argv[2]
const edition = process.env.EDITION as Edition | undefined
if (!outPath || (edition !== "cloud" && edition !== "community")) {
  console.error("capture-tool-surface.ts <out.json>, spawned with EDITION=cloud|community")
  process.exit(2)
}

if (edition === "cloud") {
  // Nodaro Cloud always runs with the private plugin loaded, and some tools
  // register only when it provides a service or an engine (the workspace
  // tools ask for `orgs`, 3D Render Pro for an engine that implements it).
  // Here everything a registration asks about exists; nothing may be CALLED —
  // capturing builds schemas and never runs a handler, and a registration
  // that calls a stand-in fails the capture instead of silently shrinking it.
  //
  // Both maps name EVERY member of their type, so a service or engine added
  // to the plugin contract fails tsc here until the capture covers it.
  const standIn = (): never => {
    throw new Error("a stand-in plugin member was called while capturing the MCP tool surface")
  }
  const engine = new Proxy({}, { get: () => standIn }) as never
  const services: Required<{ [K in keyof PluginServices]: never }> = {
    publicWorkflow: {} as never,
    orgs: {} as never,
    billing: {} as never,
    ugc: {} as never,
    policy: {} as never,
    collab: {} as never,
    signupGate: {} as never,
    // House models are listed only at run time (`houseModelServed`); generated
    // text is written from the catalog and never asks what an install serves.
    houseModels: {} as never,
    // Alternate routes are asked only inside a video run; no tool registers on them.
    alternateRoutes: {} as never,
    videoAssemblyRecovery: {} as never,
    // The words beside the admin price sheet are asked only by its admin routes; no tool registers on them.
    priceSheet: {} as never,
    // The content check is asked only before a supplier send and before a result completes; no tool registers on it.
    contentChecker: {} as never,
    // The suppliers' names are read only by the content check's admin page; no tool registers on them.
    contentCheckSupplierLabels: {} as never,
    // The providers' names are read only to replace them in served text; no tool registers on them.
    providerNames: {} as never,
  }
  const engines: Required<{ [K in keyof PluginEngines]: never }> = { scene3d: engine, surround: engine, smartCut: engine }
  publishStandInPluginServices(services)
  setPluginEngines(engines)
  // Video Remake's engine on Nodaro Cloud delivers its sizes (`castSwap.deliveredResolution`), so the
  // public pages name what production serves: Nodaro Prism and Nodaro Pulse 720p / 1080p / 4K, their Flash
  // choices 720p / 1080p (lib/mcp/video-remake-sizes.ts). Declared as sizes the engine makes, so the
  // capture reads no admin setting (it has no database); the engine's other declarations stay absent.
  // Its engines as production's package declares them: the tool texts name only the engines offered
  // (lib/cast-swap-engines.ts), and an engine the package does not declare is not.
  const remakeSizes = (sizes: readonly string[]) => sizes.map((size) => ({ size }))
  setPluginSupports({
    castSwap: {
      engines: ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"],
      deliveredResolution: true,
      deliveredResolutions: {
        "nodaro-prism": remakeSizes(["720p", "1080p", "4k"]),
        "nodaro-pulse": remakeSizes(["720p", "1080p", "4k"]),
        "nodaro-prism-flash": remakeSizes(["720p", "1080p"]),
        "nodaro-pulse-flash": remakeSizes(["720p", "1080p"]),
      },
    },
  } as never)
  // Nodaro Cloud runs with the metered LLM schema (551 + 552 + 554) applied; this
  // process has no database to ask (R33 gate — see the helper).
  assumeLlmMeteredSchemaReadyForDocs()
}

/** The tool's input as JSON Schema: what a client is told it may send. */
function inputJsonSchema(shape: Record<string, unknown>): Record<string, unknown> {
  return z.toJSONSchema(z.object(shape as z.ZodRawShape), { io: "input", unrepresentable: "any" }) as Record<
    string,
    unknown
  >
}

const registered = new Map<string, Set<string>>()
/** The tools registered for a session granted exactly `scopes`. */
async function toolsWith(scopes: readonly string[]): Promise<Set<string>> {
  const key = [...scopes].sort().join(" ")
  let names = registered.get(key)
  if (!names) {
    names = new Set((await captureMcpToolSchemas(scopes)).map((t) => t.name))
    registered.set(key, names)
  }
  return names
}

/**
 * The scopes a tool needs, read off the registrations: every scope whose
 * withholding hides the tool is required (`all`); a tool no single
 * withholding hides needs `any` one of the scopes that show it alone. A gate
 * of another shape fails the generation rather than being written down wrong.
 */
async function gateOf(tool: string): Promise<ToolGate> {
  if ((await toolsWith([])).has(tool)) return null
  const needed: string[] = []
  for (const scope of ALL_SCOPES) {
    if (!(await toolsWith(ALL_SCOPES.filter((s) => s !== scope))).has(tool)) needed.push(scope)
  }
  if (needed.length) {
    if (!(await toolsWith(needed)).has(tool)) throw new Error(`${tool}: its scope gate is not a plain set of scopes`)
    return { all: needed }
  }
  const any: string[] = []
  for (const scope of ALL_SCOPES) if ((await toolsWith([scope])).has(tool)) any.push(scope)
  if (!any.length) throw new Error(`${tool}: its scope gate needs a combination this capture does not model`)
  return { any }
}

/** The tools registered for every scope while only `features` of the editor agent features are on: each with its top-level parameters. */
async function toolsWithFeatures(features: readonly string[]): Promise<Map<string, Set<string>>> {
  const on = config.EDITOR_AGENT_FEATURES
  config.EDITOR_AGENT_FEATURES = [...features] as typeof on
  try {
    return new Map((await captureMcpToolSchemas(ALL_SCOPES)).map((t) => [t.name, new Set(Object.keys(t.inputSchema))]))
  } finally {
    config.EDITOR_AGENT_FEATURES = on
  }
}

/** What a tool, and each of its parameters, is offered only with. */
interface FeatureNeeds {
  tools: Map<string, string[]>
  /** Tool → parameter → features: a parameter of a tool offered without them that exists only with them. */
  params: Map<string, Map<string, string[]>>
}

/**
 * The editor agent features each tool, and each parameter of a tool, is
 * offered only with, read off the registrations as the scope gates are: a
 * feature whose withholding hides a tool, or one of its parameters, is one it
 * needs. Every tool missing with all of them off, and every parameter missing
 * from a tool there, must need at least one, or the generation fails rather
 * than documenting it as always offered.
 */
async function featureNeeds(tools: ReadonlyMap<string, ReadonlySet<string>>): Promise<FeatureNeeds> {
  const on = [...config.EDITOR_AGENT_FEATURES]
  const needs: FeatureNeeds = { tools: new Map(), params: new Map() }
  const add = <K>(map: Map<K, string[]>, key: K, feature: string) => map.set(key, [...(map.get(key) ?? []), feature])
  for (const feature of on) {
    const without = await toolsWithFeatures(on.filter((f) => f !== feature))
    for (const [name, params] of tools) {
      const kept = without.get(name)
      if (!kept) {
        add(needs.tools, name, feature)
        continue
      }
      for (const param of params) {
        if (kept.has(param)) continue
        const byParam = needs.params.get(name) ?? new Map<string, string[]>()
        needs.params.set(name, add(byParam, param, feature))
      }
    }
  }
  const none = await toolsWithFeatures([])
  const unexplained = [...tools.keys()].filter((name) => !none.has(name) && !needs.tools.has(name))
  if (unexplained.length) throw new Error(`${unexplained.join(", ")}: offered only with editor agent features on, but no single feature hides it`)
  const unexplainedParams = [...tools].flatMap(([name, params]) => {
    const kept = none.get(name)
    return kept ? [...params].filter((param) => !kept.has(param) && !needs.params.get(name)?.has(param)).map((param) => `${name}.${param}`) : []
  })
  if (unexplainedParams.length) throw new Error(`${unexplainedParams.join(", ")}: taken only with editor agent features on, but no single feature hides it`)
  return needs
}

const all = [...(await captureMcpToolSchemas(ALL_SCOPES))].sort((a, b) => a.name.localeCompare(b.name))
const needs = await featureNeeds(new Map(all.map((t) => [t.name, new Set(Object.keys(t.inputSchema))])))
const surface: ToolSurface = { edition, scopes: [...ALL_SCOPES], features: [...config.EDITOR_AGENT_FEATURES], tools: {} }
for (const tool of all) {
  const features = needs.tools.get(tool.name)
  const params = needs.params.get(tool.name)
  surface.tools[tool.name] = {
    gate: await gateOf(tool.name),
    input: inputJsonSchema(tool.inputSchema),
    ...(features ? { features } : {}),
    ...(params ? { paramFeatures: Object.fromEntries(params) } : {}),
  }
}

writeFileSync(outPath, JSON.stringify(surface))
// The MCP server's module graph opens infra handles (Redis); see gen-skills.ts.
process.exit(0)

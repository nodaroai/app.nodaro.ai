/**
 * NO MCP TOOL CALLS THE PERSON-FACING EDITOR-PROJECT ROUTES.
 *
 * Those routes hold a connected app to the editor scopes, a check the
 * internal lane, the MCP server's hop included, skips (it carries no app
 * token); an agent reads the person's projects through its own routes, which
 * hold the MCP session's grant instead. The routes refuse the internal lane
 * (`refuseTheInternalLane`, `editor-projects-internal-lane.test.ts`); this
 * census makes a tool that tries fail here first, before it ships.
 *
 * Every tool the MCP server offers on Nodaro Cloud with every scope and every
 * editor-agent feature on is called, with no arguments and with arguments
 * made from its own schema, against routes that answer each status in turn
 * (`_name-sweep.ts`), and every request a tool sends to the server is
 * recorded where it is sent (`inject` on the instance the tools are given:
 * `mcpInject` and a bare `inject` alike). None may reach a path under the
 * routes' prefix, which is read off the routes the editor-project plugin
 * registers, never written here, so a route added later is held too.
 */
import { describe, expect, it, vi } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.hoisted(() => {
  // A developer's backend/.env cannot move what the tools say or call.
  for (const key of ["ORGS_ENABLED", "SCENE3D_ADVANCED_ENABLED", "SITE_CAPTURE_ENABLED", "NODARO_SURFACE_PROFILE"]) process.env[key] = ""
})
vi.mock("@/lib/supabase.js", async () => {
  const { fakeSupabaseFrom: from } = await import("../../../lib/mcp/__tests__/_amounts-harness.js")
  return { supabase: { from: from(() => ({})), rpc: async () => ({ data: null, error: null }) } }
})
vi.mock("@/ee/lib/editor-projects/bucket.js", async () => ({
  editorProjectsStore: (await import("./editor-projects-fakes.js")).fakeEditorProjectsStore,
}))
vi.mock("@/lib/config.js", async (importOriginal) => {
  const orig = (await importOriginal()) as Record<string, unknown>
  return { ...orig, hasCredits: () => true }
})
// Nothing in the sweep reaches the network.
vi.stubGlobal("fetch", async () => {
  throw new Error("no network in the census")
})

const { buildMcpServer } = await import("../../../lib/mcp/server.js")
const { config } = await import("../../../lib/config.js")
const { sweepLane } = await import("../../../lib/mcp/__tests__/_name-sweep.js")
const { editorProjectRoutes } = await import("../editor-projects.js")
import { scaledTimeout } from "../../../../../tools/vitest/ci-limits.mjs"
import { setLlmMeteredSchemaReadyForTesting } from "../../../lib/llm-metered-schema-gate.js"
import { ALL_SCOPES } from "../../../lib/scopes.js"
setLlmMeteredSchemaReadyForTesting(true)

/** The path prefix every route of the editor-project plugin shares, read off the routes it registers (its child plugins' included). */
async function routesPrefix(): Promise<string> {
  const urls: string[] = []
  const probe = Fastify({ logger: false })
  probe.addHook("onRoute", (opts) => {
    urls.push(opts.url)
  })
  await probe.register(editorProjectRoutes)
  await probe.ready()
  await probe.close()
  const split = urls.map((url) => url.split("/"))
  const shared: string[] = []
  for (let i = 0; split.every((parts) => i < parts.length && parts[i] === split[0]![i] && !parts[i]!.startsWith(":")); i++) shared.push(split[0]![i]!)
  return shared.join("/")
}

/** `fastify` with every `inject` it is asked for recorded (its path, as the router reads it: `..` resolved, no query). */
function recorded(fastify: FastifyInstance, paths: string[]): FastifyInstance {
  return new Proxy(fastify, {
    get(target, prop, receiver) {
      if (prop !== "inject") return Reflect.get(target, prop, receiver)
      return (opts: unknown, ...rest: unknown[]) => {
        const url = typeof opts === "string" ? opts : (opts as { url?: unknown } | undefined)?.url
        paths.push(typeof url === "string" ? new URL(url, "http://census.test").pathname : `<no url: ${JSON.stringify(opts)}>`)
        return (target.inject as (...args: unknown[]) => unknown).call(target, opts, ...rest)
      }
    },
  })
}

describe("the MCP tools and the person-facing editor-project routes", () => {
  it("no tool sends a request under the routes' prefix", async () => {
    const prefix = await routesPrefix()
    // Anti-vacuity: the prefix is a real one, not "" or "/v1".
    expect(prefix.split("/").filter((part) => part !== "").length).toBeGreaterThanOrEqual(2)
    const paths: string[] = []
    const featuresBefore = config.EDITOR_AGENT_FEATURES
    config.EDITOR_AGENT_FEATURES = ["crew", "runs", "projects"]
    try {
      await sweepLane({
        buildMcpServer: ((opts: Parameters<typeof buildMcpServer>[0]) => buildMcpServer({ ...opts, fastify: recorded(opts.fastify, paths) })) as never,
        scopes: ALL_SCOPES,
      })
    } finally {
      config.EDITOR_AGENT_FEATURES = featuresBefore
    }
    // Anti-vacuity: the sweep reached the server, the editor tools among them, the project reads included.
    expect(paths.length).toBeGreaterThan(100)
    expect(paths.some((path) => path.startsWith("/v1/editor-agent/internal/projects"))).toBe(true)
    const under = (path: string) => path.toLowerCase() === prefix.toLowerCase() || path.toLowerCase().startsWith(`${prefix.toLowerCase()}/`)
    expect([...new Set(paths.filter(under))]).toEqual([])
    expect(paths.filter((path) => path.startsWith("<no url"))).toEqual([])
  }, scaledTimeout(60_000))
})

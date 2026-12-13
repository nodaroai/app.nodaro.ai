// @test-watches frontend/src/ee/lib/freecut-ai/run/*.ts frontend/src/ee/lib/freecut-ai/run-ai-edit.ts frontend/src/lib/api.ts
/**
 * The routes a run's parts are started on (run-parts.ts), held to the run's
 * own code: every job route the panel's Edit with AI run calls is one a part
 * can be bound on, and every route in the table is one the run calls. A route
 * the run starts a paid job on that the table lacks would leave that job
 * unbound, and so not capped, with nothing to say so.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { EXTRA_PART, EXTRA_ROUTES, RUN_PART_CODES, RUN_PART_ROUTES, runPartsOfRoute } from "../run-parts.js"

const FRONTEND = join(__dirname, "../../../../../../frontend/src")
const RUN_DIR = join(FRONTEND, "ee/lib/freecut-ai/run")
const API = readFileSync(join(FRONTEND, "lib/api.ts"), "utf8")

/** The API client functions a run file imports that start no job: reads, cancels, errors, and the run label's own seam. */
const NOT_A_JOB = new Set(["InsufficientCreditsError", "RunPartRefusedError", "cancelJob", "getJobStatusLean", "getCurrentUserId", "getWorkflowExecution", "getAuthHeaders", "withJobHeaders"])

function apiImportsOf(path: string): string[] {
  const source = readFileSync(path, "utf8")
  const names: string[] = []
  for (const m of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@\/lib\/api"/g)) {
    for (const raw of m[1]!.split(",")) {
      const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!.trim()
      if (name && !NOT_A_JOB.has(name)) names.push(name)
    }
  }
  return names
}

/** The path a client function posts its job to (its first `apiJson("/v1/…")`). */
function routeOf(fn: string): string {
  const start = API.indexOf(`export async function ${fn}`)
  expect(start, fn).toBeGreaterThan(-1)
  const m = /apiJson(?:<[^>]*>)?\(\s*"(\/v1\/[^"]+)"/.exec(API.slice(start))
  expect(m, fn).not.toBeNull()
  return m![1]!
}

const RUN_FILES = [...readdirSync(RUN_DIR).filter((f) => f.endsWith(".ts")).map((f) => join(RUN_DIR, f)), join(FRONTEND, "ee/lib/freecut-ai/run-ai-edit.ts")]
const CALLED = new Map<string, string[]>()
for (const file of RUN_FILES) {
  for (const fn of apiImportsOf(file)) {
    const route = routeOf(fn)
    CALLED.set(route, [...(CALLED.get(route) ?? []), fn])
  }
}

describe("the routes a run's parts are started on", () => {
  it("finds the run's job calls (the scan is not vacuous)", () => {
    expect(CALLED.size).toBeGreaterThan(5)
  })

  it("holds every job route the run calls", () => {
    expect([...CALLED.keys()].filter((route) => runPartsOfRoute(route).length === 0)).toEqual([])
  })

  it("holds no route the run does not call", () => {
    expect(Object.keys(RUN_PART_ROUTES).filter((route) => !CALLED.has(route))).toEqual([])
  })

  it("tries `extra` last, and only on a route whose hold is its price; lists every code once", () => {
    for (const route of Object.keys(RUN_PART_ROUTES)) {
      expect(runPartsOfRoute(route).at(-1) === EXTRA_PART, route).toBe(EXTRA_ROUTES.has(route))
    }
    // Never a model call, a length measured after the run, or a video model whose run its route may price.
    for (const route of ["/v1/llm/structured", "/v1/transcribe", "/v1/video-to-video"]) expect(EXTRA_ROUTES.has(route)).toBe(false)
    for (const route of EXTRA_ROUTES) expect(RUN_PART_ROUTES[route], route).toBeDefined()
    expect(new Set(RUN_PART_CODES).size).toBe(RUN_PART_CODES.length)
    expect(RUN_PART_CODES).toContain(EXTRA_PART)
    for (const code of RUN_PART_CODES) expect(code).toMatch(/^[a-z][a-z0-9_.-]{0,79}$/)
  })
})

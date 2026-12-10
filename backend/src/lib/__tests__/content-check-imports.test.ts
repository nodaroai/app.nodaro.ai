// @test-watches backend/src/**/*.ts
/**
 * The content check's seam stays light (decided 2026-12-08): the modules a
 * send point and the completion step import — the registry, the run, the
 * settings and the record — reach nothing under `workers/` or `ee/` and never
 * `lib/queue.ts`, through any chain of static imports. `workers/shared.js`
 * loads heavy media libraries at its top, `lib/queue.js` opens a Redis
 * connection at import time, and core may not import `ee/`.
 *
 * The host tools (ffmpeg, a provider client, storage) are loaded only when a
 * checker calls one: `content-check-run.ts` reaches them by dynamic import
 * alone, so a process whose checks use no tool never loads them.
 */
import { beforeAll, describe, expect, it, vi } from "vitest"
import { scaledTimeout } from "../../../../tools/vitest/ci-limits.mjs"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

// The owner's read of a job is run in memory below: no database, no queue connection.
vi.mock("@/lib/supabase.js", () => ({ supabase: { from: vi.fn() } }))
vi.mock("@/lib/queue.js", () => ({ videoQueue: {}, tryRemoveFromQueue: vi.fn(), redis: {} }))

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const SEAM = [
  "lib/content-check.ts",
  "lib/content-check-run.ts",
  "lib/content-check-settings.ts",
  "lib/content-check-audit.ts",
  "lib/content-check-sent-texts.ts",
  // What the send points (the provider clients, the alternate route's sends) and the completion funnel import.
  "lib/content-check-send.ts",
  "lib/content-check-routes.ts",
  "lib/content-check-result.ts",
  // What a job's reads (lazily) and the routes' default sends ask: whether a job's request went with the check's texts,
  // once the database's mark says one may have.
  "lib/content-check-replaced.ts",
  "lib/content-check-mark.ts",
  // One check per request (decided 2026-12-10): the requests this process prepared, memory only.
  "lib/content-check-prepared.ts",
  // What the default provider's sends declare, read by its clients and the recovery lanes.
  "providers/kie/content-check-fields.ts",
]
const BANNED = /^workers\/|^lib\/queue\.ts$|(^|\/)ee\//

/** Relative specifiers of the file's runtime static imports and re-exports (`import type` / `export type` are erased). */
function staticSpecifiers(src: string): string[] {
  return [...src.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\bfrom\s+)?["'](\.[^"']+)["']/gm)].map((m) => m[1]!)
}

function resolveFrom(file: string, spec: string): string | null {
  const ts = join(dirname(file), spec).replace(/\.js$/, ".ts")
  return existsSync(ts) ? ts : null
}

/** Every file the roots reach by static imports, each with the file that first reached it. */
function staticGraph(roots: readonly string[]): Map<string, string | null> {
  const seen = new Map<string, string | null>()
  const stack: Array<[string, string | null]> = roots.map((r) => [join(SRC, r), null])
  while (stack.length > 0) {
    const [file, from] = stack.pop()!
    if (seen.has(file)) continue
    seen.set(file, from)
    for (const spec of staticSpecifiers(readFileSync(file, "utf8"))) {
      const target = resolveFrom(file, spec)
      if (target) stack.push([target, file])
    }
  }
  return seen
}

function chainTo(graph: Map<string, string | null>, file: string): string {
  const chain: string[] = []
  for (let at: string | null | undefined = file; at; at = graph.get(at)) chain.unshift(relative(SRC, at))
  return chain.join(" -> ")
}

describe("the content check's seam stays light", () => {
  const graph = staticGraph(SEAM)

  it("the scan reads the seam (the walk itself works)", () => {
    for (const root of SEAM) expect(graph.has(join(SRC, root))).toBe(true)
    expect(graph.has(join(SRC, "lib/supabase.ts"))).toBe(true)
  })

  it("reaches nothing under workers/ or ee/, and never lib/queue.ts", () => {
    const banned = [...graph.keys()].filter((f) => BANNED.test(relative(SRC, f)))
    expect(banned.map((f) => chainTo(graph, f))).toEqual([])
  })

  it("the registry imports no runtime module but zod and the contract's types", () => {
    expect(staticSpecifiers(readFileSync(join(SRC, "lib/content-check.ts"), "utf8"))).toEqual([])
  })

  it("the prepared requests are memory only: their module imports no runtime module", () => {
    expect(staticSpecifiers(readFileSync(join(SRC, "lib/content-check-prepared.ts"), "utf8"))).toEqual([])
  })

  it("a send point loads the run, and the completion funnel the gate, only when a checker is registered", () => {
    expect(graph.has(join(SRC, "lib/job-policy-gate.ts"))).toBe(false)
    expect(readFileSync(join(SRC, "lib/content-check-result.ts"), "utf8")).toMatch(/import\("\.\/job-policy-gate\.js"\)/)
    expect(readFileSync(join(SRC, "lib/content-check-send.ts"), "utf8")).toMatch(/import\("\.\/content-check-run\.js"\)/)
    expect(readFileSync(join(SRC, "workers/shared.ts"), "utf8")).toMatch(/import\("\.\.\/lib\/content-check-result\.js"\)/)
  })

  it("the run loads the store of a request's sent texts only when it keeps one", () => {
    expect(staticSpecifiers(readFileSync(join(SRC, "lib/content-check-run.ts"), "utf8"))).not.toContain("./content-check-sent-texts.js")
    expect(readFileSync(join(SRC, "lib/content-check-run.ts"), "utf8")).toMatch(/import\("\.\/content-check-sent-texts\.js"\)/)
  })

  it("a job's reads and a run's copy of a failure ask the check's record only by dynamic import, and the record is read only when asked", () => {
    for (const [file, spec] of [
      ["lib/provider-words-readers.ts", "./content-check-replaced.js"],
      ["lib/mcp/tools/diagnose.ts", "../../content-check-replaced.js"],
      ["services/workflow-engine/node-executor.ts", "../../lib/content-check-replaced.js"],
    ] as const) {
      const src = readFileSync(join(SRC, file), "utf8")
      expect(staticSpecifiers(src)).not.toContain(spec)
      expect(src).toContain(`import("${spec}")`)
    }
    // Only the mark's module, and it only the settings' own (both roots of the seam above): the record and the settings cache load when asked.
    expect(staticSpecifiers(readFileSync(join(SRC, "lib/content-check-replaced.ts"), "utf8"))).toEqual(["./content-check-mark.js"])
    expect(staticSpecifiers(readFileSync(join(SRC, "lib/content-check-mark.ts"), "utf8"))).toEqual(["./content-check-settings.js"])
  })

  it("the host tools are never imported by the seam: the plugin loader registers them beside the checker, by dynamic import", () => {
    expect(graph.has(join(SRC, "lib/content-check-tools.ts"))).toBe(false)
    // The tools reach the default provider's client, whose sends ask the run: the run must not reach them back.
    expect(readFileSync(join(SRC, "lib/content-check-run.ts"), "utf8")).not.toMatch(/content-check-tools\.js/)
    expect(readFileSync(join(SRC, "lib/private-plugins/load.ts"), "utf8")).toMatch(/registerContentCheckTools\(async \(\) => \(await import\("\.\.\/content-check-tools\.js"\)\)\.buildContentCheckTools\)/)
  })

  it("a kept charge's settle (decided 2026-12-09) loads only by dynamic import: from the block that keeps one, and the reconcile pass", () => {
    expect(graph.has(join(SRC, "lib/content-check-charge.ts"))).toBe(false)
    const statically = sourceFiles().filter((f) => staticSpecifiers(readFileSync(join(SRC, f), "utf8")).some((spec) => /content-check-charge\.js$/.test(spec)))
    expect(statically).toEqual([])
    expect(readFileSync(join(SRC, "lib/job-policy-gate.ts"), "utf8")).toMatch(/import\("\.\/content-check-charge\.js"\)/)
    expect(readFileSync(join(SRC, "lib/reconcile/cron.ts"), "utf8")).toMatch(/import\("\.\.\/content-check-charge\.js"\)/)
  })
})

/** Every non-test source file under `backend/src`, relative to it. */
function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(path)
    return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [relative(SRC, path)] : []
  })
}

// The texts a rewritten request sent are an admin's to read (decided 2026-12-09): kept in their own
// store, and in the default request a fallback sends (server-only, on the job's input).
describe("the texts as sent are read on the admin job page alone", () => {
  const files = sourceFiles()
  let sanitizeJobForPublic: typeof import("../../routes/jobs.js").sanitizeJobForPublic
  let ALTERNATE_ROUTE_KEY: string
  // The jobs route loads much of the app: loaded once, outside any one case's limit.
  beforeAll(async () => {
    ;({ sanitizeJobForPublic } = await import("../../routes/jobs.js"))
    ;({ ALTERNATE_ROUTE_KEY } = await import("../alternate-route-request.js"))
  }, scaledTimeout(120_000))

  it("only their store names their table", () => {
    expect(files.filter((f) => readFileSync(join(SRC, f), "utf8").includes("content_check_sent_texts"))).toEqual(["lib/content-check-sent-texts.ts"])
  })

  it("only the run writes them and only the admin job route reads them", () => {
    const importers = files.filter((f) => /content-check-sent-texts\.js["']/.test(readFileSync(join(SRC, f), "utf8"))).sort()
    expect(importers).toEqual(["ee/routes/admin-content-check.ts", "lib/content-check-run.ts"])
    const route = readFileSync(join(SRC, "ee/routes/admin-content-check.ts"), "utf8")
    expect(route).not.toMatch(/storeSentTexts/)
    expect(route).toMatch(/app\.get\("\/v1\/admin\/content-check\/jobs\/:jobId", \{ preHandler: requireAdmin \}/)
    expect(readFileSync(join(SRC, "lib/content-check-run.ts"), "utf8")).not.toMatch(/readSentTexts/)
  })

  it("a read of a job carries no answered text: the request saved for a fallback is server-only, and no other key leaves the job", () => {
    const ANSWERED = "an-answered-text-only-the-admin-reads"
    const row = {
      id: "11111111-2222-4333-8444-555555555555", status: "processing", progress: 10, user_id: "u1", job_type: "image-to-video",
      input_data: {
        prompt: "the owner's own text",
        [ALTERNATE_ROUTE_KEY]: { state: "fell-back", at: 1, reason: "start-refused", fallback: { taskModel: "vendor/m", modelKey: "m", body: { prompt: ANSWERED }, answered: true } },
      },
      output_data: null, error_message: null, created_at: "2026-12-09T10:00:00Z", started_at: null, completed_at: null, credits: 10,
      // A column a later change might add beside the job: never read out unless a key list names it.
      sent_texts: [{ text: ANSWERED }],
    }
    for (const isAdmin of [false, true]) {
      const out = JSON.stringify(sanitizeJobForPublic(row as never, isAdmin))
      expect(out, isAdmin ? "an admin's job read" : "an owner's job read").not.toContain(ANSWERED)
      expect(out).toContain("the owner's own text")
    }
  })
})

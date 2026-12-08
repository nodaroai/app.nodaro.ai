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
import { describe, expect, it } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const SEAM = [
  "lib/content-check.ts",
  "lib/content-check-run.ts",
  "lib/content-check-settings.ts",
  "lib/content-check-audit.ts",
  // What the send points (the provider clients, the alternate route's sends) and the completion funnel import.
  "lib/content-check-send.ts",
  "lib/content-check-routes.ts",
  "lib/content-check-result.ts",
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

  it("a send point loads the run, and the completion funnel the gate, only when a checker is registered", () => {
    expect(graph.has(join(SRC, "lib/job-policy-gate.ts"))).toBe(false)
    expect(readFileSync(join(SRC, "lib/content-check-result.ts"), "utf8")).toMatch(/import\("\.\/job-policy-gate\.js"\)/)
    expect(readFileSync(join(SRC, "lib/content-check-send.ts"), "utf8")).toMatch(/import\("\.\/content-check-run\.js"\)/)
    expect(readFileSync(join(SRC, "workers/shared.ts"), "utf8")).toMatch(/import\("\.\.\/lib\/content-check-result\.js"\)/)
  })

  it("the host tools are reached only by dynamic import", () => {
    expect(graph.has(join(SRC, "lib/content-check-tools.ts"))).toBe(false)
    expect(readFileSync(join(SRC, "lib/content-check-run.ts"), "utf8")).toMatch(/import\("\.\/content-check-tools\.js"\)/)
  })
})

// @test-watches backend/src/ee/scripts/** backend/src/scripts/**
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, describe, expect, it, vi } from "vitest"

const plugins = vi.hoisted(() => ({ loaded: ["@nodaroai/cloud-plugins"] as string[], calls: 0 }))
vi.mock("@/lib/private-plugins/load.js", () => ({
  loadPrivatePlugins: async () => {
    plugins.calls++
    return { handlers: {}, loaded: plugins.loaded, engines: {}, prompts: {}, services: {}, recipes: {}, supports: {} }
  },
}))

import { exitWhenDone, loadPricingPlugins } from "../priced-script-entry.js"

afterEach(() => {
  plugins.loaded = ["@nodaroai/cloud-plugins"]
  plugins.calls = 0
  vi.restoreAllMocks()
})

describe("loadPricingPlugins", () => {
  it("loads the private plugins once and answers true when one loaded", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined)
    expect(await loadPricingPlugins("test")).toBe(true)
    expect(plugins.calls).toBe(1)
    expect(log).toHaveBeenCalledWith("[test] private plugins: 1 loaded")
  })

  it("refuses when none loaded: without them the ids only a plugin prices are missing from the estimate", async () => {
    plugins.loaded = []
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    expect(await loadPricingPlugins("test")).toBe(false)
    expect(error.mock.calls.flat().join(" ")).toContain("no private plugin loaded")
  })
})

describe("exitWhenDone", () => {
  it("exits 0 when the run reports ok, 1 when it reports not ok", async () => {
    const exit = vi.fn()
    await exitWhenDone(async () => ({ ok: true }), exit)
    await exitWhenDone(async () => ({ ok: false }), exit)
    expect(exit.mock.calls).toEqual([[0], [1]])
  })

  it("exits 1 when the run throws, synchronously or not", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const exit = vi.fn()
    await exitWhenDone(async () => {
      throw new Error("boom")
    }, exit)
    await exitWhenDone(() => {
      throw new Error("bad argument")
    }, exit)
    expect(exit.mock.calls).toEqual([[1], [1]])
  })
})

// ---------------------------------------------------------------------------
// The guard. A script prices a workflow when it reaches one of the credits module's estimates
// (`estimate*`): imported by name, or called on anything it binds to the module (a class with
// static estimates, a default or namespace import, a dynamic import's result). Read from source,
// so a call the source does not spell (a computed key, a wrapper in another module) is not seen.
// ---------------------------------------------------------------------------

const CREDITS_SPECIFIER = /^["'][^"']*\/billing\/credits(?:\.js)?["']$/
const ENTRY_IMPORT = /\bimport\s*\{([^}]*)\}\s*from\s*["'][^"']*\/priced-script-entry\.js["']/
const DIRECT_RUN = /if \(invokedDirectly\) \{(?:\s*\/\/[^\n]*)*\s*void exitWhenDone\(\(\) => (\w+)\(/
const GUARDED_LOAD = /if \(!\(await loadPricingPlugins\([^()]*\)\)\)\s*(?:return\b|\{[^{}]*\breturn\b)/
// Anything that reads (a database query, the availability, an estimate) is awaited or chained.
const READ_BEFORE_LOAD = /\bawait\b|\.then\(|\bsupabase\b/

const words = (list: string): Array<{ imported: string; local: string }> =>
  list
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "" && !s.startsWith("type "))
    .map((s) => {
      const [imported, local] = s.split(/\s+as\s+|\s*:\s*/).map((p) => p.trim())
      return { imported: imported!, local: local ?? imported! }
    })

/** The estimates a source reaches through the credits module, by name or on a binding to it. */
function creditsEstimates(source: string): string[] {
  const named: string[] = []
  const locals: string[] = []
  for (const m of source.matchAll(/\bimport\s+(?!type\b)([^;]*?)\s+from\s*(["'][^"']*["'])/g)) {
    if (!CREDITS_SPECIFIER.test(m[2]!)) continue
    const clause = m[1]!
    const lead = /^(\w+)\s*(?:,|$)/.exec(clause)
    if (lead) locals.push(lead[1]!)
    const ns = /\*\s*as\s+(\w+)/.exec(clause)
    if (ns) locals.push(ns[1]!)
    for (const w of words(/\{([^}]*)\}/.exec(clause)?.[1] ?? "")) {
      if (w.imported.startsWith("estimate")) named.push(w.imported)
      locals.push(w.local)
    }
  }
  for (const m of source.matchAll(/\{([^}]*)\}\s*=\s*await\s+import\(\s*(["'][^"']*["'])\s*\)/g)) {
    if (!CREDITS_SPECIFIER.test(m[2]!)) continue
    for (const w of words(m[1]!)) {
      if (w.imported.startsWith("estimate")) named.push(w.imported)
      locals.push(w.local)
    }
  }
  for (const m of source.matchAll(/\b(\w+)\s*=\s*await\s+import\(\s*(["'][^"']*["'])\s*\)/g)) {
    if (CREDITS_SPECIFIER.test(m[2]!)) locals.push(m[1]!)
  }
  for (const m of source.matchAll(/\(\s*await\s+import\(\s*(["'][^"']*["'])\s*\)\s*\)\s*\.\s*(estimate\w*)/g)) {
    if (CREDITS_SPECIFIER.test(m[1]!)) named.push(m[2]!)
  }
  const via = [...new Set(locals)].flatMap((local) =>
    [...source.matchAll(new RegExp(`\\b${local}\\s*\\.\\s*(estimate\\w*)`, "g"))].map((m) => `${local}.${m[1]}`),
  )
  return [...new Set([...named, ...via])]
}

/** The source from just inside a top-level async function's opening brace to the end of the file. */
function bodyOnward(source: string, name: string): string | null {
  const decl = new RegExp(`(?:export\\s+)?async\\s+function\\s+${name}\\s*\\(`).exec(source)
  if (!decl) return null
  let i = decl.index + decl[0].length
  for (let parens = 1; i < source.length && parens > 0; i++) {
    if (source[i] === "(") parens++
    else if (source[i] === ")") parens--
  }
  // Past the return type (`Promise<{ ok: boolean }>`): the body opens at the first brace outside angle brackets.
  for (let angles = 0; i < source.length; i++) {
    if (source[i] === "<") angles++
    else if (source[i] === ">") angles--
    else if (source[i] === "{" && angles === 0) return source.slice(i + 1)
  }
  return null
}

/** What keeps a pricing script from loading the plugins before it prices; empty when nothing does. */
function pricingScriptProblems(source: string): string[] {
  const problems: string[] = []
  const entry = ENTRY_IMPORT.exec(source)?.[1] ?? ""
  if (!/\bloadPricingPlugins\b/.test(entry) || !/\bexitWhenDone\b/.test(entry)) problems.push("does not import loadPricingPlugins and exitWhenDone from ee/lib/priced-script-entry.js")
  const run = DIRECT_RUN.exec(source)?.[1]
  if (!run) return [...problems, "its direct run does not end through `void exitWhenDone(() => <run>(…))`"]
  const body = bodyOnward(source, run)
  if (body === null) return [...problems, `its run function ${run} was not found`]
  const load = GUARDED_LOAD.exec(body)
  if (!load) return [...problems, `${run} does not refuse on \`if (!(await loadPricingPlugins(…))) return …\``]
  const before = body.slice(0, load.index)
  // A top-level function closes on a brace at the start of a line: past one, the load is not in the run.
  if (/\n\}/.test(before)) problems.push(`${run} does not load the plugins in its own body`)
  else if (READ_BEFORE_LOAD.test(before)) problems.push(`${run} awaits or reads before it loads the plugins`)
  return problems
}

/** Every script under `root` (recursively; tests and their folders left out) that reaches a credits estimate. */
function pricingScripts(root: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(path)
      } else if (/\.[cm]?ts$/.test(entry.name) && !/\.(?:test|d)\.[cm]?ts$/.test(entry.name)) {
        if (creditsEstimates(readFileSync(path, "utf8")).length > 0) out.push(relative(root, path))
      }
    }
  }
  walk(root)
  return out.sort()
}

/** A fixture script: `head` binds the credits module, `call` prices with it, `run` is its run function's opening. */
function fixture(head: string, call: string, run = '  if (!hasCredits()) return { ok: false }\n  if (!(await loadPricingPlugins("fixture"))) return { ok: false }\n  const rows = await readAll()\n'): string {
  return [
    head,
    'import { exitWhenDone, loadPricingPlugins } from "../lib/priced-script-entry.js"',
    "export async function runFixture(opts: { apply: boolean }): Promise<{ ok: boolean; rows?: number }> {",
    `${run}  const price = ${call}`,
    "  return { ok: price > 0, rows: rows.length }",
    "}",
    "const invokedDirectly = process.argv[1] === undefined",
    "if (invokedDirectly) {",
    "  // Exits explicitly.",
    "  void exitWhenDone(() => runFixture({ apply: false }))",
    "}",
  ].join("\n")
}

// Fixture names, not the module's real exports: the guard keys on the `estimate` prefix and the module path alone.
const FORMS: ReadonlyArray<readonly [string, string, string]> = [
  ["a named estimate", 'import { estimateFixtureGraph, type EstimateNode } from "../billing/credits.js"', "await estimateFixtureGraph(rows)"],
  ["a renamed estimate", 'import { estimateFixtureGraph as priceGraph } from "@/ee/billing/credits.js"', "await priceGraph(rows)"],
  ["a class's static estimate", 'import { FixtureService } from "../billing/credits.js"', "await FixtureService.estimateFixtureListing(rows)"],
  ["a default import", 'import credits from "../billing/credits.js"', "await credits.estimateFixtureListing(rows)"],
  ["a namespace import", 'import * as credits from "../billing/credits"', "await credits.estimateFixtureRange(rows)"],
  ["a dynamic import's result", 'const mod = await import("../billing/credits.js")', "await mod.estimateFixtureListing(rows)"],
  ["a dynamic import, destructured", 'const { estimateFixtureRun: priceRun } = await import("../billing/credits.js")', "await priceRun(rows)"],
  ["a dynamic import, called in place", "", '(await import("../billing/credits.js")).estimateFixtureRun(rows)'],
]

describe("the guard reads a credits estimate in every form a script can reach it", () => {
  it.each(FORMS)("%s is a pricing script: refused without the load, passed with it", (_form, head, call) => {
    const withLoad = fixture(head, call)
    const withoutLoad = fixture(head, call, "  if (!hasCredits()) return { ok: false }\n  const rows = await readAll()\n")
    expect(creditsEstimates(withLoad).length).toBeGreaterThan(0)
    expect(pricingScriptProblems(withLoad)).toEqual([])
    expect(creditsEstimates(withoutLoad).length).toBeGreaterThan(0)
    expect(pricingScriptProblems(withoutLoad)).toEqual([expect.stringContaining("does not refuse on")])
  })

  it("is not a pricing script: a type, a binding never priced with, another module", () => {
    expect(creditsEstimates('import type { EstimateNode } from "../billing/credits.js"\nconst n: EstimateNode = x')).toEqual([])
    expect(creditsEstimates('import { FixtureService } from "../billing/credits.js"\nawait FixtureService.adjustFixture(1)')).toEqual([])
    expect(creditsEstimates('import { estimateFixtureGraph } from "../lib/other.js"\nawait estimateFixtureGraph(1)')).toEqual([])
  })
})

describe("the guard holds the order: the plugins load first, and their refusal stops the run", () => {
  const head = 'import { FixtureService } from "../billing/credits.js"'
  const call = "await FixtureService.estimateFixtureListing(rows)"

  it("refuses a run that reads before the load", () => {
    const run = '  const rows = await readAll()\n  if (!(await loadPricingPlugins("fixture"))) return { ok: false }\n'
    expect(pricingScriptProblems(fixture(head, call, run))).toEqual([expect.stringContaining("awaits or reads before it loads the plugins")])
  })

  it("refuses a run that queries the database (unawaited) before the load", () => {
    const run = '  const query = supabase.from("published_apps")\n  if (!(await loadPricingPlugins("fixture"))) return { ok: false }\n  const rows = await query\n'
    expect(pricingScriptProblems(fixture(head, call, run))).toEqual([expect.stringContaining("awaits or reads before it loads the plugins")])
  })

  it("refuses a run whose load sits in another function", () => {
    const source = `${fixture(head, call, "  const rows = [] as number[]\n")}\nasync function later() {\n  if (!(await loadPricingPlugins("fixture"))) return\n}\n`
    expect(pricingScriptProblems(source)).toEqual([expect.stringContaining("does not load the plugins in its own body")])
  })

  it("refuses a run that ignores the load's answer", () => {
    const run = '  await loadPricingPlugins("fixture")\n  const rows = await readAll()\n'
    expect(pricingScriptProblems(fixture(head, call, run))).toEqual([expect.stringContaining("does not refuse on")])
  })

  it("passes a refusal written as a block", () => {
    const run = '  if (!(await loadPricingPlugins("fixture"))) {\n    console.error("no plugins")\n    return { ok: false }\n  }\n  const rows = await readAll()\n'
    expect(pricingScriptProblems(fixture(head, call, run))).toEqual([])
  })

  it("refuses a script whose direct run does not exit through exitWhenDone", () => {
    const source = fixture(head, call).replace("void exitWhenDone(() => runFixture({ apply: false }))", "runFixture({ apply: false }).then((r) => { process.exitCode = r.ok ? 0 : 1 })")
    expect(pricingScriptProblems(source)).toEqual([expect.stringContaining("does not end through")])
  })
})

describe("the guard walks the script folders recursively", () => {
  it("finds a pricing script in a subfolder, and leaves tests out", () => {
    const root = mkdtempSync(join(tmpdir(), "priced-scripts-"))
    try {
      mkdirSync(join(root, "lib", "deep"), { recursive: true })
      mkdirSync(join(root, "__tests__"))
      writeFileSync(join(root, "lib", "deep", "reprice.ts"), fixture('import * as credits from "../../billing/credits.js"', "await credits.estimateFixtureRange(rows)"))
      writeFileSync(join(root, "__tests__", "reprice.test.ts"), fixture('import * as credits from "../billing/credits.js"', "await credits.estimateFixtureRange(rows)"))
      writeFileSync(join(root, "unrelated.ts"), "export const x = 1\n")
      expect(pricingScripts(root)).toEqual([join("lib", "deep", "reprice.ts")])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("every script that prices a workflow loads the private plugins first and exits explicitly", () => {
  const backendSrc = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..")
  const pricing = ["ee/scripts", "scripts"].flatMap((dir) => pricingScripts(join(backendSrc, dir)).map((f) => join(dir, f)))

  it("finds the pricing scripts (the listing backfills among them)", () => {
    expect(pricing).toEqual(
      expect.arrayContaining(["ee/scripts/backfill-listing-range.ts", "ee/scripts/backfill-llm-listing-prices.ts", "ee/scripts/backfill-speech-app-prices.ts"]),
    )
  })

  it.each(pricing)("%s", (file) => {
    expect(pricingScriptProblems(readFileSync(join(backendSrc, file), "utf8"))).toEqual([])
  })
})

// @test-watches backend/src/**/*.ts
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * A run an alternate route made names only this install's own files where its
 * job's owner reads it (decided 2026-12-10). Two places hold the rule:
 *  - a run with a job row of its own completes through `finalizeJobWithMedia`
 *    (lib/job-finalize.ts, step 3d, lib/routed-output-links.ts), which leaves
 *    any other link of a routed run out, whichever field a lane wrote it in;
 *  - a plugin's segments, which run on the route inside the plugin's own job
 *    with no row of their own, are held by the toolkit's job writes
 *    (lib/private-plugins/routed-plugin-output.ts).
 * This checks, by reading the source:
 *  - a file that sends a job to a route (`routeJob:` / `imageRouteJob:`), each
 *    recovery the reconcile cron runs for a route's kinds (and the reconcile
 *    modules they reach), and every file those import directly, completes no
 *    job and writes no job output itself beyond the writes listed below, each
 *    with why it is never a routed run's;
 *  - the entity lanes' own completion (`finalizeEntityJob`, which a routed
 *    motion clip completes through) writes only what it stored itself;
 *  - every toolkit function that writes a job's output holds a routed run's
 *    route values.
 * It reads writes spelled in the source (`output_data:`, a quoted key, the
 * `{ output_data }` shorthand, a completion call). An output built in one
 * file and written by a function of a file outside this set, a raw database
 * write a plugin makes itself, and a write in SQL are not seen here.
 * A new direct completion or output write fails here: route it through the
 * funnel (or the toolkit's hold), or list it with its reason.
 */

const SRC = join(__dirname, "..")

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" || name === "node_modules" ? [] : sourceFiles(path)
    return path.endsWith(".ts") && !path.endsWith(".test.ts") && !path.endsWith(".d.ts") ? [path] : []
  })
}

const rel = (path: string): string => relative(SRC, path).split(sep).join("/")

/** Code only: comments may name the writes they explain. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")
}

/** Code with every plain string's text emptied (a column list in a `select` names no write). */
function withoutStrings(src: string): string {
  return src.replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
}

/** The `.ts` files a file imports by a relative path. */
function importsOf(file: string): string[] {
  const src = readFileSync(file, "utf8")
  return [...src.matchAll(/(?:from\s+|import\()\s*["'](\.{1,2}\/[^"']+)\.js["']/g)]
    .map((m) => resolve(dirname(file), `${m[1]}.ts`))
    .filter((p) => existsSync(p))
}

const DIRECT_COMPLETION = /\bmarkJobCompleted(?:Detailed)?\(/g
/** A key of an object that a write is built from, in any spelling; a type's field (`output_data: Record<…>`) is not a write. */
const OUTPUT_KEY = /\boutput_data\s*\??:(?!\s*(?:Record<|unknown\b|PluginJobOutput\b))/g
const QUOTED_OUTPUT_KEY = /["'`]output_data["'`]\s*:/g
const SHORTHAND_OUTPUT = /[{,]\s*output_data\s*(?=[,}])/g

function writesOf(file: string): { completions: number; outputWrites: number } {
  const src = code(readFileSync(file, "utf8"))
  const bare = withoutStrings(src)
  return {
    completions: (bare.match(DIRECT_COMPLETION) ?? []).length,
    outputWrites: (src.match(QUOTED_OUTPUT_KEY) ?? []).length + (bare.match(OUTPUT_KEY) ?? []).length + (bare.match(SHORTHAND_OUTPUT) ?? []).length,
  }
}

/**
 * The recoveries the reconcile cron runs for a route's kinds (the modules it
 * loads in its `ALTERNATE_ROUTE_KINDS` / `IMAGE_ROUTE_KINDS` branches), and
 * every reconcile module they reach: what delivers a routed run that its
 * worker did not.
 */
function routedRecoveries(): string[] {
  const cron = code(readFileSync(join(SRC, "lib/reconcile/cron.ts"), "utf8"))
  const entries = [...cron.matchAll(/(?:ALTERNATE_ROUTE_KINDS|IMAGE_ROUTE_KINDS)\.has\(kind\)\)\s*\{[\s\S]{0,400}?import\(\s*["']\.\/([^"']+)\.js["']\s*\)/g)]
    .map((m) => join(SRC, "lib/reconcile", `${m[1]}.ts`))
  const reconcileDir = join(SRC, "lib/reconcile") + sep
  const seen = new Set<string>()
  const queue = [...entries]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    for (const next of importsOf(file)) if (next.startsWith(reconcileDir)) queue.push(next)
  }
  return [...seen].map(rel).sort()
}

/** Direct writes the routed files and their direct imports may keep, by file: how many, and why none is a routed run's own. */
const KNOWN: Record<string, { completions: number; outputWrites: number; why: string }> = {
  "workers/handlers/video-ai.ts": {
    completions: 1,
    outputWrites: 2,
    why: "the video mask lane (its output is the mask it stored; no route runs a mask) and the voiced run's checkpoint of the track it stored itself before it completes",
  },
  "workers/handlers/entity.ts": {
    completions: 1,
    outputWrites: 1,
    why: "generate-script: text from the language lane, never sent to a route",
  },
  "lib/job-finalize.ts": {
    completions: 1,
    outputWrites: 1,
    why: "the completion funnel itself: its one write comes after step 3d (checked below)",
  },
  "lib/entity-finalize.ts": {
    completions: 1,
    outputWrites: 1,
    why: "the entity lanes' completion: it writes only what it stored (checked below)",
  },
  "lib/reconcile/kie.ts": {
    completions: 1,
    outputWrites: 1,
    why: "a transcript the default provider's reconcile delivers (text, never a route's run); its media recoveries complete through the funnel",
  },
  "lib/private-plugins/types.ts": {
    completions: 1,
    outputWrites: 0,
    why: "the toolkit's types: `markJobCompleted(` there is a method's signature, not a call (the toolkit's writes are checked below)",
  },
  "workers/shared.ts": {
    completions: 5,
    outputWrites: 3,
    why: "markJobCompleted's own definition and its policy note, and the local ffmpeg lanes' completions of a file they made and stored themselves",
  },
}

describe("a routed run's output goes through the completion funnel", () => {
  const files = sourceFiles(SRC)
  const recoveries = routedRecoveries()
  const routed = files.filter((f) => /\b(?:routeJob|imageRouteJob)\s*:/.test(code(readFileSync(f, "utf8"))) || recoveries.includes(rel(f)))
  const helpers = [...new Set(routed.flatMap(importsOf))].filter((f) => !routed.includes(f))

  it("finds the routed lanes and the recoveries the cron runs for a route (the scan still sees them)", () => {
    const names = routed.map(rel)
    for (const f of [
      "workers/handlers/video-ai.ts",
      "workers/handlers/entity.ts",
      "workers/handlers/image-ai.ts",
      "lib/reconcile/alternate-route.ts",
      "lib/reconcile/image-route.ts",
      "lib/reconcile/kie.ts",
      "lib/reconcile/entity-recovery.ts",
    ]) {
      expect(names).toContain(f)
    }
    expect(helpers.map(rel)).toContain("workers/shared.ts")
  })

  it("the write pattern sees every spelling of an output write, and not a type or a column list", () => {
    const sample = [
      'update({ output_data: x })',
      'update({ "output_data": x })',
      "update({ 'output_data': x })",
      "update({ output_data })",
      "update({ status, output_data, error })",
      'select("id, output_data, status")',
      "interface R { output_data: Record<string, unknown> | null }",
      "type T = { output_data?: unknown }",
    ].join("\n")
    const bare = withoutStrings(sample)
    const count = (sample.match(QUOTED_OUTPUT_KEY) ?? []).length + (bare.match(OUTPUT_KEY) ?? []).length + (bare.match(SHORTHAND_OUTPUT) ?? []).length
    expect(count).toBe(5)
  })

  it("no routed file, and no file one imports, completes a job or writes its output beside the funnel, but the listed ones", () => {
    const found: Record<string, { completions: number; outputWrites: number }> = {}
    for (const f of [...routed, ...helpers]) {
      const w = writesOf(f)
      if (w.completions > 0 || w.outputWrites > 0) found[rel(f)] = w
    }
    const known = Object.fromEntries(Object.entries(KNOWN).map(([f, k]) => [f, { completions: k.completions, outputWrites: k.outputWrites }]))
    expect(found).toEqual(known)
  })

  it("the funnel itself still applies the rule (finalize step 3d), protecting what it stored", () => {
    const src = code(readFileSync(join(SRC, "lib/job-finalize.ts"), "utf8"))
    expect(src).toMatch(/if \(ranOnAlternateRoute\(job, result\)\) \{\s*const own = withOwnLinksOnly\(outputData, job\.input_data, new Set\(ledger\.urls\(\)\)\)/)
    // A result the rule would leave out fails the finalize for good (a retry could pay for the run again).
    expect(src).toMatch(/new DeterministicJobError\(ROUTED_RESULT_NOT_STORED_MESSAGE\)/)
    // Applied before the completion write, whose output it is.
    expect(src.indexOf("withOwnLinksOnly(outputData")).toBeLessThan(src.indexOf("markJobCompletedDetailed("))
  })

  it("the entity completion writes only what it stored (and the asset type)", () => {
    const src = code(readFileSync(join(SRC, "lib/entity-finalize.ts"), "utf8"))
    expect(src).toMatch(/const outputData: Record<string, unknown> = \{ \.\.\.stored \}/)
    const assigned = [...src.matchAll(/\boutputData\.(\w+)\s*=/g)].map((m) => m[1])
    expect(assigned).toEqual(["assetType"])
    expect(src.match(/output_data\s*:/g)).toEqual(["output_data:"])
    expect(src).toMatch(/output_data:\s*outputData,/)
  })
})

describe("a plugin's routed run: every toolkit write of a job's output holds its route values", () => {
  const toolkit = code(readFileSync(join(SRC, "lib/private-plugins/toolkit.ts"), "utf8"))
  const functions = [...toolkit.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm)].map((m, i, all) => ({
    name: m[1]!,
    body: toolkit.slice(m.index, i + 1 < all.length ? all[i + 1]!.index : toolkit.length),
  }))
  const writesJob = (body: string): boolean =>
    /\.from\(\s*["']jobs["']\s*\)[\s\S]{0,400}?\.(?:update|insert|upsert)\(/.test(body) ||
    /\bmarkJobCompleted(?:Detailed)?\(|\bmarkJobFailed(?:Detailed)?\(|\binsert(?:Stamped)?JobIdempotent(?:<[^>]*>)?\(/.test(body)
  const holds = (body: string): boolean => /\bpluginOutputToWrite\(|\bwithRouteValuesHeldOnInsert\(/.test(body)

  /** Toolkit functions that write a job row but never its output, and why. */
  const NO_OUTPUT: Record<string, string> = {
    clearReconcileSentinel: "clears the reconcile sentinel columns only",
    pluginMarkJobFailed: "writes the failure (its text through the failure funnel) and no output",
  }

  it("finds the write points (the scan still sees them)", () => {
    const names = functions.filter((f) => writesJob(f.body)).map((f) => f.name)
    for (const name of ["updateJobCheckpoint", "pluginMarkJobCompleted", "pluginMarkJobFailedWithOutput", "insertJobWithIdempotencyKey", "insertJobWithProvenance"]) {
      expect(names).toContain(name)
    }
  })

  it("each one holds the route values, but the listed ones that write no output", () => {
    const unheld = functions.filter((f) => writesJob(f.body) && !holds(f.body)).map((f) => f.name).sort()
    expect(unheld).toEqual(Object.keys(NO_OUTPUT).sort())
    for (const name of Object.keys(NO_OUTPUT)) {
      const body = functions.find((f) => f.name === name)!.body
      expect(withoutStrings(body).match(OUTPUT_KEY) ?? []).toEqual([])
    }
  })

  it("the checkpoint read gives the held values back; every other raw read answers without them", () => {
    const body = (name: string) => functions.find((f) => f.name === name)?.body ?? ""
    expect(body("readJobCheckpoint")).toMatch(/withRouteValuesRestored\(/)
    for (const name of ["toPluginJobRow", "readOwnedJob", "findJobByIdempotencyKey"]) {
      expect(body(name), name).toMatch(/withoutRouteHeld\(/)
      expect(body(name), name).not.toMatch(/withRouteValuesRestored\(/)
    }
    // No other toolkit function gives them back.
    const restoring = functions.filter((f) => /withRouteValuesRestored\(/.test(f.body)).map((f) => f.name).sort()
    expect(restoring).toEqual(["pluginMarkJobCompleted", "readJobCheckpoint", "updateJobCheckpoint"])
  })

  it("the toolkit marks a job that used the route where it hands over a route result or task id", () => {
    const body = (name: string) => functions.find((f) => f.name === name)?.body ?? ""
    expect(body("withRouted")).toMatch(/if \(result\.routedVia\) noteRoutedPluginJob\(getJobId\(\)\)/)
    expect(body("toVideoReconcileOpts")).toMatch(/if \(isRouteTaskId\(taskId\)\) noteRoutedPluginJob\(getJobId\(\)\)/)
    expect(body("getVideoTaskStatus")).toMatch(/if \(routed\) \{\s*[\s\S]{0,40}noteRoutedPluginJob\(getJobId\(\)\)/)
  })
})

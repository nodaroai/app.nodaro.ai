// @test-watches backend/src/**/*.ts
/**
 * ESTIMATE REFUSAL SITES — every caller of a workflow or node estimate answers
 * its refusal (`lib/estimate-refusal.ts`) instead of failing the whole response.
 *
 * A run estimate refuses what its run would refuse: a metered LLM model with
 * no price (`llm_model_unpriced`) and a routed video request its route cannot
 * take (`route_cannot_take_request`, for what the node's own settings decide).
 * A caller that answers only one of them — or neither — turns one refused node
 * into a 500, a default error body, or a whole shared page marked failed. So
 * every call of an estimator must be one of:
 *
 *   - ANSWERED: inside the `try` of a try/catch whose catch calls
 *     `replyIfEstimateRefused` (an estimate, a quote, a check that guards a
 *     run: the refusal's own status and body) or `unpricedEstimateOf`;
 *   - DESCRIBED: inside the function handed to `describeEstimate` (a surface
 *     that shows a price beside what it describes: served without the price,
 *     a field says why);
 *   - in a WRAPPER: the call's nearest function is a top-level function (or a
 *     top-level class's method), which then refuses as the estimator does, so
 *     its own callers are held to the same rule, transitively, by its name.
 *
 * Anything else — a call in a route handler with no such catch, or a catch
 * that answers only the unpriced model — fails here, naming the site.
 *
 * The estimators are read off the billing module (`estimateWorkflow…Credits…`
 * and `estimateRunSet…`). The listing estimators (`…Listing…`) are not run
 * estimates: their refusals are the listing's own set (`listing-refusal.ts`),
 * held by `listing-estimate-sites.test.ts`. A catch that SWALLOWS a refusal
 * (no answer, no rethrow) is not told apart from one that rethrows: it is
 * walked past, as a rethrow is.
 */
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { SCAN_TIMEOUT_MS, eachSourceFile, lineOf, parseText } from "./source-scan.js"

const ESTIMATOR_FILE = "ee/billing/credits.ts"
const HELPER_FILE = "lib/estimate-refusal.ts"
/** The calls in a catch that answer an estimate's refusal. */
const ANSWERS: ReadonlySet<string> = new Set(["replyIfEstimateRefused", "unpricedEstimateOf"])
const DESCRIBE = "describeEstimate"

type Via = "answered" | "described" | "unhandled" | { readonly wrapper: string }
interface Site {
  readonly rel: string
  readonly line: number
  readonly name: string
  readonly via: Via
}

function calleeName(call: ts.CallExpression): string | undefined {
  const e = call.expression
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return undefined
}

function callsAny(node: ts.Node, names: ReadonlySet<string>): boolean {
  let found = false
  const rec = (n: ts.Node): void => {
    if (found) return
    if (ts.isCallExpression(n)) {
      const name = calleeName(n)
      if (name !== undefined && names.has(name)) {
        found = true
        return
      }
    }
    n.forEachChild(rec)
  }
  rec(node)
  return found
}

const isFunctionLike = (n: ts.Node): boolean =>
  ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n) ||
  ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)

/** The name a top-level function (or a top-level class's method) is called by; undefined for a nested one. `ancestors` ends with `fn`'s parent. */
function topLevelName(fn: ts.Node, ancestors: readonly ts.Node[]): string | undefined {
  const parent = ancestors[ancestors.length - 1]
  if (ts.isFunctionDeclaration(fn)) return parent && ts.isSourceFile(parent) ? fn.name?.text : undefined
  if (ts.isMethodDeclaration(fn)) {
    const grand = ancestors[ancestors.length - 2]
    return parent && ts.isClassDeclaration(parent) && grand && ts.isSourceFile(grand) && ts.isIdentifier(fn.name) ? fn.name.text : undefined
  }
  if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
    const [decl, list, statement, file] = [1, 2, 3, 4].map((k) => ancestors[ancestors.length - k])
    if (decl && ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && list && ts.isVariableDeclarationList(list) && statement && ts.isVariableStatement(statement) && file && ts.isSourceFile(file)) {
      return decl.name.text
    }
  }
  return undefined
}

/** How a call is answered, from the call up to its nearest function. `ancestors` runs from the file to the call's parent. */
function classify(call: ts.CallExpression, ancestors: readonly ts.Node[]): Via {
  let child: ts.Node = call
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const parent = ancestors[i]!
    if (isFunctionLike(child)) {
      if (ts.isCallExpression(parent) && calleeName(parent) === DESCRIBE && parent.arguments.some((a) => a === child)) return "described"
      const top = topLevelName(child, ancestors.slice(0, i + 1))
      return top !== undefined ? { wrapper: top } : "unhandled"
    }
    if (ts.isTryStatement(parent) && parent.tryBlock === child && parent.catchClause && callsAny(parent.catchClause.block, ANSWERS)) return "answered"
    child = parent
  }
  return "unhandled"
}

/** Every call in `sf` of one of `names` (directly, or under an alias an import or a destructuring gives it), classified. */
function sitesIn(sf: ts.SourceFile, rel: string, names: ReadonlySet<string>): Site[] {
  const aliases = new Map<string, string>([...names].map((n) => [n, n]))
  const collectAliases = (n: ts.Node): void => {
    if (ts.isImportSpecifier(n) && n.propertyName && names.has(n.propertyName.text)) aliases.set(n.name.text, n.propertyName.text)
    if (ts.isBindingElement(n) && n.propertyName && ts.isIdentifier(n.propertyName) && names.has(n.propertyName.text) && ts.isIdentifier(n.name)) {
      aliases.set(n.name.text, n.propertyName.text)
    }
    n.forEachChild(collectAliases)
  }
  collectAliases(sf)
  const sites: Site[] = []
  const stack: ts.Node[] = []
  const rec = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const local = calleeName(n)
      const entry = local !== undefined ? aliases.get(local) : undefined
      if (entry !== undefined) sites.push({ rel, line: lineOf(sf, n), name: entry, via: classify(n, stack) })
    }
    stack.push(n)
    n.forEachChild(rec)
    stack.pop()
  }
  rec(sf)
  return sites
}

/** The run estimators the billing module defines (functions and `CreditsService` statics), the listing ones aside. */
function estimatorNames(): Set<string> {
  const names = new Set<string>()
  eachSourceFile(["estimateWorkflow"], (sf, rel) => {
    if (rel !== ESTIMATOR_FILE) return
    const rec = (n: ts.Node): void => {
      if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && ts.isIdentifier(n.name)) {
        const name = n.name.text
        if (/^estimate(?:Workflow|RunSet)\w*$/.test(name) && !name.includes("Listing")) names.add(name)
      }
      n.forEachChild(rec)
    }
    rec(sf)
  })
  return names
}

/** Every estimator call site in backend/src, wrappers followed to their callers by name until none is new. */
function census(): { sites: Site[]; wrappers: Map<string, string> } {
  const base = estimatorNames()
  const wrappers = new Map<string, string>()
  const sites: Site[] = []
  let fresh: Set<string> = base
  while (fresh.size > 0) {
    const names = fresh
    fresh = new Set()
    eachSourceFile([...names], (sf, rel) => {
      if (rel === ESTIMATOR_FILE || rel === HELPER_FILE) return
      for (const site of sitesIn(sf, rel, names)) {
        sites.push(site)
        if (typeof site.via === "object" && !base.has(site.via.wrapper) && !wrappers.has(site.via.wrapper)) {
          wrappers.set(site.via.wrapper, rel)
          fresh.add(site.via.wrapper)
        }
      }
    })
  }
  return { sites, wrappers }
}

const describeSite = (s: Site) => `${s.rel}:${s.line} ${s.name}`

describe("the classifier", () => {
  const classifyText = (text: string) => sitesIn(parseText("x.ts", text), "x.ts", new Set(["estimateWorkflowCreditsDetailed"])).map((s) => s.via)

  it("answered: a try whose catch calls replyIfEstimateRefused", () => {
    expect(classifyText(`app.get("/x", async (req, reply) => { try { await estimateWorkflowCreditsDetailed(n, e) } catch (err) { if (await replyIfEstimateRefused(reply, err, "x")) return reply; throw err } })`)).toEqual(["answered"])
  })

  it("unhandled: a catch that answers only the unpriced model", () => {
    expect(classifyText(`app.get("/x", async (req, reply) => { try { await estimateWorkflowCreditsDetailed(n, e) } catch (err) { if (await replyIfLlmUnpriced(reply, err)) return reply; throw err } })`)).toEqual(["unhandled"])
  })

  it("unhandled: no catch at all in a route handler", () => {
    expect(classifyText(`export async function routes(app) { app.get("/x", async () => estimateWorkflowCreditsDetailed(n, e)) }`)).toEqual(["unhandled"])
  })

  it("described: inside the function handed to describeEstimate", () => {
    expect(classifyText(`app.get("/x", async () => { const r = await describeEstimate(() => estimateWorkflowCreditsDetailed(n, e), "x") })`)).toEqual(["described"])
  })

  it("a wrapper: a top-level function, or a top-level const arrow, under an alias too", () => {
    expect(classifyText(`export async function priceIt() { const { estimateWorkflowCreditsDetailed: est } = await import("./c.js"); return est(n, e) }`)).toEqual([{ wrapper: "priceIt" }])
    expect(classifyText(`const priceIt = async () => estimateWorkflowCreditsDetailed(n, e)`)).toEqual([{ wrapper: "priceIt" }])
  })

  it("an inner try whose catch does not answer is walked past to the one that does", () => {
    expect(classifyText(`app.get("/x", async (req, reply) => { try { try { await estimateWorkflowCreditsDetailed(n, e) } catch (err) { if (isOther(err)) return null; throw err } } catch (err) { if (await replyIfEstimateRefused(reply, err, "x")) return reply; throw err } })`)).toEqual(["answered"])
  })

  it("a call in the catch itself is not answered by that catch", () => {
    expect(classifyText(`app.get("/x", async (req, reply) => { try { x() } catch (err) { await estimateWorkflowCreditsDetailed(n, e); await replyIfEstimateRefused(reply, err, "x") } })`)).toEqual(["unhandled"])
  })
})

describe("every estimate caller answers its refusal", () => {
  let scanned: ReturnType<typeof census> | undefined
  const scan = () => (scanned ??= census())

  it("finds the estimators, the wrappers over them and their callers (the scan is alive)", () => {
    const { sites, wrappers } = scan()
    expect([...wrappers.keys()]).toEqual(expect.arrayContaining(["estimateUseCaseCredits", "renderFinalCredits", "fromFailedCover", "appRunResumeCredits"]))
    const answeredIn = new Set(sites.filter((s) => s.via === "answered" || s.via === "described").map((s) => s.rel))
    expect([...answeredIn]).toEqual(expect.arrayContaining([
      "ee/routes/credits.ts",
      "routes/presentation.ts",
      "routes/api-tokens.ts",
      "routes/component-execute.ts",
      "routes/workflow-render-final.ts",
      "routes/workflow-execution.ts",
      "routes/use-case-run.ts",
      "routes/use-case-continue.ts",
      "routes/app-run-resume.ts",
    ]))
  }, SCAN_TIMEOUT_MS)

  it("every wrapper is called somewhere the scan sees (one passed by reference — a route handler — would hide its callers)", () => {
    const { sites, wrappers } = scan()
    const called = new Set(sites.map((s) => s.name))
    expect([...wrappers].filter(([name]) => !called.has(name)).map(([name, rel]) => `${rel} ${name}`)).toEqual([])
  }, SCAN_TIMEOUT_MS)

  it("no call site leaves a refusal unanswered", () => {
    const { sites } = scan()
    expect(sites.filter((s) => s.via === "unhandled").map(describeSite)).toEqual([])
  }, SCAN_TIMEOUT_MS)
})

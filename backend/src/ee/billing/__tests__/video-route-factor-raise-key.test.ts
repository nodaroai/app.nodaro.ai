// @test-watches backend/src/**/*.ts
// @test-units-by-name names no node type: it scans the server's sources for where a price factor is raised
/**
 * A price correction is saved under the key its run was quoted and read with
 * (decided 2026-12-11): the key a quote READ, kept on the quote's own record
 * (a job's routing decision, a segment's start) — never one re-derived from a
 * price id, which need not say whether the run carried a reference video
 * (Wan 3.0 and Prime, HappyWan and Prime, MiniMax H3 have no `-ref` ids) nor
 * spell its resolution as the request did. So:
 *
 *  - an automatic factor write goes through one funnel: the store's
 *    `updateVideoRoutePriceFactor` is called only by `raiseFactorFrom`
 *    (video-route-settlement.ts);
 *  - a function that raises a factor never derives a key itself: it calls
 *    neither `priceFactorKey` nor `routedPriceIdOf`, so its key can only come
 *    from a quote's record;
 *  - nowhere does `priceFactorKey` take what `routedPriceIdOf` parsed from a
 *    price id, except a listing, which prices a listed id, has no request, and
 *    writes no factor.
 *
 * The behaviour itself, model by model: video-route-segment-factor-key.test.ts.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { parseWithParents } from "./census-ast.js"

const SRC = join(__dirname, "../../..")

function sources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__" && entry.name !== "node_modules" && entry.name !== "_generated") out.push(...sources(path))
    } else if (/\.ts$/.test(entry.name) && !/\.(test|d)\.ts$/.test(entry.name)) {
      out.push(path)
    }
  }
  return out
}

/** Where a listed id's factor is read by its price id (a listing has no request; it writes no factor). */
const READS_BY_PRICE_ID: ReadonlyMap<string, string> = new Map([
  ["ee/billing/video-route-listing.ts", "a listed id prices both runs it covers; the listing reads, never raises"],
])

const NAMES = ["raiseFactorFrom", "updateVideoRoutePriceFactor", "priceFactorKey", "routedPriceIdOf"] as const

/** The files that name any of the four, parsed. */
const files = sources(SRC).flatMap((path) => {
  const text = readFileSync(path, "utf8")
  return NAMES.some((n) => text.includes(n)) ? [{ rel: relative(SRC, path), sf: parseWithParents(path, text) }] : []
})

const strip = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e) || ts.isAsExpression(e) || ts.isAwaitExpression(e) ? strip(e.expression) : e

/** The name a call calls (`f(…)` or `x.f(…)`). */
function calleeName(call: ts.CallExpression): string | undefined {
  const e = strip(call.expression)
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return undefined
}

function callsIn(node: ts.Node): ts.CallExpression[] {
  const out: ts.CallExpression[] = []
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) out.push(n)
    ts.forEachChild(n, visit)
  }
  visit(node)
  return out
}

/** The outermost function a node is in (a callback inside it counts as the same function); the file when it is in none. */
function outermostFunction(node: ts.Node): ts.Node {
  let found: ts.Node | undefined
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) found = n
  return found ?? node.getSourceFile()
}

function functionName(fn: ts.Node): string {
  if (ts.isSourceFile(fn)) return "(module)"
  const named = (fn as { name?: ts.Node }).name
  if (named && ts.isIdentifier(named)) return named.text
  const parent = fn.parent
  return parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name) ? parent.name.text : "(anonymous)"
}

/** Whether `arg` is what `routedPriceIdOf` parsed: the call itself, a name bound to it in the same file, or a spread of either. */
function isParsedPriceId(arg: ts.Expression, parsedNames: ReadonlySet<string>): boolean {
  const e = strip(arg)
  if (ts.isCallExpression(e)) return calleeName(e) === "routedPriceIdOf"
  if (ts.isIdentifier(e)) return parsedNames.has(e.text)
  if (ts.isObjectLiteralExpression(e)) return e.properties.some((p) => ts.isSpreadAssignment(p) && isParsedPriceId(p.expression, parsedNames))
  return false
}

/** Names the file binds to a `routedPriceIdOf(…)` result (`const parsed = routedPriceIdOf(id)`). */
function parsedPriceIdNames(sf: ts.SourceFile): Set<string> {
  const out = new Set<string>()
  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const init = strip(n.initializer)
      if (ts.isCallExpression(init) && calleeName(init) === "routedPriceIdOf") out.add(n.name.text)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

describe("a price correction is saved under the key its run was quoted with", () => {
  it("the factor store's automatic write is called only by raiseFactorFrom (video-route-settlement.ts)", () => {
    const writers = files.flatMap(({ rel, sf }) =>
      callsIn(sf).filter((c) => calleeName(c) === "updateVideoRoutePriceFactor").map((c) => `${rel} ${functionName(outermostFunction(c))}`))
    expect(writers).toEqual(["ee/billing/video-route-settlement.ts raiseFactorFrom"])
  })

  it("a function that raises a factor derives no key: it calls neither priceFactorKey nor routedPriceIdOf", () => {
    const raisers = new Map<ts.Node, string>()
    for (const { rel, sf } of files) {
      for (const call of callsIn(sf)) {
        if (calleeName(call) !== "raiseFactorFrom") continue
        const fn = outermostFunction(call)
        if (functionName(fn) !== "raiseFactorFrom") raisers.set(fn, `${rel} ${functionName(fn)}`)
      }
    }
    // The two raises today: a job's own settlement (its routing decision's key) and a run's segments (each start's key).
    expect([...raisers.values()].sort()).toEqual(["ee/billing/video-route-runs.ts settleRoutedRunJob", "ee/billing/video-route-settlement.ts settleRoutedJob"])
    const deriving = [...raisers].flatMap(([fn, where]) =>
      callsIn(fn).map(calleeName).filter((n) => n === "priceFactorKey" || n === "routedPriceIdOf").map((n) => `${where} calls ${n}`))
    expect(deriving).toEqual([])
  })

  it("priceFactorKey never takes a parsed price id, except where a listing reads a listed id's factor", () => {
    const found = new Map<string, number>()
    for (const { rel, sf } of files) {
      const parsed = parsedPriceIdNames(sf)
      for (const call of callsIn(sf)) {
        if (calleeName(call) !== "priceFactorKey" || !call.arguments[0] || !isParsedPriceId(call.arguments[0], parsed)) continue
        found.set(rel, (found.get(rel) ?? 0) + 1)
      }
    }
    expect([...found.keys()].filter((rel) => !READS_BY_PRICE_ID.has(rel))).toEqual([])
    // Each exception still reads that way (an entry with nothing left to excuse is removed).
    expect([...READS_BY_PRICE_ID.keys()].filter((rel) => !found.has(rel))).toEqual([])
  })
})

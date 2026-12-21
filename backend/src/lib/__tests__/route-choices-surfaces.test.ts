import ts from "typescript"
import { describe, expect, it } from "vitest"
import { SCAN_TIMEOUT_MS, eachSourceFile, walk } from "./source-scan.js"

/**
 * ROUTE CHOICE SURFACES — the choices a model is not offered right now
 * (lib/route-choices.ts) are decided in ONE host function, `routeChoicesNow`,
 * and every surface that lists, quotes or admits a model's choices reads it:
 *
 *   - `GET /v1/models` and MCP `list_models` (every file that projects a model
 *     for a listing, `projectModel`, also reads it, so the hidden choices it
 *     passes come from the one function), and MCP `get_app_inputs`;
 *   - the editor's and the published apps' answer, `GET /v1/surface/availability`;
 *   - every estimate, through the price table (`getChargedPriceTable`), and the
 *     listing, which never freezes a hidden choice (`estimateWorkflowListingRange`);
 *   - the run's admission on both reservation lanes and `/v1/quote`'s pricing
 *     (`admitRoutedVideo`, `admitRoutedVideoAnywhere`, `quoteRoutedVideo`);
 *   - the orchestrator, before a run's first node (after the run's values are
 *     merged, before they are pinned);
 *   - every lane that starts or continues an app run, beside the choices the
 *     app left out at publish.
 *
 * And nothing else asks the route service's `routeChoices` member: a surface
 * that read it directly would skip the normalization, the publish and the guards.
 */

/** The names a source file calls (`f(…)`, `a.f(…)`), comments and strings left out. */
function calledNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  walk(sf, (n) => {
    if (!ts.isCallExpression(n)) return
    const e = n.expression
    if (ts.isIdentifier(e)) names.add(e.text)
    else if (ts.isPropertyAccessExpression(e)) names.add(e.name.text)
  })
  return names
}

/** The calls made inside the named function declaration of a file. */
function callsInFunction(sf: ts.SourceFile, name: string): Set<string> | null {
  let found: ts.FunctionDeclaration | null = null
  walk(sf, (n) => {
    if (!found && ts.isFunctionDeclaration(n) && n.name?.text === name) found = n
  })
  if (!found) return null
  const names = new Set<string>()
  walk(found, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) names.add(n.expression.text)
  })
  return names
}

const SURFACE_FILES: ReadonlyArray<readonly [string, string | null]> = [
  ["routes/models.ts", null],
  ["lib/mcp/tools/models.ts", null],
  // get_app_inputs: each input's options, live.
  ["lib/mcp/tools/apps.ts", null],
  // A listing never stores a hidden choice among the ones a version left out.
  ["ee/billing/credits.ts", "estimateWorkflowListingRange"],
  // The editor's reference-video estimate falls back with its admission.
  ["ee/billing/video-route-admission.ts", "routedRefVideoEstimate"],
  // A plugin parent's quote of its reference-video child falls back as that child's admission does.
  ["ee/billing/video-route-admission.ts", "routedRefVideoHoldQuote"],
  // A draft's finalize is refused by name where its 1080p is hidden, at its admission, its quote and its
  // platform-priced ask: all three build its request through the one builder, which asks first.
  ["ee/billing/video-route-admission.ts", "draftFinalizeRouteRequest"],
  // A run's pre-run check, the estimates and the app lanes read each node through the one reading.
  ["lib/route-choice-refusal.ts", "hiddenRouteChoiceRunRefusal"],
  // A Pro run's planned pricing falls back as its segments' admission does.
  ["ee/billing/video-route-planned.ts", "routedRunPricing"],
  ["routes/surface-availability.ts", null],
  ["lib/route-choice-refusal.ts", null],
  ["ee/billing/credits.ts", "getChargedPriceTable"],
  ["ee/billing/video-route-admission.ts", "admitRoutedVideo"],
  ["ee/billing/video-route-admission.ts", "quoteRoutedVideo"],
  ["ee/billing/video-route-admission.ts", "admitRoutedVideoAnywhere"],
]

describe("every surface reads the one function that decides the hidden choices", () => {
  it("each listed surface asks routeChoicesNow", { timeout: SCAN_TIMEOUT_MS }, () => {
    const seen = new Map<string, ts.SourceFile>()
    eachSourceFile(["routeChoicesNow"], (sf, rel) => seen.set(rel, sf))
    const missing: string[] = []
    for (const [rel, fn] of SURFACE_FILES) {
      const sf = seen.get(rel)
      const calls = sf ? (fn ? callsInFunction(sf, fn) : calledNames(sf)) : null
      if (!calls?.has("routeChoicesNow")) missing.push(fn ? `${rel} :: ${fn}` : rel)
    }
    expect(missing).toEqual([])
  })

  it("every file that projects a model for a listing reads routeChoicesNow too", { timeout: SCAN_TIMEOUT_MS }, () => {
    const projecting: string[] = []
    const offenders: string[] = []
    eachSourceFile(["projectModel("], (sf, rel) => {
      const calls = calledNames(sf)
      if (!calls.has("projectModel")) return
      projecting.push(rel)
      if (!calls.has("routeChoicesNow")) offenders.push(rel)
    })
    expect(offenders).toEqual([])
    // A floor, so the census cannot go empty.
    for (const r of ["routes/models.ts", "lib/mcp/tools/models.ts"]) expect(projecting, r).toContain(r)
  })

  it("the orchestrator refuses a hidden choice after the run's values are merged, before they are pinned", { timeout: SCAN_TIMEOUT_MS }, () => {
    let checked = false
    eachSourceFile(["hiddenRouteChoiceRunRefusal("], (sf, rel) => {
      if (rel !== "workers/orchestrator-worker.ts") return
      const text = sf.getFullText()
      const merge = text.indexOf("applyInputOverridesToNodes(")
      const refuse = text.indexOf("hiddenRouteChoiceRunRefusal(", merge)
      const pin = text.indexOf("pinExecutionInputOverrides(executionId, inputOverrides)")
      expect(merge).toBeGreaterThan(-1)
      expect(refuse).toBeGreaterThan(merge)
      expect(refuse).toBeLessThan(pin)
      // With the run's edges (its wiring), every graph it nests and every component it runs (read once for every check).
      const call = text.slice(refuse, text.indexOf("\n      )", refuse))
      expect(call).toContain("{ nodes, edges, judge: runNodes }")
      expect(call).toContain("nestedGraphs.map(")
      expect(call).toContain("componentGraphs")
      expect(text).toContain("const componentGraphs = () => (componentGraphsRead ??= componentRunGraphs(runNodes, edges, subWorkflowOwnerId(ctx)))")
      checked = true
    })
    expect(checked).toBe(true)
  })

  it("every lane that refuses an app's left-out choice refuses a hidden one too", { timeout: SCAN_TIMEOUT_MS }, () => {
    const lanes: string[] = []
    const offenders: string[] = []
    eachSourceFile(["refuseIfLeftOutChoice("], (sf, rel) => {
      const calls = calledNames(sf)
      if (!calls.has("refuseIfLeftOutChoice")) return
      lanes.push(rel)
      if (!calls.has("refuseIfHiddenRouteChoice")) offenders.push(rel)
    })
    expect(offenders).toEqual([])
    for (const r of ["routes/app-runner.ts", "routes/app-run-resume.ts", "routes/app-render-final.ts", "routes/component-execute.ts"]) expect(lanes, r).toContain(r)
  })

  it("only lib/route-choices.ts asks the route service's routeChoices member", { timeout: SCAN_TIMEOUT_MS }, () => {
    const readers = new Set<string>()
    eachSourceFile([".routeChoices"], (sf, rel) => {
      walk(sf, (n) => {
        // `x.routeChoices(…)` and `x.routeChoices?.(…)`: a call whose callee is the member.
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "routeChoices") readers.add(rel)
      })
    })
    expect([...readers].filter((r) => r !== "lib/route-choices.ts")).toEqual([])
    expect([...readers]).toContain("lib/route-choices.ts")
  })
})

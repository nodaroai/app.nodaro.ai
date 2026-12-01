import ts from "typescript"
import { describe, expect, it } from "vitest"
import { SCAN_TIMEOUT_MS, eachSourceFile } from "./source-scan.js"

/**
 * APP LEFT-OUT CHOICE SITES — a run that makes a choice its app version left out at publish (the route
 * refused it; the listed "up to" does not count it) is refused on every lane (lib/app-left-out-choice-refusal.ts):
 *
 *   - the orchestrator, which every app run passes, refuses it over the graph with the run's values on it:
 *     after the ONE merge of the run's overrides (`applyInputOverridesToNodes`), before the overrides are
 *     pinned and any node runs;
 *   - every product file that starts or continues an app run — it puts an `appVersionId` on what it starts
 *     and enqueues it (`orchestrationQueue.add`) or hands it to a service that does (`executeAppRun`,
 *     `executeAppRenderFinal`) — refuses it up front (`refuseIfLeftOutChoice`), before any row is written.
 *     The two services are held through their callers: every caller of one is such a file.
 */
const STARTERS = ["orchestrationQueue.add", "executeAppRun(", "executeAppRenderFinal("]
/** The services that start an app run for a route; the route that calls one is held to the rule. */
const SERVICES: ReadonlySet<string> = new Set(["services/app-execution.ts", "services/app-render-final.ts"])

function setsAppVersionId(sf: ts.SourceFile): boolean {
  let found = false
  const rec = (n: ts.Node): void => {
    if (found) return
    if (ts.isObjectLiteralExpression(n) && n.properties.some((p) => (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText(sf) === "appVersionId")) {
      found = true
      return
    }
    n.forEachChild(rec)
  }
  rec(sf)
  return found
}

/** The names this file calls (`f(…)`, `a.f(…)`), comments and strings left out. */
function calledNames(sf: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const rec = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const e = n.expression
      if (ts.isIdentifier(e)) names.add(e.text)
      else if (ts.isPropertyAccessExpression(e)) names.add(`${e.expression.getText(sf)}.${e.name.text}`)
    }
    n.forEachChild(rec)
  }
  rec(sf)
  return names
}

describe("every app run lane refuses a choice its version left out", () => {
  it("each file that starts an app run refuses it up front", { timeout: SCAN_TIMEOUT_MS }, () => {
    const starters: string[] = []
    const offenders: string[] = []
    eachSourceFile(STARTERS, (sf, rel) => {
      if (rel === "workers/orchestrator-worker.ts" || SERVICES.has(rel)) return
      const calls = calledNames(sf)
      const starts = calls.has("orchestrationQueue.add") && setsAppVersionId(sf)
      const hands = calls.has("executeAppRun") || calls.has("executeAppRenderFinal")
      if (!starts && !hands) return
      starters.push(rel)
      if (!calls.has("refuseIfLeftOutChoice")) offenders.push(rel)
    })
    expect(offenders).toEqual([])
    // A floor, so the census cannot go empty.
    for (const r of ["routes/app-runner.ts", "routes/app-run-resume.ts", "routes/app-render-final.ts", "routes/component-execute.ts"]) expect(starters, r).toContain(r)
  })

  it("the orchestrator refuses it after the run's overrides are merged, before they are pinned", { timeout: SCAN_TIMEOUT_MS }, () => {
    let checked = false
    eachSourceFile(["leftOutChoiceRefusal("], (sf, rel) => {
      if (rel !== "workers/orchestrator-worker.ts") return
      const text = sf.getFullText()
      const merge = text.indexOf("applyInputOverridesToNodes(")
      const refuse = text.indexOf("leftOutChoiceRefusal(", merge)
      const pin = text.indexOf("pinExecutionInputOverrides(executionId, inputOverrides)")
      expect(merge).toBeGreaterThan(-1)
      expect(refuse).toBeGreaterThan(merge)
      expect(refuse).toBeLessThan(pin)
      checked = true
    })
    expect(checked).toBe(true)
  })
})

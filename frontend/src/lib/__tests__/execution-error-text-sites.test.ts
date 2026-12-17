// @vitest-environment node
/**
 * Every editor surface that shows an execution's `error_message` reads it
 * through `executionErrorText`: a refusal the server records as a STABLE CODE
 * (`preview_review_required`, `preview_render_nested`) is shown as its copy in
 * the reader's language, never as the bare code (decided 2026-10-04). A surface
 * that also holds the run's node states reads it through `runFailureText`
 * (that rule, plus a deployment wallet's reason for a node it declined).
 */
import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const SRC = join(__dirname, "..", "..")
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8")

describe("execution error text — the editor's display sites", () => {
  it.each(["components/editor/executions-tab.tsx", "app/(dashboard)/executions/page.tsx"])("%s maps the error, with the run's states, before showing it", (where) => {
    const src = read(where)
    expect(src).toContain("runFailureText(exec.errorMessage, exec.nodeStates)")
    expect(src).not.toMatch(/\{\s*exec\.errorMessage\s*\}/)
    expect(src).not.toContain("executionErrorText(exec.errorMessage)")
  })

  it("every server-run failure toast maps its description", () => {
    // One helper says a failed run (with its Continue from failed action): it maps the error…
    const helper = read("components/editor/workflow-editor/run-ended-toast.ts")
    expect(helper).toMatch(/toast\.error\(tx\("run\.backendFailed"\),\s*\{\s*description:\s*runFailureText\(errorMessage,\s*nodeStates\)/)
    // …and every place a run's failure reaches the editor goes through it, never a toast of its own,
    // handing it the run's node states (a wallet's reason, and its offer once for the run).
    const src = read("components/editor/workflow-editor/run-handlers.ts")
    expect(src).not.toContain('tx("run.backendFailed")')
    const calls = [...src.matchAll(/toastBackendRunFailed\(executionId,([^;]*)\)/g)].map((m) => m[1])
    expect(calls.length).toBeGreaterThanOrEqual(4)
    expect(calls.filter((args) => !/ctx\.continueFailedRun,\s*\S/.test(args))).toEqual([])
  })

  it("the app runner maps a run's error both when it lands live and when a run is reopened", () => {
    const src = read("hooks/use-app-runner-store.ts")
    expect(src).toContain("errorMessage: runFailureText(run.execution.errorMessage, nodeStates)")
    expect(src).toContain('errorMessage: runFailureText(status.error_message, nodeStates) ?? "Execution failed"')
    expect(src).toContain('errorMessage: runFailureText(status.error_message, status.node_states) ?? "Render final failed"')
    expect(src).not.toMatch(/errorMessage:\s*status\.error_message\b/)
  })

  it("the Copilot's failed-run card maps the message", () => {
    const src = read("ee/components/copilot/copilot-run-section.tsx")
    expect(src).toMatch(/message=\{runFailureText\(execution\?\.errorMessage,\s*execution\?\.nodeStates\)\}/)
    // A run a deployment's wallet stopped: the card offers the wallet's step beside Fix it.
    expect(src).toMatch(/walletRefusal=\{walletRefusalOfStates\(execution\?\.nodeStates\)\}/)
  })
})

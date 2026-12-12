import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { formatExecutionResult, summarizeNodeStates } from "../execution-result.js"
import type { NodeExecutionState } from "../../services/workflow-engine/types.js"

/**
 * A run as every machine client reads it (the API key's result, MCP
 * get_app_run and diagnose_run) on a deployment that hides its provider
 * details (`HIDE_PROVIDER_DETAILS`, lib/provider-details.ts): a node's error
 * and the run's failure line name no provider. With the variable unset, both
 * read as saved and the answer is byte for byte what it was.
 */

const nodes = [
  { id: "img", type: "generate-image", data: { label: "Cover" } },
  { id: "vid", type: "image-to-video", data: { label: "Clip" } },
]

const states = (): Record<string, NodeExecutionState> => ({
  img: { status: "completed", nodeType: "generate-image", jobId: "job-1", output: { imageUrl: "https://cdn.test/a.png" } },
  vid: { status: "failed", nodeType: "image-to-video", error: "Replicate prediction failed: see https://replicate.com/p/abc" },
})

const execution = () => ({
  status: "failed",
  node_states: states(),
  total_credits_used: 3,
  created_at: "2026-10-06T10:00:00Z",
  completed_at: "2026-10-06T10:00:12Z",
  error_message: "Node Clip failed: KIE returned 500",
})

beforeEach(() => {
  vi.stubEnv("HIDE_PROVIDER_DETAILS", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("summarizeNodeStates and formatExecutionResult — the provider's names", () => {
  it("unset: a node's error and the run's failure line as saved, the answers unchanged", () => {
    const summary = summarizeNodeStates(states(), nodes)
    expect(summary.find((s) => s.nodeId === "vid")!.error).toBe("Replicate prediction failed: see https://replicate.com/p/abc")
    const result = formatExecutionResult("exec-1", execution(), nodes as never)
    expect(result.errorMessage).toBe("Node Clip failed: KIE returned 500")
  })

  it("hidden: a node's error names no provider", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const vid = summarizeNodeStates(states(), nodes).find((s) => s.nodeId === "vid")!
    expect(vid.error).toBe("The provider prediction failed: see the provider")
    expect(JSON.stringify(vid)).not.toMatch(/replicate/i)
  })

  it("hidden: the run's failure line names no provider; the rest of the answer is as it was", () => {
    const unset = formatExecutionResult("exec-1", execution(), nodes as never)
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    const hidden = formatExecutionResult("exec-1", execution(), nodes as never)
    expect(hidden.errorMessage).toBe("Node Clip failed: The provider returned 500")
    expect({ ...hidden, errorMessage: unset.errorMessage }).toStrictEqual(unset)
  })

  it("hidden: a run with no failure line keeps its null", () => {
    vi.stubEnv("HIDE_PROVIDER_DETAILS", "true")
    expect(formatExecutionResult("exec-1", { ...execution(), error_message: null }, nodes as never).errorMessage).toBeNull()
  })
})

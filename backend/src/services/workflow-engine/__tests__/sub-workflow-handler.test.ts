import { describe, it, expect, vi, beforeEach } from "vitest"
import type { SimpleNode, SimpleEdge, OrchestratorContext, ResolvedInputs } from "../types.js"
import { MAX_SUB_WORKFLOW_DEPTH } from "../types.js"

// ---------------------------------------------------------------------------
// Mocks — must be set up before importing the module under test
// ---------------------------------------------------------------------------

const mockSelect = vi.fn()
const mockEq = vi.fn()
const mockSingle = vi.fn()

vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: (...args: unknown[]) => {
        mockSelect(...args)
        const chain = {
          eq: (...eqArgs: unknown[]) => {
            mockEq(...eqArgs)
            return chain
          },
          single: () => mockSingle(),
        }
        return chain
      },
    }),
  },
}))

// Mock node-executor to avoid pulling in BullMQ, etc.
// PREVIEW_STOP_RULE_ENABLED on: the backstop's own cases below decide per run.
vi.mock("../../../lib/preview-stop-rule-flag.js", () => ({ previewStopRuleEnabled: () => true }))

vi.mock("../node-executor.js", () => ({
  executeNode: vi.fn().mockResolvedValue({ output: { text: "mock output" } }),
}))

import { getCharacterMotionPromptHint } from "@nodaro/prompts/pickers"
import { getParameterPromptHint } from "@nodaro/prompts/picker-catalogs"
import { executeSubWorkflow, loadSubWorkflowGraph } from "../sub-workflow-handler.js"
import { subWorkflowPortValues } from "../wire-in-run.js"
import { executeNode } from "../node-executor.js"
import { DrainAbortError } from "../../../lib/worker-drain.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data }
}

function edge(source: string, target: string): SimpleEdge {
  return { id: `${source}->${target}`, source, target, sourceHandle: null, targetHandle: null }
}

function ctx(overrides: Partial<OrchestratorContext> = {}): OrchestratorContext {
  return {
    executionId: "exec-1",
    workflowId: "wf-1",
    userId: "user-1",
    triggerType: "manual",
    billingContext: { payer: "user", userId: "user-1" },
    cancelled: false,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("executeSubWorkflow", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("throws when depth limit is exceeded", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const inputs: ResolvedInputs = {}

    await expect(
      executeSubWorkflow(n, inputs, ctx(), MAX_SUB_WORKFLOW_DEPTH),
    ).rejects.toThrow("depth limit exceeded")
  })

  it("throws when no workflowId is set", async () => {
    const n = node("sw", "sub-workflow", {})
    await expect(
      executeSubWorkflow(n, {}, ctx()),
    ).rejects.toThrow("no referenced workflow")
  })

  it("throws when cycle is detected", async () => {
    const n = node("sw", "sub-workflow", {
      workflowId: "ref-wf",
      selectedRouteId: "route-1",
    })
    const existingKeys = new Set(["ref-wf:route-1"])

    await expect(
      executeSubWorkflow(n, {}, ctx(), 0, existingKeys),
    ).rejects.toThrow("Cycle detected")
  })

  it("throws when referenced workflow is not found", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "missing-wf" })
    mockSingle.mockResolvedValue({ data: null, error: { message: "not found" } })

    await expect(
      executeSubWorkflow(n, {}, ctx()),
    ).rejects.toThrow("not found")
  })

  it("scopes the workflow fetch to ctx.userId when no workflowOwnerId (IDOR regression)", async () => {
    // Regression: previously the sub-workflow load was .eq("id", X).single()
    // with the service-role client, letting any user execute any workflow
    // by UUID. Without a workflowOwnerId (legacy callers), the scope falls
    // back to ctx.userId — so an attacker's own runs can't reference anyone
    // else's workflows.
    const n = node("sw", "sub-workflow", { workflowId: "victim-wf" })
    mockSingle.mockResolvedValue({
      data: { nodes: [node("p", "text-prompt", { text: "ok" })], edges: [] },
      error: null,
    })

    await executeSubWorkflow(n, {}, ctx({ userId: "attacker-1" }))

    const eqCalls = mockEq.mock.calls
    expect(eqCalls).toContainEqual(["id", "victim-wf"])
    expect(eqCalls).toContainEqual(["user_id", "attacker-1"])
  })

  it("scopes to workflowOwnerId when set (shared/app run with runner ≠ owner)", async () => {
    // Shared-workflow presentation runs execute under the viewer's identity
    // (ctx.userId = viewer) while the sub-workflow reference belongs to the
    // owner. Same shape for app runs (ctx.userId = runner, workflowOwnerId =
    // creator). The fetch must scope to the owner so those flows still work.
    const n = node("sw", "sub-workflow", { workflowId: "owner-sub-wf" })
    mockSingle.mockResolvedValue({
      data: { nodes: [node("p", "text-prompt", { text: "ok" })], edges: [] },
      error: null,
    })

    await executeSubWorkflow(
      n,
      {},
      ctx({ userId: "viewer-1", workflowOwnerId: "owner-1" }),
    )

    const eqCalls = mockEq.mock.calls
    expect(eqCalls).toContainEqual(["id", "owner-sub-wf"])
    expect(eqCalls).toContainEqual(["user_id", "owner-1"])
    // Must NOT scope to the viewer — that would break shared/app runs.
    expect(eqCalls).not.toContainEqual(["user_id", "viewer-1"])
  })

  it("throws when sub-workflow fetch returns null (not found / not owned)", async () => {
    // When the owner-scoped query returns no row — either because the
    // workflow doesn't exist or because it belongs to a different user —
    // the handler throws the same "not found" error. Caller can't
    // distinguish the two cases, which is the desired security property.
    const n = node("sw", "sub-workflow", { workflowId: "foreign-wf" })
    mockSingle.mockResolvedValue({ data: null, error: null })

    await expect(
      executeSubWorkflow(
        n,
        {},
        ctx({ userId: "viewer-1", workflowOwnerId: "owner-1" }),
      ),
    ).rejects.toThrow("not found")
  })

  it("DRAIN: rethrows a DrainAbortError with its identity intact (never rewrapped)", async () => {
    // The rejection loop wraps every failure in `Sub-workflow node X failed: …`.
    // For a deploy drain that rewrap is fatal: the orchestrator's hatch matches
    // on `instanceof DrainAbortError`, so a flattened Error would be treated as
    // a node failure and write status='failed' on a healthy execution.
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("gen", "generate-image", { prompt: "x" }),
      node("out", "sub-workflow-output"),
    ]
    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: [edge("gen", "out")] },
      error: null,
    })

    const reason = new DrainAbortError()
    vi.mocked(executeNode).mockRejectedValueOnce(reason)

    await expect(executeSubWorkflow(n, {}, ctx())).rejects.toBe(reason)
  })

  it("an ordinary iteration error is STILL rewrapped with the node id (unchanged)", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: {
        nodes: [node("gen", "generate-image", { prompt: "x" }), node("out", "sub-workflow-output")],
        edges: [edge("gen", "out")],
      },
      error: null,
    })

    vi.mocked(executeNode).mockRejectedValueOnce(new Error("provider 503"))

    await expect(executeSubWorkflow(n, {}, ctx())).rejects.toThrow(
      "Sub-workflow node gen failed: provider 503",
    )
  })

  it("what a failing inner node already charged rides the rewrap, so the run still counts it", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: {
        nodes: [node("creator", "ugc-creator", { source: "sampled", gender: "woman" }), node("out", "sub-workflow-output")],
        edges: [edge("creator", "out")],
      },
      error: null,
    })
    vi.mocked(executeNode).mockRejectedValueOnce(Object.assign(new Error("R"), { creditsUsed: 96, errorCode: "insufficient_credits" }))
    await expect(executeSubWorkflow(n, {}, ctx())).rejects.toMatchObject({
      message: "Sub-workflow node creator failed: R",
      creditsUsed: 96,
      errorCode: "insufficient_credits",
    })
  })

  it("a deployment wallet's reason and offer ride the rewrap beside its code, read again by the shared rules", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: { nodes: [node("gen", "generate-image", { prompt: "x" }), node("out", "sub-workflow-output")], edges: [edge("gen", "out")] },
      error: null,
    })
    const refusal = { reason: "daily_cap", offer: "upgrade", actionUrl: "https://wallet.example.test/plans" }
    vi.mocked(executeNode).mockRejectedValueOnce(
      Object.assign(new Error("Credit reservation failed for generate-image: The shared wallet could not authorize this generation."), {
        errorCode: "external_wallet_denied",
        walletRefusal: { ...refusal, extra: "dropped" },
      }),
    )
    const err = await executeSubWorkflow(n, {}, ctx()).catch((e: unknown) => e) as Error & { errorCode?: string; walletRefusal?: unknown }
    expect(err.message).toBe("Sub-workflow node gen failed: Credit reservation failed for generate-image: The shared wallet could not authorize this generation.")
    expect(err.errorCode).toBe("external_wallet_denied")
    expect(err.walletRefusal).toEqual(refusal)
  })

  it.each([
    ["a decline that said nothing", { errorCode: "external_wallet_denied" }],
    ["a refusal that is not the wallet's", { errorCode: "insufficient_credits" }],
    ["fields with nothing the shared rules keep", { errorCode: "external_wallet_denied", walletRefusal: { reason: "toString", offer: "upgrade" } }],
  ])("%s gives the rewrap no wallet refusal", async (_name, extra) => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: { nodes: [node("gen", "generate-image", { prompt: "x" }), node("out", "sub-workflow-output")], edges: [edge("gen", "out")] },
      error: null,
    })
    vi.mocked(executeNode).mockRejectedValueOnce(Object.assign(new Error("R"), extra))
    const err = await executeSubWorkflow(n, {}, ctx()).catch((e: unknown) => e) as Error & { errorCode?: string }
    expect(err.errorCode).toBe(extra.errorCode)
    expect(Object.hasOwn(err, "walletRefusal")).toBe(false)
  })

  it("the provider's words and the classified hint ride the rewrap, beside the sentence", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: {
        nodes: [node("gen", "generate-image", { prompt: "x" }), node("out", "sub-workflow-output")],
        edges: [edge("gen", "out")],
      },
      error: null,
    })
    const hint = { kind: "policy-block", policyId: "", reason: "blocked", hookPoint: "result" }
    const words = "Request blocked: The uploaded image may contain protected or restricted IP content."
    vi.mocked(executeNode).mockRejectedValueOnce(
      Object.assign(new Error("The model declined one of your pictures."), { errorHint: hint, errorDetail: words }),
    )
    await expect(executeSubWorkflow(n, {}, ctx())).rejects.toMatchObject({
      message: "Sub-workflow node gen failed: The model declined one of your pictures.",
      errorHint: hint,
      errorDetail: words,
    })
  })

  it.each([
    ["no words at all", {}],
    ["empty words", { errorDetail: "" }],
    ["words that are not text", { errorDetail: 42 }],
  ])("an inner failure with %s gives the rewrap none", async (_name, extra) => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    mockSingle.mockResolvedValue({
      data: {
        nodes: [node("gen", "generate-image", { prompt: "x" }), node("out", "sub-workflow-output")],
        edges: [edge("gen", "out")],
      },
      error: null,
    })
    vi.mocked(executeNode).mockRejectedValueOnce(Object.assign(new Error("provider 503"), extra))
    const err = await executeSubWorkflow(n, {}, ctx()).then(
      () => undefined,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe("Sub-workflow node gen failed: provider 503")
    expect(Object.prototype.hasOwnProperty.call(err, "errorDetail")).toBe(false)
  })

  it("executes a simple sub-workflow with source + inline nodes", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    // Mock the referenced workflow data
    const subNodes: SimpleNode[] = [
      node("prompt", "text-prompt", { text: "hello from sub" }),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("prompt", "out")]

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const result = await executeSubWorkflow(n, {}, ctx())

    // The sub-workflow output should collect from the output node's upstream
    // text-prompt -> sub-workflow-output
    expect(result).toBeDefined()
    // text-prompt is a source node so its output comes from extractSourceNodeOutput
    expect(result.output.text).toBe("hello from sub")
  })

  it("REFUSES a nested graph whose whisper transcript feeds add-captions — before any node runs", async () => {
    // The nested graph never reaches the orchestrator's pre-run wall, so the
    // handler asks the same question itself: whisper returns `words: []`, is
    // billed, and the add-captions behind it can then only fail.
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("t", "transcribe", { provider: "whisper" }),
      node("c", "add-captions"),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [
      { id: "t->c", source: "t", target: "c", sourceHandle: "json", targetHandle: "transcript" },
      edge("c", "out"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })

    const run = executeSubWorkflow(n, {}, ctx())
    await expect(run).rejects.toThrow(/does not return word timings/)
    await expect(run).rejects.toMatchObject({ code: "transcript_has_no_word_timings" })
    expect(executeNode).not.toHaveBeenCalled()
  })

  it("REFUSES a nested graph holding a Preview render — before any node runs (permanent, whoever runs it)", async () => {
    // The orchestrator refuses it up front; the handler is the backstop for a
    // graph that reaches it anyway (a reference edited mid-run).
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("plan", "llm-chat"),
      node("cut", "apply-edl", { quality: "proxy" }),
      node("out", "sub-workflow-output"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: [edge("plan", "cut"), edge("cut", "out")] }, error: null })

    const run = executeSubWorkflow(n, {}, ctx({ previewStopRule: true }))
    await expect(run).rejects.toThrow(/set to Preview/)
    await expect(run).rejects.toMatchObject({ code: "preview_render_nested", errorCode: "preview_render_nested" })
    expect(executeNode).not.toHaveBeenCalled()
  })

  it("REFUSES a nested review-on Tighten Episode node the same way, naming its own remedy", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("rec", "upload-video", { url: "https://r2/ep.mp4" }),
      node("t1", "tighten-episode", { reviewBeforeRender: true }),
      node("out", "sub-workflow-output"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: [edge("rec", "t1"), edge("t1", "out")] }, error: null })

    const run = executeSubWorkflow(n, {}, ctx({ previewStopRule: true }))
    await expect(run).rejects.toThrow(/a node in it has “Review before render” on/)
    await expect(run).rejects.toThrow(/Turn off “Review before render” on every node that has it on/)
    // The code carries what held it.
    await expect(run).rejects.toMatchObject({ code: "preview_render_nested_review_on", errorCode: "preview_render_nested_review_on" })
    expect(executeNode).not.toHaveBeenCalled()
  })

  it("does NOT refuse it when the stop rule is off for the run (the flag off, or a job queued before the deploy)", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("plan", "llm-chat"),
      node("cut", "apply-edl", { quality: "proxy" }),
      node("out", "sub-workflow-output"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: [edge("plan", "cut"), edge("cut", "out")] }, error: null })
    for (const previewStopRule of [false, undefined]) {
      vi.mocked(executeNode).mockClear()
      await expect(executeSubWorkflow(n, {}, ctx({ previewStopRule }))).resolves.toBeDefined()
      expect(executeNode).toHaveBeenCalled()
    }
  })

  it("does NOT refuse a nested graph whose render is Final", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [node("cut", "apply-edl", { quality: "final" }), node("out", "sub-workflow-output")]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: [edge("cut", "out")] }, error: null })
    await expect(executeSubWorkflow(n, {}, ctx({ previewStopRule: true }))).resolves.toBeDefined()
  })

  it("does NOT refuse the same nested graph on a word-capable engine", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [node("t", "transcribe", { provider: "elevenlabs-stt" }), node("c", "add-captions"), node("out", "sub-workflow-output")]
    const subEdges: SimpleEdge[] = [
      { id: "t->c", source: "t", target: "c", sourceHandle: "json", targetHandle: "transcript" },
      edge("c", "out"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })
    await expect(executeSubWorkflow(n, {}, ctx())).resolves.toBeDefined()
  })

  it("pre-completes parameter-picker nodes instead of executing them (Unknown-node-type regression)", async () => {
    // A parameter picker (mood/lens/framing/…) inside a sub-workflow has no job
    // handler. Before the fix it reached executeNode → buildPayload threw
    // "Unknown node type" and failed the whole sub-workflow. It must be
    // pre-completed (mirroring the main orchestrator) and never executed.
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("mood", "mood", { mood: "tense" }),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("mood", "out")]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })

    await expect(executeSubWorkflow(n, {}, ctx())).resolves.toBeDefined()

    // executeNode must NOT be invoked for the parameter node.
    const executedMood = vi
      .mocked(executeNode)
      .mock.calls.some((c) => (c[0] as SimpleNode)?.type === "mood")
    expect(executedMood).toBe(false)
  })

  it("passes resolved inputs to sub-workflow-input node", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    const subNodes: SimpleNode[] = [
      node("swi", "sub-workflow-input"),
      node("swo", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("swi", "swo")]

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const inputs: ResolvedInputs = {
      prompt: "upstream text",
      imageUrl: "https://upstream.png",
    }

    const result = await executeSubWorkflow(n, inputs, ctx())
    expect(result).toBeDefined()
    // The sub-workflow-input output is injected with both text and imageUrl,
    // but the output node collects via resolveNodeInputs which routes
    // sub-workflow-input through getPrimaryOutput -> text fallback.
    // The imageUrl is stored on the nodeState output but not surfaced
    // through the output collection (which only uses resolveNodeInputs).
    expect(result.output.text).toBe("upstream text")
  })

  it("each input port hands on what its own wire brings, at the row of a run that a list makes", async () => {
    const clip = (name: string) => `https://cdn.example.com/${name}.mp4`
    const sw = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const nodes = [
      node("L", "list", { columns: [{ id: "c", handleId: "c", name: "Clip", type: "video-url" }], rows: [[clip("1")], [clip("2")]] }),
      node("one", "upload-video", { url: clip("one") }),
      node("words", "text-prompt", { text: "a cat" }),
      sw,
    ]
    const into = (source: string, sourceHandle: string, port: string): SimpleEdge => ({ id: port, source, target: "sw", sourceHandle, targetHandle: `in_${port}` })
    const edges = [into("one", "video", "still"), into("L", "c", "changing"), into("words", "text", "text")]
    const portsAt = (row?: number) => subWorkflowPortValues(sw, { nodes, edges, nodeStates: {} }, row)
    expect(portsAt(1)).toEqual({ still: clip("one"), changing: clip("2"), text: "a cat" })
    expect(portsAt()).toEqual({ still: clip("one"), changing: clip("1"), text: "a cat" })

    const ports = ["still", "changing", "text"].map((id) => ({ id, mediaType: id === "text" ? "text" : "video" }))
    mockSingle.mockResolvedValue({
      data: {
        nodes: [node("in", "sub-workflow-input", { ports }), node("out", "sub-workflow-output", { ports })],
        edges: ports.map(({ id }) => ({ id, source: "in", target: "out", sourceHandle: id, targetHandle: id })),
      },
      error: null,
    })
    const { output } = await executeSubWorkflow(sw, {}, ctx(), 0, new Set(), [], ["sw"], portsAt(1))
    expect(output._outputResults).toEqual({ still: clip("one"), changing: clip("2"), text: "a cat" })
  })

  it("loads the graph as a workflow's own run does: older output modes, copies of a node, a field mapped to a Teleport", async () => {
    const edges: SimpleEdge[] = [
      { id: "a", source: "words", target: "out", sourceHandle: "text", targetHandle: "a", data: { outputMode: "item:1" } },
      { id: "b", source: "copy", target: "out", sourceHandle: "text", targetHandle: "b" },
      { id: "c", source: "words", target: "send", sourceHandle: "text", targetHandle: "in" },
      { id: "pair", source: "send", target: "receive", sourceHandle: "out", targetHandle: "in" },
      { id: "d", source: "receive", target: "llm", sourceHandle: "out", targetHandle: "field-prompt" },
    ]
    const nodes = [
      node("words", "text-prompt", { text: "a cat" }),
      node("copy", "text-prompt", { text: "a copy", __expandedClone: true }),
      node("send", "teleport-send", { channelId: "k" }),
      node("receive", "teleport-receive", { channelId: "k" }),
      node("llm", "llm-chat", { fieldMappings: { prompt: { sourceNodeId: "receive" } } }),
      node("out", "sub-workflow-output"),
    ]
    mockSingle.mockResolvedValue({ data: { nodes, edges }, error: null })
    const loaded = await loadSubWorkflowGraph(node("sw", "sub-workflow", { workflowId: "ref-wf" }), "user-1")
    expect(loaded!.nodes.map(({ id }) => id)).not.toContain("copy")
    expect(loaded!.edges.map(({ id }) => id)).not.toContain("b")
    expect(loaded!.edges.find(({ id }) => id === "a")!.data).toEqual({ outputMode: "item", itemIndex: "2" })
    expect(loaded!.nodes.find(({ id }) => id === "llm")!.data.fieldMappings).toMatchObject({ prompt: { sourceNodeId: "words" } })
  })

  it("emits _outputResults keyed by portId for per-port downstream routing", async () => {
    // Regression: backend runs used to return flat {text,imageUrl,...} with no
    // _outputResults map, so when downstream consumed the sub-workflow via a
    // specific `out_{portId}` handle, per-port routing silently fell back to
    // media-type matching. Output-extractor requires _outputResults for
    // handle-based routing.
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    const subNodes: SimpleNode[] = [
      node("promptA", "text-prompt", { text: "value-A" }),
      node("promptB", "text-prompt", { text: "value-B" }),
      node("out", "sub-workflow-output", {
        ports: [
          { id: "portA", mediaType: "text" },
          { id: "portB", mediaType: "text" },
        ],
        visibleOutputPortId: "portA",
      }),
    ]
    const subEdges: SimpleEdge[] = [
      { id: "eA", source: "promptA", target: "out", sourceHandle: null, targetHandle: "portA" },
      { id: "eB", source: "promptB", target: "out", sourceHandle: null, targetHandle: "portB" },
    ]

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result.output._outputResults).toBeDefined()
    expect(result.output._outputResults?.portA).toBe("value-A")
    expect(result.output._outputResults?.portB).toBe("value-B")
    expect(result.output._visibleOutputPortId).toBe("portA")
  })

  it("throws when execution is cancelled", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    const subNodes: SimpleNode[] = [
      node("prompt", "text-prompt", { text: "hello" }),
      node("gen", "generate-image", { prompt: "test" }),
    ]
    const subEdges: SimpleEdge[] = [edge("prompt", "gen")]

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const cancelledCtx = ctx({ cancelled: true })
    await expect(
      executeSubWorkflow(n, {}, cancelledCtx),
    ).rejects.toThrow("cancelled")
  })

  it("filters nodes by route when routeSnapshot is present", async () => {
    const n = node("sw", "sub-workflow", {
      workflowId: "ref-wf",
      routeSnapshot: {
        inputNodeId: "swi",
        outputNodeId: "swo",
        inputPorts: [],
        outputPorts: [],
      },
    })

    // The full workflow has 4 nodes, but the route only spans swi -> mid -> swo
    const subNodes: SimpleNode[] = [
      node("swi", "sub-workflow-input"),
      node("mid", "text-prompt", { text: "routed" }),
      node("swo", "sub-workflow-output"),
      node("other", "generate-image", { prompt: "not reachable" }),
    ]
    const subEdges: SimpleEdge[] = [
      edge("swi", "mid"),
      edge("mid", "swo"),
      // 'other' is not connected to the route
    ]

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result).toBeDefined()
    // 'other' should not have been executed — only the routed path
    expect(result.output.text).toBe("routed")
  })

  it("collects output from terminal nodes as fallback", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    // No sub-workflow-output node — should fall back to terminal nodes
    const subNodes: SimpleNode[] = [
      node("prompt", "text-prompt", { text: "terminal text" }),
    ]
    const subEdges: SimpleEdge[] = []

    mockSingle.mockResolvedValue({
      data: { nodes: subNodes, edges: subEdges },
      error: null,
    })

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result).toBeDefined()
    // Terminal fallback should pick up text from text-prompt source output
    expect(result.output.text).toBe("terminal text")
  })

  it("uses default routeId when none specified", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [node("p", "text-prompt", { text: "ok" })]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: [] }, error: null })

    // Should not throw — "default" route key should not conflict
    const existingKeys = new Set(["ref-wf:other-route"])
    const result = await executeSubWorkflow(n, {}, ctx(), 0, existingKeys)
    expect(result).toBeDefined()
  })

  // -------------------------------------------------------------------------
  // Inner credit roll-up (monetization / total-credits accounting)
  // -------------------------------------------------------------------------
  //
  // Regression: executeSubWorkflow used to return only `output`, dropping the
  // creditsUsed reported by each inner node. The parent orchestrator's
  // `totalCredits += result.creditsUsed ?? 0` therefore saw 0 for the whole
  // sub-workflow, under-reporting workflow_executions.total_credits_used and
  // (for monetized app runs) under-paying the app creator.

  it("sums inner nodes' creditsUsed and returns it on the result", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })

    // Two executable nodes wired into the output node so both run via executeNode.
    const subNodes: SimpleNode[] = [
      node("genA", "generate-image", { prompt: "a" }),
      node("genB", "generate-image", { prompt: "b" }),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("genA", "out"), edge("genB", "out")]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })

    // Each inner node commits real credits.
    vi.mocked(executeNode)
      .mockResolvedValueOnce({ output: { imageUrl: "https://a.png" }, creditsUsed: 2 })
      .mockResolvedValueOnce({ output: { imageUrl: "https://b.png" }, creditsUsed: 6 })

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result.creditsUsed).toBe(8)
  })

  it("treats an inner node's undefined creditsUsed as 0 (no NaN)", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("genA", "generate-image", { prompt: "a" }),
      node("genB", "generate-image", { prompt: "b" }),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("genA", "out"), edge("genB", "out")]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })

    vi.mocked(executeNode)
      .mockResolvedValueOnce({ output: { imageUrl: "https://a.png" }, creditsUsed: 5 })
      .mockResolvedValueOnce({ output: { imageUrl: "https://b.png" } }) // no creditsUsed

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result.creditsUsed).toBe(5)
  })

  it("rolls up creditsUsed from a NESTED sub-workflow recursively", async () => {
    // Outer sub-workflow contains an inner sub-workflow node + one generate node.
    // The inner sub-workflow's own summed creditsUsed must roll into the outer total.
    const outer = node("sw-outer", "sub-workflow", { workflowId: "outer-wf" })

    const outerNodes: SimpleNode[] = [
      node("genOuter", "generate-image", { prompt: "outer" }),
      node("sw-inner", "sub-workflow", { workflowId: "inner-wf" }),
      node("out", "sub-workflow-output"),
    ]
    const outerEdges: SimpleEdge[] = [edge("genOuter", "out"), edge("sw-inner", "out")]

    const innerNodes: SimpleNode[] = [
      node("genInner", "generate-image", { prompt: "inner" }),
      node("outInner", "sub-workflow-output"),
    ]
    const innerEdges: SimpleEdge[] = [edge("genInner", "outInner")]

    // First DB lookup = outer workflow, second = inner workflow (recursive call).
    mockSingle
      .mockResolvedValueOnce({ data: { nodes: outerNodes, edges: outerEdges }, error: null })
      .mockResolvedValueOnce({ data: { nodes: innerNodes, edges: innerEdges }, error: null })

    // genOuter = 3 credits, genInner = 4 credits → outer total must be 7.
    vi.mocked(executeNode).mockImplementation(async (subNode: SimpleNode) => {
      if (subNode.id === "genOuter") return { output: { imageUrl: "https://outer.png" }, creditsUsed: 3 }
      if (subNode.id === "genInner") return { output: { imageUrl: "https://inner.png" }, creditsUsed: 4 }
      return { output: {} }
    })

    const result = await executeSubWorkflow(outer, {}, ctx())
    expect(result.creditsUsed).toBe(7)
  })

  it("returns creditsUsed 0 for a source-only sub-workflow (no executed nodes)", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "ref-wf" })
    const subNodes: SimpleNode[] = [
      node("prompt", "text-prompt", { text: "hello" }),
      node("out", "sub-workflow-output"),
    ]
    const subEdges: SimpleEdge[] = [edge("prompt", "out")]
    mockSingle.mockResolvedValue({ data: { nodes: subNodes, edges: subEdges }, error: null })

    const result = await executeSubWorkflow(n, {}, ctx())
    expect(result.creditsUsed).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// MAX_SUB_WORKFLOW_DEPTH constant
// ---------------------------------------------------------------------------

describe("MAX_SUB_WORKFLOW_DEPTH", () => {
  it("is set to 5", () => {
    expect(MAX_SUB_WORKFLOW_DEPTH).toBe(5)
  })
})

// ---------------------------------------------------------------------------
// Parameter pre-completion composes character-motion from the SUB-graph.
// That pre-completed text is what a `{Label}` ref inside the sub-workflow
// resolves to, so it must match the editor: wired names + minor-age floor.
// ---------------------------------------------------------------------------

describe("executeSubWorkflow: character-motion pre-completion", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const KISS_BODY = getCharacterMotionPromptHint("kiss-partner")
    .split(/\bthe partner(?:'s)?/)
    .map((s) => s.trim())
    .reduce((a, b) => (b.length > a.length ? b : a), "")
  const NAMED_WAVE = getCharacterMotionPromptHint("wave-hello").replace(/\bthe subject\b/g, "Mira")

  async function preCompletedText(age: string) {
    const nodes = [
      node("mira", "character", { label: "Mira", characterName: "Mira", person: { age } }),
      node("m", "character-motion", { label: "Motion", characterMotion: ["wave-hello", "kiss-partner"] }),
    ]
    const edges: SimpleEdge[] = [
      { id: "mira->m", source: "mira", target: "m", sourceHandle: null, targetHandle: "target" },
    ]
    mockSingle.mockResolvedValue({ data: { nodes, edges }, error: null })
    // No output node: the terminal-node fallback surfaces the character-motion
    // node's pre-completed text (it is the only terminal node).
    const result = await executeSubWorkflow(node("sw", "sub-workflow", { workflowId: "motion-sub-wf" }), {}, ctx())
    return { text: result.output.text ?? "", editor: getParameterPromptHint(nodes[1], { nodes, edges }) }
  }

  it("names the wired Character and drops the adult-only move for a minor", async () => {
    expect(KISS_BODY.length).toBeGreaterThan(20)
    const { text, editor } = await preCompletedText("age-child")
    expect(text).toContain(NAMED_WAVE)
    expect(text).not.toContain(KISS_BODY)
    expect(text).toBe(editor)
  })

  it("keeps the move for an adult Character (control) and still names it", async () => {
    const { text, editor } = await preCompletedText("age-30s")
    expect(text).toContain(NAMED_WAVE)
    expect(text).toContain(KISS_BODY)
    expect(text).toBe(editor)
  })
})

// Podcast Track 0.11: a long render inside an INLINE sub-workflow must grow the
// PARENT execution's cap. The node executor adds a budgeted dispatch's excess
// to the context it is handed (`addBudgetExcess(ctx, …)`, pinned in
// node-executor-budget-ceilings.test.ts); that reaches the parent only if the
// sub-workflow hands its inner nodes the parent's context OBJECT — not a copy.
describe("executeSubWorkflow — inner nodes share the parent's context (budget excess reaches the parent cap)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("an inner node's budget excess lands on the parent's ctx", async () => {
    const n = node("sw", "sub-workflow", { workflowId: "tighten-sub" })
    mockSingle.mockResolvedValue({
      data: { nodes: [node("cut", "apply-edl", { edl: "{}" })], edges: [] },
      error: null,
    })
    const parent = ctx()
    vi.mocked(executeNode).mockImplementationOnce(async (_node, _inputs, _edges, _nodes, _states, innerCtx) => {
      expect(innerCtx).toBe(parent)
      innerCtx.budgetExcessMs = (innerCtx.budgetExcessMs ?? 0) + 45 * 60_000
      return { output: { videoUrl: "https://out.test/cut.mp4" } }
    })

    await executeSubWorkflow(n, {}, parent)

    expect(vi.mocked(executeNode)).toHaveBeenCalledTimes(1)
    expect(parent.budgetExcessMs).toBe(45 * 60_000)
  })
})

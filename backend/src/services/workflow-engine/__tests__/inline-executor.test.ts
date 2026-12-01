import { describe, it, expect, vi, beforeEach } from "vitest"

// The webhook-output node is the one inline executor that creates a `jobs` row,
// which makes it the one that can be told "no" by the request gate. Everything
// else in this file is pure and unaffected by these mocks.
const insertInternalJobMock = vi.fn(async () => ({ data: { id: "job-1" }, error: null }) as {
  data: { id: string } | null
  error: { message: string; blocked?: { code: "job_blocked"; policyId: string; message: string } } | null
})
vi.mock("../../../lib/insert-job.js", () => ({
  insertInternalJob: (...args: unknown[]) => insertInternalJobMock(...(args as [])),
}))
const safeFetchMock = vi.fn(async () => ({ status: 200, ok: true, text: async () => "ok" }))
// Keep the REAL isPrivateOrReservedIP: lib/url-validator.ts imports it, and a
// stubbed-away copy makes safeUrlSchema reject every URL (its refine catches
// the TypeError and answers false) — which would make these tests pass for the
// wrong reason.
vi.mock("../../../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/safe-fetch.js")>()),
  safeFetch: (...args: unknown[]) => safeFetchMock(...(args as [])),
}))
const resolveHttpAuthMock = vi.fn()
vi.mock("../../../lib/http-credentials.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/http-credentials.js")>()),
  resolveHttpAuthHeaders: (...args: unknown[]) => resolveHttpAuthMock(...(args as [])),
}))
vi.mock("../../../lib/supabase.js", () => ({
  supabase: {
    from() {
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        update: () => b,
        eq: () => Promise.resolve({ data: null, error: null }),
      })
      return b
    },
  },
}))

import {
  executeCombineText,
  executeSplitText,
  executeComposite,
  executePreview,
  executeWebhookOutput,
} from "../inline-executor.js"
import type { SimpleNode, SimpleEdge, NodeExecutionState } from "../types.js"
import { HttpCredentialError } from "../../../lib/http-credentials.js"

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function node(id: string, type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id, type, data }
}

function edge(
  source: string,
  target: string,
  sourceHandle?: string,
  targetHandle?: string,
): SimpleEdge {
  return {
    id: `${source}->${target}`,
    source,
    target,
    sourceHandle: sourceHandle ?? null,
    targetHandle: targetHandle ?? null,
  }
}

// ---------------------------------------------------------------------------
// executeCombineText
// ---------------------------------------------------------------------------

describe("executeCombineText", () => {
  it("combines texts with default newline separator", () => {
    const target = node("combine", "combine-text", {})
    const allNodes = [
      node("a", "text-prompt", { text: "hello" }),
      node("b", "text-prompt", { text: "world" }),
      target,
    ]
    const edges = [edge("a", "combine"), edge("b", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "hello" } },
      b: { status: "completed", output: { text: "world" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("hello\nworld")
    expect(result.combinedText).toBe("hello\nworld")
  })

  it("uses comma separator", () => {
    const target = node("combine", "combine-text", { separator: "comma" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "one" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("one")
  })

  it("uses double-newline separator", () => {
    const target = node("combine", "combine-text", { separator: "double-newline" })
    const allNodes = [
      node("a", "text-prompt"),
      node("b", "text-prompt"),
      target,
    ]
    const edges = [edge("a", "combine"), edge("b", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "para1" } },
      b: { status: "completed", output: { text: "para2" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("para1\n\npara2")
  })

  it("uses space separator", () => {
    const target = node("combine", "combine-text", { separator: "space" })
    const allNodes = [node("a", "text-prompt"), node("b", "text-prompt"), target]
    const edges = [edge("a", "combine"), edge("b", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "hello" } },
      b: { status: "completed", output: { text: "world" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("hello world")
  })

  it("uses custom separator", () => {
    const target = node("combine", "combine-text", { separator: "custom", customSeparator: " | " })
    const allNodes = [node("a", "text-prompt"), node("b", "text-prompt"), target]
    const edges = [edge("a", "combine"), edge("b", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "x" } },
      b: { status: "completed", output: { text: "y" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("x | y")
  })

  it("handles no upstream nodes", () => {
    const target = node("combine", "combine-text", {})
    const result = executeCombineText(target, [], [target], {})
    expect(result.text).toBe("")
    expect(result.combinedText).toBe("")
  })

  it("filters empty texts", () => {
    const target = node("combine", "combine-text", {})
    const allNodes = [node("a", "text-prompt"), node("b", "text-prompt"), target]
    const edges = [edge("a", "combine"), edge("b", "combine")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "  " } },
      b: { status: "completed", output: { text: "valid" } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("valid")
  })

  it("expands listResults from fan-out nodes", () => {
    const target = node("combine", "combine-text", { separator: "comma" })
    const allNodes = [node("fan", "generate-image"), target]
    const edges = [edge("fan", "combine")]
    const states: Record<string, NodeExecutionState> = {
      fan: { status: "completed", output: { listResults: ["img1.png", "img2.png", "img3.png"] } },
    }

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("img1.png, img2.png, img3.png")
  })

  it("reads source node data when no state exists", () => {
    const target = node("combine", "combine-text", {})
    const allNodes = [node("src", "text-prompt", { text: "from data" }), target]
    const edges = [edge("src", "combine")]
    const states: Record<string, NodeExecutionState> = {}

    const result = executeCombineText(target, edges, allNodes, states)
    expect(result.text).toBe("from data")
  })

  // A feed, a collection, a social search: `json` rows beside a per-item
  // `listResults` (the fan-out view) and a `text` digest. A wire on the TEXT
  // pip wants the digest — expanding the list handed Combine Text one raw JSON
  // post per row off the Telegram feed's `text` pip (2026-10-06).
  describe("a structured source (json + per-item listResults)", () => {
    const posts = [
      { id: 1, channel: "news", text: "first post" },
      { id: 2, channel: "news", text: "second post" },
    ]
    const feedState: NodeExecutionState = {
      status: "completed",
      output: { json: posts, text: "first post\n\n---\n\nsecond post", listResults: posts.map((p) => JSON.stringify(p)) },
    }

    it("the `text` pip gives the digest, never one JSON row per item", () => {
      const target = node("combine", "combine-text", { separator: "comma" })
      const allNodes = [node("feed", "telegram-channel-feed"), target]
      const result = executeCombineText(target, [edge("feed", "combine", "text")], allNodes, { feed: feedState })
      expect(result.text).toBe("first post\n\n---\n\nsecond post")
    })

    it("the feed's legacy `out` spelling is its text pip", () => {
      const target = node("combine", "combine-text", { separator: "comma" })
      const allNodes = [node("feed", "telegram-channel-feed"), target]
      const result = executeCombineText(target, [edge("feed", "combine", "out")], allNodes, { feed: feedState })
      expect(result.text).toBe("first post\n\n---\n\nsecond post")
    })

    it("the `json` pip still expands to one item per row", () => {
      const target = node("combine", "combine-text", { separator: "comma" })
      const allNodes = [node("feed", "telegram-channel-feed"), target]
      const result = executeCombineText(target, [edge("feed", "combine", "json")], allNodes, { feed: feedState })
      expect(result.text).toBe(posts.map((p) => JSON.stringify(p)).join(", "))
    })

    it("a fan-out of a json-producing node on a `text` wire still expands every iteration", () => {
      // The orchestrator spreads iteration 0's output (its json included) beside
      // one value per iteration — that list is not the node's per-item view.
      const target = node("combine", "combine-text", { separator: "comma" })
      const allNodes = [node("fan", "social-search"), target]
      const states: Record<string, NodeExecutionState> = {
        fan: { status: "completed", output: { json: [{ id: 1, text: "a" }], text: "digest a", listResults: ["digest a", "digest b"] } },
      }
      const result = executeCombineText(target, [edge("fan", "combine", "text")], allNodes, states)
      expect(result.text).toBe("digest a, digest b")
    })

    it("a fan-out result (no json) on a `text` wire still expands every iteration", () => {
      const target = node("combine", "combine-text", { separator: "comma" })
      const allNodes = [node("fan", "llm-chat"), target]
      const states: Record<string, NodeExecutionState> = {
        fan: { status: "completed", output: { text: "third", listResults: ["first", "second", "third"] } },
      }
      const result = executeCombineText(target, [edge("fan", "combine", "text")], allNodes, states)
      expect(result.text).toBe("first, second, third")
    })
  })
})

// ---------------------------------------------------------------------------
// executeSplitText
// ---------------------------------------------------------------------------

describe("executeSplitText", () => {
  it("splits by default delimiter (newline preset)", () => {
    const target = node("split", "split-text", {})
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "part1\npart2\npart3" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["part1", "part2", "part3"])
    expect(result.text).toBe("part1")
    expect(result.listResults).toEqual(["part1", "part2", "part3"])
  })

  it("splits by literal delimiter (back-compat with legacy ===NEXT===)", () => {
    const target = node("split", "split-text", { separator: "===NEXT===" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "part1===NEXT===part2===NEXT===part3" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["part1", "part2", "part3"])
  })

  it("splits by stars preset", () => {
    const target = node("split", "split-text", { separator: "stars" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "alpha***beta***gamma" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["alpha", "beta", "gamma"])
  })

  it("splits by custom delimiter via customSeparator field", () => {
    const target = node("split", "split-text", { separator: "custom", customSeparator: "---" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "alpha---beta---gamma" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["alpha", "beta", "gamma"])
  })

  it("splits by literal delimiter when separator is not a known enum", () => {
    const target = node("split", "split-text", { separator: "---" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "alpha---beta---gamma" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["alpha", "beta", "gamma"])
  })

  it("trims whitespace by default", () => {
    const target = node("split", "split-text", { separator: "|" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "  x  |  y  |  z  " } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["x", "y", "z"])
  })

  it("removes empty parts by default", () => {
    const target = node("split", "split-text", { separator: "|" })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "a||b||c" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["a", "b", "c"])
  })

  it("keeps empty parts when removeEmpty is false", () => {
    const target = node("split", "split-text", { separator: "|", removeEmpty: false, trimWhitespace: false })
    const allNodes = [node("a", "text-prompt"), target]
    const edges = [edge("a", "split")]
    const states: Record<string, NodeExecutionState> = {
      a: { status: "completed", output: { text: "a||b" } },
    }

    const result = executeSplitText(target, {}, edges, allNodes, states)
    expect(result.splitResults).toEqual(["a", "", "b"])
  })

  it("falls back to resolvedInputs.prompt", () => {
    const target = node("split", "split-text", { separator: "," })
    const result = executeSplitText(target, { prompt: "x,y,z" }, [], [target], {})
    expect(result.splitResults).toEqual(["x", "y", "z"])
  })

  it("falls back to node data text", () => {
    const target = node("split", "split-text", { separator: ",", text: "a,b" })
    const result = executeSplitText(target, {}, [], [target], {})
    expect(result.splitResults).toEqual(["a", "b"])
  })

  it("returns empty array for empty input", () => {
    const target = node("split", "split-text", {})
    const result = executeSplitText(target, {}, [], [target], {})
    expect(result.splitResults).toEqual([])
    expect(result.text).toBe("")
  })
})

// ---------------------------------------------------------------------------
// executeComposite
// ---------------------------------------------------------------------------

describe("executeComposite", () => {
  it("builds composite plan from upstream video nodes", () => {
    const target = node("comp", "composite", { fps: 30, aspectRatio: "16:9" })
    const srcNode = node("vid", "image-to-video")
    const allNodes = [srcNode, target]
    const edges = [edge("vid", "comp", undefined, "video1")]
    const states: Record<string, NodeExecutionState> = {
      vid: { status: "completed", output: { videoUrl: "https://vid.mp4" } },
    }

    const result = executeComposite(target, edges, allNodes, states)
    expect(result.plan).toBeDefined()
    const plan = result.plan as Record<string, unknown>
    expect(plan.planType).toBe("composite")
    expect(plan.fps).toBe(30)
    const layers = plan.layers as Array<Record<string, unknown>>
    expect(layers).toHaveLength(1)
    expect(layers[0].sourceVideo).toBe("https://vid.mp4")
  })

  it("uses default dimensions when no aspect ratio", () => {
    const target = node("comp", "composite", {})
    const result = executeComposite(target, [], [target], {})
    const plan = result.plan as Record<string, unknown>
    expect(plan.width).toBe(1920)
    expect(plan.height).toBe(1080)
  })

  it("uses existing layer config when available", () => {
    const target = node("comp", "composite", {
      layers: [{ inputHandle: "video1", opacity: 0.5, zIndex: 0 }],
    })
    const srcNode = node("vid", "image-to-video")
    const allNodes = [srcNode, target]
    const edges = [edge("vid", "comp", undefined, "video1")]
    const states: Record<string, NodeExecutionState> = {
      vid: { status: "completed", output: { videoUrl: "https://v.mp4" } },
    }

    const result = executeComposite(target, edges, allNodes, states)
    const layers = (result.plan as Record<string, unknown>).layers as Array<Record<string, unknown>>
    expect(layers[0].opacity).toBe(0.5)
    expect(layers[0].sourceVideo).toBe("https://v.mp4")
  })

  it("creates default layer for unmatched handles", () => {
    const target = node("comp", "composite", { layers: [] })
    const srcNode = node("vid", "image-to-video")
    const allNodes = [srcNode, target]
    const edges = [edge("vid", "comp", undefined, "newHandle")]
    const states: Record<string, NodeExecutionState> = {
      vid: { status: "completed", output: { videoUrl: "https://v.mp4" } },
    }

    const result = executeComposite(target, edges, allNodes, states)
    const layers = (result.plan as Record<string, unknown>).layers as Array<Record<string, unknown>>
    expect(layers).toHaveLength(1)
    expect(layers[0].position).toBe("fullscreen")
    expect(layers[0].opacity).toBe(1)
  })

  it("uses explicit durationSeconds when set", () => {
    const target = node("comp", "composite", { fps: 30, durationSeconds: 5 })
    const result = executeComposite(target, [], [target], {})
    const plan = result.plan as Record<string, unknown>
    expect(plan.durationInFrames).toBe(150) // 5 * 30
  })

  it("falls back to 10 seconds when no duration info", () => {
    const target = node("comp", "composite", { fps: 24 })
    const result = executeComposite(target, [], [target], {})
    const plan = result.plan as Record<string, unknown>
    expect(plan.durationInFrames).toBe(240) // 10 * 24
  })

  it("skips plan-ready sentinel values", () => {
    const target = node("comp", "composite", {})
    const srcNode = node("vc", "video-composer")
    const allNodes = [srcNode, target]
    const edges = [edge("vc", "comp")]
    const states: Record<string, NodeExecutionState> = {
      vc: { status: "completed", output: { plan: { type: "scene-graph" } } },
    }

    const result = executeComposite(target, edges, allNodes, states)
    // plan-ready is skipped, so no layers
    const layers = (result.plan as Record<string, unknown>).layers as Array<Record<string, unknown>>
    expect(layers).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// executePreview
// ---------------------------------------------------------------------------

describe("executePreview", () => {
  it("collects upstream outputs as preview items", () => {
    const target = node("preview", "preview")
    const imgNode = node("img", "generate-image", { label: "My Image" })
    const allNodes = [imgNode, target]
    const edges = [edge("img", "preview")]
    const states: Record<string, NodeExecutionState> = {
      img: { status: "completed", output: { imageUrl: "https://img.png" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems).toHaveLength(1)
    expect(result.previewItems![0].type).toBe("image")
    expect(result.previewItems![0].value).toBe("https://img.png")
    expect(result.previewItems![0].sourceNodeId).toBe("img")
    expect(result.text).toBe("https://img.png")
  })

  it("detects video type from source node", () => {
    const target = node("preview", "preview")
    const vidNode = node("vid", "image-to-video")
    const allNodes = [vidNode, target]
    const edges = [edge("vid", "preview")]
    const states: Record<string, NodeExecutionState> = {
      vid: { status: "completed", output: { videoUrl: "https://vid.mp4" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems![0].type).toBe("video")
  })

  it("detects audio type from source node", () => {
    const target = node("preview", "preview")
    const audNode = node("aud", "text-to-speech")
    const allNodes = [audNode, target]
    const edges = [edge("aud", "preview")]
    const states: Record<string, NodeExecutionState> = {
      aud: { status: "completed", output: { audioUrl: "https://aud.mp3" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems![0].type).toBe("audio")
  })

  it("detects text type for text sources", () => {
    const target = node("preview", "preview")
    const txtNode = node("txt", "text-prompt", { label: "Prompt" })
    const allNodes = [txtNode, target]
    const edges = [edge("txt", "preview")]
    const states: Record<string, NodeExecutionState> = {
      txt: { status: "completed", output: { text: "hello world" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems![0].type).toBe("text")
    expect(result.previewItems![0].value).toBe("hello world")
  })

  it("handles no upstream nodes", () => {
    const target = node("preview", "preview")
    const result = executePreview(target, [], [target], {})
    expect(result.previewItems).toEqual([])
    expect(result.text).toBeUndefined()
  })

  it("skips nodes with no output", () => {
    const target = node("preview", "preview")
    const pendingNode = node("p", "generate-image")
    const allNodes = [pendingNode, target]
    const edges = [edge("p", "preview")]
    const states: Record<string, NodeExecutionState> = {
      p: { status: "pending" },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems).toEqual([])
  })

  it("detects data type for forced-alignment", () => {
    const target = node("preview", "preview")
    const faNode = node("fa", "forced-alignment")
    const allNodes = [faNode, target]
    const edges = [edge("fa", "preview")]
    const states: Record<string, NodeExecutionState> = {
      fa: { status: "completed", output: { alignment: { words: [] }, text: "{}" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    // forced-alignment getPrimaryOutput serializes alignment to JSON
    expect(result.previewItems![0].type).toBe("data")
  })

  it("detects type from URL extension for unknown source types", () => {
    const target = node("preview", "preview")
    const unknownNode = node("u", "some-custom-node", { label: "Custom" })
    const allNodes = [unknownNode, target]
    const edges = [edge("u", "preview")]
    const states: Record<string, NodeExecutionState> = {
      u: { status: "completed", output: { imageUrl: "https://example.com/photo.jpg" } },
    }

    const result = executePreview(target, edges, allNodes, states)
    // Unknown node type but getPrimaryOutput returns imageUrl, which detectPreviewItemType
    // then matches via IMAGE_URL_RE regex on the value
    expect(result.previewItems![0].type).toBe("image")
  })

  it("tags voice-design voiceId handle as text, not audio (frontend parity)", () => {
    const target = node("preview", "preview")
    const vdNode = node("vd", "voice-design")
    const allNodes = [vdNode, target]
    const edges = [edge("vd", "preview", "voiceId")]
    const states: Record<string, NodeExecutionState> = {
      vd: {
        status: "completed",
        output: { generatedVoiceId: "preview-abc123", savedVoiceId: "voice-abc123", audioUrl: "https://aud.mp3" },
      },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems![0].type).toBe("text")
    // The saved voice's id, never the run's preview id.
    expect(result.previewItems![0].value).toBe("voice-abc123")
  })

  it("tags voice-design audio handle as audio", () => {
    const target = node("preview", "preview")
    const vdNode = node("vd", "voice-design")
    const allNodes = [vdNode, target]
    const edges = [edge("vd", "preview", "audio")]
    const states: Record<string, NodeExecutionState> = {
      vd: {
        status: "completed",
        output: { generatedVoiceId: "voice-abc123", audioUrl: "https://aud.mp3" },
      },
    }

    const result = executePreview(target, edges, allNodes, states)
    expect(result.previewItems![0].type).toBe("audio")
    expect(result.previewItems![0].value).toBe("https://aud.mp3")
  })
})

// ---------------------------------------------------------------------------
// executeWebhookOutput — the audit row is not optional.
//
// It used to be `const { data: job } = await insertInternalJob(...)`: the error
// was discarded, `jobId` stayed undefined, and the POST fired anyway. With a
// request policy registered that is a blocked delivery going out over the wire
// with no row to show for it. The block has to reach the node's own failure
// path (`JobBlockedError` → the stage records the reason), not the floor.
// ---------------------------------------------------------------------------
describe("executeWebhookOutput", () => {
  const ctx = { userId: "u1", executionId: "exec-1" } as unknown as Parameters<typeof executeWebhookOutput>[4]
  const webhookNode = () => node("w1", "webhook-output", { url: "https://example.com/hook" })

  beforeEach(() => {
    insertInternalJobMock.mockClear()
    safeFetchMock.mockClear()
    insertInternalJobMock.mockResolvedValue({ data: { id: "job-1" }, error: null })
  })

  it("a request-gate block throws instead of POSTing", async () => {
    insertInternalJobMock.mockResolvedValue({
      data: null,
      error: {
        message: "blocked",
        blocked: { code: "job_blocked", policyId: "sai-moderation", message: "Not allowed here" },
      },
    })

    await expect(executeWebhookOutput(webhookNode(), [], [], {}, ctx)).rejects.toThrow("Not allowed here")
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it("still POSTs when the row is created", async () => {
    await executeWebhookOutput(webhookNode(), [], [], {}, ctx)
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })

  it("a plain insert failure does not stop the delivery (unchanged: the row is an audit trail, not a gate)", async () => {
    insertInternalJobMock.mockResolvedValue({ data: null, error: { message: "db down" } })
    await executeWebhookOutput(webhookNode(), [], [], {}, ctx)
    expect(safeFetchMock).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// executeWebhookOutput — one request per row of an "each" wire.
//
// Run once per item (a Filter List of articles, the images made for them), the
// node used to read the whole upstream state in every iteration and POST the
// same payload N times. Each wire now reads its value AT THE ROW, the rule
// resolveNodeInputs applies to every other node (2026-10-06).
// ---------------------------------------------------------------------------
describe("executeWebhookOutput — one request per row", () => {
  const ctx = { userId: "u1", executionId: "exec-1" } as unknown as Parameters<typeof executeWebhookOutput>[4]
  const hook = () =>
    node("w", "webhook-output", {
      url: "https://example.com/hook",
      params: [
        { id: "article", name: "article", type: "text" },
        { id: "image", name: "image", type: "imageUrl" },
      ],
    })
  const articles = node("a", "filter-list")
  const images = node("g", "generate-image")
  const wires = [edge("a", "w", "out", "article"), edge("g", "w", "image", "image")]
  const states = (imageList: string[]): Record<string, NodeExecutionState> => ({
    a: { status: "completed", output: { text: "a1", listResults: ["a1", "a2", "a3"] } },
    g: { status: "completed", output: { imageUrl: imageList[0], listResults: imageList } },
  })
  const posted = () => (insertInternalJobMock.mock.calls[0] as unknown as [string, { input_data: { payload: unknown } }])[1].input_data.payload

  beforeEach(() => {
    insertInternalJobMock.mockClear()
    safeFetchMock.mockClear()
    insertInternalJobMock.mockResolvedValue({ data: { id: "job-1" }, error: null })
  })

  it("row 1 posts the second article with the second image", async () => {
    await executeWebhookOutput(hook(), wires, [articles, images, hook()], states(["i1", "i2", "i3"]), ctx, 1)
    expect(posted()).toEqual({ article: "a2", image: "i2" })
  })

  it("without a row the primary values post, as before", async () => {
    await executeWebhookOutput(hook(), wires, [articles, images, hook()], states(["i1", "i2", "i3"]), ctx)
    expect(posted()).toEqual({ article: "a1", image: "i1" })
  })

  it("a shorter list starts over from its first row; an empty cell contributes nothing", async () => {
    await executeWebhookOutput(hook(), wires, [articles, images, hook()], states(["i1", ""]), ctx, 1)
    expect(posted()).toEqual({ article: "a2" })
    insertInternalJobMock.mockClear()
    await executeWebhookOutput(hook(), wires, [articles, images, hook()], states(["i1", ""]), ctx, 2)
    expect(posted()).toEqual({ article: "a3", image: "i1" })
  })
})

// ---------------------------------------------------------------------------
// executeWebhookOutput — a stored credential (plan D6 / D7 / D10).
// ---------------------------------------------------------------------------
describe("executeWebhookOutput — stored credential", () => {
  const CRED = "00000000-0000-4000-8000-0000000000c1"
  const HOOK = "https://hooks.example.com/in/abc"
  const credNode = () => node("w1", "webhook-output", { url: HOOK, credentialId: CRED })
  const ownerRun = { userId: "owner-1", workflowOwnerId: "owner-1", ownerInitiated: true, executionId: "exec-1" } as unknown as Parameters<typeof executeWebhookOutput>[4]
  const viewerRun = { userId: "viewer-9", workflowOwnerId: "owner-1", ownerInitiated: false, executionId: "exec-1" } as unknown as Parameters<typeof executeWebhookOutput>[4]
  // A public webhook trigger (or an OAuth / API token) runs AS the owner — same
  // uuid on both sides — but nobody decided it was owner-initiated at enqueue.
  const triggerRun = { userId: "owner-1", workflowOwnerId: "owner-1", executionId: "exec-1" } as unknown as Parameters<typeof executeWebhookOutput>[4]

  beforeEach(() => {
    insertInternalJobMock.mockClear()
    safeFetchMock.mockClear()
    resolveHttpAuthMock.mockReset()
    insertInternalJobMock.mockResolvedValue({ data: { id: "job-1" }, error: null })
    safeFetchMock.mockResolvedValue({ status: 200, ok: true, text: async () => "X-API-Key: secret reflected back" })
  })

  it("resolves for the workflow OWNER with ownerInitiated from ctx, sends on the credential lane, and returns NO body", async () => {
    resolveHttpAuthMock.mockResolvedValue({ headers: { "X-API-Key": "secret" }, headerName: "X-API-Key", binding: { url: HOOK, match: "exact" } })

    const out = await executeWebhookOutput(credNode(), [], [], {}, viewerRun)

    expect(resolveHttpAuthMock).toHaveBeenCalledWith(CRED, "owner-1", HOOK, { ownerInitiated: false })
    const init = (safeFetchMock.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]
    expect(init.credentialHeaders).toEqual({ "X-API-Key": "secret" })
    expect(init.credentialBinding).toEqual({ url: HOOK, match: "exact" })
    // Never through ordinary headers.
    expect(JSON.stringify(init.headers)).not.toContain("secret")
    expect(out.webhookResponseBody).toBe("")
    expect(out.webhookStatusCode).toBe(200)
  })

  it("the owner's own run is ownerInitiated: true — and uuid equality alone is NOT (a webhook trigger runs as the owner)", async () => {
    resolveHttpAuthMock.mockResolvedValue({ headers: { "X-API-Key": "secret" }, headerName: "X-API-Key", binding: null })
    await executeWebhookOutput(credNode(), [], [], {}, ownerRun)
    expect(resolveHttpAuthMock).toHaveBeenLastCalledWith(CRED, "owner-1", HOOK, { ownerInitiated: true })
    await executeWebhookOutput(credNode(), [], [], {}, triggerRun)
    expect(resolveHttpAuthMock).toHaveBeenLastCalledWith(CRED, "owner-1", HOOK, { ownerInitiated: false })
  })

  it("fails closed with the vault's message and never sends when the credential does not resolve", async () => {
    resolveHttpAuthMock.mockRejectedValue(new HttpCredentialError("unbound_shared_run"))
    await expect(executeWebhookOutput(credNode(), [], [], {}, viewerRun)).rejects.toThrow(/not locked to an address/)
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it("no ctx / no owner → the resolver is asked with an undefined owner and the node fails, nothing sent", async () => {
    resolveHttpAuthMock.mockRejectedValue(new HttpCredentialError("no_owner"))
    await expect(executeWebhookOutput(credNode(), [], [], {})).rejects.toThrow(/no workflow owner/)
    expect(resolveHttpAuthMock).toHaveBeenCalledWith(CRED, undefined, HOOK, { ownerInitiated: false })
    expect(safeFetchMock).not.toHaveBeenCalled()
  })

  it("a failed credentialed POST names the status only — never the reflected body, never a transport message", async () => {
    resolveHttpAuthMock.mockResolvedValue({ headers: { "X-API-Key": "secret" }, headerName: "X-API-Key", binding: null })
    safeFetchMock.mockResolvedValueOnce({ status: 401, ok: false, text: async () => "bad key: secret" })
    await expect(executeWebhookOutput(credNode(), [], [], {}, ownerRun)).rejects.toThrow(/^Webhook POST failed \(401\)$/)

    safeFetchMock.mockRejectedValueOnce(new Error("TypeError: header value contains secret"))
    await expect(executeWebhookOutput(credNode(), [], [], {}, ownerRun)).rejects.toThrow(/^Webhook POST failed$/)

    safeFetchMock.mockRejectedValueOnce(new Error("safeFetch: blocked — a redirect left the address this credential is locked to"))
    await expect(executeWebhookOutput(credNode(), [], [], {}, ownerRun)).rejects.toThrow(/redirect left the address/)
  })

  it("the audit row carries the credential id, never a header", async () => {
    resolveHttpAuthMock.mockResolvedValue({ headers: { "X-API-Key": "secret" }, headerName: "X-API-Key", binding: null })
    await executeWebhookOutput(credNode(), [], [], {}, ownerRun)
    const row = (insertInternalJobMock.mock.calls[0] as unknown as [unknown, { input_data: Record<string, unknown> }])[1]
    expect(row.input_data.credentialId).toBe(CRED)
    expect(JSON.stringify(row.input_data)).not.toContain("secret")
  })

  it("a node without credentialId is untouched: no resolve, body returned as before", async () => {
    const out = await executeWebhookOutput(node("w2", "webhook-output", { url: HOOK }), [], [], {}, ownerRun)
    expect(resolveHttpAuthMock).not.toHaveBeenCalled()
    expect(out.webhookResponseBody).toBe("X-API-Key: secret reflected back")
    const init = (safeFetchMock.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]
    expect(init).not.toHaveProperty("credentialHeaders")
  })
})


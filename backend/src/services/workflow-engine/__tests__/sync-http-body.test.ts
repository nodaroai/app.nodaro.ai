/**
 * Regression tests for `buildSyncHttpBody` — the function that shapes the JSON
 * body the orchestrator POSTs to internal sync-HTTP routes (AI composers,
 * social posts, etc.).
 *
 * Historical bugs:
 *   - after-effects/lottie-overlay sent `videoUrl` instead of `inputVideoUrl`
 *   - lottie-overlay never collected lottieAssets from upstream edges
 *   - llm-chat (Generate Text) forwarded only referenceImageUrls, dropping
 *     referenceVideoUrls + referenceAudioUrls in server-side DAG runs while
 *     single-node Run sent all three (design §6.14 "GAP A")
 */

import { describe, it, expect } from "vitest"
import { buildSyncHttpBody } from "../node-executor.js"
import type { SimpleNode, ResolvedInputs, OrchestratorContext } from "../types.js"

function node(type: string, data: Record<string, unknown> = {}): SimpleNode {
  return { id: "n1", type, data }
}

const CTX: OrchestratorContext = {
  executionId: "exec-1",
  workflowId: "wf-1",
  userId: "user-1",
  triggerType: "manual",
  billingContext: { payer: "user", userId: "user-1" },
  cancelled: false,
}

describe("buildSyncHttpBody — a node-data key named workflowId is NEVER a payer lever (P14/W9)", () => {
  it("the default case strips workflowId from the spread", () => {
    const body = buildSyncHttpBody(
      node("some-default-shaped-node", { url: "https://example.com", workflowId: "planted-by-someone" }),
      {},
      CTX,
    )
    expect(body).not.toHaveProperty("workflowId")
    expect(body.url).toBe("https://example.com")
  })
})

describe("buildSyncHttpBody — meta-ads-scrape goes through the ONE shared source mapping", () => {
  it("advertiser picks run as their Page urls in pages mode; the route never sees 'advertiser'", () => {
    const body = buildSyncHttpBody(
      node("meta-ads-scrape", {
        mode: "advertiser",
        advertisers: [
          { pageId: "61562658466287", name: "OpenArt AI", url: "https://www.facebook.com/people/OpenArt-AI/61562658466287/" },
          { pageId: "15087023444", name: "Nike", url: "https://www.facebook.com/nike" },
        ],
        count: 30,
        period: "7d",
      }),
      { prompt: "ignored upstream text" },
      CTX,
    )
    expect(body.mode).toBe("pages")
    expect(body.pageUrls).toEqual(["https://www.facebook.com/people/OpenArt-AI/61562658466287/", "https://www.facebook.com/nike"])
    expect(body).not.toHaveProperty("advertisers")
    expect(body).not.toHaveProperty("query")
    expect(body.count).toBe(30)
    expect(body.userId).toBe("user-1")
  })

  it("forwards the analysis settings (and leaves them out when analysis is off)", () => {
    const on = buildSyncHttpBody(
      node("meta-ads-scrape", { mode: "search", query: "nike", analyze: true, analysisModel: "gemini-3.6-flash", analysisFocus: "  vs our brand " }),
      {},
      CTX,
    )
    expect(on.analyze).toBe(true)
    expect(on.analysisModel).toBe("gemini-3.6-flash")
    expect(on.analysisFocus).toBe("  vs our brand ")
    const off = buildSyncHttpBody(node("meta-ads-scrape", { mode: "search", query: "nike", analyze: false, analysisFocus: "   " }), {}, CTX)
    expect(off.analyze).toBeUndefined()
    expect(off.analysisFocus).toBeUndefined()
  })

  it("keyword and page list fall back to the upstream text", () => {
    const search = buildSyncHttpBody(node("meta-ads-scrape", { mode: "search", query: "" }), { prompt: "running shoes" }, CTX)
    expect(search.mode).toBe("search")
    expect(search.query).toBe("running shoes")
    const pages = buildSyncHttpBody(node("meta-ads-scrape", { mode: "pages", pageUrls: "" }), { prompt: "facebook.com/nike\nfacebook.com/adidas" }, CTX)
    expect(pages.pageUrls).toEqual(["facebook.com/nike", "facebook.com/adidas"])
  })
})

describe("buildSyncHttpBody — field shape matches route Zod schemas", () => {
  describe("after-effects", () => {
    it("sends inputVideoUrl (not videoUrl) per route schema", () => {
      const body = buildSyncHttpBody(
        node("after-effects", { effectPrompt: "glow", fps: 30 }),
        { videoUrl: "https://v.mp4" },
        CTX,
      )
      expect(body.inputVideoUrl).toBe("https://v.mp4")
      expect(body.videoUrl).toBeUndefined()
      expect(body.prompt).toBe("glow")
      expect(body.fps).toBe(30)
    })

    it("falls back to node data sourceVideoUrl when no upstream video", () => {
      const body = buildSyncHttpBody(
        node("after-effects", { effectPrompt: "glow", sourceVideoUrl: "https://saved.mp4" }),
        {},
        CTX,
      )
      expect(body.inputVideoUrl).toBe("https://saved.mp4")
    })
  })

  describe("lottie-overlay", () => {
    it("sends inputVideoUrl (not videoUrl) per route schema", () => {
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "sparkles" }),
        { videoUrl: "https://v.mp4" },
        CTX,
      )
      expect(body.inputVideoUrl).toBe("https://v.mp4")
      expect(body.videoUrl).toBeUndefined()
    })

    it("forwards upstream-resolved lottieAssets to the route", () => {
      const lottieAssets = [
        { id: "l1", url: "https://lottie/a.json", name: "Sparkle" },
        { id: "l2", url: "https://lottie/b.json", name: "Glow" },
      ]
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "test" }),
        { videoUrl: "https://v.mp4", lottieAssets },
        CTX,
      )
      expect(body.lottieAssets).toEqual(lottieAssets)
    })

    it("falls back to node data lottieAssets when no upstream provided", () => {
      const dataAssets = [{ url: "https://lottie/saved.json", name: "Saved" }]
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "test", lottieAssets: dataAssets }),
        { videoUrl: "https://v.mp4" },
        CTX,
      )
      expect(body.lottieAssets).toEqual(dataAssets)
    })

    it("sends undefined lottieAssets when neither upstream nor data has any", () => {
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "test" }),
        { videoUrl: "https://v.mp4" },
        CTX,
      )
      expect(body.lottieAssets).toBeUndefined()
    })

    // {variable || default} resolution on the typed prompt — the lottie-overlay
    // factory presets lean on these tokens (executeSyncHttpNode builds refMap
    // for this node type; here we pass it directly).
    it("resolves {variable || default} to a connected node's output via refMap", () => {
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "start at {start time || 1 second}, play {play mode || once}" }),
        { videoUrl: "https://v.mp4" },
        CTX,
        undefined,
        new Map([["start time", "3 seconds"]]),
      )
      expect(body.prompt).toBe("start at 3 seconds, play once")
    })

    it("falls back to the token default when no node matches and refMap is non-empty", () => {
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "start at {start time || 1 second}" }),
        { videoUrl: "https://v.mp4" },
        CTX,
        undefined,
        new Map([["Video", "https://v.mp4"]]),
      )
      expect(body.prompt).toBe("start at 1 second")
    })

    it("leaves tokens literal with the default empty refMap (no graph context — the planner system prompt reads them as defaults)", () => {
      const body = buildSyncHttpBody(
        node("lottie-overlay", { overlayPrompt: "start at {start time || 1 second}" }),
        { videoUrl: "https://v.mp4" },
        CTX,
      )
      expect(body.prompt).toBe("start at {start time || 1 second}")
    })
  })

  describe("llm-chat (Generate Text)", () => {
    it("forwards image + video + audio references (GAP A)", () => {
      const body = buildSyncHttpBody(
        node("llm-chat", { systemPrompt: "s", userInput: "u" }),
        {
          prompt: "u",
          referenceImageUrls: ["https://i.png"],
          referenceVideoUrls: ["https://v.mp4"],
          referenceAudioUrls: ["https://a.mp3"],
        },
        CTX,
      )
      // Pre-GAP-A the body dropped video + audio arrays, so Gemini multimodal
      // refs silently vanished in server-side DAG runs (single-node Run sent
      // all three). All three must now be present and forwarded verbatim.
      expect(body).toMatchObject({
        referenceImageUrls: ["https://i.png"],
        referenceVideoUrls: ["https://v.mp4"],
        referenceAudioUrls: ["https://a.mp3"],
      })
    })

    it("is typed-primary: node-data systemPrompt + userInput win over wired (computeLlmChatFields)", () => {
      // Pre-unification this was wire-primary (`resolvedInputs.X || data.X`),
      // which diverged from the frontend executor + payload-builder. Both engines
      // are now typed-primary via the shared helper: a non-empty typed field wins
      // over the wired value.
      const typedWins = buildSyncHttpBody(
        node("llm-chat", { systemPrompt: "data-sys", userInput: "data-user" }),
        { systemPrompt: "wired-sys", prompt: "wired-user" },
        CTX,
      )
      expect(typedWins.systemPrompt).toBe("data-sys")
      expect(typedWins.userInput).toBe("data-user")
    })

    it("falls back to the wired value per-field when the typed field is empty", () => {
      // Each field resolves independently: empty typed → wired.
      const fromWired = buildSyncHttpBody(
        node("llm-chat", { systemPrompt: "", userInput: "" }),
        { systemPrompt: "wired-sys", prompt: "wired-user" },
        CTX,
      )
      expect(fromWired.systemPrompt).toBe("wired-sys")
      expect(fromWired.userInput).toBe("wired-user")
    })

    it("falls back to node data when nothing is wired", () => {
      const fromData = buildSyncHttpBody(
        node("llm-chat", { systemPrompt: "data-sys", userInput: "data-user" }),
        {},
        CTX,
      )
      expect(fromData.systemPrompt).toBe("data-sys")
      expect(fromData.userInput).toBe("data-user")
    })

    it("override (list fan-out) wins for userInput only, never systemPrompt", () => {
      const body = buildSyncHttpBody(
        node("llm-chat", { systemPrompt: "data-sys", userInput: "data-user" }),
        { overridePrompt: "item-3", systemPrompt: "wired-sys", prompt: "wired-user" },
        CTX,
      )
      expect(body.userInput).toBe("item-3")
      // override does NOT apply to systemPrompt → typed-primary still wins there.
      expect(body.systemPrompt).toBe("data-sys")
    })
  })

  describe("social posts (caption precedence)", () => {
    it("is typed-primary: node-data caption wins over the wired caption", () => {
      // Old expr was wire-primary (`resolvedInputs.prompt || resolvedInputs.caption
      // || data.caption || data.text`). Now typed-primary via computeNodePrompt
      // (NODE_PROMPT_CANDIDATE_FIELDS[<platform>] === ["caption"]).
      const body = buildSyncHttpBody(
        node("instagram-post", { caption: "data-cap", connectionId: "c1" }),
        { caption: "wired-cap" },
        CTX,
      )
      expect(body.caption).toBe("data-cap")
      expect(body.platform).toBe("instagram")
    })

    it("falls back to the wired caption (resolvedInputs.caption) when data.caption is empty", () => {
      // input-resolver routes a text upstream into resolvedInputs.caption for
      // social nodes (not resolvedInputs.prompt).
      const body = buildSyncHttpBody(
        node("telegram-post", { caption: "", chatId: "123" }),
        { caption: "wired-cap" },
        CTX,
      )
      expect(body.caption).toBe("wired-cap")
    })

    it("override (list fan-out) wins over both typed + wired caption", () => {
      const body = buildSyncHttpBody(
        node("x-post", { caption: "data-cap" }),
        { overridePrompt: "item-2", caption: "wired-cap" },
        CTX,
      )
      expect(body.caption).toBe("item-2")
    })

    it("hands on what the person declared about a YouTube video", () => {
      const said = { aiGenerated: false, paidPromotion: true, madeForKids: true, categoryId: "27" }
      expect(buildSyncHttpBody(node("youtube-upload", said), {}, CTX)).toMatchObject(said)
    })
  })

  describe("video-composer", () => {
    it("builds assets array from resolved media inputs", () => {
      const body = buildSyncHttpBody(
        node("video-composer", { compositionPrompt: "montage", fps: 30 }),
        {
          referenceImageUrls: ["https://img1.png"],
          videoUrl: "https://v.mp4",
          audioUrl: "https://a.mp3",
        },
        CTX,
      )
      const assets = body.assets as Array<{ type: string; url: string }>
      expect(assets).toHaveLength(3)
      expect(assets.some((a) => a.type === "image" && a.url === "https://img1.png")).toBe(true)
      expect(assets.some((a) => a.type === "video" && a.url === "https://v.mp4")).toBe(true)
      expect(assets.some((a) => a.type === "audio" && a.url === "https://a.mp3")).toBe(true)
    })
  })

  describe("3d-title", () => {
    it("resolves backgroundMediaUrl from upstream video or image", () => {
      const body = buildSyncHttpBody(
        node("3d-title", { titlePrompt: "Hero" }),
        { imageUrl: "https://img.png" },
        CTX,
      )
      expect(body.backgroundMediaUrl).toBe("https://img.png")
      expect(body.prompt).toBe("Hero")
    })
  })

  describe("reduce (fan-in)", () => {
    it("constructs body { strategyId, strategyConfig, inputs, workflowId, userId }", () => {
      const body = buildSyncHttpBody(
        node("reduce", { strategyId: "concat", strategyConfig: { separator: "-" } }),
        { inputs: ["a", "b", "c"] },
        CTX,
      )
      expect(body.strategyId).toBe("concat")
      expect(body.strategyConfig).toEqual({ separator: "-" })
      expect(body.inputs).toEqual(["a", "b", "c"])
      // The route reads `body.workflowId` via `extractWorkflowId` — sending
      // `workflowExecutionId` would be silently dropped (was a bug pre-#2693).
      expect(body.workflowId).toBe("wf-1")
      expect(body.workflowExecutionId).toBeUndefined()
      expect(body.userId).toBe("user-1")
    })

    it("defaults strategyId to 'concat' and strategyConfig to {} when missing", () => {
      const body = buildSyncHttpBody(
        node("reduce"),
        { inputs: ["x"] },
        CTX,
      )
      expect(body.strategyId).toBe("concat")
      expect(body.strategyConfig).toEqual({})
      expect(body.inputs).toEqual(["x"])
    })

    it("falls back to empty inputs array when resolved input list is missing", () => {
      const body = buildSyncHttpBody(
        node("reduce", { strategyId: "vote", strategyConfig: { caseSensitive: false } }),
        {},
        CTX,
      )
      expect(body.strategyId).toBe("vote")
      expect(body.strategyConfig).toEqual({ caseSensitive: false })
      expect(body.inputs).toEqual([])
    })
  })

  describe("suno-style-boost", () => {
    it("resolves {Label} refs in the typed content and then wraps the pre/post text", () => {
      const refMap = new Map([["Topic", "late-night jazz"]])
      const body = buildSyncHttpBody(
        node("suno-style-boost", { content: "{Topic} vibes", promptPrefix: "PRE", promptSuffix: "POST" }),
        {},
        CTX,
        undefined,
        refMap,
      )
      expect(body.content).toBe("PRE late-night jazz vibes POST")
    })

    it("a wired prompt wins over typed content and is not re-resolved", () => {
      const body = buildSyncHttpBody(
        node("suno-style-boost", { content: "{Topic} vibes" }),
        { prompt: "wired text" },
        CTX,
        undefined,
        new Map([["Topic", "x"]]),
      )
      expect(body.content).toBe("wired text")
    })
  })
})

describe("buildSyncHttpBody — a scraper run features its FIRST result", () => {
  // The saved featuredIndex points into the PREVIOUS run's results, and the
  // editor resets the node to item 0 on every completion. Sending it made a
  // server run feature (and copy the video of) another item than the node
  // then shows; the route's own default is the first result.
  it("meta-ads-scrape sends no featuredIndex, whatever the node saved", () => {
    const body = buildSyncHttpBody(node("meta-ads-scrape", { mode: "search", query: "nike", featuredIndex: 3 }), {}, CTX)
    expect(body).not.toHaveProperty("featuredIndex")
  })

  it("instagram-scrape sends no featuredIndex, whatever the node saved", () => {
    const body = buildSyncHttpBody(node("instagram-scrape", { mode: "profile", targets: "nike", featuredIndex: 3 }), {}, CTX)
    expect(body).not.toHaveProperty("featuredIndex")
  })

  // A workflow run must send the node's REAL mode: the engine used to map every
  // mode that is not "hashtag" to "profile", which would scrape a post link as a
  // profile. Post links go out canonical, from the node or from upstream text.
  it("instagram-scrape post mode sends the mode and canonical links", () => {
    const own = buildSyncHttpBody(node("instagram-scrape", { mode: "post", targets: "https://instagram.com/p/AbC123/?igsh=x\nnike" }), {}, CTX)
    expect(own).toMatchObject({ mode: "post", targets: ["https://www.instagram.com/p/AbC123/"] })
    const wired = buildSyncHttpBody(node("instagram-scrape", { mode: "post", targets: "" }), { prompt: "see https://www.instagram.com/reel/Zz9/ now" }, CTX)
    expect(wired).toMatchObject({ mode: "post", targets: ["https://www.instagram.com/reel/Zz9/"] })
    const legacy = buildSyncHttpBody(node("instagram-scrape", { targets: "nike" }), {}, CTX)
    expect(legacy).toMatchObject({ mode: "profile", targets: ["nike"] })
  })
})

describe("buildSyncHttpBody — video-composer builds with every wired picture", () => {
  const assetsOf = (inputs: ResolvedInputs): unknown => buildSyncHttpBody(node("video-composer", { compositionPrompt: "a reel" }), inputs, CTX).assets

  it("one picture, which has an input of its own, as well as several", () => {
    expect(assetsOf({ imageUrl: "https://cdn.test/a.png" })).toEqual([{ id: "img_0", type: "image", url: "https://cdn.test/a.png" }])
    const wired = ["a", "b"].map((name) => ({ wireId: name, sourceId: name, targetHandle: "in", url: `https://cdn.test/${name}.png` }))
    expect(assetsOf({ imageUrl: "https://cdn.test/b.png", referenceImageUrls: ["https://cdn.test/a.png"], wiredPictures: wired })).toEqual([
      { id: "img_0", type: "image", url: "https://cdn.test/a.png" },
      { id: "img_1", type: "image", url: "https://cdn.test/b.png" },
    ])
  })
})

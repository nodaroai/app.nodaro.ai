/**
 * segment_objects (POST /v1/segment-objects): listed beside split_into_layers,
 * unlisted while the deployment does not offer the Segment Objects node to its
 * users. The node's type comes from the unit that declares the tool.
 */
import Fastify, { type FastifyInstance } from "fastify"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Scope } from "../../../scopes.js"
import { newSession } from "../../session.js"
import { _resetRegistry } from "../../tasks.js"
import { buildJudgedServer, callTool, executeSession, listTools, stubRoute } from "./_helpers.js"

const h = vi.hoisted(() => ({ denied: new Set<string>(), resolves: [] as Array<{ assetId: string; expectedKind: string }> }))
vi.mock("../../../surface-deny.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../surface-deny.js")>()),
  isNodeDenied: (type: string) => h.denied.has(type),
}))
vi.mock("../../asset-resolver.js", () => ({
  resolveAssetId: vi.fn(async (opts: { assetId: string; expectedKind: string }) => {
    h.resolves.push(opts)
    if (opts.assetId === "missing") return null
    if (opts.assetId === "broken") throw new Error("Asset broken not found")
    return `https://cdn.example/resolved/${opts.assetId}.png`
  }),
}))
vi.mock("../../supabase.js", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => ({ data: { mcp_preferences: {} }, error: null }),
        }),
      }),
    }),
  },
}))

const { registerVerbs } = await import("../verbs.js")
const { statedPrices } = await import("../../../../ee/billing/stated-prices.js")

beforeEach(() => {
  _resetRegistry()
  h.denied = new Set()
  h.resolves = []
})

function serverWith(fastify?: FastifyInstance, session = executeSession()) {
  // The offer funnel in front, as buildMcpServer installs it: what is withheld is not listed.
  const server = buildJudgedServer()
  registerVerbs({ server, session, fastify: fastify ?? (Fastify() as unknown as FastifyInstance) })
  return server
}

const URL = "/v1/segment-objects"

describe("segment_objects", () => {
  it("posts { imageUrl, objects, placement, resolution, prompt, mcp_client, userId } to /v1/segment-objects and returns the job id", async () => {
    const { fastify, received } = stubRoute("POST", URL, { jobId: "j-seg" })
    const result = await callTool(serverWith(fastify), "segment_objects", {
      image_url: "https://cdn.example/desk.png",
      objects: [" the red mug ", "the laptop"],
      placement: "centered",
      resolution: "2K",
      prompt: " keep the shadow ",
    })
    expect(result.isError).toBeUndefined()
    const structured = result.structuredContent as Record<string, unknown>
    expect(structured?.jobId).toBe("j-seg")
    expect(structured?.model).toBe("segment-objects")
    expect(received.body).toEqual({
      imageUrl: "https://cdn.example/desk.png",
      objects: ["the red mug", "the laptop"],
      placement: "centered",
      resolution: "2K",
      prompt: "keep the shadow",
      mcp_client: "Claude",
      userId: "u1",
    })
  })

  it("a marked copy alone, by URL or by asset id (resolved as an image)", async () => {
    const { fastify, received } = stubRoute("POST", URL, { jobId: "j-seg2" })
    await callTool(serverWith(fastify), "segment_objects", { image_asset_id: "job-42", marked_image_asset_id: "job-43" })
    expect(h.resolves).toEqual([expect.objectContaining({ assetId: "job-42", expectedKind: "image" }), expect.objectContaining({ assetId: "job-43", expectedKind: "image" })])
    expect(received.body).toEqual({ imageUrl: "https://cdn.example/resolved/job-42.png", markedImageUrl: "https://cdn.example/resolved/job-43.png", mcp_client: "Claude", userId: "u1" })
  })

  it.each([
    ["no image", { objects: ["a"] }, /Pass image_url or image_asset_id/],
    ["neither names nor a marked image", { image_url: "https://cdn.example/desk.png" }, /Pass objects/],
    ["an asset id with no image", { image_asset_id: "missing", objects: ["a"] }, /no image found for missing/],
    ["a marked asset id that fails to resolve", { image_url: "https://cdn.example/desk.png", marked_image_asset_id: "broken" }, /marked_image_asset_id: Asset broken not found/],
  ])("refuses %s before any request", async (_name, args, message) => {
    const { fastify, received } = stubRoute("POST", URL, { jobId: "never" })
    const result = await callTool(serverWith(fastify), "segment_objects", args)
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toMatch(message)
    expect(received.body).toBeUndefined()
  })

  it.each([
    ["seven names", { objects: ["1", "2", "3", "4", "5", "6", "7"] }],
    ["an empty name", { objects: ["a", ""] }],
    ["a name past 200 characters", { objects: ["x".repeat(201)] }],
    ["an empty list", { objects: [] }],
    ["an unknown placement", { objects: ["a"], placement: "left" }],
    ["an unknown resolution", { objects: ["a"], resolution: "3K" }],
    ["a prompt past 500 characters", { objects: ["a"], prompt: "x".repeat(501) }],
  ])("refuses %s at the schema, before any request", async (_name, extra) => {
    const { fastify, received } = stubRoute("POST", URL, { jobId: "never" })
    const result = await callTool(serverWith(fastify), "segment_objects", { image_url: "https://cdn.example/desk.png", ...extra })
    expect(result.isError).toBe(true)
    expect(received.body).toBeUndefined()
  })

  it("declares its parameters and states the output shape and its charged one-cutout price", async () => {
    const tool = (await listTools(serverWith())).find((t) => t.name === "segment_objects")
    expect(Object.keys((tool?.inputSchema as { properties: Record<string, unknown> }).properties).sort()).toEqual([
      "image_asset_id",
      "image_url",
      "marked_image_asset_id",
      "marked_image_url",
      "objects",
      "placement",
      "prompt",
      "resolution",
    ])
    const description = tool?.description ?? ""
    expect(description).toContain(`${statedPrices().credits("segment-objects:1K")} cr`)
    expect(description).toMatch(/objectsNotSaved/)
    expect(description).toMatch(/objectsReturned/)
    expect(description).toMatch(/charged per cutout returned/)
  })

  it("is not listed for a caller the node is denied to; split_into_layers still is", async () => {
    h.denied = new Set(["segment-objects"])
    const names = (await listTools(serverWith())).map((t) => t.name)
    expect(names).not.toContain("segment_objects")
    expect(names).toContain("split_into_layers")
  })

  it("is not listed without workflows:execute", async () => {
    const session = newSession({ userId: "u1", scopes: ["jobs:read"] as Scope[], clientName: "Claude" })
    expect((await listTools(serverWith(undefined, session))).map((t) => t.name)).not.toContain("segment_objects")
  })
})

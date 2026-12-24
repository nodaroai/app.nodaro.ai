import { describe, it, expect, vi, beforeEach } from "vitest"
import { _resetRegistry } from "../../tasks.js"
import { buildServer, callTool, executeSession, listTools, stubRoute } from "./_helpers.js"

/**
 * `reference_video_url` on generate_image, modify_image and image_to_image
 * (decided 2026-12-23): forwarded to the route as `referenceVideoUrls` (one
 * link), where the run is refused before anything is held when its model
 * cannot use it. The parameter names the models that take one.
 */

vi.mock("../../asset-resolver.js", () => ({ resolveAssetId: vi.fn(async () => null) }))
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

const CLIP = "https://cdn.nodaro.ai/uploads/clip.mp4"

beforeEach(() => {
  _resetRegistry()
})

describe("reference_video_url reaches the route as referenceVideoUrls", () => {
  it("generate_image", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-gen" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const result = await callTool(server, "generate_image", { prompt: "a dancer in the clip's motion", model: "nano-banana-3", reference_video_url: CLIP })
    expect(result.isError).toBeUndefined()
    expect(received.body).toMatchObject({ provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
  })

  for (const name of ["image_to_image", "modify_image"]) {
    it(name, async () => {
      const { fastify, received } = stubRoute("POST", "/v1/image-to-image", { jobId: "j-i2i" })
      const server = buildServer()
      registerVerbs({ server, session: executeSession(), fastify })
      const result = await callTool(server, name, { image_url: "https://cdn.nodaro.ai/uploads/source.png", prompt: "the pose of the clip", model: "nano-banana-3", reference_video_url: CLIP })
      expect(result.isError).toBeUndefined()
      expect(received.body).toMatchObject({ provider: "nano-banana-3", referenceVideoUrls: [CLIP] })
    })
  }

  it("no video sends none", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/generate-image", { jobId: "j-gen" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    await callTool(server, "generate_image", { prompt: "a dancer", model: "nano-banana-3" })
    expect(received.body).not.toHaveProperty("referenceVideoUrls")
  })

  it("the parameter names the models that take a video and points a page link to an upload", async () => {
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify: stubRoute("POST", "/v1/generate-image", { jobId: "x" }).fastify })
    for (const name of ["generate_image", "image_to_image", "modify_image"]) {
      const tool = (await listTools(server)).find((t) => t.name === name)
      const props = (tool?.inputSchema as { properties?: Record<string, { description?: string }> } | undefined)?.properties
      const description = props?.reference_video_url?.description ?? ""
      expect(description, name).toContain("nano-banana-3")
      expect(description, name).toContain("request_video_upload")
    }
  })
})

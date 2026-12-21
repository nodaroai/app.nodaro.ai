/**
 * A withdrawn model (`isModelWithdrawn`, @nodaro/shared/models, decided
 * 2026-12-20) is refused on every install, with its own sentence, at every door
 * a run can come through. The list is empty while nothing is withdrawn, so
 * these tests withdraw one model (Muse Video 2.0 Extend, the one that was) by
 * replacing the list's three readers, and drive each door with it:
 *
 * - the deployment's model deny (`isModelDenied`) and its refusal text;
 * - the Extend Video run route's pre-checks, which `POST /v1/quote` runs too
 *   (its `extend-video` entry is the route's own pricing chain);
 * - a workflow run's payload build;
 * - the MCP `extend_video` tool, which neither lists it nor runs it.
 *
 * The frontend's model menus are held to it in
 * frontend/src/lib/__tests__/surface-availability-withdrawn.test.ts.
 */
import { describe, it, expect, vi } from "vitest"
import Fastify from "fastify"

const withdrawal = vi.hoisted(() => ({
  id: "muse-video-2-extend",
  message: "Muse Video 2.0 extend is not available right now. Choose another Extend Video model.",
}))

vi.mock("@nodaro/shared/models", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@nodaro/shared/models")>()
  const isModelWithdrawn = (id: unknown): boolean => id === withdrawal.id
  return {
    ...actual,
    WITHDRAWN_MODEL_IDS: [withdrawal.id],
    isModelWithdrawn,
    modelWithdrawnMessage: (id: unknown) => (isModelWithdrawn(id) ? withdrawal.message : undefined),
  }
})
vi.mock("../supabase.js", () => ({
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

import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"
import { deniedModelRejectionMessage, isModelDenied, modelNotAvailableError } from "../surface-deny.js"
import { extendVideoPricing } from "../../routes/extend-video.js"
import { QUOTABLE_NODE_TYPES } from "../../ee/routes/node-quote.js"
import { buildPayload } from "../../services/workflow-engine/payload-builder.js"
import { registerVerbs } from "../mcp/tools/verbs.js"
import { buildServer, callTool, executeSession, listTools, stubRoute } from "../mcp/tools/__tests__/_helpers.js"

const SOURCE = "https://cdn.example.com/source.mp4"

describe("a withdrawn model", () => {
  it("is an offered model that is not hidden from the docs: what is withdrawn is the run, not the entry", () => {
    expect(MODEL_CATALOG[withdrawal.id]).toBeDefined()
    expect(MODEL_CATALOG[withdrawal.id]!.docsHidden).toBeUndefined()
  })

  it("is denied on every install, with its own sentence", () => {
    expect(isModelDenied(withdrawal.id)).toBe(true)
    expect(isModelDenied("seedance-2-5-extend")).toBe(false)
    expect(deniedModelRejectionMessage([withdrawal.id])).toBe(withdrawal.message)
    expect(modelNotAvailableError([withdrawal.id])).toMatchObject({ code: "model_not_available", message: withdrawal.message })
  })

  it("beside a model the deployment withholds, both are named: the withdrawn one by its own sentence", () => {
    const text = deniedModelRejectionMessage([withdrawal.id, "some-withheld-model"])
    expect(text.startsWith(withdrawal.message)).toBe(true)
    expect(text).toContain("some-withheld-model")
  })

  it("is refused by the Extend Video route's pre-checks, before anything is priced or held; POST /v1/quote runs the same ones", async () => {
    expect(QUOTABLE_NODE_TYPES["extend-video"]!.pricing).toBe(extendVideoPricing)
    const app = Fastify({ logger: false })
    const reached = vi.fn()
    app.post("/v1/extend-video", { preHandler: [...extendVideoPricing.prechecks] }, async () => {
      reached()
      return { ok: true }
    })
    await app.ready()
    const res = await app.inject({ method: "POST", url: "/v1/extend-video", payload: { provider: withdrawal.id, videoUrl: SOURCE, prompt: "she opens the door", duration: 4 } })
    expect(res.statusCode).toBe(400)
    expect(res.json()).toEqual({ error: { code: "model_not_available", message: withdrawal.message } })
    expect(reached).not.toHaveBeenCalled()
    await app.close()
  })

  it("a workflow run that names it is refused at its payload build, with its own sentence", () => {
    const build = () => buildPayload({ id: "n1", type: "extend-video", data: { provider: withdrawal.id, prompt: "keep going", duration: 4 } }, "job-1", { videoUrl: SOURCE })
    expect(build).toThrow(withdrawal.message)
    try {
      build()
    } catch (err) {
      expect((err as { code?: string }).code).toBe("model_not_available")
    }
  })

  it("the MCP extend_video tool neither lists it nor runs it, and names why", async () => {
    const { fastify, received } = stubRoute("POST", "/v1/extend-video", { jobId: "j-ex" })
    const server = buildServer()
    registerVerbs({ server, session: executeSession(), fastify })
    const tool = (await listTools(server)).find((t) => t.name === "extend_video")!
    const properties = (tool.inputSchema as { properties: Record<string, { enum?: string[] }> }).properties
    expect(properties.model!.enum).not.toContain(withdrawal.id)
    expect(properties.model!.enum).toContain("seedance-2-5-extend")
    const result = await callTool(server, "extend_video", { prompt: "the car drives off", model: withdrawal.id, video_url: SOURCE, duration: 4 })
    expect(result.isError).toBe(true)
    expect((result.content[0] as { text: string }).text).toContain(withdrawal.message)
    expect(received.body).toBeUndefined()
  })
})

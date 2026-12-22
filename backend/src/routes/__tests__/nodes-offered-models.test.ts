// @test-units-by-name reads only the node types it names (generate-video, text-to-video, image-to-video, generate-video-pro, web-scrape)
/**
 * GET /v1/nodes names only the models this deployment offers. A model the
 * admin switched off (`model_pricing.is_enabled = false`) leaves every list a
 * descriptor carries: its providers, its per-model maps and the choices of its
 * select fields, as it leaves `GET /v1/models`. The SDK's `nodes.list()`, the
 * CLI and agents read these lists to pick a model, and a run on a switched-off
 * model is refused. Turning the switch back on brings the model back.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import Fastify, { type FastifyInstance } from "fastify"

vi.mock("@/lib/pricing/charged-prices.js", () => ({
  loadChargedPrices: async () => ({ credits: () => undefined, rate: () => undefined }),
}))

import { nodesRoutes } from "../nodes.js"
import { NODE_REGISTRY, type NodeDescriptor } from "../../lib/node-registry.js"
import { __resetModelSwitchForTests } from "../../lib/model-switch.js"
import { isRouteOnlyModel } from "@nodaro/render-rules"

const OFF = "runway-kie"

let app: FastifyInstance

beforeEach(async () => {
  __resetModelSwitchForTests([])
  app = Fastify({ logger: false })
  await app.register(async (instance) => nodesRoutes(instance))
  await app.ready()
})

afterEach(async () => {
  __resetModelSwitchForTests()
  await app.close()
})

async function listed(type: string): Promise<NodeDescriptor | undefined> {
  const body = (await app.inject({ method: "GET", url: "/v1/nodes" })).json() as { data: NodeDescriptor[] }
  return body.data.find((n) => n.type === type)
}

function providerOptions(desc: NodeDescriptor | undefined): string[] | undefined {
  return desc?.inputSchema?.fields.find((f) => f.key === "provider")?.options
}

describe("GET /v1/nodes — the models a node offers", () => {
  it("names the model while it is switched on", async () => {
    const desc = await listed("generate-video")
    expect(desc?.providers).toContain(OFF)
    expect(providerOptions(desc)).toContain(OFF)
  })

  it("leaves a switched-off model out of the providers and the provider choices, on the list and the detail", async () => {
    __resetModelSwitchForTests([OFF])
    for (const type of ["generate-video", "text-to-video", "image-to-video"]) {
      const desc = await listed(type)
      expect(desc?.providers).not.toContain(OFF)
      expect(providerOptions(desc)).not.toContain(OFF)
      // Every other model stays, in its order, but those served only by a route: no route
      // serves them here, so they are withheld whatever is switched off.
      const registered = NODE_REGISTRY.find((n) => n.type === type)!.providers!
      expect(desc?.providers).toEqual(registered.filter((p) => p !== OFF && !isRouteOnlyModel(p)))
    }
    const detail = (await app.inject({ method: "GET", url: "/v1/nodes/generate-video" })).json() as { data: NodeDescriptor }
    expect(detail.data.providers).not.toContain(OFF)
    expect(providerOptions(detail.data)).not.toContain(OFF)
  })

  it("leaves it out of the per-model maps, and keeps the other models' entries", async () => {
    // Generate Video Pro serves a resolution map per model.
    const withMaps = NODE_REGISTRY.find((n) => n.type === "generate-video-pro")!
    const [first, ...rest] = Object.keys(withMaps.providerResolutions ?? {})
    expect(rest.length).toBeGreaterThan(0)
    __resetModelSwitchForTests([first!])
    const desc = await listed("generate-video-pro")
    expect(desc?.providers ?? []).not.toContain(first)
    expect(Object.keys(desc?.providerResolutions ?? {})).toEqual(rest)
  })

  it("leaves a descriptor that names no switched-off model as the registry has it", async () => {
    __resetModelSwitchForTests([OFF])
    const desc = await listed("web-scrape")
    expect(desc).toEqual(expect.objectContaining({ type: "web-scrape" }))
    expect(desc?.providers).toEqual(NODE_REGISTRY.find((n) => n.type === "web-scrape")?.providers)
  })

  it("keeps the model in the registry, so turning the switch back on brings it back", async () => {
    __resetModelSwitchForTests([OFF])
    expect((await listed("generate-video"))?.providers).not.toContain(OFF)
    expect(NODE_REGISTRY.find((n) => n.type === "generate-video")?.providers).toContain(OFF)
    __resetModelSwitchForTests([])
    expect((await listed("generate-video"))?.providers).toContain(OFF)
  })
})

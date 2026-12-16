/**
 * The prompt parts route of the engine package is asked about an engine only
 * when the package knows it (`loadedPackageKnowsEngine`,
 * lib/cast-swap-engines.ts): THE funnel every caller goes through (the admin
 * prompt parts, masking, steps and motion checks, the trend editor's engine
 * prompt, a trend's publish check). A package drops an engine it does not know
 * and answers for its default engine (Nodaro Prism), so such a request is never
 * sent: the caller is answered 503 `engine_unavailable`, naming the engine.
 * Nodaro Prism and Nodaro Pulse are asked exactly as before, whatever the
 * package declares.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"

const h = vi.hoisted(() => ({ asked: [] as Record<string, unknown>[] }))

vi.mock("../trends/run-helpers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../trends/run-helpers.js")>()),
  engineRequest: async (_app: unknown, _req: unknown, _url: string, payload: Record<string, unknown>) => {
    h.asked.push(payload)
    return { statusCode: 200, body: JSON.stringify({ data: { set: "precise", parts: [], assembled: "", length: 0, max: 2000, problems: [] } }) }
  },
}))

const { askPromptParts, requestPromptParts } = await import("../cast-swap-prompt-parts.js")
const { _resetPluginSupportsForTests, setPluginSupports } = await import("../../../lib/private-plugins/supports-registry.js")

const BASE = { roleKinds: ["person"], fixedReferences: true, fullQuality: true, resolutions: ["720p"], trendRun: true, promptParts: true }
const TODAY = { ...BASE, engines: ["nodaro-prism", "nodaro-pulse", "seedance-2-5", "kling-4"] }
const WITH_WAVE = { ...BASE, engines: [...TODAY.engines, "nodaro-wave", "happywan"] }
const body = (engine: string) => ({ engine, hasAudio: true, roles: [] }) as never

const app = {} as FastifyInstance
const req = { log: { warn: () => undefined } } as unknown as FastifyRequest

function fakeReply() {
  const sent: { status?: number; body?: unknown } = {}
  const reply = {
    status(code: number) {
      sent.status = code
      return reply
    },
    send(payload: unknown) {
      sent.body = payload
      return reply
    },
  }
  return { reply: reply as unknown as FastifyReply, sent }
}

beforeEach(() => {
  h.asked = []
  _resetPluginSupportsForTests()
})
afterEach(() => _resetPluginSupportsForTests())

describe("requestPromptParts: an engine the package does not know is never sent", () => {
  it("Nodaro Wave on a package without it: not asked, a failure that names the engine", async () => {
    setPluginSupports({ castSwap: TODAY } as never)
    const asked = await requestPromptParts(app, req, body("happywan"))
    expect(asked).toEqual({ ok: false, failure: { kind: "unknown-engine", engine: "nodaro-wave" } })
    expect(h.asked).toEqual([])
  })

  it("askPromptParts answers it 503 engine_unavailable, in the admin routes' own sentence", async () => {
    setPluginSupports({ castSwap: TODAY } as never)
    const { reply, sent } = fakeReply()
    expect(await askPromptParts(app, req, reply, body("happywan"))).toBeNull()
    expect(sent).toEqual({ status: 503, body: { error: { code: "engine_unavailable", message: "The engine package here does not run Nodaro Wave yet." } } })
    expect(h.asked).toEqual([])
  })

  it("Nodaro Wave on a package that declares it: asked, with its internal id", async () => {
    setPluginSupports({ castSwap: WITH_WAVE } as never)
    const asked = await requestPromptParts(app, req, body("happywan"))
    expect(asked.ok).toBe(true)
    expect(h.asked.map((p) => p.engine)).toEqual(["happywan"])
  })

  it.each([["a package that lists no engines", BASE], ["today's", TODAY]])("Nodaro Prism and Nodaro Pulse, %s: asked exactly as before", async (_name, castSwap) => {
    setPluginSupports({ castSwap } as never)
    for (const engine of ["seedance-2-5", "kling-4"]) expect((await requestPromptParts(app, req, body(engine))).ok, engine).toBe(true)
    expect(h.asked.map((p) => p.engine)).toEqual(["seedance-2-5", "kling-4"])
  })
})

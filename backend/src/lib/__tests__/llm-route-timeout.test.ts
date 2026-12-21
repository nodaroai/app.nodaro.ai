// @test-watches backend/src/routes/**/*.ts backend/src/ee/routes/**/*.ts backend/src/nodes/**/*.ts
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import Fastify from "fastify"
import { describe, expect, it, vi } from "vitest"
import {
  LLM_ROUTE_REQUEST_TIMEOUT_MS,
  ROUTE_AFTER_WORK_MS,
  ROUTE_SOCKET_MARGIN_MS,
  RouteDeadlineError,
  extendSocketTimeout,
  holdRouteForWork,
  routeBudgetMs,
} from "../llm-route-timeout.js"
import { LOOPBACK_RESPONSE_TIMEOUT_MS } from "../../services/workflow-engine/loopback-fetch.js"
import * as timeoutModule from "../llm-route-timeout.js"
import * as longCallModule from "../long-call-budget.js"
import { callerStopped } from "../llm/stream-abort.js"
import { PROXY_ANSWER_DEADLINE_MS, ROUTE_MEASURE_DEADLINE_MS } from "../pre-charge-probe-bounds.js"

describe("extendSocketTimeout", () => {
  it("sets the idle timeout on the connection's socket", () => {
    const socket = { setTimeout: vi.fn() }
    extendSocketTimeout({ raw: { socket } }, { raw: { socket } }, 600_000)
    expect(socket.setTimeout).toHaveBeenCalledOnce()
    expect(socket.setTimeout).toHaveBeenCalledWith(600_000)
  })

  it("leaves a request with no real socket alone", () => {
    expect(() => extendSocketTimeout({ raw: {} }, { raw: {} }, 600_000)).not.toThrow()
    expect(() => extendSocketTimeout({ raw: { socket: {} } }, { raw: null }, 1)).not.toThrow()
  })

  it("a route using it answers an in-process app.inject request (a plugin worker's call)", async () => {
    // The path that failed: light-my-request's reply has a setTimeout that
    // throws without a callback, and its request has none at all.
    const app = Fastify({ logger: false })
    app.post("/t", async (req, reply) => {
      extendSocketTimeout(req, reply, 600_000)
      return { ok: true }
    })
    const res = await app.inject({ method: "POST", url: "/t", payload: {} })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    await app.close()
  })

  it("a route using it sets the timeout on a real HTTP request's socket", async () => {
    const app = Fastify({ logger: false })
    let timeout: number | undefined
    app.get("/t", async (req, reply) => {
      extendSocketTimeout(req, reply, 600_000)
      timeout = req.raw.socket.timeout
      return { ok: true }
    })
    const address = await app.listen({ port: 0, host: "127.0.0.1" })
    const res = await fetch(`${address}/t`)
    expect(res.status).toBe(200)
    expect(timeout).toBe(600_000)
    await app.close()
  })
})

/** Every .ts file under `dir`, tests left out. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path)
    return path.endsWith(".ts") ? [path] : []
  })
}

describe("routes set socket timeouts only through extendSocketTimeout", () => {
  it("no route (node units included) calls req.raw.setTimeout / reply.raw.setTimeout directly", () => {
    const root = join(import.meta.dirname, "..", "..")
    const offenders = [join(root, "routes"), join(root, "ee", "routes"), join(root, "nodes")]
      .flatMap(sources)
      .filter((file) => /\b(req|reply)\.raw\.setTimeout\(/.test(readFileSync(file, "utf8")))
    expect(offenders).toEqual([])
  })
})

describe("holdRouteForWork", () => {
  function socketDouble() {
    const socket = { setTimeout: vi.fn() }
    return { socket, req: { raw: { socket } }, reply: (elapsedTime = 0) => ({ raw: { socket }, elapsedTime }) }
  }

  it("defaults to the one bound a proxy in front of the server sets (about 100 s, less a margin)", () => {
    expect(PROXY_ANSWER_DEADLINE_MS).toBe(90_000)
    expect(ROUTE_MEASURE_DEADLINE_MS).toBe(PROXY_ANSWER_DEADLINE_MS)
    const { req, reply } = socketDouble()
    expect(holdRouteForWork(req, reply()).totalMs).toBe(PROXY_ANSWER_DEADLINE_MS)
  })

  it("an outside caller gets SYNC_ROUTE_DEADLINE_MS; the server's own call (internal secret) the long-call budget", () => {
    expect(routeBudgetMs({ raw: {} })).toBe(PROXY_ANSWER_DEADLINE_MS)
    expect(routeBudgetMs({ raw: {}, isInternalCall: false })).toBe(PROXY_ANSWER_DEADLINE_MS)
    expect(routeBudgetMs({ raw: {}, isInternalCall: true })).toBe(LLM_ROUTE_REQUEST_TIMEOUT_MS)
    // The workflow engine's loopback reads past the route's whole answer.
    expect(LLM_ROUTE_REQUEST_TIMEOUT_MS).toBeLessThan(LOOPBACK_RESPONSE_TIMEOUT_MS)
    const { socket, reply } = socketDouble()
    const budget = holdRouteForWork({ raw: { socket }, isInternalCall: true }, reply())
    expect(budget.totalMs).toBe(LLM_ROUTE_REQUEST_TIMEOUT_MS)
    expect(socket.setTimeout).toHaveBeenCalledWith(budget.socketMs)
  })

  it("derives the work's limit and a socket budget that always outlasts it", () => {
    const { socket, req, reply } = socketDouble()
    const budget = holdRouteForWork(req, reply(), { totalMs: 90_000 })
    expect(budget.workMs).toBe(90_000 - ROUTE_AFTER_WORK_MS)
    expect(ROUTE_AFTER_WORK_MS).toBeGreaterThan(0)
    expect(ROUTE_SOCKET_MARGIN_MS).toBeGreaterThan(0)
    expect(budget.socketMs).toBe(budget.workMs + ROUTE_AFTER_WORK_MS + ROUTE_SOCKET_MARGIN_MS)
    expect(socket.setTimeout).toHaveBeenCalledWith(budget.socketMs)
  })

  it("counts from the request's arrival: time already spent (a wait for a slot) comes off the work", () => {
    const { req, reply } = socketDouble()
    const budget = holdRouteForWork(req, reply(30_000), { totalMs: 90_000 })
    expect(budget.workMs).toBe(60_000 - ROUTE_AFTER_WORK_MS)
    const late = holdRouteForWork(req, reply(200_000), { totalMs: 90_000 })
    expect(late.workMs).toBe(0)
    expect(late.socketMs).toBe(ROUTE_AFTER_WORK_MS + ROUTE_SOCKET_MARGIN_MS)
  })

  it("stops the work when its time runs out, as a deadline (never billed as a caller's stop)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    try {
      const { req, reply } = socketDouble()
      const budget = holdRouteForWork(req, reply(), { totalMs: 20_000 })
      const work = budget.within(() => new Promise((_, reject) => {
        budget.signal.addEventListener("abort", () => reject(budget.signal.reason), { once: true })
      }))
      const outcome = work.catch((err: unknown) => err)
      await vi.advanceTimersByTimeAsync(budget.workMs - 1)
      expect(budget.signal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      const err = await outcome
      expect(err).toBeInstanceOf(RouteDeadlineError)
      expect((err as RouteDeadlineError).code).toBe("llm_timeout")
      expect((err as RouteDeadlineError).statusCode).toBe(504)
      expect((err as Error).message).toMatch(/within 20 seconds/)
      expect((budget.signal.reason as Error).name).toBe("TimeoutError")
      // The stream lanes bill a stop only when it is the caller's (lib/llm/stream-abort.ts).
      expect(callerStopped(budget.signal)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it("arms no timer until the work starts, and passes a failure before the deadline through as it is", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] })
    try {
      const { req, reply } = socketDouble()
      const budget = holdRouteForWork(req, reply(), { totalMs: 20_000 })
      expect(vi.getTimerCount()).toBe(0)
      const boom = new Error("provider said no")
      await expect(budget.within(async () => { throw boom })).rejects.toBe(boom)
      expect(vi.getTimerCount()).toBe(0)
      await expect(budget.within(async () => "ok")).resolves.toBe("ok")
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("a socket budget is never shorter than the work it waits on", () => {
  const root = join(import.meta.dirname, "..", "..")
  const routeFiles = () => [join(root, "routes"), join(root, "ee", "routes"), join(root, "nodes")].flatMap(sources)

  /** The named budgets a route may hold a socket to by hand: every numeric export of the two budget modules. */
  const NAMED: Record<string, number> = Object.fromEntries(
    Object.entries({ ...timeoutModule, ...longCallModule }).filter((e): e is [string, number] => typeof e[1] === "number"),
  )

  /** The value of a budget as written: a named budget, a number, or a product of numbers (`10 * 60 * 1000`); else undefined. */
  function budgetOf(written: string): number | undefined {
    const text = written.trim()
    if (text in NAMED) return NAMED[text]
    if (!/^[\d_]+(\s*\*\s*[\d_]+)*$/.test(text)) return undefined
    return text.split("*").reduce((product, factor) => product * Number(factor.trim().replace(/_/g, "")), 1)
  }

  /** The hand-written socket and request budgets of a source shorter than the long-call budget (or not readable). */
  function shortBudgets(src: string): string[] {
    const sites = [
      ...[...src.matchAll(/extendSocketTimeout\(\s*req,\s*reply,\s*([^)]+)\)/g)].map((m) => ["extendSocketTimeout", m[1]!] as const),
      ...[...src.matchAll(/\brequestTimeout:\s*([^,}]+)/g)].map((m) => ["requestTimeout", m[1]!] as const),
      ...[...src.matchAll(/\b(?:req|reply|request)\.raw\.(?:socket\.)?setTimeout\(\s*([^,)]+)/g)].map((m) => ["raw.setTimeout", m[1]!] as const),
    ]
    return sites
      .filter(([, written]) => {
        const value = budgetOf(written)
        return value === undefined || value < LLM_ROUTE_REQUEST_TIMEOUT_MS
      })
      .map(([site, written]) => `${site}(${written.trim()})`)
  }

  it("the guard reads what a route may write (control)", () => {
    expect(shortBudgets("extendSocketTimeout(req, reply, LLM_ROUTE_REQUEST_TIMEOUT_MS)")).toEqual([])
    expect(shortBudgets("extendSocketTimeout(req, reply, LONG_CALL_BUDGET_MS)")).toEqual([])
    expect(shortBudgets("config: { slowRoute: true, requestTimeout: 600_000 }")).toEqual([])
    expect(shortBudgets("config: { requestTimeout: 10 * 60 * 1000 }")).toEqual([])
    expect(shortBudgets("extendSocketTimeout(req, reply, 60000)")).toEqual(["extendSocketTimeout(60000)"])
    expect(shortBudgets("config: { requestTimeout: 60_000 } as Record<string, unknown>")).toEqual(["requestTimeout(60_000)"])
    expect(shortBudgets("reply.raw.setTimeout(120000)")).toEqual(["raw.setTimeout(120000)"])
    expect(shortBudgets("req.raw.socket.setTimeout(SOME_OTHER_MS)")).toEqual(["raw.setTimeout(SOME_OTHER_MS)"])
  })

  it("a hand-written socket or request budget is the long-call budget (or longer); a shorter one goes through holdRouteForWork", () => {
    const offenders = routeFiles().flatMap((file) => shortBudgets(readFileSync(file, "utf8")).map((site) => `${file}: ${site}`))
    expect(offenders).toEqual([])
  })

  /** Every model call of a source, and the ones run under the route's budget. */
  function modelCalls(src: string): { all: number; budgeted: number; within: number } {
    return {
      all: [...src.matchAll(/\b(?:llmComplete\w*|llmStream\w*|callLLM)\s*\(/g)].length,
      budgeted: [...src.matchAll(/llmStream\(request, \(\) => \{\}, budget\.signal\)/g)].length,
      within: [...src.matchAll(/budget\.within\(/g)].length,
    }
  }

  it("the model-call count reads a second, unbudgeted call (control)", () => {
    const one = "budget.within(() => llmStream(request, () => {}, budget.signal))"
    expect(modelCalls(one)).toEqual({ all: 1, budgeted: 1, within: 1 })
    expect(modelCalls(`${one}\nawait llmComplete(other)`)).toEqual({ all: 2, budgeted: 1, within: 1 })
  })

  it("a route under holdRouteForWork runs EVERY model call under the budget: within, the signal and the lanes' timeoutMs", () => {
    const users = routeFiles().filter((file) => /\bholdRouteForWork\(/.test(readFileSync(file, "utf8")))
    expect(users.map((f) => f.split("/").pop()).sort()).toEqual([
      "after-effects-ai.ts", "lottie-overlay-ai.ts", "motion-graphics-ai.ts", "scene-graph-ai.ts", "three-d-title-ai.ts",
    ])
    for (const file of users) {
      const src = readFileSync(file, "utf8")
      const calls = modelCalls(src)
      expect(calls.all, `${file}: a model call not run as llmStream(request, () => {}, budget.signal)`).toBe(calls.budgeted)
      expect(calls.budgeted, file).toBeGreaterThan(0)
      expect(calls.within, `${file}: a budgeted call outside budget.within`).toBeGreaterThanOrEqual(calls.budgeted)
      expect(src, file).toMatch(/timeoutMs: budget\.workMs/)
      expect(src, file).toMatch(/err instanceof RouteDeadlineError/)
    }
  })
})

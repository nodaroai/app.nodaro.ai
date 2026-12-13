/**
 * The agent's Edit with AI runs, as their route tests drive them: an app with
 * runs on, a tab that runs the run commands, a quote the tab answers, the
 * agent's calls answered as that tab, and the panel's own posts.
 */
import type { PassThrough } from "node:stream"
import { expect } from "vitest"
import { editorAgentRoutes } from "../editor-agent.js"
import { editorAgentInternalRoutes } from "../editor-agent-internal.js"
import { editorAgentInternalRunsRoutes } from "../editor-agent-internal-runs.js"
import { editorAgentRunsRoutes } from "../editor-agent-runs.js"
import type { RunPricing } from "../../lib/editor-agent/run-pricing.js"
import type { RunCharge } from "../../lib/editor-agent/run-wire.js"
import type { RunStore } from "../../lib/editor-agent/run-store.js"
import type { Relay, RelayOutcome, TabReply } from "../../lib/editor-agent/relay.js"
import { ME, buildTestApp, jwt, until, type TestApp } from "./editor-agent-test-app.js"
import { agentInject, pairedTab, type Tab, type Who } from "./editor-agent-agent-kit.js"

/** What a tab that runs Edit with AI for agents names. */
export const RUN_KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "run_quote", "run_start", "run_answer", "run_stop"]

export const PLAN = { steps: ["captions", "pauses", "music"], musicStyle: "calm piano" }

/**
 * The prices the routes' test pricing answers (the server prices every part
 * of a quote, never at the tab's figure): a credit id's charged price, and one
 * model call's ceiling (`LLM_TEST_HOLD` for any length).
 */
export const TEST_PRICES: Readonly<Record<string, number>> = { "elevenlabs-stt": 25, "music-a": 35, "music-b": 55 }
export const LLM_TEST_HOLD = 5
export const TEST_PRICING: RunPricing = {
  creditPrice: async (creditId) => {
    const price = TEST_PRICES[creditId]
    if (price === undefined) throw Object.assign(new Error(`no price for ${creditId}`), { name: "PriceNotConfiguredError" })
    return price
  },
  llmHold: async (model) => ({ credits: LLM_TEST_HOLD, chargeId: `llm-structured:${model}` }),
}

const fixed = (creditId: string) => ({ kind: "fixed", items: [{ creditId, count: 1 }] })
/** The tab's quote of PLAN: listening and the music, which the server prices at 60 in all. */
export const TAB_QUOTE = {
  video: { mediaId: "m_1", name: "talk.mp4", seconds: 95 },
  willDo: [
    { step: "pauses", agent: "cutter" },
    { step: "captions", agent: "captions" },
    { step: "music", agent: "sound" },
  ],
  cannot: [],
  alreadyDone: [],
  parts: [
    { part: "listen", price: fixed("elevenlabs-stt") },
    { part: "music", price: fixed("music-a") },
  ],
}
/** TAB_QUOTE's parts as the server prices and keeps them. */
export const PRICED_PARTS = [
  { part: "listen", credits: 25, estimate: false, price: fixed("elevenlabs-stt") },
  { part: "music", credits: 35, estimate: false, price: fixed("music-a") },
]

export interface RunsApp extends TestApp {
  charges: Array<{ userId: string; sessionId: string; runId: string }>
  /** Each read of the person's balance for a quote (its total). */
  balanceReads: number[]
}

export async function runsApp(
  opts: {
    runsOn?: boolean
    logStream?: PassThrough
    relay?: Relay
    relayOf?: (real: Relay) => Relay
    /** Wraps the run store the agent's run routes use (the panel's routes and the tests read the real one). */
    runsOf?: (real: RunStore) => RunStore
    /** What a run's holds charged, as the server reads it from the run's own usage logs (default: 12 so far, not all settled: nothing given back). */
    charge?: RunCharge | null | ((runId: string) => RunCharge | null)
  } = {},
): Promise<RunsApp> {
  const charges: RunsApp["charges"] = []
  const balanceReads: number[] = []
  const runsOn = opts.runsOn ?? true
  const t = await buildTestApp(async (app, deps) => {
    // `relayOf` wraps the routes' own relay (the one the tab's stream is attached to).
    const relay = opts.relay ?? (opts.relayOf ? opts.relayOf(deps.relay) : deps.relay)
    // The tab's routes read whether runs are on at each request (EDITOR_AGENT_FEATURES), as the kill switch does.
    await app.register(editorAgentRoutes, { store: deps.store, relay: deps.relay, runs: deps.runs })
    await app.register(editorAgentInternalRoutes, { store: deps.store, relay, crew: true, runs: deps.runs, runsOn })
    const runCharge = async (userId: string, sessionId: string, runId: string) => {
      charges.push({ userId, sessionId, runId })
      const charge = typeof opts.charge === "function" ? opts.charge(runId) : opts.charge === undefined ? { credits: 12, settled: false } : opts.charge
      return charge ? { ...charge, version: 0 } : null
    }
    await app.register(editorAgentRunsRoutes, { store: deps.store, runs: deps.runs, runsOn, runCharge })
    await app.register(editorAgentInternalRunsRoutes, {
      store: deps.store,
      relay,
      runs: opts.runsOf ? opts.runsOf(deps.runs) : deps.runs,
      runsOn,
      runCharge,
      balance: async (_userId: string, total: number) => {
        balanceReads.push(total)
        return { available: 500, sufficient: total <= 500 }
      },
      pricing: TEST_PRICING,
    })
  }, opts.logStream ? { logStream: opts.logStream } : {})
  return Object.assign(t, { charges, balanceReads })
}

export const runsUrl = (sid: string) => `/v1/editor-agent/internal/sessions/${sid}/runs`

/** An agent's call answered as the tab with `answer` (the command it got is returned too). */
export async function answeredAs(t: TestApp, tab: Tab, request: Parameters<typeof agentInject>[1], answer: Record<string, unknown>, who: Who = {}) {
  const before = tab.commands.length
  const call = agentInject(t, request, who)
  await until(() => tab.commands.length > before)
  const command = tab.commands.at(-1)!
  const replied = await t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
  expect(replied.statusCode, replied.body).toBe(204)
  return { command, res: await call }
}

/** A quote of `plan` (PLAN), answered by the tab with `quote` (TAB_QUOTE): the agent's answer. */
export async function quoted(t: TestApp, tab: Tab, quote: Record<string, unknown> = TAB_QUOTE, plan: Record<string, unknown> = PLAN, video?: string) {
  const { command, res } = await answeredAs(
    t,
    tab,
    { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "quote", plan, ...(video ? { video } : {}) } },
    { ok: true, result: quote },
  )
  expect(command.kind).toBe("run_quote")
  expect(res.statusCode, res.body).toBe(200)
  return res.json() as { quoteId: string; total: number; limit: { set: boolean; left: number }; withinLimit: boolean } & Record<string, unknown>
}

/** A start of `quoteId`, answered by the tab with `answer` (started). */
export async function started(t: TestApp, tab: Tab, quoteId: string, answer: Record<string, unknown> = { ok: true, result: { started: true } }, plan: Record<string, unknown> = PLAN) {
  return answeredAs(t, tab, { method: "POST", url: runsUrl(tab.sessionId), payload: { action: "start", quoteId, plan } }, answer)
}

/** The person's Allow in the panel: the limit, and the waiting run it starts. */
export function allow(t: TestApp, tab: Pick<Tab, "sessionId" | "panelSecret">, credits: number, runId?: string, headers: Record<string, string> = jwt()) {
  return t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/limit`,
    headers: { ...headers, "x-editor-panel": tab.panelSecret },
    payload: { credits, ...(runId ? { runId } : {}) },
  })
}

/**
 * The routes' real relay, waiting only `waitMs` for the kinds named (the tab is
 * given half of it) while `active`, with every outcome it answered them with: a
 * tab that does not answer meets the relay's own timeout, as it comes in
 * production, without a test waiting the full budget.
 */
export function shortWait(kinds: readonly string[], waitMs = 1_500) {
  const outcomes: RelayOutcome[] = []
  const wait = {
    outcomes,
    active: true,
    relayOf: (real: Relay): Relay => ({
      ...real,
      send: async (record, kind, args, sendOpts) => {
        if (!wait.active || !kinds.includes(kind)) return real.send(record, kind, args, sendOpts)
        const outcome = await real.send(record, kind, args, { ...sendOpts, budgetMs: waitMs })
        outcomes.push(outcome)
        return outcome
      },
    }),
  }
  return wait
}

/** A quote of PLAN the server prices at 80. */
export const TAB_QUOTE_80 = {
  ...TAB_QUOTE,
  parts: [
    { part: "listen", price: fixed("elevenlabs-stt") },
    { part: "music", price: fixed("music-b") },
  ],
}

/** The tab's answer to `command`, posted as the panel posts it (whether or not its call still waits). */
export function answerAsTab(t: TestApp, tab: Pick<Tab, "sessionId" | "panelSecret">, command: { commandId: string }, answer: Record<string, unknown>) {
  return t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/replies`,
    headers: { ...jwt(), "x-editor-panel": tab.panelSecret },
    payload: { commandId: command.commandId, ...answer },
  })
}

/**
 * `value` delivered as the answer to `command`, as it is: what the agent's call gets when the answer that comes
 * back is not one the replies route would send (it always sends a readable one).
 */
export async function deliverUnreadable(t: TestApp, tab: Pick<Tab, "sessionId">, command: { commandId: string }, value: unknown) {
  const pending = await t.otherProcess.takePending(tab.sessionId, command.commandId, ME)
  expect(pending).not.toBeNull()
  return t.otherProcess.deliver(pending!, command.commandId, value as TabReply)
}

/** The panel's report of a run. */
export function report(t: TestApp, tab: Pick<Tab, "sessionId" | "panelSecret">, runId: string, body: Record<string, unknown>, headers: Record<string, string> = jwt()) {
  return t.app.inject({
    method: "POST",
    url: `/v1/editor-agent/sessions/${tab.sessionId}/runs/${runId}`,
    headers: { ...headers, "x-editor-panel": tab.panelSecret },
    payload: body,
  })
}

export async function runsTab(t: TestApp, opts: Parameters<typeof pairedTab>[1] = {}) {
  return pairedTab(t, { commandKinds: RUN_KINDS, ...opts })
}

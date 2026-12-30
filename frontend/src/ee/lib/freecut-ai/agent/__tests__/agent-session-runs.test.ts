import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentApi, ApiResult, HeartbeatAnswer, PanelGrant } from "../agent-api"
import { createAgentSession } from "../agent-session"
import { browserClock } from "../agent-stream"
import type { FramedInit } from "../agent-protocol"
import { createRunPort, type RunControls } from "../run-port"

/**
 * An agent session beside a panel that can carry out agent runs (the page's
 * run port, with the panel's controls registered): what it says, what it
 * learns of runs being offered, and what it never does where they are not.
 */
const LINK = "L".repeat(43)
const SID = `eas_${"a".repeat(32)}`
const PROJECT = "11111111-1111-4111-8111-111111111111"
const CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session"]
const USER = "user-1"
const GRANT: PanelGrant = { sessionId: SID, panelSecret: "P".repeat(43), rejoinToken: "R".repeat(43), clientName: "Example Desktop", agentName: null, grant: "edit", expiresAt: 1, crew: [] }
const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "playback"]
const RUN_KINDS = ["run_quote", "run_start", "run_answer", "run_stop"]
const RUN = "run_0f8fad5b-d9cb-469f-a165-70867728950e"

const base = (extra: Partial<FramedInit> = {}): FramedInit => ({ version: 1, capabilities: CAPS, videos: [], openedVideoUrl: null, cloudProjectId: PROJECT, ...extra }) as FramedInit
const okv = <T,>(value: T): ApiResult<T> => ({ ok: true, value })

function streamFeed() {
  const queue: unknown[] = []
  let wake: (() => void) | null = null
  return {
    push(event: unknown) {
      queue.push(event)
      wake?.()
    },
    open(signal: AbortSignal): AsyncIterable<unknown> {
      return {
        async *[Symbol.asyncIterator]() {
          while (!signal.aborted) {
            if (queue.length) {
              yield queue.shift()
              continue
            }
            await new Promise<void>((resolve) => {
              wake = resolve
              signal.addEventListener("abort", () => resolve())
            })
          }
        },
      }
    },
  }
}

function setup({ controls = true, heartbeat = okv({ state: "connected" }), grant = GRANT }: { controls?: boolean; heartbeat?: ApiResult<HeartbeatAnswer>; grant?: PanelGrant } = {}) {
  const feed = streamFeed()
  const api = {
    pair: vi.fn<AgentApi["pair"]>(async () => okv(grant)),
    rejoin: vi.fn<AgentApi["rejoin"]>(async () => okv(grant)),
    heartbeat: vi.fn<AgentApi["heartbeat"]>(async () => heartbeat),
    reply: vi.fn<AgentApi["reply"]>(async () => okv(null)),
    media: vi.fn<AgentApi["media"]>(async () => okv(null)),
    end: vi.fn<AgentApi["end"]>(async () => okv(null)),
    openStream: vi.fn<AgentApi["openStream"]>((_sid, _secret, signal) => feed.open(signal)),
    runReport: vi.fn<AgentApi["runReport"]>(async () => okv(null)),
    runLimit: vi.fn<AgentApi["runLimit"]>(async () => okv({ limit: { set: true, credits: 10, spent: 0, left: 10 }, starting: true })),
    runLimitLower: vi.fn<AgentApi["runLimitLower"]>(async () => okv({ limit: { set: false, credits: 0, spent: 0, left: 0 } })),
    heldRun: vi.fn<AgentApi["heldRun"]>(async () => okv({ interrupted: null })),
    personRun: vi.fn<AgentApi["personRun"]>(async () => okv(null)),
  }
  const port = createRunPort({ clock: browserClock })
  const panel: RunControls = {
    quote: vi.fn(async () => ({ ok: false as const, code: "quote_unavailable", message: "" })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: "starting" } })),
    answer: vi.fn(() => ({ ok: true as const, value: null })),
    stop: vi.fn(() => ({ ok: true as const, value: null })),
    held: vi.fn(() => RUN),
    stopAgentRuns: vi.fn(),
  }
  if (controls) port.register(panel)
  const link = {
    readTimeline: vi.fn(async () => ({ revision: 1, timeline: {}, recentBatches: [] })),
    applyOps: vi.fn(async () => ({ ok: true, results: [], revision: 2 })),
    playback: vi.fn(),
    undoBatch: vi.fn(async () => ({ undone: true })),
    importFiles: vi.fn(async () => ({})),
    renderFrames: vi.fn(async () => ({})),
  }
  const session = createAgentSession({ api, post: () => undefined, link, clock: browserClock, onChange: () => undefined, runs: port })
  const ping = async (n = 1) => {
    feed.push({ type: "editor_ping", data: { streamId: `st-${n}`, seq: n } })
    await vi.advanceTimersByTimeAsync(0)
  }
  const runRoutes = () => api.runReport.mock.calls.length + api.runLimit.mock.calls.length + api.runLimitLower.mock.calls.length + api.heldRun.mock.calls.length + api.personRun.mock.calls.length
  return { api, feed, port, panel, session, ping, runRoutes }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("an agent session beside a panel that can carry out agent runs", () => {
  it("with no run controls registered, says exactly what it said before runs existed", async () => {
    const s = setup({ controls: false })
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await s.ping()
    expect(s.api.pair.mock.calls[0]![0].commandKinds).toEqual(KINDS)
    expect(s.api.heartbeat.mock.calls[0]![2]).toEqual({ projectId: PROJECT, streamId: "st-1", commandKinds: KINDS, drawsCrew: false })
    expect(s.runRoutes()).toBe(0)
    expect(s.port.server()).not.toBeNull()
  })

  it("lists the run kinds once its controls are registered, and says so soon after they are", async () => {
    const s = setup({ controls: false })
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await s.ping()
    s.port.register(s.panel)
    await vi.advanceTimersByTimeAsync(9_000)
    expect(s.api.heartbeat.mock.calls.at(-1)![2].commandKinds).toEqual([...KINDS, ...RUN_KINDS])
  })

  it("where the server says agent runs are off: stops every agent run, calls no run route, and keeps saying the kinds", async () => {
    const s = setup({ heartbeat: okv({ state: "connected", agentRuns: "off" }) })
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair.mock.calls[0]![0].commandKinds).toEqual([...KINDS, ...RUN_KINDS])
    await s.ping()
    expect(s.port.offered()).toBe("off")
    expect(s.panel.stopAgentRuns).toHaveBeenCalled()
    expect(s.port.liveServer()).toBeNull()
    await s.ping(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.api.heartbeat.mock.calls.at(-1)![2].commandKinds).toEqual([...KINDS, ...RUN_KINDS])
    expect(s.runRoutes()).toBe(0)
    // The session itself goes on as before.
    expect(s.session.view().phase).toBe("connected")
  })

  it("learns runs are on from a heartbeat that listed them and was not told off", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.port.offered()).toBe("unknown")
    await s.ping()
    expect(s.port.offered()).toBe("on")
    expect(s.port.liveServer()?.clientName).toBe("Example Desktop")
    // A fresh pairing holds no run: nothing to tell.
    expect(s.api.heldRun).not.toHaveBeenCalled()
  })

  it("after a rejoin, tells the server once which run this page holds, once runs are known on", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    expect(s.api.heldRun).not.toHaveBeenCalled()
    await s.ping()
    await s.ping(2)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(s.api.heldRun).toHaveBeenCalledTimes(1)
    expect(s.api.heldRun).toHaveBeenCalledWith(SID, GRANT.panelSecret, RUN)
  })

  it("after a rejoin, keeps telling the server which run this page holds until it takes it", async () => {
    const s = setup()
    s.api.heldRun.mockResolvedValueOnce({ ok: false, status: 503, code: "store_unavailable", transient: true }).mockResolvedValueOnce({ ok: false, status: 0, code: "network", transient: true })
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    await s.ping()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.api.heldRun).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.api.heldRun).toHaveBeenCalledTimes(3)
  })

  it("stops every agent run when the stream says runs were turned off", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.feed.push({ type: "editor_agent_runs_off", data: { interrupted: [RUN] } })
    await flush()
    expect(s.panel.stopAgentRuns).toHaveBeenCalledTimes(1)
    expect(s.port.offered()).toBe("off")
  })

  it("stops every agent run when the session ends, and takes its server calls back", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.feed.push({ type: "editor_session_ended", data: { reason: "closed_by_agent", by: "agent" } })
    await flush()
    expect(s.panel.stopAgentRuns).toHaveBeenCalled()
    expect(s.port.server()).toBeNull()
  })

  it("hands the port the session's limit as the rejoin and every heartbeat say it, and keeps the last one through an answer without it", async () => {
    const told = { set: true, credits: 500, spent: 60, left: 440 }
    const s = setup({ grant: { ...GRANT, runLimit: told } })
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    // Told at once (shown once runs are known on).
    expect(s.port.limit()).toEqual(told)
    s.api.heartbeat.mockResolvedValueOnce(okv({ state: "connected", runLimit: { ...told, spent: 100, left: 400 } }))
    await s.ping()
    expect(s.port.offered()).toBe("on")
    expect(s.port.limit()).toEqual({ ...told, spent: 100, left: 400 })
    // A heartbeat that says nothing of it (an older server) leaves it as it was.
    await s.ping(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.port.limit()).toEqual({ ...told, spent: 100, left: 400 })
    // Lowered or cleared from the panel's line, through the session's own server call.
    await s.port.server()!.lowerLimit(null)
    expect(s.api.runLimitLower).toHaveBeenCalledWith(SID, GRANT.panelSecret, null)
  })

  it("shows no limit once runs are off, nor after the session ends", async () => {
    const s = setup({ grant: { ...GRANT, runLimit: { set: true, credits: 500, spent: 0, left: 500 } } })
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.port.limit()).not.toBeNull()
    s.api.heartbeat.mockResolvedValueOnce(okv({ state: "connected", agentRuns: "off" }))
    await s.ping()
    expect(s.port.limit()).toBeNull()
    s.feed.push({ type: "editor_session_ended", data: { reason: "closed_by_agent", by: "agent" } })
    await flush()
    expect(s.port.limit()).toBeNull()
  })

  it("names an agent run's job requests with the panel and the run, and nothing else", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.port.server()!.jobHeaders(RUN)).toEqual({ "X-Editor-Panel": GRANT.panelSecret, "X-Editor-Run": `${SID}/${RUN}` })
  })
})

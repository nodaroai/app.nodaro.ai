import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentApi, ApiResult, PanelGrant } from "../agent-api"
import { createAgentSession } from "../agent-session"
import { browserClock } from "../agent-stream"
import { NODARO_AGENT_EXPORT_CANCEL, NODARO_AGENT_EXPORT_QUERY, type FramedInit } from "../agent-protocol"
import { createRunPort, type RunControls } from "../run-port"
import { EXP, exportFlowHarness } from "./export-harness"

/**
 * An agent session beside a page that runs agent exports: the kinds it says,
 * the export flow handed the session's server calls, the held export told
 * after a rejoin (once), and the session's end cancelling a started export.
 */
const LINK = "L".repeat(43)
const SID = `eas_${"a".repeat(32)}`
const PROJECT = "11111111-1111-4111-8111-111111111111"
const CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "agent-export"]
const USER = "user-1"
const GRANT: PanelGrant = { sessionId: SID, panelSecret: "P".repeat(43), rejoinToken: "R".repeat(43), clientName: "Example Desktop", agentName: null, grant: "edit", expiresAt: 1, crew: [] }
const KINDS = ["timeline", "apply", "undo", "add_media", "frames", "show", "playback"]
const RUN_KINDS = ["run_quote", "run_start", "run_answer", "run_stop"]
const EXPORT_KINDS = ["export_start", "export_cancel"]

const base = (extra: Partial<FramedInit> = {}): FramedInit => ({ version: 1, capabilities: CAPS, videos: [], openedVideoUrl: null, cloudProjectId: PROJECT, pageAbilities: ["agent-export"], ...extra }) as FramedInit
const okv = <T,>(value: T): ApiResult<T> => ({ ok: true, value })

function setup({ controls = false } = {}) {
  const api = {
    pair: vi.fn<AgentApi["pair"]>(async () => okv(GRANT)),
    rejoin: vi.fn<AgentApi["rejoin"]>(async () => okv(GRANT)),
    heartbeat: vi.fn<AgentApi["heartbeat"]>(async () => okv({ state: "connected" })),
    reply: vi.fn<AgentApi["reply"]>(async () => okv(null)),
    media: vi.fn<AgentApi["media"]>(async () => okv(null)),
    end: vi.fn<AgentApi["end"]>(async () => okv(null)),
    openStream: vi.fn<AgentApi["openStream"]>((_sid, _secret, signal) => ({
      async *[Symbol.asyncIterator]() {
        yield { type: "editor_ping", data: { streamId: "st-1", seq: 1 } }
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))
      },
    })),
    runReport: vi.fn<AgentApi["runReport"]>(async () => okv(null)),
    runLimit: vi.fn<AgentApi["runLimit"]>(),
    runLimitLower: vi.fn<AgentApi["runLimitLower"]>(),
    heldRun: vi.fn<AgentApi["heldRun"]>(async () => okv({ interrupted: null })),
    personRun: vi.fn<AgentApi["personRun"]>(async () => okv(null)),
    exportReport: vi.fn<NonNullable<AgentApi["exportReport"]>>(async () => okv(null)),
    exportAllow: vi.fn<NonNullable<AgentApi["exportAllow"]>>(async () => okv({ state: "starting" })),
    heldExport: vi.fn<NonNullable<AgentApi["heldExport"]>>(async () => okv({ interrupted: null })),
  }
  const port = createRunPort({ clock: browserClock })
  if (controls) {
    const panel: RunControls = { quote: vi.fn(), start: vi.fn(), answer: vi.fn(), stop: vi.fn(), held: vi.fn(() => null), stopAgentRuns: vi.fn() }
    port.register(panel)
  }
  const ex = exportFlowHarness({ runs: port })
  // The session puts its own server calls on the flow.
  ex.flow.setServer(null)
  const link = { readTimeline: vi.fn(), applyOps: vi.fn(), undoBatch: vi.fn(), playback: vi.fn(), importFiles: vi.fn(), renderFrames: vi.fn() }
  const session = createAgentSession({ api, post: () => undefined, link, clock: browserClock, onChange: () => undefined, runs: port, exports: ex.flow })
  return { api, port, session, ...ex }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("an agent session beside a page that runs agent exports", () => {
  it("lists the export kinds when pairing and in every heartbeat", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair.mock.calls[0]![0].commandKinds).toEqual([...KINDS, ...EXPORT_KINDS])
    await flush()
    expect(s.api.heartbeat.mock.calls[0]![2].commandKinds).toEqual([...KINDS, ...EXPORT_KINDS])
  })

  it("with run controls too, lists both and still learns runs are on from a heartbeat", async () => {
    const s = setup({ controls: true })
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await flush()
    expect(s.api.heartbeat.mock.calls[0]![2].commandKinds).toEqual([...KINDS, ...RUN_KINDS, ...EXPORT_KINDS])
    expect(s.port.offered()).toBe("on")
  })

  it("after a rejoin tells the server the export it holds (none after a reload), once; never after a pairing", async () => {
    const paired = setup()
    paired.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(paired.api.heldExport).not.toHaveBeenCalled()

    const rejoined = setup()
    rejoined.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(rejoined.api.heldExport.mock.calls).toEqual([[SID, GRANT.panelSecret, null]])
  })

  it("a panel that rejoined takes over the export the page still runs, and tells the server it holds it", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await vi.waitFor(() => expect(s.posted.map((p) => p.type)).toContain(NODARO_AGENT_EXPORT_QUERY))
    s.page({ exportId: EXP, state: "uploading", progress: 0.5 })
    await vi.advanceTimersByTimeAsync(10)
    expect(s.api.heldExport.mock.calls).toEqual([[SID, GRANT.panelSecret, EXP]])
    expect(s.flow.held()).toBe(EXP)
    await vi.advanceTimersByTimeAsync(10)
    expect(s.api.exportReport).toHaveBeenCalledWith(SID, GRANT.panelSecret, EXP, { seq: 1, state: "uploading", progress: 0.5 })
  })

  it("a page that does not run agent exports is not asked after a rejoin", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) }, pageAbilities: [] }), USER)
    await vi.advanceTimersByTimeAsync(10)
    expect(s.posted.map((p) => p.type)).not.toContain(NODARO_AGENT_EXPORT_QUERY)
    expect(s.api.heldExport.mock.calls).toEqual([[SID, GRANT.panelSecret, null]])
  })

  it("a heartbeat saying exports are off cancels the export started on the page", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await vi.advanceTimersByTimeAsync(10)
    expect(s.session.view().phase).toBe("connected")
    const started = s.flow.start({ exportId: EXP, expectRevision: 1, size: "720", quality: "high", awaitingPerson: false }, 5_000)
    s.page({ exportId: EXP, state: "rendering" })
    expect(await started).toMatchObject({ ok: true })
    s.api.heartbeat.mockResolvedValue(okv({ state: "paired", agentExport: "off" as const }))
    await vi.advanceTimersByTimeAsync(11_000)
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    expect(s.flow.held()).toBeNull()
  })

  it("hands the flow the session's own server calls, and its end cancels a started export on the page", async () => {
    vi.useRealTimers()
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await vi.waitFor(() => expect(s.session.view().phase).toBe("connected"))
    const started = s.flow.start({ exportId: EXP, expectRevision: 1, size: "720", quality: "high", awaitingPerson: false }, 5_000)
    s.page({ exportId: EXP, state: "rendering" })
    expect(await started).toMatchObject({ ok: true })
    await vi.waitFor(() => expect(s.api.exportReport).toHaveBeenCalledWith(SID, GRANT.panelSecret, EXP, { seq: 1, state: "rendering" }))
    s.session.disconnect()
    expect(s.posted.at(-1)).toEqual({ type: NODARO_AGENT_EXPORT_CANCEL, payload: { exportId: EXP } })
    expect(s.flow.held()).toBeNull()
  })
})

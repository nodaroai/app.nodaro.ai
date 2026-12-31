import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentApi, ApiResult, PanelGrant } from "../agent-api"
import { createAgentSession, type AgentSessionView } from "../agent-session"
import { browserClock } from "../agent-stream"
import type { FramedInit } from "../agent-protocol"

/**
 * One agent session as the framed panel holds it: pairing and rejoining from
 * INIT, the credential handed to the page, the project followed, and the
 * session ended only by the person, the agent or the server, never by the
 * panel going away.
 */
const LINK = "L".repeat(43)
const SID = `eas_${"a".repeat(32)}`
const PROJECT_X = "11111111-1111-4111-8111-111111111111"
const PROJECT_Y = "22222222-2222-4222-8222-222222222222"
const CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session"]
const USER = "user-1"
const GRANT: PanelGrant = { sessionId: SID, panelSecret: "P".repeat(43), rejoinToken: "R".repeat(43), clientName: "Example Desktop", agentName: "cutter", grant: "edit", expiresAt: 1, crew: [] }
/** What this panel says of itself: the kinds it runs (a show among them), and whether its view draws the crew (no stage here: no). */
const SAYS = { commandKinds: ["timeline", "apply", "undo", "add_media", "frames", "show", "playback"], drawsCrew: false }

const base = (extra: Partial<FramedInit> = {}): FramedInit => ({ version: 1, capabilities: CAPS, videos: [], openedVideoUrl: null, ...extra }) as FramedInit
const okv = <T,>(value: T): ApiResult<T> => ({ ok: true, value })
const refused = (status: number, code: string, extra: Record<string, unknown> = {}) => ({ ok: false as const, status, code, transient: [429, 503, 0].includes(status), ...extra })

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

function setup() {
  const feed = streamFeed()
  const api = {
    pair: vi.fn<AgentApi["pair"]>(async () => okv(GRANT)),
    rejoin: vi.fn<AgentApi["rejoin"]>(async () => okv({ ...GRANT, rejoinToken: "N".repeat(43) })),
    heartbeat: vi.fn<AgentApi["heartbeat"]>(async () => okv({ state: "connected" })),
    reply: vi.fn<AgentApi["reply"]>(async () => okv(null)),
    media: vi.fn<AgentApi["media"]>(async () => okv(null)),
    // As the server answers: the session's own panel secret ends it, whoever is signed in; anything else is not found.
    end: vi.fn<AgentApi["end"]>(async (sessionId, secret) =>
      sessionId === SID && secret === GRANT.panelSecret ? okv(null) : refused(404, "session_not_found"),
    ),
    openStream: vi.fn<AgentApi["openStream"]>((_sid, _secret, signal) => feed.open(signal)),
    // The run routes: a panel with no run port never calls them.
    runReport: vi.fn<AgentApi["runReport"]>(async () => okv(null)),
    runLimit: vi.fn<AgentApi["runLimit"]>(async () => okv({ limit: { set: false, credits: 0, spent: 0, left: 0 }, starting: false })),
    runLimitLower: vi.fn<AgentApi["runLimitLower"]>(async () => okv({ limit: { set: false, credits: 0, spent: 0, left: 0 } })),
    heldRun: vi.fn<AgentApi["heldRun"]>(async () => okv({ interrupted: null })),
    personRun: vi.fn<AgentApi["personRun"]>(async () => okv(null)),
  }
  const posts: Array<{ type: string; payload: Record<string, unknown> }> = []
  const views: AgentSessionView[] = []
  const link = {
    readTimeline: vi.fn(async () => ({ revision: 1, timeline: {}, recentBatches: [] })),
    applyOps: vi.fn(async () => ({ ok: true, results: [], revision: 2 })),
    playback: vi.fn(),
    undoBatch: vi.fn(async () => ({ undone: true })),
    importFiles: vi.fn(async () => ({})),
    renderFrames: vi.fn(async () => ({})),
  }
  const session = createAgentSession({ api, post: (type, payload) => posts.push({ type, payload }), link, clock: browserClock, onChange: (v) => views.push(v) })
  const states = () => posts.filter((p) => p.type === "NODARO_AGENT_STATE").map((p) => p.payload)
  return { api, feed, posts, views, session, link, states }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("pairing", () => {
  it("pairs from the link, hands the page the new credential, then says connected", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledWith({ token: LINK, projectId: PROJECT_X, editorReady: true, ...SAYS })
    expect(s.posts.map((p) => p.type)).toEqual(["NODARO_AGENT_STATE", "NODARO_AGENT_REJOIN", "NODARO_AGENT_STATE"])
    expect(s.posts[0]!.payload).toEqual({ state: "connecting" })
    expect(s.posts[1]!.payload).toEqual({ sessionId: SID, credential: GRANT.rejoinToken })
    expect(s.posts[2]!.payload).toEqual({ state: "connected", clientName: "Example Desktop" })
    expect(s.session.view()).toMatchObject({ phase: "connected", clientName: "Example Desktop", agentName: "cutter", grant: "edit" })
    expect(s.api.openStream).toHaveBeenCalledWith(SID, GRANT.panelSecret, expect.any(AbortSignal))
  })

  it("says with the pairing what the person chose for the version the link named, when the page said it", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X, agentVersionOutcome: "kept_latest" }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledWith({ token: LINK, projectId: PROJECT_X, editorReady: true, ...SAYS, versionOutcome: "kept_latest" })
  })

  it("names the version the page asked about beside the outcome, and sends no version the page did not give", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X, agentVersionOutcome: "restored", agentVersion: 7 }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledWith({ token: LINK, projectId: PROJECT_X, editorReady: true, ...SAYS, versionOutcome: "restored", version: 7 })
  })

  it("says why a restore was refused, beside not_restored only", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X, agentVersionOutcome: "not_restored", agentVersionReason: "storage_full" }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledWith({ token: LINK, projectId: PROJECT_X, editorReady: true, ...SAYS, versionOutcome: "not_restored", versionReason: "storage_full" })
  })

  it("an INIT repeated with the same link before the answer is the same attempt", async () => {
    const s = setup()
    let answer: (value: ApiResult<PanelGrant>) => void = () => undefined
    s.api.pair.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    s.session.update(base({ agentLink: LINK }), USER)
    s.session.update(base({ agentLink: LINK }), USER)
    answer(okv(GRANT))
    await flush()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    expect(s.states().filter((p) => p.state === "connecting")).toHaveLength(1)
  })

  it("waits for the editor to say what it can do, and for the person to be signed in", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, capabilities: [] }), USER)
    s.session.update(base({ agentLink: LINK }), null)
    await flush()
    expect(s.api.pair).not.toHaveBeenCalled()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
  })

  it("an editor that cannot take agent commands is refused without pairing", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, capabilities: ["edit-ops", "timeline-read", "playback", "presence"] }), USER)
    await flush()
    expect(s.api.pair).not.toHaveBeenCalled()
    expect(s.states()).toEqual([{ state: "refused", reason: "editor_too_old" }])
    expect(s.session.view()).toEqual({ phase: "refused", code: "editor_too_old" })
  })

  it("tries again while the store or the network does not answer, and posts only the final refusal", async () => {
    const s = setup()
    s.api.pair
      .mockResolvedValueOnce(refused(503, "store_unavailable"))
      .mockResolvedValueOnce(refused(0, "network"))
      .mockResolvedValueOnce(refused(403, "wrong_account"))
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(s.api.pair).toHaveBeenCalledTimes(3)
    expect(s.states()).toEqual([{ state: "connecting" }, { state: "refused", reason: "wrong_account" }])
  })

  it("the same link opened again after signing in with the account it was made for is a new attempt", async () => {
    const s = setup()
    s.api.pair.mockResolvedValueOnce(refused(403, "wrong_account"))
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    s.session.update(base({ agentLink: LINK }), "user-2")
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(2)
  })

  it("an expired sign-in is tried a few times, then refused with what to do, and never tried again", async () => {
    const s = setup()
    s.api.pair.mockResolvedValue(refused(401, "unauthorized", { transient: true }))
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(s.api.pair).toHaveBeenCalledTimes(3)
    expect(s.states().at(-1)).toEqual({ state: "refused", reason: "signed_out" })
    expect(s.session.view()).toEqual({ phase: "refused", code: "signed_out" })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(s.api.pair).toHaveBeenCalledTimes(3)
  })

  it("a sign-in refused once, then accepted, still pairs", async () => {
    const s = setup()
    s.api.pair.mockResolvedValueOnce(refused(401, "unauthorized", { transient: true }))
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(s.session.view().phase).toBe("connected")
  })

  it("another agent's link while one is connected is refused, and the session stays", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.session.update(base({ agentLink: "M".repeat(43) }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    expect(s.states().at(-1)).toEqual({ state: "refused", reason: "tab_busy" })
    expect(s.session.view().phase).toBe("connected")
  })
})

describe("the project while pairing", () => {
  /** Pairs from the link while the page names `before`, and answers once the page names `after`. */
  async function pairAcross(before: string | null, after: string | null) {
    const s = setup()
    let answer: (value: ApiResult<PanelGrant>) => void = () => undefined
    s.api.pair.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    s.session.update(base({ agentLink: LINK, cloudProjectId: before }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK, cloudProjectId: after }), USER)
    answer(okv(GRANT))
    await flush()
    return s
  }

  it("the page moving to another project while pairing ends the session at once as a project change", async () => {
    const s = await pairAcross(PROJECT_X, PROJECT_Y)
    expect(s.api.pair).toHaveBeenCalledWith(expect.objectContaining({ projectId: PROJECT_X }))
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "project_changed")
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "project_changed" })
    expect(s.session.view()).toEqual({ phase: "ended", reason: "project_changed" })
    // Never connected: no credential for the page, no stream, no heartbeat for the other project.
    expect(s.posts.some((p) => p.type === "NODARO_AGENT_REJOIN")).toBe(false)
    expect(s.api.openStream).not.toHaveBeenCalled()
    expect(s.api.heartbeat).not.toHaveBeenCalled()
  })

  it("the session holds the project it was paired for, though the tab shows a saved version by then", async () => {
    const s = await pairAcross(PROJECT_X, null)
    expect(s.session.view().phase).toBe("connected")
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.api.heartbeat.mock.calls.at(-1)![2]).toMatchObject({ projectId: PROJECT_X })
    // Back on the paired project: commands run again.
    s.session.update(base({ cloudProjectId: PROJECT_X }), USER)
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "timeline", args: {}, budgetMs: 15_000, streamId: "st-1" } })
    await flush()
    expect(s.link.readTimeline).toHaveBeenCalled()
  })

  it("a pairing asked without a project adopts the one the page names by its answer", async () => {
    const s = await pairAcross(null, PROJECT_Y)
    expect(s.session.view().phase).toBe("connected")
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.api.heartbeat.mock.calls.at(-1)![2]).toMatchObject({ projectId: PROJECT_Y })
    expect(s.api.end).not.toHaveBeenCalled()
  })
})

describe("Disconnect holds", () => {
  it("pressed before the person is signed in, it holds once they are", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), null)
    await flush()
    s.session.disconnect()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair).not.toHaveBeenCalled()
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("pressed before the editor said what it can do, it holds once it has", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, capabilities: [] }), USER)
    await flush()
    s.session.disconnect()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.pair).not.toHaveBeenCalled()
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("pressed while connected, the credential the page was handed does not bring the agent back", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    // The server is out of reach, so the session is not ended there yet.
    s.api.end.mockResolvedValue(refused(503, "store_unavailable"))
    s.session.disconnect()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: GRANT.rejoinToken } }), USER)
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    expect(s.api.rejoin).not.toHaveBeenCalled()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("pressed while rejoining, the same session is not rejoined from a later INIT", async () => {
    const s = setup()
    s.api.rejoin.mockImplementationOnce(() => new Promise(() => undefined))
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    s.session.disconnect()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "D".repeat(43) } }), USER)
    await flush()
    expect(s.api.rejoin).toHaveBeenCalledTimes(1)
  })
})

describe("another person signs in", () => {
  it("while connected: the session is ended here and on the server, and neither its link nor its credential is tried for them", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), "user-2")
    await flush()
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "disconnected_in_tab" })
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "disconnect")
    // The end carries the first person's session secret, which ends it on the server whoever is signed in now.
    await expect(s.api.end.mock.results[0]!.value).resolves.toEqual(okv(null))
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: GRANT.rejoinToken }, cloudProjectId: PROJECT_X }), "user-2")
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    expect(s.api.rejoin).not.toHaveBeenCalled()
  })

  it("an end the server refuses (404, as it did when the end was held by the signed-in account): tried once, and never rejoined here", async () => {
    const s = setup()
    s.api.end.mockResolvedValue(refused(404, "session_not_found"))
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT_X }), "user-2")
    await flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.api.end).toHaveBeenCalledTimes(1)
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "disconnect")
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
    // The first person signs back in and the page offers the session's credential: this tab does not take it.
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: GRANT.rejoinToken }, cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.api.rejoin).not.toHaveBeenCalled()
    expect(s.api.openStream).toHaveBeenCalledTimes(1)
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("while pairing: shown as ended at once, and a pairing that lands anyway is ended on the server", async () => {
    const s = setup()
    let answer: (value: ApiResult<PanelGrant>) => void = () => undefined
    s.api.pair.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK }), "user-2")
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "disconnected_in_tab" })
    answer(okv(GRANT))
    await flush()
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "disconnect")
    expect(s.api.openStream).not.toHaveBeenCalled()
    expect(s.api.pair).toHaveBeenCalledTimes(1)
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("while rejoining: the session is not rejoined for them", async () => {
    const s = setup()
    s.api.rejoin.mockImplementationOnce(() => new Promise(() => undefined))
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), USER)
    await flush()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), "user-2")
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "D".repeat(43) } }), "user-2")
    await flush()
    expect(s.api.rejoin).toHaveBeenCalledTimes(1)
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
  })

  it("signed out for a moment, then the same person again, ends nothing; someone else after that does", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    s.session.update(base({ agentLink: LINK }), null)
    s.session.update(base({ agentLink: LINK }), USER)
    await flush()
    // Its own link seen again is not another agent's.
    expect(s.session.view()).toMatchObject({ phase: "connected", notice: null })
    expect(s.states().some((p) => p.reason === "tab_busy")).toBe(false)
    expect(s.api.end).not.toHaveBeenCalled()
    s.session.update(base({ agentLink: LINK }), null)
    s.session.update(base({ agentLink: LINK }), "user-2")
    await flush()
    expect(s.session.view()).toEqual({ phase: "ended", reason: "disconnected_in_tab" })
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "disconnect")
  })
})

describe("rejoining", () => {
  const REJOIN = { sessionId: SID, credential: "C".repeat(43) }

  it("rejoins from INIT and hands the page the new credential", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: REJOIN, cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.api.rejoin).toHaveBeenCalledWith(SID, { rejoinToken: REJOIN.credential, projectId: PROJECT_X, editorReady: true, ...SAYS })
    expect(s.posts.find((p) => p.type === "NODARO_AGENT_REJOIN")?.payload).toEqual({ sessionId: SID, credential: "N".repeat(43) })
    expect(s.session.view().phase).toBe("connected")
  })

  it("a rejoin never says what the person chose for the version: only the pairing does", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: REJOIN, cloudProjectId: PROJECT_X, agentVersionOutcome: "restored" }), USER)
    await flush()
    expect(s.api.rejoin).toHaveBeenCalledWith(SID, { rejoinToken: REJOIN.credential, projectId: PROJECT_X, editorReady: true, ...SAYS })
  })

  it("waits for the page to name its project when the session holds one", async () => {
    const s = setup()
    s.api.rejoin.mockResolvedValueOnce(refused(409, "project_mismatch"))
    s.session.update(base({ agentRejoin: REJOIN, cloudProjectId: null }), USER)
    await flush()
    expect(s.session.view().phase).toBe("connecting")
    expect(s.states()).toEqual([{ state: "connecting" }])
    s.session.update(base({ agentRejoin: REJOIN, cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.api.rejoin).toHaveBeenCalledTimes(2)
    expect(s.api.rejoin.mock.calls[1]![1]).toMatchObject({ projectId: PROJECT_X })
    expect(s.session.view().phase).toBe("connected")
  })

  it("a session that ended while the tab was away is shown as ended", async () => {
    const s = setup()
    s.api.rejoin.mockResolvedValueOnce(refused(410, "session_ended", { reason: "closed_by_agent", by: "agent" }))
    s.session.update(base({ agentRejoin: REJOIN }), USER)
    await flush()
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "closed_by_agent" })
  })
})

describe("while connected", () => {
  async function connected(extra: Partial<FramedInit> = { cloudProjectId: PROJECT_X }) {
    const s = setup()
    s.session.update(base({ agentLink: LINK, ...extra }), USER)
    await flush()
    return s
  }

  it("an INIT without the link (the page cleared it) ends nothing", async () => {
    const s = await connected()
    s.session.update(base({ cloudProjectId: PROJECT_X }), USER)
    await flush()
    expect(s.session.view().phase).toBe("connected")
    expect(s.api.end).not.toHaveBeenCalled()
  })

  it("answers each ping with a heartbeat naming the stream and the held project", async () => {
    const s = await connected()
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.api.heartbeat).toHaveBeenCalledWith(SID, GRANT.panelSecret, { projectId: PROJECT_X, streamId: "st-1", ...SAYS })
  })

  it("a session paired without a project adopts the first one the page names", async () => {
    const s = await connected({ cloudProjectId: null })
    s.session.update(base({ cloudProjectId: PROJECT_X }), USER)
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.api.heartbeat.mock.calls.at(-1)![2]).toMatchObject({ projectId: PROJECT_X })
    expect(s.session.view().phase).toBe("connected")
  })

  it("a saved version on screen keeps the session, keeps naming the held project and refuses commands", async () => {
    const s = await connected()
    s.session.update(base({ cloudProjectId: null }), USER)
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "timeline", args: {}, budgetMs: 15_000, streamId: "st-1" } })
    await flush()
    expect(s.session.view().phase).toBe("connected")
    expect(s.api.heartbeat.mock.calls.at(-1)![2]).toMatchObject({ projectId: PROJECT_X })
    expect(s.api.reply).toHaveBeenCalledWith(
      SID,
      GRANT.panelSecret,
      expect.objectContaining({ commandId: "cmd_1", ok: false, error: expect.objectContaining({ code: "project_not_open" }) }),
      { timeoutMs: expect.any(Number) },
    )
    expect(s.link.readTimeline).not.toHaveBeenCalled()
  })

  it("another project ends the session as a project change", async () => {
    const s = await connected()
    s.session.update(base({ cloudProjectId: PROJECT_Y }), USER)
    await flush()
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "project_changed")
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "project_changed" })
  })

  it("Disconnect ends the session on the server, trying again while it does not answer", async () => {
    const s = await connected()
    s.api.end.mockResolvedValueOnce(refused(503, "store_unavailable"))
    s.session.disconnect()
    await flush()
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "disconnected_in_tab" })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(s.api.end).toHaveBeenCalledTimes(2)
    expect(s.api.end).toHaveBeenCalledWith(SID, GRANT.panelSecret, "disconnect")
  })

  it("the panel going away ends nothing: no end call, no ended", async () => {
    const s = await connected()
    const before = s.posts.length
    s.session.dispose()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(s.api.end).not.toHaveBeenCalled()
    expect(s.posts.length).toBe(before)
  })

  it("the agent closing the session is shown as ended", async () => {
    const s = await connected()
    s.feed.push({ type: "editor_session_ended", data: { reason: "closed_by_agent", by: "agent" } })
    await flush()
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "closed_by_agent" })
    expect(s.api.end).not.toHaveBeenCalled()
  })

  it("a heartbeat the server answers with the session's end ends it here", async () => {
    const s = await connected()
    s.api.heartbeat.mockResolvedValueOnce(refused(410, "session_ended", { reason: "session_expired", by: "system" }))
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.states().at(-1)).toEqual({ state: "ended", reason: "session_expired" })
  })

  it("never hands the panel secret to the page", async () => {
    const s = await connected()
    expect(JSON.stringify(s.posts)).not.toContain(GRANT.panelSecret)
  })
})

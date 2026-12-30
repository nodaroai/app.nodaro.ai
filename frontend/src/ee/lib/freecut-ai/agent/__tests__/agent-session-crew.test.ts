import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createEditorLink, presencePoster } from "../../editor-link"
import { createPresenceBoard, withPresenceLayer, type PresenceBoard } from "../../presence-board"
import { restingCrew } from "../../run/show"
import type { AgentId } from "../../abilities"
import type { AgentApi, ApiResult, PanelGrant } from "../agent-api"
import { createAgentSession, type AgentSessionDeps } from "../agent-session"
import { browserClock } from "../agent-stream"
import { crewDrawnHere } from "../crew-drawn"
import type { FramedInit } from "../agent-protocol"
import { boardFor, HOST, playRun, recorder } from "../../__tests__/presence-script"
import golden from "../../__tests__/fixtures/presence-before-board.json"

/**
 * An agent session's crew in the framed panel: what the panel says of itself
 * on pairing, rejoin and every heartbeat, the crew it draws in the editor
 * through the presence board (resting at its homes, the panel's own resting
 * crew stepping aside meanwhile), and how all of it goes at once when the
 * session ends. A session that declares no crew and sends no show posts
 * exactly what the panel posted without one.
 */
const LINK = "L".repeat(43)
const SID = `eas_${"a".repeat(32)}`
const PROJECT = "11111111-1111-4111-8111-111111111111"
const CAPS = ["edit-ops", "timeline-read", "playback", "presence", "agent-session", "presence-targets", "studio-layout", "agent-deadline"]
const CREW = [
  { agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.audio" as const },
  { agent: "trimmer", name: "Trimmer", color: "#eab308", role: null, home: "lane.video" as const },
]
const GRANT: PanelGrant = { sessionId: SID, panelSecret: "P".repeat(43), rejoinToken: "R".repeat(43), clientName: "Example App", agentName: null, grant: "edit", expiresAt: 1, crew: [] }
const NAMES = Object.fromEntries(["lead", "cutter", "captions", "sound", "broll", "picture", "color", "framer", "director"].map((a) => [a, a])) as Record<AgentId, string>

const okv = <T,>(value: T): ApiResult<T> => ({ ok: true, value })
const base = (extra: Partial<FramedInit> = {}): FramedInit => ({ version: 1, capabilities: CAPS, videos: [], ...extra }) as FramedInit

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

function setup({ grant = GRANT, board, drawsCrew = () => true, notesUnlogged = false }: { grant?: PanelGrant; board?: PresenceBoard; drawsCrew?: AgentSessionDeps["drawsCrew"]; notesUnlogged?: boolean } = {}) {
  const feed = streamFeed()
  const api = {
    pair: vi.fn<AgentApi["pair"]>(async () => okv(grant)),
    rejoin: vi.fn<AgentApi["rejoin"]>(async () => okv(grant)),
    heartbeat: vi.fn<AgentApi["heartbeat"]>(async () => okv({ state: "connected" })),
    reply: vi.fn<AgentApi["reply"]>(async () => okv(null)),
    media: vi.fn<AgentApi["media"]>(async () => okv(null)),
    end: vi.fn<AgentApi["end"]>(async () => okv(null)),
    openStream: vi.fn<AgentApi["openStream"]>((_sid, _secret, signal) => feed.open(signal)),
    // The run routes: a panel with no run port never calls them.
    runReport: vi.fn<AgentApi["runReport"]>(async () => okv(null)),
    runLimit: vi.fn<AgentApi["runLimit"]>(async () => okv({ limit: { set: false, credits: 0, spent: 0, left: 0 }, starting: false })),
    runLimitLower: vi.fn<AgentApi["runLimitLower"]>(async () => okv({ limit: { set: false, credits: 0, spent: 0, left: 0 } })),
    heldRun: vi.fn<AgentApi["heldRun"]>(async () => okv({ interrupted: null })),
    personRun: vi.fn<AgentApi["personRun"]>(async () => okv(null)),
  }
  const editor = recorder()
  const own = board ?? createPresenceBoard(presencePoster(editor.frame, HOST), { notesUnlogged: () => notesUnlogged })
  const agentLink = createEditorLink(editor.frame, HOST)
  agentLink.applyOps = vi.fn(async () => ({ ok: true, results: [], revision: 8 }))
  agentLink.readTimeline = vi.fn(async () => ({ revision: 7, timeline: {}, recentBatches: [] }))
  const deps: AgentSessionDeps = {
    api,
    post: () => undefined,
    link: agentLink,
    clock: browserClock,
    onChange: () => undefined,
    stage: {
      presence: (cursors, highlights, crew) => own.setAgent(cursors, highlights, crew),
      activity: (lines) => {
        agentLink.activity?.(lines)
        own.wroteLines(lines)
      },
    },
    drawsCrew,
    notesShown: () => own.notesShown(),
    outsideName: () => "Outside agent",
  }
  const session = createAgentSession(deps)
  const presences = () => editor.calls().filter(([message]) => (message as { type: string }).type === "NODARO_PRESENCE").map(([message]) => (message as { payload: { cursors: Array<{ id: string }> } }).payload)
  return { api, feed, session, editor, board: own, presences, agentLink }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe("what the panel says of itself", () => {
  it("pairing sends the kinds this tab runs and whether its view draws the crew", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT }), "u1")
    await flush()
    expect(s.api.pair).toHaveBeenCalledWith({ token: LINK, projectId: PROJECT, editorReady: true, commandKinds: ["timeline", "apply", "undo", "add_media", "frames", "show", "playback"], drawsCrew: true })
  })

  it("every heartbeat says them again, as the view is now", async () => {
    let drawn = true
    const s = setup({ drawsCrew: () => drawn })
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT }), "u1")
    await flush()
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    drawn = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.api.heartbeat.mock.calls.map(([, , body]) => body.drawsCrew)).toEqual([true, false])
    expect(s.api.heartbeat.mock.calls.every(([, , body]) => body.commandKinds.includes("show"))).toBe(true)
  })

  it("a changed INIT, the page's layout in it, changes what the next heartbeat says", async () => {
    const s = setup({ drawsCrew: (init) => crewDrawnHere(init ?? { capabilities: [] }) })
    const layout = (panelShown: boolean, editorCrewShown: boolean) => ({ pageLayout: { device: "desktop" as const, panelShown, editorCrewShown } })
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT, ...layout(false, false) }), "u1")
    await flush()
    expect(s.api.pair.mock.calls[0]![0].drawsCrew).toBe(false)
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    s.session.update(base({ cloudProjectId: PROJECT, ...layout(false, true) }), "u1")
    await vi.advanceTimersByTimeAsync(10_000)
    s.session.update(base({ cloudProjectId: PROJECT, ...layout(true, false) }), "u1")
    await vi.advanceTimersByTimeAsync(10_000)
    // The page's word gone again (an INIT without it): the frame's own reading, as before.
    s.session.update(base({ cloudProjectId: PROJECT }), "u1")
    await vi.advanceTimersByTimeAsync(10_000)
    expect(s.api.heartbeat.mock.calls.map(([, , body]) => body.drawsCrew)).toEqual([false, true, true, true])
    expect(s.session.view().phase).toBe("connected")
  })

  it("a change of what is drawn goes out at the earliest moment a heartbeat may, not at the next regular one", async () => {
    const s = setup({ drawsCrew: (init) => crewDrawnHere(init ?? { capabilities: [] }) })
    const layout = (panelShown: boolean) => ({ pageLayout: { device: "desktop" as const, panelShown, editorCrewShown: false } })
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT, ...layout(false) }), "u1")
    await flush()
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    await flush()
    expect(s.api.heartbeat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    s.session.update(base({ cloudProjectId: PROJECT, ...layout(true) }), "u1")
    await vi.advanceTimersByTimeAsync(6_999)
    expect(s.api.heartbeat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(s.api.heartbeat).toHaveBeenCalledTimes(2)
    expect(s.api.heartbeat.mock.calls[1]![2].drawsCrew).toBe(true)
    // The page flipping its layout again and again: one heartbeat at the earliest moment, with the newest word.
    await vi.advanceTimersByTimeAsync(1_000)
    for (const shown of [false, true, false, true, false]) s.session.update(base({ cloudProjectId: PROJECT, ...layout(shown) }), "u1")
    await vi.advanceTimersByTimeAsync(7_000)
    expect(s.api.heartbeat).toHaveBeenCalledTimes(3)
    expect(s.api.heartbeat.mock.calls[2]![2].drawsCrew).toBe(false)
    // An INIT that changes nothing of it asks for none.
    s.session.update(base({ cloudProjectId: PROJECT, ...layout(false) }), "u1")
    await vi.advanceTimersByTimeAsync(8_000)
    expect(s.api.heartbeat).toHaveBeenCalledTimes(3)
  })

  it("a rejoin says them too", async () => {
    const s = setup()
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) }, cloudProjectId: PROJECT }), "u1")
    await flush()
    expect(s.api.rejoin.mock.calls[0]![1]).toMatchObject({ commandKinds: expect.arrayContaining(["show"]), drawsCrew: true })
  })
})

describe("the crew in the editor", () => {
  it("pairing draws the crew resting at its homes, and the view carries its cards", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    expect(s.presences().at(-1)!.cursors).toEqual([
      { id: "agent:researcher", name: "Researcher", color: "#2dd4bf", target: "lane.audio", mood: "waiting" },
      { id: "agent:trimmer", name: "Trimmer", color: "#eab308", target: "lane.video", mood: "waiting" },
    ])
    const view = s.session.view()
    expect(view.phase === "connected" && view.crew.map((card) => [card.name, card.mood])).toEqual([
      ["Researcher", "waiting"],
      ["Trimmer", "waiting"],
    ])
  })

  it("an editor_crew event redraws the crew; the same one again changes nothing", async () => {
    const s = setup()
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    expect(s.presences()).toEqual([])
    s.feed.push({ type: "editor_crew", data: { crew: CREW } })
    await flush()
    expect(s.presences().at(-1)!.cursors.map((c) => c.id)).toEqual(["agent:researcher", "agent:trimmer"])
    const posts = s.presences().length
    s.feed.push({ type: "editor_crew", data: { crew: CREW } })
    await flush()
    expect(s.presences()).toHaveLength(posts)
  })

  it("while a crew is declared the panel's resting crew steps aside, and comes back when the session ends", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    const run = withPresenceLayer(createEditorLink(s.editor.frame, HOST), s.board)
    const resting = restingCrew(NAMES)
    run.presence(resting)
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    expect(s.presences().at(-1)!.cursors.map((c) => c.id)).toEqual(["agent:researcher", "agent:trimmer"])
    s.session.disconnect()
    await flush()
    // Disconnect clears the agent layer at once.
    expect(s.presences().at(-1)!.cursors).toEqual(resting)
  })

  it("a rejoin redraws the crew at its homes and replays no gesture", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    s.session.update(base({ agentRejoin: { sessionId: SID, credential: "C".repeat(43) } }), "u1")
    await flush()
    const cursors = s.presences().at(-1)!.cursors as Array<Record<string, unknown>>
    expect(cursors.map((c) => c.target)).toEqual(["lane.audio", "lane.video"])
    expect(cursors.some((c) => "gesture" in c || "note" in c)).toBe(false)
  })

  it("a show reaches the editor through the board, and its line through the editor's log", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "show", args: { agent: "researcher", at: { itemId: "v2" }, gesture: { kind: "click" }, say: "This take has the best light" }, budgetMs: 4_800, streamId: "st-1" } })
    await flush()
    expect(s.presences().at(-1)!.cursors.find((c) => c.id === "agent:researcher")).toMatchObject({ item: "v2", gesture: { kind: "click" } })
    const lines = s.editor.calls().filter(([message]) => (message as { type: string }).type === "NODARO_ACTIVITY")
    expect(lines.map(([message]) => (message as { payload: unknown }).payload)).toEqual([{ lines: [{ agent: "Researcher", color: "#2dd4bf", text: "This take has the best light" }] }])
    expect(s.api.reply).toHaveBeenCalledWith(SID, GRANT.panelSecret, expect.objectContaining({ commandId: "cmd_1", ok: true, result: { shown: true } }), expect.anything())
  })
})

describe("after the session ends here", () => {
  it("an edit that lands after Disconnect says nothing in the editor's log", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    let land: (value: { ok: boolean; results: unknown[]; revision: number }) => void = () => undefined
    s.agentLink.applyOps = vi.fn(() => new Promise<{ ok: boolean; results: unknown[]; revision: number }>((resolve) => (land = resolve)))
    s.session.update(base({ agentLink: LINK, capabilities: CAPS }), "u1")
    await flush()
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "show", args: { agent: "trimmer", say: "Trimmed the opening", edit: { label: "Trim", ops: [{ op: "remove" }], expectRevision: 7 }, batchId: "b_1" }, budgetMs: 28_000, streamId: "st-1" } })
    await flush()
    expect(s.agentLink.applyOps).toHaveBeenCalled()
    s.session.disconnect()
    await flush()
    const posts = s.editor.calls().length
    land({ ok: true, results: [], revision: 8 })
    await flush()
    expect(s.editor.calls().slice(posts)).toEqual([])
    expect(s.editor.calls().filter(([message]) => (message as { type: string }).type === "NODARO_ACTIVITY")).toEqual([])
  })
})

describe("notes the editor never logs", () => {
  it("an editor that takes notesUnlogged is told so on every post once the crew is drawn, and its notes are drawn at once", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW }, notesUnlogged: true })
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "show", args: { agent: "researcher", at: { itemId: "v2" }, note: "This one" }, budgetMs: 4_800, streamId: "st-1" } })
    await flush()
    const payloads = s.editor.calls().filter(([message]) => (message as { type: string }).type === "NODARO_PRESENCE").map(([message]) => (message as { payload: Record<string, unknown> }).payload)
    expect(payloads.length).toBeGreaterThan(1)
    expect(payloads.every((payload) => payload.notesUnlogged === true)).toBe(true)
    expect((payloads.at(-1)!.cursors as Array<Record<string, unknown>>).find((c) => c.id === "agent:researcher")).toMatchObject({ note: "This one" })
  })

  it("an older editor is never told, and a note waits until a line has been written to its log", async () => {
    const s = setup({ grant: { ...GRANT, crew: CREW } })
    s.session.update(base({ agentLink: LINK }), "u1")
    await flush()
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "show", args: { agent: "researcher", at: { itemId: "v2" }, note: "This one" }, budgetMs: 4_800, streamId: "st-1" } })
    await flush()
    const researcher = () => (s.presences().at(-1)!.cursors as Array<Record<string, unknown>>).find((c) => c.id === "agent:researcher")
    expect(researcher()).toMatchObject({ item: "v2" })
    expect(researcher()).not.toHaveProperty("note")
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_2", kind: "show", args: { agent: "researcher", note: "This one", say: "This take has the best light" }, budgetMs: 4_800, streamId: "st-1" } })
    await flush()
    expect(researcher()).toMatchObject({ note: "This one" })
    expect(s.editor.calls().some(([message]) => "notesUnlogged" in ((message as { payload: object }).payload ?? {}))).toBe(false)
  })
})

describe("a session that declares no crew and sends no show", () => {
  it("posts exactly what the panel posted with no session at all", async () => {
    const before = recorder()
    playRun(createEditorLink(before.frame, HOST))

    const after = recorder()
    const board = boardFor(after.frame)
    const s = setup({ board })
    s.session.update(base({ agentLink: LINK, cloudProjectId: PROJECT }), "u1")
    await flush()
    s.feed.push({ type: "editor_crew", data: { crew: [] } })
    s.feed.push({ type: "editor_ping", data: { streamId: "st-1", seq: 1 } })
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_1", kind: "timeline", args: { withOperations: false }, budgetMs: 10_000, streamId: "st-1" } })
    s.feed.push({ type: "editor_command", data: { commandId: "cmd_2", kind: "apply", args: { label: "Trim", ops: [{ op: "remove" }], expectRevision: 7, batchId: "b_1" }, budgetMs: 25_000, streamId: "st-1" } })
    await flush()
    playRun(withPresenceLayer(createEditorLink(after.frame, HOST), board))
    s.feed.push({ type: "editor_crew", data: { crew: [] } })
    await flush()
    s.session.disconnect()
    await flush()

    expect(s.api.reply).toHaveBeenCalledTimes(2)
    expect(after.calls()).toEqual(before.calls())
    expect(JSON.stringify(after.calls())).toBe(JSON.stringify(before.calls()))
    // And what the panel posted before the board existed.
    expect(JSON.parse(JSON.stringify(after.calls()))).toEqual(golden)
  })
})

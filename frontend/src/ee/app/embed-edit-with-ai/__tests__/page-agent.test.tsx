import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NODARO_AI_PANEL_INIT } from "@nodaro/shared/media"

/**
 * The framed panel with an agent session: nothing of one happens unless the
 * page hands over an agent's link or a rejoin; with one, the panel pairs, hands
 * the page the rejoin credential, shows the connected client with Disconnect,
 * and never ends the session as it goes away. Its secrets stay in memory: never
 * in an address, in storage, in a log or in a message to the page.
 */
const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }))

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: auth.user, loading: false }) }))
vi.mock("@/hooks/use-embed-session-handoff", () => ({ useEmbedSessionHandoff: () => ({ awaitingHandoff: false }) }))
vi.mock("@/lib/edition", async (orig) => ({ ...(await orig<typeof import("@/lib/edition")>()), hasCredits: () => true }))
vi.mock("@/lib/api", async (orig) => ({ ...(await orig<typeof import("@/lib/api")>()), getAuthHeaders: async () => ({ Authorization: "Bearer person-jwt" }) }))
vi.mock("@/ee/components/freecut-ai/ai-edit-panel", () => ({ default: () => <div data-testid="panel" /> }))

import EditWithAiFramePage from "../page"

const HOST = "https://nodaro.ai"
const READY_EDITOR = ["edit-ops", "timeline-read", "playback", "presence"]
const AGENT_EDITOR = [...READY_EDITOR, "agent-session"]
const LINK = "L".repeat(43)
const SECRET = "S".repeat(43)
const REJOIN_TOKEN = "R".repeat(43)
const SID = `eas_${"a".repeat(32)}`
const STREAM_ID = "11111111-1111-4111-8111-111111111111"
/** What this panel says of itself: the kinds it runs, and that its view (a shown frame) draws the crew. */
// The framed page always has an export flow: the export kinds are listed (an old page or editor refuses each start instead).
const SAYS = { commandKinds: ["timeline", "apply", "undo", "add_media", "frames", "show", "playback", "export_start", "export_cancel"], drawsCrew: true }
const CREW = [{ agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.audio" }]
const pairing = { crew: [] as unknown[], clientName: "Example Desktop" }

let parent: { postMessage: ReturnType<typeof vi.fn> }
let fetchMock: ReturnType<typeof vi.fn>
const undo: Array<() => void> = []

function override(key: "parent" | "self", value: unknown) {
  const before = Object.getOwnPropertyDescriptor(window, key)
  Object.defineProperty(window, key, { configurable: true, value })
  undo.push(() => {
    if (before) Object.defineProperty(window, key, before)
  })
}
function deliver(data: unknown) {
  const event = new MessageEvent("message", { data, origin: HOST })
  Object.defineProperty(event, "source", { value: parent })
  act(() => {
    window.dispatchEvent(event)
  })
}
const init = (payload: Record<string, unknown> = {}) => ({ type: NODARO_AI_PANEL_INIT, payload: { version: 1, capabilities: READY_EDITOR, videos: [], openedVideoUrl: null, ...payload } })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const calls = (tail: string) => fetchMock.mock.calls.filter(([url]) => String(url).endsWith(tail))
const agentPosts = () => parent.postMessage.mock.calls.map(([message]) => message as { type: string; payload: Record<string, unknown> }).filter((m) => m.type.startsWith("NODARO_AGENT_"))

beforeEach(() => {
  auth.user = { id: "u1" }
  pairing.crew = []
  pairing.clientName = "Example Desktop"
  parent = { postMessage: vi.fn() }
  override("parent", parent)
  override("self", {})
  fetchMock = vi.fn(async (url: string) => {
    const path = String(url)
    if (path.endsWith("/v1/editor-agent/pair")) {
      return json(200, { sessionId: SID, panelSecret: SECRET, rejoinToken: REJOIN_TOKEN, clientName: pairing.clientName, agentName: "cutter", grant: "edit", expiresAt: Date.now() + 86_400_000, crew: pairing.crew })
    }
    if (path.endsWith(`/v1/editor-agent/sessions/${SID}/rejoin`)) {
      return json(200, { sessionId: SID, panelSecret: SECRET, rejoinToken: "N".repeat(43), clientName: "Example Desktop", agentName: null, grant: "read", expiresAt: Date.now() + 86_400_000 })
    }
    if (path.endsWith("/stream")) {
      const ping = `data: ${JSON.stringify({ type: "editor_ping", data: { streamId: STREAM_ID, seq: 1 } })}\n\n`
      return new Response(new ReadableStream({ start: (controller) => controller.enqueue(new TextEncoder().encode(ping)) }), { status: 200 })
    }
    if (path.endsWith("/heartbeat")) return json(200, { state: "connected" })
    if (path.endsWith("/end")) return new Response(null, { status: 204 })
    return json(404, { error: { code: "not_found", message: "no" } })
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  while (undo.length) undo.pop()!()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("/embed/edit-with-ai with an agent session", () => {
  it("without an agent's link or a rejoin, does nothing of a session", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, cloudProjectId: null }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(screen.getByTestId("panel")).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("editor-agent"))).toEqual([])
    expect(agentPosts()).toEqual([])
    expect(screen.queryByRole("region", { name: "Agent session" })).toBeNull()
  })

  it("pairs from the link, hands the page the new credential, and shows who is connected", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentLink: LINK, cloudProjectId: null }))
    await waitFor(() => expect(screen.getByText("Example Desktop")).toBeTruthy())
    expect(JSON.parse(String(calls("/v1/editor-agent/pair")[0]![1].body))).toEqual({ token: LINK, projectId: null, editorReady: true, ...SAYS })
    expect(agentPosts()).toEqual([
      { type: "NODARO_AGENT_STATE", payload: { state: "connecting" } },
      { type: "NODARO_AGENT_REJOIN", payload: { sessionId: SID, credential: REJOIN_TOKEN } },
      { type: "NODARO_AGENT_STATE", payload: { state: "connected", clientName: "Example Desktop" } },
    ])
    for (const [, origin] of parent.postMessage.mock.calls.filter(([m]) => String((m as { type: string }).type).startsWith("NODARO_AGENT_"))) expect(origin).toBe(HOST)
    expect(screen.getByText("cutter").parentElement!.textContent).toBe("says it is cutter")
    expect(screen.getByText("Can read and edit this project")).toBeTruthy()
    await waitFor(() => expect(calls("/heartbeat")).toHaveLength(1))
    expect(JSON.parse(String(calls("/heartbeat")[0]![1].body))).toEqual({ projectId: null, streamId: STREAM_ID, ...SAYS })
  })

  it("draws a declared crew in the editor and shows its cards, and takes both away on Disconnect", async () => {
    pairing.crew = CREW
    pairing.clientName = "Example App"
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: [...AGENT_EDITOR, "presence-targets", "studio-layout"], agentLink: LINK }))
    const region = await screen.findByRole("region", { name: "Agent crew" })
    expect(region.textContent).toBe("ResearcherWaitingfrom Example AppFinds the best takes")
    const presences = () => parent.postMessage.mock.calls.filter(([message]) => (message as { type: string }).type === "NODARO_PRESENCE")
    await waitFor(() => expect(presences()).toHaveLength(1))
    expect(presences()[0]).toEqual([
      { type: "NODARO_PRESENCE", payload: { cursors: [{ id: "agent:researcher", name: "Researcher", color: "#2dd4bf", target: "lane.audio", mood: "waiting" }], highlights: [] } },
      HOST,
      [],
    ])
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
    await waitFor(() => expect(presences()).toHaveLength(2))
    expect(presences()[1]![0]).toEqual({ type: "NODARO_PRESENCE", payload: { cursors: [], highlights: [] } })
  })

  it("says whether the crew is drawn as the page's layout says, when the page says it", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: [...AGENT_EDITOR, "presence-targets", "studio-layout"], agentLink: LINK, pageLayout: { device: "phone", panelShown: false, editorCrewShown: false } }))
    await waitFor(() => expect(calls("/v1/editor-agent/pair")).toHaveLength(1))
    expect(JSON.parse(String(calls("/v1/editor-agent/pair")[0]![1].body))).toMatchObject({ drawsCrew: false })
    await waitFor(() => expect(calls("/heartbeat")).toHaveLength(1))
    expect(JSON.parse(String(calls("/heartbeat")[0]![1].body))).toMatchObject({ drawsCrew: false })
  })

  it("tells an editor that never logs notes so, once the crew is drawn", async () => {
    pairing.crew = CREW
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: [...AGENT_EDITOR, "presence-targets", "presence-notes-unlogged", "studio-layout"], agentLink: LINK }))
    await screen.findByRole("region", { name: "Agent crew" })
    const presences = () => parent.postMessage.mock.calls.filter(([message]) => (message as { type: string }).type === "NODARO_PRESENCE")
    await waitFor(() => expect(presences()).toHaveLength(1))
    expect((presences()[0]![0] as { payload: Record<string, unknown> }).payload).toMatchObject({ notesUnlogged: true })
  })

  it("a session that declares no crew draws nothing in the editor", async () => {
    pairing.clientName = "Example App"
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: [...AGENT_EDITOR, "presence-targets", "studio-layout"], agentLink: LINK }))
    await screen.findByText("Example App")
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
    await waitFor(() => expect(calls("/end")).toHaveLength(1))
    expect(parent.postMessage.mock.calls.filter(([message]) => (message as { type: string }).type === "NODARO_PRESENCE")).toEqual([])
    expect(screen.queryByRole("region", { name: "Agent crew" })).toBeNull()
  })

  it("Disconnect ends the session in one press", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentLink: LINK }))
    const button = await screen.findByRole("button", { name: "Disconnect" })
    fireEvent.click(button)
    await waitFor(() => expect(calls("/end")).toHaveLength(1))
    expect(JSON.parse(String(calls("/end")[0]![1].body))).toEqual({ reason: "disconnect" })
    expect(agentPosts().at(-1)).toEqual({ type: "NODARO_AGENT_STATE", payload: { state: "ended", reason: "disconnected_in_tab" } })
    expect(screen.getByText("You disconnected the agent.")).toBeTruthy()
  })

  it("the page's Disconnect ends it too", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentLink: LINK }))
    await screen.findByText("Example Desktop")
    deliver({ type: "NODARO_AGENT_DISCONNECT", payload: {} })
    await waitFor(() => expect(calls("/end")).toHaveLength(1))
  })

  it("going away (a reload, a closed tab) never ends the session", async () => {
    const view = render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentLink: LINK }))
    await screen.findByText("Example Desktop")
    const before = agentPosts().length
    act(() => {
      window.dispatchEvent(new Event("pagehide"))
      window.dispatchEvent(new Event("beforeunload"))
    })
    view.unmount()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(calls("/end")).toEqual([])
    expect(agentPosts()).toHaveLength(before)
  })

  it("a reloaded panel rejoins the session the page hands back, and hands the page the next credential", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentRejoin: { sessionId: SID, credential: REJOIN_TOKEN }, cloudProjectId: null }))
    await screen.findByText("Example Desktop")
    expect(JSON.parse(String(calls(`/sessions/${SID}/rejoin`)[0]![1].body))).toEqual({ rejoinToken: REJOIN_TOKEN, projectId: null, editorReady: true, ...SAYS })
    expect(agentPosts().find((m) => m.type === "NODARO_AGENT_REJOIN")?.payload).toEqual({ sessionId: SID, credential: "N".repeat(43) })
    expect(screen.getByText("Can read this project")).toBeTruthy()
  })

  it("an editor that cannot take agent commands is said so, and nothing is paired", async () => {
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: READY_EDITOR, agentLink: LINK }))
    await screen.findByText("This editor cannot connect agents yet. Reload the page, then open the link again.")
    expect(calls("/v1/editor-agent/pair")).toEqual([])
    expect(agentPosts()).toEqual([{ type: "NODARO_AGENT_STATE", payload: { state: "refused", reason: "editor_too_old" } }])
  })

  it("keeps the link, the panel secret and the rejoin credential out of every address, storage and log", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem")
    const logged = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined))
    render(<EditWithAiFramePage />)
    deliver(init({ capabilities: AGENT_EDITOR, agentLink: LINK }))
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }))
    await waitFor(() => expect(calls("/end")).toHaveLength(1))
    const secrets = [LINK, SECRET, REJOIN_TOKEN]
    const contains = (value: unknown) => secrets.some((secret) => JSON.stringify(value ?? null).includes(secret))
    expect(fetchMock.mock.calls.filter(([url]) => contains(String(url)))).toEqual([])
    expect(setItem.mock.calls.filter((args) => contains(args))).toEqual([])
    expect(logged.flatMap((spy) => spy.mock.calls).filter((args) => contains(args))).toEqual([])
    // The page holds the rejoin credential (it needs it to rejoin); the panel secret never leaves the panel.
    expect(parent.postMessage.mock.calls.filter(([message]) => JSON.stringify(message).includes(SECRET))).toEqual([])
    // The panel secret travels in its header only.
    const heartbeat = calls("/end")[0]![1] as RequestInit
    expect((heartbeat.headers as Record<string, string>)["X-Editor-Panel"]).toBe(SECRET)
  })
})

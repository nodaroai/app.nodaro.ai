import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import AgentBadge from "../agent-badge"
import type { CrewCard } from "@/ee/lib/freecut-ai/agent/agent-crew"
import type { AgentSessionView } from "@/ee/lib/freecut-ai/agent/agent-session"

/**
 * The badge above Edit with AI: the verified client in bold, the name the agent
 * gives itself apart and muted, what it may do, what it did last, and
 * Disconnect one press away; a refusal or an end says what to do next. Under
 * it, a live card for each agent the session declared.
 */
const CONNECTED: AgentSessionView = { phase: "connected", clientName: "Example Desktop", agentName: "cutter", grant: "edit", agents: [], lastAction: null, notice: null, crew: [] }
const RESEARCHER: CrewCard = { agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.audio", mood: "waiting", said: null, lastAction: null }
const TRIMMER: CrewCard = { agent: "trimmer", name: "Trimmer", color: "#eab308", role: null, home: "lane.video", mood: "working", said: "Cut 2 s of silence", lastAction: { kind: "show", label: "Trim the opening", agent: "trimmer" } }

describe("AgentBadge", () => {
  it("shows nothing while no agent is involved", () => {
    const { container } = render(<AgentBadge view={{ phase: "idle" }} onDisconnect={vi.fn()} />)
    expect(container.innerHTML).toBe("")
  })

  it("names the verified client in bold and the agent's own name apart", () => {
    const { unmount } = render(<AgentBadge view={CONNECTED} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Example Desktop").closest("strong")).not.toBeNull()
    const saysItIs = screen.getByText("cutter").parentElement!
    expect(saysItIs.textContent).toBe("says it is cutter")
    expect(saysItIs.closest("strong")).toBeNull()
    expect(screen.getByText("Can read and edit this project")).toBeTruthy()
    unmount()
    render(<AgentBadge view={{ ...CONNECTED, grant: "read", agentName: null }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Can read this project")).toBeTruthy()
    expect(screen.queryByText(/says it is/)).toBeNull()
  })

  it("shows the agents with edits here and the last thing done", () => {
    const { unmount } = render(
      <AgentBadge view={{ ...CONNECTED, agents: ["cutter", "colorist"], lastAction: { kind: "apply", label: "Trim intro", agent: "cutter" } }} onDisconnect={vi.fn()} />,
    )
    expect(screen.getByText("colorist")).toBeTruthy()
    expect(screen.getByText("Trim intro").parentElement!.textContent).toBe("Last: Trim intro")
    unmount()
    render(<AgentBadge view={{ ...CONNECTED, lastAction: { kind: "frames" } }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Last: looked at frames")).toBeTruthy()
  })

  it("keeps every name an agent or a client gives in its own direction, so it cannot reorder the sentence around it", () => {
    const flipped = "‮rettuc"
    render(
      <AgentBadge
        view={{ ...CONNECTED, clientName: "‮edolc", agentName: flipped, agents: [flipped], lastAction: { kind: "apply", label: "‮otni mirt", agent: flipped } }}
        onDisconnect={vi.fn()}
      />,
    )
    for (const text of ["‮edolc", "‮otni mirt"]) expect(screen.getByText(text).tagName).toBe("BDI")
    expect(screen.getAllByText(flipped).map((element) => element.tagName)).toEqual(["BDI", "BDI"])
  })

  it("Disconnect is one press, on a target large enough to hit", () => {
    const onDisconnect = vi.fn()
    render(<AgentBadge view={CONNECTED} onDisconnect={onDisconnect} />)
    const button = screen.getByRole("button", { name: "Disconnect" })
    expect(button.className).toContain("min-h-11")
    fireEvent.click(button)
    expect(onDisconnect).toHaveBeenCalledTimes(1)
  })

  it("can be disconnected while it is still connecting", () => {
    render(<AgentBadge view={{ phase: "connecting" }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Connecting the agent…")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy()
  })

  it("says why it could not connect and what to do", () => {
    const cases: Array<[string, string]> = [
      ["wrong_account", "This link was made for another Nodaro account. Sign in with that account and open the link again."],
      ["link_used_or_expired", "This link was already used or has expired. Ask the agent for a new link."],
      ["project_mismatch", "This link is for another project. Open that project, or ask the agent for a link to this one."],
      ["editor_too_old", "This editor cannot connect agents yet. Reload the page, then open the link again."],
      ["rejoin_refused", "This tab can no longer rejoin the agent session. Ask the agent for a new link."],
      ["signed_out", "Your Nodaro sign-in has expired. Sign in again, then ask the agent for a new link."],
      ["something_else", "The agent could not connect. Ask the agent for a new link."],
    ]
    for (const [code, text] of cases) {
      const { unmount } = render(<AgentBadge view={{ phase: "refused", code }} onDisconnect={vi.fn()} />)
      expect(screen.getByText(text)).toBeTruthy()
      expect(screen.queryByRole("button")).toBeNull()
      unmount()
    }
  })

  it("says why the session ended", () => {
    const cases: Array<[string, string]> = [
      ["disconnected_in_tab", "You disconnected the agent."],
      ["closed_by_agent", "The agent ended the session."],
      ["session_expired", "The agent session expired. Ask the agent for a new link to connect again."],
      ["project_changed", "The agent was disconnected because another project was opened. Ask the agent for a link to this one."],
      ["not_this_panel", "The agent session continues in another tab."],
      ["tab_closed", "The agent session ended because this tab stopped answering. Ask the agent for a new link to connect again."],
      ["ended", "The agent session ended."],
    ]
    for (const [reason, text] of cases) {
      const { unmount } = render(<AgentBadge view={{ phase: "ended", reason }} onDisconnect={vi.fn()} />)
      expect(screen.getByText(text)).toBeTruthy()
      unmount()
    }
  })

  it("tells the person another agent's link was turned away", () => {
    render(<AgentBadge view={{ ...CONNECTED, notice: "tab_busy" }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Another agent tried to connect. Disconnect this one first, then open the new link again.")).toBeTruthy()
  })
})

describe("AgentBadge with a declared crew", () => {
  const APP: AgentSessionView = { ...CONNECTED, clientName: "Example App" }

  it("keeps every name a declared agent, its role and its app give in its own direction", () => {
    const flipped = "‮rettuc"
    render(
      <AgentBadge
        view={{ ...APP, clientName: "‮edolc", agents: ["researcher"], crew: [{ ...RESEARCHER, name: flipped, role: "‮elor", said: "‮enil" }] }}
        onDisconnect={vi.fn()}
      />,
    )
    for (const text of ["‮elor", "‮enil"]) expect(screen.getByText(text).tagName).toBe("BDI")
    // Its chip and its card; the app's name in bold, on the chip and on the card.
    expect(screen.getAllByText(flipped).map((element) => element.tagName)).toEqual(["BDI", "BDI"])
    expect(screen.getAllByText("‮edolc").map((element) => element.tagName)).toEqual(["BDI", "BDI", "BDI"])
  })

  it("agents the session did not declare share one chip under the panel's own words", () => {
    render(<AgentBadge view={{ ...APP, agents: ["agent", "helper"], crew: [RESEARCHER] }} onDisconnect={vi.fn()} />)
    expect(within(screen.getByRole("status")).getAllByText("Outside agent")).toHaveLength(1)
    expect(screen.queryByText("helper")).toBeNull()
  })

  it("badge chips show declared names in their colours, from the app", () => {
    render(<AgentBadge view={{ ...APP, agents: ["researcher", "helper"], crew: [RESEARCHER, TRIMMER] }} onDisconnect={vi.fn()} />)
    const status = screen.getByRole("status")
    const chip = within(status).getByText("Researcher").parentElement!
    expect(chip.textContent).toBe("Researcherfrom Example App")
    expect((chip.querySelector("[aria-hidden]") as HTMLElement).style.background).toBe("rgb(45, 212, 191)")
    expect(within(status).getByText("Outside agent").parentElement!.textContent).toBe("Outside agentfrom Example App")
  })

  it("a declared agent's card shows its name, role, colour, mood and the app it came from", () => {
    render(<AgentBadge view={{ ...APP, crew: [RESEARCHER, TRIMMER] }} onDisconnect={vi.fn()} />)
    const region = screen.getByRole("region", { name: "Agent crew" })
    const [first, second] = within(region).getAllByRole("listitem")
    expect(first!.textContent).toBe("ResearcherWaitingfrom Example AppFinds the best takes")
    expect((first!.querySelector("[aria-hidden]") as HTMLElement).style.background).toBe("rgb(45, 212, 191)")
    expect(second!.textContent).toBe("TrimmerWorkingfrom Example AppSaid: Cut 2 s of silenceLast: Trim the opening")
    // Scrollable by keyboard, never a trap: nothing on a card takes the focus.
    expect(region.getAttribute("tabindex")).toBe("0")
    expect(region.querySelectorAll("a, button, input, [href]")).toHaveLength(0)
  })

  it("cards follow the mood, in words", () => {
    const moods: Array<[CrewCard["mood"], string]> = [["working", "Working"], ["waiting", "Waiting"], ["done", "Done"], ["needs-you", "Needs you"]]
    for (const [mood, word] of moods) {
      const { unmount } = render(<AgentBadge view={{ ...APP, crew: [{ ...RESEARCHER, mood }] }} onDisconnect={vi.fn()} />)
      expect(within(screen.getByRole("listitem")).getByText(word)).toBeTruthy()
      unmount()
    }
  })

  it("the badge names a show as the last action", () => {
    render(<AgentBadge view={{ ...APP, lastAction: { kind: "show", agent: "researcher" } }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Last: showed what it is doing")).toBeTruthy()
  })

  it("an app whose name is not shown is named in the panel's own words", () => {
    render(<AgentBadge view={{ ...APP, clientName: "", agents: ["researcher"], crew: [RESEARCHER] }} onDisconnect={vi.fn()} />)
    expect(screen.getByText("An outside app").closest("strong")).not.toBeNull()
    expect(screen.getAllByText("from an outside app")).toHaveLength(2)
  })

  it("no text an agent or its app gives becomes a link, a picture or markup", () => {
    const sly = "<a href=\"https://example.com\">click</a> [x](https://example.com) **bold**"
    const { container } = render(
      <AgentBadge
        view={{ ...APP, clientName: sly, agentName: sly, agents: ["researcher"], lastAction: { kind: "apply", label: sly }, crew: [{ ...RESEARCHER, name: sly, role: sly, said: sly, lastAction: { kind: "apply", label: sly } }] }}
        onDisconnect={vi.fn()}
      />,
    )
    expect(container.querySelectorAll("a, img, [href], [src], strong strong")).toHaveLength(0)
    expect(screen.getAllByText(sly).length).toBeGreaterThan(5)
  })

  it("shows no cards without a declared crew", () => {
    render(<AgentBadge view={APP} onDisconnect={vi.fn()} />)
    expect(screen.queryByRole("region", { name: "Agent crew" })).toBeNull()
  })
})

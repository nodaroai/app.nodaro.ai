import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import AgentBadge from "../agent-badge"
import type { AgentSessionView } from "@/ee/lib/freecut-ai/agent/agent-session"

/**
 * The badge above Edit with AI: the verified client in bold, the name the agent
 * gives itself apart and muted, what it may do, what it did last, and
 * Disconnect one press away; a refusal or an end says what to do next.
 */
const CONNECTED: AgentSessionView = { phase: "connected", clientName: "Claude Desktop", agentName: "cutter", grant: "edit", agents: [], lastAction: null, notice: null }

describe("AgentBadge", () => {
  it("shows nothing while no agent is involved", () => {
    const { container } = render(<AgentBadge view={{ phase: "idle" }} onDisconnect={vi.fn()} />)
    expect(container.innerHTML).toBe("")
  })

  it("names the verified client in bold and the agent's own name apart", () => {
    const { unmount } = render(<AgentBadge view={CONNECTED} onDisconnect={vi.fn()} />)
    expect(screen.getByText("Claude Desktop").closest("strong")).not.toBeNull()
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

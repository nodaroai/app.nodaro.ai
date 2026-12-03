/**
 * Save voice on the Voice Design node: offered only where the deployment has
 * saved voices switched on and the node shows a result of a real job; saving
 * sends that result's job and a name, and records on the node the voice the
 * result was saved as (what the voiceId output then hands on). An account on
 * the free plan is offered the action too, and is told to upgrade.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"

// Radix Popover → plain DOM (jsdom lacks the pointer machinery): the content
// renders while the popover is open, the trigger renders as its own child.
vi.mock("@/components/ui/popover", async () => {
  const React = await import("react")
  const Ctx = React.createContext<{ open: boolean; onOpenChange: (open: boolean) => void }>({ open: false, onOpenChange: () => {} })
  return {
    Popover: ({ open, onOpenChange, children }: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) => (
      <Ctx.Provider value={{ open, onOpenChange }}>{children}</Ctx.Provider>
    ),
    PopoverTrigger: ({ children }: { children: React.ReactElement<{ onClick?: (e: React.MouseEvent) => void }> }) => {
      const ctx = React.useContext(Ctx)
      return React.cloneElement(children, {
        onClick: (e: React.MouseEvent) => {
          children.props.onClick?.(e)
          ctx.onOpenChange(!ctx.open)
        },
      })
    },
    PopoverContent: ({ children }: { children: React.ReactNode }) => {
      const ctx = React.useContext(Ctx)
      return ctx.open ? <div data-testid="save-voice-popover">{children}</div> : null
    },
  }
})

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const updateNodeData = vi.fn()
/** The node as the store holds it NOW, when a test needs it to differ from the props it rendered with. */
const store = vi.hoisted(() => ({ nodes: [] as Array<{ id: string; type: string; data: unknown }> }))
vi.mock("@/hooks/use-workflow-store", () => {
  const state = {
    updateNodeData: (...a: unknown[]) => updateNodeData(...a),
    get nodes() {
      return store.nodes
    },
  }
  return { useWorkflowStore: Object.assign((sel: (s: typeof state) => unknown) => sel(state), { getState: () => state }) }
})

const hooks = vi.hoisted(() => ({
  status: undefined as { enabled: boolean; upgradeRequired?: boolean; limit: number; used: number } | undefined,
  voices: undefined as Array<{ elevenlabsVoiceId: string }> | undefined,
  statusEnabled: [] as boolean[],
  mutateAsync: vi.fn(),
  isPending: false,
}))
vi.mock("@/hooks/use-voice-clones", () => ({
  useSavedVoicesStatus: (enabled: boolean) => {
    hooks.statusEnabled.push(enabled)
    return { data: hooks.status }
  },
  useVoiceClones: () => ({ data: hooks.voices }),
  useSaveDesignedVoice: () => ({ mutateAsync: hooks.mutateAsync, isPending: hooks.isPending }),
}))

import { VoiceDesignSave } from "../voice-design-save"
import { RESULT_ACTION_IDLE, RESULT_ACTION_SHAPE } from "@/components/editor/result-action-look"
import type { VoiceDesignData } from "@/types/nodes"

const JOB = "11111111-2222-4333-8444-555555555555"
const VOICE = "voiceDDDDeeeeFFFFggg2"

const node = (over: Partial<VoiceDesignData> = {}): VoiceDesignData => ({
  label: "Voice Design",
  text: "",
  voiceDescription: "",
  fieldMappings: {},
  executionStatus: "completed",
  generatedVoiceId: "previewAAAAbbbbCCCC1",
  generatedResults: [{ url: "https://cdn.example.com/a.mp3", jobId: JOB, timestamp: "2026-12-01T10:00:00.000Z" }],
  activeResultIndex: 0,
  ...over,
} as VoiceDesignData)

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(hooks, { status: { enabled: true, upgradeRequired: false, limit: 2, used: 0 }, voices: [], statusEnabled: [], isPending: false })
  store.nodes = []
  hooks.mutateAsync.mockResolvedValue({ id: "row-1", name: "Narrator", elevenlabsVoiceId: VOICE, createdAt: "t" })
})

describe("VoiceDesignSave", () => {
  it("offers nothing, and reads nothing, for a node with no result", () => {
    const { container } = render(<VoiceDesignSave nodeId="n1" data={node({ generatedResults: [] })} />)
    expect(container.firstChild).toBeNull()
    expect(hooks.statusEnabled.every((enabled) => enabled === false)).toBe(true)
  })

  it("offers nothing where the deployment has saved voices switched off, or before that is known", () => {
    hooks.status = { enabled: false, limit: 2, used: 0 }
    const off = render(<VoiceDesignSave nodeId="n1" data={node()} />)
    expect(off.container.firstChild).toBeNull()
    off.unmount()
    hooks.status = undefined
    const unknown = render(<VoiceDesignSave nodeId="n1" data={node()} />)
    expect(unknown.container.firstChild).toBeNull()
  })

  it.each(["running", "pending"] as const)("offers nothing while the node is %s", (executionStatus) => {
    const { container } = render(<VoiceDesignSave nodeId="n1" data={node({ executionStatus })} />)
    expect(container.firstChild).toBeNull()
  })

  it("offers nothing, and reads nothing, for a result that never had a job on the server", () => {
    const data = node({ generatedResults: [{ url: "https://cdn.example.com/a.mp3", jobId: "exec-n1", timestamp: "t" }] } as Partial<VoiceDesignData>)
    const { container } = render(<VoiceDesignSave nodeId="n1" data={data} />)
    expect(container.firstChild).toBeNull()
    expect(hooks.statusEnabled.every((enabled) => enabled === false)).toBe(true)
  })

  it("is drawn as a button: the look every action on a result wears, the card's full width", () => {
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    const classes = screen.getByRole("button", { name: "Save voice" }).className.split(/\s+/)
    for (const cls of [...RESULT_ACTION_SHAPE.split(" "), ...RESULT_ACTION_IDLE.split(" "), "w-full"]) expect(classes).toContain(cls)
    // On the card the label is centred under the player, and a press never drags the node.
    for (const cls of ["justify-center", "nodrag", "nopan"]) expect(classes).toContain(cls)
  })

  it("in the settings panel it lines up with the actions above it instead of being centred", () => {
    render(<VoiceDesignSave nodeId="n1" data={node()} placement="panel" />)
    const classes = screen.getByRole("button", { name: "Save voice" }).className.split(/\s+/)
    for (const cls of [...RESULT_ACTION_SHAPE.split(" "), ...RESULT_ACTION_IDLE.split(" "), "w-full"]) expect(classes).toContain(cls)
    expect(classes).not.toContain("justify-center")
  })

  it("draws the voice a result was saved as in the same shape, never as a muted label", () => {
    hooks.voices = [{ elevenlabsVoiceId: VOICE }]
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })} />)
    const classes = screen.getByRole("button", { name: /Saved: Narrator/ }).className.split(/\s+/)
    for (const cls of [...RESULT_ACTION_SHAPE.split(" "), "w-full"]) expect(classes).toContain(cls)
    expect(classes).not.toContain("text-muted-foreground")
  })

  it("on an account with no subscription the action says what the account needs, and takes no name", () => {
    hooks.status = { enabled: true, upgradeRequired: true, limit: 2, used: 0 }
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    expect(screen.getByText(/needs a subscription/)).toBeInTheDocument()
    const upgrade = screen.getByRole("link", { name: "Upgrade Plan" })
    expect(upgrade.getAttribute("href")).toBe("/pricing")
    expect(upgrade.getAttribute("target")).toBe("_blank")
    expect(screen.queryByLabelText("Voice name")).toBeNull()
    expect(hooks.mutateAsync).not.toHaveBeenCalled()
  })

  it("saves the shown result's job under the typed name and records the saved voice on the node", async () => {
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    const input = screen.getByLabelText("Voice name")
    fireEvent.change(input, { target: { value: "  Narrator  " } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(updateNodeData).toHaveBeenCalled())
    expect(hooks.mutateAsync).toHaveBeenCalledWith({ jobId: JOB, name: "Narrator" })
    expect(updateNodeData).toHaveBeenCalledWith("n1", { savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })
    expect(toast.success).toHaveBeenCalledWith("Voice saved: Narrator")
    expect(screen.queryByTestId("save-voice-popover")).toBeNull()
  })

  it("keeps the voices other results were saved as", async () => {
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { "job-old": { voiceId: "voice-old", name: "Host" } } })} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    fireEvent.change(screen.getByLabelText("Voice name"), { target: { value: "Narrator" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(updateNodeData).toHaveBeenCalled())
    expect(updateNodeData).toHaveBeenCalledWith("n1", {
      savedVoices: { "job-old": { voiceId: "voice-old", name: "Host" }, [JOB]: { voiceId: VOICE, name: "Narrator" } },
    })
  })

  it("keeps a voice another result was saved as while this save was out", async () => {
    // The node as rendered knows no saved voice; the store has since recorded one.
    store.nodes = [{ id: "n1", type: "voice-design", data: node({ savedVoices: { "job-meanwhile": { voiceId: "voice-meanwhile", name: "Host" } } }) }]
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    fireEvent.change(screen.getByLabelText("Voice name"), { target: { value: "Narrator" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(updateNodeData).toHaveBeenCalled())
    expect(updateNodeData).toHaveBeenCalledWith("n1", {
      savedVoices: { "job-meanwhile": { voiceId: "voice-meanwhile", name: "Host" }, [JOB]: { voiceId: VOICE, name: "Narrator" } },
    })
  })

  it("does not save without a name", () => {
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    fireEvent.change(screen.getByLabelText("Voice name"), { target: { value: "   " } })
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(hooks.mutateAsync).not.toHaveBeenCalled()
  })

  it("says why a save was refused, and records nothing", async () => {
    hooks.mutateAsync.mockRejectedValueOnce(new Error("You can keep at most 2 saved designed voices. Delete one you no longer use, then save this one."))
    render(<VoiceDesignSave nodeId="n1" data={node()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save voice" }))
    fireEvent.change(screen.getByLabelText("Voice name"), { target: { value: "Narrator" } })
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("at most 2 saved designed voices"))
    expect(updateNodeData).not.toHaveBeenCalled()
    // The popover stays open, so the name is not lost.
    expect(screen.getByTestId("save-voice-popover")).toBeInTheDocument()
  })

  it("shows the voice a result was saved as, copies its id on click, and says so", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    hooks.voices = [{ elevenlabsVoiceId: VOICE }]
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })} />)
    const chip = screen.getByRole("button", { name: /Saved: Narrator/ })
    expect(chip.getAttribute("title")).toBe(`Voice ID: ${VOICE}`)
    expect(screen.queryByRole("button", { name: "Save voice" })).toBeNull()
    expect(screen.getByRole("status").textContent).toBe("")
    fireEvent.click(chip)
    expect(writeText).toHaveBeenCalledWith(VOICE)
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied"))
  })

  it("says nothing was copied where the page may not write to the clipboard", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("NotAllowedError"))
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
    hooks.voices = [{ elevenlabsVoiceId: VOICE }]
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })} />)
    fireEvent.click(screen.getByRole("button", { name: /Saved: Narrator/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    await Promise.resolve()
    expect(screen.getByRole("status").textContent).toBe("")
  })

  it("shows the saved voice even where saving has since been switched off", () => {
    hooks.status = { enabled: false, limit: 2, used: 1 }
    hooks.voices = [{ elevenlabsVoiceId: VOICE }]
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })} />)
    expect(screen.getByRole("button", { name: /Saved: Narrator/ })).toBeInTheDocument()
  })

  it("offers Save again for a result whose saved voice the account no longer keeps", () => {
    hooks.voices = [{ elevenlabsVoiceId: "another-voice" }]
    render(<VoiceDesignSave nodeId="n1" data={node({ savedVoices: { [JOB]: { voiceId: VOICE, name: "Narrator" } } })} />)
    expect(screen.queryByRole("button", { name: /Saved: Narrator/ })).toBeNull()
    expect(screen.getByRole("button", { name: "Save voice" })).toBeInTheDocument()
  })

  it("a result that was not saved offers Save, whatever other results were saved as", () => {
    const data = node({
      generatedResults: [
        { url: "https://cdn.example.com/a.mp3", jobId: "job-old", timestamp: "t" },
        { url: "https://cdn.example.com/b.mp3", jobId: JOB, timestamp: "t" },
      ],
      activeResultIndex: 1,
      savedVoices: { "job-old": { voiceId: "voice-old", name: "Host" } },
    } as Partial<VoiceDesignData>)
    render(<VoiceDesignSave nodeId="n1" data={data} />)
    expect(screen.getByRole("button", { name: "Save voice" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Saved:/ })).toBeNull()
  })
})

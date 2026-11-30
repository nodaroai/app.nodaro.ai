/**
 * Mix Audio's duck controls: pick the track the others dip under (the voice),
 * set how hard. The node stores the key track by NODE id (so reordering the
 * tracks cannot re-point it) and writes `duckAmount` the moment a track is
 * picked, so the slider always shows the value the run will send.
 */
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ComponentProps } from "react"
import { MixAudioConfig } from "../processing-configs"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import type { MixAudioData, WorkflowNode } from "@/types/nodes"
import type * as SelectUi from "@/components/ui/select"
import { configProps, workflowEdge, workflowNode, type OnUpdate } from "@/test-utils/typed-mocks"
import { selectParts } from "@/test-utils/typed-mocks-config-panels"

// Radix's portal listbox cannot be driven in jsdom: flatten to a native <select>
// (the same pattern as voice-changer-pro-config.test.tsx).
vi.mock("@/components/ui/select", () => ({
  Select: ({ children, value, onValueChange }: ComponentProps<typeof SelectUi.Select>) => {
    const { items, trigger } = selectParts(children)
    return (
      <select role="combobox" aria-label={trigger?.["aria-label"]} value={value ?? ""} onChange={(e) => onValueChange?.(e.target.value)}>
        {items}
      </select>
    )
  },
  SelectContent: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <>{children}</>, { displayName: "SelectContent" }),
  SelectItem: ({ children, value }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
  SelectTrigger: Object.assign(({ children }: ComponentProps<typeof SelectUi.SelectTrigger>) => <>{children}</>, { displayName: "SelectTrigger" }),
  SelectValue: () => null,
}))

const music = workflowNode("music", "generate-music", { label: "Music bed" })
const voice = workflowNode("voice", "text-to-speech", { label: "Narration" })
const mix = workflowNode("mix", "mix-audio")

function setup(over: Partial<MixAudioData> = {}, connected: WorkflowNode[] = [music, voice]) {
  useWorkflowStore.setState({
    selectedNodeId: "mix",
    nodes: [mix, ...connected],
    edges: connected.map((n) => workflowEdge(n.id, "mix", { id: `e-${n.id}` })),
  })
  const data: MixAudioData = { label: "Mix Audio", trackCount: connected.length, trackVolumes: {}, fieldMappings: {}, ...over }
  const onUpdate = vi.fn<OnUpdate>()
  render(<MixAudioConfig {...configProps(data, { onUpdate, nodes: [mix, ...connected] })} />)
  return { onUpdate }
}

beforeEach(() => {
  useWorkflowStore.setState({ selectedNodeId: null, edges: [], nodes: [] })
})

describe("Mix Audio duck controls", () => {
  it("offers every connected track, and Off", () => {
    setup()
    const select = screen.getByRole("combobox", { name: "Track the other tracks duck under" })
    expect(Array.from(select.querySelectorAll("option")).map((o) => o.textContent)).toEqual(["Off", "Music bed", "Narration"])
    expect(select).toHaveValue("off")
  })

  it("picking the voice stores its node id and writes the default amount alongside it", () => {
    const { onUpdate } = setup()
    fireEvent.change(screen.getByRole("combobox", { name: "Track the other tracks duck under" }), { target: { value: "voice" } })
    expect(onUpdate).toHaveBeenCalledWith({ duckUnder: "voice", duckAmount: 75 })
  })

  it("keeps an amount the user already chose when switching the key track", () => {
    const { onUpdate } = setup({ duckUnder: "voice", duckAmount: 40 })
    fireEvent.change(screen.getByRole("combobox", { name: "Track the other tracks duck under" }), { target: { value: "music" } })
    expect(onUpdate).toHaveBeenCalledWith({ duckUnder: "music", duckAmount: 40 })
  })

  it("Off clears every duck field (and where the mix ends) so a plain mix stays byte-identical", () => {
    const { onUpdate } = setup({ duckUnder: "voice", duckAmount: 40, endAt: "voice" })
    fireEvent.change(screen.getByRole("combobox", { name: "Track the other tracks duck under" }), { target: { value: "off" } })
    expect(onUpdate).toHaveBeenCalledWith({ duckUnder: undefined, duckAmount: undefined, endAt: undefined })
  })

  it("offers where the mix ends only while ducking: the longest track by default, or when the voice ends", () => {
    const { onUpdate } = setup({ duckUnder: "voice", duckAmount: 40 })
    const endAt = screen.getByRole("combobox", { name: "End the mix" })
    expect(endAt).toHaveValue("longest")
    expect(Array.from(endAt.querySelectorAll("option")).map((o) => o.textContent)).toEqual(["With the longest track", "When the voice ends"])
    fireEvent.change(endAt, { target: { value: "voice" } })
    expect(onUpdate).toHaveBeenCalledWith({ endAt: "voice" })
    fireEvent.change(endAt, { target: { value: "longest" } })
    expect(onUpdate).toHaveBeenLastCalledWith({ endAt: undefined })
  })

  it("hides where the mix ends when not ducking", () => {
    setup()
    expect(screen.queryByRole("combobox", { name: "End the mix" })).toBeNull()
  })

  it("shows the amount slider only while ducking, and writes the amount", () => {
    const { onUpdate } = setup({ duckUnder: "voice", duckAmount: 40 })
    const slider = screen.getByLabelText("Duck amount")
    expect(slider).toHaveValue("40")
    fireEvent.change(slider, { target: { value: "90" } })
    expect(onUpdate).toHaveBeenCalledWith({ duckAmount: 90 })
  })

  it("hides the amount slider when not ducking", () => {
    setup()
    expect(screen.queryByLabelText("Duck amount")).toBeNull()
  })

  it("offers no duck with fewer than two connected tracks", () => {
    setup({}, [music])
    expect(screen.queryByRole("combobox", { name: "Track the other tracks duck under" })).toBeNull()
  })

  it("a key track that was disconnected reads as Off rather than a blank select", () => {
    setup({ duckUnder: "gone", duckAmount: 60 })
    expect(screen.getByRole("combobox", { name: "Track the other tracks duck under" })).toHaveValue("off")
    expect(screen.queryByLabelText("Duck amount")).toBeNull()
  })
})

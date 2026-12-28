// @test-watches packages/shared/src/__tests__/fixtures/kling3-multi-shot-parity.json
/**
 * A Kling 3.0 node in the editor: its price, its settings panel and its
 * director window all say the clip its run renders, and a choice made in either
 * takes effect whichever names the node was saved with. The first part is the
 * editor's half of the shared list of cases (the server's:
 * backend/src/routes/__tests__/kling3-multi-shot.test.ts).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ComponentProps, ReactElement } from "react"
import type * as SelectUi from "@/components/ui/select"
import type * as ModelCreditsModule from "@/ee/hooks/use-model-credits"

/** One price per credit id, so a figure says which row it was read from. */
const { priceOf } = vi.hoisted(() => ({
  priceOf: (id: string) => {
    const [, sec, size, audio] = id.split(":")
    return Number.parseInt(sec ?? "", 10) * 10 + (size === "4k" ? 3 : size === "1080p" ? 2 : 1) * 1000 + (audio ? 1 : 0)
  },
}))
vi.mock("@/ee/hooks/use-model-credits", async (importOriginal) => ({
  ...(await importOriginal<typeof ModelCreditsModule>()),
  prefetchModelCredits: () => {},
  useModelCredits: (...[id, fallback]: Parameters<typeof ModelCreditsModule.useModelCredits>) => (id?.startsWith("kling-3.0:") ? priceOf(id) : fallback ?? 0),
}))
const edition = vi.hoisted(() => ({ credits: true }))
vi.mock("@/lib/edition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/edition")>()), hasCredits: () => edition.credits }))
vi.mock("@/hooks/use-auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/hooks/use-auth")>()), useAuth: () => ({ user: { id: "u" } }) }))
// A native select: what it shows and what it writes, without the menu's pointer handling.
vi.mock("@/components/ui/select", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/ui/select")>()),
  Select: ({ value, onValueChange, children }: ComponentProps<typeof SelectUi.Select>) => <select value={value} onChange={(e) => onValueChange?.(e.target.value)}>{children}</select>,
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: ComponentProps<typeof SelectUi.SelectContent>) => <>{children}</>,
  SelectItem: ({ value, children }: ComponentProps<typeof SelectUi.SelectItem>) => <option value={value}>{children}</option>,
}))

import { getModelIdentifier } from "../helpers"
import { kling3NodeRun } from "../kling-settings"
import { Kling3StudioConfig } from "../kling3-studio-config"
import { Kling3DirectorModal } from "../../kling3-director-modal"
import { RunNodeButton } from "@/components/nodes/run-node-button"
import { useNodeVideoPrice } from "@/hooks/use-seedance-ref-price"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { creditUnits, formatCreditUnits } from "@/lib/credit-units"
import { migrateGenerateVideoNodes } from "@/lib/generate-video-handle-migration"
import { useLocaleStore } from "@/lib/locale-store"
import { workflowEdge, workflowNode } from "@/test-utils/typed-mocks"
import type { ImageToVideoData, WorkflowEdge, WorkflowNode } from "@/types/nodes"

type Settings = Record<string, unknown>
const F = JSON.parse(readFileSync(join(__dirname, "../../../../../../packages/shared/src/__tests__/fixtures/kling3-multi-shot-parity.json"), "utf8")) as {
  cases: Array<{ name: string; settings: Settings; seconds: number; sound: boolean; mode: string; creditId: string }>
  refused: Array<{ name: string; settings: Settings; problem: string }>
}
const NODE_TYPES = ["generate-video", "image-to-video", "text-to-video"] as const
const klingNode = (settings: Settings, type: (typeof NODE_TYPES)[number] = "generate-video") => workflowNode("v", type, { label: "Kling", provider: "kling-3.0", ...settings })
const shots = (...lengths: number[]) => lengths.map((duration) => ({ prompt: "a shot", duration }))

beforeEach(() => {
  useLocaleStore.setState({ locale: "en" })
  useWorkflowStore.getState().clearWorkflow()
})
/** Puts the node on the canvas; reads it back as the panels left it. */
function put(node: WorkflowNode, beside: WorkflowNode[] = [], edges: WorkflowEdge[] = []) {
  useWorkflowStore.setState({ nodes: [node, ...beside], edges, isReadOnly: false })
}
const stored = () => useWorkflowStore.getState().nodes.find((n) => n.id === "v")!
const settingsOf = (node: WorkflowNode) => {
  const { mode, kling3Mode, resolution, sound, kling3Sound } = node.data as Settings
  return { mode, kling3Mode, resolution, sound, kling3Sound }
}

function Panel() {
  const nodes = useWorkflowStore((s) => s.nodes)
  const node = nodes.find((n) => n.id === "v")!
  return (
    <Kling3StudioConfig nodeId="v" data={node.data as unknown as ImageToVideoData} onUpdate={(u) => useWorkflowStore.getState().updateNodeData("v", u)}
      sources={[]} fieldMappings={{}} onMapField={() => {}} nodes={nodes} edges={[]} />
  )
}
const show = (ui: ReactElement) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

/** The two places a Kling 3.0 node is set up, opened on its size, sound and length. */
const SURFACES = [
  { name: "the settings panel", open: () => { const { container } = show(<Panel />); return container.querySelector.bind(container)<HTMLInputElement>("#kling3Sound")! } },
  { name: "the director window", open: () => {
    show(<Kling3DirectorModal isOpen onClose={() => {}} nodeId="v" />)
    fireEvent.click(screen.getByRole("button", { name: /generation settings/i }))
    return document.querySelector<HTMLInputElement>("#directorSound")!
  } },
] as const
const SIZES = { std: "Standard (720p)", pro: "Pro (1080p)", "4K": "4K (Ultra HD)" } as const

describe("a Kling 3.0 node is priced and shown as the clip its run renders", () => {
  it.each(F.cases.map((c) => [c.name, c] as const))("%s", (_name, { settings, seconds, sound, mode, creditId }) => {
    for (const type of NODE_TYPES) {
      const node = klingNode(settings, type)
      expect(getModelIdentifier(node, [], [node]), type).toBe(creditId)
      const run = kling3NodeRun(node.data)
      expect([run.mode, run.clip.durationSec, run.clip.sound], type).toEqual([mode, seconds, sound])
    }
  })

  it.each(F.refused.map((c) => [c.name, c] as const))("shots the run refuses: %s", (_name, { settings, problem }) => {
    expect(kling3NodeRun(klingNode(settings).data).clip.problem).toBe(problem)
  })

  it("multi-shot left on a node of another model changes nothing", () => {
    for (const provider of ["kling", "kling-turbo", "seedance-2-fast"]) {
      const own = klingNode({ provider, duration: 5, sound: true })
      const node = klingNode({ provider, duration: 5, sound: true, multiShot: true, shots: shots(5, 6) })
      expect(getModelIdentifier(node, [], [node]), provider).toBe(getModelIdentifier(own, [], [own]))
    }
  })
})

describe.each(SURFACES)("$name of a Kling 3.0 node", ({ open }) => {
  const SAVED: Array<[string, Settings, keyof typeof SIZES, boolean]> = [
    ["nothing set", {}, "pro", true],
    ["the names its run reads first", { mode: "4K", sound: false }, "4K", false],
    ["the older names", { kling3Mode: "std", kling3Sound: false }, "std", false],
    ["both: the ones its run reads first win", { mode: "std", kling3Mode: "4K", sound: true, kling3Sound: false }, "std", true],
    ["a resolution alone", { resolution: "720P" }, "std", true],
    ["a mode and a resolution that disagree: the mode wins", { mode: "pro", resolution: "720P" }, "pro", true],
  ]
  it.each(SAVED)("shows the size and the sound it runs with: %s", (_name, settings, size, sound) => {
    put(klingNode(settings))
    const soundBox = open()
    expect(screen.getByDisplayValue(SIZES[size])).toBeInTheDocument()
    expect(soundBox.checked).toBe(sound)
  })

  const older = { kling3Mode: "4K", kling3Sound: false, resolution: "1080P", duration: 5 }
  const converted = migrateGenerateVideoNodes([klingNode(older, "image-to-video")], []).nodes[0]!
  it.each([
    ["saved with the older names", klingNode(older)],
    ["converted on load", converted],
  ])("a choice takes effect on a node %s", (_name, node) => {
    put(node)
    expect(getModelIdentifier(stored(), [], [])).toBe("kling-3.0:5s:4k")
    const soundBox = open()

    fireEvent.change(screen.getByDisplayValue(SIZES["4K"]), { target: { value: "std" } })
    expect(settingsOf(stored())).toMatchObject({ mode: "std", kling3Mode: undefined, resolution: "720P" })
    expect(getModelIdentifier(stored(), [], [])).toBe("kling-3.0:5s:720p")
    fireEvent.click(soundBox)
    expect(settingsOf(stored())).toMatchObject({ sound: true, kling3Sound: undefined })
    expect(getModelIdentifier(stored(), [], [])).toBe("kling-3.0:5s:720p:audio")
    expect(soundBox.checked).toBe(true)

    fireEvent.change(screen.getByDisplayValue(SIZES.std), { target: { value: "pro" } })
    expect(settingsOf(stored())).toMatchObject({ mode: "pro", resolution: "1080P" })
    // 4K is a mode only: the resolution stays one the model has.
    fireEvent.change(screen.getByDisplayValue(SIZES.pro), { target: { value: "4K" } })
    expect(settingsOf(stored())).toMatchObject({ mode: "4K", resolution: "1080P" })
    fireEvent.click(soundBox)
    expect(getModelIdentifier(stored(), [], [])).toBe("kling-3.0:5s:4k")
  })

  it("multi-shot on: the sound is on and locked, and the length is the shots' total", () => {
    put(klingNode({ duration: 4, sound: false, multiShot: true, shots: shots(5, 6) }))
    const soundBox = open()
    expect([soundBox.checked, soundBox.disabled]).toEqual([true, true])
    expect(screen.getByText("11s (from shots)")).toBeInTheDocument()
  })

  it("multi-shot on with no shots yet: the length is the node's own", () => {
    put(klingNode({ duration: 7, sound: false, multiShot: true, shots: [] }))
    const soundBox = open()
    expect([soundBox.checked, soundBox.disabled]).toEqual([true, true])
    expect(screen.queryByText(/from shots/)).toBeNull()
    expect(screen.getByDisplayValue("7s")).toBeInTheDocument()
  })

  it("the shots' total is marked when no clip can be made of it", () => {
    for (const [lengths, wrong] of [[[1], true], [[1, 2], false], [[12, 3], false], [[12, 6], true]] as const) {
      put(klingNode({ duration: 5, multiShot: true, shots: shots(...lengths) }))
      open()
      fireEvent.click(screen.getByRole("button", { name: /^shots/i }))
      const total = lengths.reduce((a, b) => a + b, 0)
      const badge = screen.getByText(new RegExp(`^${total}s / 15s`))
      expect(badge.className.includes("text-red-600"), `${total} s`).toBe(wrong)
      cleanup()
    }
  })

  it("shots saved as something that is not a list, which the run refuses, are marked and can be written anew", () => {
    put(klingNode({ duration: 5, multiShot: true, shots: JSON.stringify(shots(5)) }))
    open()
    fireEvent.click(screen.getByRole("button", { name: /^shots/i }))
    expect(screen.getByText(/^5s \/ 15s/).className).toContain("text-red-600")
    fireEvent.click(screen.getByRole("button", { name: /add shot/i }))
    expect((stored().data as Settings).shots).toEqual([{ prompt: "", duration: 3 }])
    expect(kling3NodeRun(stored().data).clip).toEqual({ durationSec: 3, sound: true, fromShots: true })
  })
})

describe("the director window's Run button", () => {
  /** The node's own Run button, priced as its canvas node prices it. */
  function NodeRun() {
    const node = useWorkflowStore((s) => s.nodes.find((n) => n.id === "v")!)
    const { runCredits } = useNodeVideoPrice("v", priceOf(getModelIdentifier(node, useWorkflowStore.getState().edges, useWorkflowStore.getState().nodes)))
    return <RunNodeButton nodeId="v" credits={runCredits} isRunning={false} onRun={() => {}} />
  }
  const list = workflowNode("l", "list", { label: "List", columns: [{ id: "c1", handleId: "col_c1", name: "Prompt" }], rows: [["one"], ["two"], ["three"]] })

  it.each([
    ["3 seconds of 720p without sound", { duration: 3, mode: "std", sound: false }, [], [], "kling-3.0:3s:720p", 1],
    ["saved with the older names", { duration: 15, kling3Mode: "4K" }, [], [], "kling-3.0:15s:4k:audio", 1],
    ["multi-shot", { duration: 4, multiShot: true, shots: shots(3, 3, 3, 3, 3) }, [], [], "kling-3.0:15s:1080p:audio", 1],
    ["repeated", { duration: 10, repeatCount: 4 }, [], [], "kling-3.0:10s:1080p:audio", 4],
    ["run once per item of a wired list", { duration: 10, repeatCount: 2 }, [list], [workflowEdge("l", "v", { sourceHandle: "col_c1", targetHandle: "prompt" })], "kling-3.0:10s:1080p:audio", 6],
  ] as Array<[string, Settings, WorkflowNode[], WorkflowEdge[], string, number]>)("shows the node's own price: %s", (_name, settings, beside, edges, creditId, runs) => {
    put(klingNode(settings, "image-to-video"), beside, edges)
    const credits = priceOf(creditId) * runs
    const { container } = show(<><Kling3DirectorModal isOpen onClose={() => {}} nodeId="v" /><NodeRun /></>)
    expect(screen.getByRole("button", { name: `Run This Node (${formatCreditUnits(credits)})` })).toBeInTheDocument()
    // The window is drawn on the page itself; the node's own button is what stays in the container.
    expect(container.textContent).toContain(`(${creditUnits(credits)} `)
  })

  it("names no price on an install without credits, as the node's own button", () => {
    edition.credits = false
    try {
      put(klingNode({ duration: 3 }))
      const { container } = show(<><Kling3DirectorModal isOpen onClose={() => {}} nodeId="v" /><NodeRun /></>)
      expect(screen.getByRole("button", { name: "Run This Node" })).toBeInTheDocument()
      expect(container.textContent).not.toMatch(/\d/)
    } finally {
      edition.credits = true
    }
  })
})

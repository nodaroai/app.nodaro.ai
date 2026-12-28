import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"

// jsdom doesn't implement Pointer Capture; stub so Radix handlers don't throw.
Object.defineProperty(HTMLElement.prototype, "setPointerCapture", { configurable: true, writable: true, value: () => {} })
Object.defineProperty(HTMLElement.prototype, "releasePointerCapture", { configurable: true, writable: true, value: () => {} })
Object.defineProperty(HTMLElement.prototype, "hasPointerCapture", { configurable: true, writable: true, value: () => false })
Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, writable: true, value: () => {} })

const h = vi.hoisted(() => ({
  nodeType: "generate-image" as string,
  data: { prompt: "a", provider: "nano-banana" } as Record<string, unknown>,
  updateNodeData: vi.fn(),
  // Favorited preset ids — overridden per-test (e.g. the Favorites band test).
  favoriteIds: [] as string[],
}))

vi.mock("@/hooks/use-workflow-store", () => ({
  useWorkflowStore: (sel: (s: unknown) => unknown) =>
    sel({ nodes: [{ id: "n1", type: h.nodeType, data: h.data }], updateNodeData: h.updateNodeData }),
}))

const createMut = vi.fn().mockResolvedValue({ id: "u-new" })
const updateMut = vi.fn().mockResolvedValue({ id: "u1" })
const noop = { mutateAsync: vi.fn(), isPending: false }
vi.mock("@/hooks/queries/use-node-presets-queries", () => ({
  useNodePresets: () => ({
    data: [{ id: "u1", nodeType: "generate-image", name: "My Look", data: { prompt: "z" }, tags: [], sortOrder: 0, createdAt: "", updatedAt: "" }],
    isLoading: false,
  }),
  // The served factory catalog not landed yet: the menu shows the bundled one
  // (node-preset-dropdown-served.test.tsx covers the served catalog).
  useFactoryPresets: () => ({ data: undefined }),
  useNodePresetGroups: () => ({ data: [], isLoading: false }),
  useNodePresetMutations: () => ({
    create: { mutateAsync: createMut, isPending: false },
    update: { mutateAsync: updateMut, isPending: false },
    remove: noop,
    importMany: noop,
    reorder: noop,
    createGroup: noop,
    updateGroup: noop,
    removeGroup: noop,
  }),
  useNodePresetFavorites: () => ({ data: h.favoriteIds }),
  useNodePresetFavoriteMutations: () => ({ add: { mutate: vi.fn() }, remove: { mutate: vi.fn() } }),
}))
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { PresetDropdown, buildPresetApplyPatch, buildPresetMatchPatch, leftoverPresetPromptClear, nodeMatchesPreset } from "../node-preset-dropdown"
import { PRESET_APPLY_CLEAR_KEYS } from "@nodaro/shared/nodes"
import { applyVideoAudioToggle } from "@nodaro/shared/models"
import { getFactoryPresets } from "@nodaro/prompts/presets"

function wrap(ui: ReactNode) {
  const qc = new QueryClient()
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>)
}

describe("PresetDropdown", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.nodeType = "generate-image"
    h.data = { prompt: "a", provider: "nano-banana" }
    h.favoriteIds = []
  })

  it("hides for asset nodes (character)", () => {
    h.nodeType = "character"
    h.data = { description: "x", style: "y" }
    const { container } = wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    expect(container.firstChild).toBeNull()
  })

  it("hides for config-less nodes (sticky-note)", () => {
    h.nodeType = "sticky-note"
    h.data = { label: "hi" }
    const { container } = wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    expect(container.firstChild).toBeNull()
  })

  it("renders an empty-state trigger labeled 'PRESET' when no preset is active", () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    expect(screen.getByRole("button", { name: /presets/i })).toHaveTextContent(/PRESET/)
  })

  it("node variant sizes the trigger to the zoomed node title (11px × zoom)", () => {
    wrap(<PresetDropdown nodeId="n1" variant="node" zoom={2} />)
    const trigger = screen.getByRole("button", { name: /presets/i })
    expect(trigger.style.fontSize).toBe("22px") // 11 * 2 — matches the node title (text-[11px] scaled by zoom)
    expect(trigger.style.height).toBe("36px") // 18 * 2
  })

  it("shows the active preset name and no dirty star when data matches", () => {
    h.data = { prompt: "z", __activePresetId: "u1" }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    const trigger = screen.getByRole("button", { name: /presets/i })
    expect(trigger).toHaveTextContent("My Look")
    expect(trigger).not.toHaveTextContent("*")
  })

  it("shows a dirty star when the config diverges from the active preset", () => {
    h.data = { prompt: "EDITED", __activePresetId: "u1" }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    const trigger = screen.getByRole("button", { name: /presets/i })
    expect(trigger).toHaveTextContent("My Look")
    expect(trigger).toHaveTextContent("*")
  })

  it("save-as-new creates a preset with extracted data and marks it active", async () => {
    h.data = { prompt: "a", generatedResults: [1] } // runtime key must be stripped
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(await screen.findByRole("button", { name: /save as new/i }))
    fireEvent.change(screen.getByPlaceholderText(/preset name/i), { target: { value: "Fresh" } })
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }))
    await waitFor(() =>
      expect(createMut).toHaveBeenCalledWith(
        expect.objectContaining({ nodeType: "generate-image", name: "Fresh", data: { prompt: "a" } }),
      ),
    )
    await waitFor(() => expect(h.updateNodeData).toHaveBeenCalledWith("n1", { __activePresetId: "u-new" }))
  })

  it("selecting a differing preset opens a confirm, then applies on Apply (clearing stale plan state)", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />) // current prompt "a" != preset "z"
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(await screen.findByText(/My Look/i))
    // confirm dialog
    const applyBtn = await screen.findByRole("button", { name: /^apply$/i })
    fireEvent.click(applyBtn)
    // Preset config + active id, plus generated composer-plan state cleared to undefined.
    expect(h.updateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ prompt: "z", __activePresetId: "u1", motionPlan: undefined, lottieUrl: undefined }),
    )
  })

  // Regression: on the node-variant (hover-toolbar) dropdown, selecting a DIFFERING preset
  // closed the popover and reported onOpenChange(false) while the confirm dialog was still
  // pending — so BaseNode unpinned the hover toolbar (isVisible={isHovered || presetMenuOpen}),
  // unmounting the dropdown + its confirm dialog before "Apply" could run. The preset never
  // changed. The dropdown must keep reporting active (true) until the confirm resolves.
  it("node variant stays active (onOpenChange true) while a select-confirm is pending, then applies", async () => {
    const onOpenChange = vi.fn()
    wrap(<PresetDropdown nodeId="n1" variant="node" onOpenChange={onOpenChange} />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(await screen.findByText(/My Look/i)) // differs → popover closes, confirm pending
    expect(onOpenChange).toHaveBeenLastCalledWith(true) // still active → toolbar (and dialog) stay mounted
    fireEvent.click(await screen.findByRole("button", { name: /^apply$/i }))
    expect(h.updateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ prompt: "z", __activePresetId: "u1", motionPlan: undefined }),
    )
    await waitFor(() => expect(onOpenChange).toHaveBeenLastCalledWith(false)) // confirm resolved → inactive
  })

  it("search filters the list", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    await screen.findByText(/My Look/i)
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "cinematic" } })
    expect(screen.queryByText(/My Look/i)).toBeNull()
    expect(screen.getByText(/Cinematic Portrait/i)).toBeInTheDocument()
  })

  it("search finds a factory preset by its id when only the id contains the query", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    await screen.findByText(/My Look/i)
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "pixar" } })
    expect(screen.getByText("3D Animated Film")).toBeInTheDocument()
    expect(screen.queryByText(/Cinematic Portrait/i)).toBeNull()
  })

  it("search does not match the node type every preset's id starts with", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    await screen.findByText(/My Look/i)
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "generate" } })
    expect(screen.queryByText("3D Animated Film")).toBeNull()
    expect(screen.queryByText(/Cinematic Portrait/i)).toBeNull()
  })

  it("renders factory presets as folders, collapsed by default, expanding on click", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    // Folder header is visible; its presets are hidden until expanded.
    const folder = await screen.findByText("Photography & Cinematic")
    expect(screen.queryByText("Cinematic Still")).toBeNull()
    fireEvent.click(folder)
    expect(await screen.findByText("Cinematic Still")).toBeInTheDocument()
  })

  it("lists custom presets above factory", async () => {
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    const my = await screen.findByText("My Presets")
    const factory = screen.getByText("Factory")
    // User section precedes the factory section in the menu.
    expect(my.compareDocumentPosition(factory) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("shows a Favorites band only when the user has favorited presets", async () => {
    // Default (no favorites): the band is absent.
    const { unmount } = wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    await screen.findByText("Factory")
    expect(screen.queryByText("Favorites")).toBeNull()
    unmount()

    // With a favorited factory id, a "Favorites" header surfaces it at the top.
    h.favoriteIds = ["generate-image/cinematic-portrait"]
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    expect(await screen.findByText("Favorites")).toBeInTheDocument()
  })

  it("offers Override only when the active preset is a custom one", async () => {
    h.data = { prompt: "EDITED", __activePresetId: "u1" } // active custom + dirty
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    expect(await screen.findByRole("button", { name: /override/i })).toBeInTheDocument()
  })

  it("Reset to default clears the active preset (after confirm)", async () => {
    h.data = { prompt: "edited", provider: "flux", __activePresetId: "u1" }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(await screen.findByRole("button", { name: /reset to default/i }))
    fireEvent.click(await screen.findByRole("button", { name: /^reset$/i }))
    await waitFor(() => {
      const call = h.updateNodeData.mock.calls.find((c) => "__activePresetId" in ((c[1] as Record<string, unknown>) ?? {}))
      expect(call).toBeTruthy()
      expect((call![1] as Record<string, unknown>).__activePresetId).toBeUndefined()
    })
  })

  it("selecting a preset whose config already matches still clears stale plan state (no confirm)", () => {
    // Node config equals the preset ("z"), but a stale generated plan lingers from a prior run.
    h.data = { prompt: "z", motionPlan: { layers: [] }, lottieUrl: "https://r2/x.json" }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(screen.getByText(/My Look/i)) // matches → no confirm dialog, applied directly
    expect(h.updateNodeData).toHaveBeenCalledWith(
      "n1",
      expect.objectContaining({ __activePresetId: "u1", motionPlan: undefined, lottieUrl: undefined }),
    )
    // It must NOT re-write config fields on the no-change path.
    expect((h.updateNodeData.mock.calls[0]![1] as Record<string, unknown>).prompt).toBeUndefined()
  })

  it("on an Add Captions node, applying a preset clears the caption levers it does not set", async () => {
    h.nodeType = "add-captions"
    h.data = { prompt: "a", backgroundColor: "#FFFFFF", positionY: 20 }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(await screen.findByText(/My Look/i))
    fireEvent.click(await screen.findByRole("button", { name: /^apply$/i }))
    const patch = h.updateNodeData.mock.calls.at(-1)![1] as Record<string, unknown>
    expect(patch.prompt).toBe("z")
    for (const k of ["backgroundColor", "positionY"]) expect(k in patch && patch[k] === undefined, k).toBe(true)
  })

  it("on an Add Captions node, the already-matches path clears stale caption levers and keeps pre/post text", () => {
    h.nodeType = "add-captions"
    h.data = { prompt: "z", backgroundColor: "#FFFFFF", promptPrefix: "PRE" }
    wrap(<PresetDropdown nodeId="n1" variant="panel" />)
    fireEvent.click(screen.getByRole("button", { name: /presets/i }))
    fireEvent.click(screen.getByText(/My Look/i))
    const patch = h.updateNodeData.mock.calls[0]![1] as Record<string, unknown>
    expect("backgroundColor" in patch && patch.backgroundColor === undefined).toBe(true)
    expect("promptPrefix" in patch).toBe(false)
    expect(patch.prompt).toBeUndefined()
  })
})

describe("buildPresetApplyPatch", () => {
  it.each(["veo3.1", "veo3"])("a preset saved on the retired %s applies veo3_lite, keeping its 1080p and reference delivery", async (retired) => {
    const patch = buildPresetApplyPatch({ provider: retired, resolution: "1080p", frameDelivery: "reference", prompt: "z" }, "u-veo", "generate-video")
    expect(patch.provider).toBe("veo3_lite")
    expect(patch.resolution).toBe("1080p")
    // The node's provider snap then finds nothing to move: VEO 3.1 Lite offers both.
    const { generateVideoProviderSnap } = await import("@/lib/generate-video-provider-snap")
    expect(generateVideoProviderSnap(patch, patch.provider as string)).toEqual({})
  })

  it("a Kling 3.0 preset saved with the older names of its size and sound sets the ones the run reads first", () => {
    const patch = buildPresetApplyPatch({ provider: "kling-3.0", kling3Mode: "std", kling3Sound: false }, "u-kling", "generate-video")
    expect(patch).toMatchObject({ mode: "std", sound: false })
    // The names a run reads first win when a preset has both; one with neither names neither.
    expect(buildPresetApplyPatch({ mode: "4K", kling3Mode: "std", sound: true, kling3Sound: false }, "u", "generate-video")).toMatchObject({ mode: "4K", sound: true })
    const neither = buildPresetApplyPatch({ provider: "kling-3.0" }, "u", "generate-video")
    expect(["mode" in neither, "sound" in neither]).toEqual([false, false])
  })

  it("a Kling 3.0 preset whose size is only a resolution sets the size the run reads first; another model's keeps its own", () => {
    for (const type of ["generate-video", "image-to-video", "text-to-video"]) {
      expect(buildPresetApplyPatch({ provider: "kling-3.0", resolution: "720P" }, "u", type), type).toMatchObject({ mode: "std", resolution: "720P" })
      expect(buildPresetApplyPatch({ provider: "kling-3.0", resolution: "1080P" }, "u", type), type).toMatchObject({ mode: "pro", resolution: "1080P" })
      expect("mode" in buildPresetApplyPatch({ provider: "seedance-2", resolution: "720p" }, "u", type), type).toBe(false)
    }
  })

  it("a preset's sound is the one that runs, whatever sound another model left on the node", () => {
    const ran = (presetData: Record<string, unknown>, nodeData: Record<string, unknown>) => {
      const node: Record<string, unknown> = { ...nodeData, ...buildPresetApplyPatch(presetData, "u", "generate-video", { nodeData }) }
      const body: Record<string, unknown> = {}
      applyVideoAudioToggle(body, node.provider as string, { sound: (node.sound ?? node.kling3Sound) as boolean | undefined, generateAudio: node.generateAudio as boolean | undefined })
      return Object.values(body)[0]
    }
    const LEFT = [{}, { sound: true }, { sound: false }, { kling3Sound: true }, { kling3Sound: false }, { generateAudio: true }, { generateAudio: false }]
    // The built-in presets that turn sound on, and one saved with each name.
    const factory = getFactoryPresets("generate-video").map((p) => p.data as Record<string, unknown>).filter((d) => d.generateAudio === true)
    expect(factory.length).toBeGreaterThan(5)
    for (const left of LEFT) {
      for (const preset of factory) expect(ran(preset, { provider: "kling-3.0", ...left }), JSON.stringify(left)).toBe(true)
      for (const on of [true, false]) for (const provider of ["seedance-2-5", "wan-3", "vidu-q4", "kling-3-omni", "pixverse-v6-max"]) {
        for (const saved of [{ generateAudio: on }, { sound: on }, { kling3Sound: on }]) {
          expect(ran({ provider, ...saved }, { provider: "kling-3.0", ...left }), `${provider} ${JSON.stringify([saved, left])}`).toBe(on)
          // A preset that names no model keeps the node's.
          expect(ran(saved, { provider, ...left }), `${provider} ${JSON.stringify([saved, left])}`).toBe(on)
        }
      }
    }
  })

  it("a preset that says no sound the model reads leaves the node's as it is", () => {
    const patch = (presetData: Record<string, unknown>, nodeData: Record<string, unknown>) => buildPresetApplyPatch(presetData, "u", "generate-video", { nodeData })
    for (const key of ["sound", "kling3Sound", "generateAudio"]) expect(patch({ provider: "seedance-2-5" }, { sound: false }), key).not.toHaveProperty(key)
    // Kling 3.0 reads `sound` alone: a preset's `generateAudio` says nothing there.
    expect(patch({ provider: "kling-3.0", generateAudio: true }, { sound: false })).not.toHaveProperty("sound")
  })

  it("a node matches a Kling preset by the size and sound it runs with, whichever names say them", () => {
    const std = { provider: "kling-3.0", kling3Mode: "std", kling3Sound: false }
    for (const node of [std, { provider: "kling-3.0", mode: "std", sound: false }, buildPresetApplyPatch(std, "u", "generate-video")]) {
      expect(nodeMatchesPreset(node, std, "generate-video")).toBe(true)
    }
    // The older names still say what the preset does, but the run reads the others.
    expect(nodeMatchesPreset({ ...std, mode: "pro" }, std, "generate-video")).toBe(false)
    expect(nodeMatchesPreset({ ...std, sound: true }, std, "generate-video")).toBe(false)
    expect(nodeMatchesPreset({ provider: "kling-3.0", mode: "4K", resolution: "720P" }, { provider: "kling-3.0", resolution: "720P" }, "generate-video")).toBe(false)
  })

  it("a Motion Transfer preset on Kling 3.0 sets its resolution and no mode, which that node neither reads nor changes", () => {
    const at = (resolution: string) => ({ provider: "kling-3.0", resolution, characterOrientation: "video" })
    const patch = buildPresetApplyPatch(at("720p"), "u", "motion-transfer")
    expect(patch).toMatchObject(at("720p"))
    expect("mode" in patch).toBe(false)
    // A resolution picked by hand afterwards is the preset of that resolution.
    const node = { ...patch, resolution: "1080p" }
    expect(nodeMatchesPreset(node, at("1080p"), "motion-transfer")).toBe(true)
    expect(nodeMatchesPreset(node, at("720p"), "motion-transfer")).toBe(false)
  })

  it("clears every generated plan field to undefined, beneath the preset's config + active id", () => {
    const patch = buildPresetApplyPatch({ prompt: "z", provider: "flux" }, "u1")
    for (const k of PRESET_APPLY_CLEAR_KEYS) expect(patch[k], `${k} not cleared`).toBeUndefined()
    expect(patch.prompt).toBe("z")
    expect(patch.provider).toBe("flux")
    expect(patch.__activePresetId).toBe("u1")
  })

  it("lets preset data override a clear key (spread order: clear → preset → marker)", () => {
    // No factory preset does this today, but the contract must hold by construction.
    const patch = buildPresetApplyPatch({ motionPlan: { layers: [1] } }, "u2")
    expect(patch.motionPlan).toEqual({ layers: [1] })
    expect(patch.__activePresetId).toBe("u2")
  })

  it("includes motionPlan + lottieUrl among the cleared keys", () => {
    const patch = buildPresetApplyPatch({ prompt: "x" }, "u3")
    expect("motionPlan" in patch && patch.motionPlan === undefined).toBe(true)
    expect("lottieUrl" in patch && patch.lottieUrl === undefined).toBe(true)
  })

  // Prompt pre/post text. A preset that owns prompt content (prompt and/or an affix) replaces the
  // node's affixes; a settings-only preset must not touch them. `prompt` is never cleared — only
  // overwritten when the preset ships it, so a preset shipping only affixes keeps what you typed.
  it("a prompt-shipping preset clears BOTH affixes (no stale prefix wrapping the new prompt)", () => {
    const patch = buildPresetApplyPatch({ prompt: "x" }, "u4")
    expect("promptPrefix" in patch).toBe(true)
    expect(patch.promptPrefix).toBeUndefined()
    expect("promptSuffix" in patch).toBe(true)
    expect(patch.promptSuffix).toBeUndefined()
    expect(patch.prompt).toBe("x")
  })

  it("an affix-only preset sets its own affix, clears the other, and leaves `prompt` unnamed", () => {
    const patch = buildPresetApplyPatch({ promptPrefix: "PRE" }, "u5")
    expect(patch.promptPrefix).toBe("PRE")
    expect("promptSuffix" in patch).toBe(true)
    expect(patch.promptSuffix).toBeUndefined()
    // The node's typed prompt must survive: absent from the patch, not cleared by it.
    expect("prompt" in patch).toBe(false)
  })

  it("a settings-only preset names no affix key at all (leaves the user's pre/post text alone)", () => {
    const patch = buildPresetApplyPatch({ provider: "flux" }, "u6")
    expect("promptPrefix" in patch).toBe(false)
    expect("promptSuffix" in patch).toBe(false)
    expect("prompt" in patch).toBe(false)
    expect(patch.provider).toBe("flux")
  })

  it("the no-config-change path (empty preset data) touches neither prompt nor affixes", () => {
    const patch = buildPresetApplyPatch({}, "u7")
    expect("promptPrefix" in patch).toBe(false)
    expect("promptSuffix" in patch).toBe(false)
    expect("prompt" in patch).toBe(false)
    expect(patch.__activePresetId).toBe("u7")
  })

  it("passes the node type through: a caption preset clears the caption levers it does not set", () => {
    const patch = buildPresetApplyPatch(
      { style: "subtitle", position: "bottom", fontSize: 32, color: "#FFFFFF", autoTranscribe: true },
      "add-captions/clean-subtitles",
      "add-captions",
    )
    for (const k of ["backgroundColor", "look", "positionY", "fontWeight", "maxWordsPerLine"]) {
      expect(k in patch, `${k} not named`).toBe(true)
      expect(patch[k]).toBeUndefined()
    }
    expect(patch.style).toBe("subtitle")
  })

  it("without a node type clears no caption lever (as before)", () => {
    expect("backgroundColor" in buildPresetApplyPatch({ style: "subtitle" }, "x")).toBe(false)
  })
})

describe("buildPresetMatchPatch", () => {
  it("the no-change path clears only lever-group keys, never the affixes or the config", () => {
    const patch = buildPresetMatchPatch({ prompt: "z", style: "subtitle" }, "u8", "add-captions")
    expect("backgroundColor" in patch && patch.backgroundColor === undefined).toBe(true)
    for (const k of ["promptPrefix", "promptSuffix", "prompt", "style"]) expect(k in patch, k).toBe(false)
    expect(patch.__activePresetId).toBe("u8")
    for (const k of PRESET_APPLY_CLEAR_KEYS) expect(patch[k], `${k} not cleared`).toBeUndefined()
  })
})

// A preset that ships only pre/post text, applied over a preset that wrote the prompt (Remove Faces after
// Cinematic Still): the previous preset's prompt is not the user's and must not run inside the new instruction.
describe("leftoverPresetPromptClear", () => {
  const STILL = { provider: "gpt-image-2", prompt: "cinematic film still of {subject || a detective}" }
  const REMOVE_FACES = { provider: "gpt-image-2", promptPrefix: "remove persons faces from {image:1}, keep everything else the same" }

  it("empties the prompt the previous preset wrote, word for word", () => {
    expect(leftoverPresetPromptClear(REMOVE_FACES, { nodeData: { prompt: STILL.prompt }, previousPresetData: STILL })).toEqual({ prompt: "" })
    const patch = buildPresetApplyPatch(REMOVE_FACES, "remove-faces", "generate-image", { nodeData: { prompt: STILL.prompt }, previousPresetData: STILL })
    expect(patch.prompt).toBe("")
    expect(patch.promptPrefix).toBe(REMOVE_FACES.promptPrefix)
  })

  it("keeps a prompt the user typed or edited", () => {
    expect(leftoverPresetPromptClear(REMOVE_FACES, { nodeData: { prompt: STILL.prompt + " at dawn" }, previousPresetData: STILL })).toEqual({})
    expect(leftoverPresetPromptClear(REMOVE_FACES, { nodeData: { prompt: "my own words" } })).toEqual({})
  })

  it("clears nothing for a preset that ships its own prompt, or no prompt content at all", () => {
    expect(leftoverPresetPromptClear({ prompt: "new" , promptPrefix: "x" }, { nodeData: { prompt: STILL.prompt }, previousPresetData: STILL })).toEqual({})
    expect(leftoverPresetPromptClear({ provider: "flux" }, { nodeData: { prompt: STILL.prompt }, previousPresetData: STILL })).toEqual({})
  })

  it("covers each prompt body a node type uses", () => {
    expect(leftoverPresetPromptClear({ promptSuffix: "y" }, { nodeData: { editPrompt: "a", scenePrompt: "b" }, previousPresetData: { editPrompt: "a", scenePrompt: "c" } })).toEqual({ editPrompt: "" })
  })
})

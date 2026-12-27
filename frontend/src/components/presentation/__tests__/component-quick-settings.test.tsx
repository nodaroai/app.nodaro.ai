import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import type { ExposedSetting } from "@nodaro/shared/apps"
import { LIP_SYNC_PROVIDERS, lipSyncResolutionChoices } from "@nodaro/shared/models"
import { workflowNode } from "@/test-utils/typed-mocks"
import { getExposableFields } from "../exposable-fields"
import { componentSetting, quickExposedSetting, settingsOfPublishedNodes, ComponentQuickSetting } from "../component-quick-settings"

/**
 * A component publishes a strip-derived field as an ExposedSetting carrying what the consuming workflow's card
 * needs to behave like the app card: the node type (to find the strip control) and the node's settings the
 * option list reads (its model, Draft, …) — never its prompt or results. The consuming card then offers the
 * options of the model the component will run, and snaps a value that model cannot take.
 */
const field = (type: string, key: string) => getExposableFields(type).find((f) => f.key === key)!

describe("quickExposedSetting — what a component publishes for a strip-derived field", () => {
  it("a model-dependent field is published, with the settings its options read", () => {
    const s = quickExposedSetting(field("video-to-video", "v2vResolution"), { id: "v2v", type: "video-to-video", data: { provider: "seedance-2-5", v2vResolution: "720p", prompt: "secret creator prompt" } }, "Restyle — Resolution")
    expect(s).toMatchObject({ nodeId: "v2v", field: "v2vResolution", type: "select", defaultValue: "720p", quick: { nodeType: "video-to-video" } })
    expect(s.quick!.context).toMatchObject({ provider: "seedance-2-5" })
    expect(JSON.stringify(s)).not.toContain("secret creator prompt")
    expect(s.options).toBeUndefined()
  })

  it("an unset field publishes the value the node runs as", () => {
    const s = quickExposedSetting(field("video-to-video", "provider"), { id: "v2v", type: "video-to-video", data: {} }, "Restyle — Model")
    expect(s.defaultValue).toBe("seedance-2-5")
    // A fixed list keeps its options and typed allowed values.
    expect(s.allowedValues).toContain("seedance-2-5")
    expect(s.allowedValues).toContain("wan")
  })

  it("a numeric fixed list keeps numbers", () => {
    const s = quickExposedSetting(field("assemble-narrated-video", "voiceVolume"), { id: "anv", type: "assemble-narrated-video", data: { voiceVolume: 100 } }, "Mix — Voice")
    expect(s.allowedValues).toContain(100)
  })
})

/** A component's defaults and its card's choices are the clip its run makes, as the node's own strip shows it. */
describe("a Generate Video size and length a component publishes", () => {
  const video = (data: Record<string, unknown>) => ({ id: "gv", type: "generate-video", data })
  const publish = (key: string, data: Record<string, unknown>) => quickExposedSetting(field("generate-video", key), video(data), key)

  it("an unset length publishes the model's default, as a number, and a stale size the one that renders", () => {
    expect(publish("duration", { provider: "minimax-h3" }).defaultValue).toBe(6)
    expect(publish("duration", { provider: "minimax-h3", duration: 8 }).defaultValue).toBe(8)
    expect(publish("resolution", { provider: "seedance-2-fast", resolution: "1080p" }).defaultValue).toBe("720p")
  })

  it("Kling 3.0: publishes the size of the quality saved, with the quality beside it", () => {
    const s = publish("resolution", { provider: "kling-3.0", resolution: "720P", mode: "pro" })
    expect(s.defaultValue).toBe("1080P")
    expect(s.quick!.context).toMatchObject({ provider: "kling-3.0", mode: "pro" })
    // The consumer's own size shows as chosen: the run sets the quality that renders it.
    const node = workflowNode("gv", "generate-video", { provider: "kling-3.0", resolution: "720P", mode: "pro" })
    const shownFor = (values: Record<string, string>, published: typeof node | undefined) => {
      const { unmount } = render(<ComponentQuickSetting setting={s} settings={[s]} node={published} values={values} onChange={vi.fn()} />)
      const text = screen.getByRole("combobox", { name: "resolution" }).textContent
      unmount()
      return text
    }
    // Before the published node is read, and after.
    for (const published of [undefined, node]) {
      expect(shownFor({}, published)).toBe("1080P")
      expect(shownFor({ "gv:resolution": "720P" }, published)).toBe("720P")
    }
  })

  it("a component published without the node's quality shows the size its node makes, once the node is read", () => {
    const older: ExposedSetting = { nodeId: "gv", field: "resolution", label: "Size", type: "select", defaultValue: "1080P", quick: { nodeType: "generate-video", context: { provider: "kling-3.0" } } }
    const read = (data: Record<string, unknown>) => settingsOfPublishedNodes([older], [workflowNode("gv", "generate-video", { provider: "kling-3.0", resolution: "1080P", ...data })])[0]
    expect(read({ mode: "std" })).toEqual({ ...older, defaultValue: "720P", quick: { nodeType: "generate-video", context: expect.objectContaining({ provider: "kling-3.0", mode: "std" }) } })
    expect(read({ mode: "4K" })?.defaultValue).toBe("4K")
    // A setting whose node is not there, or that already says it, is as it was.
    expect(settingsOfPublishedNodes([older], [])).toEqual([older])
    const fresh = [publish("resolution", { provider: "kling-3.0", resolution: "1080P", mode: "std" })]
    expect(settingsOfPublishedNodes(fresh, [workflowNode("gv", "generate-video", { provider: "kling-3.0", resolution: "1080P", mode: "std" })])).toBe(fresh)
  })

  it("another model picked in the workflow shows its own length for a component that saved none, not the published model's", () => {
    const data = { provider: "kling-3.0" }
    const settings = [componentSetting(field("generate-video", "provider"), video(data), "Model")!, publish("duration", data)]
    const shownFor = (values: Record<string, unknown>) => {
      const { unmount } = render(<ComponentQuickSetting setting={settings[1]!} settings={settings} node={workflowNode("gv", "generate-video", { provider: "kling-3.0" })} values={values} onChange={vi.fn()} />)
      const text = screen.getByRole("combobox", { name: "duration" }).textContent
      unmount()
      return text
    }
    expect(shownFor({})).toBe("5s")
    expect(shownFor({ "gv:provider": "minimax-h3" })).toBe("6s")
    expect(shownFor({ "gv:provider": "minimax-h3", "gv:duration": 10 })).toBe("10s")
  })
})

/** Lip Sync's Resolution on a component: the sizes of the component's own model, or of the one the workflow picked. */
describe("Lip Sync's Resolution on a component", () => {
  const publish = (key: string, data: Record<string, unknown>) => componentSetting(field("lip-sync", key), { id: "ls", type: "lip-sync", data }, key === "resolution" ? "Resolution" : key)!
  const card = (data: Record<string, unknown>, values: Record<string, unknown> = {}, settings = [publish("resolution", data)], read = true) => {
    const onChange = vi.fn()
    const view = render(<ComponentQuickSetting setting={settings[0]!} settings={settings} node={read ? workflowNode("ls", "lip-sync", data) : undefined} values={values} onChange={onChange} />)
    return { ...view, onChange }
  }
  const offered = async () => {
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Resolution" }), { key: "Enter" })
    return (await screen.findAllByRole("option")).map((o) => o.textContent)
  }

  it("is published with the sizes its own model renders, every model", () => {
    for (const provider of LIP_SYNC_PROVIDERS) {
      const sizes = [...(lipSyncResolutionChoices(provider)?.values ?? [])]
      expect(publish("resolution", { provider, resolution: "720p" }), provider).toEqual({
        nodeId: "ls", field: "resolution", label: "Resolution", type: "select", defaultValue: "720p",
        allowedValues: sizes, options: sizes.map((r) => ({ value: r, label: r })), quick: { nodeType: "lip-sync", context: { provider } },
      })
    }
    // A node that names no model: the one it runs.
    expect(publish("resolution", { resolution: "720p" }).quick!.context).toEqual({ provider: "kling-avatar" })
  })

  it("offers those sizes alone, before the published node is read and after, and writes the one picked", async () => {
    for (const read of [false, true]) {
      const { onChange, unmount } = card({ provider: "infinitalk", resolution: "720p" }, {}, undefined, read)
      expect(await offered(), `read: ${read}`).toEqual(["480p", "720p"])
      fireEvent.keyDown(screen.getByRole("option", { name: "480p" }), { key: "Enter" })
      expect(onChange).toHaveBeenLastCalledWith({ "ls:resolution": "480p" })
      unmount()
    }
  })

  it("follows a model picked in the workflow: its sizes, a size it lacks moved to one it has, none for a model that takes none", async () => {
    const data = { provider: "infinitalk", resolution: "720p" }
    const settings = [publish("resolution", data), publish("provider", data)]
    const seedance = card(data, { "ls:provider": "seedance-2" }, settings)
    expect(await offered()).toEqual([...lipSyncResolutionChoices("seedance-2")!.values])
    seedance.unmount()
    const moved = card(data, { "ls:provider": "infinitalk", "ls:resolution": "1440p" }, settings)
    expect(moved.onChange).toHaveBeenCalledWith({ "ls:resolution": "720p" })
    moved.unmount()
    const none = card(data, { "ls:provider": "omnihuman-2-0", "ls:resolution": "720p" }, settings)
    expect(none.container).toBeEmptyDOMElement()
    expect(none.onChange).toHaveBeenCalledWith({ "ls:resolution": null })
  })

  it("a component published with every model's sizes gets its model's, once the node is read", () => {
    const sizes = ["480p", "720p", "1080p", "1440p", "4k"]
    const older: ExposedSetting = { nodeId: "ls", field: "resolution", label: "Resolution", type: "select", defaultValue: "720p", allowedValues: sizes, options: sizes.map((r) => ({ value: r, label: r })) }
    const [now] = settingsOfPublishedNodes([older], [workflowNode("ls", "lip-sync", { provider: "kling-avatar", resolution: "720p" })])
    expect(now).toEqual({ ...older, quick: { nodeType: "lip-sync", context: { provider: "kling-avatar" } } })
  })
})

describe("ComponentQuickSetting — the consuming workflow's card", () => {
  const settings: ExposedSetting[] = [
    quickExposedSetting(field("video-to-video", "provider"), { id: "v2v", type: "video-to-video", data: { provider: "wan" } }, "Model"),
    quickExposedSetting(field("video-to-video", "v2vResolution"), { id: "v2v", type: "video-to-video", data: { provider: "wan", v2vResolution: "720p" } }, "Resolution"),
  ]

  const node = workflowNode("v2v", "video-to-video", { provider: "wan", v2vResolution: "720p" })

  it("follows the component's chosen model, and snaps a value it cannot take", () => {
    const onChange = vi.fn()
    // The consumer switched the model to runway-aleph, which has no resolution lever: the value is cleared.
    const values = { "v2v:provider": "runway-aleph", "v2v:v2vResolution": "720p" }
    const card = (published: typeof node | undefined) => <ComponentQuickSetting setting={settings[1]!} settings={settings} node={published} values={values} onChange={onChange} />
    // Not before the published node is read: until then the card does not know what the component holds.
    const { container, rerender } = render(card(undefined))
    expect(container).toBeEmptyDOMElement()
    expect(onChange).not.toHaveBeenCalled()
    rerender(card(node))
    expect(container).toBeEmptyDOMElement()
    expect(onChange).toHaveBeenCalledWith({ "v2v:v2vResolution": null })
  })

  it("writes a choice for every published setting the choice touches", async () => {
    const onChange = vi.fn()
    const values = { "v2v:provider": "wan" }
    render(<ComponentQuickSetting setting={settings[1]!} settings={settings} node={node} values={values} onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Resolution" }), { key: "Enter" })
    fireEvent.keyDown(await screen.findByRole("option", { name: "1080p" }), { key: "Enter" })
    expect(onChange).toHaveBeenLastCalledWith({ "v2v:v2vResolution": "1080p" })
  })
})

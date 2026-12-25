import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { ConfigFieldRenderer } from "../config-field-renderer"
import { QuickFieldCard } from "../quick-field-card"
import { getQuickConfigs, resolveQuickConfigOptions, type NodeQuickConfigControl } from "@/components/nodes/node-quick-configs"

/**
 * The app card for a field derived from a quick-strip control. It offers the strip's options for the node's
 * CURRENT data (the run's own values on top of the saved node), writes what the strip writes (a projection may
 * set several fields — Draft also pins 480p), and snaps a value the current model cannot take, so an app run
 * that changed the model never carries the old model's resolution into the route's enum.
 */
const control = (type: string, field: string): NodeQuickConfigControl =>
  getQuickConfigs(type).find((c) => c.field === field)!

async function choose(name: string, option: string) {
  fireEvent.keyDown(screen.getByRole("combobox", { name }), { key: "Enter" })
  fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" })
}

describe("QuickFieldCard", () => {
  it("offers the current model's options and writes the chosen one", async () => {
    const onPatch = vi.fn()
    const c = control("video-to-video", "v2vResolution")
    render(<QuickFieldCard control={c} nodeData={{ provider: "wan", v2vResolution: "720p" }} onPatch={onPatch} />)
    await choose(c.ariaLabel, "1080p")
    expect(onPatch).toHaveBeenLastCalledWith({ v2vResolution: "1080p" })
  })

  it("writes the control's projection: Draft also pins the draft resolution", async () => {
    const onPatch = vi.fn()
    const c = control("video-to-video", "draft")
    render(<QuickFieldCard control={c} nodeData={{ provider: "seedance-2-5" }} onPatch={onPatch} />)
    const draftLabel = (typeof c.options === "function" ? c.options({ provider: "seedance-2-5" }) : c.options).find((o) => o.value === "draft")!.label
    await choose(c.ariaLabel, draftLabel)
    expect(onPatch).toHaveBeenLastCalledWith({ draft: true, v2vResolution: "480p" })
  })

  it("snaps a value the current model cannot take", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("video-to-video", "v2vResolution")} nodeData={{ provider: "wan", v2vResolution: "480p" }} onPatch={onPatch} />)
    expect(onPatch).toHaveBeenCalledWith({ v2vResolution: expect.any(String) })
    expect(onPatch.mock.calls[0]![0].v2vResolution).not.toBe("480p")
  })

  it("renders nothing, and clears the value, when the model has no such lever", () => {
    const onPatch = vi.fn()
    const { container } = render(
      <QuickFieldCard control={control("video-to-video", "v2vResolution")} nodeData={{ provider: "runway-aleph", v2vResolution: "720p" }} onPatch={onPatch} />,
    )
    expect(container).toBeEmptyDOMElement()
    expect(onPatch).toHaveBeenCalledWith({ v2vResolution: undefined })
  })

  it("holds an UNSET field to a restriction: a node that would run as a disallowed model gets the first allowed one", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("video-to-video", "provider")} nodeData={{}} allowedValues={["wan-videoedit"]} onPatch={onPatch} />)
    expect(onPatch).toHaveBeenCalledWith({ provider: "wan-videoedit" })
  })

  it("leaves an unset field alone when what it runs as is allowed", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("video-to-video", "provider")} nodeData={{}} allowedValues={["wan", "seedance-2-5"]} onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("never writes while read-only", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={control("video-to-video", "v2vResolution")} nodeData={{ provider: "wan", v2vResolution: "480p" }} readOnly onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("shows an in-range custom value the presets do not list", () => {
    const c = control("generate-video-pro", "duration")
    render(<QuickFieldCard control={c} nodeData={{ duration: 46 }} onPatch={vi.fn()} />)
    expect(screen.getByRole("combobox", { name: c.ariaLabel })).toHaveTextContent("46s")
  })
})

describe("QuickFieldCard keeps a retired model a saved node still runs", () => {
  // gemini-3.7-flash is retired: no menu offers it, but a node that stored it keeps running it.
  const llm = () => control("image-to-text", "llmModel")
  const saved = { llmModel: "gemini-3.7-flash" }

  it("never rewrites it, and labels it, when the publisher set no restriction", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={llm()} nodeData={saved} onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
    expect(screen.getByRole("combobox", { name: llm().ariaLabel })).toHaveTextContent("Gemini 3.7 Flash")
  })

  it("never rewrites it when the restriction allows it", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={llm()} nodeData={saved} allowedValues={["gemini-3.7-flash", "gemini-3.8-flash"]} onPatch={onPatch} />)
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("snaps it like any stale value when the restriction rules it out", () => {
    const onPatch = vi.fn()
    render(<QuickFieldCard control={llm()} nodeData={saved} allowedValues={["gemini-3.8-flash"]} onPatch={onPatch} />)
    expect(onPatch).toHaveBeenCalledWith({ llmModel: "gemini-3.8-flash" })
  })
})

describe("ConfigFieldRenderer renders a derived field with the quick card", () => {
  it("Video to Video's Draft field writes both fields through onPatch", async () => {
    const onPatch = vi.fn()
    const onChange = vi.fn()
    const c = control("video-to-video", "draft")
    render(
      <ConfigFieldRenderer nodeType="video-to-video" field="draft" value={undefined} nodeData={{ provider: "seedance-2-5" }} onChange={onChange} onPatch={onPatch} />,
    )
    const draftLabel = (typeof c.options === "function" ? c.options({ provider: "seedance-2-5" }) : c.options).find((o) => o.value === "draft")!.label
    await choose(c.ariaLabel, draftLabel)
    expect(onPatch).toHaveBeenLastCalledWith({ draft: true, v2vResolution: "480p" })
  })

  it("without onPatch it writes the field's own value through onChange", async () => {
    const onChange = vi.fn()
    const c = control("video-to-video", "v2vResolution")
    render(
      <ConfigFieldRenderer nodeType="video-to-video" field="v2vResolution" value="720p" nodeData={{ provider: "wan", v2vResolution: "720p" }} onChange={onChange} />,
    )
    await choose(c.ariaLabel, "1080p")
    expect(onChange).toHaveBeenLastCalledWith("1080p")
  })
})

describe("the editor's Present tab never writes a correction into the saved node (autoCorrect off)", () => {
  it("a stale strip-derived value is left alone", () => {
    const onPatch = vi.fn()
    const onChange = vi.fn()
    render(
      <ConfigFieldRenderer nodeType="video-to-video" field="v2vResolution" value="480p" nodeData={{ provider: "wan", v2vResolution: "480p" }} onChange={onChange} onPatch={onPatch} autoCorrect={false} />,
    )
    expect(onPatch).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("a restriction does not force an unset value either", () => {
    const onPatch = vi.fn()
    render(
      <ConfigFieldRenderer nodeType="video-to-video" field="provider" value={undefined} nodeData={{}} onChange={vi.fn()} onPatch={onPatch} allowedValues={["seedance-2-5"]} autoCorrect={false} />,
    )
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("a node's own renderer does not auto-reset either", () => {
    const onChange = vi.fn()
    render(
      <ConfigFieldRenderer nodeType="generate-image" field="quality" value="not-a-quality" nodeData={{ provider: "gpt-image", quality: "not-a-quality" }} onChange={onChange} autoCorrect={false} />,
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it("with autoCorrect on (a run), the same stale value is corrected", () => {
    const onChange = vi.fn()
    render(
      <ConfigFieldRenderer nodeType="generate-image" field="quality" value="not-a-quality" nodeData={{ provider: "gpt-image", quality: "not-a-quality" }} onChange={onChange} />,
    )
    expect(onChange).toHaveBeenCalled()
  })
})

describe("a cleared lever reaches the run as a clear", () => {
  it("patchAsRunValues turns undefined into null (JSON keeps it; the server's merge drops the key)", async () => {
    const { patchAsRunValues } = await import("../helpers")
    expect(patchAsRunValues({ v2vResolution: undefined, provider: "runway-aleph" })).toEqual({ v2vResolution: null, provider: "runway-aleph" })
    expect(JSON.parse(JSON.stringify(patchAsRunValues({ draft: undefined })))).toEqual({ draft: null })
  })

  it("the card reads a null run value as unset", () => {
    const c = control("video-to-video", "provider")
    render(<QuickFieldCard control={c} nodeData={{ provider: null }} onPatch={vi.fn()} />)
    // Unset reads as the model the node runs as (Seedance 2.5 Edit).
    expect(screen.getByRole("combobox", { name: c.ariaLabel })).toHaveTextContent(/seedance 2\.5 edit/i)
  })
})

describe("a pick on a strip-derived card forgets the retired model the node was saved on, as the strip's does", () => {
  // No node type with such a card is saved on a retired model today (those that are declare their model field
  // themselves: model-card-retired-choice.test.tsx). The rule here is the one a type that joins them gets.
  const HELD = { provider: "wan", __retiredChoices: { provider: "veo3.1" } }

  it("another model picked, in the pick's own write; the model it runs picked again, in a write of its own", async () => {
    const onPatch = vi.fn()
    const c = control("video-to-video", "provider")
    render(<QuickFieldCard control={c} nodeData={HELD} onPatch={onPatch} />)
    const label = (value: string) => resolveQuickConfigOptions(c, HELD).find((o) => o.value === value)!.label
    await choose(c.ariaLabel, label("wan"))
    expect(onPatch.mock.calls).toEqual([[{ __retiredChoices: undefined }]])
    await choose(c.ariaLabel, label("wan-videoedit"))
    expect(onPatch).toHaveBeenLastCalledWith(expect.objectContaining({ provider: "wan-videoedit", __retiredChoices: undefined }))
  })
})

describe("a run's inputs never carry the node's memory of a retired model", () => {
  // The editor's display memory (lib/retired-choices.ts), no run's input. The cards that write through this, on their
  // surfaces: model-card-retired-choice.test.tsx, app-runner/__tests__/mobile-app-shell-run-input-patch.test.tsx.
  it.each([
    [{ provider: "kling-4", __retiredChoices: undefined }, { provider: "kling-4" }],
    [{ __retiredChoices: { provider: "veo3.1" } }, {}],
    [{ __retiredChoices: { model: "fast" } }, {}],
    [{ model: "lite", __retiredChoices: undefined }, { model: "lite" }],
  ])("patchAsRunValues(%o) is %o", async (patch, run) => {
    const { patchAsRunValues } = await import("../helpers")
    // `toStrictEqual`: a key left out, not one held as undefined.
    expect(patchAsRunValues(patch)).toStrictEqual(run)
  })
})

describe("Custom… for a lever with a custom range (as on the strip)", () => {
  it("offers Custom…, and a number typed there is written as a number", async () => {
    const onPatch = vi.fn()
    const c = control("generate-video-pro", "duration")
    render(<QuickFieldCard control={c} nodeData={{ duration: 8 }} onPatch={onPatch} />)
    await choose(c.ariaLabel, "Custom…")
    const input = screen.getByRole("spinbutton", { name: `${c.ariaLabel} (custom value)` })
    fireEvent.change(input, { target: { value: "46" } })
    fireEvent.blur(input)
    expect(onPatch).toHaveBeenLastCalledWith({ duration: 46 })
  })

  it("a lever without a custom range has no Custom…", async () => {
    const c = control("video-to-video", "v2vResolution")
    render(<QuickFieldCard control={c} nodeData={{ provider: "wan" }} onPatch={vi.fn()} />)
    fireEvent.keyDown(screen.getByRole("combobox", { name: c.ariaLabel }), { key: "Enter" })
    await screen.findAllByRole("option")
    expect(screen.queryByRole("option", { name: "Custom…" })).toBeNull()
  })
})

/**
 * A published app's Resolution card on Lip Sync: it lists the sizes the CHOSEN model renders, from the table the
 * node's panel and the server read (`lipSyncResolutionChoices`), so the size picked is the one rendered and charged:
 * InfiniTalk's are 480p and 720p, not one list for every model.
 */
import { createContext, useContext } from "react"
import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { LIP_SYNC_PROVIDERS, lipSyncResolutionChoices, lipSyncResolutions } from "@nodaro/shared/models"
import { ConfigFieldRenderer } from "../config-field-renderer"
import { getExposableFields } from "../exposable-fields"

// The Radix select as plain buttons: each item calls back with the string value it carries.
const SelectCtx = createContext<(v: string) => void>(() => {})
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }: { value?: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
    <SelectCtx.Provider value={onValueChange}>
      <div data-testid="select" data-select-value={value}>{children}</div>
    </SelectCtx.Provider>
  ),
  SelectTrigger: ({ children, ...rest }: { children: React.ReactNode }) => <button type="button" {...rest}>{children}</button>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ value, children }: { value: string; children: React.ReactNode }) => {
    const onPick = useContext(SelectCtx)
    return (
      <button type="button" data-item={value} onClick={() => onPick(value)}>
        {children}
      </button>
    )
  },
}))

function card(nodeData: Record<string, unknown>, props: { allowedValues?: Array<string | number | boolean>; autoCorrect?: boolean } = {}) {
  const [onChange, onPatch] = [vi.fn(), vi.fn()]
  const { container, unmount } = render(
    <ConfigFieldRenderer nodeType="lip-sync" field="resolution" value={nodeData.resolution} nodeData={nodeData} onChange={onChange} onPatch={onPatch} {...props} />,
  )
  return { container, unmount, onChange, onPatch, offered: [...container.querySelectorAll("[data-item]")].map((b) => b.getAttribute("data-item")) }
}

describe("Lip Sync's Resolution card in a published app", () => {
  it("lists the chosen model's sizes, every model", () => {
    for (const provider of LIP_SYNC_PROVIDERS) {
      const choices = lipSyncResolutionChoices(provider)
      const { offered, container, onPatch, unmount } = card({ provider, resolution: choices?.def })
      expect(offered, provider).toEqual([...(choices?.values ?? [])])
      if (!choices) expect(container, provider).toBeEmptyDOMElement()
      expect(onPatch, provider).not.toHaveBeenCalled()
      unmount()
    }
  })

  it("InfiniTalk: 480p can be picked, and a 1080p left from another model becomes the 720p it renders", () => {
    const { offered, onChange } = card({ provider: "infinitalk", resolution: "720p" })
    expect(offered).toEqual(["480p", "720p"])
    fireEvent.click(screen.getByText("480p"))
    expect(onChange).toHaveBeenCalledWith("480p")
    expect(card({ provider: "infinitalk", resolution: "1080p" }).onChange).toHaveBeenCalledWith("720p")
  })

  it("a model that takes no size has no card, and one left from another model is cleared from the run", () => {
    const { container, onPatch } = card({ provider: "omnihuman-2-0", resolution: "1080p" })
    expect(lipSyncResolutionChoices("omnihuman-2-0")).toBeUndefined()
    expect(container).toBeEmptyDOMElement()
    expect(onPatch).toHaveBeenCalledWith({ resolution: undefined })
  })

  it("a node that names no model lists the sizes of the one it runs", () => {
    expect(card({}).offered).toEqual([...lipSyncResolutionChoices("kling-avatar")!.values])
  })

  it("a retired model is the person's to replace: nothing is offered or written for it", () => {
    const { container, onChange, onPatch } = card({ provider: "wav2lip", resolution: "1080p" })
    expect(container).toBeEmptyDOMElement()
    expect(onChange).not.toHaveBeenCalled()
    expect(onPatch).not.toHaveBeenCalled()
  })

  it("the publisher's restriction is kept to, and the editor's Present tab writes no correction", () => {
    expect(card({ provider: "infinitalk", resolution: "480p" }, { allowedValues: ["480p", "1080p"] }).offered).toEqual(["480p"])
    const present = [card({ provider: "infinitalk", resolution: "1080p" }, { autoCorrect: false }), card({ provider: "omnihuman-2-0", resolution: "1080p" }, { autoCorrect: false })]
    for (const { onChange, onPatch } of present) {
      expect(onChange).not.toHaveBeenCalled()
      expect(onPatch).not.toHaveBeenCalled()
    }
  })

  it("a publisher can restrict it to any size some model renders", () => {
    const field = getExposableFields("lip-sync").find((f) => f.key === "resolution")!
    expect(field.options!.map((o) => o.value)).toEqual([...lipSyncResolutions()])
  })
})

import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { Select, SelectContent, SelectItem, SelectItemWithMeta, SelectTrigger, SelectValue } from "../select"

/**
 * Radix's Select tells `onValueChange` only of a new value: picking the item
 * already chosen is silent. A Select given `onRepick` hears that pick too, on
 * the gestures Radix commits a pick with, and on nothing else. The real Radix
 * Select, opened and picked as a person does.
 */

function Picker({ onValueChange, onRepick, meta = false }: { readonly onValueChange: (v: string) => void; readonly onRepick?: (v: string) => void; readonly meta?: boolean }) {
  const Item = meta ? SelectItemWithMeta : SelectItem
  return (
    <Select value="lite" onValueChange={onValueChange} onRepick={onRepick}>
      <SelectTrigger aria-label="Provider"><SelectValue /></SelectTrigger>
      <SelectContent>
        <Item value="lite">VEO 3.1 Lite</Item>
        <Item value="kling">Kling 4</Item>
      </SelectContent>
    </Select>
  )
}

afterEach(cleanup)

describe("Select onRepick", () => {
  it("is told when the person picks, by mouse, the item that is already the value; onValueChange is not", async () => {
    const onValueChange = vi.fn()
    const onRepick = vi.fn()
    render(<Picker onValueChange={onValueChange} onRepick={onRepick} />)
    await userEvent.click(screen.getByRole("combobox", { name: "Provider" }))
    await userEvent.click(await screen.findByRole("option", { name: "VEO 3.1 Lite" }))
    expect(onRepick).toHaveBeenCalledTimes(1)
    expect(onRepick).toHaveBeenCalledWith("lite")
    expect(onValueChange).not.toHaveBeenCalled()
    // Radix closed the menu: it was a pick.
    expect(screen.queryByRole("option", { name: "VEO 3.1 Lite" })).toBeNull()
  })

  it.each(["{Enter}", " "])("is told when the person picks it from the keyboard (%s)", async (key) => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    const onRepick = vi.fn()
    render(<Picker onValueChange={onValueChange} onRepick={onRepick} />)
    screen.getByRole("combobox", { name: "Provider" }).focus()
    await user.keyboard("{Enter}")
    const current = await screen.findByRole("option", { name: "VEO 3.1 Lite" })
    current.focus()
    await user.keyboard(key)
    expect(onRepick).toHaveBeenCalledWith("lite")
    expect(onValueChange).not.toHaveBeenCalled()
  })

  it("is told by a touch tap too (its click), and by an item with a description", async () => {
    const onRepick = vi.fn()
    render(<Picker onValueChange={vi.fn()} onRepick={onRepick} meta />)
    await userEvent.click(screen.getByRole("combobox", { name: "Provider" }))
    const current = await screen.findByRole("option", { name: "VEO 3.1 Lite" })
    const user = userEvent.setup()
    await user.pointer([{ keys: "[TouchA]", target: current }])
    expect(onRepick).toHaveBeenCalledWith("lite")
  })

  it("is not told of another item's pick, which onValueChange hears as before", async () => {
    const onValueChange = vi.fn()
    const onRepick = vi.fn()
    render(<Picker onValueChange={onValueChange} onRepick={onRepick} />)
    await userEvent.click(screen.getByRole("combobox", { name: "Provider" }))
    await userEvent.click(await screen.findByRole("option", { name: "Kling 4" }))
    expect(onValueChange).toHaveBeenCalledWith("kling")
    expect(onRepick).not.toHaveBeenCalled()
  })

  it("is not told by the press that opens the menu over the current item, nor by a menu closed with Escape", async () => {
    const user = userEvent.setup()
    const onRepick = vi.fn()
    render(<Picker onValueChange={vi.fn()} onRepick={onRepick} />)
    const trigger = screen.getByRole("combobox", { name: "Provider" })
    // Press on the trigger, the menu opens over it, release over the current item: Radix keeps that release from picking.
    await user.pointer({ keys: "[MouseLeft>]", target: trigger })
    const current = await screen.findByRole("option", { name: "VEO 3.1 Lite" })
    await user.pointer([{ target: current }, { keys: "[/MouseLeft]", target: current }])
    expect(onRepick).not.toHaveBeenCalled()
    await user.keyboard("{Escape}")
    expect(onRepick).not.toHaveBeenCalled()
  })

  it("is not told of a Space typed into a search: Radix picks nothing and the menu stays open", async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    const onRepick = vi.fn()
    render(<Picker onValueChange={onValueChange} onRepick={onRepick} />)
    screen.getByRole("combobox", { name: "Provider" }).focus()
    await user.keyboard("{Enter}")
    const current = await screen.findByRole("option", { name: "VEO 3.1 Lite" })
    current.focus()
    // Typed ahead, the focus stays on the current item, so the Space lands on it, as part of the search.
    await user.keyboard("VEO ")
    expect(document.activeElement).toBe(current)
    expect(screen.getByRole("option", { name: "VEO 3.1 Lite" })).toBeInTheDocument()
    expect(onRepick).not.toHaveBeenCalled()
    expect(onValueChange).not.toHaveBeenCalled()
    // Nor by a later close that is no pick.
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("option", { name: "VEO 3.1 Lite" })).toBeNull()
    expect(onRepick).not.toHaveBeenCalled()
  })

  it("is told within the very event that picks (the Select holds the menu's open state, so Radix asks to close at once)", async () => {
    const user = userEvent.setup()
    const onRepick = vi.fn()
    render(<Picker onValueChange={vi.fn()} onRepick={onRepick} />)
    await user.click(screen.getByRole("combobox", { name: "Provider" }))
    const current = await screen.findByRole("option", { name: "VEO 3.1 Lite" })
    current.focus()
    act(() => {
      current.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
      // Before act flushes React's work, and before any microtask.
      expect(onRepick).toHaveBeenCalledTimes(1)
    })
    expect(onRepick).toHaveBeenCalledWith("lite")
  })

  it("a Select given no onRepick, inside one given it, tells the outer one nothing", async () => {
    const user = userEvent.setup()
    const outer = vi.fn()
    const innerChange = vi.fn()
    render(
      <Select value="lite" onValueChange={vi.fn()} onRepick={outer}>
        <SelectTrigger aria-label="Provider"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="lite">VEO 3.1 Lite</SelectItem>
        </SelectContent>
        <Select value="lite" onValueChange={innerChange}>
          <SelectTrigger aria-label="Inner"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="lite">Inner Lite</SelectItem>
          </SelectContent>
        </Select>
      </Select>,
    )
    await user.click(screen.getByRole("combobox", { name: "Inner" }))
    await user.click(await screen.findByRole("option", { name: "Inner Lite" }))
    // The inner menu closed: it was the inner Select's pick, of its own current item.
    expect(screen.queryByRole("option", { name: "Inner Lite" })).toBeNull()
    expect(innerChange).not.toHaveBeenCalled()
    expect(outer).not.toHaveBeenCalled()
  })

  it("a Select without onRepick behaves exactly as Radix's", async () => {
    const onValueChange = vi.fn()
    render(<Picker onValueChange={onValueChange} />)
    await userEvent.click(screen.getByRole("combobox", { name: "Provider" }))
    await userEvent.click(await screen.findByRole("option", { name: "VEO 3.1 Lite" }))
    expect(onValueChange).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("combobox", { name: "Provider" }))
    await userEvent.click(await screen.findByRole("option", { name: "Kling 4" }))
    expect(onValueChange).toHaveBeenCalledWith("kling")
  })
})

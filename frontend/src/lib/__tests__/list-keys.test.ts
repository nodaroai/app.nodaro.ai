import { beforeEach, describe, expect, it } from "vitest"
import { indexOfKey, listKeys, resetListKeys } from "@/lib/list-keys"

const row = (...cells: string[]): string[] => cells

describe("listKeys", () => {
  beforeEach(() => resetListKeys())

  it("follows an item to where it moved", () => {
    const a = row("a"), b = row("b"), c = row("c")
    const key = listKeys("L", [a, b, c])[2]!
    expect(indexOfKey("L", [c, a, b], key)).toBe(0)
  })

  it("follows one of several identical empty rows by its object, not its content", () => {
    const rows = [row(""), row(""), row("")]
    const key = listKeys("L", rows)[2]!
    // The first row is removed: the row the key names is now second.
    expect(indexOfKey("L", rows.slice(1), key)).toBe(1)
  })

  it("keeps the key of an item edited where it is", () => {
    const rows = [row(""), row(""), row("")]
    const key = listKeys("L", rows)[1]!
    const edited = [rows[0]!, row("typed"), rows[2]!]
    expect(indexOfKey("L", edited, key)).toBe(1)
  })

  it("ends the key of a removed item, for good", () => {
    const rows = [row("a"), row("b"), row("c")]
    const key = listKeys("L", rows)[1]!
    const removed = [rows[0]!, rows[2]!]
    expect(indexOfKey("L", removed, key)).toBe(-1)
    // A row added later at the same place is another row.
    expect(indexOfKey("L", [rows[0]!, row(""), rows[2]!], key)).toBe(-1)
  })

  it("tells one object shared by several places by its place, and ends it when the places shift", () => {
    const empty = row("")
    const rows = [empty, empty, empty]
    const key = listKeys("L", rows)[2]!
    expect(indexOfKey("L", [empty, empty, empty], key)).toBe(2)
    expect(indexOfKey("L", [empty, empty], key)).toBe(-1)
  })

  it("keeps lists apart", () => {
    const rows = [row("a")]
    const key = listKeys("A", rows)[0]!
    expect(indexOfKey("B", rows, key)).toBe(-1)
  })
})

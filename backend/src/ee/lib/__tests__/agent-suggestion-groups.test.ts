import { describe, expect, it } from "vitest"
import { groupSuggestions, type SuggestionRow, type SuggestionStatus } from "../agent-suggestion-groups.js"

let n = 0
const row = (title: string, status: SuggestionStatus = "new", type = "missing"): SuggestionRow => ({
  id: `r${++n}`, title, status, created_at: "2026-12-28T10:00:00Z", user_id: "u", payload: { type },
})

describe("groupSuggestions", () => {
  it("puts similar titles of one type together, the most sent first", () => {
    const groups = groupSuggestions([row("Show the price before a run"), row("Captions in two colors"), row("Two color captions"), row("Captions in two colors", "new", "problem")])
    expect(groups.map((g) => [g.type, g.title, g.rows.length])).toEqual([
      ["missing", "Captions in two colors", 2],
      ["missing", "Show the price before a run", 1],
      ["problem", "Captions in two colors", 1],
    ])
  })

  it.each([
    [["new", "reviewed"], "reviewed"],
    [["new", "dismissed"], "dismissed"],
    [["new", "resolved"], "new"],
    [["resolved", "new"], "resolved"],
    [["new", "new"], "new"],
  ] as Array<[SuggestionStatus[], SuggestionStatus]>)("newest first %j reads as %s", (statuses, expected) => {
    expect(groupSuggestions(statuses.map((s) => row("Same need", s)))[0]!.status).toBe(expected)
  })

  it("groups titles in Hebrew too", () => {
    expect(groupSuggestions([row("כתוביות בשני צבעים"), row("כתוביות שני צבעים")])).toHaveLength(2 - 1)
  })
})

// @test-watches backend/src/ee/lib/editor-agent/keys.ts
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { AGENT_COLORS } from "../../run/types"
import { AGENT_ID_PATTERN, agentColor, builtinLook, isAgentId, NEUTRAL_AGENT_COLOR, outsideLook, readCrew, type CrewEntry } from "../crew-looks"

/**
 * One look per agent: Edit with AI's own nine as they always were, an outside
 * agent as its session declared it, and any other outside agent neutral.
 */
const t = (key: string) => `«${key}»`
const CREW: CrewEntry[] = [{ agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", home: "lane.audio" }]

describe("crew looks", () => {
  it("a built-in id looks as before", () => {
    expect(builtinLook("cutter", t)).toEqual({ name: "«freecutAi.agent.cutter»", color: AGENT_COLORS.cutter, role: null, declared: false })
  })

  it("a declared id looks as declared", () => {
    expect(outsideLook("researcher", CREW, "Outside agent")).toEqual({ name: "Researcher", color: "#2dd4bf", role: "Finds the best takes", declared: true })
  })

  it("an agent that is not declared is drawn neutral, never in a built-in look or under its id", () => {
    const look = outsideLook("trimmer", CREW, "Outside agent")
    expect(look).toEqual({ name: "Outside agent", color: NEUTRAL_AGENT_COLOR, role: null, declared: false })
    expect(Object.values(AGENT_COLORS)).not.toContain(look.color)
  })

  it("only #rrggbb is a colour", () => {
    expect(agentColor("#2DD4BF")).toBe("#2dd4bf")
    for (const bad of ["#2dd4bf00", "#fff", "red", "rgb(1,2,3)", "url(x)", "#2dd4bf;background:url(x)", 3, null]) expect(agentColor(bad)).toBeNull()
  })
})

describe("reading a crew", () => {
  it("keeps well-formed entries and reads every field again", () => {
    expect(
      readCrew([
        { agent: "researcher", name: "  Researcher ", color: "#2DD4BF", role: "Finds takes", home: "lane.audio" },
        { agent: "trimmer", name: "Trimmer", color: "hsl(0, 0%, 0%)", role: null, home: "elsewhere" },
      ]),
    ).toEqual([
      { agent: "researcher", name: "Researcher", color: "#2dd4bf", role: "Finds takes", home: "lane.audio" },
      { agent: "trimmer", name: "Trimmer", color: NEUTRAL_AGENT_COLOR, role: null, home: "lane.video" },
    ])
  })

  it("leaves out entries without a usable id or name, built-in ids and repeats, and keeps at most 8", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ agent: `a${i}`, name: `A${i}`, color: "#2dd4bf", role: null, home: "lane.video" }))
    expect(readCrew(many)).toHaveLength(8)
    expect(
      readCrew([
        { agent: "cutter", name: "Cutter" },
        { agent: "Bad Id", name: "X" },
        { agent: "ok", name: "   " },
        { agent: "ok", name: "First" },
        { agent: "ok", name: "Second" },
        "nonsense",
        null,
      ]).map((c) => c.name),
    ).toEqual(["First"])
  })

  it("an older server's answer without a crew is no crew", () => {
    expect(readCrew(undefined)).toEqual([])
    expect(readCrew({ agents: [] })).toEqual([])
  })

  it("cleans a name and a role again, as the server does", () => {
    const [entry] = readCrew([{ agent: "a", name: "Re\u200Bsearch\u202Eer\u3164", role: "Finds\u2028the\u0007best takes", color: "#2dd4bf", home: "lane.text" }])
    expect(entry).toMatchObject({ name: "Researcher", role: "Finds the best takes" })
    expect(readCrew([{ agent: "b", name: "\u200B\u2800" }])).toEqual([])
  })

  it("cuts a name and a role by whole characters", () => {
    const [entry] = readCrew([{ agent: "a", name: "😀".repeat(30), role: "𠀀".repeat(90), color: "#2dd4bf", home: "lane.text" }])
    expect(Array.from(entry!.name)).toHaveLength(24)
    expect(Array.from(entry!.role!)).toHaveLength(80)
  })
})

describe("an outside agent's id", () => {
  it("is the server's own pattern, so the panel refuses no id the server lets through", () => {
    const keys = readFileSync(join(import.meta.dirname, "../../../../../../../backend/src/ee/lib/editor-agent/keys.ts"), "utf8")
    expect(keys).toContain(`export const AGENT_ID_PATTERN = ${AGENT_ID_PATTERN.toString()}`)
    expect(isAgentId("agent")).toBe(true)
    expect(isAgentId("trimmer-2")).toBe(true)
    expect(isAgentId("Trimmer")).toBe(false)
  })
})

// @test-watches frontend/src/lib/i18n/*.ts frontend/src/ee/lib/freecut-ai/run/types.ts
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { editorAgentArgs } from "../../../../lib/mcp/tools/_editor-args.js"
import { BUILTIN_AGENT_COLORS, BUILTIN_AGENT_IDS, BUILTIN_AGENT_NAMES, EDITOR_LOCALES, holdsPlatformName, isBuiltinAgentId, isReservedAgentId, isReservedName } from "../builtin-agent-names.js"
import { foldedName } from "../shown-text.js"

const I18N = fileURLToPath(new URL("../../../../../../frontend/src/lib/i18n/", import.meta.url))
/** Where the panel draws the built-in agents: their colours (`AGENT_COLORS`). */
const PANEL_RUN_TYPES = fileURLToPath(new URL("../../../../../../frontend/src/ee/lib/freecut-ai/run/types.ts", import.meta.url))

/** The panel's `AGENT_COLORS` table, as written in its file. */
function panelAgentColors(): Record<string, string> {
  const source = readFileSync(PANEL_RUN_TYPES, "utf8")
  const table = /export const AGENT_COLORS[^=]*=\s*\{([^}]*)\}/.exec(source)?.[1] ?? ""
  return Object.fromEntries([...table.matchAll(/(\w+):\s*"(#[0-9a-fA-F]{6})"/g)].map((m) => [m[1], m[2].toLowerCase()]))
}

/** A dictionary's `freecutAi.agent.<id>` entries for the nine built-in ids, as written in its file. */
function dictionaryNames(locale: string): Record<string, string> {
  const source = readFileSync(`${I18N}${locale}.ts`, "utf8")
  const out: Record<string, string> = {}
  for (const id of BUILTIN_AGENT_IDS) {
    const match = new RegExp(`"freecutAi\\.agent\\.${id}":\\s*"([^"]*)"`).exec(source)
    if (match) out[id] = match[1]
  }
  return out
}

describe("the built-in agent names", () => {
  it("the MCP edit tools' agent argument names exactly the ids the server refuses", () => {
    const listed = /editor's own agents \(([a-z, -]+)\)/.exec(editorAgentArgs.agent.description ?? "")?.[1].split(", ")
    expect(listed).toEqual([...BUILTIN_AGENT_IDS])
  })

  it("the built-in colours are the panel's, one for each built-in agent", () => {
    const panel = panelAgentColors()
    expect(Object.keys(panel).sort()).toEqual([...BUILTIN_AGENT_IDS].sort())
    expect(BUILTIN_AGENT_COLORS).toEqual(panel)
  })

  it("the platform's name is found in any text, folded or by its look-alike skeleton; a built-in agent's name as a word is not", () => {
    for (const text of ["Official Nodaro assistant", "NODAR0 support", "the N\u043Edaro team", "nodaro-helper"]) expect(holdsPlatformName(text), text).toBe(true)
    for (const text of ["Sound editor", "Color", "Director's assistant", "Cutter"]) expect(holdsPlatformName(text), text).toBe(false)
    // Split by a word of another script, or by numbers: still the platform's name.
    for (const text of ["Noda \u05E2\u05D5\u05D6\u05E8 ro", "N0da \u05E2\u05D5\u05D6\u05E8 r0", "Noda \u65E5\u672C ro", "N0da \uB3C4\uC6B0\uBBF8 ro", "Noda 123 ro"]) {
      expect(holdsPlatformName(text), text).toBe(true)
    }
  })

  it("a reserved name split across words, or set beside a word of another script, is still reserved; a built-in name beside a Latin word is not", () => {
    for (const name of ["Cut ter", "N o daro", "Cutter \u05E2\u05D5\u05D6\u05E8", "\u05E2\u05D5\u05D6\u05E8 Assistant", "Director \u0645\u0633\u0627\u0639\u062F"]) {
      expect(isReservedName(name), name).toBe(true)
    }
    for (const name of ["Cutter Pro", "\u05E2\u05D5\u05D6\u05E8 AI", "Sound 2"]) expect(isReservedName(name), name).toBe(false)
  })

  it("the built-in names table equals the seven dictionaries", () => {
    for (const locale of EDITOR_LOCALES) {
      expect(dictionaryNames(locale), locale).toEqual(BUILTIN_AGENT_NAMES[locale])
    }
  })

  it("a name equal to a built-in agent's name in any language is reserved, case and width folded", () => {
    for (const name of ["Cutter", "cutter", "CUTTER", "ｃｕｔｔｅｒ", "B-roll", "b roll", "BROLL", "Untertitel", "כתוביות", "字幕担当", "자막 담당", "Enquadramento", "Assistant"]) {
      expect(isReservedName(name), name).toBe(true)
    }
    for (const name of ["Researcher", "Trimmer", "Cutter 2", "My Sound Guy", "Colorist"]) {
      expect(isReservedName(name), name).toBe(false)
    }
  })

  it("the platform's own name is reserved anywhere in a name, however it is spelled; a built-in name only as the whole name", () => {
    for (const name of ["Nodaro", "nodaro", "NODARO", "N o d a r o", "Ｎｏｄａｒｏ", "No-daro", "Nodaro AI", "MyNodaroBot", "Nódaro Helper"]) expect(isReservedName(name), name).toBe(true)
    for (const name of ["Cutter Pro", "Director's Cut", "Sound 2", "AIアシスタント"]) expect(isReservedName(name), name).toBe(false)
  })

  it("folds look-alike forms to their plain letters", () => {
    expect(foldedName("Ｂ-Ｒｏｌｌ")).toBe("broll")
    expect(foldedName("  Sound​ ")).toBe("sound")
  })

  it("knows the nine built-in ids", () => {
    expect(BUILTIN_AGENT_IDS).toHaveLength(9)
    for (const id of BUILTIN_AGENT_IDS) expect(isBuiltinAgentId(id)).toBe(true)
    expect(isBuiltinAgentId("agent")).toBe(false)
    expect(isBuiltinAgentId("researcher")).toBe(false)
  })

  it("an agent id follows the name rule: a built-in id, a built-in agent's name in any language, or the platform's name anywhere is reserved", () => {
    for (const id of [...BUILTIN_AGENT_IDS, "assistant", "asistente", "untertitel", "regie", "b-roll", "co-lor", "diretor", "nodaro", "nodaro-bot", "my-nodaro-2", "no-daro"]) {
      expect(isReservedAgentId(id), id).toBe(true)
    }
    for (const id of ["researcher", "sound-fx", "cutter-2", "trimmer", "colorist", "director-cut"]) expect(isReservedAgentId(id), id).toBe(false)
  })

  it('the id every command is filed under by default, "agent", is not reserved: an undo by its batch id alone is never refused', () => {
    expect(isReservedAgentId("agent")).toBe(false)
  })
})

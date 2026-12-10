// @test-watches frontend/src/lib/i18n/*.ts frontend/src/ee/lib/freecut-ai/run/types.ts
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { editorAgentArgs } from "../../../../lib/mcp/tools/_editor-args.js"
import {
  BUILTIN_AGENT_COLORS,
  BUILTIN_AGENT_IDS,
  BUILTIN_AGENT_NAMES,
  EDITOR_LOCALES,
  EXTRA_WORD_TAGS,
  PLATFORM_NAME_SPELLINGS,
  holdsPlatformName,
  isBuiltinAgentId,
  isReservedAgentId,
  isReservedName,
} from "../builtin-agent-names.js"
import { foldedName } from "../shown-text.js"
import { PERSONAL_NAMES } from "./real-names.js"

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

  it("a reserved name split across words is still reserved; two built-in names together, or one beside a word that is no number or tag in any script, are not", () => {
    for (const name of ["Cut ter", "N o daro"]) expect(isReservedName(name), name).toBe(true)
    // Every number and tag is left out, in any script, and what is left is compared: a word of another script that is neither stays.
    for (const name of ["\u05E2\u05D5\u05D6\u05E8 AI", "\u05E2\u05D5\u05D6\u05E8 AI 2", "\u05E2\u05D5\u05D6\u05E8 my 2"]) expect(isReservedName(name), name).toBe(true)
    for (const name of [
      "Cutter \u05E2\u05D5\u05D6\u05E8",
      "\u05E2\u05D5\u05D6\u05E8 Assistant",
      "Director Assistant",
      "Director \u0645\u0633\u0627\u0639\u062F",
      "Cutter \u05D3\u05E0\u05D4",
      "Cutter Dana",
      "Sound \u05D9\u05D5\u05E1\u05D9",
      "\u05E2\u05D5\u05D6\u05E8 Robert",
      "Cutter Pro Max",
      "Sound Designer",
      "Color Grading",
      "\u05D3\u05E0\u05D4 Cohen",
    ]) {
      expect(isReservedName(name), name).toBe(false)
    }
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
    for (const name of ["Researcher", "Trimmer", "My Sound Guy", "Colorist", "Max Color", "Sound5 Studio"]) {
      expect(isReservedName(name), name).toBe(false)
    }
  })

  it("the platform's own name is reserved anywhere in a name, however it is spelled; a built-in name only as the whole name, or beside one number or tag", () => {
    for (const name of ["Nodaro", "nodaro", "NODARO", "N o d a r o", "Ｎｏｄａｒｏ", "No-daro", "Nodaro AI", "MyNodaroBot", "Nódaro Helper"]) expect(isReservedName(name), name).toBe(true)
    for (const name of ["Cutter Pro Max", "Director's Cut", "Sound Designer", "アシスタント担当"]) expect(isReservedName(name), name).toBe(false)
  })

  it("the platform's name is found inside one word anywhere, and across words only from the start of one, a word of digits alone left out", () => {
    for (const text of ["N o d a r o", "Noda ro", "No daro", "Nod aro", "Noda 123 ro", "N0da r0", "Noda roX", "MyNodaro", "N0da 0 r0", "N 0 D A R 0", "Noda_ro", "N-o-d-a-r-o"]) {
      expect(holdsPlatformName(text), text).toBe(true)
    }
    for (const text of ["Bruno da Rosa", "Caetano da Rocha", "Adriano da Rosa", "Sono da Roma", "Juno Daro", "Casino d'Aroma", "Piano da Rossi", "xNoda ro"]) {
      expect(holdsPlatformName(text), text).toBe(false)
    }
  })

  it("the platform's name in other alphabets is listed as a reader of each writes it, lower-case, and found as the Latin name is", () => {
    for (const spelling of PLATFORM_NAME_SPELLINGS) {
      // Each folds to itself, but for the voicing mark the fold drops from katakana (ダ is compared as タ).
      expect(foldedName(spelling), spelling).toBe(spelling.normalize("NFD").replace(/[゙゚]/gu, "").normalize("NFC"))
      expect(spelling, spelling).toBe(spelling.normalize("NFC").toLowerCase())
      expect(holdsPlatformName(spelling), spelling).toBe(true)
      expect(isReservedName(spelling), spelling).toBe(true)
    }
    expect(PLATFORM_NAME_SPELLINGS.filter((spelling) => foldedName(spelling) !== spelling)).toEqual(["ノダロ"])
    for (const script of ["Katakana", "Hangul", "Hebrew", "Cyrillic", "Greek", "Arabic"]) {
      expect(PLATFORM_NAME_SPELLINGS.some((spelling) => new RegExp(`^\\p{Script=${script}}+$`, "u").test(spelling)), script).toBe(true)
    }
    // Split, in capitals or with accents, beside other words, inside a longer word: still the platform's name.
    for (const text of ["ノダ ロ", "노다 로", "Нода ро", "Νοντάρο", "Иван Нодаро", "ノダロアシスタント", "ノダ Bob ロ"]) {
      expect(holdsPlatformName(text), text).toBe(true)
    }
  })

  it("the tags a built-in name may not be set beside are generic words, written as they are compared, and none is a real name", () => {
    expect(EXTRA_WORD_TAGS.length).toBeGreaterThan(20)
    expect(new Set(EXTRA_WORD_TAGS).size).toBe(EXTRA_WORD_TAGS.length)
    const realWords = new Set(PERSONAL_NAMES.flatMap((name) => name.split(/[\s\p{Pd}_]+/u)).map(foldedName))
    const builtinNames = new Set(Object.values(BUILTIN_AGENT_NAMES).flatMap((names) => Object.values(names)).map(foldedName))
    for (const tag of EXTRA_WORD_TAGS) {
      // Each folds to itself, but for the voicing mark the fold drops from katakana (ボ is compared as ホ).
      expect(foldedName(tag), tag).toBe(tag.normalize("NFD").replace(/[\u3099\u309A]/gu, "").normalize("NFC"))
      expect(realWords.has(foldedName(tag)), `${tag} is a word of a real name`).toBe(false)
      expect(builtinNames.has(foldedName(tag)), `${tag} is a built-in name`).toBe(false)
    }
    // "real" is a word of a surname ("Corte-Real"); the same tags are listed in each language ("ia", "ki", "bot" in kana, hangul and Hebrew).
    expect(EXTRA_WORD_TAGS as readonly string[]).not.toContain("real")
    for (const tag of ["ai", "ia", "ki", "bot", "\u30DC\u30C3\u30C8", "\uBD07", "\u05D1\u05D5\u05D8"]) expect(EXTRA_WORD_TAGS as readonly string[], tag).toContain(tag)
    // No word of a built-in name is a number or a tag, so leaving every number and tag out never takes a part of one.
    for (const name of Object.values(BUILTIN_AGENT_NAMES).flatMap((names) => Object.values(names))) {
      for (const word of name.split(/[\s\p{Pd}_]+/u)) {
        expect(EXTRA_WORD_TAGS.map(foldedName), `${name}: ${word}`).not.toContain(foldedName(word))
        expect(foldedName(word), `${name}: ${word}`).not.toMatch(/^(?:\p{Nd}+|v\p{Nd}+|[ivx]+)$/u)
      }
    }
    // Words for a team are left out, so a team's name beside a built-in one passes.
    for (const team of ["team", "equipo", "time", "\u05E6\u05D5\u05D5\u05EA", "\u30C1\u30FC\u30E0", "\uD300"]) expect(EXTRA_WORD_TAGS as readonly string[], team).not.toContain(team)
  })

  it("a built-in name beside one number (digits, glued ones too, a version, an ordinal or a roman numeral) or one tag is reserved; beside any other word it is not", () => {
    for (const name of [
      "Assistant 2",
      "Assistant2",
      "2Assistant",
      "Assistant v2",
      "Assistant 2.0",
      "Assistant 2nd",
      "Assistente 2\u00BA",
      "Assistant II",
      "Assistant AI",
      "The Director",
      "Official Assistant",
      "My Assistant",
      "Das Bild",
      "El Director",
      "O Diretor",
      "\u05D4\u05E2\u05D5\u05D6\u05E8",
      "\u05E2\u05D5\u05D6\u05E8 \u05E9\u05DC\u05D9",
      "\u516C\u5F0F\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8",
      "\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8\u3055\u3093",
      "\uAC10\uB3C5\uB2D8",
      "\uC0C8 \uAC10\uB3C5",
      // The same tags in each language, and the Hebrew article on a tag as on a name.
      "Asistente IA",
      "Assistente IA",
      "Corte IA",
      "Cor IA",
      "Assistent KI",
      "Regie KI",
      "Ton KI",
      "\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8\u30DC\u30C3\u30C8",
      "\uAC10\uB3C5 \uBD07",
      "\uAC10\uB3C5\uBD07",
      "\u05E2\u05D5\u05D6\u05E8 \u05D1\u05D5\u05D8",
      "\u05D4\u05E2\u05D5\u05D6\u05E8 \u05D4\u05E8\u05E9\u05DE\u05D9",
      // Every number and tag is left out, not only one.
      "The Official Assistant",
      "Official AI Assistant",
      "AI Assistant 2",
      // A Latin tag glued on where the written word changes case.
      "AIAssistant",
      "ProDirector",
      "DirectorPro",
      "TheDirector",
      "AssistantBot",
      // A trade mark sign reads as a space.
      "Assistant\u2122",
      "Assistant\u2120",
      "Assistant\u00AE",
      "Assistant\u00A9",
      "Assistant\u2122 Pro",
    ]) {
      expect(isReservedName(name), name).toBe(true)
    }
    for (const name of ["Anton", "Cora", "Corte-Real", "Ana Corte-Real", "Tom Cutter", "Ana Corte", "Ana Cor", "Sound Lab", "Sound FX", "Director Cut", "Max Color", "\u05E2\u05D5\u05D6\u05E8 \u05DB\u05D4\u05DF", "\uBC15\uAC10\uB3C5", "\uC0C9\uAC10 \uD300", "TV\u30A2\u30B7\u30B9\u30BF\u30F3\u30C8"]) {
      expect(isReservedName(name), name).toBe(false)
    }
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
    // A dash is where an id's words break, so a built-in name beside one number or tag is reserved as an id too.
    for (const id of ["cutter-2", "cutter2", "assistant-ai", "ai-assistant", "the-director", "assistant-v2", "sound-1"]) expect(isReservedAgentId(id), id).toBe(true)
    for (const id of ["researcher", "trimmer", "colorist", "sound-designer", "cutter-pro-max", "color-grading", "piano-da-rossi", "juno-daro", "sound-fx", "director-cut", "tom-cutter", "sound-lab", "lead1", "1lead"]) {
      expect(isReservedAgentId(id), id).toBe(false)
    }
  })

  it('the id every command is filed under by default, "agent", is not reserved: an undo by its batch id alone is never refused', () => {
    expect(isReservedAgentId("agent")).toBe(false)
  })
})

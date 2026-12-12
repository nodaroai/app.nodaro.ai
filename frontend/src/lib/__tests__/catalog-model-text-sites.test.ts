// @vitest-environment node
// @test-watches frontend/src/**/*.{ts,tsx}
import { readdirSync, readFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * A catalog model's name or description reaches a screen through
 * lib/catalog-model-text.ts, which leaves out the provider a deployment that
 * hides its provider details does not name ("Runway (via KIE)" reads
 * "Runway"). These guards fail a read of the catalog's text that skips it:
 *
 *  1. `getModel(…).label` or `MODEL_CATALOG[…].label` (`.description` too), or
 *     the same off a call of a function the file declares to return a catalog
 *     entry.
 *  2. The same read off an entry the file took from the catalog, within the
 *     block that holds it: a name bound to `getModel(…)` or `MODEL_CATALOG[…]`,
 *     an entry of a loop or a callback over the catalog's values, a parameter
 *     typed `ModelCatalogEntry`, or a model tree's variant (`ModelTreeVariant`,
 *     whose label `buildModelTree` copied off the catalog) — unless the read
 *     is handed straight to `shownCatalogText(…)` or to the function the file
 *     took from `useShownCatalogText()`.
 *
 * A read that never reaches a screen (a lookup key, a comparison) carries
 * `// catalog-text-ok: <reason>` on its line or on one of the three lines
 * above.
 *
 * What escapes the patterns: a destructured read (`const { label } =
 * getModel(id)`), a parameter whose type sits on a line of its own, an entry
 * handed to a function in another file, a label copied into another structure
 * first. The behavioural tests of each screen cover those.
 */

const SRC = join(__dirname, "..", "..")
const ACCESSOR = "lib/catalog-model-text.ts"

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : []
  })
}

interface Source {
  readonly rel: string
  readonly lines: readonly string[]
}

const SOURCES: readonly Source[] = sourceFiles(SRC).map((full) => ({
  rel: relative(SRC, full).split(sep).join("/"),
  lines: readFileSync(full, "utf8").split(/\r?\n/),
}))

const isComment = (line: string) => /^\s*(\/\/|\*|\/\*)/.test(line)
const MARKER = /\/\/ catalog-text-ok: \S/
const marked = (lines: readonly string[], i: number) => lines.slice(Math.max(0, i - 3), i + 1).some((l) => MARKER.test(l))

/** `.label` or `.description`, optional-chained or asserted, as the next member read. */
const TEXT = String.raw`[?!]?\.(?:label|description)\b`
const DIRECT = new RegExp(String.raw`(?:\bgetModel\([^()]*\)|\bMODEL_CATALOG\[[^\]]*\])${TEXT}`)

/** The functions a file declares to return a catalog entry (`function entryFor(id): ModelCatalogEntry | undefined`). */
function entryFunctions(lines: readonly string[]): readonly string[] {
  return lines.flatMap((line) => {
    const match = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*:\s*(?:Readonly<\s*)?ModelCatalogEntry\b/.exec(line)
    return match ? [match[1]!] : []
  })
}

/** Rule 1: direct reads of a catalog entry's text. */
function directReads(lines: readonly string[]): readonly number[] {
  const calls = entryFunctions(lines)
  const viaCall = calls.length > 0 ? new RegExp(String.raw`\b(?:${calls.join("|")})\([^()]*\)${TEXT}`) : null
  return lines.flatMap((line, i) =>
    isComment(line) || marked(lines, i) || !(DIRECT.test(line) || viaCall?.test(line)) ? [] : [i + 1],
  )
}

const indentOf = (line: string) => line.length - line.trimStart().length

/**
 * The lines a name bound on line `i` is read in. A statement's name (`const
 * entry = …`) lives to the end of the block that holds it: up to the next line
 * indented less. A loop's, a callback's or a parameter's lives in the body it
 * opens: up to the next line indented no more than the line that bound it.
 */
function scopeOf(lines: readonly string[], i: number, binds: "statement" | "body"): readonly number[] {
  const indent = indentOf(lines[i]!)
  const closes = (line: string) => line.trim() !== "" && (binds === "statement" ? indentOf(line) < indent : indentOf(line) <= indent)
  const end = lines.findIndex((line, j) => j > i && closes(line))
  return Array.from({ length: (end === -1 ? lines.length : end) - i }, (_, k) => i + k)
}

const NAME = String.raw`[A-Za-z_$][\w$]*`
const OVER_VALUES = String.raw`Object\.values\(\s*MODEL_CATALOG\s*\)`
const OVER_ENTRIES = String.raw`Object\.entries\(\s*MODEL_CATALOG\s*\)`

interface Binder {
  readonly pattern: RegExp
  readonly binds: "statement" | "body"
  /** How many lines the pattern reads at once: a chained callback can sit on the line after the catalog. */
  readonly span: number
}

const BINDERS: readonly Binder[] = [
  // const entry = getModel(id) / … ? MODEL_CATALOG[id] : undefined
  { pattern: new RegExp(String.raw`\b(?:const|let)\s+(${NAME})\s*(?::[^=]*)?=[^;]*?(?:\bgetModel\(|\bMODEL_CATALOG\[)`), binds: "statement", span: 1 },
  // for (const m of Object.values(MODEL_CATALOG)), for (const [id, m] of Object.entries(MODEL_CATALOG))
  { pattern: new RegExp(String.raw`\bfor\s*\(\s*(?:const|let)\s+(${NAME})\s+of\s+${OVER_VALUES}`), binds: "body", span: 1 },
  { pattern: new RegExp(String.raw`\bfor\s*\(\s*(?:const|let)\s+\[\s*(?:${NAME})?\s*,\s*(${NAME})\s*\]\s+of\s+${OVER_ENTRIES}`), binds: "body", span: 1 },
  // Object.values(MODEL_CATALOG).map((m) => …), Object.entries(MODEL_CATALOG).filter(([id, m]) => …)
  { pattern: new RegExp(String.raw`${OVER_VALUES}\s*\.\s*\w+\(\s*\(?\s*(${NAME})`), binds: "body", span: 3 },
  { pattern: new RegExp(String.raw`${OVER_ENTRIES}\s*\.\s*\w+\(\s*\(\s*\[\s*(?:${NAME})?\s*,\s*(${NAME})`), binds: "body", span: 3 },
  // (entry: ModelCatalogEntry), { v }: { v: ModelTreeVariant }
  { pattern: new RegExp(String.raw`\b(${NAME})\??\s*:\s*(?:Readonly<\s*)?(?:ModelCatalogEntry|ModelTreeVariant)\b`), binds: "body", span: 1 },
]

/** The functions that show a catalog text in a file: `shownCatalogText`, and the names it binds `useShownCatalogText()` to. */
function passers(lines: readonly string[]): readonly string[] {
  const bound = lines.flatMap((line) => {
    const match = new RegExp(String.raw`\bconst\s+(${NAME})\s*=\s*useShownCatalogText\(\s*\)`).exec(line)
    return match ? [match[1]!] : []
  })
  return ["shownCatalogText", ...bound]
}

const escaped = (name: string) => name.replace(/\$/g, "\\$")

/** Rule 2: reads of a catalog entry's text off a name the file bound to an entry, within its scope. */
function boundReads(lines: readonly string[]): readonly number[] {
  const hits = new Set<number>()
  const shown = passers(lines).map(escaped).join("|")
  lines.forEach((line, i) => {
    if (isComment(line)) return
    for (const { pattern, binds, span } of BINDERS) {
      const match = pattern.exec(lines.slice(i, i + span).join(" "))
      // A binding belongs to the line it starts on, so a chain is bound once.
      const name = match && match.index < line.length ? match[1] : undefined
      if (!name) continue
      const read = new RegExp(String.raw`(?<![\w$.])${escaped(name)}${TEXT}`, "g")
      // The read handed straight to the accessor: `shownCatalogText(v.label)`.
      const passed = new RegExp(String.raw`\b(?:${shown})\(\s*${escaped(name)}${TEXT}\s*[,)]`, "g")
      for (const j of scopeOf(lines, i, binds)) {
        const text = lines[j]!
        if (isComment(text) || marked(lines, j)) continue
        if ((text.match(read)?.length ?? 0) > (text.match(passed)?.length ?? 0)) hits.add(j + 1)
      }
    }
  })
  return [...hits].sort((a, b) => a - b)
}

/** `{ file: [lines] }` for every file with a hit, so a failure names where to look. */
function census(find: (s: Source) => readonly number[]): Record<string, readonly number[]> {
  return Object.fromEntries(
    SOURCES.filter((s) => s.rel !== ACCESSOR)
      .map((s) => [s.rel, find(s)] as const)
      .filter(([, hits]) => hits.length > 0),
  )
}

describe("a catalog model's name and description reach a screen through lib/catalog-model-text.ts", () => {
  it("the scan reaches the accessor and the screens that name models (guard against a vacuous pass)", () => {
    const rels = new Set(SOURCES.map((s) => s.rel))
    for (const must of [ACCESSOR, "components/nodes/settings-chips.tsx", "components/editor/models-tab.tsx", "lib/handle-limits.ts"]) {
      expect(rels, must).toContain(must)
    }
  })

  it("the patterns catch the reads they are for", () => {
    const sample = [
      "const a = getModel(id)?.label ?? id",
      "const b = MODEL_CATALOG[provider]!.description",
      "function entryFor(id: string): ModelCatalogEntry | undefined {",
      "  return getModel(id)",
      "}",
      "const c = entryFor(id)?.label",
      "function f(id: string) {",
      "  const entry = typeof id === \"string\" ? getModel(id) : undefined",
      "  return entry?.label",
      "}",
      "const entry = { label: \"not the catalog\" }",
      "const d = entry.label",
      "for (const m of Object.values(MODEL_CATALOG)) {",
      "  list(m.label)",
      "}",
      "const rows = Object.values(MODEL_CATALOG)",
      "  .map((m) => m.description)",
      "const row = (v: ModelTreeVariant) => v.label",
      "// catalog-text-ok: a lookup key, never shown",
      "const key = getModel(id)?.label",
      "function Row({ v }: { v: ModelTreeVariant }) {",
      "  const shownText = useShownCatalogText()",
      "  return [shownText(v.label), shownCatalogText(v.description)]",
      "}",
      "function Both(w: ModelTreeVariant) {",
      "  return `${shownCatalogText(w.label)} ${w.label}`",
      "}",
    ]
    expect(directReads(sample)).toEqual([1, 2, 6])
    expect(boundReads(sample)).toEqual([9, 14, 17, 18, 26])
  })

  it("1. no screen reads a catalog entry's name or description directly", () => {
    expect(
      census((s) => directReads(s.lines)),
      "show it through catalogModelLabel / catalogModelDescription (lib/catalog-model-text.ts)",
    ).toEqual({})
  })

  it("2. no screen reads it off an entry it took from the catalog", () => {
    expect(
      census((s) => boundReads(s.lines)),
      "show it through catalogModelLabel(entry.id) / shownCatalogText (lib/catalog-model-text.ts), or mark a read that never reaches a screen with `// catalog-text-ok: <reason>`",
    ).toEqual({})
  })
})

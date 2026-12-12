/**
 * Discovery text: what the platform wrote to describe a model or a node (a
 * label, a description, a prompt tip, a price note, a recommendation), as a
 * deployment that hides its provider details (`HIDE_PROVIDER_DETAILS`,
 * lib/provider-details.ts) serves it.
 *
 * A phrase whose only job is to say where a model runs is dropped, so the
 * sentence still reads as written: "Kling 3 Omni via X — 3-15s" reads "Kling 3
 * Omni — 3-15s", "Runway (via X)" reads "Runway", "… fast. Runs direct on X."
 * reads "… fast.". Any other mention reads "the provider"
 * (lib/provider-names.ts), and a name inside an identifier stays: ids are ids.
 *
 * A phrase that speaks of the platform's markup on a price ("… spanning the
 * advertised band pre-markup.") is dropped too: such a deployment states what
 * a user pays, never how that price was made from what the provider charges.
 *
 * Off, the same string (or object) comes back, so every answer is byte for
 * byte what it was. Applied where discovery is SERVED (`GET /v1/models` and MCP
 * `list_models` through `projectModel`, `GET /v1/nodes`, and every document the
 * MCP lane serves through `statedDocument`, lib/mcp/served-documents.ts), never
 * to the catalog, the node registry or the skill files themselves: the
 * generated pages are written from those with the setting off.
 */
import { providerDetailsHidden } from "./provider-details.js"
import { hiddenProviderNames, replaceProviderNames } from "./provider-names.js"

type Rule = readonly [pattern: RegExp, replacement: string]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

let cached: { readonly key: string; readonly rules: readonly Rule[] } | null = null

/**
 * The phrases dropped, built from the names hidden now (a plugin's load can add
 * names, so the rules follow the set instead of being fixed at import).
 */
function dropRules(): readonly Rule[] {
  const names = hiddenProviderNames()
  const key = JSON.stringify(names)
  if (cached?.key === key) return cached.rules
  // Longest first, so a name with a domain is taken whole before its bare word.
  const alternation = [...names.words, ...names.hosts].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|") || "(?!)"
  // A name as a word: never inside an identifier (`runway-kie`) or a longer host.
  const name = `(?<![\\w-])(?:${alternation})(?![\\w-]|\\.[a-z0-9])`
  const where = "(?:via|on|through|routed through|served by|served through|hosted on|from)"
  const runs = "(?:runs|served|hosted|routed)(?:\\s+(?:direct(?:ly)?|only))?\\s+(?:on|via|through|by)"
  const rules: readonly Rule[] = [
    // "Runway (via X)" → "Runway".
    [new RegExp(`\\s*\\(\\s*${where}\\s+${name}\\s*\\)`, "gi"), ""],
    // "Runs direct on X. Fast." → "Fast." at the start; "… fast. Runs direct on X." → "… fast." after a sentence.
    [new RegExp(`^\\s*${runs}\\s+${name}\\s*[.!?]\\s*`, "gi"), ""],
    [new RegExp(`([.!?])\\s*${runs}\\s+${name}\\s*[.!?]`, "gi"), "$1"],
    // "Kling 3 Omni via X — 3-15s", "Runway Gen-3 routed through X." → without the phrase.
    [new RegExp(`\\s+(?:via|routed through|served through|served by|hosted on)\\s+${name}(?!['’]s\\b)`, "gi"), ""],
    // "using Demucs on X." → "using Demucs." (only where the phrase closes a clause).
    [new RegExp(`\\s+on\\s+${name}(?=\\s*(?:[.,;:!?)]|$))`, "gi"), ""],
    // "using X's mmaudio" → "using mmaudio"; "X's own guidance" keeps its subject ("the provider's own").
    [new RegExp(`${name}['’]s\\s+(?!own\\b)`, "gi"), ""],
    // "the 2-step X voice/validate flow" → "the 2-step voice/validate flow": the name only qualifies a path.
    [new RegExp(`${name}\\s+(?=[\\w-]+\\/[\\w-])`, "gi"), ""],
  ]
  cached = { key, rules }
  return rules
}

/**
 * What may qualify a price as before or after the platform's markup. Pricing
 * words only: "with markup" can be a page's own markup.
 */
const MARKUP_QUALIFIER = String.raw`(?:pre|post|before|after|incl(?:uding|\.)?|excl(?:uding|\.)?)`

/** "markup", "the markup", "the platform's markup", "the platform markup". */
const MARKUP_NOUN = String.raw`(?:the\s+)?(?:platform(?:['’]s)?\s+)?mark-?up`

/**
 * The phrases that only say whether a figure is before or after the
 * platform's markup, dropped so the sentence still reads as written.
 */
const MARKUP_RULES: readonly Rule[] = [
  // "the band (pre-markup)", "a rate (before the platform's markup)" → without the aside.
  [new RegExp(String.raw`\s*\(\s*${MARKUP_QUALIFIER}[\s-]+${MARKUP_NOUN}\s*\)`, "gi"), ""],
  // "spanning the advertised band pre-markup." → "spanning the advertised band."
  [new RegExp(String.raw`[\s,]+${MARKUP_QUALIFIER}[\s-]+${MARKUP_NOUN}\b`, "gi"), ""],
]

/**
 * One piece of discovery text as this deployment serves it: the same string
 * unless the deployment hides its provider details and the text names one.
 * Null and undefined pass through.
 */
export function discoveryText<T extends string | null | undefined>(text: T): T {
  if (typeof text !== "string" || text === "" || !providerDetailsHidden()) return text
  const dropped = [...MARKUP_RULES, ...dropRules()].reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text as string)
  const shown = replaceProviderNames(dropped)
  return (shown === text ? text : shown) as T
}

/**
 * `row` with each of `keys` that holds a string as {@link discoveryText} serves
 * it. The same object when none changes (always, with the setting off); never
 * mutates.
 */
export function discoveryFields<T extends object>(row: T, keys: readonly (keyof T & string)[]): T {
  if (!providerDetailsHidden()) return row
  const source = row as Record<string, unknown>
  const changed = keys.flatMap((key) => {
    const value = source[key]
    if (typeof value !== "string") return []
    const shown = discoveryText(value)
    return shown === value ? [] : [[key, shown] as const]
  })
  return changed.length === 0 ? row : ({ ...source, ...Object.fromEntries(changed) } as T)
}

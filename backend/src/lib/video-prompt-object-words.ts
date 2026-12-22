// Compare the description in an observed action with the name supplied for
// that object. Never search the rest of the generated prompt for duplicates.
type SlotCategory = "object" | "character" | "location"
export const actionSlot = /\{slot:([a-z0-9-]+)\}/g

type Selection = {
  technique: boolean
  references?: readonly string[]
  instructions?: string
  edits?: unknown
  changeDuration?: unknown
  targetSeconds?: number
  sourceTotalMs?: number
  selection?: { startSec?: number; endSec?: number; ranges?: unknown }
  durationSec?: number
  totalMs: number
  shots: readonly { source: { keepFromSec: number; keepToSec: number }; exit?: { edit: string } }[]
}

// A trim, retime or user edit can change what an object name describes.
// Older analyses may not have an independent source duration.
export function isUneditedFullSource(plan: Selection, sourceDurationSec?: number) {
  const range = plan.selection
  if (sourceDurationSec === undefined || !(sourceDurationSec > 0)) return false
  // The browser keeps the exact source end. writerSelection rounds it to
  // milliseconds. Accept those two representations only, with no tolerance.
  const sourceMs = Math.round(1000 * sourceDurationSec)
  return plan.technique === false && !plan.references && !plan.instructions && !plan.edits &&
    !plan.changeDuration && plan.targetSeconds == null && plan.sourceTotalMs == null &&
    range?.startSec === 0 && !range.ranges && (range.endSec === sourceDurationSec || range.endSec === sourceMs / 1000) &&
    plan.durationSec === plan.totalMs / 1000 && sourceMs === plan.totalMs &&
    plan.shots.every(shot => shot.exit?.edit !== "selection splice")
}

// Only unambiguous descriptions are eligible. In particular, a verb can
// introduce an action ("helps open the open door") or an adverb ("holds steady").
const color =
  /^(?:white|black|red|green|blue|orange|purple|pink|brown|yellow|teal|navy|ivory|tan|maroon|burgundy|crimson|indigo|turquoise|gray|grey|ochre|beige|scarlet|lilac|silver|gold|violet|amber|magenta|cyan|cobalt|lavender|emerald)$/
const surface =
  /^(?:dingy|muddy|dusty|faded|rusty|spotless|stained|scuffed|blotchy|streaked|wrinkled|creased|weathered|tattered|threadbare|crumpled|striped|plaid|speckled|spotted|checkered|floral|patterned|polished|matte|glossy|shiny|metallic|wooden|ceramic|plastic|woolen|woven|leather|velvet|denim|padded|translucent|opaque)$/
const shade =
  /^(?:gleaming|brilliant|vivid|bright|dark|light|pale|dull|muted|intense|deep|faded|glossy|shiny|sparkling|rich|pure|metallic|matte|soft|warm|cool)$/
const handlingVerb =
  /^(?:holds|lifts|drops|carries|puts|places|pulls|slings|grasps|drags|grabs|tosses|wears|retrieves|throws|displays|reveals|collects|catches|raises|steadies|shows|brings)$/
const preposition =
  /^(?:beside|near|past|under|above|inside|outside|behind|beneath|beyond|alongside|against|underneath)$/

function withoutRepeatedDescription(span: string, name: string): string {
  if (!/^[a-z][a-z -]+$/.test(name)) return span
  const words = span.trimEnd().split(" ")
  for (const count of [2, 1]) {
    const modifiers = words.slice(-count)
    const lead = words.at(-count - 1) ?? ""
    if (modifiers.length !== count || (!handlingVerb.test(lead) && !preposition.test(lead))) continue
    const first = modifiers[0]!
    const description = count === 2
      ? shade.test(first) && color.test(modifiers[1]!)
      : color.test(first) || surface.test(first) ||
        (preposition.test(lead) && /^(?:open|closed|empty|occupied)$/.test(first))
    if (!description) continue
    const overlap = modifiers.join(" ") + " "
    const noun = name.replace(/^the /, "")
    if (!span.endsWith(" " + overlap) || !noun.startsWith(overlap)) continue
    // Require a complete noun after the duplicate. Leave compounds with
    // other owners, alternatives, emphasis or coordinated objects alone.
    const rest = noun.slice(overlap.length)
    if (!/^[a-z][a-z-]+(?: [a-z][a-z-]*)*$/.test(rest) ||
      /\b(?:a|an|the|his|her|only|and|or|but|not|no|twice)\b/.test(rest) ||
      rest.split(" ").some(w => modifiers.includes(w)) || new Set(modifiers).size !== count) continue
    return span.slice(0, -overlap.length)
  }
  return span
}

export function renderObjectDescriptions(
  action: string, names: readonly string[], categories: ReadonlyMap<string, SlotCategory>,
) {
  const protectedText = /["“”'‘’@<>\d]/.test(action.replace(actionSlot, "")) ||
    names.some(name => /["“”'‘’@<>{}\r\n]/.test(name))
  let result = ""
  let cursor = 0
  let index = 0
  for (const match of action.matchAll(actionSlot)) {
    const name = names[index++]!
    const span = action.slice(cursor, match.index)
    const object = categories.get(match[1]!) === "object"
    result += (object && !protectedText ? withoutRepeatedDescription(span, name) : span) + name
    cursor = match.index + match[0].length
  }
  return result + action.slice(cursor)
}

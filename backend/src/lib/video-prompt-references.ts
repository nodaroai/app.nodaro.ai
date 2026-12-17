import { z } from "zod"

const categories = z.array(z.enum(["character", "location", "object"])).min(1).max(3)
  .refine(list => new Set(list).size === list.length)

export function validReferences(input: string) {
  try {
    const plan = JSON.parse(input)
    return plan?.references === undefined || (plan.technique === false && categories.safeParse(plan.references).success)
  } catch {
    return false
  }
}

// Only the enumerated tokens enter the system message. The source analysis and
// frames remain available to determine actions, ownership and continuity.
export function referenceDirection(value: unknown) {
  if (value === undefined) return ""
  const tokens = categories.parse(value).map(category => "[" + category + "]").join(", ")
  return `
Reference placeholders override source identity descriptions in every overview and timed shot. Use these literal English tokens only for the selected categories: ${tokens}. Substitute them in place of names and identifying visual descriptions, including speaker labels, even when frames reveal the original identity. For one entity use the exact token. For multiple distinct entities in a selected category number ALL of them inside the brackets starting at 1, in first appearance order. Use one stable token per entity across all clips. Never add a subject just to include a token.
Keep unselected details, blocking, grips, object states, interactions, transitions, camera, sound and timing. Retain who speaks or sings and their actual words verbatim unless the user requested a change. Never replace actions, dialogue, lyrics or on-screen text with tokens. Describe the scene directly without a key or instructions for filling placeholders.`
}

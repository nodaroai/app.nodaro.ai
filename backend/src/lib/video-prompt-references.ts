import { z } from "zod"

export const referenceCategories = z.array(z.enum(["character", "location", "object"])).min(1).max(3)
  .refine(list => new Set(list).size === list.length)

export function validReferences(input: string) {
  try {
    const plan = JSON.parse(input)
    return plan?.references === undefined || (plan.technique === false && referenceCategories.safeParse(plan.references).success)
  } catch {
    return false
  }
}

// Only the selected categories enter the system message. The analysis's own
// labels and descriptions stay in the evidence, as data.
export function referenceDirection(value: unknown) {
  if (value === undefined) return ""
  const categories = referenceCategories.parse(value).join(", ")
  return `
Reference tokens override source identity descriptions in every overview and timed shot. The selected categories are: ${categories}. referenceKey in the source observations lists each entity of these categories, and each of its looks, with the exact token to write and the selected shot numbers where it applies. Write these literal tokens in place of names and identifying visual descriptions, including speaker labels, even when frames reveal the original identity. In every shot use the token listed for that shot. Never print a slot id or label. Never add a subject just to include a token. If a clearly distinct entity of a selected category is missing from referenceKey, give it the next free number of that category, such as @object_4 after @object_3. Never invent another look.
A token with sameAs is the SAME person, place or object in a changed state. In the shot where the change happens keep the opening token and direct the visible change as action. When a clip then moves on to the new token, say once that it is the same one, for example "the same man, now @character_1_look_2, opens the door". Never stage the two looks as two people or two objects.
Keep appearance out of the prompt for tokens: no face, build, hair, clothing, material or color, unless it is part of an action. It belongs in references. Items the key lists under a person that have a token of their own stay separate tokens. Keep unselected details, blocking, grips, object states, interactions, transitions, camera, sound and timing. Retain who speaks or sings and their actual words verbatim unless the user requested a change. Never replace actions, dialogue, lyrics or on-screen text with tokens.
Return references beside clips: exactly one entry for every token the prompts use, and one for the sameAs token of any look used. token is the literal token. name is a short plain English name that tells the entity apart from the others, such as "Protagonist", "Older detective" or "Harbor cafe". Start from the key's label. Avoid clothing, hair, color or anything else that changes later or that the user's instructions change. Name a look after its entity and the change, such as "Protagonist white suit" or "Protagonist soaked". Use no real person's name unless the source or the user gives it.
description is a complete standalone picture brief in English for that one state, after the user's edits: for a person the face, age, build, skin, hair, full outfit and accessories; for a place the layout, materials, light and fixed objects; for an object the shape, material, color and markings. Include worn or carried items listed for the person that have no token of their own. Describe one state only, never "initially", "later" or a change. A look restates everything that stays the same, then its own state. Never put action, camera, other tokens or story in a description. Use the frames to settle details, and never guess what is not visible.`
}

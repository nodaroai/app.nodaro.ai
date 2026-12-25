import { createContext } from "react"

/**
 * What a field card does when the value it already holds is picked again. A card's select tells that pick to its
 * `onRepick` alone (components/ui/select.tsx): `onValueChange` hears only of a new value. ConfigFieldRenderer sets it
 * around every card, so a pick of the running model forgets the retired model the node was saved on, as a pick of
 * another model does (lib/retired-choices.ts). Undefined outside a renderer: such a card has no node to write.
 */
export const CardRepickContext = createContext<(() => void) | undefined>(undefined)

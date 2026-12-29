import { meshTextureHoldCreditId } from "@nodaro/render-rules"
import type { UnitCreditId } from "../kit"
import { definition } from "./definition.generated"

// The row a run holds and is charged, named from the node's settings — the
// same rule as the backend price.ee.ts creditId (@nodaro/render-rules
// mesh-texture.ts): its texture size.
export const creditId: UnitCreditId = (data) => meshTextureHoldCreditId(definition.type, data)

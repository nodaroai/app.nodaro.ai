import { imageModel3dHoldCreditId } from "@nodaro/render-rules"
import type { UnitCreditId } from "../kit"
import { definition } from "./definition.generated"

// The row a run holds and is charged, named from the node's settings — the
// same rule as the backend price.ee.ts creditId (@nodaro/render-rules
// image-model3d.ts): its geometry quality and its texture.
export const creditId: UnitCreditId = (data) => imageModel3dHoldCreditId(definition.type, data)

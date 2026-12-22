import { objectSegmentHoldCreditId } from "@nodaro/render-rules"
import type { UnitCreditId } from "../kit"
import { definition } from "./definition.generated"

// The row a run holds, named from the node's settings — the same rule as the
// backend price.ee.ts creditId (@nodaro/render-rules object-segment.ts): its
// resolution, at one cutout per object named, else 6 (a marked image alone).
export const creditId: UnitCreditId = (data) => objectSegmentHoldCreditId(definition.type, data)

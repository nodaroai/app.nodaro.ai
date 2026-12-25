/**
 * The rules a node unit's list output is sized by before a first run: each
 * one, given a node's settings, answers the most items one run of the node
 * makes on that output, read the way the run reads its settings (the unit's
 * own run rule, never a re-reading of the field). A unit names its rule in
 * unit.json (`handles.outputs[].listRule`, a key here) and the generated
 * `UNIT_LIST_OUTPUTS` carries the key, so the run estimate
 * (node-fan-out.ts `unitListMost`) counts an Each wire from the output by
 * exactly what a run delivers (decided 2026-12-24). Keyed by the rule's own
 * name, never a node type.
 */
import { layerSplitRunLayersDelivered } from "./layer-split"
import { objectSegmentImagesHeld } from "./object-segment"

/** The most items one run with these settings makes on a list output. */
export type UnitListRuleFn = (data: Readonly<Record<string, unknown>>) => number

export const UNIT_LIST_RULES = {
  /** The layers a split delivers, the base picture apart: Max layers, or the layers a Nano Banana 3 run names, or as many as that model returns. */
  "layer-split-layers": layerSplitRunLayersDelivered,
  /** The cutouts a segmentation delivers: one per object named, or the most a run makes when a marked copy alone says what to cut. */
  "object-segment-cutouts": objectSegmentImagesHeld,
} as const satisfies Readonly<Record<string, UnitListRuleFn>>

/** A rule's key, as a unit's manifest names it. */
export type UnitListRule = keyof typeof UNIT_LIST_RULES

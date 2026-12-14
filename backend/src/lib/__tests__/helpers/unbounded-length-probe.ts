/**
 * The node data each output-length rule is probed on when a test asks "can this
 * node type return an unknown length?" (the invariant behind
 * UNBOUNDED_LENGTH_REASONS: what can return "unknown" is named there, and only that).
 *
 * Every type is probed on `{}`, a node naming nothing, which runs each lever's
 * default. A type whose unknown length depends on a model a saved node can
 * still name, but that is no longer its default, is probed on that model too,
 * so a change of default never flips the answer for the node type:
 * - extend-video: VEO Extend (and Runway Extend) add a length the catalog does
 *   not declare. A new node starts on Seedance 2.5 Extend (decided 2026-12-13),
 *   which is bounded, but a saved node may still name VEO Extend.
 */
export const UNBOUNDED_PROBE_DATA: Readonly<Record<string, ReadonlyArray<Record<string, unknown>>>> = {
  "extend-video": [{}, { provider: "veo-extend" }],
}

/** The data `type` is probed on: its own list, else a node naming nothing. */
export function probeDataOf(type: string): ReadonlyArray<Record<string, unknown>> {
  return Object.hasOwn(UNBOUNDED_PROBE_DATA, type) ? UNBOUNDED_PROBE_DATA[type]! : [{}]
}

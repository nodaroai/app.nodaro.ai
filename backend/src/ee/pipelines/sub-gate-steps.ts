import type { ANIMATE_SUB_GATES } from "@nodaro/shared/pipeline"

/**
 * The Stage 7 step that waits at each sub-gate, by its `sub_step_completed`
 * key. A step that pauses is not complete: the person's approval completes it.
 * Without that mark the resumed stage runs the step again and stops at the
 * same gate.
 */
export const SUB_GATE_STEP = {
  dialogue_recheck: "dialogue_recheck",
  silent_cut_preview: "silent_cut",
} as const satisfies Record<(typeof ANIMATE_SUB_GATES)[number], string>

/** The stage output after `gate` was approved: the gate is gone and its step is done. */
export function outputAfterApproval(
  output: Record<string, unknown>,
  gate: keyof typeof SUB_GATE_STEP,
): Record<string, unknown> {
  const { current_sub_gate: _approved, ...rest } = output
  const completed = (output.sub_step_completed as Record<string, boolean> | null | undefined) ?? {}
  return { ...rest, sub_step_completed: { ...completed, [SUB_GATE_STEP[gate]]: true } }
}

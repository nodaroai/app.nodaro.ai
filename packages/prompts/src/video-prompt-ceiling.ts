import {
  getMaxVideoPromptChars,
  takesNativeVideoNegative,
  videoNegativeSuffix,
} from "@nodaro/shared/models"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

/**
 * The number of characters of BASE prompt a provider will actually keep.
 *
 * `applyVideoNegativePrompt` (`packages/shared/src/model-constants.ts`) is the
 * single clamp every video path runs through. For a provider with a native
 * negative param the base prompt gets the whole model cap. For every other
 * provider the clamp folds the negative in as a `"\nAvoid: <neg>"` suffix and
 * RESERVES room for it FIRST — `room = promptMax - avoid.length` — so the base
 * prompt is cut at `cap - suffix`, not at `cap`.
 *
 * The video fold needs that same number, and PRIMARILY as its BUDGET: both
 * video routes hand it to `composeVideoPromptText` as `opts.cap`, and the
 * canvas and the editor hand it to `foldVideoPrompt`, where it decides which
 * clauses fall back to their shorter form and how many hint clauses are dropped.
 * It lives beside the composer so the server and the editor read one ceiling. So a wrong value here
 * mutates prompt CONTENT — too high sheds too little and hands the tail back to
 * the order-blind clamp (severing a reference binding or the end of the prose),
 * too low sheds a user-selected clause that would have fit. The routes' post-
 * assembly truncation warning is the same number's second, log-only consumer:
 * thresholding on the raw cap under-fires on exactly the runs that get truncated
 * (a prompt under the cap but over `cap - suffix` loses its tail silently). This
 * is the one place the reservation is mirrored, so the two video routes cannot
 * drift from each other — and a change to the suffix shape has one call site to fix.
 *
 * The suffix is measured by `videoNegativeSuffix` — the clamp's own helper —
 * with NO base prompt, which yields its WIDEST form. The separator widens to a
 * blank line for a prompt that ends inside a `[style]` section (the common case
 * once a `direction` folds), and this ceiling is computed before that prompt
 * exists. Budgeting the narrow form instead would under-shed by the one byte the
 * clamp then cuts off the end of the last look clause.
 *
 * `framesWithReferences`: the run sends its frames together with reference
 * images (`requestSendsFramesWithReferences`), which on a model that renders
 * such a run apart (Kling 3 Omni) has a limit and a negative field of its own.
 */
export function effectiveVideoPromptCeiling(
  provider: string,
  negativePrompt: string | undefined,
  framesWithReferences = false,
): number {
  const promptMax = getMaxVideoPromptChars(provider, framesWithReferences)
  const neg = negativePrompt?.trim()
  if (!neg || takesNativeVideoNegative(provider, framesWithReferences)) return promptMax
  // A model that takes no negative prompt has it dropped, not folded (catalog
  // `noNegativePrompt`): the base keeps the whole cap.
  if (MODEL_CATALOG[provider]?.noNegativePrompt === true) return promptMax
  // Mirrors `applyVideoNegativePrompt`'s non-native branch, through its own
  // suffix helper so the two cannot disagree about the shape.
  return Math.max(0, promptMax - videoNegativeSuffix(neg).length)
}

/**
 * {@link effectiveVideoPromptCeiling} for a canvas or editor run, where the
 * provider and the negative prompt are read from untrusted node data: no
 * provider means no limit (the fold runs uncapped, as it did before), and a
 * negative prompt that is not a string is no negative prompt. The orchestrator
 * and the editor both read the limit through here, so they budget the same.
 */
export function videoPromptCeilingFor(provider: string | undefined, negativePrompt: unknown, framesWithReferences = false): number | undefined {
  return provider
    ? effectiveVideoPromptCeiling(provider, typeof negativePrompt === "string" ? negativePrompt : undefined, framesWithReferences)
    : undefined
}

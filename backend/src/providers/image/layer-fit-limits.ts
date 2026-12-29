/**
 * The layer fit's time limits (decided 2026-12-29), in a module with no
 * imports so a run's delivery can read them without loading the matcher.
 */

/** How long one layer's search may take, from the moment it starts. */
export const FIT_LAYER_BUDGET_MS = 6_000
/**
 * How long the fit of every layer of one job may take, from the moment the
 * delivery asks to the moment it has its answer: the read of the job's state,
 * the downloads, the wait for a turn and every search. The one bound: the
 * delivery stops waiting at it (`layersFitted`), and each step inside is cut
 * to what is left of it. A layer not answered by then is flagged `budget`.
 */
export const FIT_JOB_CEILING_MS = 90_000

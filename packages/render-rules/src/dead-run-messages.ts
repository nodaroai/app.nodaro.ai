/**
 * What a run says when its text call had already stopped responding when its
 * owner cancelled it, in English. The server writes them on the job
 * (backend lib/cancel-dead-text-call.ts) and the app shows them in the
 * reader's language (frontend lib/execution-error-text.ts), so the two must
 * stay word for word.
 */

/** Written by the cancel itself: true whatever becomes of the run's credits. */
export const DEAD_RUN_CANCELLED_MESSAGE = "This run had stopped responding when it was cancelled."

/** Written once every credit the run held is confirmed returned. */
export const DEAD_RUN_RETURNED_MESSAGE = `${DEAD_RUN_CANCELLED_MESSAGE} The credits it held were returned.`

import { ERROR_DETAIL_MAX } from "./error-detail-max.js"

/**
 * A failed job's technical detail that is kept for the deployment's admins
 * (decided 2026-12-13), MARKED IN THE TEXT ITSELF.
 *
 * A job whose handler a private plugin contributed (lib/private-plugins/load.ts)
 * fails with the plugin's own `internalDetails`: text its authors write for
 * operators, naming the engine's internal steps and the models underneath.
 * Its owner reads the failure's sentence (`error_message`) and hint
 * (`error_hint`); the detail (`jobs.error_detail`) goes to admins only.
 *
 * The mark is a fixed prefix on the stored text, so it needs no new column and
 * travels with every copy of the words: a run's node state (`errorDetail`,
 * copied by the orchestrator, which never loads the plugins), a saved node's
 * data, a recorded webhook body, an app report. Every serving of the words
 * asks lib/provider-words.ts, which reads the mark. It survives the write's
 * own steps: redaction (`redactProviderDetail`: links cut to their host,
 * whitespace folded, the text cut at {@link ERROR_DETAIL_MAX}, its start kept)
 * and `markJobFailed`'s link rewrite (only `http(s)://` links change). The
 * prefix names nothing: no link, no provider, no product.
 *
 * Written in two places, where a plugin's text enters the column: the video
 * worker's failure write for a job a plugin's handler ran, and the plugin
 * toolkit's failure writers (`tk.jobs.markJobFailed*`). And in one more for
 * words that are not a plugin's: the jobs failure writer (`job-failure.ts`)
 * keeps the JavaScript engine's own error text this way when its caller gave
 * no detail. And where an error becomes a job's detail (`providerDetailOf`,
 * provider-error-detail.ts), for a failure thrown out of a private plugin's
 * engine function in a built-in step's job (lib/plugin-engine-failure.ts).
 * `provider-words-totality.test.ts` holds them all.
 */
export const ADMIN_ONLY_DETAIL_PREFIX = "[admin only] "

/**
 * `detail` marked as kept for admins, at most {@link ERROR_DETAIL_MAX}
 * characters with the mark (the text is cut, never the mark). Null for no
 * detail (null, undefined or empty): a failure with no words stays one. Text
 * already marked is returned marked once.
 */
export function adminOnlyDetail(detail: string | null | undefined): string | null {
  if (typeof detail !== "string" || detail === "") return null
  const marked = isAdminOnlyDetail(detail) ? detail : `${ADMIN_ONLY_DETAIL_PREFIX}${detail}`
  return marked.slice(0, ERROR_DETAIL_MAX)
}

/** Whether these words carry the mark: text that begins with {@link ADMIN_ONLY_DETAIL_PREFIX}. */
export function isAdminOnlyDetail(words: unknown): boolean {
  return typeof words === "string" && words.startsWith(ADMIN_ONLY_DETAIL_PREFIX)
}

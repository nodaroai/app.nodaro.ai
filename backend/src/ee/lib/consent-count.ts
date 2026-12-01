import { z } from "zod"
import { supabase } from "../../lib/supabase.js"

/**
 * The privacy popup's counts (migration 888): how often each wording of the
 * shared header's popup was shown and answered. A row is a day, the backend's
 * environment, the popup's version, which popup, the visitor's country and
 * the event, with a count: nobody is in it.
 *
 * Events, each sent only while the popup's question is still open:
 *  - `shown`: the popup was drawn for a visitor with no earlier answer;
 *  - `accept` / `reject`: its two buttons;
 *  - `custom-measure` / `custom-none`: the choices dialog saved, with
 *    measurement on or off;
 *  - `browsed`: the notice, browsing on turned measurement on;
 *  - `welcome`: measurement allowed by the welcome credits' claim.
 */
export const CONSENT_COUNT_EVENTS = ["shown", "accept", "reject", "custom-measure", "custom-none", "browsed", "welcome"] as const
export type ConsentCountEvent = (typeof CONSENT_COUNT_EVENTS)[number]

/** The popups counted: the banner that asks first, and the notice. Where nothing is asked first nothing is counted. */
export const CONSENT_COUNT_MODES = ["in", "no"] as const
export type ConsentCountMode = (typeof CONSENT_COUNT_MODES)[number]

/** The backends whose counts are kept, each apart: they share one database. */
export const CONSENT_COUNT_ENVS = ["production", "staging"] as const
export type ConsentCountEnv = (typeof CONSENT_COUNT_ENVS)[number]

export const consentCountBody = z
  .object({
    version: z.number().int().min(1).max(99),
    mode: z.enum(CONSENT_COUNT_MODES),
    event: z.enum(CONSENT_COUNT_EVENTS),
  })
  .strict()

export type ConsentCountBody = z.infer<typeof consentCountBody>

/** The environment a count is filed under; null for any other install, which counts nothing. */
export function countEnvOf(runtimeEnv: string): ConsentCountEnv | null {
  return (CONSENT_COUNT_ENVS as readonly string[]).includes(runtimeEnv) ? (runtimeEnv as ConsentCountEnv) : null
}

/** The day a count belongs to: the UTC date, `YYYY-MM-DD`. */
export function countDayOf(at: Date): string {
  return at.toISOString().slice(0, 10)
}

export interface ConsentCountRow {
  readonly day: string
  readonly env: ConsentCountEnv
  readonly version: number
  readonly mode: ConsentCountMode
  /** Two capitals, or "??" where the place is not known. */
  readonly country: string
  readonly event: ConsentCountEvent
}

/** Adds one to a count. Never throws: a count that cannot be written is said in `error`. */
export async function bumpConsentCount(row: ConsentCountRow): Promise<{ error: string | null }> {
  try {
    const { error } = await supabase.rpc("bump_consent_count", {
      p_day: row.day,
      p_env: row.env,
      p_version: row.version,
      p_mode: row.mode,
      p_country: row.country,
      p_event: row.event,
    })
    return { error: error ? error.message : null }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

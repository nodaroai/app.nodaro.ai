/**
 * The shape of a whole Extend Video run's price id that names the seconds the
 * run sends and adds — part of the public credit-id contract:
 *
 *   `<provider>:<resolution>:sent-<S>s:added-<A>s[:silent]`
 *
 * - `<provider>`: the Extend Video provider the run is made on;
 * - `<resolution>`: the one the run renders at and is priced by;
 * - `<S>`: the seconds of the source the run sends (a positive number, written
 *   exactly as JavaScript prints it);
 * - `<A>`: the whole seconds the run adds.
 * - `:silent`: written only for a run whose sound is turned off (decided
 *   2026-12-25). A run with its sound on, or that names no sound setting, has
 *   no such segment, so every id written before the marker existed reads as
 *   it did. Nothing else may follow `added-<A>s`.
 *
 * One spelling for every provider charged by the seconds it sends: Gemini
 * Omni Flash 1.2 Extend (`geminiOmniExtendQuoteCreditId`) and the providers
 * priced on a rate row (`seedanceExtendRunCreditId`, credit-identifiers.ts).
 * Which providers, resolutions and lengths the server prices is the server's
 * to say: an id it does not price lands in `missing`.
 *
 * Only the id's shape lives here; no price does.
 */

const NUMBER = String.raw`\d{1,7}(?:\.\d{1,20})?`
const RUN_ID = new RegExp(`^([0-9a-z][0-9a-z.-]*):([0-9a-z]+):sent-(${NUMBER})s:added-(\\d{1,3})s(:silent)?$`)

/** A `<provider>:<resolution>:sent-<S>s:added-<A>s` id, read back. */
export interface ExtendRunQuoteCreditIdParts {
  /** The Extend Video provider the id names. */
  readonly provider: string
  /** The resolution the run renders at. */
  readonly resolution: string
  /** The seconds of the source sent. */
  readonly sentSec: number
  /** The whole seconds added. */
  readonly addedSec: number
  /** The run's sound is turned off (the id ends in `:silent`). Absent: on, or not named. */
  readonly silent?: true
}

/** `<provider>:<resolution>:sent-<S>s:added-<A>s`, then `:silent` for a run with its sound off; the numbers written as JavaScript prints them. */
export function extendRunQuoteCreditIdOf(parts: ExtendRunQuoteCreditIdParts): string {
  return `${parts.provider}:${parts.resolution}:sent-${String(parts.sentSec)}s:added-${String(parts.addedSec)}s${parts.silent ? ":silent" : ""}`
}

/** The parts of such an id by its shape alone, or undefined. */
export function parseExtendRunQuoteCreditId(id: string): ExtendRunQuoteCreditIdParts | undefined {
  if (typeof id !== "string") return undefined
  const m = RUN_ID.exec(id)
  if (!m) return undefined
  const sentSec = Number(m[3])
  const addedSec = Number(m[4])
  if (!Number.isFinite(sentSec) || sentSec <= 0 || !Number.isInteger(addedSec) || addedSec <= 0) return undefined
  return { provider: m[1]!, resolution: m[2]!, sentSec, addedSec, ...(m[5] ? { silent: true as const } : {}) }
}

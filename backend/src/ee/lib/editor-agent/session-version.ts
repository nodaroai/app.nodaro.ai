/**
 * A session opened on a named version of a project (`EDITOR_AGENT_FEATURES`
 * lists `projects`). The server never restores anything on an agent's word:
 * the session only carries the version asked for (its link names it, `&v=`),
 * and the person's tab asks the person, as the project opens, whether to
 * restore that version or keep the latest. The tab restores through the
 * editor's own restore, then pairs, and says what the person chose WITH ITS
 * PAIRING, naming the version it asked the person about (`version`): stored in
 * the same step as the pairing, and only when that number is the version the
 * session was opened on (`scripts.ts`); a missing or other number is ignored,
 * and the view then reads `unknown`. An agent cannot set it: no route of the
 * agent's side writes it.
 *
 * Final once the tab has paired. A rejoin never says it (a reloaded page no
 * longer knows what the person chose when the link was opened), so what an
 * agent reads after the pairing never changes: `unknown` stays `unknown`, and
 * an outcome is never replaced. An agent is therefore never told one thing
 * and later another about whether a restore happened.
 *
 * What the agent reads (`version` in the session view, where `projects` is on):
 *   - `pending`: no tab has paired yet;
 *   - `restored` / `kept_latest` / `not_restored` (the tab did not confirm a
 *     restore of this version, and one may still have landed; `reason`, when
 *     the tab gave one: `storage_full`, `held_elsewhere` (another tab held the
 *     project and the person did not take it over) or `failed`; none when the
 *     project has no such version);
 *   - `unknown`: a tab paired without saying (a page older than version links
 *     opens the latest and says nothing). Read the timeline to see what is open.
 */
import { z } from "zod"
import type { SessionRecord } from "./sessions.js"

export const VERSION_OUTCOMES = ["restored", "kept_latest", "not_restored"] as const
export type VersionOutcome = (typeof VERSION_OUTCOMES)[number]
export type VersionOutcomeShown = VersionOutcome | "pending" | "unknown"
/** Why a restore was refused, from a closed list: never the tab's own words. */
export const VERSION_REASONS = ["storage_full", "held_elsewhere", "failed"] as const
export type VersionReason = (typeof VERSION_REASONS)[number]

const OUTCOMES: ReadonlySet<string> = new Set(VERSION_OUTCOMES)
const REASONS: ReadonlySet<string> = new Set(VERSION_REASONS)

/** A version number, as the version column holds it. */
export const sessionVersionNumber = z.number().int().min(1).max(2_147_483_647)

/** What the person chose, as a pairing says it, with the version it asked about (`versionAsked`); a reason only with `not_restored`. */
export type VersionSaid = { versionOutcome?: VersionOutcome; versionReason?: VersionReason; versionAsked?: number }

const outcomeSaid = z.enum(VERSION_OUTCOMES).optional().catch(undefined)
const reasonSaid = z.enum(VERSION_REASONS).optional().catch(undefined)
const versionAskedSaid = sessionVersionNumber.optional().catch(undefined)

/**
 * What a pairing body says of the version, read off the body as it came (the
 * pairing's own schema does not name it). An outcome counts only with the
 * version the page asked the person about (`version`, a whole number from 1):
 * without one, or with anything but one of the three outcomes (from a newer
 * page or a broken one), nothing is said. A reason counts only from the closed
 * list and only with `not_restored`. A pairing never fails for any of them.
 */
export function versionSaidOf(body: unknown): VersionSaid {
  const fields = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
  const versionOutcome = outcomeSaid.parse(fields.versionOutcome)
  const versionAsked = versionAskedSaid.parse(fields.version)
  if (!versionOutcome || versionAsked === undefined) return {}
  const versionReason = versionOutcome === "not_restored" ? reasonSaid.parse(fields.versionReason) : undefined
  return versionReason ? { versionOutcome, versionReason, versionAsked } : { versionOutcome, versionAsked }
}

/** A stored outcome, as a session record reads it (anything else: none). */
export const storedOutcome = (value: string | undefined): VersionOutcome | undefined => (value !== undefined && OUTCOMES.has(value) ? (value as VersionOutcome) : undefined)

/** A stored reason, as a session record reads it (anything else: none). */
export const storedReason = (value: string | undefined): VersionReason | undefined => (value !== undefined && REASONS.has(value) ? (value as VersionReason) : undefined)

/** A stored version number, as a session record reads it (anything else: none). */
export function storedVersion(value: string | undefined): number | undefined {
  if (!value || !/^[1-9][0-9]{0,9}$/.test(value)) return undefined
  const n = Number(value)
  return n <= 2_147_483_647 ? n : undefined
}

/** The session's version as the agent reads it, or null when none was asked. */
export function sessionVersionView(record: SessionRecord): { asked: number; outcome: VersionOutcomeShown; reason?: VersionReason } | null {
  if (record.version === undefined) return null
  const outcome = record.versionOutcome ?? (record.pairedAt !== null ? "unknown" : "pending")
  return outcome === "not_restored" && record.versionReason ? { asked: record.version, outcome, reason: record.versionReason } : { asked: record.version, outcome }
}

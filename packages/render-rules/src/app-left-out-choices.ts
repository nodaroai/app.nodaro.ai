/**
 * The choices a published app leaves out: combinations of its exposed fields that the video route of a
 * model in it refused when the app was published. The publish goes ahead without them: they are left out
 * of the listed "up to", stored with the version (in its `snapshot_settings`, under
 * {@link LEFT_OUT_CHOICES_SETTINGS_KEY}), and every run of that version that makes one of them is refused
 * with the refusal the route gave, whatever the route takes by then, so no run is charged above the range
 * the app lists. The app's own screens do not offer them.
 *
 * ONE reading, shared by the server (every app run lane, and the orchestrator for every app run) and the
 * app screens (which values a field offers): a run makes a left-out choice when each field of one stored
 * combination holds that combination's value, compared as the listing enumerated it (a value's text; an
 * unset field reads as empty).
 */

import { runningAllowedValues } from "@nodaro/shared/models"

/** Where a published version's left-out choices are kept, in its `snapshot_settings`. */
export const LEFT_OUT_CHOICES_SETTINGS_KEY = "leftOutChoices"

/** An exposed field the listing enumerated: the node and the node-data key a choice writes, and every value it takes. */
export interface LeftOutChoiceField {
  readonly nodeId: string
  readonly field: string
  readonly values: ReadonlyArray<unknown>
  /** A field that names the node's model (it decides what the others take). */
  readonly model: boolean
}

/** One refused combination: a value for every field, in the order of `fields`, and the route's refusal. */
export interface LeftOutChoice {
  readonly values: ReadonlyArray<unknown>
  /** The route refusal's reason (`route_cannot_take_request`'s `reason`). */
  readonly reason: string
  /** The price id the refused request was priced under. */
  readonly identifier: string
}

export interface LeftOutChoices {
  readonly fields: ReadonlyArray<LeftOutChoiceField>
  readonly choices: ReadonlyArray<LeftOutChoice>
}

/** A value as the comparison reads it: its text; unset (undefined, null, "") reads as empty. */
export function leftOutValueKey(value: unknown): string {
  if (value === undefined || value === null) return ""
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)

/** A version's left-out choices, read from its `snapshot_settings`; null when it has none (or holds none that reads). */
export function readLeftOutChoices(settings: unknown): LeftOutChoices | null {
  if (!isRecord(settings)) return null
  const raw = settings[LEFT_OUT_CHOICES_SETTINGS_KEY]
  if (!isRecord(raw) || !Array.isArray(raw.fields) || !Array.isArray(raw.choices)) return null
  const fields: LeftOutChoiceField[] = []
  for (const f of raw.fields) {
    if (!isRecord(f) || typeof f.nodeId !== "string" || typeof f.field !== "string") return null
    fields.push({ nodeId: f.nodeId, field: f.field, values: Array.isArray(f.values) ? f.values : [], model: f.model === true })
  }
  const choices: LeftOutChoice[] = []
  for (const c of raw.choices) {
    if (!isRecord(c) || !Array.isArray(c.values) || c.values.length !== fields.length) return null
    // A choice hidden by the route that runs its model exclusively follows the LIVE state (route-choices.ts):
    // it is never frozen with a version, so one any publish stored reads as none.
    if (c.reason === ROUTE_HIDDEN_CHOICE_REASON) continue
    choices.push({ values: c.values, reason: typeof c.reason === "string" ? c.reason : "other", identifier: typeof c.identifier === "string" ? c.identifier : "" })
  }
  // A set with no fields names no choice: its combinations (no value at all) would read as every run.
  return choices.length > 0 && fields.length > 0 ? { fields, choices } : null
}

/**
 * The refusal reason of a choice its model is not offered right now (the server's
 * `choice_not_offered`): such a choice is offered again, and taken, as soon as the
 * route serves it, so a version never keeps it as a choice it left out.
 */
export const ROUTE_HIDDEN_CHOICE_REASON = "choice_not_offered"

/** `settings` with `leftOut` stored (or the key removed when there is none). Never mutates. */
export function withLeftOutChoices(settings: Record<string, unknown> | null | undefined, leftOut: LeftOutChoices | null | undefined): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...(settings ?? {}) }
  delete rest[LEFT_OUT_CHOICES_SETTINGS_KEY]
  return leftOut && leftOut.choices.length > 0 ? { ...rest, [LEFT_OUT_CHOICES_SETTINGS_KEY]: leftOut } : rest
}

/**
 * The stored settings with `leftOut` in place of the set they hold, or null when they already hold it (compared
 * as {@link readLeftOutChoices} reads both, so a stored key order never reads as a change). A backfill writes
 * the version's settings only when this is not null. Never mutates.
 */
export function leftOutChoicesWrite(
  settings: Record<string, unknown> | null | undefined,
  leftOut: LeftOutChoices | null | undefined,
): Record<string, unknown> | null {
  const next = withLeftOutChoices(settings, leftOut)
  const same = JSON.stringify(readLeftOutChoices(settings)) === JSON.stringify(readLeftOutChoices(next))
  // A malformed stored set reads as none: replaced (or removed) all the same.
  const strayKey = settings != null && LEFT_OUT_CHOICES_SETTINGS_KEY in settings && readLeftOutChoices(settings) === null
  return same && !strayKey ? null : next
}

/** One field of a {@link LeftOutPattern} and the value it holds. */
export interface LeftOutPatternEntry {
  readonly field: LeftOutChoiceField
  readonly value: unknown
}

/**
 * Left-out choices said as briefly as they read: the fields a combination needs, each at its value; a field
 * left out of `entries` makes no difference (every value it takes is left out beside the others).
 */
export interface LeftOutPattern {
  readonly entries: ReadonlyArray<LeftOutPatternEntry>
  readonly reason: string
  readonly identifier: string
}

/**
 * The left-out choices merged where a field makes no difference: combinations that differ only in one field,
 * with the same refusal, and together hold every value that field takes, read as one without the field (each
 * field in turn, so Auto refused at every size on one model reads "that model, Auto"). The patterns cover
 * exactly the stored combinations; a field whose stored value is not one of its listed values never merges.
 */
export function leftOutChoicePatterns(leftOut: LeftOutChoices | null | undefined): LeftOutPattern[] {
  if (!leftOut) return []
  const ANY = Symbol("any")
  type Row = { values: Array<unknown>; reason: string; identifier: string }
  let rows: Row[] = leftOut.choices.map((c) => ({ values: [...c.values], reason: c.reason, identifier: c.identifier }))
  const keyOf = (v: unknown) => (v === ANY ? "\u0000any" : leftOutValueKey(v))
  leftOut.fields.forEach((f, at) => {
    const domain = new Set(f.values.map(leftOutValueKey))
    if (domain.size < 2) return
    const groups = new Map<string, Row[]>()
    for (const r of rows) {
      const key = JSON.stringify([r.reason, r.identifier, ...r.values.map((v, i) => (i === at ? "" : keyOf(v)))])
      groups.set(key, [...(groups.get(key) ?? []), r])
    }
    const next: Row[] = []
    for (const group of groups.values()) {
      const held = new Set(group.map((r) => keyOf(r.values[at])))
      if ([...domain].every((v) => held.has(v))) {
        next.push({ ...group[0]!, values: group[0]!.values.map((v, i) => (i === at ? ANY : v)) })
        // A value outside the listed ones stays a combination of its own.
        next.push(...group.filter((r) => !domain.has(keyOf(r.values[at]))))
      } else {
        next.push(...group)
      }
    }
    rows = next
  })
  return rows.map((r) => ({
    entries: r.values.flatMap((value, i) => (value === ANY ? [] : [{ field: leftOut.fields[i]!, value }])),
    reason: r.reason,
    identifier: r.identifier,
  }))
}

/** Reads a field's current value: the node's data with the run's values on it. */
export type LeftOutValueOf = (nodeId: string, field: string) => unknown

/** The stored combination the current values make, or null when they make none. */
export function leftOutChoiceOf(leftOut: LeftOutChoices | null | undefined, valueOf: LeftOutValueOf): LeftOutChoice | null {
  // No field, no choice: a combination of nothing would hold for every run, so it matches none.
  if (!leftOut || leftOut.fields.length === 0) return null
  const current = leftOut.fields.map((f) => leftOutValueKey(valueOf(f.nodeId, f.field)))
  return leftOut.choices.find((c) => c.values.every((v, i) => leftOutValueKey(v) === current[i])) ?? null
}

/** {@link leftOutChoiceOf} over a graph whose nodes carry the run's values. */
export function leftOutChoiceInGraph(
  leftOut: LeftOutChoices | null | undefined,
  nodes: ReadonlyArray<{ readonly id?: string; readonly data?: unknown }>,
): LeftOutChoice | null {
  if (!leftOut) return null
  const byId = new Map(nodes.map((n) => [n.id, isRecord(n.data) ? n.data : {}]))
  return leftOutChoiceOf(leftOut, (nodeId, field) => byId.get(nodeId)?.[field])
}

/**
 * The values (as {@link leftOutValueKey} reads them) one field of an app's screen does not offer, given the
 * other fields' current values: each value that, with the others where they are, makes a left-out choice.
 * A field that names a model leaves out only a model no combination of the other fields can run (the user
 * picks the model first; the other fields then leave out what that model refuses), so a model is never
 * hidden by a length or a size the user has yet to change.
 */
export function leftOutFieldValues(
  leftOut: LeftOutChoices | null | undefined,
  nodeId: string,
  field: string,
  valueOf: LeftOutValueOf,
): ReadonlySet<string> {
  const out = new Set<string>()
  if (!leftOut) return out
  const at = leftOut.fields.findIndex((f) => f.nodeId === nodeId && f.field === field)
  if (at < 0) return out
  const target = leftOut.fields[at]!
  if (target.model) {
    // Every combination of the other fields' values, refused with this one.
    const others = leftOut.fields.filter((_, i) => i !== at)
    const needed = others.reduce((n, f) => n * Math.max(1, new Set(f.values.map(leftOutValueKey)).size), 1)
    for (const value of new Set(target.values.map(leftOutValueKey))) {
      const refused = new Set(
        leftOut.choices
          .filter((c) => leftOutValueKey(c.values[at]) === value)
          .map((c) => JSON.stringify(c.values.filter((_, i) => i !== at).map(leftOutValueKey))),
      )
      if (refused.size >= needed) out.add(value)
    }
    return out
  }
  const current = leftOut.fields.map((f) => leftOutValueKey(valueOf(f.nodeId, f.field)))
  for (const c of leftOut.choices) {
    if (c.values.every((v, i) => i === at || leftOutValueKey(v) === current[i])) out.add(leftOutValueKey(c.values[at]))
  }
  return out
}

type AllowedValue = string | number | boolean

/**
 * The values an app offers for a field, with the choices the app left out at publish taken away (its route
 * refused them, and a run that makes one is refused). They are not offered, as a value the publisher restricted
 * away is not: the field's `allowedValues` narrows to the values the listing enumerated for it (the publisher's own
 * restriction where set) less the ones left out beside the other fields' current values. A field that leaves
 * nothing out keeps its restriction (or none) as it was.
 */
export function appOfferedValues(
  leftOut: LeftOutChoices | null | undefined,
  nodeId: string,
  field: string,
  restricted: AllowedValue[] | undefined,
  valueOf: LeftOutValueOf,
): AllowedValue[] | undefined {
  // A retired video model is offered as the model it runs as (RETIRED_VIDEO_PROVIDERS), as the run checks it.
  const allowedValues = runningAllowedValues(field, restricted)
  if (!leftOut) return allowedValues
  const out = leftOutFieldValues(leftOut, nodeId, field, valueOf)
  if (out.size === 0) return allowedValues
  const domain = leftOut.fields.find((f) => f.nodeId === nodeId && f.field === field)?.values ?? []
  const base: unknown[] = allowedValues ?? [...domain]
  return base.filter((v): v is AllowedValue => (typeof v === "string" || typeof v === "number" || typeof v === "boolean") && !out.has(leftOutValueKey(v)))
}

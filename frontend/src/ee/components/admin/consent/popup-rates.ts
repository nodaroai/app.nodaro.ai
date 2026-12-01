/**
 * The privacy popup's counts as rates, for Admin → Site analytics. Pure: the
 * counts come from GET /v1/admin/consent/counts
 * (backend/src/ee/routes/admin-consent-counts.ts), one per popup, version and
 * event.
 */

export type PopupMode = "in" | "no"
export type ConsentCountEvent = "shown" | "accept" | "reject" | "custom-measure" | "custom-none" | "browsed" | "welcome"

export interface ConsentCountRow {
  readonly mode: PopupMode
  readonly version: number
  readonly event: ConsentCountEvent
  readonly count: number
}

export interface PopupVersionCounts {
  readonly shown: number
  readonly accept: number
  readonly reject: number
  /** The choices dialog saved with measurement on. */
  readonly customMeasure: number
  /** The choices dialog saved with measurement off. */
  readonly customNone: number
  /** The notice: browsing on turned measurement on. */
  readonly browsed: number
  /** Measurement allowed by the welcome credits' claim. */
  readonly welcome: number
}

/** Each popup's versions are read once each popup has been shown this often in each version. */
export const SHOWS_TO_READ = 400

const POPUPS: readonly PopupMode[] = ["in", "no"]

const FIELD: Readonly<Record<ConsentCountEvent, keyof PopupVersionCounts>> = {
  shown: "shown",
  accept: "accept",
  reject: "reject",
  "custom-measure": "customMeasure",
  "custom-none": "customNone",
  browsed: "browsed",
  welcome: "welcome",
}

const NONE: PopupVersionCounts = { shown: 0, accept: 0, reject: 0, customMeasure: 0, customNone: 0, browsed: 0, welcome: 0 }

/** The counts of each popup by version. A popup, version or event this page does not know is left out. */
export function countsByPopup(rows: readonly ConsentCountRow[]): Record<PopupMode, Record<number, PopupVersionCounts>> {
  const byPopup: Record<PopupMode, Record<number, PopupVersionCounts>> = { in: {}, no: {} }
  for (const row of rows) {
    if (!POPUPS.includes(row.mode)) continue
    const field = Object.hasOwn(FIELD, row.event) ? FIELD[row.event] : undefined
    if (!field || !Number.isInteger(row.version)) continue
    const before = byPopup[row.mode][row.version] ?? NONE
    byPopup[row.mode] = { ...byPopup[row.mode], [row.version]: { ...before, [field]: before[field] + row.count } }
  }
  return byPopup
}

/** `part` over the shows; none before anything was shown. */
export function rate(part: number, shown: number): number | null {
  return shown > 0 ? part / shown : null
}

/** Every way the banner turned measurement on: Accept, the dialog with measurement on, and the welcome claim. */
export function measurementYes(counts: PopupVersionCounts): number {
  return counts.accept + counts.customMeasure + counts.welcome
}

/** z for a two-sided 95% interval. */
const Z_95 = 1.959964

/**
 * Version b's rate minus version a's, with its 95% interval (two proportions,
 * the normal approximation). None while either version has no shows, while
 * neither has a single deciding answer (there is nothing to compare), and
 * when a version counts more answers than shows: those counts do not add up,
 * and a rate above 100% is never clamped into a figure that looks right.
 */
export function compareRates(
  a: { readonly part: number; readonly shown: number },
  b: { readonly part: number; readonly shown: number },
): { diff: number; low: number; high: number } | null {
  if (a.shown <= 0 || b.shown <= 0) return null
  if (a.part > a.shown || b.part > b.shown) return null
  if (a.part === 0 && b.part === 0) return null
  const pa = a.part / a.shown
  const pb = b.part / b.shown
  const diff = pb - pa
  const margin = Z_95 * Math.sqrt((pa * (1 - pa)) / a.shown + (pb * (1 - pb)) / b.shown)
  return { diff, low: diff - margin, high: diff + margin }
}

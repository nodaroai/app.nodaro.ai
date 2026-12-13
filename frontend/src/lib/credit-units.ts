import { surfaceUnitLabel } from "@nodaro/shared/runtime-config"
import {
  surfaceCreditUnitLabel,
  surfaceCreditUnitLabels,
  surfaceCreditUnitDecimals,
  surfaceCreditUnitRate,
  surfaceCreditsToUnits,
} from "./surface-selectors"
import { formatNumber } from "@/lib/i18n/format"
import { useLocaleStore } from "@/lib/locale-store"

/**
 * Credit figures in the DISPLAY unit (Phase B).
 *
 * Two kinds of credit figure reach the screen, and they must not be mixed up:
 *
 *  - CLIENT-computed Nodaro credits — NODE_CREDIT_COSTS, the run estimate,
 *    a balance from /v1/user/credits, `estimatedCredits` on a server row.
 *    These are raw and are converted HERE, once, at the render boundary
 *    (`creditUnits`), and labeled with the deployment's unit (`creditUnitLabel`).
 *    Gate inputs stay raw: the run precheck compares an estimate against the
 *    balance in Nodaro credits and converts only what it shows (H11).
 *
 *  - Figures that arrive from the billing seam already in the display unit —
 *    `/v1/jobs/cost-summary` and `/v1/billing/account` — and carry their own
 *    `unit`. Render those VERBATIM next to `serverUnitLabel(unit)`; never pass
 *    them through `creditUnits` (a second conversion) and never pair them with
 *    `creditUnitLabel()` (a label derived elsewhere).
 *
 * Unconfigured deployments get the mainline literals back unchanged: rate 1,
 * label "CR" (or the locale's short label the caller passes).
 */

/**
 * A client-computed credit figure in the display unit. `?? 0` is for
 * ESTIMATES only — a site whose value means "no estimate yet" — and is the
 * atom's long-standing contract. A figure the billing authority answered
 * must decide null → em-dash BEFORE calling this (§5.2 rule 1).
 */
export function creditUnits(credits: number | null | undefined): number {
  return surfaceCreditsToUnits(credits ?? 0) ?? 0
}

/**
 * A figure the person typed in the display unit, as whole Nodaro credits: the
 * inverse of {@link creditUnits} (identity when no unit is configured). Only
 * digits and one decimal point or comma with at most the unit's decimals are
 * read, so a grouping separator ("1,000", "1.000") is never taken for a
 * decimal. `invalid` for anything else, `not_whole` for a figure that is not a
 * whole number of credits (the ledger keeps whole credits; the billing
 * console's input refuses the same), with `step`, the display figure of one
 * credit.
 */
export function creditsOfTypedUnits(text: string): { readonly credits: number } | { readonly error: "invalid" } | { readonly error: "not_whole"; readonly step: number } {
  const decimals = surfaceCreditUnitDecimals()
  const shape = decimals > 0 ? new RegExp(`^\\d+(?:[.,]\\d{1,${decimals}})?$`) : /^\d+$/
  const trimmed = text.trim()
  if (!shape.test(trimmed)) return { error: "invalid" }
  const units = Number(trimmed.replace(",", "."))
  if (!Number.isFinite(units)) return { error: "invalid" }
  const credits = units / surfaceCreditUnitRate()
  const whole = Math.round(credits)
  // A figure the unit's decimals print exactly converts back to within float noise of a whole credit.
  if (Math.abs(credits - whole) > 1e-6) return { error: "not_whole", step: creditUnits(1) }
  return { credits: whole }
}

/**
 * {@link creditUnits}, written `≈N` when the figure is an ESTIMATE — a metered
 * LLM call's price, charged its actual usage after the run (spec §8.5). `≈` is
 * a symbol, never a translated string; a fixed figure is returned unchanged.
 */
export function creditUnitsApprox(credits: number | null | undefined, estimate: boolean | undefined): number | string {
  const n = creditUnits(credits)
  return estimate ? `≈${n}` : n
}

/**
 * The short unit label for a client-computed figure. `codeDefault` is what
 * the site rendered before the display unit existed (the locale's "CR" /
 * "קר׳"), so an unconfigured deployment is byte-identical.
 */
export function creditUnitLabel(codeDefault = "CR"): string {
  const configured = surfaceCreditUnitLabel()
  return configured === "CR" ? codeDefault : viewerUnitWord(surfaceCreditUnitLabels(), configured)
}

/**
 * The deployment's unit in the viewer's language: the word it gives for the
 * language on screen (`billing.unitLabels`, read live at render like every
 * other label here), else `single`, the label it uses everywhere else. With
 * no per-language words the store is not read at all.
 */
function viewerUnitWord(labels: Readonly<Record<string, string>> | undefined, single: string): string {
  return labels ? surfaceUnitLabel(labels, useLocaleStore.getState().locale, single) : single
}

/** `"12 CR"` — the two above, joined the way every hand-rolled site did. */
export function formatCreditUnits(
  credits: number | null | undefined,
  opts: { readonly label?: string; readonly localized?: boolean } = {},
): string {
  const n = creditUnits(credits)
  const figure = opts.localized ? formatNumber(n) : String(n)
  return `${figure} ${creditUnitLabel(opts.label)}`
}

/**
 * The label for a figure the billing seam already converted. The provider's
 * own unit id (`"credits"`) is what the mainline nodaro-cloud provider reports
 * and maps to the short label a site used; anything else is the configured
 * display label and is rendered as-is.
 */
export function serverUnitLabel(unit: string | undefined, codeDefault = "CR"): string {
  if (!unit || unit === "credits") return codeDefault
  // The seam sends the deployment's single label; a unit it does not call by that name is rendered as sent.
  return unit === surfaceCreditUnitLabel() ? viewerUnitWord(surfaceCreditUnitLabels(), unit) : unit
}

/**
 * The label for a `display` object: figures that came with their own unit and,
 * where the deployment gives them, its words per language (`unitLabels`, the
 * balance's and the model costs'). The word the server sent for the viewer's
 * language, else {@link serverUnitLabel} of the unit.
 */
export function displayUnitLabel(display: { readonly unit: string; readonly unitLabels?: Readonly<Record<string, string>> }, codeDefault = "CR"): string {
  return viewerUnitWord(display.unitLabels, serverUnitLabel(display.unit, codeDefault))
}

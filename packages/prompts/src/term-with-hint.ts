/**
 * `term (hint body)` — the VIDEO-prompt shape of a motion-family picker pick.
 *
 * WHY: on the video surface the bare compact `term` does not steer the model.
 * Measured in side-by-side video tests (start frame, one variable at a time): a bare
 * "match cut" rendered a dissolve, "truck left" rendered a pickup truck driving
 * into frame, "crane up" sank the camera, "avalanche" and "bullet time" did
 * nothing recognisable — and the same picks with their model-facing hint in the
 * prompt rendered the effect. The term still leads, so the prompt names the move
 * in the editor's own words; the parentheses carry the mechanism.
 *
 * ONE helper for every catalog that renders this way (transitions, camera
 * motion, temporal, action FX, loop subject), so the dedupe rules below cannot
 * drift between catalogs. Each catalog owns an exported per-pick adapter that
 * calls it (`renderTransitionBases`, `renderCameraMotionVideoHints`, …); the
 * direction registry wires those adapters in, never this helper directly.
 */

/**
 * A short "<label>: " heading at the head of a hint ("match cut: …", "whip pan
 * transition: …"). At most five words with no clause punctuation, so a colon
 * deep inside a sentence never matches. ANY such heading is stripped —
 * including one on a catalog-pack row — because the term already names the move.
 */
const LEADING_LABEL = /^\s*((?:[^\s:,;.()]+\s+){0,4}[^\s:,;.()]+)\s*:\s+/

/**
 * Case-, whitespace- and hyphen-insensitive phrase key: "locked-off static
 * camera" and "locked off static camera" are the same words.
 */
function normalizePhrase(s: string): string {
  return s.trim().toLowerCase().replace(/-/g, " ").replace(/\s+/g, " ")
}

/**
 * The hint BODY that goes inside a term's parentheses: the hint with its leading
 * "<label>:" heading removed (the term already names it) and any comma-separated
 * item that merely restates the term dropped ("dutch angle, canted tilted frame
 * for tension" under the term "dutch angle" keeps only the second item).
 *
 * Deliberately NOT a fuzzy match: an item that restates the term with extra
 * words ("bullet time effect" under "bullet time") is kept — dropping it would
 * need a judgement per row that belongs in the catalog, not in a regex.
 */
export function hintBodyForTerm(hint: string, term: string): string {
  const stripped = hint.replace(LEADING_LABEL, "").trim()
  const t = normalizePhrase(term)
  return stripped
    .split(/,\s*/)
    .filter((item) => normalizePhrase(item) !== t)
    .join(", ")
    .trim()
}

/**
 * One pick as a video prompt reads it: `<term> (<hint body>)`.
 *
 * - `extra` (optional) is appended inside the parentheses after `"; "` — the
 *   transition catalog's anti-blend clause rides here.
 * - A hint that is empty, or only restates the term, renders the term alone.
 * - An empty term (a no-op "auto" row, an unknown id) renders `""`.
 */
export function renderTermWithHint(term: string, hint: string, extra?: string): string {
  if (!term) return ""
  const body = hintBodyForTerm(hint, term)
  const inner = [body, extra ?? ""].filter((part) => part.length > 0).join("; ")
  return inner.length > 0 && normalizePhrase(inner) !== normalizePhrase(term)
    ? `${term} (${inner})`
    : term
}

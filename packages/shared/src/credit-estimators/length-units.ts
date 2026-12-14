/**
 * How many units of `unitSec` seconds a length of `lengthSec` seconds starts,
 * counted on whole milliseconds: the length is rounded to the millisecond
 * first. A length worked out by adding or subtracting decimal seconds carries
 * floating-point noise (16.1 − 6.1 is 10.000000000000002 in floating point),
 * and counted as it is, that noise would start one more unit; rounded, it
 * never does, while a length genuinely past a boundary (10.001 s) still starts
 * the next unit.
 *
 * It only ever lowers the plain count (`ceil(lengthSec / unitSec)`), and never
 * below one unit where the plain count is at least one: a positive length
 * starts at least one unit, however short (a length under half a millisecond
 * would otherwise round to nothing). A positive length starts none only when
 * it is so small that dividing it by the unit underflows to zero (1e-323 s
 * and below for a 5-second unit), and then its plain count is 0 too. A length
 * of 0 starts none; a negative one, or one that is not a finite number, is
 * counted as the plain count counts it. A unit that is not a whole, positive
 * number of milliseconds (a third of a second, or under half a millisecond)
 * cannot be counted this way, and is counted the plain way too: no caller
 * prices by such a unit.
 *
 * The one rule every per-unit length price counts by where the length is
 * worked out (a cut's end less its start, a clip less its trims, copies of a
 * clip, clips joined less their overlaps), so the route's hold, the editor's
 * price line and the docs' formula agree.
 */
export function startedLengthUnits(lengthSec: number, unitSec: number): number {
  const plain = Math.ceil(lengthSec / unitSec)
  const unitMs = Math.round(unitSec * 1000)
  if (!(unitMs >= 1) || Math.abs(unitSec * 1000 - unitMs) > 1e-6) return plain
  if (!Number.isFinite(lengthSec) || lengthSec <= 0) return plain
  return Math.min(plain, Math.max(1, Math.ceil(Math.round(lengthSec * 1000) / unitMs)))
}

type Shot = {
  startSec: number
  endSec: number
  source: { keepFromSec: number; keepToSec: number }
  transition?: string
  transitionOut?: string
  camera?: string
  angle?: string
  shotType?: string
  storyJump?: string
}

const cut = /^(?:(?:hard|straight|clean|instant)[ -]+)*cut[.!]?$/i
const outgoing = (shot: Shot) => String(shot.transition ?? shot.transitionOut ?? "").trim()
const adjacent = (a: Shot, b: Shot) => Math.abs(a.source.keepToSec - b.source.keepFromSec) < 0.002

// The same setup can contain multiple action beats. Never bridge a skipped
// interval, a camera change, a story jump or an authored transition effect.
export function candidateJoins(shots: Shot[]) {
  return shots.flatMap((a, i) => {
    const b = shots[i + 1]
    if (!b || !adjacent(a, b) || !a.camera || !a.shotType ||
        a.camera !== b.camera || a.angle !== b.angle || a.shotType !== b.shotType ||
        [a, b].some(s => s.storyJump && s.storyJump !== "continuous") ||
        (outgoing(a) && !cut.test(outgoing(a))) ||
        a.source.keepToSec - a.source.keepFromSec < .25 || b.source.keepToSec - b.source.keepFromSec < .25) return []
    return [{ i, at: a.source.keepToSec, claimed: !!outgoing(a) }]
  }).sort((a, b) => Number(b.claimed) - Number(a.claimed)).slice(0, 20)
}

// Twelve consecutive 32x32 grayscale pictures. Missing data and busy
// motion are inconclusive. Only positively smooth changes override a cut.
export function smoothJoin(pixels: Uint8Array) {
  const size = 32 * 32
  if (pixels.length !== size * 12) return false
  let movement = 0, peak = 0
  for (let pos = size; pos < pixels.length; pos += size) {
    let sum = 0
    for (let i = pos; i < pos + size; i++) sum += Math.abs(pixels[i]! - pixels[i - size]!)
    if (sum > 8 * size) return false
    peak = Math.max(peak, sum)
    movement += sum
  }
  // A repeated still or black frames do not establish continuity.
  return movement > size && peak * 2 < movement
}

export function withJoins(input: string, continuous: readonly number[]) {
  const plan = JSON.parse(input)
  if (!Array.isArray(plan.shots) || !plan.shots.every((s: Shot) => s?.source && Number.isFinite(s.endSec))) return input
  const verified = new Set(continuous)
  plan.shots = plan.shots.map((shot: Shot, i: number) => {
    const next = plan.shots[i + 1]
    const rest = { ...shot }
    delete rest.transition
    delete rest.transitionOut
    if (!next) return rest
    const edit = !adjacent(shot, next) ? "selection splice"
      : verified.has(i) ? "continue same take without a cut"
      : outgoing(shot) || "no edit specified"
    return { ...rest, exit: { atSec: shot.endSec, edit } }
  })
  return JSON.stringify(plan)
}

export const joinDirection = `
An exit belongs ONLY to the END of its beat at exit.atSec on the edit timeline. Never put it at the beginning of that beat. An action boundary by itself is not an edit. For a verified continuous join, combine the beats in one shot paragraph, timing the actions inline. Keep the camera, screen positions and movement continuous. Do not reset the scene or repeat the entrance. A selection splice omits time. Keep actual edits at their stated boundaries. Where a duration limit forces a split, carry the final pose into the next clip. Unless explicitly redirected, match the visible left-to-right arrangement in the last reference frame. Before returning each prompt, reconcile the story with its timeline: never describe a single uninterrupted take and also direct a cut within it.`

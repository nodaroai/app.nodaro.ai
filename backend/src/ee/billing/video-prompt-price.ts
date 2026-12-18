// The displayed amount is final. Round once over the whole source selection.
function writerCredits(seconds: number) {
  return 20 + 2 * seconds
}

export function writerQuote(identifier: string) {
  const match = /^video-prompt:([1-9]\d{0,2})s$/.exec(identifier)
  if (!match || Number(match[1]) > 600) return
  return writerCredits(Number(match[1]))
}

// Check the edit timeline independently of the claimed length. Gaps in
// source time are allowed. A split or trim can round either edge by 1 ms.
function validTimeline(selection: Record<string, unknown>) {
  const { shots, totalMs, durationSec } = selection
  if (!Array.isArray(shots) || !shots.length || shots.length > 1000 ||
      typeof durationSec !== "number" || Math.round(durationSec * 1000) !== totalMs ||
      typeof totalMs !== "number" || !Number.isSafeInteger(totalMs) || totalMs < 1 || totalMs > 600000) return false
  // An analysis may omit a tail or silence between observations. Bill the
  // selected ranges, including those gaps, not just the last observed frame.
  const range = selection.selection as { ranges?: unknown; startSec?: number; endSec?: number; indices?: unknown } | undefined
  const spans = range?.ranges ?? (range && !range.indices ? [[range.startSec, range.endSec]] : undefined)
  if (spans !== undefined) {
    if (!Array.isArray(spans) || !spans.length) return false
    let duration = 0
    for (const span of spans) {
      if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isFinite) ||
          span[0] < 0 || span[1] > 601 || span[1] <= span[0]) return false
      duration += span[1] - span[0]
    }
    if (Math.round(duration * 1000) !== totalMs) return false
  }
  let end = 0
  for (const shot of shots) {
    const { keepFromSec, keepToSec } = shot?.source ?? {}
    if (![shot?.startSec, shot?.endSec, keepFromSec, keepToSec].every(Number.isFinite) ||
        keepFromSec < 0 || keepToSec > 601 || keepToSec <= keepFromSec) return false
    const start = Math.round(shot.startSec * 1000)
    const next = Math.round(shot.endSec * 1000)
    if (start < end - 1 || (spans === undefined && start > end + 1) || next <= start ||
        Math.abs(next - start - Math.round((keepToSec - keepFromSec) * 1000)) > 1) return false
    end = next
  }
  return spans === undefined ? end === totalMs : end <= totalMs
}

export function selectionCredits(input: string) {
  try {
    const plan = JSON.parse(input)
    if (validTimeline(plan)) return writerCredits(Math.ceil(plan.totalMs / 1000))
  } catch {
    return undefined
  }
}

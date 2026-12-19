// Store the source edit unchanged. Only the writer's view uses the output clock.
export function validTarget(input: string) {
  try {
    const plan = JSON.parse(input)
    if (plan?.targetSeconds === undefined) return true
    const { totalMs, durationSec, targetSeconds } = plan
    return Number.isSafeInteger(totalMs) && totalMs > 0 && totalMs <= 600000 &&
      Number.isFinite(durationSec) && Math.round(durationSec * 1000) === totalMs &&
      Number.isSafeInteger(targetSeconds) && targetSeconds >= 2 && targetSeconds * 10000 >= totalMs &&
      targetSeconds * 1000 <= totalMs * 2
  } catch {
    return false
  }
}

type Beat = { startSec: number; endSec: number; exit?: { atSec: number } }

export function targetTimeline(plan: { totalMs: number; targetSeconds?: number; maxSeconds: number }) {
  const { totalMs, targetSeconds, maxSeconds } = plan
  if (targetSeconds === undefined || targetSeconds * 1000 === totalMs) return
  const endMs = targetSeconds * 1000
  const shorten = endMs * 3 < totalMs * 2
  const pacing = endMs < totalMs ? `
Before drafting, identify what makes this edit work. Preserve its defining camera technique and dependencies. In a montage drop redundant coverage first when omissions are allowed. In a continuous journey accelerate travel between reveals rather than cutting across the surfaces that connect them. For a transformation keep the starting state, change and result. For action protect cause, contact, release and consequence. In a product shot preserve operation and a readable final result. Allow a stable viewing interval AFTER the last reveal, never first reveal it on the final frame.
Budget the available time by difficulty: borrow from setup and empty travel for manipulation, speech and reactions. Describe only as much movement as fits. One clear step can replace a walk cycle. Keep the story to one short sentence, shared style and music once per clip, each beat focused on the changing subject, motion, transition and sound. Omit repeated inventories and end-state recaps. Check all inline times against the final windows.
Keep performance at a natural cadence. Let background music flow across shot boundaries. Never invent humming, lyrics or on-screen performance. When omissions are allowed, remove whole vocal phrases or complete dialogue exchanges that cannot fit before speeding up delivery. Keep synchronized effects with their actions.` : ""
  const time = (seconds: number) => shorten ? seconds : Math.round(seconds * 1000 * endMs / totalMs) / 1000
  return {
    endMs, maxSeconds, time, shorten,
    edit(input: string) {
      const selection = JSON.parse(input)
      // An analysis can stop a fraction of a second before the media ends.
      // Give the last pose the remaining output time without extending its source trim.
      const shots = shorten ? selection.shots : selection.shots.map((shot: Beat, index: number) => ({
        ...shot, startSec: time(shot.startSec),
        endSec: index === selection.shots.length - 1 ? targetSeconds : time(shot.endSec),
        ...(shot.exit && { exit: { ...shot.exit, atSec: time(shot.exit.atSec) } }),
      }))
      return JSON.stringify({ ...selection, sourceTotalMs: totalMs, totalMs: endMs, durationSec: targetSeconds, shots })
    },
    direction: `
The selected source is ${totalMs} ms. Write a new edit lasting exactly ${endMs} ms in total. The final absolute endMs must equal ${endMs}. The independent per-clip maximum is ${maxSeconds} seconds.
${shorten ? "Use the source clock only for evidence. Choose a shorter edit." : `The supplied shot, exit and frame times ALREADY use the new edit clock. Do not scale them again. The selection and each source object remain in original footage seconds and only determine which material to include. Keep all retained beats in order. Adjust pacing within the edit to preserve physical actions, contact, camera paths, reveals and the ending.
${endMs < totalMs ? "Keep all scenes. Shorten pauses, holds and setup first. Tighten movement only where it remains readable." : endMs * 2 > totalMs * 3 ? "Develop intermediate movement and existing camera journeys, extending key poses and reactions. No new scenes, events, dialogue or blanket slow motion." : "Extend existing movement, anticipation, follow-through, reactions and natural holds. Do not invent new events or apply blanket slow motion."}
Keep speech intelligible, with the original words and speaker. Preserve sung phrasing, musical cadence and synchronized effects. Borrow time from surrounding silent action as needed. Never turn background vocals into on-screen singing.`}
${pacing}
Honor explicit creative instructions within the timing constraints.`,
  }
}

export function fitsTimeline(value: unknown, target: { endMs: number; maxSeconds: number }) {
  const clips = (value as { clips?: unknown })?.clips
  const limit = target.maxSeconds * 1000
  if (!Array.isArray(clips) || (target.endMs <= limit && clips.length !== 1)) return false
  let start = 0
  for (const clip of clips) {
    if (!Number.isSafeInteger(clip?.endMs) || clip.endMs <= start || clip.endMs - start > limit ||
        typeof clip.prompt !== "string" || !clip.prompt.trim()) return false
    start = clip.endMs
  }
  return start === target.endMs
}

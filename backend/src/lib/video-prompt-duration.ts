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
  // A single expanded clip has no preassigned cut. Keep observations on
  // the selected source clock so a scaled layout cannot anchor the writer.
  const expandSingle = endMs > totalMs && endMs <= maxSeconds * 1000
  const sourceClock = shorten || expandSingle
  const pacing = endMs < totalMs ? `
Before drafting, identify what makes this edit work. Preserve its defining camera technique and dependencies. In a montage drop redundant coverage first when omissions are allowed. In a continuous journey accelerate travel between reveals rather than cutting across the surfaces that connect them. For a transformation keep the starting state, change and result. For action protect cause, contact, release and consequence. In a product shot preserve operation and a readable final result. Allow a stable viewing interval AFTER the last reveal, never first reveal it on the final frame.
Budget the available time by difficulty: borrow from setup and empty travel for manipulation, speech and reactions. Describe only as much movement as fits. One clear step can replace a walk cycle. Keep the story to one short sentence, shared style and music once per clip, each beat focused on the changing subject, motion, transition and sound. Omit repeated inventories and end-state recaps. Check all inline times against the final windows.
Keep performance at a natural cadence. Let background music flow across shot boundaries. Never invent humming, lyrics or on-screen performance. When omissions are allowed, remove whole vocal phrases or complete dialogue exchanges that cannot fit before speeding up delivery. Keep synchronized effects with their actions.` : ""
  const time = (seconds: number) => sourceClock ? seconds : Math.round(seconds * 1000 * endMs / totalMs) / 1000
  return {
    endMs, maxSeconds, time, shorten, expanding: endMs > totalMs,
    edit(input: string) {
      const selection = JSON.parse(input)
      // An analysis can stop a fraction of a second before the media ends.
      // Give the last pose the remaining output time without extending its source trim.
      const shots = sourceClock ? selection.shots : selection.shots.map((shot: Beat, index: number) => ({
        ...shot, startSec: time(shot.startSec),
        endSec: index === selection.shots.length - 1 ? targetSeconds : time(shot.endSec),
        ...(shot.exit && { exit: { ...shot.exit, atSec: time(shot.exit.atSec) } }),
      }))
      return JSON.stringify({ ...selection, sourceTotalMs: totalMs, totalMs: endMs, durationSec: targetSeconds, shots })
    },
    direction: `
The selected source is ${totalMs} ms. Write a new edit lasting exactly ${endMs} ms in total. The final absolute endMs must equal ${endMs}. The independent per-clip maximum is ${maxSeconds} seconds.
${shorten ? "Use the source clock only for evidence. Choose a shorter edit." : `${expandSingle ? `All shot, frame, reveal, exit, tracking and audio observations use the selected source clock. These times describe evidence only. Keep all shots in order. Allocate the extra ${endMs - totalMs} ms by action complexity before writing: give more to physical changes and their payoff than to setup or simple travel. Do not multiply every timestamp by the same ratio. Remap every cue into the new beat windows, including the terminal reveal. The target is the output clock.` : `The supplied shot, exit and frame times ALREADY use the new edit clock. Do not scale them again. The selection and each source object remain in original footage seconds and only determine which material to include. Keep all retained beats in order. Adjust pacing within the edit to preserve physical actions, contact, camera paths, reveals and the ending.`}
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

// Put the writing budget after the evidence and schema instructions. A hard
// string limit would cut off dialogue, references or the end of the action.
export function editDirection(target: ReturnType<typeof targetTimeline>, shotCount = 0) {
  if (!target) return ""
  const seconds = Math.min(target.endMs / 1000, target.maxSeconds)
  const single = target.endMs <= target.maxSeconds * 1000
  const hold = Math.min(5, seconds / 5)
  const landing = single
    ? `Make it fully readable by ${Number((seconds - hold).toFixed(1))}s and keep it clear for at least ${hold}s through the end.`
    : "Use the final clip’s local clock. Reserve its last fifth, up to 5s, for a fully readable view."
  const approach = target.expanding && single
    ? " For simple opening travel, stay within the original running time of the approach. Spend the extra time on later actions and the ending."
    : ""
  const words = Math.min(900, 240 + Math.round(seconds * 20))
  const average = single && shotCount > 0 ? Math.floor((words - 60) / shotCount) : 0
  const perBeat = average >= 20
    ? ` With all beats retained that is about ${average} words per beat on average. Reallocate by complexity when necessary.` : ""
  // Spend less prose on simple travel than on the actions it leads to.
  // Leave room for mandatory cues even in a compressed edit.
  const setup = shotCount > 1 && average >= 28
    ? ` For linked reveals only, limit a simple opening approach to ${Math.min(60, Math.max(28, Math.floor(average / 2)))} words including inserted action, excluding quoted speech and lyrics. Start with the moving subject in its setting and give one timed arrival at the next visible subject. Fold scenery into that motion. Keep essential intermediate changes, skip distances and poses that only mark progress. Preserve required actions and sync over word limits.`
    : ""
  return `
Final editing pass within this response. Keep all required fields. Limit English direction to ${words} words per clip, excluding verbatim speech and lyrics. Write a one-line story and shared look, sound and camera rules in 60 words combined. Divide the remaining ${words - 60} words among the retained beats.${perBeat} Count inserted actions too. Treat evidence as a checklist. Before returning, silently shorten any overlong draft by removing repeated language, never truncating a beat, reference or spoken line.
Write compact production notes, not narrative paragraphs. For each beat use two or three short sentences: subject and action, camera path and reveal, synchronized cue if any. Include essential timed checkpoints inline. State continuous camera movement, light, grade, mood and score once globally unless they actually change. Never repeat an inserted action. Use direction for its timing or distinct follow-through.
Name each subject and its defining details once per clip. Then state only changes. Combine the movement, its physical contact and the camera destination in a few precise clauses. Describe a continuous transition once across the join. Drop repeated framing labels, generic adjectives, inventories of what leaves frame and closing summaries. Preserve the actual path, material, ownership, reveal order, reference tokens, speaker, exact retained words and sync. Keep deliberate stillness.
${target.expanding ? `Plan the extra seconds before writing. Keep speech and song at performance speed and each phrase once. Give extra time to existing approach, contact, follow-through, reaction and settling, using the source movement and direction. Let instrumental backing or room tone continue where present. Avoid uniformly slowing all motion, looping gestures, new actions and invented dialogue. Time at least one meaningful intermediate state where the movement develops. Never replay a completed action at the next boundary.` : "When time is tight, use one precise motion and landing per brief beat. Allow a vocal phrase to span visual beats at natural tempo. Never squeeze an entire line into a short reveal."}
For linked reveals, shared direction applies across the continuous move. Shared cues stated once in the intro satisfy the shot checklist. Start moving immediately where possible. End each approach with a deadline and visible result: the next subject is already visible by the join. Continue its action without reintroducing the setting or replaying the approach. Keep the camera moving through the join without a dissolve unless present in the source.${approach}${setup}
If the ending reveals a title, mark or finished product, plan backwards from its clear view where the action permits. ${landing} Time each prerequisite earlier, in source order. If lettering is revealed on an opening eye, show the eye fully open before the lettering appears. Never add an eye, text or a freeze. Preserve deliberate overlaps and explicit timing. Check all action times against the final local windows. Never print these instructions or word counts.`
}

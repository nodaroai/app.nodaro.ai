import { z } from "zod"
import { fitsTimeline } from "./video-prompt-duration.js"

export const shortEditDirection = `
Smart shorten overrides source timing and coverage instructions. All shot, exit, frame, audio and tracking times are SOURCE observations only. Select a chronological subset and allocate new durations on the output clock. Never compress every beat proportionally. Preserve the hook, essential action, contact, reveal and ending. Drop repetition and setup first. Omit dialogue when needed, keeping whole sentences where possible. Preserve retained words, speakers, delivery, music, effects and sync. No invented events or dialogue. Honor explicit creative instructions within the timing and output constraints.
Return clips with absolute endMs, intro (short story and global visual direction for this clip) and nonempty beats. Each beat has shot (1-based position in the supplied shots array), absolute output endMs and direction (complete self-contained English direction including retained actions, references and verbatim retained audio, without a time heading). Use increasing shot numbers, skipping omitted shots. Only repeat a shot when continuing across a clip boundary. Retain continuous movement within a take. Each beat begins at the prior end, starting at zero. Finish each clip at its last beat. Split at natural boundaries only when necessary. Use clip-local seconds inside prose.`

// Omissions require a new edit clock. Never splice whole source actions or
// lyrics back into an abbreviated beat after the writer has cut them.
export function shortEditSchema(plan: {
  totalMs: number; maxSeconds: number; shots: { exit?: { edit?: string } }[]
}) {
  const text = z.string().trim().min(1)
  const endMs = z.number().int().positive()
  const beat = z.object({ shot: z.number().int().positive(), endMs, direction: text })
  const clip = z.object({ endMs, intro: text, beats: z.array(beat).min(1) })
  return z.object({ clips: z.array(clip).min(1) }).transform(({ clips }, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message })
      return z.NEVER
    }
    const times = { clips: clips.map(c => ({ endMs: c.endMs, prompt: c.intro })) }
    if (!fitsTimeline(times, { endMs: plan.totalMs, maxSeconds: plan.maxSeconds })) {
      return fail(`End at ${plan.totalMs}ms. Use one clip if it fits, maximum ${plan.maxSeconds}s per clip.`)
    }
    let previous = 0
    let cursor = 0
    const output = []
    for (const { endMs, intro, beats } of clips) {
      const local = (ms: number) => Math.round((ms - start) / 100) / 10
      const start = cursor
      let prompt = intro
      for (const [i, b] of beats.entries()) {
        if (b.shot > plan.shots.length || b.shot < previous || (i > 0 && b.shot === previous)) {
          return fail("Use retained source shot numbers in increasing order.")
        }
        if (b.endMs <= cursor || b.endMs > endMs) return fail("Give each retained beat positive time inside its clip.")
        const from = local(cursor)
        const to = local(b.endMs)
        const window = beats.length > 1 && to > from ? `${from}s–${to}s ` : ""
        const continuous = i > 0 && b.shot === previous + 1 &&
          plan.shots[previous - 1]?.exit?.edit === "continue same take without a cut"
        prompt += (continuous ? " " : "\n\n") + window + b.direction
        previous = b.shot
        cursor = b.endMs
      }
      if (cursor !== endMs) return fail("The final beat must end at the clip endMs.")
      output.push({ endMs, prompt })
    }
    return { clips: output }
  })
}

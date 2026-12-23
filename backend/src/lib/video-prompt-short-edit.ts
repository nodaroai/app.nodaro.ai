import { z } from "zod"
import { fitsTimeline } from "./video-prompt-duration.js"
import { withGuide, type GuideSegment, type ReferenceGuide } from "./video-prompt-guide.js"

export const shortEditDirection = `
Smart shorten overrides source timing and coverage instructions. All shot, exit, frame, audio and tracking times are SOURCE observations only. Select a chronological subset (keep every beat when needed for a linked sequence) and allocate new durations on the output clock. Never compress every beat proportionally. Preserve the hook, essential action, contact, reveal and ending. Drop repetition and setup first. Omit dialogue when needed, keeping whole sentences where possible. Preserve retained words, speakers, delivery, music, effects and sync. No invented events or dialogue. Honor explicit creative instructions within the timing and output constraints.
Return clips with absolute endMs, intro (short story and global visual direction for this clip) and nonempty beats. Each beat has shot (1-based position in the supplied shots array), absolute output endMs and direction (complete self-contained English direction including retained actions, references and verbatim retained audio, without a time heading). Use increasing shot numbers, skipping omitted shots. Only repeat a shot when continuing across a clip boundary. Retain continuous movement within a take. Each beat begins at the prior end, starting at zero. Finish each clip at its last beat. Split at natural boundaries only when necessary. Use clip-local seconds inside prose.
For shortening, source frame times constrain the ORDER and relative phases of movement, not the final timestamps. Map them into the chosen output windows. Preserve each enter link between retained endpoints, including intervening beats. Never insert a hard cut to bypass a linked reveal. Use a short pass through each intermediate surface. Keep genuine source cuts and selection splices. If the schema includes cutInstruction use "" unless the user explicitly asks to break continuity or remove a connecting beat. Only in that case quote the exact relevant instruction on the first beat after the gap.`

// Only remove a redundant heading at the start. Later ranges may time
// movement or speech, and a quoted range may itself be dialogue.
export function withoutWindow(text: string, from: number, to: number) {
  const match = /^(\d+(?:\.\d+)?)s?\s*[–—-]\s*(\d+(?:\.\d+)?)s\b[,:]?\s*/i.exec(text)
  if (!match || Number(match[1]) !== from || Number(match[2]) !== to) return text
  return text.slice(match[0].length).trim() || text
}

// Omissions require a new edit clock. Never splice whole source actions or
// lyrics back into an abbreviated beat after the writer has cut them.
export function shortEditSchema(plan: {
  instructions?: string; totalMs: number; maxSeconds: number; shots: { exit?: { edit?: string } }[]
}, approaches: ReadonlySet<number> = new Set(), guide?: ReferenceGuide) {
  // Edges are zero-based, beat numbers are one-based. A cut or a
  // selection splice ends the chain. Independent montage shots can go.
  const directed = typeof plan.instructions === "string" && plan.instructions.trim()
  const linked = (index: number) => approaches.has(index) ||
    plan.shots[index]?.exit?.edit === "continue same take without a cut"
  const text = z.string().trim().min(1)
  const endMs = z.number().int().positive()
  const beat = z.object({ shot: z.number().int().positive(), endMs, direction: text,
    ...(directed ? { cutInstruction: z.string().trim().optional() } : {}) })
  const clip = z.object({ endMs, intro: text, beats: z.array(beat).min(1) })
  return z.object({ ...guide?.shape, clips: z.array(clip).min(1) }).transform(({ clips, ...rest }, ctx) => {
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
    const output: { endMs: number; prompt: string }[] = []
    const segments: GuideSegment[] = []
    for (const { endMs, intro, beats } of clips) {
      const local = (ms: number) => Math.round((ms - start) / 100) / 10
      const start = cursor
      let prompt = intro
      for (const [i, b] of beats.entries()) {
        if (b.shot > plan.shots.length || b.shot < previous || (i > 0 && b.shot === previous)) {
          return fail("Use retained source shot numbers in increasing order.")
        }
        if (b.endMs <= cursor || b.endMs > endMs) return fail("Give each retained beat positive time inside its clip.")
        if (previous && b.shot > previous + 1 && !(directed && typeof b.cutInstruction === "string" && b.cutInstruction && directed.includes(b.cutInstruction))) {
          let edge = previous - 1
          while (edge < b.shot - 1 && linked(edge)) edge++
          if (edge === b.shot - 1) return fail(`Keep the connecting beats between shots ${previous} and ${b.shot} in this continuous move.`)
        }
        const from = local(cursor)
        const to = local(b.endMs)
        const window = beats.length > 1 && to > from ? `${from}s–${to}s ` : ""
        const continuous = i > 0 && b.shot === previous + 1 &&
          plan.shots[previous - 1]?.exit?.edit === "continue same take without a cut"
        prompt += (continuous ? " " : "\n\n") + window + (window ? withoutWindow(b.direction, from, to) : b.direction)
        segments.push({ startMs: cursor, endMs: b.endMs, text: b.direction })
        previous = b.shot
        cursor = b.endMs
      }
      if (cursor !== endMs) return fail("The final beat must end at the clip endMs.")
      output.push({ endMs, prompt })
    }
    return withGuide(guide, output, (rest as { references?: unknown }).references, segments, fail)
  })
}

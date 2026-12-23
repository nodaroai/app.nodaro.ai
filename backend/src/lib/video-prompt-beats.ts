import type { VideoAnalysisResult } from "@nodaro/shared/video"
import { z } from "zod"
import { actionSlot as slot, isUneditedFullSource, renderObjectDescriptions } from "./video-prompt-object-words.js"
import { withoutWindow } from "./video-prompt-short-edit.js"
import { fitsTimeline } from "./video-prompt-duration.js"
import { slotCategory, withGuide, type GuideSegment, type ReferenceCategory, type ReferenceGuide } from "./video-prompt-guide.js"

type Scene = VideoAnalysisResult["scenes"][number]
type Shot = {
  startSec: number
  endSec: number
  source: { keepFromSec: number; keepToSec: number }
  exit?: { edit: string }
}
type Plan = {
  shots: Shot[]
  sourceTotalMs?: number
  totalMs: number
  maxSeconds: number
  instructions?: string
  references?: string[]
  technique: boolean
}
const ms = (seconds: number) => Math.round(seconds * 1000)

// Only a vocal cue immediately introducing quoted words qualifies. A title,
// a description of an instrumental or a speech layer is not a sung line.
function vocalQuotes(content: string, written = false) {
  const out: { words: string; start: number; end: number }[] = []
  // Only broaden matching for generated prose compared with known lyrics.
  // Leave extraction from source music descriptions strict.
  const intro = written
    ? /\b(?:singing|sings|sung|lip[- ]?syncs?|mouths|lyrics?|vocals?|rapping|(?:vocalist|singer|choir|voice)\s+(?:builds|carries|delivers|reaches|sustains|holds|returns|swells|rises))\b(?:\s+[\p{L}-]+){0,8}\s*[:,-]?\s*(["“'‘«])/giu
    : /\b(?:singing|sings|sung|lip[- ]?syncs?|mouths|lyrics?|vocals?|rapping)\b\s*(?:the (?:words|line|lyrics?)\s*)?[:,-]?\s*(["“'‘«])/giu
  for (let m = intro.exec(content); m; m = intro.exec(content)) {
    // Delivery and language can precede a known lyric. Do not cross
    // into a different attribution, title or printed text in that clause.
    if (written && /\b(?:says?|speaks?|whispers?|shouts?|asks?|replies|talks?|reads?|writes?|called|titled|named|title|sign|caption|text|logo|dialogue)\b/i.test(m[0])) continue
    const open = m[1]!
    const close = open === "“" ? "”" : open === "‘" ? "’" : open === "«" ? "»" : open
    const start = intro.lastIndex
    let i = content.indexOf(close, start)
    // A contraction like l'amour can sit inside single quotation marks.
    while (i >= 0 && (close === "'" || close === "’") && /[\p{L}\p{N}]/u.test(content[i + 1] ?? "")) {
      i = content.indexOf(close, i + 1)
    }
    if (i < 0) break
    const words = content.slice(start, i).trim()
    if (words && !/\b(?:no|without)\s*$/i.test(content.slice(0, m.index))) out.push({ words, start, end: i })
    intro.lastIndex = i + 1
  }
  return out
}

export function sungWords(content: string) {
  return vocalQuotes(content).map(q => q.words)
}

// Leave single words, abbreviations at the end of a single token and
// ellipses alone. Only a full stop following a multiword line qualifies.
function sentenceStop(words: string) {
  return /[\p{L}\p{N}]\.$/u.test(words) && /[\p{L}\p{N}]\s+[\p{L}\p{N}]/u.test(words)
}

// If the writer already sang the line, keep it in place. Restore accent
// marks from the recording's transcription only inside an identified vocal,
// never in dialogue or unrelated prose containing one of the words.
function withLyrics(prose: string, lines: string[]) {
  const key = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase()
  const remaining = [...lines]
  let offset = 0
  let text = ""
  for (const quote of vocalQuotes(prose, true)) {
    const words = key(quote.words)
    let index = remaining.findIndex(line => key(line) === words)
    // Match the recorded punctuation first. A writer can also put the
    // surrounding sentence's comma or full stop inside a vocal quotation.
    const mark = index < 0 && (words.endsWith(",") || sentenceStop(words)) ? words.slice(-1) : ""
    if (mark) index = remaining.findIndex(line => key(line) === words.slice(0, -1))
    if (index < 0) continue
    text += prose.slice(offset, quote.start) + remaining[index] + mark
    offset = quote.end
    remaining.splice(index, 1)
  }
  text += prose.slice(offset)
  return remaining.length ? text + " Sung words " + remaining.map(line => "“" + line + "”").join(" ") + "." : text
}

// Only a complete, attributed quotation can satisfy several recorded
// fragments. Never suppress a fallback across a gap, edit or clip boundary.
function sungPhrase(prose: string, i: number, retained: { shot: number; end: number; lyrics: string[] }[],
  beats: { lyricChange: string }[], shots: Shot[], endMs: number) {
  const first = retained[i]!
  if (first.lyrics.length !== 1 || i + 1 === retained.length) return
  const quotes = vocalQuotes(prose, true).map(q => q.words)
  // Allow a comma at the join only. Match each complete recorded fragment
  // verbatim, retaining the punctuation the singer's direction already has.
  const start = first.lyrics[0]!
  let matching = quotes.filter(q => q.startsWith(start)).map(words => ({ words, pos: start.length }))
  for (let j = i + 1; j < retained.length && matching.length; j++) {
    const next = retained[j]!
    if (next.end > endMs || next.lyrics.length !== 1 || beats[j]!.lyricChange ||
        shots[next.shot - 2]!.source.keepToSec !== shots[next.shot - 1]!.source.keepFromSec) return
    matching = matching.flatMap(({ words, pos }) => {
      const comma = words.startsWith(", ", pos) && /[\p{L}\p{N}]/u.test(words[pos - 1] ?? "")
      const part = (comma ? ", " : " ") + next.lyrics[0]!
      return words.startsWith(part, pos) ? [{ words, pos: pos + part.length }] : []
    })
    const exact = matching.find(q => q.words.length === q.pos)
    if (exact) return { phrase: exact.words, last: j }
    const sentence = matching.find(q => q.words.length === q.pos + 1 && sentenceStop(q.words))
    if (sentence) return { phrase: sentence.words, last: j }
  }
}

// Some directions count from each shot's start even when the displayed
// window uses clip time. Label only a clear sequence inside this shot that
// cannot be on the clip clock. Never convert or round the writer's numbers.
function usesShotClock(direction: string, from: number, to: number) {
  if (from <= 0 || to - from <= 0.5) return false
  const cues = Array.from(direction.matchAll(/\b(?:at|by|around|near)\s+(?:(?:about|roughly|approximately)\s+)?(\d+(?:\.\d+)?)s\b/gi))
  if (cues.length < 2 || cues.length !== direction.match(/\d+(?:\.\d+)?s\b/gi)?.length) return false
  // Do not reinterpret dialogue, printed clocks, durations, callbacks or
  // prose that already specifies its own time origin.
  const unquoted = direction.replace(/"[^"]*"|“[^”]*”|«[^»]*»|‘[^’]*’|(?:^|\s)'[^']*'(?=\s|$|[,.!?])/g, "")
  if (unquoted.match(/\d+(?:\.\d+)?s\b/gi)?.length !== cues.length ||
    /\d+:\d+|\d+(?:\.\d+)?\s*(?:secs?|seconds?|ms)\b/i.test(direction) ||
    /\b(?:timecodes?|timestamps?|countdown|timer|subtitles?|duration|relative|absolute|offsets?|since|local)\b/i.test(direction) ||
    /\b(?:replays?|flashbacks?|recalls?|recaps?|repeats?|earlier|previous|prior|previously|from the start|after the cut)\b/i.test(direction) ||
    /\b(?:into|before) (?:this |the )?(?:shot|clip|scene|cut)\b/i.test(direction)) return false
  let last = 0
  for (const cue of cues) {
    const time = Number(cue[1])
    // Leave a margin at the boundary for approximate times like "around 5s".
    if (time <= last || time >= from - 0.5 || time > to - from) return false
    last = time
  }
  return true
}

// Preserve only a standalone actor-led clause from the tokenized observation.
// Never interpolate a saved label, a resolved description or camera guesses.
// Ambiguous fragments stay in the writer's normal visual evidence.
function actionClause(scene: Scene, categories: Map<string, ReferenceCategory>) {
  const text = scene.visual ?? ""
  const actor = Array.from(text.matchAll(slot)).find(m => categories.get(m[1]!) === "character")
  if (!actor || actor.index === undefined) return
  const before = text.slice(0, actor.index).trim()
  if (before && !/[,:;.!?]$/.test(before)) return
  // A time like 0.5s or .5s can precede another action and its required nouns.
  const action = text.slice(actor.index)
    .split(/\s+(?:as|while|before|until) (?:the )?(?:camera|lens)\b|[!?;\n]|\.(?!\d)/i, 1)[0]!.trim().replace(/,$/, "")
  const predicate = action.slice(actor[0].length).trim()
  if (action.length > 320 || !/^(?:[a-z]+ly )?[a-z]{2,}s\b/.test(predicate) ||
      /\b(?:is|was|has|wears|appears|looks like|camera|lens|zoom|lighting|grade|mood|cut to|frame fills)\b/i.test(predicate)) return
  const ids = Array.from(action.matchAll(slot), m => m[1]!)
  if (ids.some(id => !categories.has(id) || !scene.slotRefs?.includes(id)) ||
      /[{}"“”<>\[\]]/.test(action.replace(slot, ""))) return
  return { action, ids }
}

const draft = (flexible: boolean, guide?: ReferenceGuide) => z.object({
  ...guide?.shape,
  clips: z.array(z.object({
    endMs: z.number().int(),
    intro: z.string().trim().min(1),
    beats: z.array(z.object({
      shot: z.number().int(),
      ...(flexible ? { endMs: z.number().int().positive() } : {}),
      opening: z.string().trim(),
      names: z.array(z.string().trim().min(1)),
      direction: z.string().trim().min(1),
      actionChange: z.string().trim(),
      lyricChange: z.string().trim(),
    })),
  })),
})

export const beatDirection = `
Return each clip as intro (the short story and global direction separated by a blank line) and beats. One beat for EACH overlapping selected shot, in order, even within a continuous take. Use the 1-based shot numbers in recordedBeats. Repeat a split shot only in clips containing part of it. Do not print headers, time windows or cut labels. The app supplies local windows and joins continuous paragraphs. Keep specific action and reveal times within the prose.
For a whole beat with a recorded action, the app inserts that sentence between opening and direction. Supply exactly nameCount names in nameSlots order for an intact action, one short noun phrase per slot occurrence including articles or reference placeholders. Use final edited identities only. Example: for "{slot:rider} lifts {slot:lamp}", names ["The cyclist in blue","her lantern"]. Do not repeat the action. Use opening for the starting pose and setting (or ""), and direction for how the movement plays out, camera, sound, transitions and closing state. Specify visible changes of support, weight, stopping and timing. Do not turn forward movement into a camera-facing walk. Keep the tracked target on its owner.
For each recorded lyric on an intact beat, include it once in direction immediately after the performer and verb (sings “…” or lip-syncs “…”). Use a background vocalist when no visible performance is established. Keep any concurrent dialogue distinct. Place speech and sound in chronological order. If speech or preparation precedes the recorded action, put it in opening BEFORE the inserted sentence. Never describe the result of the inserted action in opening. Keep only subsequent details in direction. Do not restart a completed action. When a clip boundary divides a beat, write ONLY the retained action and supported audio yourself on each side. No full-beat sentence or lyric is inserted on either side. For a missing or split action use names [].
Use actionChange and lyricChange "" by default. ONLY if the user's top-level instructions explicitly replace or remove that action or those sung words, quote the exact relevant instruction in the corresponding field, and write the requested result in the prose instead. An appearance or identity change alone never removes an action or song. If a raw modifier or pronoun inside the recorded action itself conflicts with the requested edit, preserve the physical action with the updated wording in direction and quote the requested edit in actionChange. Never include edit explanations, tokens from the analysis, or earlier identities in the prose.`

// The public response is { clips: [{ endMs, prompt }] }, with the reference
// guide beside it when placeholders were requested. The provider sees
// the input side of the schema. Its validated output is assembled just once,
// before storage, without another model pass or a change to past drafts.
export function beatWriter(plan: Plan, scenes: (Scene | undefined)[], slots: VideoAnalysisResult["slots"], sourceDurationSec?: number, guide?: ReferenceGuide) {
  if (plan.technique !== false || !Number.isSafeInteger(plan.totalMs) || !Number.isInteger(plan.maxSeconds)) return
  const combineDescriptions = isUneditedFullSource(plan, sourceDurationSec)
  const categories = new Map(slots.map(s => [s.slotId, slotCategory(s)] as const))
  const facts = plan.shots.map((shot, index) => {
    const scene = scenes[index]
    const start = ms(shot.startSec)
    // The final scene can end just before the last audio samples. Let its
    // closing pose occupy that tail, keeping the actual source trim intact.
    const end = index === plan.shots.length - 1 ? Math.max(ms(shot.endSec), plan.totalMs) : ms(shot.endSec)
    // A selected portion lacks word and contact times. Never infer them
    // from the complete scene, even if a caller marked the portion as full.
    const whole = scene && ms(scene.startSec) === ms(shot.source.keepFromSec)
      && ms(scene.endSec) === ms(shot.source.keepToSec)
    const observed = whole ? actionClause(scene, categories) : undefined
    // An embedded, unbound prop or place cannot safely become a reference.
    // Keep these sentences with the writer unless every requested category
    // can be filled from slots rather than an original description.
    const clause = plan.references?.some(category => !observed?.ids.some(id => categories.get(id) === category))
      ? undefined : observed
    const lyrics = whole ? (scene.audio ?? []).flatMap(a => a.mode === "music" ? sungWords(a.content) : []) : []
    return { shot: index + 1, start, end, ...clause, lyrics,
      spoken: scene?.audio?.some(a => a.mode === "speech"),
      continuous: shot.exit?.edit === "continue same take without a cut" }
  })
  // Only an intact single clip can move boundaries without changing
  // which actions or vocal phrases belong to a split shot.
  const flexible = typeof plan.sourceTotalMs === "number" && plan.sourceTotalMs !== plan.totalMs &&
    plan.totalMs <= plan.maxSeconds * 1000 && facts.length > 1
  if ((!flexible && !facts.some(f => f.action || f.lyrics.length)) ||
    facts.some((f, i) => !(f.end > f.start) || f.start !== (facts[i - 1]?.end ?? 0)) ||
    facts.at(-1)?.end !== plan.totalMs) return
  const recordedBeats = facts.map(({ shot, action, lyrics, ids }) => ({
    shot, action, lyrics, nameSlots: ids ?? [], nameCount: ids?.length ?? 0,
  }))
  const instructions = typeof plan.instructions === "string" ? plan.instructions : ""
  const limit = { endMs: plan.totalMs, maxSeconds: plan.maxSeconds }
  const pacing = flexible ? `
For this single retimed clip set an absolute endMs for every beat, strictly increasing to the exact target. Keep every shot. Redistribute time among these same beats for contact, natural speech and a readable ending. Map observed frames and actions into their revised beat, keeping their order. Use only the new times in prose. Do not scale the clip again.` : ""
  const schema = draft(flexible, guide).transform(({ clips, ...rest }, ctx) => {
    const fail = (message: string) => {
      ctx.addIssue({ code: "custom", message })
      return z.NEVER
    }
    if (!fitsTimeline({ clips: clips.map(c => ({ endMs: c.endMs, prompt: c.intro })) }, limit)) {
      return fail(`Use increasing endMs up to ${limit.maxSeconds}s per clip ending at ${limit.endMs}ms. Use one clip if it fits.`)
    }
    const output: { endMs: number; prompt: string }[] = []
    const segments: GuideSegment[] = []
    let start = 0
    for (const { endMs, intro, beats } of clips) {
      const retained = facts.filter(f => f.start < endMs && f.end > start)
      if (beats.length !== retained.length || beats.some((b, i) => b.shot !== retained[i]!.shot)) {
        return fail(`For the clip ending at ${endMs}ms return beats for these shot numbers in order: ${retained.map(f => f.shot).join(", ")}.`)
      }
      let prompt = intro
      let cursor = start
      let sungThrough = -1
      for (const [i, b] of beats.entries()) {
        const f = retained[i]!
        const whole = f.start >= start && f.end <= endMs
        if ([b.actionChange, b.lyricChange].some(reason => reason && !instructions.includes(reason))) {
          return fail(`Shot ${b.shot}: only quote a literal instruction for a change. Otherwise leave it empty.`)
        }
        let action = ""
        if (whole && f.action && f.ids && !b.actionChange) {
          if (b.names.length !== f.ids.length || b.names.some((name, j) => {
            const category = categories.get(f.ids![j]!)!
            const token = guide?.placeholderAt(f.ids![j]!, f.shot)
            if (token) return name !== "@" + token
            if (plan.references?.includes(category)) return !new RegExp(`^@${category}_[1-9]\\d*$`).test(name)
            return /[{}\r\n]/.test(name)
          })) return fail(`Shot ${b.shot}: give ${f.ids.length} final noun phrases in action slot order, using required reference tokens${
            guide ? ": " + f.ids.map(id => guide.placeholderAt(id, f.shot)).map(t => t ? "@" + t : "a noun phrase").join(", ") : ""}.`)
          let j = 0
          action = f.action.replace(slot, () => b.names[j++]!) + "."
          if (combineDescriptions && !f.spoken && !f.lyrics.length) {
            // Keep the existing handling of actions already written out in the prose.
            const written = (sentence: string) => b.opening.includes(sentence) || b.direction.includes(sentence)
            const combined = renderObjectDescriptions(f.action, b.names, categories) + "."
            if (!written(action) && !written(combined)) action = combined
          }
        }
        const end = flexible ? b.endMs! : Math.min(f.end, endMs)
        if (typeof end !== "number" || end <= cursor || end > endMs || (i === beats.length - 1 && end !== endMs)) {
          return fail("Use increasing beat endMs inside the clip, ending exactly at the clip endMs.")
        }
        const from = Math.round((cursor - start) / 100) / 10
        const to = Math.round((end - start) / 100) / 10
        const beatStart = cursor
        cursor = end
        const window = beats.length > 1 && to > from ? `${from}s–${to}s` : ""
        const alreadyWritten = action && (b.opening.includes(action) || b.direction.includes(action))
        // A summary can include a reaction that follows the dialogue. Keep
        // it out of the sequence when the writer gives explicit timing.
        const timedSpeech = f.spoken && /\b\d+(?:\.\d+)?s\b/.test(b.direction)
        const relative = combineDescriptions && whole && !!window && !b.actionChange && !b.lyricChange &&
          !/\d+(?:\.\d+)?s\b/i.test(b.opening + " " + action) && usesShotClock(b.direction, from, to)
        const timing = relative ? "Timing from the start of this shot — " : ""
        const inserted = alreadyWritten ? "" : action
        const prose = inserted && timedSpeech
          ? `Action overview — ${inserted} ${timing || "Timing — "}${[b.opening, b.direction].filter(Boolean).join(" ")}`
          : [b.opening, relative && inserted ? "Action overview — " + inserted : inserted, timing + b.direction]
            .filter(Boolean).join(" ")
        let text = prose
        if (whole && f.lyrics.length && !b.lyricChange && i > sungThrough) {
          const joined = sungPhrase(prose, i, retained, beats, plan.shots, endMs)
          if (joined) sungThrough = joined.last
          text = withLyrics(prose, joined ? [joined.phrase] : f.lyrics)
        }
        segments.push({ startMs: beatStart, endMs: end, text })
        const sameTake = i > 0 && retained[i - 1]!.continuous
        prompt += (sameTake ? " " : "\n\n") + [window, window ? withoutWindow(text, from, to) : text].filter(Boolean).join(" ")
      }
      output.push({ endMs, prompt })
      start = endMs
    }
    return withGuide(guide, output, (rest as { references?: unknown }).references, segments, fail)
  })
  return { schema, recordedBeats, pacing }
}

// What a Voice Changer Pro job did, read from its input: how many speakers the
// analysis found, which were given a new voice and which kept their own, and
// the length of audio each converted speaker's stem carries (the stem runs
// from the start of the clip to the speaker's last line, and its length is
// what a speech-to-speech voice is priced on). Pure, so it is testable without
// rendering. Admin pages are English-only (outside the i18n copy guard).

export const VOICE_CHANGER_PRO_TYPE = "voice-changer-pro"

export interface JobFact {
  readonly label: string
  readonly text: string
}

interface Segment { start: number; end: number; text: string }
interface Speaker { id: string; firstStartSec: number; segments: Segment[] }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)

function speakersOf(input: Record<string, unknown>): Speaker[] {
  const analysis = input.analysis
  const raw = isRecord(analysis) && Array.isArray(analysis.speakers) ? analysis.speakers : []
  const speakers = raw.filter(isRecord).map((s, i): Speaker => {
    const segments = (Array.isArray(s.segments) ? s.segments : []).filter(isRecord).flatMap((g): Segment[] => {
      const start = num(g.start)
      const end = num(g.end)
      return start === null || end === null ? [] : [{ start, end, text: typeof g.text === "string" ? g.text : "" }]
    })
    const first = num(s.firstStartSec) ?? (segments.length > 0 ? Math.min(...segments.map((g) => g.start)) : Number.MAX_SAFE_INTEGER)
    return { id: typeof s.id === "string" && s.id ? s.id : `speaker ${i + 1}`, firstStartSec: first, segments }
  })
  // Voice N converts the N-th speaker in order of first appearance.
  return [...speakers].sort((a, b) => a.firstStartSec - b.firstStartSec)
}

/** "5:52" for 352.16 seconds; "0:07" under a minute. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds))
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`
}

function voiceOf(voice: unknown): { id: string; engine: string } | null {
  if (typeof voice === "string" && voice) return { id: voice, engine: "sts" }
  if (isRecord(voice) && typeof voice.voiceId === "string" && voice.voiceId) {
    return { id: voice.voiceId, engine: typeof voice.engine === "string" && voice.engine ? voice.engine : "sts" }
  }
  return null
}

const ENGINE_LABELS: Readonly<Record<string, string>> = { sts: "speech-to-speech", v3: "Re-speak v3", v4: "Re-speak v4" }

/** The facts of a Voice Changer Pro job; none for any other job. */
export function voiceChangerFacts(input: Record<string, unknown> | null): JobFact[] {
  if (!input || input.type !== VOICE_CHANGER_PRO_TYPE) return []
  const facts: JobFact[] = []
  if (typeof input.output === "string" && input.output) facts.push({ label: "Output", text: input.output })

  const speakers = speakersOf(input)
  const voices = Array.isArray(input.orderedVoices) ? input.orderedVoices : []
  const mapped = voices.map(voiceOf)
  const converted = mapped.filter((v) => v !== null).length
  if (speakers.length > 0) {
    const kept = speakers.length - mapped.slice(0, speakers.length).filter((v) => v !== null).length
    facts.push({ label: "Speakers", text: `${speakers.length} detected · ${converted} converted · ${kept} kept` })
  } else if (voices.length > 0) {
    facts.push({ label: "Speakers", text: `${converted} converted (no analysis sent)` })
  }

  mapped.forEach((voice, i) => {
    if (!voice) return
    const speaker = speakers[i]
    const parts = [`voice ${voice.id}`, ENGINE_LABELS[voice.engine] ?? voice.engine]
    if (speaker && speaker.segments.length > 0) {
      if (voice.engine === "sts") {
        parts.push(`stem ${clock(Math.max(...speaker.segments.map((g) => g.end)))}`)
        parts.push(`speaks ${clock(speaker.segments.reduce((sum, g) => sum + Math.max(0, g.end - g.start), 0))}`)
      } else {
        const chars = speaker.segments.reduce((sum, g) => sum + g.text.length, 0)
        parts.push(`${chars.toLocaleString("en-US")} characters`)
      }
    }
    facts.push({ label: `Speaker ${i + 1}${speaker ? ` (${speaker.id})` : ""}`, text: parts.join(" · ") })
  })

  if (typeof input.preserveBackground === "boolean") {
    facts.push({ label: "Background", text: input.preserveBackground ? "kept" : "dropped" })
  }
  return facts
}

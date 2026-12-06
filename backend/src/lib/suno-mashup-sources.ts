/**
 * What each song of a Song Mashup is, read off this account's own records
 * (decided 2026-12-05) — the database only, no provider call, so a keyless
 * install that relays the run to the cloud can still read it.
 *
 * A song is found by its link: one of our stored files is
 * `audios/<jobId>[-v<N>].<ext>` (`variantJobId`), the job that made it and
 * which of its tracks it is. Only the caller's OWN job is read: another
 * account's lyrics, prompt or style are never reused (the same rule as Add
 * Vocals' inherited style). For a Suno track of theirs this says:
 *
 *   - whether it sings: a song made as an instrumental does not;
 *   - its lyrics, when kept beside the track (`sunoTracks[].lyrics`, since
 *     2026-12-05), else the lyrics the person wrote for it in custom mode
 *     (`writtenLyrics`, a fallback: the provider's record holds what was
 *     actually sung, so the worker asks it first);
 *   - its style: the track's own (`tags`), else the run's style, else the
 *     description it was made from (description mode records no style);
 *   - its title, and the Suno task and track it is, so the worker can ask the
 *     provider what it sings.
 *
 * Any other link (an upload, another account's song, a file made by another
 * tool) says nothing here, and the worker transcribes it.
 */
import { variantJobId } from "@nodaro/shared/workflow"
import type { SunoTaskLane } from "../providers/kie/suno-track-texts.js"
import { r2KeyFromUrl } from "./job-output-keys.js"
import { objectKeyJobIdCandidates } from "./job-policy-outputs.js"
import type { InheritedStyleSource } from "./suno-add-track-source.js"
import { supabase } from "./supabase.js"

export interface MashupSource {
  /** true: it sings (`lyrics`, when known); false: it has no singing; undefined: our records do not say. */
  readonly sings?: boolean
  readonly lyrics?: string
  /** The lyrics the person wrote when the song was made (custom mode). */
  readonly writtenLyrics?: string
  readonly style?: { readonly text: string; readonly from: InheritedStyleSource }
  readonly title?: string
  readonly suno?: { readonly taskId: string; readonly trackId?: string; readonly lane?: SunoTaskLane }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined)

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
}

/** The job a stored file belongs to and which of its tracks it is, or undefined for a link that is not one. */
export function storedTrackOf(url: string): { readonly jobId: string; readonly index: number } | undefined {
  const key = r2KeyFromUrl(url)
  if (!key) return undefined
  const candidates = objectKeyJobIdCandidates(key)
  const jobId = candidates.find((c) => UUID.test(c))
  if (!jobId) return undefined
  const stem = candidates[0]!
  if (stem === jobId) return { jobId, index: 0 }
  for (let index = 1; index < 10; index++) {
    if (stem === variantJobId(jobId, index)) return { jobId, index }
  }
  return undefined
}

interface JobRow {
  readonly id: string
  readonly provider_kind: string | null
  readonly input_data: Record<string, unknown> | null
  readonly output_data: Record<string, unknown> | null
}

/** The tools whose `prompt`, outside custom mode, describes the song (Suno's description mode). */
const DESCRIPTION_MODE_JOB_TYPES: ReadonlySet<string> = new Set(["suno-generate", "suno-cover"])

function styleOf(input: Record<string, unknown>, track: Record<string, unknown> | undefined): MashupSource["style"] {
  const own = str(track?.tags) ?? str(input.style) ?? str(input.tags)
  if (own) return { text: own, from: "style" }
  const description = typeof input.type === "string" && DESCRIPTION_MODE_JOB_TYPES.has(input.type) && input.customMode !== true
    ? str(input.prompt)
    : undefined
  return description ? { text: description, from: "description" } : undefined
}

/** In a sung custom-mode run the lyrics are the `lyrics` field, else the prompt (`sunoGenerate`'s rule). */
function writtenLyricsOf(input: Record<string, unknown>): string | undefined {
  if (input.customMode !== true || input.instrumental === true) return undefined
  return str(input.lyrics) ?? str(input.prompt)
}

/**
 * Songs whose provider record does not say what they sing: Add Vocals' text
 * may be a direction for the voice rather than its words, and Add
 * Instrumental's words are the uploaded voice's. Their words are heard
 * (transcribed), never read off the record.
 */
const WORDS_NOT_RECORDED = new Set(["suno-add-vocals", "suno-add-instrumental"])

function sourceOf(row: JobRow, index: number): MashupSource {
  const input = row.input_data ?? {}
  const output = row.output_data ?? {}
  const tracks = Array.isArray(output.sunoTracks) ? output.sunoTracks : []
  const track = asRecord(tracks[index])
  if (!track) return {}
  const taskId = str(output.sunoTaskId)
  const trackId = str(track.id)
  const lane: SunoTaskLane | undefined = row.provider_kind === "kie-suno-market" ? "market" : row.provider_kind === "kie-suno" ? "old" : undefined
  const style = styleOf(input, track)
  const title = str(track.title) ?? (index === 0 ? str(output.sunoTitle) : undefined) ?? str(input.title)
  const named = {
    ...(style ? { style } : {}),
    ...(title ? { title } : {}),
  }
  if (WORDS_NOT_RECORDED.has(str(input.type) ?? "")) return named
  const common = {
    ...named,
    ...(taskId ? { suno: { taskId, ...(trackId ? { trackId } : {}), ...(lane ? { lane } : {}) } } : {}),
  }
  if (input.instrumental === true) return { ...common, sings: false }
  const lyrics = str(track.lyrics)
  if (lyrics) return { ...common, sings: true, lyrics }
  const writtenLyrics = writtenLyricsOf(input)
  return { ...common, ...(writtenLyrics ? { writtenLyrics } : {}) }
}

/** What our records say about each song, in the order given ({} for a song they say nothing about). */
export async function mashupSourcesFromRecords(urls: readonly string[], userId: string | undefined): Promise<MashupSource[]> {
  const located = urls.map(storedTrackOf)
  const ids = [...new Set(located.flatMap((l) => (l ? [l.jobId] : [])))]
  if (!userId || ids.length === 0) return urls.map(() => ({}))
  // trash-read: a song the person mixes is read for what it sings; the file they sent is the song, whether or not its job is in the Trash.
  const { data, error } = await supabase
    .from("jobs")
    .select("id, provider_kind, input_data, output_data")
    .in("id", ids)
    .eq("user_id", userId)
  if (error) throw new Error(`Song lookup failed: ${error.message}`)
  const rows = new Map(((data ?? []) as JobRow[]).map((r) => [r.id, r]))
  return located.map((l) => {
    const row = l ? rows.get(l.jobId) : undefined
    return row && l ? sourceOf(row, l.index) : {}
  })
}

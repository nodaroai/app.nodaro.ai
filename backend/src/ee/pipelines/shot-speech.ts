/**
 * What a film knows about its shots' spoken lines: who says each of them and,
 * once a shot is made, whether its clip says the line and whether the line can
 * have made it longer. The scene step, the finished film and the estimate read
 * the one rule.
 */
import { canonicalVideoProvider, getVideoAudioCapability, type VideoAudioMode } from "@nodaro/shared/models"

/** What of a made shot tells whether its clip speaks. */
export interface MadeShot {
  readonly has_dialogue?: boolean
  readonly lipsynced_url?: string | null
  /** How long the line is, when it was spoken after the clip was made. */
  readonly actual_audio_duration_sec?: number | null
}

/**
 * How the model a scene is made with treats a spoken line. A scene saved with a
 * retired model id is made with the model that took its place, so its lines are
 * treated as that model's.
 */
export function filmAudioMode(videoModel: string | undefined): VideoAudioMode {
  return getVideoAudioCapability(canonicalVideoProvider(videoModel)).mode
}

/**
 * Does a clip of these shots speak its line, with the lips on the voice?
 *
 * The scene step writes `lipsynced_url` on a shot whose lips were moved to its
 * line, by a lip sync or by a model that was given the voice. A model that
 * speaks by itself says the line of every shot that has one. On any other shot
 * the line is in no clip: its lip sync is off, or failed.
 */
export function sceneSpeaksALine(scene: { readonly video_model?: string; readonly shots: ReadonlyArray<MadeShot> }): boolean {
  const modelSpeaks = filmAudioMode(scene.video_model) === "native_speech"
  return scene.shots.some((shot) => !!shot.lipsynced_url || (modelSpeaks && shot.has_dialogue === true))
}

/**
 * Can a line have made these shots longer than they were planned? A clip that
 * was lip-synced once it was made is as long as its line when the line is the
 * longer of the two. A model that speaks, or that was given the voice, makes
 * the clip at the shot's own length.
 */
export function linesMayLengthenScene(scene: { readonly shots: ReadonlyArray<MadeShot> }): boolean {
  return scene.shots.some((shot) => !!shot.lipsynced_url && shot.actual_audio_duration_sec != null)
}

/** A line of a scene and the character the plan gives it to. */
export interface PlannedLine {
  readonly cast_key: string
  readonly line: string
}

/** A line's words alone, so that neither case nor punctuation tells two apart. Empty for a line without words. */
function wordsOf(line: string | null | undefined): string {
  const words = (line ?? "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim()
  return words && ` ${words} `
}

/**
 * Who says the line of each shot, by shot id. The shot list carries the plan's
 * lines over: as they are, divided between shots, or with something written
 * before them. A line rewritten since is said by whoever has a line no shot says
 * any more. A line on top of the plan's has no entry here.
 */
export function shotSpeakers(
  shots: ReadonlyArray<{ readonly shot_id: string; readonly dialogue_line?: string | null }>,
  plannedLines: ReadonlyArray<PlannedLine>,
): ReadonlyMap<string, string> {
  const planned = plannedLines.map((p) => ({ speaker: p.cast_key, words: wordsOf(p.line) })).filter((p) => p.words)
  const lines = shots.map((s) => ({ shotId: s.shot_id, words: wordsOf(s.dialogue_line) })).filter((l) => l.words)
  if (new Set(planned.map((p) => p.speaker)).size === 1) {
    return new Map(lines.map((l) => [l.shotId, planned[0]!.speaker]))
  }

  const speakers = new Map<string, string>()
  const said = new Set<(typeof planned)[number]>()
  const match = (find: (words: string) => (typeof planned)[number] | undefined) => {
    for (const line of lines) {
      const found = speakers.has(line.shotId) ? undefined : find(line.words)
      if (!found) continue
      said.add(found)
      speakers.set(line.shotId, found.speaker)
    }
  }

  match((words) => {
    const same = planned.filter((p) => p.words === words)
    return same.find((p) => !said.has(p)) ?? same[0]
  })
  const notCopied = planned.filter((p) => !said.has(p))
  match((words) =>
    notCopied.find((p) => p.words.includes(words)) ??
    notCopied.filter((p) => words.includes(p.words)).sort((a, b) => b.words.length - a.words.length)[0],
  )
  match(() => planned.find((p) => !said.has(p)))
  return speakers
}

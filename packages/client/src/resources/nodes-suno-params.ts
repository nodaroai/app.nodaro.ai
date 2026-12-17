import type { SunoAddTrackModel, SunoModel, SunoMashupLinesPerTurn, SunoMashupVocals } from "@nodaro/shared/models"

/**
 * The song and the direction shared by `nodes.run("suno-add-vocals", …)` and
 * `nodes.run("suno-add-instrumental", …)` (`POST /v1/suno/add-vocals` /
 * `/v1/suno/add-instrumental`): a new layer over the same music.
 *
 * The song is `uploadUrl` (a direct link to its audio file) or a Suno track
 * made on Nodaro (`taskId` + `audioId`, together). Every direction field is
 * optional. With no `style`, the original song's style is used when it is a
 * Suno song of your own; otherwise the call answers `400
 * suno_add_track_style`. The price does not depend on these fields.
 */
// Types, not interfaces: `nodes.run`'s body is a plain record.
export type SunoAddTrackParams = {
  /** A direct link to the song's audio file (not a page on a social site). */
  uploadUrl?: string
  /** A Suno track made on Nodaro: its task id, with `audioId`. */
  taskId?: string
  /** A Suno track made on Nodaro: its track id, with `taskId`. */
  audioId?: string
  /** Suno version (`SUNO_ADD_TRACK_MODELS`); V6 when left out. */
  model?: SunoAddTrackModel
  /** Higher quality at additional cost on active V6 and V6.1 models. */
  maxMode?: boolean
  /** Style of the new layer: genre, mood, instruments or voice. Up to 1000 characters. */
  style?: string
  /** Title of the result (up to 80 characters); the original song's when left out. */
  title?: string
  /** Styles to keep out, comma separated. Up to 200 characters. */
  negativeTags?: string
  /** Preferred voice. Raises the chance; not guaranteed. */
  vocalGender?: "male" | "female"
  /** How closely to follow the style, 0 to 1 (steps of 0.01). */
  styleWeight?: number
  /** How far to stray creatively, 0 to 1. */
  weirdnessConstraint?: number
  /** How much the original audio weighs, 0 to 1. */
  audioWeight?: number
}

/** `nodes.run("suno-add-vocals", …)`: a sung vocal over the song. */
export type SunoAddVocalsParams = SunoAddTrackParams & {
  /** The lyrics to sing, or a direction for the voice. Sent up to 5000 characters. */
  prompt?: string
}

/** `nodes.run("suno-add-instrumental", …)`: an instrumental under the song (no prompt: direct it with `style`). */
export type SunoAddInstrumentalParams = SunoAddTrackParams

/**
 * `nodes.run("suno-mashup", …)` (`POST /v1/suno/mashup`): one new song from
 * the music of two. `vocals` decides what it sings: both songs' own words
 * (`"songs"`, the default, read from a song made on Nodaro or by
 * transcribing the file), one song's only (`"song1"` / `"song2"`; the job
 * fails, refunded, when that song has no singing), none (`"music-only"`),
 * or `lyrics` (`"lyrics"`). The price depends on `vocals` (one price per
 * choice, `sunoMashupCreditId`); no other field changes it.
 */
export type SunoMashupParams = {
  /** Direct links to the two songs' audio files, in order: song 1, song 2. */
  uploadUrlList: [string, string]
  /** Suno version (`SUNO_MODELS`); V6 when left out. */
  model?: SunoModel
  /** Higher quality at additional cost on active V6 and V6.1 models. */
  maxMode?: boolean
  /** What the mashup sings (`SUNO_MASHUP_VOCALS`); `"songs"` when left out. */
  vocals?: SunoMashupVocals
  /**
   * With `vocals: "songs"`: lines each song sings before the other where its
   * words have no sections of their own (a long block, or words read from
   * the recording). 2, 4 or 8 (`SUNO_MASHUP_LINES_PER_TURN`); 4 when left out.
   */
  linesPerTurn?: SunoMashupLinesPerTurn
  /** The words to sing, with `vocals: "lyrics"` (and only then). Up to 5000 characters. */
  lyrics?: string
  /** Style of the mashup, up to 1000 characters; the two songs' styles when left out. */
  style?: string
  /** Title of the result (up to 80 characters); the two songs' titles when left out. */
  title?: string
  /** Preferred voice when it sings. Raises the chance; not guaranteed. */
  vocalGender?: "male" | "female"
}

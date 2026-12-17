import type { GenerationSessionParams } from "./nodes.js"
import type {
  SUNO_MIDI_MODELS, SunoActiveModel, SunoAddTrackModel, SunoModel,
  SunoMashupLinesPerTurn, SunoMashupVocals, SunoSeparateType, SunoStemName,
} from "@nodaro/shared/models"

// Keep request bodies assignable to the generic record overload.
type Session = { [K in keyof GenerationSessionParams]: GenerationSessionParams[K] }
type Track = { taskId: string; audioId: string }
/** Omitting the model selects V6. Only active models support Max Mode. */
type MusicVersion<M extends SunoModel = SunoModel> =
  | { model?: M; maxMode?: false }
  | { model?: Extract<M, SunoActiveModel>; maxMode?: boolean }
type Music = Session & MusicVersion & {
  style?: string
  title?: string
  negativeStyle?: string
  vocalGender?: "male" | "female"
}
type Persona = {
  personaId?: string
  personaModel?: "voice_persona" | "style_persona"
  userPrompt?: string
}
type Weights = {
  styleWeight?: number
  weirdnessConstraint?: number
  audioWeight?: number
}

/** Create Music. Supply a prompt, or one HTTPS .mid/.midi file up to 256 KB in Simple Mode. */
export type SunoGenerateParams = Music & Persona & Weights & {
  lyrics?: string
  instrumental?: boolean
  /** Seconds, 10–360 in Custom Mode on active models. */
  duration?: number
} & (
  | { midiUrl: string; personaId?: never; personaModel?: never; model: typeof SUNO_MIDI_MODELS[number]; prompt?: string; customMode?: false; maxMode?: false }
  | { prompt: string; midiUrl?: never; customMode: true; model?: SunoActiveModel }
  | { prompt: string; midiUrl?: never; customMode?: boolean; maxMode?: false }
)

/** Speech defaults to a brief and V6 Mini. Script mode performs your exact words. */
export type SunoSpeechParams = Session & { model?: SunoActiveModel } & (
  | { mode?: "brief"; prompt: string }
  | {
      mode: "script"
      script: string
      tone?: string
      variety?: 0 | 1 | 2 | 3 | 4
      vocalGender?: "male" | "female"
      backgroundMusic?: boolean
    }
)

export type SunoCoverParams = Music & Persona & {
  prompt: string
  lyrics?: string
  customMode?: boolean
  instrumental?: boolean
  confirmationId?: string
} & ((Track & { uploadUrl?: string }) | { uploadUrl: string; taskId?: never; audioId?: never })

export type SunoExtendParams = Music & Persona & Weights & {
  audioId: string
  prompt?: string
  continueAt?: number
  /** Defaults to true for an existing track. */
  defaultParamFlag?: boolean
}

export type SunoUploadExtendParams = Music & {
  uploadUrl: string
  continueAt: number
  instrumental?: boolean
  confirmationId?: string
  /** Defaults to false for uploaded audio. */
  defaultParamFlag?: boolean
}

/** Replace a 6–60 second interval of a song. Times are in seconds. */
export type SunoReplaceSectionParams = Session & Track & {
  model?: Extract<SunoActiveModel, "V6" | "V6_1">
  maxMode?: boolean
  infillStartS: number
  infillEndS: number
  prompt: string
  userPrompt?: string
  tags: string
  title?: string
  fullLyrics?: string
  negativeTags?: string
}

export type SunoLyricsParams = Session & { prompt: string; userPrompt?: string }
export type SunoStyleBoostParams = Session & { content: string; userPrompt?: string }
export type SunoConvertWavParams = Session & Track
export type SunoMusicVideoParams = Session & Track
export type SunoSeparateParams = Session & ({ taskId: string; audioId?: string } | { audioUrl: string }) & {
  type?: SunoSeparateType
  stemName?: SunoStemName
  fallbackToDemucs?: boolean
}

/** Final voice setup step. Poll /v1/suno/voice/record-info with the returned providerTaskId. */
export type SunoVoiceParams = Session & {
  taskId: string
  verifyUrl: string
  voiceName?: string
  description?: string
  style?: string
  singerSkillLevel?: "beginner" | "intermediate" | "advanced" | "professional"
}

/**
 * The song and the direction shared by `nodes.run("suno-add-vocals", …)` and
 * `nodes.run("suno-add-instrumental", …)` (`POST /v1/suno/add-vocals` /
 * `/v1/suno/add-instrumental`): a new layer over the same music.
 *
 * The song is `uploadUrl` (a direct link to its audio file) or a Suno track
 * made on Nodaro (`taskId` + `audioId`, together). Every direction field is
 * optional. With no `style`, the original song's style is used when it is a
 * Suno song of your own; otherwise the call answers `400
 * suno_add_track_style`. Max Mode costs extra.
 */
// Types, not interfaces: `nodes.run`'s body is a plain record.
export type SunoAddTrackParams = Session & MusicVersion<SunoAddTrackModel> & {
  /** A direct link to the song's audio file (not a page on a social site). */
  uploadUrl?: string
  /** A Suno track made on Nodaro: its task id, with `audioId`. */
  taskId?: string
  /** A Suno track made on Nodaro: its track id, with `taskId`. */
  audioId?: string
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
 * or `lyrics` (`"lyrics"`). The price depends on vocals and Max Mode through
 * `sunoMashupCreditId(vocals, maxMode)`.
 */
export type SunoMashupParams = Session & MusicVersion & {
  /** Direct links to the two songs' audio files, in order: song 1, song 2. */
  uploadUrlList: [string, string]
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

/** One operation map for both immediate and waiting SDK requests. */
type SunoOperations = {
  "generate": SunoGenerateParams
  "speech": SunoSpeechParams
  "cover": SunoCoverParams
  "extend": SunoExtendParams
  "upload-extend": SunoUploadExtendParams
  "replace-section": SunoReplaceSectionParams
  "lyrics": SunoLyricsParams
  "style-boost": SunoStyleBoostParams
  "convert-wav": SunoConvertWavParams
  "music-video": SunoMusicVideoParams
  "separate": SunoSeparateParams
  "voice": SunoVoiceParams
  "add-vocals": SunoAddVocalsParams
  "add-instrumental": SunoAddInstrumentalParams
  "mashup": SunoMashupParams
}
export type SunoRequests = { [K in keyof SunoOperations as `suno-${K}`]: SunoOperations[K] }

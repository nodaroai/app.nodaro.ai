import type { AudioFxPreset } from "@nodaro/shared/media"
import type { AudioSeparationProvider, SeedAudioOutputFormat, TranscribeProvider, TranscribeTargetLanguage } from "@nodaro/shared/models"
import type { Transcript } from "@nodaro/shared/edl"
export type { TranscribeProvider, TranscribeTargetLanguage } from "@nodaro/shared/models"
import type { NodaroClientCore } from "../core.js"

/**
 * One word of a {@link AudioResource.transcribe} result — caption-shaped, in
 * MILLISECONDS, and structurally the `captions[]` entry `media.addCaptions()`
 * takes, so a word list can be passed straight through. `speaker` is present
 * only on a diarized `elevenlabs-stt` run.
 */
export interface TranscribeWord {
  text: string
  startMs: number
  endMs: number
  timestampMs?: number | null
  confidence?: number | null
  speaker?: string
}

/**
 * A completed transcribe job's `output_data` (read it off `jobs.get(jobId)`).
 *
 * Mind the units: `words` and `json.words` are in MILLISECONDS, while the
 * top-level `segments` are in SECONDS (the raw per-utterance ranges) — present
 * only on the legacy lanes; `elevenlabs-stt` returns none, so read `words`.
 */
export interface TranscribeJobOutput {
  /** The full transcript as one string. */
  text: string
  /** Detected (or requested) language code. */
  language?: string
  /** Per-word timings, ms — present on the word-level lanes. */
  words?: TranscribeWord[]
  /** The normalized {@link Transcript} (ms), the shape `edit.*` consumes. */
  json?: Transcript
  /** Per-utterance ranges in SECONDS — not ms, unlike everything above. */
  segments?: Array<{ start: number; end: number; text: string }>
}

/**
 * Audio primitives — the building blocks Voice Changer Pro composes internally
 * (separation, isolation, effect, mix, level) plus speech-to-text, exposed
 * standalone so a consumer can run any single step or assemble its own
 * pipeline. Each returns a job id to poll (`jobs.get(jobId)`).
 */
export class AudioResource {
  constructor(private client: NodaroClientCore) {}

  /**
   * Separate an audio track into stems (`POST /v1/audio-separation`), on
   * Demucs (the default) or Seed Audio 1.5 (`provider: "seed-audio-1-5-separation"`).
   * Demucs: `mode` `"vocal_instrumental"` (default) splits voice from
   * music/SFX; `"stems"` returns the full drums/bass/other/… breakdown.
   * `quality` `auto` (default) / `fast` / `best`.
   * Seed Audio 1.5 (MP3 or WAV, 2–360 s): `prompt` names the tracks wanted
   * (omitted: dialogue, sound effects and music) and `outputFormat` is each
   * track's file; `mode` and `quality` are Demucs' and not read. Priced per
   * second of every track it returns.
   */
  separate(input: {
    audioUrl: string
    /** `"demucs"` (the default) or `"seed-audio-1-5-separation"`. */
    provider?: AudioSeparationProvider
    mode?: "vocal_instrumental" | "stems"
    quality?: "auto" | "fast" | "best"
    /** Seed Audio 1.5 only: the tracks wanted, in words (up to 10,000 characters). */
    prompt?: string
    /** Seed Audio 1.5 only: `"mp3"` (the default) or `"wav"`. */
    outputFormat?: SeedAudioOutputFormat
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/audio-separation", { body: input })
  }

  /** Isolate the primary voice and strip background noise (`POST /v1/audio-isolation`, ElevenLabs). */
  isolate(input: { audioUrl: string }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/audio-isolation", { body: input })
  }

  /**
   * Apply a reverb / echo / telephone / megaphone effect to an audio track
   * (`POST /v1/audio-fx`) — the same presets VCP's `voiceFx` uses, standalone.
   * `mix` (0–100) is the reverb wet/dry; `delayMs` + `decay` drive `echo`/`custom`;
   * `eqLow`/`eqHigh` (dB) shape telephone/megaphone.
   */
  applyFx(input: {
    audioUrl: string
    preset?: AudioFxPreset
    mix?: number
    delayMs?: number
    decay?: number
    eqLow?: number
    eqHigh?: number
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/audio-fx", { body: input })
  }

  /**
   * Layer multiple audio tracks into one (`POST /v1/mix-audio`). `audioUrls`
   * (2–20) are summed; optional `trackVolumes` (0–200% each, positionally) set
   * per-track level. `duck` puts a music bed under speech: every track EXCEPT
   * `duck.under` (the 0-based index of the voice track) dips while that track
   * is loud and rises back in its pauses (sidechain compression). `amount`
   * (0–100, default 75) is how hard; `thresholdDb` (-60–0, default -30),
   * `ratio` (1–20, overrides `amount`), `attackMs` (1–2000, default 20) and
   * `releaseMs` (10–9000, default 500) are optional fine controls. A ducked mix
   * sums its tracks rather than averaging them, so the voice keeps its level;
   * the price is the same with or without a duck. `endAt` (`"longest"`, the
   * default, or `"voice"`) says where the mix ends: `"voice"` ends it when the
   * voice (the `duck.under` track) ends (needs `duck`). A video URL is a track
   * too: its audio is mixed, and a video with no sound is a silent track.
   */
  mix(input: {
    audioUrls: string[]
    trackVolumes?: number[]
    duck?: {
      under: number
      amount?: number
      thresholdDb?: number
      ratio?: number
      attackMs?: number
      releaseMs?: number
    }
    endAt?: "longest" | "voice"
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/mix-audio", { body: input })
  }

  /**
   * Adjust an audio (or a video's audio) level (`POST /v1/adjust-volume`):
   * `volume` % (default 100), `normalize` to loudnorm, and `fadeIn`/`fadeOut`
   * seconds. Provide `audioUrl` or `videoUrl`.
   */
  adjustVolume(input: {
    audioUrl?: string
    videoUrl?: string
    volume?: number
    normalize?: boolean
    fadeIn?: number
    fadeOut?: number
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/adjust-volume", { body: input })
  }

  /**
   * Shift pitch and/or change tempo with Rubber Band (`POST /v1/pitch-tempo`):
   * `semitones` −12…+12 (default 0), `tempo` 0.5…2 with the pitch kept
   * (default 1; fixed at 1 for a video), `preserveFormants` (default true).
   * Provide exactly one of `audioUrl` or `videoUrl` — a video keeps its picture.
   * Input up to 30 minutes, priced per started minute.
   */
  pitchTempo(input: {
    audioUrl?: string
    videoUrl?: string
    semitones?: number
    tempo?: number
    preserveFormants?: boolean
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/pitch-tempo", { body: input })
  }

  /**
   * Concatenate audio segments end-to-end (`POST /v1/combine-audio`). Each
   * segment is a `url` with an optional `[startTime, endTime]` sub-range.
   */
  combine(input: { segments: Array<{ url: string; startTime?: number; endTime?: number }> }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/combine-audio", { body: input })
  }

  /**
   * Transcribe an audio (or video) track to text (`POST /v1/transcribe`).
   *
   * Four engines are accepted. `elevenlabs-stt` (Scribe) is always word-level,
   * flag or not, and is the only lane that honours `diarize` (who spoke) and
   * `tagAudioEvents` (laughter, applause, …); `incredibly-fast-whisper` returns
   * word timings when you ask for them. `whisper` returns NO word timings at
   * all — named explicitly or reached by OMITTING `provider`, which still falls
   * back to it — so asking it for them (`wordTimestamps: true`) is rejected with
   * a `400 validation_error` at ingress, before any credit is spent. A kinetic
   * caption render therefore has to name one of the others.
   *
   * `nemotron-3-5-transcribe` (NVIDIA) detects the language itself (40 of them;
   * `language` is not used) and returns word timings with a speaker per word
   * when you ask for them. It is also the one engine that translates:
   * `targetLanguage` turns the transcript into a translation, to or from
   * English, with no word timings — asked together with `wordTimestamps`, or of
   * another engine, it is a `400 validation_error`. It is priced per started
   * minute of the audio: the file is measured before anything is held and the
   * run is charged for the length the model decoded (up or down). It takes a
   * direct https file link of up to 60 minutes and 200 MB (not a link to a
   * video's page).
   *
   * Poll `jobs.get(jobId)`; the finished job's `output_data` is a
   * {@link TranscribeJobOutput}: `text` (the whole transcript), `words`
   * (caption-shaped, in MILLISECONDS), `json` (the normalized
   * {@link Transcript}, also ms) — and a top-level `segments` array that is in
   * SECONDS, not ms.
   *
   * `words` is the caption source for a kinetic burn-in: hand it to
   * `media.addCaptions()` as `captions` with `autoTranscribe: false` and the
   * render uses those exact words (correct the `text` of an entry in between
   * and the fix is what burns in).
   *
   * An `audioUrl` that is a link to a video's page on a social platform is an
   * import of that link: its sound is fetched first, under the content rights
   * declaration. Pass the `confirmationId` that `contentRights.confirm()`
   * answered for that link; without one the deployment refuses it (`403`) once
   * it requires a confirmation, unless the request comes through a key or an
   * agent whose account holds a standing authorization
   * (`contentRights.authorize()`).
   */
  transcribe(input: {
    audioUrl: string
    provider?: TranscribeProvider
    language?: string
    diarize?: boolean
    tagAudioEvents?: boolean
    wordTimestamps?: boolean
    /** Translate the speech into this language instead (`nemotron-3-5-transcribe` only; never with `wordTimestamps`). */
    targetLanguage?: TranscribeTargetLanguage
    /** The content rights confirmation for `audioUrl` when it is a social link (`contentRights.confirm`). */
    confirmationId?: string
  }): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/transcribe", { body: input })
  }
}

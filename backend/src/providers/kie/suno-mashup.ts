/**
 * The body of Suno Song Mashup on KIE's market lane (`POST
 * /api/v1/jobs/createTask`, model `ai-music-api/mashup`, decided 2026-12-05) —
 * a pure leaf, so the worker and the tests build the same body.
 *
 * KIE's schema (docs.kie.ai/suno-api/generate-mashup, read 2026-12-05):
 * `upload_url_list` (two links to audio files), `model`, `style` and `title`
 * are required. `lyrics` is optional and is what the result sings: without
 * lyrics the provider sings nothing, which is why every mashup came back with
 * no voice before (the older `/api/v1/generate/mashup` call we sent carried
 * none). Measured 2026-12-05 on two sung source songs: 16 runs with no lyrics,
 * on both endpoints and in every setting tried, had no singing; every run with
 * lyrics sang them word for word.
 *
 * Sent only when set: `lyrics` (up to 5000 characters) and `vocal_gender`
 * (`m` / `f`; the platform spells it `male` / `female`). Never sent:
 * `duration` (without it the result is a full song, about 3 to 4 minutes, in
 * every run measured; with it the result is cut to that length), `prompt`
 * (the same lyrics field, read only when `lyrics` is absent), the weights,
 * `variety` and the persona fields. The schema has no field for styles to
 * keep out, so the older `negativeStyle` is not sent.
 *
 * The body is an allow-list, never a spread of the request. The lyrics are
 * sent as they are, never cut here: the caller holds them to the limit
 * (`sunoMashupTextProblem`) after the prompt policy ran. The style and the
 * title are cut, since either may be inherited from the source songs.
 */
import {
  DEFAULT_SUNO_MODEL,
  SUNO_MASHUP_LYRICS_MAX,
  SUNO_MASHUP_STYLE_MAX,
  SUNO_TITLE_MAX,
  type SunoModel,
} from "@nodaro/shared/models"
import { sunoVocalGenderCode } from "./suno-add-track.js"

export const SUNO_MASHUP_MARKET_MODEL = "ai-music-api/mashup"

/** The style sent when neither the request nor the source songs give one (KIE requires a style). */
export const SUNO_MASHUP_FALLBACK_STYLE = "mashup"

/** The title sent when neither the request nor the source songs name one (KIE requires a title). */
export const SUNO_MASHUP_FALLBACK_TITLE = "Mashup"

/** A mashup as the provider receives it: the two songs, the style and the title resolved. */
export interface SunoMashupRun {
  readonly maxMode?: boolean
  readonly uploadUrlList: readonly [string, string]
  readonly model?: SunoModel
  readonly style: string
  readonly title: string
  /** What the result sings. Absent: the result has no singing. */
  readonly lyrics?: string
  /** "male" / "female" (the platform's spelling); sent as `m` / `f`. */
  readonly vocalGender?: string
}

const trimmed = (v: string | undefined): string | undefined => v?.trim() || undefined

/**
 * Cut to `max` UTF-16 units — what the route's schema counts, also when a
 * keyless install relays the run to the cloud — never inside a character.
 */
export function cutToUnits(v: string | undefined, max: number): string | undefined {
  const t = trimmed(v)
  if (!t) return undefined
  const kept: string[] = []
  let units = 0
  for (const ch of t) {
    if (units + ch.length > max) break
    kept.push(ch)
    units += ch.length
  }
  return kept.join("").trim() || undefined
}

/**
 * Why the lyrics cannot be sent, as a message the person can act on, or null.
 * Asked of the request before anything is held (the route's schema holds the
 * same limit) and of the run after the prompt policy, in the worker, where
 * the answer is a refusal, never a cut: a cut would drop what the policy
 * added at the end.
 */
export function sunoMashupTextProblem(run: { readonly lyrics?: string }): string | null {
  const lyrics = trimmed(run.lyrics)
  if (lyrics && lyrics.length > SUNO_MASHUP_LYRICS_MAX) {
    return `The lyrics must be at most ${SUNO_MASHUP_LYRICS_MAX} characters.`
  }
  return null
}

export function sunoMashupInput(run: SunoMashupRun): Record<string, unknown> {
  const lyrics = trimmed(run.lyrics)
  const gender = sunoVocalGenderCode(run.vocalGender)
  return {
    upload_url_list: [run.uploadUrlList[0], run.uploadUrlList[1]],
    model: run.model ?? DEFAULT_SUNO_MODEL,
    ...(run.maxMode ? { max_mode: true } : {}),
    style: cutToUnits(run.style, SUNO_MASHUP_STYLE_MAX) ?? SUNO_MASHUP_FALLBACK_STYLE,
    title: cutToUnits(run.title, SUNO_TITLE_MAX) ?? SUNO_MASHUP_FALLBACK_TITLE,
    ...(lyrics ? { lyrics } : {}),
    ...(gender ? { vocal_gender: gender } : {}),
  }
}

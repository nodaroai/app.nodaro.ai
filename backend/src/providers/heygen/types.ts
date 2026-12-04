/**
 * HeyGen provider — normalized FE-facing shapes and raw API response shapes.
 *
 * Normalized types are what the catalog functions return and what routes expose.
 * Raw types represent the actual HeyGen API JSON fields (snake_case).
 */

// ---------------------------------------------------------------------------
// Normalized types (camelCase, FE-facing)
// ---------------------------------------------------------------------------

/** A single photo-avatar look from /v3/avatars/looks (filtered to avatar_type="photo_avatar"). */
export interface HeygenAvatar {
  avatarId: string
  groupId?: string
  name: string
  gender: string
  previewImageUrl: string
  defaultVoiceId?: string
  preferredOrientation?: string
  /** Which API engines this avatar supports, e.g. ["avatar_iv", "avatar_v"]. */
  supportedEngines?: string[]
  /** "public" = HeyGen's preset library; "private" = the account's own looks. */
  ownership?: "public" | "private"
  /** Only the account's own looks carry a lifecycle: absent = ready to use;
   *  "processing" = HeyGen is still building it; "failed" = it never will be. */
  status?: "processing" | "failed"
}

/**
 * A single voice from HeyGen's public voice library
 * (GET /v3/models/audio/voices?type=public — /v2/voices was retired).
 */
export interface HeygenVoice {
  voiceId: string
  name: string
  /** English display name of the voice's language ("English", "Spanish"); "" when unknown. */
  language: string
  gender: string
  /** Preview clip URL (MP3 or WAV); "" when the voice has none. */
  previewAudio: string
  /** The v3 voice list no longer reports the three flags below; they stay
   *  `false` so the shape the editor reads (badges) does not change. */
  supportPause: boolean
  emotionSupport: boolean
  supportLocale: boolean
}

// ---------------------------------------------------------------------------
// Raw API types (snake_case, internal only)
// ---------------------------------------------------------------------------

/** Single look from /v3/avatars/looks response `data` array. */
export interface RawHeygenAvatarLook {
  id: string
  group_id?: string
  avatar_type: string
  name: string
  gender: string
  preview_image_url: string
  default_voice_id?: string
  preferred_orientation?: string
  image_width?: number
  image_height?: number
  /** Engine types this look supports, e.g. ["avatar_iv", "avatar_v"]. */
  supported_api_engines?: string[]
  /** Lifecycle of the account's OWN looks (e.g. "pending" | "processing" |
   *  "completed" | "failed"); absent on the preset library. */
  status?: string
}

/** GET /v3/avatars/looks response shape. */
export interface RawAvatarsLooksResponse {
  code: number
  message: string
  data: RawHeygenAvatarLook[]
  /** Cursor for the next page (present when there are more results). */
  token?: string
  /** Alternative cursor field name used by some HeyGen endpoints. */
  next_token?: string
  /** Explicit pagination flag. When false or absent, no more pages. */
  has_more?: boolean
}

/** Single voice from the GET /v3/models/audio/voices response `data` array. */
export interface RawHeygenVoice {
  voice_id: string
  name: string
  /** Primary language as a CODE ("en", "es") — not a display name; null when unknown. */
  language?: string | null
  /** "male" | "female"; null or absent when unknown. */
  gender?: string | null
  /** Preview clip URL (WAV or MP3). Note: v3 calls it `preview_audio_url`
   *  (v2 called it `preview_audio`); null until the voice is ACTIVE. */
  preview_audio_url?: string | null
  /** "ACTIVE" | "PENDING" | "FAILED" — only an ACTIVE voice can speak. */
  status?: string
  /** "instant" | "professional" — how the voice was made. */
  mode?: string
  /** Native locale as BCP 47 ("en-GB"); describes the voice, not a synthesis setting. */
  locale?: string | null
  tags?: string[] | null
  /** Unix seconds. */
  created_at?: number
}

/** GET /v3/models/audio/voices response shape. */
export interface RawVoicesResponse {
  data: RawHeygenVoice[]
  /** Whether more pages exist. */
  has_more?: boolean
  /** Cursor for the next page — sent back as `token` with the same `type` and `limit`. */
  next_token?: string | null
}

/** POST /v3/videos response data when successful. */
export interface RawCreateVideoResponse {
  code: number
  message: string
  data: {
    video_id: string
    status: string
    output_format?: string
  }
}

/**
 * GET /v3/videos/{video_id} response data: the status both video flows poll.
 * It replaced GET /v1/video_status.get, which HeyGen now answers with HTTP 410
 * `endpoint_retired`.
 */
export interface RawVideoDetail {
  id: string
  status: "pending" | "processing" | "completed" | "failed"
  /** Signed and EXPIRING; present once completed. */
  video_url?: string | null
  thumbnail_url?: string | null
  gif_url?: string | null
  captioned_video_url?: string | null
  subtitle_url?: string | null
  /** Fractional seconds (e.g. 11.5344); present once completed. */
  duration?: number | null
  /** Machine-readable reason (e.g. "rendering_failed"), only when status = "failed". */
  failure_code?: string | null
  /** Human-readable reason, only when status = "failed". */
  failure_message?: string | null
  /** Unix seconds. */
  created_at?: number | null
  completed_at?: number | null
}

/** GET /v3/videos/{video_id} response shape. */
export interface RawVideoDetailResponse {
  data: RawVideoDetail
}

/** HeyGen error body shape (sometimes returned with HTTP 200). */
export interface RawHeygenErrorBody {
  error?: {
    code?: string
    message?: string
  }
  code?: number
  message?: string
}

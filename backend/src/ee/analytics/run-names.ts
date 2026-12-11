/**
 * Names a run is told by that are no model's and no kind's own: the one for a
 * name the app's lists do not have, and who served a run. Kept apart from the
 * lists themselves (known-names.ts), so what serves a name
 * (provider-details-view.ts) reads them without loading every list.
 */

/** A name the app's lists do not have, as it is told. */
export const OTHER_NAME = "other"

/** Who served a run, as the platform itself writes it. */
export const LANES = [
  "kie", "fal", "replicate", "elevenlabs", "elevenlabs-direct", "heygen", "alternate", "anthropic", "google", "direct-anthropic", "direct-gemini", "ffmpeg", "text-models",
] as const

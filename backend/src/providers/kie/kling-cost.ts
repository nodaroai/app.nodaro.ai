/**
 * What KIE bills for the older Kling models it runs for us, in tenths of a KIE
 * credit (KIE's price list, read 2026-12-25). The credit rows
 * (ee/billing/kling-pricing.ts) and the cost a job records when its task states
 * no bill are both built from these figures: a rate change is one edit here
 * plus the migration that reprices the rows.
 */

/** Kling 2.5 Turbo Pro and Kling 2.6, per 5 s of output without sound: both render 5 or 10 s only. */
const KLING_2_KIE_TENTHS_PER_5_SEC = 630

/** Kling AI Avatar (720p) and Avatar Pro (1080p), per second of audio. */
export const KLING_AVATAR_KIE_TENTHS_PER_SEC = {
  "kling-avatar": 101,
  "kling-avatar-pro": 202,
} as const

/** Kling 3 Omni, per second of output, by resolution and sound: the same from its frames and from reference images. */
const KLING_3_OMNI_KIE_TENTHS_PER_SEC = {
  "720p": { silent: 151, audio: 202 },
  "1080p": { silent: 202, audio: 252 },
} as const

/** The KIE credits of a Kling 3 Omni render of `seconds`. */
export function kling3OmniKieCredits(resolution: "720p" | "1080p", sound: boolean, seconds: number): number {
  const rate = KLING_3_OMNI_KIE_TENTHS_PER_SEC[resolution]
  return ((sound ? rate.audio : rate.silent) * seconds) / 10
}

/** Kling 2.5 Turbo Pro (`kling-turbo`) and Kling 2.6 (`kling`). */
export type Kling2Provider = "kling" | "kling-turbo"

/** The KIE credits of a `seconds` render. Kling 2.6 with sound bills double; Kling 2.5 Turbo is silent. */
export function kling2KieCredits(provider: Kling2Provider, seconds: number, sound: boolean): number {
  return ((KLING_2_KIE_TENTHS_PER_5_SEC * seconds) / 5 / 10) * (provider === "kling" && sound ? 2 : 1)
}

/** {@link kling2KieCredits} of a request body as it is sent; undefined for any other model. */
export function kling2SendKieCredits(provider: string, body: Readonly<Record<string, unknown>>): number | undefined {
  if (provider !== "kling" && provider !== "kling-turbo") return undefined
  const seconds = Number(body.duration)
  return Number.isFinite(seconds) && seconds > 0 ? kling2KieCredits(provider, seconds, body.sound === true) : undefined
}

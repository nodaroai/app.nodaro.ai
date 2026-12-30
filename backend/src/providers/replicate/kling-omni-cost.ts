/**
 * What Replicate bills per second of a Kling 3 Omni render
 * (`kwaivgi/kling-v3-omni-video`), in thousandths of a USD, by resolution
 * (standard = 720p, pro = 1080p) and sound: the model's own page, read
 * 2026-12-25. Only a run with frames and reference images together is made
 * there. Its credit rows (ee/billing/kling-pricing.ts) and the cost such a job
 * records are both built from these figures.
 */
const KLING_3_OMNI_USD_THOUSANDTHS_PER_SEC = {
  "720p": { silent: 168, audio: 224 },
  "1080p": { silent: 224, audio: 280 },
} as const

/** The USD of a Kling 3 Omni render of `seconds`. */
export function kling3OmniCostUsd(resolution: "720p" | "1080p", sound: boolean, seconds: number): number {
  const rate = KLING_3_OMNI_USD_THOUSANDTHS_PER_SEC[resolution]
  return ((sound ? rate.audio : rate.silent) * seconds) / 1000
}

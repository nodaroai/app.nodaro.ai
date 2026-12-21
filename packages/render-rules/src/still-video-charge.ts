/** A minute at 720p is one rate unit. Scale before rounding the whole run. */
export const STILL_VIDEO_RATE = "still-to-video:minute"

export function stillVideoCredits(rate: number, resolution: unknown, seconds: number): number {
  if (rate === 0) return 0
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isSafeInteger(rate) || rate < 0) {
    throw new Error("Invalid still video rate or duration")
  }
  const weight = resolution === "4K" ? 6 : resolution === "720p" ? 1 : 2
  return Math.max(1, Math.ceil(rate * weight * seconds / 60))
}

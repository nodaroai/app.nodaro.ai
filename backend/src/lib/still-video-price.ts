// @registry-lookup reads only the per-minute Still to Video price.
import { STILL_VIDEO_RATE, stillVideoCredits } from "@nodaro/render-rules"
import { hasCredits } from "./config.js"
import { probeSoundLengthSec } from "./video-utility-probe.js"
import { PRE_CHARGE_PROBE_TIMEOUT_MS } from "./pre-charge-probe-bounds.js"
import { safeUrlSchema } from "./url-validator.js"
import { probeLinkRefusal } from "../providers/video/probe-guard.js"

export async function measureStillVideo(audioUrl: unknown, deadlineAt?: number) {
  if (typeof audioUrl === "string" && safeUrlSchema.safeParse(audioUrl).success) {
    try {
      const seconds = await probeSoundLengthSec(audioUrl, { timeoutMs: PRE_CHARGE_PROBE_TIMEOUT_MS, deadlineAt })
      if (Number.isFinite(seconds) && seconds > 0) return { ok: true, seconds } as const
    } catch (err) {
      const refusal = probeLinkRefusal(err)
      if (refusal) return { ok: false, ...refusal } as const
    }
  }
  return { ok: false, code: "audio_unreadable", message: "Could not read the audio length. Check the file and try again." } as const
}

// Price the charged minute rate once, then prorate. Never mark up a rounded run again.
export async function stillVideoCharge(seconds: unknown, resolution: unknown): Promise<number> {
  if (typeof seconds !== "number") throw new Error("Still to Video needs a measured audio length")
  const { getModelCreditCostFromDB } = await import("../ee/billing/credits.js")
  const rate = await getModelCreditCostFromDB(STILL_VIDEO_RATE)
  return stillVideoCredits(rate.creditCost, resolution, seconds)
}

export async function stampStillVideo(jobName: string, payload: Record<string, unknown>) {
  if (jobName !== "still-to-video" || !hasCredits()) return
  const measured = await measureStillVideo(payload.audioUrl)
  if (!measured.ok) return measured
  payload.stillAudioSeconds = measured.seconds
}

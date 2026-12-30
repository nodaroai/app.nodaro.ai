import { FILM_LIP_SYNC_PROVIDER, MINIMAX_H3_LIP_SYNC_CREDIT_ID, isDrivingAudioLipSyncProvider, isSeedanceLipSyncProvider, seedanceLipSyncCreditId, seedanceLipSyncResolution } from "@nodaro/shared/credits"
import { isMinimaxH3Provider } from "@nodaro/shared/models"
import { lipSyncAudioPricingOf, lipSyncHeldCreditId, lipSyncHeldSecondsOf, lipSyncModelLabel } from "../../lib/lip-sync-inputs.js"
import { DECODED_AUDIO_RATE_HZ } from "../../providers/video/decoded-audio-length.js"

/** The Lip Sync model a film gives a shot its spoken line with: the one its price is shown for before it starts (`filmLipSyncLineCost`). */
export const PIPELINE_LIP_SYNC_PROVIDER = FILM_LIP_SYNC_PROVIDER

/**
 * The length of the audio a shot is lip-synced to, which it is held and
 * estimated at: its line, or its whole clip when the line ends first. What such
 * a model returns ends where the audio it is sent ends, so a shorter line is
 * sent with silence after it, up to the end of the clip, and the shot keeps its
 * length. A longer line is sent whole, with the clip repeated to its end
 * (`repeatClipForLine`), and the shot becomes as long as the line.
 */
export function shotLipSyncAudioSec(args: { readonly speechSec: number; readonly clipSec: number }): number {
  return Math.max(args.speechSec, args.clipSec)
}

/** What a lip sync of a film reserves and sends. */
export interface PipelineLipSyncPricing {
  readonly modelIdentifier: string
  readonly resolution: string | undefined
  /** A model priced by the length of its audio: the seconds that price is for, which the worker holds the audio it sends to. */
  readonly billedSeconds?: number
}

/**
 * The credit id a film's Lip Sync run reserves and the resolution it sends —
 * the route's own rule (routes/lip-sync.ts). A model priced by the length of
 * its audio (by the second or in length tiers) is priced at `audioSec`, by the
 * one rule every such run is held by (`lipSyncHeldSecondsOf`: a hair past a
 * second or a tier is forgiven); without a length it is refused, never held on
 * a guess. minimax-h3 reserves the 2K-rate 8s composite (the lip-sync surface
 * never sends H3's own 768P tier, and KIE renders 2K when the param is
 * omitted). The Seedance family is priced on its plain 8-second row at the
 * resolution it sends (`seedanceLipSyncCreditId`, decided 2026-11-16), and
 * sends that resolution.
 */
export function pipelineLipSyncPricing(provider: string, resolution: string | undefined, audioSec: number | undefined): PipelineLipSyncPricing {
  const byAudio = lipSyncAudioPricingOf(provider, resolution)
  // An audio-to-video model (LTX 2.5 Fast) is priced on its voice as the server reads it before the hold, and a
  // per-second-rate model (OmniHuman 2.0) on its row times the seconds, with its picture checked too: this step does
  // neither, so they are not offered here (refused before anything is held).
  if (isDrivingAudioLipSyncProvider(provider) || byAudio?.kind === "rate") {
    throw new Error(`${provider} is not available for the pipeline's lip sync step. Pick another Lip Sync model.`)
  }
  if (byAudio) {
    if (audioSec === undefined) throw new Error(`${lipSyncModelLabel(provider)} is priced by the length of its audio, which was not measured.`)
    const billedSeconds = lipSyncHeldSecondsOf(byAudio, { overCap: false, seconds: audioSec, samples: Math.round(audioSec * DECODED_AUDIO_RATE_HZ) })!
    return { modelIdentifier: lipSyncHeldCreditId(byAudio, billedSeconds), resolution, billedSeconds }
  }
  if (isMinimaxH3Provider(provider)) return { modelIdentifier: MINIMAX_H3_LIP_SYNC_CREDIT_ID, resolution }
  if (isSeedanceLipSyncProvider(provider)) {
    return { modelIdentifier: seedanceLipSyncCreditId(provider, resolution), resolution: seedanceLipSyncResolution(provider, resolution) }
  }
  return { modelIdentifier: provider, resolution }
}

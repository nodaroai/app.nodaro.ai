import type { NodaroClientCore } from "../core.js"

/**
 * What this deployment offers the caller — the shape of `GET
 * /v1/surface/availability` (`backend/src/routes/surface-availability.ts`, the
 * source of truth: keep these in sync if it changes). The answer depends on who
 * asks: an admin is still offered a node the admin switch withholds from users.
 */

/** One world (a tab of the shared site header) and whether the caller is offered it. */
export interface SurfaceAvailabilityWorld {
  /** A world id: `explore`, `image`, `video`, `music`, `trends`, `motion`, `voice`, `app` or `studio`. A newer server may add one, so handle an id you do not know. */
  id: string
  /** `true` when the deployment's profile lets the world through and every node type it runs is available to the caller. */
  enabled: boolean
}

/**
 * The values of each setting one model is not offered right now, as text: a
 * length is whole seconds or `auto`, `sound` is `on` or `off`, an `input` is
 * `first-frame`, `last-frame`, `reference-image`, `reference-video`,
 * `reference-audio` or `keyframes`, a `mode` is a model mode (`t2v`, `i2v`,
 * `v2v`, `extend`, `lip-sync`), and `resolution`, `aspectRatio` and
 * `referenceTaskType` are the values a request sends. A newer server may add a
 * setting: ignore one you do not know.
 */
export interface SurfaceHiddenChoices {
  mode?: string[]
  input?: string[]
  resolution?: string[]
  duration?: string[]
  aspectRatio?: string[]
  sound?: string[]
  referenceTaskType?: string[]
}

export interface SurfaceAvailability {
  /** Node types the caller is not offered; for an admin, `hiddenFromUsers` names those the admin switch withholds from users only. */
  nodes: { denied: string[]; hiddenFromUsers: string[] }
  /**
   * `denied`: model ids nobody on this deployment is offered. `restricted`: whether the
   * deployment restricts models (a profile `models.allow` / `models.deny`, or an Admin →
   * Availability models override that leaves a model off). A model an admin switched off
   * is denied without being a restriction. Absent from a server that predates it: read
   * that as `false`. `deniedModes`: modes of a model the deployment does offer that it cannot
   * run, each `<model id>:<mode>` (`nodaro-video-upscale:transparent`). Absent from a server
   * that predates it: read that as none. `hiddenChoices`: per model id, the values of each
   * setting the model is not offered right now ({@link SurfaceHiddenChoices}); do not offer
   * them, as a request that makes one is refused (`route_cannot_take_request`, reason
   * `choice_not_offered`). Present only where some model hides something: absent means
   * every value is offered. `ugcClipCeilingSec`: the longest clip, in seconds, the video
   * models this deployment renders UGC Clip with can make; a price quoted before a run
   * counts each UGC Clip at it for a step priced by the length it is handed (Trim, Loop,
   * Combine Videos, Video SFX). Present only where the deployment names those models:
   * absent, each is counted at the longest clip any video model can make.
   * `seedanceDraftFinish4k`: `false` where a Seedance 2.5 draft made on this deployment
   * cannot be finished at 4K (its drafts are made on a route that finishes them at 1080p
   * only); do not offer 4K for a `seedance-2-5-hd` finish of a draft the route made, or
   * of one not made yet, as it is refused (`route_cannot_take_request`, reason
   * `choice_not_offered`); a draft the default provider made is still finished at 4K. Absent everywhere else:
   * the 4K finish is offered. `seedanceDraftFinish4kMaxSec`: the longest such draft, in
   * whole seconds, that can be finished at 4K, where the route finishes only shorter
   * ones at 4K. A draft is counted in the seconds its finish is billed for (the length
   * of its take less 0.25 s, rounded up, at most the length it was made at, from 4 to 30). Do not offer 4K for a `seedance-2-5-hd`
   * finish of a longer draft the route made, as it is refused the same way and the refusal
   * names this length (`maxDraftSec`); a draft the default provider made is finished at any
   * length. Absent where there is no such limit.
   */
  models: { denied: string[]; restricted?: boolean; deniedModes?: string[]; hiddenChoices?: Record<string, SurfaceHiddenChoices>; ugcClipCeilingSec?: number; seedanceDraftFinish4k?: false; seedanceDraftFinish4kMaxSec?: number }
  /** Web Scrape sources withdrawn with the node that governs them (Instagram follows the Instagram node). */
  webScrapeSources: { denied: string[]; hiddenFromUsers: string[] }
  /** Every world, in the deployment's display order. */
  worlds: SurfaceAvailabilityWorld[]
}

export class SurfaceResource {
  constructor(private client: NodaroClientCore) {}

  /**
   * `GET /v1/surface/availability` → the node types, models, Web Scrape
   * sources and worlds this deployment offers the caller. Signed out, the
   * answer is a user's. Never cached by a shared cache (`private, no-store`).
   */
  async availability(): Promise<SurfaceAvailability> {
    return this.client.request<SurfaceAvailability>("GET", "/v1/surface/availability")
  }
}

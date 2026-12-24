import { nodaroMotionEngineFrom, videoRemakeChoiceFrom } from "@nodaro/shared/models"
import type { NodaroClientCore } from "../core.js"

/**
 * Video Remake (the `videoRemake` resource; routes `/v1/video-remake`) — replace
 * the people, pets, products and/or the location in a short video with your
 * own references, keeping its motion, framing, timing and sound (the clip's
 * audio is kept, and the result is the clip's length).
 *
 * Unless `prepareReferences` is `false`, Nodaro first prepares each person,
 * pet and product role's pictures. This costs extra credits
 * (`breakdown.references` in the estimate), charged when it runs even if the
 * video then fails. It adds about a minute, and falls back to your own
 * pictures for a role it could not prepare. Locations are not prepared.
 *
 * Omitting the engine uses the configured API default. Choose Nodaro Prism
 * (`"nodaro-prism"`), Nodaro Pulse (`"nodaro-pulse"`) or, where the deployment
 * has switched it on, Nodaro Wave (`"nodaro-wave"`). Prism renders
 * 480p (the default; plain unless `draft: true`), 720p or 1080p. Pulse renders
 * 720p (its default) or 1080p and makes a new take guided by the clip and
 * pictures; it has no draft, so no Full Quality: run it again at 1080p instead.
 * Wave and Prime deliver up to 4K where offered. Neither supports drafts.
 *
 * `faceMasking` is no longer read (deprecated: accepted and ignored).
 *
 * Cloud edition only: `/v1/video-remake` is part of Nodaro Cloud and 404s
 * on self-hosted installs. `run()` answers 202 with a job id; follow it with
 * `client.jobs.get(jobId)` / `client.jobs.getStatus(jobId)` like any other job.
 *
 * Repeats: pass `{ idempotencyKey }` to `run()` and it is sent as the
 * `Idempotency-Key` header. A repeat with the same key within the credit
 * guard's dedup window (about 10 s) answers 200 `{ jobId, deduped: true }` with
 * an `X-Dedup-Hit` header; a later one answers 202 with the first run's
 * `jobId`. Nothing new is started or charged.
 *
 * Refusals (thrown as a `NodaroError` subclass; body `{ error: { code, message } }`), before
 * anything is charged: 400 `validation_error` (the body: no role with images,
 * no reference, no `prePrompt` or `postPrompt` and no art style (Flex on
 * Nodaro Prism), more than 15 roles in all, more than 30 images sent in all
 * (a role whose pictures are prepared sends one), `draft: true` above 480p, a
 * `prePrompt` or `postPrompt` over 4,000 characters); `place_roles_need_names`
 * (two place roles with the same name: an unnamed place is "the setting");
 * `resolution_not_offered` (a `resolution` the engine choice does not offer
 * here; the error's `details.offered` lists the sizes it does, see
 * {@link VideoRemakeResolution}); on Nodaro Pulse,
 * `draft_unsupported` (`draft: true`), `resolution_unsupported` (480p, where
 * the engine does not deliver resolutions yet),
 * `output_format_unsupported` (a MOV output) and `too_many_images` (more
 * than 10 images in the run, across every role and fixed reference);
 * `raw_reference_token` (also in a reference's `line`),
 * `invalid_role_mention` (also any `{role:N}` in a reference's `line`),
 * `unsafe_url`, `video_unreadable`, `clip_out_of_range` (4–30 s; 2–30 s
 * where `styleChoice()` answers `shortClips` true),
 * `preview_out_of_range`, with a part of the clip `portion_unavailable`,
 * `portion_incomplete`, `portion_with_preview`, `portion_not_for_trends`,
 * `portion_out_of_range`, `source_too_long` and `long_source_unpriceable`
 * (see `portionStart`), `long_clip_too_long` (a whole clip longer than
 * `styleChoice()`'s `longClips.maxSourceSec`, where it answers one; see
 * {@link VideoRemakeLongClips}), `unnamed_role_needs_picture` (a role with no name
 * and no image), `no_roles_in_preview` (a preview that would change nothing,
 * judged on what it sends: no role kept in it with images, no fixed
 * reference, no `prePrompt` or `postPrompt` and no art style), `prompt_too_long`
 * (the prompts are too long for the run once their `{role:N}` mentions are
 * read as role names; Nodaro Pulse: 8,000 characters in all); 401; 402 `insufficient_credits` (`run()` only); 404
 * (a `sessionId` you may not use, `run()` only); 422 `job_blocked` (`run()`
 * only); 503 `host_too_old` (both); 503 `estimate_unavailable` (`estimate()`
 * only); 409 `resolution_unavailable` (a size the engine choice offers that
 * this request cannot have: try a smaller one); 503 `engine_unavailable` (an
 * engine, or a choice other than a Flash choice, that is not offered here:
 * see {@link VideoRemakeStyleChoice.choices}). A Flash choice ({@link VideoRemakeFlashEngine}) adds 409
 * `flash_not_offered` (not offered here) and 400
 * `flash_model_unsupported` (what it cannot take: a draft, Nodaro Prism
 * Flash's 10 images, Nodaro Pulse Flash's 20 seconds).
 */

/**
 * The public engine id. Omitting it uses the API default, initially Wave where offered.
 * Prism is the fallback and the default for drafts and for 3D previs with
 * pictures; 3D previs without pictures uses Wave where offered.
 *
 * - `"nodaro-prism"` (Nodaro Prism): delivered at 720p (the default), 1080p
 *   or 4K (see {@link VideoRemakeResolution}); `draft: true` makes a 480p
 *   draft, whose own take Full Quality finishes at 1080p.
 * - `"nodaro-pulse"` (Nodaro Pulse): delivered at 720p (the default), 1080p or
 *   4K, never a draft (`draft: true` answers 400 `draft_unsupported`), so no
 *   Full Quality: run it again at a larger size instead. A preview is still 4 s
 *   from `previewStart`.
 * - `"nodaro-wave"` (Nodaro Wave): offered only where the deployment has
 *   switched it on ({@link VideoRemakeResource.styleChoice} answers it in
 *   `engines`); anywhere else a run or estimate naming it is refused 503
 *   `engine_unavailable`. Both variants take 2–45 seconds inclusive in one take,
 *   including a selected part. Check styleChoice() under nodaro-wave for
 *   Flex and art styles, and each variant’s own id for sizes and quality.
 */
export type VideoRemakeEngine = "nodaro-prism" | "nodaro-pulse" | "nodaro-wave"

/**
 * A Flash choice: a faster, lower-cost run of Nodaro Prism or Nodaro Pulse,
 * at its own price (the estimate shows it). Offered only
 * where {@link VideoRemakeResource.styleChoice} answers `flash` true for the
 * engine; anywhere else a run or estimate naming one is refused 409
 * `flash_not_offered`. A trend may be made on one too. Nodaro Wave has no
 * Flash choice.
 *
 * - `"nodaro-prism-flash"` (Nodaro Prism Flash, a Nodaro Prism run): delivered
 *   at 720p (the default) or 1080p; no draft and no Full Quality; at most 10
 *   images per run.
 * - `"nodaro-pulse-flash"` (Nodaro Pulse Flash, a Nodaro Pulse run): delivered
 *   at 720p (the default) or 1080p; no draft and no Full Quality; at most 20
 *   seconds of output, and 20 seconds of reference video in all.
 *
 * What a Flash choice cannot take is refused 400 `flash_model_unsupported`,
 * before anything is held. The job records the choice in `input_data.engine`,
 * and a completed job's output in its `engine`.
 */
export type VideoRemakeFlashEngine = "nodaro-prism-flash" | "nodaro-pulse-flash"

/**
 * What a choice is beside its engine: `"flash"` (a faster, lower-cost run of
 * it, see {@link VideoRemakeFlashEngine}) or `"prime"` (a faster run of it, at
 * its own, higher price). Say a choice is faster or lower-cost only as its
 * kind says.
 */
export type VideoRemakeChoiceKind = "flash" | "prime"

/**
 * A choice offered beside an engine, picked per run in `engine` and priced at
 * its own rate (the estimate shows it): a Flash choice
 * ({@link VideoRemakeFlashEngine}), or
 *
 * - `"nodaro-wave-prime"` (Nodaro Wave Prime, a Nodaro Wave run, kind
 *   `"prime"`): faster than Nodaro Wave, with native 4K Full where offered;
 *   no draft. Offered only where the deployment has
 *   switched it on ({@link VideoRemakeStyleChoice.choices} lists it with
 *   `offered: true`); anywhere else a run or estimate naming it is refused 503
 *   `engine_unavailable`.
 *
 * The job records the choice in `input_data.engine`, and a completed job's
 * output in its `engine`.
 */
export type VideoRemakeChoiceId = VideoRemakeFlashEngine | "nodaro-wave-prime"

/** What a run may name as its `engine`: an engine, or (where offered) one of the choices beside it. */
export type VideoRemakeEngineChoice = VideoRemakeEngine | VideoRemakeChoiceId

/**
 * The engine ids an older client sent: the earlier public ids
 * (`"motion-prism"` and `"motion-pro"` = `"nodaro-prism"`, `"motion-pulse"`
 * and `"motion-lite"` = `"nodaro-pulse"`) and other ids older clients
 * sent. Still accepted in a request; never returned.
 * @deprecated use {@link VideoRemakeEngine}.
 */
export type VideoRemakeEngineLegacyId = "motion-prism" | "motion-pulse" | "motion-pro" | "motion-lite" | "seedance-2-5" | "kling-4"

/**
 * How a run follows its clip. Left out = `"precise"`.
 *
 * - `"precise"`: follows the clip exactly.
 * - `"motion"`: follows the clip's movement and takes the looks from your
 *   photos, more freely than `"precise"`. Its price may differ from
 *   `"precise"`'s: the estimate shows the exact price.
 */
export type VideoRemakeStyle = "precise" | "motion"

/**
 * Where a Nodaro Pulse run cuts the clip to whole seconds (Pulse renders
 * whole seconds):
 * - `"cut-end"` (the default): drop the fraction of a second at its end;
 * - `"cut-start"`: drop it at its start.
 */
export type VideoRemakeMotionLength = "cut-end" | "cut-start"


/** Whether a swapped subject takes this trait from the references (`"new"`) or keeps the video's (`"original"`). */
export type VideoRemakeTraitSource = "new" | "original"

/**
 * Preview-only settings, on every role kind; a full run (`preview` not `true`)
 * ignores both.
 */
export interface VideoRemakeRolePreviewSettings {
  /** The name used instead of `name` in a preview. Same rules as `name` (1–200 characters). */
  previewName?: string
  /**
   * `false` leaves this role out of the preview: its reference images are not
   * sent, not prepared and not charged, and a `{role:N}` naming it reads as its
   * `previewName`, else its `name`. Default `true`. A preview that would
   * change nothing (no role kept in it with images, no fixed reference, no pre
   * or post prompt and no art style) answers 400 `no_roles_in_preview`.
   */
  inPreview?: boolean
}

/**
 * What a role is on a run whose clip is a 3D previz (`clipKind: "previz"`), on
 * every role kind; any other run ignores it.
 */
export interface VideoRemakeRolePrevizSettings {
  /**
   * What the role's model BECOMES in the video to make, in your own words
   * (1–200 characters). On a previz run the role's `name` is the LOCATOR of
   * its model in the clip (its colour, or its shape and position: `"the pink
   * model"`), and `subject` is what the result's script calls it. Write the
   * finished thing, not the previz model, and leave out the model's colour
   * unless the real thing has it: `"a jockey on a bay racehorse"`, not
   * `"the driver of the red car"`. Left out: the script calls it by its
   * picture.
   */
  subject?: string
}

/** A person in the video to recast. */
export interface VideoRemakePersonRole extends VideoRemakeRolePreviewSettings, VideoRemakeRolePrevizSettings {
  kind: "person"
  /** How the person is told apart in the video, e.g. `"the woman that attacks"`.
   *
   * Direct runs only: omit it (or leave it empty) and the role is named by its
   * first picture — matched to the subject in the video it fits best; such a
   * role needs at least one image (else 400 `unnamed_role_needs_picture`). A
   * trend run's roles are always named (400 `role_name_required`).
   */
  name?: string
  /** 0–3 images of ONE person. Empty or `null` keeps the original person. */
  images: string[] | null
  /** Body from the references or the video. Default `"new"`. */
  body?: VideoRemakeTraitSource
  /** Outfit from the references or the video. Default `"new"`. */
  outfit?: VideoRemakeTraitSource
  /** Hairstyle and haircut from the references or the video. Default `"new"`. */
  hair?: VideoRemakeTraitSource
  /**
   * Face: from the picture (`"new"`, the default) or from the video
   * (`"original"`). From the video keeps the person's own face; use it to
   * change only clothes, hair or build. Only where
   * {@link VideoRemakeResource.styleChoice} answers `roleFace` true; elsewhere
   * `"original"` is refused 409 `engine_unsupported`.
   */
  face?: VideoRemakeTraitSource
}

/** The place the video happens in. */
export interface VideoRemakeLocationRole extends VideoRemakeRolePreviewSettings, VideoRemakeRolePrevizSettings {
  kind: "location"
  /** How the place is named. Default `"the setting"`. */
  name?: string
  /** 0–3 images of ONE place. Empty or `null` keeps the original place. */
  images: string[] | null
}

/** An animal in the video to recast. */
export interface VideoRemakePetRole extends VideoRemakeRolePreviewSettings, VideoRemakeRolePrevizSettings {
  kind: "pet"
  /** How the animal is told apart in the video, e.g. `"the dog"`.
   *
   * Direct runs only: omit it (or leave it empty) and the role is named by its
   * first picture — matched to the subject in the video it fits best; such a
   * role needs at least one image (else 400 `unnamed_role_needs_picture`). A
   * trend run's roles are always named (400 `role_name_required`).
   */
  name?: string
  /** 0–3 images of ONE animal. Empty or `null` keeps the original animal. */
  images: string[] | null
  /** Body (shape, size and build) from the references or the video. Default `"new"`. */
  body?: VideoRemakeTraitSource
  /** Coat (fur, colors and markings) from the references or the video. Default `"new"`. */
  coat?: VideoRemakeTraitSource
}

/** An object in the video to recast. */
export interface VideoRemakeProductRole extends VideoRemakeRolePreviewSettings, VideoRemakeRolePrevizSettings {
  kind: "product"
  /** How the object is told apart in the video, e.g. `"the can"`.
   *
   * Direct runs only: omit it (or leave it empty) and the role is named by its
   * first picture — matched to the subject in the video it fits best; such a
   * role needs at least one image (else 400 `unnamed_role_needs_picture`). A
   * trend run's roles are always named (400 `role_name_required`).
   */
  name?: string
  /** 0–3 images of ONE product. Empty or `null` keeps the original object. */
  images: string[] | null
  /** Shape and proportions from the references or the video. Default `"new"`. */
  shape?: VideoRemakeTraitSource
  /** Finish (colors, materials, label and markings) from the references or the video. Default `"new"`. */
  finish?: VideoRemakeTraitSource
}

export type VideoRemakeRole = VideoRemakePersonRole | VideoRemakeLocationRole | VideoRemakePetRole | VideoRemakeProductRole

/**
 * A fixed reference: 1–3 images of ONE thing that no role replaces, and the
 * line that says what it is (`"the glass she drinks from"`). Sent as given,
 * never prepared; its images count toward the 30.
 */
export interface VideoRemakeReference {
  /** 1–3 http(s) image URLs of one thing. */
  images: string[]
  /**
   * What it is, 1–500 characters. `{image}` in the line stands for this
   * reference's first image (`"Use {image} for the sky"`); a line without it
   * gets it appended. A `{role:N}` or a raw `{image:` / `{video:` / `{audio:`
   * token answers 400.
   */
  line: string
}

/**
 * @deprecated part of {@link VideoRemakeFaceMasking}, which is accepted and ignored.
 */
export interface VideoRemakeFaceMaskingZone {
  leftPct?: number
  rightPct?: number
  topPct?: number
  bottomPct?: number
}

/**
 * @deprecated accepted and ignored (no error), so older code keeps working
 * unchanged.
 */
export interface VideoRemakeFaceMasking {
  mode: "off" | "always" | "auto"
  fill?: "blur" | "depth"
  minFaceHeightPct?: number
  maxFaceHeightPct?: number
  zone?: VideoRemakeFaceMaskingZone | null
  blurStrengthPct?: number
  threshold?: number
}

/** The body of `POST /v1/video-remake` and `POST /v1/video-remake/estimate`. */
export interface VideoRemakeParams {
  /**
   * Wave and Prime accept 2–45 seconds inclusive. Other engines normally take 4–30 seconds. Where {@link VideoRemakeStyleChoice.shortClips}
   * is `true`, 2–30 seconds. With a part ({@link portionStart} and
   * {@link portionSec}) or a 4 s `preview`, where
   * {@link VideoRemakeStyleChoice.portion} is `true`, the source may be longer
   * than 30 s, up to 10 minutes. Where {@link VideoRemakeStyleChoice.longClips}
   * answers a length, a whole run on Nodaro Prism with the Precise style may
   * take a source longer than 30 s, up to that length, made in parts (see
   * {@link VideoRemakeLongClips}).
   */
  videoUrl: string
  /**
   * Who and what to swap: at most 15 roles in all, in any mix of person,
   * pet, product and location roles. More than one location role is allowed:
   * each names a different setting of the video, so give each its own `name`
   * (two with the same name, or two left unnamed, are refused with
   * `place_roles_need_names`). A run sends at most 30 images in all: with
   * `prepareReferences` on, a person, pet or product role sends ONE prepared
   * picture whatever the number given; a location role, and every role with
   * it off, sends its pictures as given; each fixed reference's count too. On
   * Nodaro Pulse a run sends at most 10. If a role's picture cannot be
   * prepared, its own pictures are sent instead, and a run that this takes
   * past the engine's limit fails with `too_many_images_prism` (on Nodaro
   * Pulse, `too_many_images`): the run's own fee
   * is refunded, and the pictures already prepared stay charged. A
   * trend's run keeps its trend's own slots. A role with no images
   * is skipped (that subject or place stays as in the video). At least one role
   * with images, a fixed reference, a `prePrompt` or `postPrompt`, or an art
   * style (`direction`, where supported by the engine) is required. With an art
   * style and nothing to swap, a run restyles the whole clip (see `direction`).
   */
  roles: VideoRemakeRole[]
  /**
   * Fixed references (at most 5): things the video should show that no role
   * replaces, each with the line that names it. Their images count toward the
   * 30. A reference alone is enough for a run (no role needs images).
   */
  references?: VideoRemakeReference[]
  /**
   * Your own instructions for the run, read before the rest; at most 4,000
   * characters. Mention a role as `{role:N}`, as in
   * `postPrompt`; the same 400 refusals apply (an N outside 1..`roles.length`,
   * a raw `{image:` / `{video:` / `{audio:` token).
   */
  prePrompt?: string
  /**
   * Extra instructions in your own words, at most 4,000 characters. Mention a
   * role as `{role:N}`, where N is its 1-based position in `roles`
   * (`{role:1}` is `roles[0]`; empty roles count).
   *
   * The route answers 400, before charging, for an N outside 1..`roles.length`,
   * for a raw `{image:` / `{video:` / `{audio:` token in the pre or post prompt
   * or a role's `name`, for a clip outside 4–30 s (2–30 s where
   * {@link VideoRemakeStyleChoice.shortClips} is `true`), and for a preview past the clip's
   * end (`previewStart + 4` > its length).
   */
  postPrompt?: string
  /** `true` runs on 4 seconds of the clip, starting at `previewStart`: a cheap check of the roles and choices. */
  preview?: boolean
  /** Where the preview starts, in seconds. Default 0. */
  previewStart?: number
  /**
   * Run a part of the clip: where it starts, in seconds (at least 0). Send
   * it with {@link portionSec}. The run is an ordinary run of that part (not
   * a preview), priced by its length, and its completed output's
   * `durationSec` is the part's length; the job records both fields in its
   * `input_data`. Only where {@link VideoRemakeStyleChoice.portion} is
   * `true`; elsewhere 400 `portion_unavailable`. Refused, each 400:
   * `portion_incomplete` (one field without the other),
   * `portion_with_preview` (with `preview: true`), `portion_not_for_trends`
   * (a trend run), `portion_out_of_range` (the part does not fit the clip, or
   * its length is outside a run's limits), `source_too_long` (a source over
   * 10 minutes) and `long_source_unpriceable` (a source over 30 s whose
   * length could not be read to price the part).
   */
  portionStart?: number
  /** The part's length in seconds, with {@link portionStart}. */
  portionSec?: number
  /**
   * The engine (see {@link VideoRemakeEngine}), or where it is offered a
   * choice beside it (see {@link VideoRemakeChoiceId}). Omitted uses
   * the configured API default. The job records it in `input_data.engine`, and a
   * completed job's output in its `engine`. The ids an older client sent
   * ({@link VideoRemakeEngineLegacyId}) are still accepted.
   */
  engine?: VideoRemakeEngineChoice | VideoRemakeEngineLegacyId
  /**
   * How the run follows the clip (see {@link VideoRemakeStyle}). If omitted,
   * the engine's deployment default applies (Flex for Prism, Precise for
   * Pulse and Wave unless configured otherwise). The job records it in `input_data.style`.
   */
  style?: VideoRemakeStyle
  /**
   * A direct run on Prism or a supported Wave variant: an art style that restyles the whole
   * video, as a `direction.style` id of the platform's `style` picker catalog
   * (the same ids an image's `direction.style` takes).
   * A Flex run (`style: "motion"`) takes one, and so does a Precise run where
   * {@link VideoRemakeResource.styleChoice} answers `preciseArtStyle` true for the
   * engine. Such a Precise run may be quoted and charged as a Flex run (read
   * the estimate, sent with the same body): its estimate, price and Full
   * Quality are then a Flex run's, while the job records the style sent
   * (`input_data.style` absent, or `"precise"`; such jobs from before the
   * style was kept record `"motion"`), so sending the same body again asks for
   * the same run. Otherwise it is a Precise run, drawn in the art style.
   * Refused with 400 `unknown_art_style` (not in the catalog),
   * `art_style_not_supported` (a saved moodboard, `moodboard:…`) or
   * `art_style_needs_flex` (a trend run, a Flex run where the engine takes
   * none at the moment, or a Precise request on an engine from before Precise
   * runs took one), and on Nodaro Pulse with `art_style_needs_prism`.
   * The art style may change the price; the estimate (sent with the same
   * `direction`) shows it.
   *
   * Style only: with no role with images and no fixed reference, the art style
   * alone is the run's change (a pre or post prompt is still added). It
   * restyles the whole clip, keeping the people, places, motion and sound, and
   * is charged for what it runs (the estimate shows the price and its parts).
   * A black-and-white art style usually comes out monochrome.
   * A preview takes its full run's path. Runs this way only on a Flex run, and
   * only where {@link VideoRemakeResource.styleChoice} answers `styleOnly` true
   * for the engine; elsewhere on Nodaro Prism an art style alone is
   * refused (on a Precise run that stays Precise too, unless
   * {@link VideoRemakeResource.styleChoice} answers `preciseArtStyleAlone` true for
   * the engine, where it is that run's change), and one with a pre or post prompt
   * is accepted as an ordinary art-style run. The job records it in
   * `input_data.direction`.
   *
   * A custom style: `{ customStyle: "<text>" }` in place of `{ style }` gives
   * the style in your own words (see {@link VideoRemakeCustomStyleDirection}),
   * only where {@link VideoRemakeResource.styleChoice} answers `customStyle`
   * true for the engine. It goes wherever a catalog art style goes and counts
   * as the run's change wherever one does. Never both: send one of the two.
   */
  direction?: VideoRemakeArtStyleDirection | VideoRemakeCustomStyleDirection
  /**
   * What the clip is (see {@link VideoRemakeClipKind}). `"previz"` says it is
   * a 3D previz: the clip is then RENDERED into the run's look instead of
   * edited. Only where {@link VideoRemakeResource.styleChoice} answers
   * `previz` true, on an engine its `previzEngines` names, never as a draft; refusals:
   * {@link VideoRemakePrevizRefusalCode}. Left out, or `"footage"`: an
   * ordinary clip, the run as before. The job records it in
   * `input_data.clipKind`.
   */
  clipKind?: VideoRemakeClipKind
  /** A previz run's options (see {@link VideoRemakePrevizOptions}): only with `clipKind: "previz"`. */
  previz?: VideoRemakePrevizOptions
  /**
   * Nodaro Pulse only (Prism ignores it): which end of the clip is cut to
   * whole seconds (see {@link VideoRemakeMotionLength}). Default `"cut-end"`.
   */
  motionLength?: VideoRemakeMotionLength
  /** @deprecated use {@link motionLength} (still accepted). */
  klingLength?: VideoRemakeMotionLength
  /**
   * The size the video is delivered at (see {@link VideoRemakeResolution}).
   * Left out: the configured default, or the engine choice's smallest offered size.
   * The estimate answers the size the run delivers as its `resolution`.
   */
  resolution?: VideoRemakeResolution
  /**
   * `true` makes a draft: a 480p run whose same take Full Quality can finish
   * at 1080p (Nodaro Prism only; leave `resolution` out, or send `"480p"`).
   * Default `false`. `true` with a larger `resolution` answers 400 (draft is
   * 480p only). Nodaro Pulse has no draft: `true` answers 400
   * `draft_unsupported`.
   */
  draft?: boolean
  /**
   * Prepare each person, pet and product role's pictures first (extra credits,
   * shown in `breakdown.references`; about a minute longer; falls back to your
   * own pictures for a role it could not prepare). Default `true`.
   */
  prepareReferences?: boolean
  /**
   * Ignored. Accepted (no error) so older code keeps working.
   * @deprecated leave it out.
   */
  faceMasking?: VideoRemakeFaceMasking
  /**
   * How the delivered size is made (see {@link VideoRemakeQuality}):
   * `"economy"` renders one size below and upscales the result
   * to `resolution`; `"full"` renders at `resolution` itself, with no upscale
   * step, and costs more. Where {@link VideoRemakeStyleChoice.quality} lists
   * the size for the engine choice; anywhere else there is one way to make the
   * size and the request is made that way (never refused for it). Not read on
   * a draft. Omission uses the configured default where the choice exists.
   * Call `estimate()` once per value to price each.
   *
   * `"draft"` is the older value, a 480p draft: use `resolution` + `draft`
   * instead of it.
   */
  quality?: VideoRemakeQuality | "draft"
  /** A generation session to file the result in. */
  sessionId?: string
  /** The client app that sent the run (stored on the job as `input_data.origin`). */
  origin?: string
  /**
   * What the person did about {@link VideoRemakeResource.intent}'s answer, on
   * a run that went ahead anyway (see {@link VideoRemakeRunIntent}). Read on
   * `run()` only; one that is not this shape is dropped, never refused.
   */
  intent?: VideoRemakeRunIntent
  /**
   * On `run()`: the {@link VideoRemakeEstimate.motionRoute} of this
   * request's own estimate, sent back as it was answered. A run whose quote
   * was routed is made that way (and charged that price) only when it carries
   * it: the server checks it was answered for this account, clip, preview
   * window and typed text, within 24 hours. A run without it is never routed
   * and is made the plain way, at the plain price. Never needed on
   * `estimate()`.
   *
   * `false`, on `estimate()` and `run()` alike: never priced or made as a
   * motion change, whatever the typed text asks.
   */
  motionRoute?: false | VideoRemakeMotionRouteDecision
}

/**
 * A routed estimate's motion-route decision ({@link VideoRemakeEstimate.motionRoute}),
 * sent back on the run: `token` is what is read; the rest is as answered.
 */
export interface VideoRemakeMotionRouteDecision {
  routed?: true
  people?: number
  /** Opaque, sealed by the server; send it back unchanged. Absent from a server before it (nothing to send back). */
  token?: string
}

/**
 * The size a Video Remake run is delivered at (`resolution` on `run()` and
 * `estimate()`, on the estimate's answer and on a completed job's output;
 * `"4k"` is lower-case). Each engine choice offers its own, its default first:
 *
 * - Nodaro Prism and Nodaro Pulse: `"720p"` (default), `"1080p"` or `"4k"`;
 * - Nodaro Prism Flash and Nodaro Pulse Flash: `"720p"` (default) or `"1080p"`;
 * - Wave and Prime deliver 480p Full, 720p and 1080p in Economy or Full,
 *   and 4K Economy from 1080p. Only Prime offers native 4K Full.
 *
 * A deployment may offer fewer: {@link VideoRemakeStyleChoice.resolutions}
 * lists what each engine choice offers there, and a size it does not offer is
 * refused 400 `resolution_not_offered`, the thrown `NodaroError`'s
 * `details.offered` naming the sizes it does (the body's `error.offered`). A
 * size offered that a given request cannot have is refused 409
 * `resolution_unavailable` before anything is held. Where `resolutions` is
 * empty, the deployment's engine does not deliver resolutions yet and
 * `resolution` is the size it makes: Nodaro Prism `"480p"` (default),
 * `"720p"` or `"1080p"`, Nodaro Pulse `"720p"` (default) or `"1080p"`, Nodaro
 * Prism Flash `"480p"` (default) or `"720p"`, Nodaro Pulse Flash `"720p"`,
 * Nodaro Wave and Nodaro Wave Prime `"480p"`, `"720p"` or `"1080p"`.
 */
export type VideoRemakeResolution = "480p" | "720p" | "1080p" | "4k"

/**
 * How a Video Remake run's delivered size is made (`quality` on `run()` and
 * `estimate()`, on the estimate's answer and on a completed job's output):
 *
 * - `"economy"` (the default): rendered one size below (the estimate's
 *   `engineResolution`), then upscaled to the size delivered. Faces and motion
 *   can look processed.
 * - `"full"`: rendered at the size delivered. No upscaling. Costs more.
 *
 * The choice exists where {@link VideoRemakeStyleChoice.quality} lists the
 * size for the engine choice, and an estimate's `qualityOffered` says whether
 * a given request has it.
 */
export type VideoRemakeQuality = "full" | "economy"

/** {@link VideoRemakeJobOutput.unchanged}: a result in which nothing changed. */
export interface VideoRemakeUnchanged {
  message: string
}

/**
 * The Video Remake keys of a completed job's output (`GET /v1/jobs/:id`,
 * `output_data`) that a client reads; the output carries others too.
 */
export interface VideoRemakeJobOutput {
  /** The delivered video. */
  videoUrl?: string
  /** The engine the run used, by its public id. */
  engine?: VideoRemakeEngineChoice
  /**
   * The video's length in seconds: on a run of a part
   * ({@link VideoRemakeParams.portionStart}), the part's length; on a clip
   * delivered in part ({@link partial}), the delivered length.
   */
  durationSec?: number
  /**
   * Present only when a clip made in parts ({@link VideoRemakeLongClips})
   * was delivered in part: the video covers the source's first
   * `partial.deliveredSec` seconds, not the whole clip. Absent: the whole
   * clip (or the part asked for).
   */
  partial?: VideoRemakePartial
  /**
   * Present only when the video came back in effect a copy of its clip,
   * although the request asked for a change. Its video (the engine's take,
   * and any upscale) was not charged; a trend run is given back whole, its
   * fee and every step it ran included. `message` is one English sentence to
   * show the person (a direct run gets its own clip back; a trend run keeps
   * its result). Such a draft has no Full
   * Quality (`unchanged_no_full_quality`). Absent: the video changed.
   */
  unchanged?: VideoRemakeUnchanged
  /**
   * The size the video was delivered at (see {@link VideoRemakeResolution}).
   * Rarely smaller than the size asked for, when that size could not be
   * finished: this says the size the video has.
   */
  resolution?: VideoRemakeResolution
  /**
   * How the size was made (see {@link VideoRemakeQuality}). Only on a run
   * whose request named `quality`.
   */
  quality?: VideoRemakeQuality
  /**
   * The video before the upscale step, at the size it was rendered at: only
   * on a run whose request named `quality`, made the `"economy"` way, whose
   * upscale step was applied, and only on its owner's own reads of the job
   * (never on someone else's, a public job's included). Show it beside
   * `videoUrl` ("Before upscale").
   */
  engineVideoUrl?: string
  /** The width of {@link engineVideoUrl}, in pixels. */
  engineWidth?: number
  /** The height of {@link engineVideoUrl}, in pixels. */
  engineHeight?: number
  /** The size {@link engineVideoUrl} was rendered at. */
  engineResolution?: Exclude<VideoRemakeResolution, "4k">
  [key: string]: unknown
}

/** What a run would cost, in credits. */
/**
 * What a run's clip is, as the caller states it (nothing detects it):
 * - `"footage"` (the default): an ordinary filmed or generated clip, edited as
 *   every run was before;
 * - `"previz"`: a 3D previz — simple untextured ("clay") models moved and
 *   filmed as the video to make will be. Its camera, rhythm, blocking and
 *   motion are followed and its look is not: it is rendered into the run's
 *   art style or custom style (`direction`), and with neither into real-world,
 *   live-action footage. Name each role by its model in the clip (its colour,
 *   or its shape and position: `name: "the pink model"`), say in `subject`
 *   what that model becomes (the finished thing, not the model), and give it
 *   the pictures that replace the model.
 */
export type VideoRemakeClipKind = "footage" | "previz"

/** A previz run's options ({@link VideoRemakeParams.previz}). */
export interface VideoRemakePrevizOptions {
  /**
   * `true`: the clip's lighting direction and its lighting changes are
   * followed too. Default `false`: the camera, the rhythm and the motion
   * alone.
   */
  lighting?: boolean
  /**
   * Whose sound the result has: `"clip"` keeps the clip's own sound,
   * `"generated"` has the engine make it (environmental and action sounds, no
   * music). Left out: the clip's sound when it has an audio track, generated
   * when it has none. Only an engine that takes the choice accepts the field;
   * an older one answers 400 `validation_error`.
   */
  sound?: "clip" | "generated"
}

/**
 * The `code` of a refusal that is about a 3D previz clip
 * (`NodaroError.code`), on {@link VideoRemakeResource.run},
 * {@link VideoRemakeResource.estimate} and
 * {@link VideoRemakeResource.fullQuality}. Nothing is charged.
 *
 * - `previz_not_available` (403): a 3D previz clip is not accepted here (see
 *   {@link VideoRemakeStyleChoice.previz}); send an ordinary clip;
 * - `previz_needs_prism` (400): the engine named takes no such clip; name one of
 *   {@link VideoRemakeStyleChoice.previzEngines};
 * - `previz_not_for_trends` (400): never on a trend run;
 * - `previz_no_draft` (400): it has no draft; run it at 480p, 720p or 1080p;
 * - `previz_role_needs_locator` (400): a role with pictures has no `name`;
 *   name each role by its model in the clip (its colour, or its shape and
 *   position);
 * - `previz_needs_clip_kind` (400): `previz` was sent without
 *   `clipKind: "previz"`;
 * - `previz_no_full_quality` (409): a previz run has no Full Quality; run it
 *   again at the resolution you need.
 *
 * Open-ended: a code not listed here may still arrive.
 */
export type VideoRemakePrevizRefusalCode =
  | "previz_not_available"
  | "previz_needs_prism"
  | "previz_not_for_trends"
  | "previz_no_draft"
  | "previz_role_needs_locator"
  | "previz_needs_clip_kind"
  | "previz_no_full_quality"
  | (string & {})

/** A run's art style from the catalog: a `style` picker id (see {@link VideoRemakeParams}'s `direction`). */
export interface VideoRemakeArtStyleDirection {
  style: string
  customStyle?: never
}

/**
 * A run's custom style: the visual style in your own words, in place of a
 * catalog art style. Describe the look only: the medium (drawn, 3D-rendered
 * or filmed), line, colour, lighting and texture; not who or what is in the
 * video. At most 600 characters, never blank. The words are used as written;
 * the run itself works out whether the style is drawn, rendered or filmed, at
 * no extra charge (the estimate is the same as for a catalog art style). The
 * job records the text as sent in `input_data.direction.customStyle`.
 * {@link VideoRemakeResource.describeStyle} writes such a text from an image.
 *
 * On direct Prism and Wave runs (including Prime) where
 * {@link VideoRemakeResource.styleChoice} answers `customStyle` true for the
 * engine. Refusals: {@link VideoRemakeCustomStyleRefusalCode}.
 */
export interface VideoRemakeCustomStyleDirection {
  customStyle: string
  style?: never
}

/**
 * The `code` of a refusal that concerns a custom style (`NodaroError.code`),
 * all before anything is charged.
 *
 * On {@link VideoRemakeResource.run} and {@link VideoRemakeResource.estimate}:
 * - `custom_style_with_art_style` (400): `direction` carries both `style` and
 *   `customStyle`; send one;
 * - `custom_style_empty` (400): the text is blank, or nothing is left of it
 *   once its curly braces are taken out;
 * - `custom_style_too_long` (400): more than 600 characters;
 * - `custom_style_not_available` (403): a custom style is not offered here
 *   (see {@link VideoRemakeStyleChoice.customStyle}); choose a catalog art
 *   style instead;
 * - `raw_reference_token` (400): the text holds `{image:…}`, `{video:…}` or
 *   `{audio:…}`;
 * - `art_style_needs_prism` / `art_style_needs_flex` (400): where a catalog
 *   art style could not go either (Nodaro Pulse, a trend run).
 *
 * On {@link VideoRemakeResource.describeStyle}:
 * - `unauthorized` (401): no authenticated user;
 * - `validation_error` (400), `unsafe_url` (400): the body, or an address that
 *   is not a public http(s) one;
 * - `custom_style_not_available` (403): as above;
 * - `image_unreadable` (400): the image could not be fetched, is larger than
 *   10 MB, or is not a PNG, JPEG, WebP or GIF;
 * - `describe_style_failed` (502): the image could not be described just now;
 *   try again;
 * - `style_not_described` (422): no style could be described from this image;
 *   try another, or write the style yourself;
 * - `rate_limit_exceeded` (429): too many calls in a minute for this account.
 *
 * Open-ended: a code not listed here may still arrive.
 */
export type VideoRemakeCustomStyleRefusalCode =
  | "custom_style_with_art_style"
  | "custom_style_empty"
  | "custom_style_too_long"
  | "custom_style_not_available"
  | "raw_reference_token"
  | "art_style_needs_prism"
  | "art_style_needs_flex"
  | "unauthorized"
  | "validation_error"
  | "unsafe_url"
  | "image_unreadable"
  | "describe_style_failed"
  | "style_not_described"
  | "rate_limit_exceeded"
  | (string & {})

/** What {@link VideoRemakeResource.describeStyle} takes. */
export interface VideoRemakeDescribeStyleParams {
  /** A public http(s) image (PNG, JPEG, WebP or GIF, at most 10 MB) whose visual style is put into words. */
  imageUrl: string
  /** A wish about the style, at most 600 characters ("like this, but darker"). */
  note?: string
}

/** The medium a described style reads as: drawn or painted, computer-rendered or modelled, or filmed. */
export type VideoRemakeStyleMedium = "2d" | "3d" | "photo"

/** The tones a described style reads as. */
export type VideoRemakeStyleTones = "colour" | "black-and-white" | "one-colour"

/** What {@link VideoRemakeResource.describeStyle} answers. */
export interface VideoRemakeDescribedStyle {
  /** The image's visual style in words (never its content), at most 600 characters: ready to edit and send as `direction.customStyle`. */
  text: string
  /** How the description reads, a hint for an interface only: a run works out its style's medium itself, from the words it is sent. */
  medium?: VideoRemakeStyleMedium
  /** As `medium`. */
  tones?: VideoRemakeStyleTones
}

/** What {@link VideoRemakeResource.planRoles} takes. */
export interface VideoRemakePlanRolesParams {
  /**
   * The clip, a public http(s) URL, 4–30 s (2–30 s where
   * {@link VideoRemakeStyleChoice.shortClips} is `true`; up to 10 minutes
   * with a part or a preview where {@link VideoRemakeStyleChoice.portion} is
   * `true`; a whole clip up to {@link VideoRemakeStyleChoice.longClips}'s
   * length on Nodaro Prism, where it answers one).
   */
  videoUrl: string
  /**
   * The request in the person's own words, at most 4000 characters, in any
   * language: who or what each image replaces, and whatever else they want
   * changed. For example `"put the first photo in place of the woman on the
   * left, use the second as the room, and make it rain"`. It may say nothing
   * of an image, be empty or be left out: the images alone are enough, and an
   * image the request does not place is placed by what it shows and what the
   * clip shows (see {@link VideoRemakePlanRolesDecision}).
   */
  prompt?: string
  /** 1–30 public http(s) images (PNG, JPEG, WebP or GIF, at most 10 MB each): the loose reference pictures, in the order the person gave them. */
  images: string[]
  /** The engine the run will use (defaults to the API selection). Nodaro Pulse sends fewer images, so more may come back unresolved. */
  engine?: VideoRemakeEngine | VideoRemakeEngineLegacyId
  /** The roles the caller already has, as a run takes them: never changed or repeated, and counted against the limits. */
  roles?: VideoRemakeRole[]
  /** The fixed references the caller already has, as a run takes them: counted against the limits. */
  references?: VideoRemakeReference[]
  /** `true` when the run will be a 4 s preview: the plan is then made from those 4 s alone. */
  preview?: boolean
  /** Where the preview starts, in seconds (default 0); `previewStart + 4` must fit the clip. */
  previewStart?: number
  /**
   * The part of the clip the run will be made of (see
   * {@link VideoRemakeParams.portionStart}): the plan is then made from that
   * part alone. Send the same part to the estimate and the run. Only where
   * {@link VideoRemakeResource.styleChoice} answers `portion` true.
   */
  portionStart?: number
  /** The part's length in seconds, with {@link portionStart}. */
  portionSec?: number
  /**
   * What the clip is, as the run will state it (see
   * {@link VideoRemakeClipKind}). `"previz"` says it is a 3D previz: the plan
   * is then made for stand-in models, and each planned role comes back as a
   * previz run's role, its `name` the locator of its model in the clip and
   * its `subject` who or what the model becomes (taken from the request where
   * it says so, else from what the role's images show; left out when none
   * could be had). Send the same `clipKind` to {@link VideoRemakeResource.estimate}
   * and {@link VideoRemakeResource.run} with the planned roles. Only where
   * {@link VideoRemakeResource.styleChoice} answers `planRolesPreviz` true:
   * elsewhere leave it out (a server that does not plan such a clip refuses
   * the field, 400 `validation_error`). Refused as a run refuses such a clip
   * (see {@link VideoRemakePlanRolesRefusalCode}). Left out or `"footage"`:
   * an ordinary clip, the plan as before.
   */
  clipKind?: VideoRemakeClipKind
  /**
   * The previz options the run will carry (see
   * {@link VideoRemakePrevizOptions}): only with `clipKind: "previz"`. They
   * are checked as a run's and change nothing of the plan.
   */
  previz?: VideoRemakePrevizOptions
}

/**
 * Why an image became no role and no reference
 * ({@link VideoRemakePlannedRoles.unresolved}):
 * - `ambiguous_subject`: the request could mean several subjects in the video
 *   (`candidates` lists them);
 * - `subject_not_in_clip`: nobody and nothing in the clip matches the request;
 * - `kind_unclear`: the image could be a person, a pet, a product or a
 *   location, and the request does not settle which;
 * - `same_subject_unclear`: several images may or may not be of one subject;
 * - `over_limit`: a run takes fewer roles of that kind, images for one
 *   subject, references or images in all than were asked for;
 * - `not_placed`: the image was left out of the plan, or the request asked
 *   for something its words do not show.
 *
 * Open-ended: a reason not listed here may still arrive.
 */
export type VideoRemakePlanRolesUnresolvedReason =
  | "ambiguous_subject"
  | "subject_not_in_clip"
  | "kind_unclear"
  | "same_subject_unclear"
  | "over_limit"
  | "not_placed"
  | (string & {})

/**
 * How one planned role was decided ({@link VideoRemakePlannedRoles.decisions}):
 * - `role`: the role's position in `roles`, from 0 (`decisions[i].role` is
 *   `i`);
 * - `basis`: `"request"` when the request's own words asked for it
 *   (`evidence`: those words), `"inferred"` when the request said nothing
 *   about its images and they were placed by what they show and what the clip
 *   shows;
 * - `confidence`, for an inferred role: `"clear"` when exactly one subject of
 *   its kind fitted, `"guess"` when it is the best fit among several: show a
 *   guess to the person before running;
 * - `alternatives`: with a guess, the other subjects it could have been, each
 *   named as a role's `name` names one.
 *
 * Open-ended: a value not listed here may still arrive.
 */
export interface VideoRemakePlanRolesDecision {
  role: number
  basis: "request" | "inferred" | (string & {})
  evidence?: string
  confidence?: "clear" | "guess" | (string & {})
  alternatives?: string[]
}

/** Images {@link VideoRemakeResource.planRoles} could not place: ask the person, then set a role for them or plan again with a clearer request. */
export interface VideoRemakePlanRolesUnresolved {
  /** The images, as they were sent. */
  images: string[]
  /** Their positions in the `images` sent, from 0. */
  imageIndexes: number[]
  reason: VideoRemakePlanRolesUnresolvedReason
  /** With `ambiguous_subject`: the subjects of the video it could be, each a short description. */
  candidates?: string[]
}

/**
 * What {@link VideoRemakeResource.planRoles} answers. Every image sent is in
 * exactly one of `roles`, `references` and `unresolved`.
 */
export interface VideoRemakePlannedRoles {
  /** The request, untouched. */
  prompt: string
  /**
   * The NEW roles, each exactly as a run's `roles` takes one (`name` says
   * which subject of the video it replaces; its `images` are addresses that
   * were sent). Add them after the roles you already have. Planned for a 3D
   * previz clip (`clipKind: "previz"`): `name` is the locator of the role's
   * model in the clip and `subject`, where one could be had, who or what the
   * model becomes.
   */
  roles: VideoRemakeRole[]
  /**
   * How each of `roles` was decided, one entry per role in the same order
   * (`decisions[i]` is about `roles[i]`), kept out of the role so that
   * `roles` goes to a run as it is. Optional in the type only for a server
   * from before it: treat every role as said by the request there.
   */
  decisions?: VideoRemakePlanRolesDecision[]
  /** The NEW fixed references, each as a run's `references` takes one. */
  references: VideoRemakeReference[]
  /**
   * What is left of the request once the parts the roles and references now
   * say are taken out: send it as the run's `postPrompt`. Only ever the
   * request's own characters, in order and in its own language; `""` when
   * nothing is left, and the whole request when nothing was planned.
   */
  postPrompt: string
  /** The parts of the request that were taken out, as the request had them. */
  removed: string[]
  /** The images that became no role and no reference, with why. Empty when every image was placed. */
  unresolved: VideoRemakePlanRolesUnresolved[]
}

/**
 * The `code` of a refusal of {@link VideoRemakeResource.planRoles}
 * (`NodaroError.code`). Nothing is ever charged.
 *
 * - `unauthorized` (401): no authenticated user;
 * - `validation_error` (400), `unsafe_url` (400): the body, or an address that
 *   is not a public http(s) one;
 * - `plan_roles_not_available` (403): roles are not planned from the prompt
 *   here (see {@link VideoRemakeStyleChoice.planRoles}); set the roles
 *   yourself;
 * - `model_not_available` / `node_not_available` (403): Video Remake is not
 *   offered to this account;
 * - `video_unreadable` (400): the clip's length could not be read;
 * - `clip_out_of_range` (400): the clip is not 4–30 s long (2–30 s where
 *   {@link VideoRemakeStyleChoice.shortClips} is `true`);
 * - `preview_out_of_range` (400): `previewStart + 4` does not fit the clip;
 * - with a part of the clip, a run's own refusals of one (see
 *   {@link VideoRemakeParams.portionStart}): `portion_unavailable`,
 *   `portion_incomplete`, `portion_with_preview`, `portion_out_of_range`,
 *   `source_too_long` and `long_source_unpriceable` (each 400);
 * - `long_clip_too_long` (400): a whole clip on Nodaro Prism longer than
 *   {@link VideoRemakeStyleChoice.longClips}'s `maxSourceSec`, where it
 *   answers one;
 * - `image_unreadable` (400): an image could not be fetched, is larger than
 *   10 MB, or is not a PNG, JPEG, WebP or GIF (the envelope's `details.index`, read as
 *   `NodaroError.details.details.index`: its position in `images`, from 0);
 * - `plan_roles_failed` (502): the roles could not be planned just now; try
 *   again, or set the roles yourself;
 * - with `clipKind: "previz"`, a run's own refusals of such a clip (see
 *   {@link VideoRemakePrevizRefusalCode}): `previz_not_available` (403),
 *   `previz_needs_prism` (400), `previz_needs_clip_kind` (400: `previz`
 *   without `clipKind: "previz"`), `previz_role_needs_locator` (400: a role
 *   you already have has pictures and no `name`) and `previz_not_for_trends`
 *   (400);
 * - `rate_limit_exceeded` (429): too many calls for this account, in a minute
 *   or in a day (`Retry-After` says how long).
 *
 * A route missing altogether (404, an older server) means the same as
 * `plan_roles_not_available`. Open-ended: a code not listed here may still
 * arrive.
 */
export type VideoRemakePlanRolesRefusalCode =
  | "unauthorized"
  | "validation_error"
  | "unsafe_url"
  | "plan_roles_not_available"
  | "model_not_available"
  | "node_not_available"
  | "video_unreadable"
  | "clip_out_of_range"
  | "preview_out_of_range"
  | "portion_unavailable"
  | "portion_incomplete"
  | "portion_with_preview"
  | "portion_out_of_range"
  | "source_too_long"
  | "long_source_unpriceable"
  | "long_clip_too_long"
  | "image_unreadable"
  | "plan_roles_failed"
  | "previz_not_available"
  | "previz_needs_prism"
  | "previz_needs_clip_kind"
  | "previz_role_needs_locator"
  | "previz_not_for_trends"
  | "rate_limit_exceeded"
  | (string & {})

export interface VideoRemakeEstimate {
  /**
   * The engine the run would use, by its public id (absent from an older
   * server = `"nodaro-prism"`), or the choice it was asked for (a Flash choice,
   * Nodaro Wave Prime). An id an older server answers is read as the public id
   * it names.
   */
  engine?: VideoRemakeEngineChoice
  /**
   * What is held when the run starts. The run is charged what it actually
   * costs, which is expected to be `expectedCredits`.
   */
  totalCredits: number
  /**
   * The charge the run is expected to come to. Never above `totalCredits`
   * (on Nodaro Pulse it equals it: Pulse renders exactly the length
   * asked for, so the hold is what it settles at). Absent from an older
   * server: read `totalCredits` then.
   */
  expectedCredits?: number
  /**
   * The parts of the quote, by name, for display only:
   * - `base`: the run itself (its base fee). An older server
   *   names it `castSwap` instead: read `base`, else `castSwap`;
   * - `references`: preparing the reference pictures (0 when
   *   `prepareReferences` is off or there is nothing to prepare);
   * - `motion`: what the video holds (on Nodaro Pulse, what it costs);
   * - `motionExpected`: what the video is expected to be charged, never above
   *   `motion` (Nodaro Prism);
   * - `privacy`: a part of the run, for display. In both totals when it is
   *   part of every run; in neither when it is the conditional second attempt
   *   (`privacyCredits`).
   * - `prompt`, `referenceAudio`: further parts of the run, each named only
   *   when it applies to the run (absent otherwise).
   *
   * `motion` and `motionExpected` are alternatives, so the parts sum to more
   * than either total: read `totalCredits` and `expectedCredits`, never the
   * sum. Other parts may appear.
   */
  breakdown: {
    base?: number
    /** @deprecated read {@link base} (an older server answered this name for the same part). */
    castSwap?: number
    references: number
    motion?: number
    motionExpected?: number
    privacy?: number
    prompt?: number
    referenceAudio?: number
  } & Record<string, number>
  /**
   * Credits charged only if the run needs a second attempt. In neither
   * `totalCredits` nor `expectedCredits`; `run()` needs credits for both the
   * hold and this (else 402 `insufficient_credits`).
   */
  privacyCredits?: number
  /** @deprecated read {@link privacyCredits} (an older server answered this name). */
  maskingCredits?: number
  /**
   * `true` when the final charge is expected to come out lower than
   * `totalCredits`, at about `expectedCredits` (Nodaro Prism): the hold covers
   * the longest video the run can make. `false` on Nodaro Pulse.
   */
  settlesLower: boolean
  /**
   * Present only while the signed-in account may still take its first
   * Remake on us (it never bought anything and has not used it; see
   * `UserBalance.firstRemakeOffer`). `allowed`: these options are a run the
   * offer covers; `coverCredits`: what the offer would cover of this quote
   * (0 when the balance covers it, or the options are not covered).
   */
  firstRemakeOffer?: FirstRemakeOfferQuote
  /**
   * The size the run would deliver (see {@link VideoRemakeResolution}).
   * Absent from a server whose engine does not answer it.
   */
  resolution?: VideoRemakeResolution
  /**
   * How THIS quote is made (see {@link VideoRemakeQuality}). Only when the
   * request named `quality` (`"full"` or `"economy"`), on a server whose
   * engine takes the choice. It can differ from the value asked for: where
   * the size can be made one way only, it says that way.
   */
  quality?: VideoRemakeQuality
  /**
   * `true` only when both ways exist for this request. `false`: only the
   * way {@link quality} names can be had for it (say so beside the control).
   * Read it on the `"economy"` estimate. Only when the request named
   * `quality`.
   */
  qualityOffered?: boolean
  /**
   * The size the video is rendered at before it is upscaled to `resolution`.
   * Only when {@link quality} is `"economy"`.
   */
  engineResolution?: Exclude<VideoRemakeResolution, "4k">
  /**
   * Why this quote is higher than a plain edit of the same clip. Present only
   * when the run was routed: where the deployment routes such requests, a
   * request with no role whose typed text asks a person in the clip to move,
   * look or feel differently may be made with each person in the clip kept by
   * their own face, which costs more. `people` is how many people that is
   * (1–4). Absent from every other quote, and from a server that does not
   * route runs. Show it beside the price, so the higher figure is explained.
   * The first estimate of a request with no role and typed text usually takes
   * 10–30 seconds while it is read, and stays under a minute, whether or not
   * it ends up routed; asking again for the same request is quicker.
   *
   * `token` is the routing decision itself, sealed: send this `motionRoute`
   * back on `run()` (see {@link VideoRemakeParams.motionRoute}), or the run is
   * made the plain way. A server from before the token answers none, and
   * routes its runs on its own.
   */
  motionRoute?: { routed: true; people: number; token?: string }
}

/** `VideoRemakeEstimate.firstRemakeOffer` / `TrendEstimate.firstRemakeOffer`. */
export interface FirstRemakeOfferQuote {
  /** Whether the offer covers this run: its options are covered, and its `expectedCredits` is below the offer's price limit. */
  allowed: boolean
  /** The credits the offer would cover of this quote; 0 when the balance covers it, or `allowed` is false. */
  coverCredits: number
}

/** Per-call options for {@link VideoRemakeResource.run}. */
export interface VideoRemakeRunOptions {
  /**
   * Sent as the `Idempotency-Key` header, unchanged (the SDK checks nothing;
   * an empty string sends no header, like no key).
   * The server takes 8–200 characters and answers 400 for any other length.
   * Reuse the same value when retrying the same run: within about 10 s the
   * repeat answers 200 `{ jobId, deduped: true }`, later 202 with the first
   * run's `jobId`. Nothing new is started or charged.
   */
  idempotencyKey?: string
}

/**
 * What a Full Quality version would be: `"same-take"` finishes a Nodaro
 * Prism draft's own take at 1080p, and the draft stays. `"new-take"` was a new
 * Nodaro Pulse take at 1080p from a 720p run's inputs; Pulse no longer
 * has Full Quality, so a quote no longer answers it (kept so code that reads
 * it still compiles).
 */
export type VideoRemakeFullQualityKind = "same-take" | "new-take"

/**
 * What a Full Quality version of a run would cost
 * (`POST /v1/video-remake/:jobId/full-quality/estimate`): a Nodaro Prism
 * draft (a 480p run made with `draft: true`).
 */
export interface VideoRemakeFullQualityEstimate {
  /**
   * Which Full Quality this is ({@link VideoRemakeFullQualityKind}), so it can
   * be worded right. Absent from an older server: `"same-take"`.
   */
  kind?: VideoRemakeFullQualityKind
  /** The quote in credits: `breakdown.base` plus the 1080p render (same take) or the new take. */
  totalCredits: number
  /**
   * The parts of the quote, by name, for display only: `base` (the Full
   * Quality run itself; an older server names it
   * `castSwap` instead: read `base`, else `castSwap`), and `motionHd` (a same
   * take: the 1080p render; an older server answers 0 when an earlier try of
   * this draft already finished that render, see {@link renderReused}) or
   * `motion` (a new take).
   */
  breakdown: {
    base?: number
    /** @deprecated read {@link base} (an older server answered this name for the same part). */
    castSwap?: number
    motionHd?: number
    motion?: number
  } & Record<string, number>
  /** ISO time until which the run can be finished at Full Quality (7 days after it completed). */
  availableUntil: string
  /** Whether an earlier try's 1080p render is reused, so only the finishing is charged. Absent from an older server: read `breakdown.motionHd === 0`. */
  renderReused?: boolean
}

/** Options for {@link VideoRemakeResource.fullQuality}. */
export interface VideoRemakeFullQualityParams {
  /** A generation session to file the Full Quality result in. */
  sessionId?: string
}

/** The Full Quality job (`POST /v1/video-remake/:jobId/full-quality`). */
export interface VideoRemakeFullQualityResult {
  jobId: string
  /** `true` when this run's Full Quality was already running or done: that job is answered, nothing new is started or charged. */
  existing?: boolean
}

/**
 * The `code` of a Full Quality refusal (`NodaroError.code`), all before
 * anything is charged:
 * - `unauthorized` (401): no authenticated user;
 * - `not_found` (404): not your job, or not a Video Remake run; also a
 *   `sessionId` you may not use;
 * - `not_completed` (409): the run has not finished;
 * - `not_a_draft` (409): the run is not a Nodaro Prism draft: a plain
 *   run (480p made without `draft: true` included; make a draft with
 *   `draft: true`), or any Nodaro Pulse run (Pulse makes no drafts: run
 *   it again at 1080p);
 * - `draft_expired` (410): more than 7 days after the draft completed, or
 *   the draft can no longer be finished at Full Quality;
 * - `full_quality_pending` (409, `details.retryable: true`): not final — an
 *   earlier try of this run's Full Quality is still in progress, or has not
 *   started yet; try again later. The only refusal that ends on its own;
 * - `full_quality_unavailable` (409): final — nothing kept to re-render, no
 *   readable completion time, or this run cannot be finished at Full Quality; on
 *   the start only, also "failed too many times" (every try failed) or no
 *   try can be started for this run;
 * - `insufficient_credits` (402), or in a workspace `budget_exceeded`,
 *   `member_cap_exceeded` or `user_allowance_exceeded`;
 * - `job_blocked` (422): the request was blocked by the job policy;
 * - `long_clip_no_full_quality` (409): the run was a clip longer than 30 s
 *   made in parts (see {@link VideoRemakeLongClips}), which has no Full
 *   Quality yet; run it again at the resolution you want;
 * - `unchanged_no_full_quality` (409): the draft's video came back unchanged
 *   ({@link VideoRemakeJobOutput.unchanged}), so there is nothing to finish;
 * - `job_read_failed` (503, retryable), `estimate_unavailable` (503, try
 *   again shortly), `host_too_old` (503).
 *
 * Open-ended: a code not listed here may still arrive.
 */
export type VideoRemakeFullQualityRefusalCode =
  | "unauthorized"
  | "not_found"
  | "not_completed"
  | "not_a_draft"
  | "draft_expired"
  | "full_quality_pending"
  | "full_quality_unavailable"
  | "insufficient_credits"
  | "budget_exceeded"
  | "member_cap_exceeded"
  | "user_allowance_exceeded"
  | "job_blocked"
  | "long_clip_no_full_quality"
  | "unchanged_no_full_quality"
  | "job_read_failed"
  | "estimate_unavailable"
  | "host_too_old"
  | (string & {})

/**
 * Who decides a direct run's style on one engine:
 * - `"user"`: the person (the request's `style`, left out = `"precise"`);
 *   show a Style control;
 * - `"precise"`: Nodaro's own apps run Precise on that engine and show no
 *   Style control; it changes no request: a direct run and quote take the
 *   request's `style`, as on `"user"`;
 * - `"flex"`: every direct run and quote of that engine runs Flex (`style: "motion"`) whatever the request's `style` says; show
 *   no Style control.
 *
 * A trend run keeps its own trend's style.
 */
export type VideoRemakeStyleChoiceOption = "user" | "precise" | "flex"

/** One choice beside an engine, as {@link VideoRemakeStyleChoice.choices} lists it. */
export interface VideoRemakeChoiceOption {
  /** Its id: what a run names in `engine`. */
  id: VideoRemakeChoiceId
  /** What it is beside its engine. Call it faster or lower-cost only as its kind says. */
  kind: VideoRemakeChoiceKind
  /** Its name to show. */
  name: string
  /**
   * Whether a run may name it here. One named where it is `false` is refused:
   * 409 `flash_not_offered` for a Flash choice, 503 `engine_unavailable` for
   * any other.
   */
  offered: boolean
  /**
   * The sizes it renders, the default first. Which sizes a run of it is
   * delivered at here is {@link VideoRemakeStyleChoice.resolutions}'s to say.
   */
  resolutions: VideoRemakeResolution[]
  /** The most pictures one run sends, where it takes fewer than its engine. */
  maxImages?: number
  /** The longest output one run renders, whole seconds, where it renders less than its engine. */
  maxSec?: number
}

/** What {@link VideoRemakeResource.styleChoice} answers: every engine's choice, by its public id. */
export interface VideoRemakeStyleChoice {
  /**
   * Each engine offered here, by its public id, and who decides its style.
   * Nodaro Prism and Nodaro Pulse are always answered; Nodaro Wave only where
   * the deployment has switched it on (absent everywhere else, and from an
   * older server). Every other per-engine map here holds only the engines
   * this one lists.
   */
  engines: Record<"nodaro-prism" | "nodaro-pulse", VideoRemakeStyleChoiceOption> & Partial<Record<VideoRemakeEngine, VideoRemakeStyleChoiceOption>>
  /**
   * Per engine offered here, the choices beside it (see
   * {@link VideoRemakeChoiceId}), each with its kind, name, sizes and limits
   * and whether it is offered here: e.g. `{ "nodaro-wave": [{ id:
   * "nodaro-wave-prime", kind: "prime", name: "Nodaro Wave Prime", offered:
   * true, resolutions: ["480p", "720p", "1080p"] }] }`. Show a choice only
   * where it is `offered`, and word it by its `kind`. Absent from an older
   * server: offer the Flash choices {@link flash} answers, and no other.
   */
  choices?: Partial<Record<VideoRemakeEngine, VideoRemakeChoiceOption[]>>
  /**
   * Per engine, whether the engine takes style-only runs: a Flex run
   * (`style: "motion"`) with an art style (`direction`) and nothing to swap
   * (no role with images, no fixed reference). It follows the engine alone, so
   * read it with {@link engines}: an engine answered `"flex"` makes a Precise
   * request Flex too, and one answered `"precise"` changes no request, so a
   * Flex request there runs as on `"user"`. Nodaro Pulse is always
   * `false` (it takes no art style). Absent from an older server, and
   * an engine missing from it: `false`.
   */
  styleOnly?: Partial<Record<VideoRemakeEngine, boolean>>
  /**
   * Per engine, whether a Precise run (no `style`, or `"precise"`) takes an
   * art style (`direction`), as a Flex run does (see {@link VideoRemakeParams}'s
   * `direction`); it is drawn in the art style, and,
   * where {@link VideoRemakeStyleChoice.preciseArtStyleAlone} is not true for the
   * engine, not on its own: a Precise run with nothing else to change is then refused.
   * Nodaro Pulse is always `false` (it takes no art style). Absent from
   * an older server, and an engine missing from it: `false` (offer an art style
   * on Flex runs alone).
   */
  preciseArtStyle?: Partial<Record<VideoRemakeEngine, boolean>>
  /**
   * Per engine, whether an art style (`direction`) alone is a Precise run's
   * change there, so the run needs no role, reference or prompt (see
   * {@link VideoRemakeParams}'s `direction`). It answers
   * `false` until the engine takes such runs. Nodaro Pulse is always
   * `false` (it takes no art style). Absent from an older server, and an engine
   * missing from it: `false`.
   */
  preciseArtStyleAlone?: Partial<Record<VideoRemakeEngine, boolean>>
  /**
   * Per engine, whether a direct run takes a custom style there: the style in
   * your own words (`direction: { customStyle }`, see
   * {@link VideoRemakeCustomStyleDirection}) in place of a catalog art style,
   * and {@link VideoRemakeResource.describeStyle} with it. `true` only where
   * the engine takes one and Nodaro offers it on this deployment. Nodaro
   * Pulse is always `false` (it takes no art style). Absent from an older
   * server, and an engine missing from it: `false` (offer the catalog's art
   * styles alone; a custom style sent anyway is refused).
   */
  customStyle?: Partial<Record<VideoRemakeEngine, boolean>>
  /**
   * Whether roles can be planned from the prompt here
   * ({@link VideoRemakeResource.planRoles}): one answer for the deployment,
   * not per engine. `true` only where the engine plans roles and Nodaro
   * offers it on this deployment. Absent from an older server: `false` (offer
   * the roles to be set by hand; a planning call sent anyway is refused).
   */
  planRoles?: boolean
  /**
   * Whether the roles of a 3D previz clip can be planned here
   * ({@link VideoRemakeResource.planRoles} with `clipKind: "previz"`): one
   * answer for the deployment, not per engine. `true` only where the engine
   * plans such a clip's roles and both `planRoles` and `previz` are `true`.
   * Absent from an older server: `false` (send no `clipKind` to
   * `planRoles()`; one sent anyway is refused 400 `validation_error`).
   */
  planRolesPreviz?: boolean
  /**
   * Whether a run may state that its clip is a 3D previz here
   * (`clipKind: "previz"`, see {@link VideoRemakeClipKind}): one answer for
   * the deployment, not per engine. `true` only where the engine takes such a
   * clip and Nodaro accepts it on this deployment. Absent from an older
   * server: `false` (offer ordinary clips alone; a previz run sent anyway is
   * refused 403 `previz_not_available`).
   */
  previz?: boolean
  /**
   * The engines a 3D previz clip runs on here, of those offered: Nodaro Prism,
   * and Nodaro Wave where it takes one. Absent beside `previz` `true`: Nodaro
   * Prism alone.
   */
  previzEngines?: VideoRemakeEngine[]
  /**
   * Whether a person role may keep its own face from the video here (the Face
   * chip, `face: "original"` on a {@link VideoRemakePersonRole}): one answer
   * for the deployment, not per engine. `true` only where the engine keeps
   * faces. Absent from an older server: `false` (offer no Face choice; a run
   * sent `face: "original"` anyway is refused 409 `engine_unsupported`).
   */
  roleFace?: boolean
  /**
   * Per engine, whether its Flash choice is offered here: Nodaro Prism Flash
   * (`engine: "nodaro-prism-flash"`) beside Nodaro Prism, Nodaro Pulse Flash
   * (`"nodaro-pulse-flash"`) beside Nodaro Pulse (see
   * {@link VideoRemakeFlashEngine}). `true` only where the engine runs it and
   * Nodaro offers it on this deployment; a run naming one anywhere else is
   * refused 409 `flash_not_offered`. Every other map here is read for a Flash
   * choice under its engine. Nodaro Wave has no Flash choice. Absent from an
   * older server, and an engine missing from it: `false` (offer the engines
   * alone).
   */
  flash?: Partial<Record<VideoRemakeEngine, boolean>>
  /**
   * Per engine choice (each engine and each choice beside one), the sizes a run is
   * delivered at here, smallest (the default) first (see
   * {@link VideoRemakeResolution}): e.g. `{ "nodaro-prism": ["720p", "1080p",
   * "4k"], "nodaro-pulse": ["720p", "1080p", "4k"], "nodaro-prism-flash":
   * ["720p", "1080p"], "nodaro-pulse-flash": ["720p", "1080p"] }`. List
   * exactly these. Whether a choice is offered at all is {@link choices}' to
   * say (for a Flash choice, also {@link flash}'s). `{}` where the deployment's engine does not deliver resolutions
   * yet (`resolution` is then the engine's size). Absent from an older
   * server: treat it as `{}`.
   */
  resolutions?: Partial<Record<VideoRemakeEngineChoice, VideoRemakeResolution[]>>
  /** Browser selection where its engine is available. The API and MCP may have different defaults. */
  formStart?: { engine: VideoRemakeEngine; style: VideoRemakeStyle }
  /** Per-engine defaults as displayed in the browser. Send explicit choices to pin API estimates and runs. */
  defaults?: Partial<Record<VideoRemakeEngine, {
    style?: VideoRemakeStyle
    quality?: VideoRemakeQuality
    resolution?: VideoRemakeResolution
  }>>
  /**
   * Per engine choice, the delivered sizes where a run has a Quality choice
   * here ({@link VideoRemakeParams.quality}), smallest first: e.g.
   * `{ "nodaro-prism": ["720p", "1080p"], "nodaro-pulse": ["1080p"] }`. Show
   * the Quality control for exactly these (an estimate's `qualityOffered`
   * then says whether a given request has it). An engine choice left out has
   * none. `{}`, or absent from an older server: no Quality control. `"4k"` is
   * listed only for an engine choice that renders 4K itself here; where
   * {@link resolutions} offers 4K and this does not list it, 4K is rendered
   * at 1080p and upscaled (Full is not available at 4K for that choice).
   */
  quality?: Partial<Record<VideoRemakeEngineChoice, VideoRemakeResolution[]>>
  /**
   * Whether a run, its estimate and {@link VideoRemakeResource.planRoles}
   * take a part of the clip here ({@link VideoRemakeParams.portionStart} and
   * {@link VideoRemakeParams.portionSec}): one answer for the deployment, not
   * per engine, `true` only where the deployment's engine has it switched on.
   * Elsewhere a run or estimate that sends either field is refused 400
   * `portion_unavailable`. Absent from an older server: `false` (offer no
   * part of the clip).
   */
  portion?: boolean
  /**
   * Whether a clip of 2 seconds or more is accepted here (a clip shorter
   * than the engine's shortest output is priced at that shortest length),
   * instead of 4 seconds or more. One
   * answer for the deployment, `true` only where the deployment's engine has
   * it switched on and says so. Absent, or `false`: the clip must be 4–30 s;
   * the estimate stays the authority (a clip outside the range answers
   * `clip_out_of_range`).
   */
  shortClips?: boolean
  /**
   * Whether a whole clip longer than 30 s runs here, made in parts and
   * joined into one result, and up to how long (see
   * {@link VideoRemakeLongClips}): one answer for the deployment, a length
   * only where the deployment's engine has it switched on. `null`, or absent
   * from an older server: no clip over 30 s runs whole.
   */
  longClips?: VideoRemakeLongClips | null
  /**
   * Whether a typed motion change is priced its own way here (see
   * {@link VideoRemakeEstimate.motionRoute}): `{ live: true }` where the
   * deployment routes such requests, `{ live: false }` where it does not.
   * Where it is `live`, the price of a request with no role can turn on its
   * typed text (`prePrompt` / `postPrompt`), so ask for a new estimate when
   * the text changes; where it is not, the text never changes a price and
   * the estimate in hand still holds.
   *
   * Absent means "not said", never `false`: an older server or engine may
   * route such requests without saying so. Treat absent as `live: true`.
   */
  motionRoute?: VideoRemakeMotionRouteLive
  /**
   * The engines and per-run choices Nodaro's own Tools pages list, of those
   * offered here. It never limits a run: every engine in
   * {@link VideoRemakeStyleChoice.engines} can still be named. Absent: Tools
   * lists everything offered.
   */
  toolsShown?: { engines: VideoRemakeEngine[]; choices: VideoRemakeChoiceId[] }
}

/**
 * {@link VideoRemakeStyleChoice.motionRoute}: whether the deployment prices a
 * typed motion change its own way.
 */
export interface VideoRemakeMotionRouteLive {
  /** `true` where such requests are routed and priced by their typed text. */
  live: boolean
}

/**
 * Long clips ({@link VideoRemakeStyleChoice.longClips}): where offered, a
 * whole run (no `preview`, no `portionStart`, not a trend run) on Nodaro
 * Prism, not its Flash choice, with the Precise style may take a source
 * longer than 30 s, up to `maxSourceSec`. It needs no request field: the run
 * is made in parts, which are joined into one result of the source's length.
 * The estimate prices the run that will be made. A whole clip over
 * `maxSourceSec` is refused 400 `long_clip_too_long`; any other engine, style
 * or run keeps the 30 s limit (`clip_out_of_range`). Full Quality is not
 * offered for such a run (409 `long_clip_no_full_quality`).
 *
 * Such a job may complete with only its first parts: see
 * {@link VideoRemakeJobOutput.partial}.
 */
export interface VideoRemakeLongClips {
  /** The longest source clip run in parts, in seconds (more than 30). */
  maxSourceSec: number
}

/** Why a clip made in parts was delivered only up to a part ({@link VideoRemakePartial.reason}). Open-ended. */
export type VideoRemakePartialReason = "part_failed" | "short_take" | "joined_length" | (string & {})

/**
 * A clip made in parts delivered in part ({@link VideoRemakeJobOutput.partial}):
 * a later part failed after its retries (`"part_failed"`), its take came out
 * too short (`"short_take"`) or the joined take did not have the parts'
 * length (`"joined_length"`), and the job completed with the clip from its
 * start up to that part, never with a gap. The undelivered parts' renders are
 * released, not charged; the run's own fee is the whole clip's, as quoted.
 * Nothing retries the rest on its own.
 */
export interface VideoRemakePartial {
  /** The delivered length in seconds (the output's `durationSec`). */
  deliveredSec: number
  /** The source clip's length in seconds. */
  sourceSec: number
  /** The parts delivered, of the parts the clip was planned in. */
  parts: { delivered: number; planned: number }
  reason: VideoRemakePartialReason
  /** One sentence to show the person, in English. */
  message: string
}

/**
 * What {@link VideoRemakeResource.advanced} answers: whether the Video Remake
 * page shows its Advanced options.
 */
export interface VideoRemakeAdvanced {
  /**
   * Whether the Video Remake page shows `prepareReferences` and `prePrompt`
   * under its Advanced options, and `false` where it does not: one answer for
   * the whole page, the same for every engine.
   */
  show: boolean
}

/**
 * One art style of {@link VideoRemakeResource.artStyles}: a style Video
 * Remake's art style picker offers, with its preview.
 */
export interface VideoRemakeArtStyle {
  /** The style's id: what a run takes as `direction.style` (an id of the `style` picker catalog). */
  id: string
  /** The style's name in the language asked for; English where that language does not name it. */
  label: string
  /** A short clip of real footage wiping into the style (an absolute https address). */
  clipUrl: string
  /** A still frame cut from that clip (an absolute https address). */
  stillUrl: string
}

/**
 * A finished run's side by side ({@link VideoRemakeResource.sideBySide}):
 * `ready` with the file's address, or `making` / `waiting` while it is
 * rendered (ask again in a few seconds). `waiting`: another of the account's
 * runs is being rendered first.
 */
export type VideoRemakeSideBySide =
  | {
      status: "ready"
      /** The MP4: the original clip and the remake together, the remake's sound. */
      url: string
      /** A file name to save it under. */
      fileName: string
      width: number
      height: number
      /** `"stack"`: the original above the remake (a wide run); `"side"`: the original on the left (a square or tall one). */
      layout: "stack" | "side"
    }
  | { status: "making" | "waiting" }

/**
 * One preview of {@link VideoRemakeResource.previews}: a before-and-after of
 * what Video Remake does, as Nodaro's pages show it. Every address is an
 * absolute https address; every clip is silent and 16:9.
 */
export interface VideoRemakePreview {
  /** The preview's id, stable across languages. */
  id: string
  /** What it shows Video Remake doing. */
  kind: "restyle" | "motion" | "object" | "background" | "edit"
  /** Its title in the language asked for; English where that language has none. */
  title: string
  /** Its caption in the language asked for; English where that language has none. */
  caption: string
  /** The source clip. */
  sourceUrl: string
  /** The result clip. */
  resultUrl: string
  /** The source wiping into the result. */
  sweepUrl: string
  /** The source above the result, the same frames. */
  stackedUrl: string
  /** A still frame of `sweepUrl`, for showing before (or instead of) the clip. */
  posterUrl: string
  /** The same frame of `stackedUrl`. */
  stackedPosterUrl: string
  /** The page of the Nodaro tools site the preview leads to (a path, e.g. `/video/remake`). */
  href: string
}

/**
 * What a request's words may ask for that Video Remake does not do, as
 * {@link VideoRemakeResource.intent} names it, each with a good place to send
 * the person instead:
 * - `"wants-extend"`: continue the clip past its end;
 * - `"wants-voice-change"`: change the voices of the people in it;
 * - `"wants-dub"`: the speech in another language;
 * - `"wants-recast"`: a different story, or people moving differently than they do in the clip;
 * - `"wants-new-video"`: a new video that is not an edit of this clip;
 * - `"wants-join"`: join or reorder several clips;
 * - `"wants-reframe"`: another shape or aspect ratio;
 * - `"wants-shorter"`: trim or cut the clip.
 */
export type VideoRemakeIntentPopupCode =
  | "wants-extend"
  | "wants-voice-change"
  | "wants-dub"
  | "wants-recast"
  | "wants-new-video"
  | "wants-join"
  | "wants-reframe"
  | "wants-shorter"

/**
 * Further things a request may ask for that Video Remake does not do. Nodaro's
 * own apps show nothing for these and let the run go ahead:
 * - `"wants-lipsync"`: someone saying or singing other words;
 * - `"wants-upscale"`: only a sharper or larger video, nothing else changed;
 * - `"wants-captions"`: subtitles or captions;
 * - `"wants-sound"`: other music, sound effects or sound;
 * - `"wants-speed"`: faster, slower, reversed or looped;
 * - `"wants-watermark-removal"`: a watermark or logo taken off.
 */
export type VideoRemakeIntentReportedCode =
  | "wants-lipsync"
  | "wants-upscale"
  | "wants-captions"
  | "wants-sound"
  | "wants-speed"
  | "wants-watermark-removal"

/**
 * What a request's words ask for that its own setup cannot give (Video Remake
 * does it; the request is short of it). Answered only where the deployment has
 * the cover check switched on, and only when the check found no other code:
 * - `"needs-pictures"`: the words ask to replace more subjects than the request
 *   has pictures for (pictured roles, plus the `loosePictures` the app will have
 *   placed); {@link VideoRemakeIntentCheck.missing} says how many of each kind,
 *   and {@link VideoRemakeIntentCheck.flex} whether the words also ask for the
 *   clip's motion alone on a Precise run. A subject without a picture stays as
 *   the clip shows it, unless the words describe its new look themselves.
 * - `"suggest-flex"`: every subject has a picture, the words ask to use the clip
 *   only for its motion, and the run is Precise: a Flex run (`style: "motion"`)
 *   does that better.
 */
export type VideoRemakeIntentCoverCode = "needs-pictures" | "suggest-flex"

/** Every code {@link VideoRemakeResource.intent} names today. */
export type VideoRemakeIntentCode = VideoRemakeIntentPopupCode | VideoRemakeIntentReportedCode | VideoRemakeIntentCoverCode

/** With `"needs-pictures"`: how many subjects of each kind still need a picture (only the kinds that do). */
export type VideoRemakeIntentMissing = Partial<Record<"person" | "pet" | "product" | "location", number>>

/**
 * The answer of {@link VideoRemakeResource.intent}:
 * - `{ checked: false, fits: true }`: not checked (the check is off on this
 *   deployment, took too long, or there were no words to read). Go ahead.
 * - `{ checked: true, fits: true }`: the words fit what Video Remake does.
 * - `{ checked: true, fits: false, code }`: the words ask for something else;
 *   `code` says what (see {@link VideoRemakeIntentCode}). A code this SDK does
 *   not know may come from a newer server: treat it as a fit.
 */
export interface VideoRemakeIntentCheck {
  checked: boolean
  fits: boolean
  code?: VideoRemakeIntentCode | (string & {})
  /** With `code: "needs-pictures"`: how many subjects of each kind still need a picture. */
  missing?: VideoRemakeIntentMissing
  /** With `code: "needs-pictures"`: the words also ask for the clip's motion alone on a Precise run (Flex fits better). */
  flex?: boolean
}

/**
 * What the person did about the check's answer: `"continued"` = they were
 * shown what the words ask for and went on anyway; `"unserved"` = the check
 * named a code the app shows nothing for, and the run went ahead.
 */
export type VideoRemakeIntentAction = "continued" | "unserved"

/**
 * A run's `intent`: the check's `code` (kebab-case, at most 40 characters)
 * and what the person did about it. Send it only on a run that went ahead
 * after a `fits: false` answer.
 */
export interface VideoRemakeRunIntent {
  code: VideoRemakeIntentCode | (string & {})
  action: VideoRemakeIntentAction
}

/**
 * How long {@link VideoRemakeResource.intent} waits by default: the check is quick (a few seconds at most), and a
 * slower answer is no answer, so a run is never held up by it.
 */
const INTENT_TIMEOUT_MS = 10_000

/**
 * How long {@link VideoRemakeResource.planRoles} waits by default: longer than the server gives the plan and its checks
 * (about three minutes), so a slow plan is answered rather than cut off here.
 */
const PLAN_ROLES_TIMEOUT_MS = 200_000

export class VideoRemakeResource {
  constructor(private client: NodaroClientCore) {}

  /**
   * Start a Video Remake run (`POST /v1/video-remake`, 202 `{ jobId }`). Returns the
   * job to follow. With `options.idempotencyKey` (sent as the
   * `Idempotency-Key` header; 8–200 characters, else 400) a repeat with the
   * same key within about 10 s answers 200 `{ jobId, deduped: true }`, a later
   * one 202 with the first run's `jobId`; nothing new starts.
   */
  run(params: VideoRemakeParams, options?: VideoRemakeRunOptions): Promise<{ jobId: string; deduped?: boolean }> {
    return this.client.request("POST", "/v1/video-remake", {
      body: params,
      ...(options?.idempotencyKey ? { headers: { "Idempotency-Key": options.idempotencyKey } } : {}),
    })
  }

  /**
   * Whether people choose a direct run's style, per engine
   * (`GET /v1/video-remake/style-choice`): `"user"` = show a Style control;
   * `"precise"` = Nodaro's own apps run Precise on that engine and hide the
   * control, while a run's `style` is still taken as sent; `"flex"` = every
   * direct run on the engine is Flex, so a run's `style` is overridden and the
   * control is best hidden. Its
   * `styleOnly` says, per engine, whether a Flex run with an art style and
   * nothing to swap restyles the whole clip there. Where it is not `true`
   * (absent, or an engine missing from it, included) on Nodaro Prism, an
   * art style alone is refused, and one with a pre or post prompt is accepted
   * as an ordinary art-style run. Its `preciseArtStyle` says, per engine, whether a
   * Precise run takes an art style there too, and its `preciseArtStyleAlone`
   * whether that art style alone is the run's change. Its `customStyle` says,
   * per engine, whether a run takes the style in your own words there
   * (`direction: { customStyle }`, and {@link describeStyle}), and its
   * `planRoles` whether roles can be planned from the prompt here
   * ({@link planRoles}), its `planRolesPreviz` whether a 3D previz clip's
   * roles can be planned too, and its `previz` whether a run may state a 3D previz
   * clip here (`clipKind: "previz"`), and its `roleFace` whether a person role
   * may keep its own face here (`face: "original"`), its `resolutions` the
   * sizes each engine choice delivers, its `portion` whether a run takes a part
   * of the clip (`portionStart`, `portionSec`) and its `shortClips` whether a
   * clip of 2 s or more is accepted.
   * Public (no sign-in needed); the answer may be up to a minute old.
   */
  styleChoice(): Promise<VideoRemakeStyleChoice> {
    return this.client.request("GET", "/v1/video-remake/style-choice")
  }

  /**
   * Whether the Video Remake page shows its Advanced options
   * (`GET /v1/video-remake/advanced`): `show` is `true` where the page offers
   * `prepareReferences` and `prePrompt`, and `false` where it does not. One answer for the whole page, whatever the engine, so an app built
   * on the SDK can show or hide the same options. It describes the page only:
   * {@link run} and {@link estimate} take both fields as sent, whatever it
   * answers.
   * Public (no sign-in needed); the answer may be up to a minute old.
   */
  advanced(): Promise<VideoRemakeAdvanced> {
    return this.client.request("GET", "/v1/video-remake/advanced")
  }

  /**
   * Put an image's visual style into words
   * (`POST /v1/video-remake/describe-style`): `text` describes how the image
   * is made and how it looks (the medium, line, colour, lighting and
   * texture), never who or what it shows, ready to show, edit and send as a
   * run's `direction: { customStyle: text }`. With `note`, a wish about the
   * style is folded in ("like this, but darker"). Free: it starts no job and
   * charges nothing, and nothing of the image is kept. Needs a signed-in
   * account, and is limited to 10 calls a minute per account. Only where
   * {@link styleChoice} answers `customStyle` true (403
   * `custom_style_not_available` elsewhere). Refusals:
   * {@link VideoRemakeCustomStyleRefusalCode}.
   */
  describeStyle(params: VideoRemakeDescribeStyleParams): Promise<VideoRemakeDescribedStyle> {
    const body = { imageUrl: params.imageUrl, ...(params.note !== undefined ? { note: params.note } : {}) }
    return this.client.request("POST", "/v1/video-remake/describe-style", { body })
  }

  /**
   * Plan a run's roles from a request in the person's own words
   * (`POST /v1/video-remake/plan-roles`): given the clip, the request and the
   * loose reference images, it answers which subject of the video each image
   * replaces, as ordinary `roles` and fixed `references`, with the rest of the
   * request as `postPrompt`. Nothing runs: send the answer to
   * {@link estimate} and {@link run} as any roles (after the roles you
   * already have), and show it to the person first — `unresolved` lists the
   * images it could not place, with why. An image the request does not mention
   * is placed from the image and the video, and a role picked as the best fit
   * among several is marked a guess (`decisions`): tell the person which.
   *
   * Free: it starts no job and charges nothing, and nothing of the clip or
   * the images is kept. Needs a signed-in account, and is limited to 6 calls a
   * minute and 60 a day per account. Only where {@link styleChoice} answers
   * `planRoles` true (403 `plan_roles_not_available` elsewhere). For a 3D
   * previz clip send `clipKind: "previz"` (where {@link styleChoice} answers
   * `planRolesPreviz` true): each role then comes back with its model's
   * locator as `name` and what it becomes as `subject`. Refusals:
   * {@link VideoRemakePlanRolesRefusalCode}.
   *
   * The plan and its checks can take up to about three minutes, so this call
   * waits 200 s whatever the client's
   * `timeoutMs`; pass `options.timeoutMs` to wait another time, and
   * `options.signal` to cancel.
   */
  planRoles(params: VideoRemakePlanRolesParams, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<VideoRemakePlannedRoles> {
    const body = {
      videoUrl: params.videoUrl,
      ...(params.prompt !== undefined ? { prompt: params.prompt } : {}),
      images: params.images,
      ...(params.engine !== undefined ? { engine: params.engine } : {}),
      ...(params.roles !== undefined ? { roles: params.roles } : {}),
      ...(params.references !== undefined ? { references: params.references } : {}),
      ...(params.preview !== undefined ? { preview: params.preview } : {}),
      ...(params.previewStart !== undefined ? { previewStart: params.previewStart } : {}),
      ...(params.portionStart !== undefined ? { portionStart: params.portionStart } : {}),
      ...(params.portionSec !== undefined ? { portionSec: params.portionSec } : {}),
      ...(params.clipKind !== undefined ? { clipKind: params.clipKind } : {}),
      ...(params.previz !== undefined ? { previz: params.previz } : {}),
    }
    return this.client.request("POST", "/v1/video-remake/plan-roles", {
      body,
      timeoutMs: options.timeoutMs ?? PLAN_ROLES_TIMEOUT_MS,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    })
  }

  /**
   * The art styles Video Remake's art style picker offers
   * (`GET /v1/video-remake/art-styles`), in the picker's order: each with its
   * `id` (a run's `direction.style`), its name in `locale` (a Nodaro language
   * id such as `"he"`, `"ja"`, `"ko"` or `"pt-BR"`; English when left out,
   * for a language Nodaro does not have, and for a style the language does
   * not name) and its preview, a clip and a still cut from it. The list is
   * empty where there is nothing to offer: a deployment that does not show
   * Nodaro's previews, or one without Video Remake or its art styles. It
   * lists what the picker shows; whether a run takes an art style on an
   * engine is {@link styleChoice}'s to say.
   * Public (no sign-in needed); the answer may be up to five minutes old.
   */
  async artStyles(params: { locale?: string } = {}): Promise<VideoRemakeArtStyle[]> {
    const query: Record<string, string> = {}
    if (params.locale) query.locale = params.locale
    const res = await this.client.request<{ data: VideoRemakeArtStyle[] }>("GET", "/v1/video-remake/art-styles", { query })
    return res.data
  }

  /**
   * Video Remake's before-and-after previews (`GET /v1/video-remake/previews`),
   * in the order Nodaro's pages show them: each with its clips, two stills cut
   * from them, its title and caption in `locale` (a Nodaro language id such as
   * `"he"`, `"ja"`, `"ko"` or `"pt-BR"`; English when left out, for a language
   * Nodaro does not have, and where the language has no copy for a preview)
   * and the tools-site page it leads to. The list is empty where there is
   * nothing to show: a deployment that does not show Nodaro's previews, or one
   * without Video Remake.
   * Public (no sign-in needed); the answer may be up to five minutes old.
   */
  async previews(params: { locale?: string } = {}): Promise<VideoRemakePreview[]> {
    const query: Record<string, string> = {}
    if (params.locale) query.locale = params.locale
    const res = await this.client.request<{ data: VideoRemakePreview[] }>("GET", "/v1/video-remake/previews", { query })
    return res.data
  }

  /**
   * Check, before a run, whether the words a person typed (`prePrompt`,
   * `postPrompt`, a custom style) ask for something Video Remake does
   * (`POST /v1/video-remake/intent`). Takes the same body as {@link estimate}
   * and {@link run}; answers {@link VideoRemakeIntentCheck}. Free: no job, no
   * credits, nothing kept. It never refuses a run: when it answers
   * `fits: false` you may show the person what the `code` says and let them
   * go on, then send `intent: { code, action: "continued" }` on the run.
   *
   * Treat `checked: false`, an error, a timeout and an unknown `code` as
   * "go ahead". Only where the deployment has the check switched on (it
   * answers `checked: false` elsewhere). Signed in; 12 calls a minute per
   * account (429 `rate_limit_exceeded`, with `Retry-After`). Waits 10 s by
   * default; pass `options.timeoutMs` for another wait and `options.signal`
   * to cancel. `loosePictures`: how many loose pictures the app will have
   * planned into roles before the run (the cover check counts them as covering
   * subjects; `"needs-pictures"`).
   */
  intent(params: VideoRemakeParams & { loosePictures?: number }, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<VideoRemakeIntentCheck> {
    return this.client.request("POST", "/v1/video-remake/intent", {
      body: params,
      timeoutMs: options.timeoutMs ?? INTENT_TIMEOUT_MS,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    })
  }

  /**
   * Quote a run before starting it (`POST /v1/video-remake/estimate`); spends
   * nothing. The first estimate of a request with no role and typed text
   * usually takes 10–30 seconds and stays under a minute (see
   * {@link VideoRemakeEstimate.motionRoute}): a client with its own timeout
   * below 60 seconds should allow about a minute for it.
   */
  async estimate(params: VideoRemakeParams): Promise<VideoRemakeEstimate> {
    const quote = await this.client.request<VideoRemakeEstimate>("POST", "/v1/video-remake/estimate", { body: params })
    // A choice (a Flash choice, Nodaro Wave Prime) is answered as it is (never read as its engine).
    if (videoRemakeChoiceFrom(quote?.engine)) return quote
    // An older server names the engine by an earlier id: answered as the public id it names.
    const engine = nodaroMotionEngineFrom(quote?.engine)
    return engine && engine !== quote.engine ? { ...quote, engine } : quote
  }

  /**
   * Quote finishing a run at Full Quality (`POST
   * /v1/video-remake/:jobId/full-quality/estimate`); spends nothing. `jobId` is a
   * finished Nodaro Prism DRAFT run (a Video Remake or trend run made
   * with `draft: true`), whose same take Full Quality finishes at 1080p. The
   * quote does not look for a Full Quality already running: when one is,
   * {@link fullQuality} answers it (`existing: true`) and charges nothing.
   * Refusals: {@link VideoRemakeFullQualityRefusalCode}.
   */
  fullQualityEstimate(jobId: string): Promise<VideoRemakeFullQualityEstimate> {
    return this.client.request("POST", `/v1/video-remake/${encodeURIComponent(jobId)}/full-quality/estimate`, { body: {} })
  }

  /**
   * Finish a run at Full Quality (`POST /v1/video-remake/:jobId/full-quality`):
   * at 1080p, with the clip's audio, as a new job linked to the run — a
   * Nodaro Prism draft's own take re-rendered. SPENDS CREDITS: quote it first with
   * {@link fullQualityEstimate}. Answers 202 `{ jobId }`, or 200
   * `{ jobId, existing: true }` when this run's Full Quality is already
   * running or done (one per run; a failed one may be asked again). Follow
   * the job with `client.jobs.get(jobId)`. No `Idempotency-Key` is taken: the
   * server keys the job by the draft. The new job keeps the draft's origin.
   * Refusals: {@link VideoRemakeFullQualityRefusalCode}.
   */
  fullQuality(jobId: string, params: VideoRemakeFullQualityParams = {}): Promise<VideoRemakeFullQualityResult> {
    const body = params.sessionId !== undefined ? { sessionId: params.sessionId } : {}
    return this.client.request("POST", `/v1/video-remake/${encodeURIComponent(jobId)}/full-quality`, { body })
  }

  /**
   * A finished run's original clip and its result in one video (`POST
   * /v1/video-remake/:jobId/side-by-side`): the exact stretch of the clip the
   * run was made from beside the result, the result's sound, small
   * "Original" / "Remake" labels; stacked for a wide run, side by side for a
   * square or tall one. Each half is the result's size, up to a 1080p
   * picture's pixels (a larger result, such as a 4K one, is scaled down to
   * that, its shape kept; `width` / `height` are the file's). Free. The first call starts the render and answers
   * `making` (or `waiting`); call again every few seconds until it answers
   * `ready` with the file's address. A run whose file is made answers `ready`
   * at once. Your own runs only; a developer app's token needs `jobs:read`
   * and a `:write` or `:execute` scope (403 `insufficient_scope`). Refusals: 409 `side_by_side_unavailable`
   * (`reason`: `not_video_remake`, `not_finished`, `trend_run`, `no_clip`);
   * 500 `side_by_side_failed` (ask again later).
   */
  async sideBySide(jobId: string): Promise<VideoRemakeSideBySide> {
    const res = await this.client.request<{ data: VideoRemakeSideBySide }>("POST", `/v1/video-remake/${encodeURIComponent(jobId)}/side-by-side`, { body: {} })
    return res.data
  }
}

// ---------------------------------------------------------------------------
// The names this resource had before (`client.castSwap`, `CastSwap*`): the
// same resource and the same types, kept so code written against them still
// builds.
// ---------------------------------------------------------------------------

/** @deprecated use {@link VideoRemakeResource} (`client.videoRemake`). */
export const CastSwapResource = VideoRemakeResource
/** @deprecated use {@link VideoRemakeResource} (`client.videoRemake`). */
export type CastSwapResource = VideoRemakeResource
/** @deprecated use {@link VideoRemakeEngine}. */
export type CastSwapEngine = VideoRemakeEngine
/** @deprecated use {@link VideoRemakeEngine}. */
export type CastSwapEngineLegacyId = VideoRemakeEngineLegacyId
/** @deprecated use {@link VideoRemakeStyle}. */
export type CastSwapStyle = VideoRemakeStyle
/** @deprecated use {@link VideoRemakeMotionLength}. */
export type CastSwapMotionLength = VideoRemakeMotionLength
/** @deprecated use {@link VideoRemakeMotionLength}. */
export type CastSwapKlingLength = VideoRemakeMotionLength
/** @deprecated use {@link VideoRemakeTraitSource}. */
export type CastSwapTraitSource = VideoRemakeTraitSource
/** @deprecated use {@link VideoRemakeRolePreviewSettings}. */
export type CastSwapRolePreviewSettings = VideoRemakeRolePreviewSettings
/** @deprecated use {@link VideoRemakePersonRole}. */
export type CastSwapPersonRole = VideoRemakePersonRole
/** @deprecated use {@link VideoRemakeLocationRole}. */
export type CastSwapLocationRole = VideoRemakeLocationRole
/** @deprecated use {@link VideoRemakePetRole}. */
export type CastSwapPetRole = VideoRemakePetRole
/** @deprecated use {@link VideoRemakeProductRole}. */
export type CastSwapProductRole = VideoRemakeProductRole
/** @deprecated use {@link VideoRemakeRole}. */
export type CastSwapRole = VideoRemakeRole
/** @deprecated use {@link VideoRemakeReference}. */
export type CastSwapReference = VideoRemakeReference
/** @deprecated use {@link VideoRemakeFaceMaskingZone}. */
export type CastSwapFaceMaskingZone = VideoRemakeFaceMaskingZone
/** @deprecated use {@link VideoRemakeFaceMasking}. */
export type CastSwapFaceMasking = VideoRemakeFaceMasking
/** @deprecated use {@link VideoRemakeParams}. */
export type CastSwapParams = VideoRemakeParams
/** @deprecated use {@link VideoRemakeEstimate}. */
export type CastSwapEstimate = VideoRemakeEstimate
/** @deprecated use {@link VideoRemakeRunOptions}. */
export type CastSwapRunOptions = VideoRemakeRunOptions
/** @deprecated use {@link VideoRemakeFullQualityKind}. */
export type CastSwapFullQualityKind = VideoRemakeFullQualityKind
/** @deprecated use {@link VideoRemakeFullQualityEstimate}. */
export type CastSwapFullQualityEstimate = VideoRemakeFullQualityEstimate
/** @deprecated use {@link VideoRemakeFullQualityParams}. */
export type CastSwapFullQualityParams = VideoRemakeFullQualityParams
/** @deprecated use {@link VideoRemakeFullQualityResult}. */
export type CastSwapFullQualityResult = VideoRemakeFullQualityResult
/** @deprecated use {@link VideoRemakeFullQualityRefusalCode}. */
export type CastSwapFullQualityRefusalCode = VideoRemakeFullQualityRefusalCode
/** @deprecated use {@link VideoRemakeStyleChoiceOption}. */
export type CastSwapStyleChoiceOption = VideoRemakeStyleChoiceOption
/** @deprecated use {@link VideoRemakeStyleChoice}. */
export type CastSwapStyleChoice = VideoRemakeStyleChoice

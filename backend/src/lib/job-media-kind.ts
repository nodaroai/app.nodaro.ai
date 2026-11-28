// @registry-enumerates the media-kind sets carry every node unit whose contract.producer is image, video or audio
import { IMAGE_JOB_TYPES, VIDEO_JOB_TYPES, AUDIO_JOB_TYPES } from "./job-finalize.js"
import { UNIT_NODE_DESCRIPTORS } from "./unit-descriptors.js"
import { composeSet, unitProducers } from "./unit-compose.js"

/**
 * What medium a job made, from its `job_type` alone: the one classifier the
 * admin review queue and the admin's per-user dashboard both read.
 *
 * Legacy job types ∪ every node unit whose `contract.producer` is that medium
 * (lib/unit-compose.ts unitProducers). A unit's job runs under its OWN type —
 * the video worker stamps `job_type` with it at pickup — and that type is in
 * none of the finalize arrays, so without the units an image unit's job would
 * classify as "other". A "dynamic" producer decides its medium at run time and
 * stays "other" here.
 *
 * Derived, never stored: `lib/job-finalize.ts` already owns this
 * classification and `job-finalize-types.test.ts` asserts the three arrays are
 * pairwise disjoint, so a new generation type classifies the day it is added
 * there; a node unit classifies by its manifest's producer the day it lands.
 */

export type MediaKind = "image" | "video" | "audio" | "other"

export const MEDIA_KINDS: readonly MediaKind[] = ["image", "video", "audio", "other"]

const IMAGE = composeSet("job-media-kind IMAGE", new Set<string>(IMAGE_JOB_TYPES), unitProducers(UNIT_NODE_DESCRIPTORS, "image"))
const VIDEO = composeSet("job-media-kind VIDEO", new Set<string>(VIDEO_JOB_TYPES), unitProducers(UNIT_NODE_DESCRIPTORS, "video"))
const AUDIO = composeSet("job-media-kind AUDIO", new Set<string>(AUDIO_JOB_TYPES), unitProducers(UNIT_NODE_DESCRIPTORS, "audio"))

export function mediaKindFor(jobType: string | null | undefined): MediaKind {
  if (!jobType) return "other"
  if (IMAGE.has(jobType)) return "image"
  if (VIDEO.has(jobType)) return "video"
  if (AUDIO.has(jobType)) return "audio"
  return "other"
}

const SETS: Readonly<Record<Exclude<MediaKind, "other">, ReadonlySet<string>>> = { image: IMAGE, video: VIDEO, audio: AUDIO }

/** Every job type of a medium: what a query filters on to find, say, an account's first video. */
export function jobTypesOfKind(kind: Exclude<MediaKind, "other">): readonly string[] {
  return [...SETS[kind]]
}

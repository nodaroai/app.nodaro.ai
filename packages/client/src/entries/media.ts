/**
 * `@nodaro/sdk/media` — the `media` resource and its types.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export { MediaResource } from "../resources/media.js"

export type { VideoMetadata, DownloadVideoProgress, MediaProcessInput, MediaProcessResult, MediaDiscardResult, SplitMediaInput, SplitMediaByDurationInput, SplitMediaByShotsInput, SplitMediaShot, SplitMediaOutput, ShotCutsInput, ShotCutsShot, ShotCutsResult, ShotCutsOutput, SplitIntoLayersInput, SplitIntoLayersSize, SplitIntoLayersModel, SplitIntoLayersResolution, SplitIntoLayersLayerCount, SplitIntoLayersOutput, SplitLayer, SplitLayerBox, SplitLayerFit, MergeLayersInput, MergeLayersEdit, MergeLayersOutput, SegmentObjectsInput, SegmentObjectsPlacement, SegmentObjectsResolution, SegmentObjectsOutput, MediaRunOptions, MediaJobStarted, ReplaceAudioInput, ReplaceAudioOutput, ReplaceAudioRunStep, OverlayPlacement, AddCaptionsInput, CaptionLookInput, CaptionSegmentInput, CaptionEntry } from "../resources/media.js"

// The engine union `media.addCaptions({ transcribeProvider })` takes — re-exported so a
// consumer can name it without depending on @nodaro/shared directly. (`TranscribeLane`,
// every lane the platform runs, stays exported for existing importers.)
export type { CaptionTranscribeLane, TranscribeLane } from "@nodaro/shared/models"

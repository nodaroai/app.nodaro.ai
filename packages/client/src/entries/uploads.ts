/**
 * `@nodaro/sdk/uploads` — the `uploads` resource and its types.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export { UploadsResource, UPLOAD_MAX_BYTES } from "../resources/uploads.js"
export { webStorageResume } from "../upload-resume.js"
export type { UploadResumeStore } from "../upload-resume.js"

export type {
  UploadResult,
  UploadJsonResult,
  ImportUrlResult,
  UploadLargeOptions,
  UploadOptions,
  UploadByKeyOptions,
  UploadProgress,
  UploadLimits,
  UploadKindLimits,
  LargeUploadLimits,
  UploadLimitsOptions,
  UploadTypeResolution,
} from "../resources/uploads.js"

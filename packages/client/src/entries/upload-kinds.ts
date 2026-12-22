/**
 * `@nodaro/sdk/upload-kinds` — the kind a file is uploaded as, read the way
 * the server reads it (`uploadKindOf`, with the limits' `typeResolution` when
 * given), so an app decides a file's route by the same rule as `uploads.upload`.
 *
 * One of the package's subpath entries (see `src/index.ts`). The root
 * re-exports every entry, so each name here is also importable from
 * `@nodaro/sdk`.
 */
export { uploadKindOf } from "../upload-kinds.js"
export type { KindTypes, TypeTables, UploadKindRead } from "../upload-kinds.js"

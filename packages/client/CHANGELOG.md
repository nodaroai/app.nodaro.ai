# @nodaro/sdk

## 2.105.0

### Minor Changes

- 078ca6a: Instagram auto-replies can answer on the Facebook Page linked to an account: rules take a `channel` (`"instagram"` or `"facebook"`), accounts list their linked `facebookPage`, sends say which channel they went out on, the status says whether the Page connect is offered (`pagesAvailable`), and `facebookPageConnectUrl()` returns the address that connects the Page.
- 8dabbcf: `client.jobs.updateLayerEdit` takes an optional `ifUpdatedAt` (the `updatedAt` of the edit as you last read it): a change made from an edit that has changed since, in another tab or on another device, is refused with the 409 `conflict` and writes nothing. The conflict error's `details.current` is the edit as it is now.

  A layer of a saved edit (`createLayerEdit`, `updateLayerEdit`, `LayerEdit`) and of a Merge Layers edit (`media.mergeLayers`) can carry `part`: the part of the layer's own file that its `box` holds, 0–1000 of that file. The box is then the box of the object seen, not of the whole file, and `rotation` turns the object about its own centre.

### Patch Changes

- Updated dependencies [74d829f]
  - @nodaro/shared@3.99.1

## 2.104.0

### Minor Changes

- 4308d77: `client.deleteMyAccount({ confirm: "DELETE" })` deletes the signed-in user's account and everything in it, for good (`POST /v1/me/account/erase`). A signed-in browser session only: an API key or app token gets `UnauthorizedError`. Resolves with `{ status }`; a second call answers `already_erased`.
- 0e2e7fa: A scheduled post can add its own first comment on X and LinkedIn (`firstComment`, `firstCommentDelayMinutes`), say who can reply on X (`replySettings`) and show a link card on LinkedIn (`linkUrl`). TikTok settings take a video's cover (`coverMs`) and a picture post's `title` and `description`.
- dca951d: `client.instagramAutoreply` (also `@nodaro/sdk/instagram-autoreply`): manage Instagram auto-replies on an Instagram account connected with Instagram login (no Facebook Page needed). Keyword rules answer a comment with one private message and an optional public reply, or answer a direct message within 24 hours of the person's last message. Methods: `status()`, `accounts()`, `resubscribe(connectionId)`, `listRules()`, `createRule()`, `updateRule()`, `deleteRule()`, `testRule()` (a dry run that sends nothing), `listSends()` (the activity log) and `stats()`. While the feature is not turned on for you, each method rejects with a 404 (`feature_disabled`).
- 0e2e7fa: Instagram shared posts. `collaborators` on a scheduled post: up to 3 usernames invited to share it. `client.social.collabInvites()`, `answerCollabInvite()` and `setCollabAutoAccept()` read and answer the invitations an account received.
- 93aa248: Saved edits of a Split into Layers job. `client.jobs.listLayerEdits`, `createLayerEdit`, `updateLayerEdit` and `deleteLayerEdit` keep named edits of a completed split in the account: which layers are drawn, bottom to top, each one's box and rotation, whether the background is shown and which split's background it is. An edit may draw layers from several of your splits of the same picture. New types: `LayerEdit`, `LayerEditLayer`, `LayerEditLayerInput`, `LayerEditBox`, `CreateLayerEditParams`, `UpdateLayerEditParams`.

  `client.media.mergeLayers` runs Merge Layers (`POST /v1/merge-layers`): a base picture and its layers drawn into one. Its `edit` composes the picture by hand: the layers to draw, bottom to top, each with an optional `box` and `rotation`, and `backgroundHidden` for a PNG with no base. New types: `MergeLayersInput`, `MergeLayersEdit`, `MergeLayersOutput`.

- 0e2e7fa: `paidPromotion` on a scheduled post: discloses a paid promotion on YouTube and X.
- 0e2e7fa: Recommended posting times. `client.social.recommendedTime()` answers a time for an account's next post by its audience's clock, with the best time on each other day of the week, and `audienceCountries()` lists the countries and, in the US, Canada, Australia and Brazil, the states. A scheduled post keeps how its time was chosen (`timeChoice`, `audienceCountry`).
- f861a18: `UploadResult` gains the optional `storedImage` (`{ url, width, height }`): for an image stored by a direct upload, the stored file's own pixel size, with EXIF orientation applied, and the address it describes. It is absent for a video or audio file, an image whose size could not be read and a large upload sent straight to storage. An answer that returns an earlier upload (a retry with the same key, `byKey`) carries what the first answer carried.
- 0e2e7fa: `thumbnailUrl` on a scheduled post: the picture YouTube shows for the video. A scheduled YouTube post now takes a video of up to 5 GB.

### Patch Changes

- 8951cd4: A film has lip sync only when its settings ask for it, because each spoken line is charged. `PipelineConfigSchema` reads a `config` without `lipsync_enabled` as `false` (was `true`): to have a film's lines lip-synced, start it with `config: { lipsync_enabled: true }`. A line longer than its shot keeps all its words: the shot's clip is repeated to the end of the line, and the shot becomes as long as the line (not on a self-hosted install whose storage the providers cannot reach, where the line is heard up to the end of the clip). New exports from `@nodaro/shared/pipeline`: `PIPELINE_LIP_SYNC_DEFAULT` and `filmLipSyncEnabled`, which reads the choice from a film's settings. New from `@nodaro/shared/credits`: `filmLipSyncLineCost` (for a spoken line of a film on a video model: the price id its lip sync is held under, that id's listed price, which is the most the line is charged, the longest line in seconds that price is for, and which of the film's lines are lip-synced), `FILM_LIP_SYNC_PROVIDER` (`latentsync`, the Lip Sync model films use), the type `FilmLipSyncLineCost`, and a last argument of `estimateFilmCredits`, `{ lipSync: true }`, that counts one lip-synced line in every shot. In the SDK, the description of `pipelines.create` says that lip sync is off unless asked for.
- b843f55: `PublishedApp.perItemCredits` and `maxPerItemCredits` also say what one more line of a text input costs when that text fills a list and every line is a run of its own. They were 0 for such an app before. An app published earlier shows them once its listing is recalculated or it is published again.
- Updated dependencies [d6ddc8f]
- Updated dependencies [8951cd4]
- Updated dependencies [4ac6df9]
- Updated dependencies [dfb6b5f]
- Updated dependencies [dfb6b5f]
- Updated dependencies [dfb6b5f]
- Updated dependencies [57bf987]
- Updated dependencies [ab934d5]
- Updated dependencies [82e9206]
- Updated dependencies [2bdc787]
- Updated dependencies [f861a18]
- Updated dependencies [9ee6c41]
  - @nodaro/shared@3.99.0
  - @nodaro/prompts@1.69.0

## 2.103.0

### Minor Changes

- 2928aa7: `client.library.list({ uploadSource: "generated" | "uploaded" })` lists only the files a model made, or only the rest (uploads and imports), over your whole library and with every other filter. A server older than this ignores it.

## 2.102.0

### Minor Changes

- 42149ef: A GLB 3D model result says whether a viewer may open it: `Model3dJobOutput` gains `modelPreviewable` (present for a `glb` only: `true` when the stored file is a self-contained glTF 2.0 binary that names no file outside itself, needs no decoder and is within the preview's limits), `model3dOutputOf` answers it as `previewable`, and a Library file of a `glb` carries `metadata.modelPreviewable`.
- e0331b0: A Nano Banana 3 layer of a split says where its element belongs: `SplitLayer` gains `fit` (`SplitLayerFit`, a new exported type), written for a model that returns every layer as a whole transparent canvas, where the element can come back enlarged and moved. `placed` says whether the element was found in the picture that was split, `confidence` is 0 to 1, `source` / `sourceNormalized` are the element's bounds in the layer's own file and `box` / `boxNormalized` where they belong in the picture; a layer that was not placed carries `reason`. Merge Layers draws a placed layer by its fit. Seedream 5.5 layers are unchanged.

### Patch Changes

- Updated dependencies [d145f13]
- Updated dependencies [e16b3ee]
- Updated dependencies [42149ef]
- Updated dependencies [79792a8]
  - @nodaro/shared@3.98.0

## 2.101.0

### Minor Changes

- 7ec8565: 3D model results: `Model3dJobOutput` and `Model3dFormat` (`@nodaro/sdk/jobs`) type the `output_data` of a job that made a 3D model file, a node's `OutputType` gains `"model3d"`, and `LibraryAsset.type` and the `type` filter of `client.library.list` gain `"model3d"`. A favorite generation's `mediaType` gains `"model3d"`, with its download as `url`.
- aff254c: `sessions.list({ q })` finds sessions by title: only those whose title contains `q`, in any letter case, over all of your sessions and with the other filters. An untitled session never matches. A blank `q` is not sent, and a server older than this ignores it and lists as before.

### Patch Changes

- 7ec8565: `ImageToImageParams.referenceImageUrls` names Ideogram 4.6 Dev's limit: 4 reference images beside the source (5 in all). The `defaultResolution` note on a listed model names its `2K`.
- 68f8ed0: Split into Layers: a layer's `name` and `description` are delivered in English where they could be translated (the model's own words otherwise). `SplitLayer` gains the optional `nameOriginal` and `descriptionOriginal`, the model's own words, present only where one was translated.
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
  - @nodaro/shared@3.97.0
  - @nodaro/prompts@1.68.0

## 2.100.0

### Minor Changes

- a01c8c8: `uploads.uploadLarge` asks a large upload's complete again when the server answers `503 large_upload_busy` with a `Retry-After` (another upload sent with the same `Idempotency-Key` still holds the file's place), within the same answer allowance as `409 upload_completing`, and never aborts the upload. The answer is the new `LargeUploadBusyError`, carrying `retryAfterSec`; it is still a `NodaroError` with the same status and code.
- 62dd569: `client.library.list({ madeIn: "flow" | "studio" })` lists only the files made in a project of that app.
- 0575985: Every `POST` goes out with an `Idempotency-Key` of its own, so a request that reaches the server twice on its way (a dropped connection, a proxy that sends it again) starts, and is charged as, one job: the second copy is answered with the first one's job (`deduped: true`). Two calls, however alike, are still two jobs, and a key you give always wins. A call that answers with its result (a text, an analysis, a published post) resolves to that result on a repeat too: the SDK reads it from the first copy's job. An error of any call sent with a key now carries it (`idempotencyKeyOf(err)`), so after a timeout or a dropped connection you can send the same call again without starting a second job. When the server answers that another copy of the same call is still being taken in (`409 batch_in_progress`, `503 dedup_race_winner_unresolvable`), the SDK waits and asks again within the call's time limit.

  No key is added on a few routes, mainly those that do not read one yet: the SDK reference lists them under "Idempotency keys". From a page on another origin, and before the first call that makes several jobs at once, the client first reads `GET /v1/uploads/limits` once, to leave the key out where the server is too old for it.

- 928889d: Records that show a video now name its kept original, as a job's output does with `originalVideoUrl`: `TrendRun.originalVideoUrl` (`trends.runs`, `trends.getRun`), `LibraryAsset.originalVideoUrl` (`library.list`) and `ClipPackClip.originalVideoUrl` (`@nodaro/shared/edl`: each row of a run's `output_data.clips` on `jobs.get`). A row of `output_data.formats` (`{ format, url }`, which has no exported type) carries the same optional field. The field is present only for the owner of the job that made the video, when that job keeps an untouched original (an HDR, 10-bit or HEVC result) that is not restricted: download it, keep playing the record's own address. Absent otherwise (a shared library item another person made, a share link's result), and from an older server.
- 84378d7: `SegmentObjectsOutput.objectsReturned`: how many cutouts the model returned for a Segment Objects job, any past the cutouts the run was held for included. The cutouts are filed under their object names only when it equals the number of names. Absent on a job that finished before it was recorded.
- 3e46b88: `client.social` and `nodaro social`: your connected social accounts, and saving, scheduling, changing and canceling posts.

### Patch Changes

- 4066422: Document that a Video Remake of a 3D previs clip with no pictures and no engine named runs on Nodaro Wave where offered.
- 813cdd3: `ModelSummary` types two fields `GET /v1/models` now lists on a video model: `referenceRunDurationSec` (the one length a run that carries reference pictures renders at, whatever `duration` it names: `8` on `veo3_lite`) and `referenceRunIgnoresLoneEndFrame` (`true` when an end frame sent beside reference pictures with no start frame is not used). Both are absent on every other model and on an older server.
- 85c069e: The run and quote types say how a retired video model is reported: `RunNodeAdjustment` (`field: "provider"`, `from` the id sent, `to` the id that runs and is priced), `RunNodeWarning` (`model_retired` on `generate-video`) and `QuoteAdjustment` (`model_retired`, listed first). No field changes.
- 85c069e: A retired VEO Extend tier now says that it ran as VEO Extend's one tier. `retiredVeoExtendTierNotice(model)` returns, for a VEO Extend `model` naming a retired tier (`fast` or `quality`, in any letter case, trimmed, as `readVeoExtendTier` reads it), a `RetiredModelNotice` with `field: "model"`, the value as named (`from`), `lite` (`to`), the names `VEO Extend Fast` / `VEO Extend Quality` (`fromLabel`) and `VEO Extend` (`toLabel`), and the sentence, e.g. "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price." Lite, no tier or any other value gives `undefined`. `retiredVeoExtendTierOf(model)` reads the retired tier (`"fast"`, `"quality"` or `undefined`); `RETIRED_VEO_EXTEND_TIER_LABELS` holds the two names. `MODEL_INPUT_ADJUSTMENT_FIELDS` (and so `ModelInputAdjustmentField`, `RetiredChoiceField` and the SDK's `RunNodeAdjustment`) gains `"model"`: an `extend-video` run on VEO Extend naming a retired tier is answered with `{ field: "model", from, to: "lite", reason }` in `adjustments`, and its quote with `model_retired`. Nothing changes which tier runs or what it costs.
- e42bc24: `POST /v1/social/scheduled-posts/batch` is listed among the requests that do not read an idempotency key.
- 8585051: `webStorageResume` names each stored item by its prefix and a SHA-256 hex of the file's id, so the browser storage holds only the upload's retry key: no file name, size or content digest. Where the runtime has no `crypto.subtle` it keeps nothing. Calls for the same file run in the order they are made. When the store is made it removes the items under its prefix (one of at least 4 characters) that are named by a raw file id.
- Updated dependencies [9461ab0]
- Updated dependencies [cc7ff93]
- Updated dependencies [7d5568c]
- Updated dependencies [3e7ff0b]
- Updated dependencies [61cf58f]
- Updated dependencies [cf7b08c]
- Updated dependencies [e8cd0b6]
- Updated dependencies [29889ea]
- Updated dependencies [1ef7170]
- Updated dependencies [631bd49]
- Updated dependencies [e8cd0b6]
- Updated dependencies [e8cd0b6]
- Updated dependencies [29889ea]
- Updated dependencies [e8cd0b6]
- Updated dependencies [4e31150]
- Updated dependencies [8ca2bbe]
- Updated dependencies [4e31150]
- Updated dependencies [9461ab0]
- Updated dependencies [928889d]
- Updated dependencies [813cdd3]
- Updated dependencies [d47a952]
- Updated dependencies [85c069e]
- Updated dependencies [85c069e]
- Updated dependencies [9461ab0]
- Updated dependencies [631bd49]
- Updated dependencies [e0fa2f5]
- Updated dependencies [d47a952]
- Updated dependencies [813e007]
- Updated dependencies [7ac3b3b]
- Updated dependencies [1651e4c]
- Updated dependencies [84378d7]
- Updated dependencies [e42bc24]
- Updated dependencies [d947adb]
- Updated dependencies [631bd49]
- Updated dependencies [8b8a383]
- Updated dependencies [383009b]
- Updated dependencies [631bd49]
- Updated dependencies [d7be962]
- Updated dependencies [249ec95]
- Updated dependencies [63d756b]
  - @nodaro/shared@3.96.0
  - @nodaro/prompts@1.67.1

## 2.99.0

### Minor Changes

- 92db967: Video Analysis prompts written with `references` now use named tokens and return `references` beside `clips`: a name and a complete description for each `@token`, one per look, linked by `base` (`VideoAnalysisPromptReference`). `analyzeVideo` accepts `stateLooks`, and the CLI's `video-analysis analyze` gains `--looks` and `--state-looks`.
- dea8f67: `VideoRemakeStyleChoice` gains the optional `previzEngines`: the engines a 3D previz clip (`clipKind: "previz"`) runs on, Nodaro Prism and, where it takes one, Nodaro Wave. Absent, it is Nodaro Prism alone.
- f24f739: `VideoRemakeStyleChoice` gains the optional `toolsShown`: the Video Remake engines and choices Nodaro's own Tools pages list. It never limits a run: every engine in `engines` stays available to the API. `FirstRemakeOfferState` now also names Nodaro Wave, which the free first Remake covers for a 4-second preview.
- 0d37c78: `SurfaceAvailability.models` gains the optional `seedanceDraftFinish4kMaxSec`: the longest Seedance 2.5 draft, in whole seconds, that a deployment finishes at 4K where its drafts are made on a route that finishes only shorter ones at 4K. A draft is counted in the seconds its finish is billed for (the length of its take less 0.25 s, rounded up, at most the length it was made at, from 4 to 30). Do not offer 4K for a `seedance-2-5-hd` finish of a longer draft the route made (a draft the default provider made is finished at any length): such a finish is refused with `route_cannot_take_request` (reason `choice_not_offered`), and the refusal carries the same length as `maxDraftSec`. The field is absent where there is no such limit.

### Patch Changes

- d3c782b: Nano Banana 3 reads one video as a reference for an image. A new catalog field, `videoReference`, declares it (Nano Banana 3: one MP4, MOV or WebM file, up to 100 MB and 10 minutes, never beside its own mask), and `maskedEdit` gains `noVideo`. New helpers: `imageVideoReferenceOf`, `imageVideoReferenceModels`, `imageVideoReferenceLimit`, `IMAGE_VIDEO_REFERENCE_MAX` and `imageVideoReferenceProblem`, the one rule that says why a run cannot use its video (a model that takes none, more than one, beside a mask, a video site's page, a file that is not such a video). `REFERENCE_HANDLE_MAP` routes the new `videoReference` handle into `referenceVideoUrls`, `IMAGE_VIDEO_REFERENCE_NODE_TYPES` names the nodes that take it, and `getEffectiveProviders` is exported. The SDK adds `referenceVideoUrls` to `GenerateImageParams` and `ImageToImageParams`, `videoReference` to `ModelSummary`, and gives `POST /v1/generate-image` the slow-route time limit, as the route now reads the video before it answers.
- Updated dependencies [d3c782b]
  - @nodaro/shared@3.95.0

## 2.98.0

### Minor Changes

- bbf3c80: `SurfaceAvailability.models` gains the optional `seedanceDraftFinish4k`. It is `false` where a Seedance 2.5 draft made on the deployment cannot be finished at 4K, because its drafts are made on a route that finishes them at 1080p only: do not offer 4K for a `seedance-2-5-hd` finish then, as such a finish is refused with `route_cannot_take_request` (reason `choice_not_offered`). It is absent everywhere else, where the 4K finish is offered.
- 73c334a: Segment Objects: cut named or marked objects out of one picture, one transparent PNG per object. Adds `client.media.segmentObjects` (and `nodes.quote("segment-objects", …)`), the `nodaro media segment-objects` command, and the node's output contract rows (its first cutout and its list of cutouts).
- 381b47a: List video history by mode and read separate Video and Remake counts and covers for shared sessions.

### Patch Changes

- 5ceb905: Nano Banana 3 takes an inpainting mask on its edits: `nano-banana-3` joins `I2I_MASK_SUPPORT` and lists the `mask` feature in its catalog entry. A new catalog field, `maskedEdit`, declares what a model takes beside its own mask (Nano Banana 3: the `auto` ratio, no background setting, at most 13 input images), and `normalizeModelInput` applies it when `context.masked` is set. `requestImageLimit` takes `{ masked }` and returns the lower limit for such a model. The SDK's `ImageToImageParams.maskUrl` documentation names Nano Banana 3 and its rules. Until now a `maskUrl` sent with `nano-banana-3` on an edit was ignored: a saved node or API call that already sends one now runs as a masked edit (the ratio follows the picture, the background setting is not applied, 13 images at most).
- Updated dependencies [1a2883a]
- Updated dependencies [5ceb905]
- Updated dependencies [73c334a]
  - @nodaro/shared@3.94.0

## 2.97.0

### Minor Changes

- 5e6b342: Offer Lite and Smart for video analysis and document how to turn selected shots into timed prompts.
- 7905eee: `client.billing.plans()` may carry `tax` (`{ label, percent }`): the sales tax a deployment adds to its prices at checkout. Absent where none is added.
- 52c457a: `GenerateImageParams.outputFormat` and `ImageToImageParams.outputFormat` take `ImageOutputFormatRequest`, which adds `"auto"` (Nano Banana 3's default: the model picks the file). `EditImageParams` documents `nano-banana-3-upscale`, whose `targetResolution` (2K by default, 4K or 8K) is its target size and its price.

  `SplitIntoLayersInput` gains Nano Banana 3's layer controls: `numLayers` (`SplitIntoLayersLayerCount`: 3 to 6 with the background, or `"auto"`) and `layerPrompts` (3 to 6 descriptions, the background's first). A run is held for `numLayers`, else the number of `layerPrompts`, else 10 images, and charged for the images it returns.

- 321261c: Big video and audio uploads can go straight to storage, resume after an interruption, and are never thrown away once they are being completed.

  - **`uploads.upload` uses the large-upload lane only when the deployment says so.** When `GET /v1/uploads/limits` sends `large.thresholdBytes` (a deployment turns it on with `LARGE_UPLOAD_AUTO`), a video or audio file over it, or over its kind's direct limit, is sent straight to storage in parts, as `uploadLarge` does. Without it, `upload` behaves exactly as before: a file over its direct limit throws `FileTooLargeError`, and only an explicit `uploadLarge` call sends one through the lane. When the lane was chosen by the threshold for a file `POST /v1/upload` also takes, and the server turns out not to offer the lane (404, or `409 large_upload_unavailable`), the file goes through `POST /v1/upload` instead: nothing had been sent.
  - **New errors `upload` can throw** when it takes the lane: `LargeUploadUnavailableError` (the lane is not offered and the file is over its direct limit), `MediaTooLongError` (longer than `large.maxDurationSeconds`, refused once it arrived), `IdempotencyKeyReusedError` (the key was used for another file) and `UploadInProgressError` (another call with the key is still starting or completing it, past the answer allowance), besides the `NodaroError` codes `upload_part_failed` and `upload_completing`.
  - **The parts' origin.** On the lane, the file's parts go from the browser to the storage host, not to the API. `client.uploads.limits()` now answers it as `large.uploadOrigin` (scheme and host only): a page with a Content Security Policy must allow it in `connect-src`, and the media bucket must allow `PUT` from the page's origin (CORS).
  - **Resume.** The lane's start carries the call's `Idempotency-Key`. Calling again with the same key and file sends only the parts storage does not hold yet, and returns the stored file once it is complete. A part that keeps failing (tried three times, after 1 s and then 4 s) leaves the upload open only when it can be resumed: you passed `idempotencyKey`, or a `resume` store. Otherwise it is aborted, as before. An open upload holds one of the account's 12 open-upload places until it completes, is aborted or expires (7 hours).
  - **After a page reload.** The new opt-in `resume` option (`upload` and `uploadLarge`) takes a store, `{ load(id), save(id, key), clear(id) }`, and `webStorageResume(sessionStorage)` makes one. The SDK keeps the upload's key there under the file's name, size, last-modified time and a SHA-256 of its first and last 64 KiB (where the runtime has `crypto.subtle`; elsewhere the file is not resumed), and clears it when the upload succeeds, is refused, or is cancelled while parts were going up. A store call that does not answer within 2 seconds is passed over, and so is a file whose id takes longer than that to make; an upload whose key the store does not hold (saved by this call, or loaded from it) is aborted when interrupted, as without a store. Only the key is written, never a token, a signed address or a credential. Prefer `sessionStorage`: two tabs sharing a `localStorage` would share a file's key. Without `resume` the SDK writes to no storage.
  - **Never aborted after `complete` is sent.** A lost answer to `complete`, or `409 upload_completing`, is asked again until `uploadAnswerTimeoutMs` has passed since the first such answer. The call then throws the last error, with the key, and the parts stay stored (`byKey` finds the file).
  - **Cancel.** Aborting the call's `signal` while parts are being sent aborts the upload on the server (best-effort, at most 10 s) and clears the saved key. After `complete` was sent nothing is aborted and the saved key is kept. While the start is on its way, the saved key is kept too (the server may have opened the upload under it); without a store, such an upload is left to expire.
  - `onProgress` counts parts storage already held as sent from the start, never goes down across tries, and parts are sliced from the file as they go (at most `concurrency` held at once; a `concurrency` that is not a finite number means 3).

- c79ac39: `uploads.limits()` reads what the deployment's uploads take (`GET /v1/uploads/limits`): per kind of file, the largest one `POST /v1/upload` takes and its types, how the server reads a file's type, and the large-upload lane's state and limits. The answer is kept for as long as the server allows, per client and the clients `withWorkspace` makes from it; concurrent calls share one request; a failed read (an error, no answer within 10 seconds or the client's `timeoutMs` if shorter) is kept for 30 seconds.

  New `FileTooLargeError extends StorageExceededError` (`reason` always `"file_too_large"`, with `limitBytes`, `sizeBytes` and `details: { limitBytes, sizeBytes, kind }`). It is thrown for a file over its kind's limit before a byte is sent, for the server's refusal of an upload as too large, and for any `413` with the code `file_too_large`. `StorageExceededError` takes two more optional constructor arguments, `sizeBytes` and `details`.

  `uploads.uploadLarge()` now chooses the lane by the deployment's limits: a file at or under its kind's direct limit goes through `POST /v1/upload`; a video or audio file over it goes through the large-upload lane when it is open (so an audio file over the direct limit now takes the lane too); anything else over its limit is refused before a byte is sent. Without the limits it keeps the 500 MB dividing line. `UPLOAD_MAX_BYTES` is deprecated (still exported, and still that fallback). A file's length is still checked only by the server, after a large-lane transfer has finished.

  Behaviour changes to check when you upgrade:

  - `uploads.upload()` and `uploads.uploadLarge()` now make one `GET /v1/uploads/limits` through the client's `fetch` before the file goes out (in a browser, `upload()` used to make no `fetch` call). Tests that count `fetch` calls, or stub only the upload's address, must allow it; a `404` answer means "no limits".
  - A file too large is now `FileTooLargeError` (a `StorageExceededError`, status 413) where it used to be a `400` `NodaroError` with `code: "validation_error"`, and in `uploadLarge()` where it used to be `LargeUploadUnavailableError`.
  - Code that treats every `StorageExceededError` as "storage is full" must check `reason`, or `FileTooLargeError`, first.
  - Kept limits are read again once before they refuse a file, and a file whose kind could only be read with the SDK's built-in copy of the server's type tables (a server that does not send its own) is never refused before sending: the server decides.

- 9555167: Uploads carry a retry key, and an upload whose answer is lost is recovered without storing the file twice.

  - **New request header on uploads.** `uploads.upload` (and `uploads.uploadLarge` when it sends the file through `POST /v1/upload`) now sends an `Idempotency-Key` header with every upload: a random key per call, or yours with the new `idempotencyKey` option (8–200 characters of letters, digits, `_`, `.`, `:` and `-`; a malformed key is a `TypeError` before anything is sent). The large-upload lane takes no key. A server that does not know the header ignores it. On a page whose API is on another origin, a key the SDK makes is sent only when the deployment's upload limits were read for that upload (a server too old to answer them may not allow the header across origins); without them the upload goes as before, with no key.
  - **An extra GET only after a lost answer.** When an upload ends without an answer the SDK can read (a network failure or reset connection, the upload's own timer, a `408`/`5xx` without a specific error code), the SDK asks `GET /v1/uploads/by-key/:key` through the client's `fetch` instead of sending the file again: the stored file is returned as the upload's result (the ask carries the size of the file sent, `?sentBytes=`, so a key that carried a different file never returns that one: the call throws `IdempotencyKeyReusedError` instead; a server older than that check ignores the size); while the first upload is still running it waits the server's `Retry-After` and asks again, for at most 2 minutes; when nothing is stored (or the server has no such route) the upload's own failure is thrown as before. The file is never sent again by itself. An upload answered `409 upload_in_progress` does not send its body again: it waits for the first upload's file the same way. An upload that gets its answer makes no extra request. Tests that answer every `fetch` with a success, or count `fetch` calls after a failed upload, must answer that address (a `404` keeps the old outcome).
  - **The key on the error.** Every error an upload throws once its request was made carries the key as `idempotencyKey` (not enumerable, so it stays out of logs), and the new `idempotencyKeyOf(err)` reads it from any error, a network `TypeError` included: pass it back as `idempotencyKey` to retry the same file. Your own `signal`'s abort reason is never changed.
  - **New `uploads.byKey(key, { signal, sentBytes })`**: what became of an upload sent with a key: its `UploadResult`, or `null` when nothing is stored under it (also on a server without the route); with `sentBytes`, `IdempotencyKeyReusedError` when the stored file was sent with another size. One key must only ever carry one file.
  - **Timing.** When the stall limit or the answer allowance cuts an upload, the call may take up to 2 more minutes to settle while the SDK asks what became of the file (your `signal` still stops it at once).
  - **New error types.** `UploadInProgressError` (`409 upload_in_progress`, with `retryAfterSec`) and `IdempotencyKeyReusedError` (`idempotency_key_reused`: the key was used for a different file or request; send it with a new key). The second is now thrown for that code at `409` and `422` on every route that sends it, and both stay `NodaroError` with the same `code`, `status` and `message` as before.

- 175c218: An upload is no longer cut by a time limit counted from the start of the request. Before, every request had the client's `timeoutMs` (60 s by default) from its start, so `uploads.upload(file)` without `onProgress` failed for any file that could not go up within a minute on the caller's connection, on any device.

  Now a request that carries a file (`uploads.upload`, `uploads.uploadLarge`, `uploads.uploadJson` and every other multipart call) is cut only when its bytes stop moving for the new client option `uploadStallTimeoutMs` (default 60 s), and once the last byte is sent the server has the new `uploadAnswerTimeoutMs` (default 5 minutes) to answer, since a large video may be remuxed, converted and thumbnailed first.

  - In a browser (wherever `XMLHttpRequest` exists) every such upload goes out with `XMLHttpRequest`, with or without `onProgress`, so its bytes can be counted. **Visible change:** a custom `fetch` given to `createClient` (a wrapper for auth, retries or telemetry, or a test stub) is no longer called for a file upload without `onProgress` in a browser, as it already was not for one with `onProgress`. `uploadJson` stays on such a `fetch` (a wrapper may rewrite the JSON it sends), under the total limit below. Tests that run under jsdom or happy-dom (which have `XMLHttpRequest`) and stub `fetch` for an upload need to stub `XMLHttpRequest` instead.
  - Outside a browser the body is sent as a counted stream where the runtime's own `fetch` takes one (Node 18 and later; its `Content-Length` set), and otherwise whole (Deno and Bun today, and through a `fetch` given to the client), under the total limit below. The caller's `signal` cancels in every case.
  - A body the SDK cannot count (a runtime whose `fetch` takes no stream body, a custom `fetch` outside a browser, `uploadJson` through a custom `fetch` in a browser, a runtime whose XHR reports no progress at all) is held to one total limit derived from the answer allowance: `uploadAnswerTimeoutMs` plus the body's size at 16 KB/s (30 minutes for the body when its size cannot be told). Where XHR reports every byte of a known size, the answer allowance runs even if the upload's `load` event never fires.
  - A streamed body follows redirects as `fetch` does for a whole body: `307`/`308` send the same body again to the new address, `303` (and `301`/`302` to a `POST`) go on as a `GET`, at most 20 hops, and `Authorization` is dropped on another origin. Only a runtime refusing a stream body falls back to sending it whole; a network failure is never sent twice.
  - On the large-upload lane each part follows the same rule (a part that stalls is cut and tried again), `start` is an ordinary request and `complete` waits `uploadAnswerTimeoutMs`.
  - A client created with an explicit `timeoutMs` keeps its old meaning for uploads (a limit from the start, restarted by each progress event for a call with `onProgress` in a browser), even when the value equals the old default (`timeoutMs: 60_000`). If your client has a custom `fetch`, move what it did for an upload (re-reading storage or credits, refreshing a library cache, logging or tracing) to after `upload()` resolves. `withWorkspace` carries it only when it was set.

  `SunoRequests` (the request map of the Suno node types, used by `nodes.run` and `nodes.runAndWait`) is now exported from `@nodaro/sdk` and `@nodaro/sdk/nodes`.

- 8a6eb13: Uploads refused by the server's upload memory budget now throw their own errors: `UploadsBusyError` (503 `uploads_busy`) and `TooManyUploadsInProgressError` (429 `too_many_uploads_in_progress`, still a `RateLimitedError`) are retryable and carry the answer's `Retry-After` as `retryAfterSec`; `UploadTooLargeForServerError` (413 `upload_exceeds_server_budget`) is a file too large for the server, no longer reported as a `StorageExceededError`. `throwFromResponse` takes the response's headers as an optional third argument.
- fc182dc: `uploadKindOf` is exported from the new subpath `@nodaro/sdk/upload-kinds` (and the root): the kind a file is uploaded as, read the way `uploads.upload` reads it (with the limits' `typeResolution` when given), so an app can decide a file's route by the same rule.
- 0069982: Expose Wave, Wave Prime and Flash choices in TrendEngine so clients can identify the selected model on trend pages, estimates and runs.

### Patch Changes

- 424c4cf: `dynamicRange` on Generate Video and Text to Video also applies to HappyWan Prime (`happywan-prime`): `"hdr"` renders HDR (HEVC 10-bit, BT.2020, PQ) at `4k` only, priced as an add-on on the output seconds; at any other size it is refused with a `400` before anything is charged.
- 191ecd1: Video Remake now documents how omitted fields follow the API selection, initially Wave in Precise where available. The optional `styleChoice().formStart` describes the browser selection, which can differ from API and MCP settings. Pass the same engine and style to `estimate()` and `run()` to keep both fixed.
- 6b4b8d1: A call to a route that may take longer than a minute to answer (a model writing, a media file measured, a page read, an input drafted before a job starts: `llm.structured`, `characters.generateAsset`, `nodes.run("llm-chat")`, `nodes.run("trim-video")` and the other routes listed under "Time limits" in the SDK reference) now waits 95 s by default instead of being cut at 60 s. 95 s is just under the time a proxy in front of a server commonly allows a request that has sent nothing yet, so the SDK gives its own timeout error before the proxy answers with an error page. Every other call keeps the 60 s default. A `timeoutMs` given to the call or to `createClient` still wins over both, so a self-hosted deployment with no such proxy can let slow calls wait longer.
- 54cce1a: The 95 s limit for slow routes now also covers the advertiser lookup (`POST /v1/meta-ads-scrape/advertisers`), the audio download from a video link (`POST /v1/youtube-audio`) and the pipeline scene helpers that ask a model (`POST /v1/pipelines/:id/entities/:sceneId/helpers/<name>`).
- fcc6d82: `VideoUpscaleParams` documents the 4K finish of a Seedance 2.5 draft: `provider: "seedance-2-5-hd"` with `targetResolution: "4k"` (1080p stays the default).
- 5348557: `SplitIntoLayersInput` has no aspect ratio for Nano Banana 3: with one set, the model returned only the background and no layers, so every image keeps the picture's own shape. The server accepts and ignores an `aspectRatio` still sent, at the same price.
- 0e38534: Allow 95 seconds by default for the audio measurement when starting Still to Video.
- 57aa587: Update Still to Video help to describe pricing by audio duration and resolution.
- fc182dc: `uploads.upload` sends a file that `POST /v1/upload` also takes through that route when the large-upload lane refuses its start for a passing reason (`503 large_upload_busy`, `429 too_many_open_uploads` or `429 rate_limited`), as it already did when the lane is not offered. A file only the lane can take still gets the error.
- 0069982: Document Wave and Wave Prime style and quality choices for 2–45 second Video Remake runs.
- Updated dependencies [5e6b342]
- Updated dependencies [7905eee]
- Updated dependencies [59df39f]
- Updated dependencies [424c4cf]
- Updated dependencies [424c4cf]
- Updated dependencies [819f094]
- Updated dependencies [819f094]
- Updated dependencies [59df39f]
- Updated dependencies [cb14fa8]
- Updated dependencies [52c457a]
- Updated dependencies [d487b3e]
- Updated dependencies [69c4b5c]
- Updated dependencies [fcc6d82]
- Updated dependencies [a9db0eb]
- Updated dependencies [a9db0eb]
  - @nodaro/shared@3.93.0
  - @nodaro/prompts@1.67.0

## 2.96.0

### Minor Changes

- 8048ad3: Billing: a plan's first-month price (`firstMonth`), plans off sale that still renew (`offSale`), whether an account may take the first month (`firstMonthEligible`), and the pricing page's comparison (`comparison`, with each maker's mark, `logoUrl`). The Starter plan is in the pipeline limits per plan.
- db07989: Analyze video with Smart or Lite and write prompts from a saved analysis. Select source ranges, reference placeholders, total duration and a clip limit.

### Patch Changes

- 982ebc9: Support Lite video analysis and duration-based quotes derived from Smart.
- Updated dependencies [8048ad3]
- Updated dependencies [982ebc9]
  - @nodaro/shared@3.92.0

## 2.95.0

### Minor Changes

- f83785d: A job's credits hint now says why a deployment's external wallet declined it. `CreditsHint` (a failed job's `errorHint` with `kind: "credits"`) may carry three optional fields when its `code` is `external_wallet_denied`: `reason`, and `offer` with `actionUrl`, the same values the `402 external_wallet_denied` refusal carries. Each is present only when the wallet said it; a hint without them is exactly as before.
- d1de349: Add Kling 4.5 Preview video generation and draft finalization to the model catalog, prompt choices and client.
- ed77e7e: Add LongCat Avatar 1.6 to Lip Sync with resolution-specific audio pricing and hundredth-second measurements. Use LipSyncParams to quote or run a LongCat portrait from the SDK.
- a793bdf: A deployment's own picker picture may carry a short clip. On a deployment that shows its own pictures (`catalogs.images: "own"`), a picker option it gave a clip for carries `imageClipUrl` on the REST replies (`GET /v1/catalogs`, `GET /v1/picker-catalogs/{nodeType}`): an absolute https address of the clip (`.mp4`, `.webm`, `.mov` or `.m4v`) on its media host, to play over `imageUrl` (looping, muted, only while on screen, with the picture shown until the clip plays and whenever it cannot). The MCP tool leaves it out, as it leaves out `imageLargeUrl`. Every other option, and every option on any other deployment, is exactly as before.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageClipUrl`.
  - `@nodaro/prompts`: `PickerOwnPicture.clipUrl` (`@nodaro/prompts/picker-art`), carried as `PickerOptionImage.clipUrl` when a srcset is asked for (`srcSet: true`, like `largeUrl`) and projected as `imageClipUrl`.
  - `@nodaro/sdk`: `ProjectedCatalogOption.imageClipUrl` (`client.catalogs.list()`) and `PickerOption.imageClipUrl` (`client.pickerCatalogs.get()`).

- 3b1e03c: Support optional Max Mode for Suno music requests and resolve the corresponding credit identifiers.
- Type Suno node requests for MIDI-guided music, speech, Max Mode and track editing. Export request types from the SDK and its nodes entry.
- f83785d: What a deployment's external wallet said is now kept for a run's parts it declined, not only for a whole run. Each field below is optional and present only when the wallet said why (`reason`) or offered a next step (`offer` with `actionUrl`); a run the wallet did not decline reads exactly as before.

  - `@nodaro/shared` (`@nodaro/shared/nodes`): `RunResultRowStamp.walletRefusal`, on the row of a list run's item the wallet declined.
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `__listWalletRefusals` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (the editor's row-aligned copy of those refusals, never saved).
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `walletRefusal` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (what the wallet said about a node's failed run, for the editor to say while the session lasts, never saved).
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `WALLET_REFUSAL_DATA_KEYS`, `nodeDataWithoutWalletRefusals`, `nodeWithoutWalletRefusals` and `nodesWithoutWalletRefusals`, which take what a wallet said out of the places a run writes it into node data: the node's own `walletRefusal`, `failedClipsWalletRefusal` and `__listWalletRefusals`, a list row's stamp, a Clip Pack result and its declined clips, and a failed job's credits hint (`errorHint`), which keeps only its `kind` and `code`. A value of the same name anywhere else in node data (a field of a JSON result, a List item) is the workflow's own and is kept. `stripTransientRuntimeData` now applies it, so no save stores what a wallet said: it belongs to the person who ran the run, and a saved graph is what a published app or a template hands to others. A graph without those fields is saved exactly as before, every node the same object.
  - `@nodaro/shared` (`@nodaro/shared/edl`): `ClipPackFailedClip.walletRefusal` on each clip the wallet kept from being rendered, and `ClipPackOutputData.failedClipsWalletRefusal`, the first of them in the plan's order.
  - `@nodaro/sdk` (`pipelines`): `PipelineRecord.walletRefusal`, on `get()` while the pipeline is under way or failed and its newest finished step is one the wallet declined.

### Patch Changes

- Updated dependencies [d2e05ee]
- Updated dependencies [f83785d]
- Updated dependencies [d1de349]
- Updated dependencies [ed77e7e]
- Updated dependencies [a793bdf]
- Updated dependencies [eb323bd]
- Updated dependencies [8dfbdaa]
- Updated dependencies [cb9b3ec]
- Updated dependencies [3b1e03c]
- Updated dependencies [2e71df6]
- Updated dependencies [2a00289]
- Updated dependencies [f83785d]
  - @nodaro/shared@3.91.0
  - @nodaro/prompts@1.66.0

## 2.94.0

### Minor Changes

- 629807b: Expose separate Smart Analysis and prompt generation offers on personal credit balances.
- 67215f3: Video Remake: `VideoRemakeEngine` gains `"nodaro-wave"` (Nodaro Wave: 480p, 720p or 1080p, no draft and no Full Quality), and `VideoRemakeEngineChoice` gains `"nodaro-wave-prime"` (Nodaro Wave Prime, a faster run of Nodaro Wave at its own price). Both are offered only where the deployment has switched them on; a run, estimate, role plan or intent check naming either anywhere else is refused 503 `engine_unavailable`.

  New types: `VideoRemakeChoiceId` (every choice beside an engine: the Flash choices and Nodaro Wave Prime), `VideoRemakeChoiceKind` (`"flash"` or `"prime"`) and `VideoRemakeChoiceOption`. `styleChoice()` may answer a `choices` map: per engine, each choice's kind, name, sizes, limits and whether it is offered here. Its `engines` map holds Nodaro Wave only where it is offered.

  `nodes.runAndWait("video-to-video", …)` now refuses every Video Remake engine and every choice beside one (Flash choices included) before anything is sent, since the route only quotes them. `nodes.run("video-to-video", …)` with a choice as `provider` types as the Video Remake quote, whose `engine` (and its run body's) may name the choice.

  CLI: `video-remake full-quality`'s help says that no engine but Nodaro Prism makes drafts.

### Patch Changes

- cd68c88: `VideoMaskRequest` (`POST /v1/video-mask`, `media.videoMask()`) takes two optional fields, both for the `sam-3.1` model only (`VIDEO_MASK_OBJECT_PROVIDERS`, `videoMaskTakesObjectFields`; with `sam-3` either is a 400): `objectMasks: true` keeps each subject's own mask beside the mask video — the job's output then carries `objects` (`VideoMaskObjectInfo[]`) and `objectMasksUrl`, a gzipped JSON file described by `VideoMaskObjectMasksFile`, or `objectMasks: "unavailable"` when the model answered without them — and `maxObjects` (`VIDEO_MASK_LIMITS.MAX_OBJECTS_MIN`–`MAX_OBJECTS_MAX`, 1–128) sets the most subjects the model follows in one request. Left out, a request and its output are exactly as before. `media.videoMask()` documents both.
- Updated dependencies [86ce9c1]
- Updated dependencies [9320be3]
- Updated dependencies [cd68c88]
- Updated dependencies [67215f3]
  - @nodaro/shared@3.90.0

## 2.93.1

### Patch Changes

- 22c259c: Document GPT-6.3 Astra among the models that read PDF documents (`referenceFileUrls`).
- Updated dependencies [22c259c]
  - @nodaro/shared@3.88.0

## 2.93.0

### Minor Changes

- 26c00fb: "First Remake on us": `FirstRemakeOfferState.status` (on `UserBalance.firstRemakeOffer`) can now be `"needs_claim"`, for an account that would get the offer but has not claimed its signup credits yet; no run is covered until it does. `FirstRemakeOfferQuote.allowed` now also says whether the run's estimate is below the offer's price limit: a run estimated at or above it is not covered.

### Patch Changes

- a12b34e: `dubbing.addLanguage()` and `DUBBING_ERROR_CODES` document that adding Hebrew to a regular dub can be refused with the platform's own retryable `probe_unavailable` (503) when the server could not read the dub's source just then.
- cfc5e5c: `credits.get()` documents that a message to the in-app assistant is not a first generation: `firstGenerationAt` stays `null` for an account that only chatted.
- 356a1ba: `credits.get()` documents what `firstGenerationAt` counts: a step that a run makes inside itself is not a job of its own, so a run that fails after some of its steps finished is no generation.
- 8164b7a: `Job.error_detail` documents one more case where it is `null`: a job of a feature whose technical detail is kept for the deployment's administrators, who read it with `[admin only]` at its start.
- Updated dependencies [a12b34e]
- Updated dependencies [e999dbf]
- Updated dependencies [32205f5]
- Updated dependencies [08339ad]
- Updated dependencies [ed246eb]
  - @nodaro/shared@3.87.0
  - @nodaro/prompts@1.65.1

## 2.92.1

### Patch Changes

- e59049f: `media.maskComposite` documents `fill: "solid"` (one flat mid grey over the masked area, no foreground) and `blurStrengthPct` up to 20.
- Updated dependencies [e59049f]
- Updated dependencies [ca15dab]
- Updated dependencies [ca15dab]
  - @nodaro/shared@3.86.0
  - @nodaro/prompts@1.65.0

## 2.92.0

### Minor Changes

- 0397627: `UserBalance` gains an optional `firstGenerationAt: string | null`: when the account's first generation completed (the `completed_at` of its earliest completed job, ISO-8601 UTC). `null` means the account has no completed generation yet; the key is absent when the server could not read it, so treat only a string as a fact.
- e67cf15: `BillingSurface` (the answer of `billing.surface()`, `GET /v1/billing/surface`) gains the optional `providerDetailsHidden: true`. A deployment sends it only when it hides which provider served a generation and what a generation cost it; everywhere else the field is absent, and the answer reads exactly as before.
- 7d9e24d: Seed Audio 1.5 on the SDK and the CLI, where the platform already ran it:

  - `audio.separate()` takes `provider` (`"demucs"` or `"seed-audio-1-5-separation"`), and for Seed Audio a `prompt` naming the tracks wanted and an `outputFormat` (`"mp3"` or `"wav"`).
  - `voices.dub()` / `dubbing.create()` take `provider` (`"elevenlabs"` or `"seed-audio-1-5-dubbing"`) and, for Seed Audio, `outputFormat`.
  - `voices.textToDialogue()` takes a Seed Audio 1.5 scene (`provider: "seed-audio-1-5"`, `prompt`, `referenceAudioUrls` or `referenceImageUrl`, `outputFormat`) beside a script; the input types are exported as `TextToDialogueInput`, `TextToDialogueScriptInput` and `TextToDialogueSeedAudioInput`.
  - `nodes.run("video-sfx", …)` / `runAndWait` have a typed overload, `VideoSfxParams`, with `provider` `"replicate-mmaudio"` or `"seed-audio-1-5-v2a"`.
  - CLI: `nodaro audio separate --provider --prompt --output-format`, `nodaro voice dub --provider --output-format` and `nodaro voice dialogue --model seed-audio-1-5 --prompt --reference-audio --reference-image --output-format`.

- 23f474e: `media.splitIntoLayers` takes `provider` (`seedream-5.5`, the default, or `nano-banana-3`) and, for Nano Banana 3, `resolution` (`1K`, `2K`, `4K` or `8K`). New types `SplitIntoLayersModel` and `SplitIntoLayersResolution`.

### Patch Changes

- Updated dependencies [e67cf15]
  - @nodaro/shared@3.85.0

## 2.91.0

### Minor Changes

- d45df70: `PolicyBlockHint` gains an optional `creditsKept: true`, set on a blocked result whose charge was kept. The run was charged as if it had completed and its credits are not returned. The field is absent on every block that was refunded.
- 0dfee2b: `nodes.run("video-to-video", …)`: `VideoToVideoParams.provider` takes `happywan` and `happywan-prime`, which edit one 2–45 s clip by instruction (the result keeps the clip's ratio, and the model picks the length). They take `referenceImageUrls` and `referenceAudioUrls` like a Seedance edit, and no `referenceVideoUrls`.
- c8f4697: `SurfaceAvailability.models` gains the optional `ugcClipCeilingSec`. It is the longest clip, in seconds, that the video models the deployment renders UGC Clip with can make, and it is the length an estimate made before a run plans each UGC clip at. It is present only where the deployment names those models. When it is absent, plan each clip at the longest clip any video model can make.

### Patch Changes

- 343e50f: A session that vanished from storage with no event no longer leaves the app looking signed in while every request is refused. A sign-out on another origin of the same site (staging beside production, sharing the session cookie) removes the cookie, and no `onAuthStateChange` listener hears of it. `supabaseAuth` now notices, the next time a token is asked for, that a session it read before is gone: it reads once more 50 ms later (another tab rewriting a chunked cookie is not a sign-out) and, still gone, signs the client out locally, so listeners see `SIGNED_OUT`. Nothing is asked of the auth server. A read that failed keeps its session, a sign-out the client was told of is never acted on twice, and a client without `onAuthStateChange` is left as it was.
- Updated dependencies [0dfee2b]
- Updated dependencies [0dfee2b]
- Updated dependencies [072ec41]
- Updated dependencies [072ec41]
- Updated dependencies [feb592c]
- Updated dependencies [072ec41]
- Updated dependencies [feb592c]
- Updated dependencies [072ec41]
- Updated dependencies [072ec41]
- Updated dependencies [072ec41]
- Updated dependencies [51cb332]
  - @nodaro/prompts@1.64.0
  - @nodaro/shared@3.84.0

## 2.90.0

### Minor Changes

- d2f45b7: A session that ended somewhere else no longer fails every request until a manual sign-out. When the platform answers 401 to a request that carried a token, the client now tells its auth provider (`Auth.tokenRejected`, optional) before it throws the `UnauthorizedError`. `supabaseAuth` implements it: it asks the auth server once per refused token and, when the session or its account is gone, removes the session from this browser only, so `onAuthStateChange` listeners see `SIGNED_OUT` and the app shows signed out. A session the server still has, or could not be asked about, is kept.

## 2.89.0

### Minor Changes

- 791e8fd: `@nodaro/shared/pricing-page`: `PricingPageModel.resultKind` (additive, optional), only on a row whose `kind` is `"other"` (a tool: an upscale, a lip sync, a voice changer): what one result of it is, `"image"`, `"video"` or `"audio"`, or `null` where it is none of the three (a transcript, an analysis). Its type, `PricingPageResultKind`, is exported from `@nodaro/shared/pricing-page` and from the SDK's package entry beside the other pricing page types.
- 791e8fd: `@nodaro/shared/pricing-page`: `PricingPageSetting.from` (additive, optional), `"text"` or `"image"`, only on a request that names no setting of a model whose run from text and from an image are charged differently: which of the two the row prices. The full table lists such a request once for each; a card states the dearer, with no `from`. Its type, `PricingPageStartsFrom`, is exported beside the other pricing page types, and from the SDK. A request that names no setting now also reads as the request it is charged as (its size, length and level), where the page can word it.
- 791e8fd: `@nodaro/shared/pricing-page`: a `minutes` unit carries `estimate` (additive, optional) where the minute is estimated, not measured: `{ from: "characters", charactersPerMinute: 1000 }`. The pricing page now shows a voice model priced by length per minute of voice with this unit, priced at exactly what a request of 1,000 characters is charged, its counts in minutes; word them as about that many. A minute is counted as `PRICING_PAGE_VOICE_CHARS_PER_MINUTE` (1,000) characters, deliberately more than a minute of speech usually holds, so a minute is never stated cheaper than it is. The constant and the type `PricingPageVoiceMinuteEstimate` are exported beside the other pricing page types, and the type from the SDK.
- 88c2c78: Video Remake's intent check: the cover codes `needs-pictures` (with `missing` and `flex`) and `suggest-flex`, and `intent()` takes `loosePictures`. Also exports `VideoRemakeMotionRouteDecision` from the package entry.
- 452e1f3: `billing.pricingPage()`: `GET /v1/billing/pricing-page`, everything a pricing page draws for its plans tab and its credits tab (the plans with their struck prices and what each includes, the free plan to compare with, the credit packs and the custom amount, the models on the cards and in the full table with what each plan and pack makes of them, the starting values of "What do you make?" and the facts the page states). Public, no credential needed. The answer's types (`PricingPage` and its parts) are exported from the package entry.
- 18da0f2: Song Mashup gets a Vocals choice, a price for each choice and a lines-per-turn setting.

  `@nodaro/shared/models` adds:

  - the limits `SUNO_MASHUP_LYRICS_MAX` (5000) and `SUNO_MASHUP_STYLE_MAX` (1000);
  - `SUNO_MASHUP_VOCALS` (`songs`, `song1`, `song2`, `music-only`, `lyrics`), its type `SunoMashupVocals` and `DEFAULT_SUNO_MASHUP_VOCALS` (`songs`);
  - `sunoMashupVocalsOf` (a stored value, read as the default when it is missing), `sunoMashupVocalsRefusal` (why a stored value that is set but none of the five cannot run), `sunoMashupVocalsRequested` (a request's choice, reading the older `lyrics` / `instrumental` spellings) and `sunoMashupSongOf`;
  - `SUNO_MASHUP_LINES_PER_TURN` (2, 4, 8), its type `SunoMashupLinesPerTurn`, `DEFAULT_SUNO_MASHUP_LINES_PER_TURN` (4), `sunoMashupLinesPerTurnOf` and `sunoMashupLinesPerTurnRefusal`: how many lines each song sings before the other takes over, when the two songs' own words take turns.

  `@nodaro/shared/credits` adds `sunoMashupCreditId` and `SUNO_MASHUP_CREDIT_IDS`, the price id of each Vocals choice: `suno-mashup` for `songs` (also what a request without a choice is charged), and `suno-mashup:song1`, `suno-mashup:song2`, `suno-mashup:music-only`, `suno-mashup:lyrics`.

  `@nodaro/sdk` types `client.nodes.run("suno-mashup", params)` with the new `SunoMashupParams`: the two songs, `vocals`, `linesPerTurn`, `lyrics`, `model`, `style`, `title` and `vocalGender`.

- 15689e9: `surface.availability()` names `models.hiddenChoices`: per model id, the values of each setting the model is not offered right now (`SurfaceHiddenChoices`: `mode`, `input`, `resolution`, `duration`, `aspectRatio`, `sound`, `referenceTaskType`). Do not offer them; a request that makes one is refused with `route_cannot_take_request` and reason `choice_not_offered`. Absent means every value is offered.
- 137faae: Expose the deployment's Video Remake defaults for Prism and Pulse in `videoRemake.styleChoice()`.

### Patch Changes

- 9fe5c73: The descriptions of `jobs.cancel()`, `executions.cancel()`, `runAndWait`'s `cancelOnAbort`, `characters.train()` and `characters.deleteLora()`, and the help of `nodaro characters delete-lora`, now state the cancel rule the server applies: a job not yet sent to its model is cancelled and its reserved credits are refunded; a job already sent is not refunded: it finishes, lands in My Library and is charged (`jobs.cancel` answers `inFlight: true`). A character training stopped after it started is charged, not refunded. No change to the code.
- Updated dependencies [791e8fd]
- Updated dependencies [35bdf1b]
- Updated dependencies [791e8fd]
- Updated dependencies [791e8fd]
- Updated dependencies [452e1f3]
- Updated dependencies [791e8fd]
- Updated dependencies [1bcb6cd]
- Updated dependencies [18da0f2]
  - @nodaro/shared@3.81.0

## 2.88.0

### Minor Changes

- 295fe1d: Voices: a designed voice can be saved and used again.

  - `client.voices.saveDesign({ jobId, name })` saves the result of a completed `voices.design()` job as a voice of the account (`POST /v1/voice-clones/from-design`) and answers it as a `VoiceClone`: its `elevenlabsVoiceId` is the voice to pass to text to speech (`voiceType: "custom"`), the voice changer and Voice Changer Pro. No credits. Saving the same job again answers the voice already saved. It rejects with `403 paid_plan_required` on an account with no subscription where the deployment keeps saving for accounts with one (Nodaro Cloud: a free account, or one that only bought credits), `409 limit_reached` at the account's limit of saved designed voices, `409 monthly_limit_reached` when the account has saved as many times as it may in any 30 days, `410 preview_expired` when the design has to be run again, and `503 feature_disabled` where the deployment has not switched saved voices on.
  - `client.voices.savedVoicesStatus()` answers `{ enabled, upgradeRequired, limit, used }`: whether a designed voice can be saved on the deployment, whether the account needs a subscription first, and how much of the account's room is taken.
  - `client.voices.listClones()` now lists the saved designed voices beside the voices cloned before cloning was retired; each carries `source` (`"design"` or `"clone"`).
  - A `voices.design()` job does not carry a reusable voice id: until the job is saved, `output_data.generatedVoiceId` is a preview handle, and `saveDesign` is what makes a voice. The method comments said otherwise.
  - `GET /v1/voice-clones` (`listClones`, `savedVoicesStatus`) now asks an OAuth app for `assets:read`, and renaming or deleting a voice (`deleteClone`) for `assets:write`, as the favorite voices do. First-party sessions and personal API tokens are not affected.
  - Types `SaveDesignedVoiceInput`, `SavedVoicesStatus` and `VoiceCloneSource` (its values as `VOICE_CLONE_SOURCES`) in `@nodaro/shared/pipeline` and `@nodaro/sdk/voices`; `VoiceClone` gains the optional `source`.
  - `NODE_TYPE_EXECUTION_DATA_KEYS` (`@nodaro/shared/workflow`) gains a `voice-design` row, `savedVoices`: the voice each of the node's results was saved as is kept out of presets, templates and undo, like the results it describes.
  - CLI: `nodaro voice save <jobId> --name <name>` saves a design job and prints its `voice_id`; `nodaro voice list --clones` and `nodaro voice clones list` show a `kind` column (`designed` or `cloned`).

- 1b03579: `TrendRun.unchanged` (new type `TrendRunUnchanged`, `{ message: string }`): set on a completed trend run whose video came back unchanged. The person could not be put in the video, and its video was not charged (`creditsCharged` says what the run was). Show `message` with the result. Such a draft has `fullQualityUntil: null`; asking for its Full Quality anyway is refused with `409 unchanged_no_full_quality`. The field is absent on every other run, and from a server from before this change. `VideoRemakeJobOutput.unchanged` (new type `VideoRemakeUnchanged`) types the same mark on a Video Remake job's output, and `VideoRemakeFullQualityRefusalCode` names `unchanged_no_full_quality`.
- 7c57d7e: Video Remake: a routed estimate's `motionRoute` gains `token`, the routing decision sealed by the server. Send that `motionRoute` back on `run()` (`VideoRemakeParams.motionRoute`, typed `false | VideoRemakeMotionRouteDecision`): a run is made the motion-change way, at its quoted price, only when it carries the decision of its own estimate (the same account, clip, preview window and typed text, within 24 hours). A run without it is made the plain way, at the plain price. `motionRoute: false` still says never to price or make a request as a motion change. `VideoToVideoRemakeQuote.videoRemake.run.body` carries the decision when its quote has one.
- f1b7404: Video Remake: `VideoRemakeStyleChoice` gains `motionRoute?: { live: boolean }` (`VideoRemakeMotionRouteLive`), which says whether the deployment prices a typed motion change its own way (the estimate's `motionRoute`). Where it is `live`, the price of a request with no role can turn on its typed text, so ask for a new estimate when the text changes; where it is not, the text never changes a price. An older server or engine leaves the field out: read that as "not said", never as `false`, and keep asking again as the text changes.
- 9dca9b9: Video Remake: `VideoRemakeEstimate` gains `motionRoute?: { routed: true; people: number }`, which says why a quote is higher. It is present only when the run was routed: where the deployment routes such requests, a request with no role whose typed text asks a person in the clip to move, look or feel differently may be made with each person in the clip kept by their own face, which costs more, and `people` is how many people that is (1–4). Every other quote has no `motionRoute`, and neither does a quote from a server that does not route runs. Show it beside the price. The first estimate of a request with no role and typed text usually takes 10–30 seconds while it is read, and stays under a minute, whether or not it ends up routed; asking again for the same request is quicker. A client with its own timeout below 60 seconds should allow about a minute for `estimate()`. `nodes.quote("video-to-video", …)` with a Video Remake engine carries the same note as a `motion_route` warning. The same field reaches `VideoToVideoRemakeQuote.videoRemake.quote` (`nodes.run("video-to-video", …)` with a Video Remake engine).
- 681c54b: `credits.claimWelcomeOffer()` takes `source: "sign-in-checkbox"` with `preTicked: boolean`: a yes given in the sign-in window's "email me" box, and whether the box was ticked as the window opened. Both are recorded with the consent. Such a claim never opts in a person who already answered about email (the welcome popup's "Maybe later", or product emails declined or withdrawn): the server records nothing and answers `consent: "unchanged"`, so `WelcomeOfferClaimResult.consent` is now `"granted" | "unchanged"`. `preTicked: true` is taken only where the box may start ticked for the request's place; elsewhere the answer is `"unchanged"`. A `source` it cannot read, one without a boolean `preTicked`, or `preTicked` without `source`, is refused with `400`.
- 681c54b: The welcome credits are one figure again, given for a yes to product emails; nothing is given for a yes to measurement cookies. The two-parts fields are removed from the types: `WelcomeOfferState.parts`, `WelcomeOfferClaimInput.parts`, `WelcomeOfferClaimResult.parts`, and the types `WelcomePart` and `WelcomeParts`. The server never sends `parts`, and refuses a claim with `400` when its `parts` list does not name `"email"`.

### Patch Changes

- dc0c80b: `TrendRun.unchanged` and `VideoRemakeJobOutput.unchanged` now say what is given back: a trend run whose video came back unchanged is given back whole, its fee and every step it ran included; a direct run's video (and any upscale) is not charged.
- 730aa81: Video Remake, Full Quality and trends: doc comments and the `nodaro trends run --example` help now state only the contract — the fields, values, refusals, prices and outcomes a caller sees. No type, export or value changed.
- Updated dependencies [062f986]
- Updated dependencies [295fe1d]
- Updated dependencies [730aa81]
  - @nodaro/shared@3.80.0
  - @nodaro/prompts@1.63.2

## 2.87.0

### Minor Changes

- 0fbe853: `credits.modelCosts(ids)` sends up to 5000 identifiers in one request (it sent the first 50): `POST /v1/credits/model-costs` now takes a whole price list (every length, size and sound setting of every model a page offers) in one call. A server from before this change takes at most 50 identifiers and answers more with a `400`.

## 2.86.0

### Minor Changes

- 50b54e3: `@nodaro/sdk/supabase` can keep where a sign-in started, so the auth server's site address can recover a sign-in it returns as failed. That happens when the provider step took longer than the server allows, or when the Back button replayed a finished sign-in. `rememberSignInStart` (written just before the provider opens) and `readSignInStart` are stored in a short-lived cookie on the shared domain. `planSignInRecovery` decides the next step: go on when the person is signed in after all, retry once, or say the sign-in failed on the page it started on. `isSignInReturnUrl` is the allow-list every address in it passes: https on a Nodaro site or the page's own origin.
- 588b197: `uploads.upload(file, { onProgress, signal })` reports a file's bytes as they go up, as `{ loaded, total }`, and can be cancelled with an `AbortSignal` (the call rejects with the signal's `reason`). In a browser the request goes out with `XMLHttpRequest`, since `fetch` cannot report upload progress: the same URL, headers, auth and typed errors, but a custom `fetch` given to `createClient` is not called for it, and the client's `timeoutMs` counts from the last bytes sent rather than from the start, so a long upload is cut only when it stalls. Where `XMLHttpRequest` is missing (Node), the request stays on `fetch` and `onProgress` is called once, after the upload succeeded. Reaching `total` means every byte was sent, not that the server accepted the file; the upload has succeeded when the promise resolves. Without the second argument, `upload(file)` sends exactly the request it always has.

  `uploads.uploadLarge`'s `onProgress(sentBytes, totalBytes)` now follows the bytes as they go up in a browser too, across every part: it was called only as parts finished, and only once at the end for a file of 500 MB or less. A caller that passes `onProgress` in a browser therefore has those requests sent with `XMLHttpRequest`. The reported count never goes down. New exported types: `UploadOptions`, `UploadProgress`.

- 56fe81f: The welcome credits can come in two parts, one for a yes to product emails and one for a yes to measurement cookies: `balance().welcomeOffer.parts` says where each stands, and `claimWelcomeOffer({ parts })` names the answers given.

## 2.85.0

### Minor Changes

- 4293f38: New Generate Image preset, Character Pack for Video: six clean face and full body views from a face photo and an optional full body photo, on an even grid that splits into separate references. Factory presets can now say which photos they work from (`references`) and which grid of views they make (`sheet`).
- 59ba3b2: `generate-image` takes `sourcePresetId`: a label saying which preset the request was made from, kept on the job as `input_data.sourcePresetId`. A call with `presetId` records it by itself.
- eb9a683: `split-image` takes `rowCut: "gap"`: cut between rows at the empty band the sheet really has, instead of at equal heights. The answer's `rowsFound` says whether every boundary had one.

### Patch Changes

- 61cf1bb: Docs of `split-image`: `rowCut: "gap"` cuts an image taller than 8,192 pixels at equal heights, and an image over 60 MB or 100 million pixels is refused.
- Updated dependencies [4293f38]
  - @nodaro/prompts@1.63.0

## 2.84.0

### Minor Changes

- bdf2a08: `trendRadar.reject(id, { reason? })`: the reason is optional. `reject(id)` marks a candidate not interesting in one call; a candidate rejected that way has `rejectReason: null`.

### Patch Changes

- Updated dependencies [9282ce8]
  - @nodaro/shared@3.78.1

## 2.83.0

### Minor Changes

- 7509e8e: Video Remake: a Quality choice beside `resolution`. `VideoRemakeParams.quality` takes `"economy"` (the default: rendered one size below, then upscaled to the size delivered) or `"full"` (rendered at the size delivered, no upscale step, costs more); the new `VideoRemakeQuality` type names the two. Call `estimate()` once per value to price each. For a request that names `quality`, `VideoRemakeEstimate` gains `quality` (how this quote is made), `qualityOffered` (both ways exist for this request) and `engineResolution` (economy: the size rendered before the upscale), and `VideoRemakeJobOutput` gains `quality` and, on an Economy run whose upscale was applied, `engineVideoUrl`, `engineWidth`, `engineHeight` and `engineResolution`: the video before the upscale. `VideoRemakeStyleChoice.quality` lists, per engine choice, the sizes where the choice exists. A request that names no `quality` is sent and answered exactly as before.
- 7be220e: Trend runs can be asked for by the size they are delivered at. `TrendDetail` gains `deliveredResolution?: true`: where it is set, `resolutions` are the sizes a run of the trend is delivered at on this deployment (the same sizes `videoRemake.styleChoice()` lists for the trend's engine choice, e.g. `["720p", "1080p", "4k"]`), and a run's `resolution` names the size the video comes back at. `TrendResolution` adds `"4k"`, accepted only on such a trend. A completed `TrendRun`'s `resolution` is the size its video was delivered at. `draft: true` stays the Nodaro Prism 480p take whatever `resolutions` lists. New refusal: 409 `resolution_unavailable` (the size is offered but cannot be made for this run right now). Without `deliveredResolution` everything reads as before.
- fb504f3: `trendRadar`: a candidate is now read on TikTok, Instagram and YouTube. A card adds `creatorsCapped` (a platform's search returned as many posts as it may, so the creator count is a floor), `platforms` (per platform `{ posts, creators, plays, capped, top }`, typed `TrendCandidatePlatforms` / `TrendCandidatePlatformStats`), `firstPostedAt` (the earliest post date seen) and `lastReadAt`; a reading adds `growthPct` (plays growth per day over the posts it and the previous reading both saw), which `dayChangePct` now reports when there is one; `candidates()` takes `sort: "plays"`; a post's `stillUrl` is a copy kept on the deployment's storage where the read could make one; `summary().lastRun` adds `stoppedEarly` (why a run stopped before reading every candidate it could afford); and `summary()` adds `reading` (typed `TrendRadarReadingCost`: the searches and credits one candidate's reading takes, the runner's balance, the highest daily search budget, and `deepSearchesMax` / `creditsPerDeepSearch` for the deeper count of a candidate whose search came back full), so the budget can be set in candidates per day.
- 649debe: Video Remake can run a whole clip longer than 30 s, made in parts, where the deployment offers it. `videoRemake.styleChoice()` now answers `longClips` (`{ maxSourceSec }`, typed `VideoRemakeLongClips`; `null` or absent elsewhere): a whole run on Nodaro Prism with the Precise style then takes a source up to that length, with no new request field. New refusal codes: `long_clip_too_long` (a whole clip over `maxSourceSec`, on `VideoRemakePlanRolesRefusalCode`) and `long_clip_no_full_quality` (on `VideoRemakeFullQualityRefusalCode`). `VideoRemakeJobOutput` types `partial` (`VideoRemakePartial`: `deliveredSec`, `sourceSec`, `parts`, `reason`, `message`), present when such a clip was delivered only up to a part; `durationSec` is then the delivered length.

### Patch Changes

- Updated dependencies [3761931]
- Updated dependencies [6f20a46]
  - @nodaro/shared@3.78.0

## 2.82.0

### Minor Changes

- 86cccad: Video Remake Full Quality: `VideoRemakeFullQualityEstimate.breakdown` no longer types an `upscale` part. The step that makes a render larger is never a line of its own: its credits are part of the 1080p render's line (`motionHd`), and `totalCredits` is unchanged. Code that reads `breakdown.upscale` no longer type-checks: read `totalCredits` and the parts that remain. An older server may still answer the line until it is updated; it stays readable through the breakdown's open record type. `VideoRemakeFullQualityEstimate` gains `renderReused?: boolean`: whether an earlier try's 1080p render is reused, so only the finishing is charged. Read it rather than `breakdown.motionHd === 0`, which no longer says it once the render's line carries the step; an older server leaves it out, and its `motionHd` 0 still means the render is reused.
- 0250613: Video Remake can run a part of the clip. `videoRemake.run()`, `estimate()` and `planRoles()` take `portionStart` and `portionSec` (seconds): an ordinary run of that part, priced by its length, whose completed output's `durationSec` is the part's length; with a part the source may be longer than 30 s, up to 10 minutes. Only where the deployment offers it: `styleChoice()` now answers `portion` (absent or `false` elsewhere, where the fields are refused `portion_unavailable`). It also answers `shortClips`, whether a clip of 2 s or more is accepted (else 4 s or more). New refusal codes: `portion_unavailable`, `portion_incomplete`, `portion_with_preview`, `portion_not_for_trends`, `portion_out_of_range`, `source_too_long` and `long_source_unpriceable`. `VideoRemakeJobOutput` types `durationSec`.

### Patch Changes

- Updated dependencies [833fcda]
- Updated dependencies [833fcda]
  - @nodaro/prompts@1.62.2
  - @nodaro/shared@3.77.0

## 2.81.0

### Minor Changes

- 0590952: Generate Video and Text to Video take `dynamicRange?: "sdr" | "hdr"` (Kling 4.0, `kling-4` and `kling-4-keyframes`): `"hdr"` renders HDR (HEVC 10-bit, BT.2020, HLG) at `1080p` or `4k`, priced as an add-on on the output seconds. HDR at `720p`, or with no resolution, is refused with a `400` before anything is charged. Every other model ignores it.
- 93255f0: `userSettings.get()` answers two new optional fields. `privateOutputsAllowed` says whether the account's plan may switch outputs to private (on Nodaro Cloud: Standard, Pro and Business). `privateOutputsEndedByPlanAt` is the time a plan drop returned the outputs to public, while the account is still on a plan without private outputs (`null` otherwise). Both are absent from a server that predates them. When an account's plan drops from one with private outputs to one without (Free or Basic), the server returns `publicOutputs` to `true`: new results are public again, and nothing made while private is republished.
- e55b92f: Video Remake: `resolution` is the size the video is delivered at. `VideoRemakeParams.resolution` takes the new `VideoRemakeResolution` (`"480p" | "720p" | "1080p" | "4k"`): Nodaro Prism and Nodaro Pulse deliver `"720p"` (the default), `"1080p"` or `"4k"`, their Flash choices `"720p"` (the default) or `"1080p"`. `videoRemake.styleChoice()` answers `resolutions`, the sizes each engine choice offers on the deployment, smallest (the default) first; list exactly those. A size the engine choice does not offer is refused 400 `resolution_not_offered` (the error's `offered` names the sizes it does), and an offered size a request cannot have is refused 409 `resolution_unavailable`, before anything is held. `VideoRemakeEstimate.resolution` and `VideoRemakeJobOutput.resolution` are the size delivered. Where `resolutions` is empty, the deployment's engine does not deliver resolutions yet and `resolution` is the size it makes, as before. `VideoToVideoRemakeParams.resolution` (`nodes.run("video-to-video", …)` with a Video Remake engine) takes the same sizes.

  The upscale choice is removed from the types: `VideoRemakeParams.upscale`, the estimate's `outputResolution`, `upscale`, `upscaleOffered` and `breakdown.upscale`, the job output's `outputResolution`, `upscale`, `engineVideoUrl`, `engineWidth`, `engineHeight` and `upscaleCharged`, `styleChoice()`'s `upscaleChoice` and `upscaleTo`, and the types `VideoRemakeUpscaleChoice`, `VideoRemakeUpscaleOutcome`, `VideoRemakeOutputResolution` and `VideoRemakeUpscaleTo`. Code that names them no longer type-checks: send `resolution` alone, the size you want delivered, and read `resolution` back. Fields sent beyond the typed ones still reach the server as before.

  `UserBalance.firstRemakeOffer` gains `allowedDelivered`: the runs "First Remake on us" covers named by the size delivered (a 4-second preview at 720p on Nodaro Prism or Nodaro Pulse), present only where the deployment's engine delivers resolutions. `allowed` keeps naming them by the engine's size (Nodaro Prism 480p, Nodaro Pulse 720p), for requests and engines that use it.

- 453f97d: `VideoJobOutput`: the `output_data` of a completed video job. `videoUrl` is always browser-playable; when the provider's file is one the browser-safe step would change (not H.264 yuv420p, e.g. HEVC 10-bit or HDR), that file is kept untouched as `originalVideoUrl` and `videoUrl` is its 8-bit H.264 preview (an HDR original's tone-mapped to SDR). `videoPreviewUnavailable: true` means the preview could not be made and `videoUrl` is the original itself. Watermarked runs keep no original.

### Patch Changes

- 8e5b6c5: Documentation only: the doc comments of a Video Remake role's `subject` (`VideoRemakeRolePrevizSettings`) and of `VideoRemakeClipKind` now say that on a 3D previz run `subject` is what the role's model becomes in the finished video, written as that finished thing rather than as the previz model and without the model's colour unless the real thing has it (`"a jockey on a bay racehorse"`, not `"the driver of the red car"`). No types or behaviour change.
- Updated dependencies [19de7be]
- Updated dependencies [82b764f]
- Updated dependencies [0590952]
- Updated dependencies [03126fc]
  - @nodaro/prompts@1.62.0
  - @nodaro/shared@3.75.0

## 2.80.0

### Minor Changes

- 5825df3: `GenerateImageParams.imageSetCount` (2–10): on a model that makes sets (Kling Image 4.0), one job returns a coherent set of that many images, charged for the images returned. `ImageResolution` takes `8K` (Kling Image 4.0's largest size). `GenerateImageParams.referenceCharacters`: on a flat request, which character each reference came from, so Kling Image 4.0 sends a character's views as one named subject.
- 61d1f1f: `VideoUpscaleParams` takes `mode` (`"transparent"` or `"sharp"`) for `nodaro-video-upscale`. With no mode a run is transparent: it keeps the clip's original colours and look, takes 720p / 1080p / 2k / 4k, and is priced per second of the clip at its exact length. Sharp adds crisp detail and takes 1080p / 2k / 4k, as before. With no mode, a clip Transparent cannot serve at the chosen resolution runs as Sharp at Sharp's price instead of being refused; an explicit `"transparent"` keeps its refusals.
- 6196a70: `userSettings.update({ publicOutputs: false })` now also takes every existing item out of the public gallery, in the same transaction as the setting, and the answer's new optional `hiddenFromGallery` says how many it took out (0 otherwise; absent from a server that predates it). When that step fails `update()` throws and no other field of the patch is written; sending `false` again is safe. Turning `publicOutputs` back on republishes nothing.
- 361bd83: `JobErrorHint` has a new arm, `InputUnusableHint` (`{ kind: "input-unusable", reason: "image" | "no-sound" | "too-large" }`): the platform refused the job's input file from what the file is, before any provider call (a separation sent a picture, a video with no sound, or a video over the size it can take the sound out of), so the same file is refused again. Send a different file. `InputUnusableHint` is exported from `@nodaro/sdk/jobs`.
- d9b41f1: `client.surface.availability()` types the new `models.deniedModes`: the modes of an offered model the deployment cannot run, each `<model id>:<mode>` (`nodaro-video-upscale:transparent` where Nodaro Video Upscale's Transparent mode cannot run there). Optional: a server that predates it omits it.
- 61d1f1f: `VideoUpscaleParams.provider` accepts `"topaz-rhea"`: Topaz's Rhea model, which scales the clip (up to 4×) so its short side reaches `targetResolution` (720p / 1080p / 4k), at its own frame rate and length, as H.264, priced per second of the clip by the target.
- e58c98c: Video Remake's upscale choice now reaches 4K: a 1080p run's next size is 4K, so `"next"` on a 1080p run delivers it at 4K where the choice is offered. The estimate's and a completed job's `outputResolution` can therefore be `"4k"` (lower-case); the engine's own size, `resolution`, stays 480p, 720p or 1080p. New type `VideoRemakeOutputResolution` (`"480p" | "720p" | "1080p" | "4k"`), used by `VideoRemakeEstimate.outputResolution` and `VideoRemakeJobOutput.outputResolution`. The estimate's `upscaleOffered` remains the authority on whether a run is offered the choice.
- 5ae6d89: `VideoRemakeJobOutput` gains `upscaleCharged`: whether a Video Remake run's upscale step was charged. It is `true` when the upscaled file is the video delivered and `false` when the step was skipped and its credits were given back.
- 6abf2b8: `videoRemake.styleChoice()` now answers `upscaleTo`: per engine (or Flash choice) and the engine's size, the size the upscale choice's `"next"` delivers on this deployment (for example `{ "nodaro-prism": { "480p": "720p", "720p": "1080p", "1080p": "4k" } }`), so a page can show its Upscale control before a clip is added. A size or engine missing from it is not offered; it is `{}` where `upscaleChoice` is false, and absent from an older server. New type `VideoRemakeUpscaleTo`. The estimate's `upscaleOffered` stays the authority for an actual run.

  `VideoRemakeJobOutput` now types `engineVideoUrl`, `engineWidth` and `engineHeight`: on a run whose upscale was applied, the engine's own version of the video at the engine's size, beside the upscaled `videoUrl`.

### Patch Changes

- Updated dependencies [5825df3]
- Updated dependencies [6f4e40e]
- Updated dependencies [0f58c36]
- Updated dependencies [61d1f1f]
- Updated dependencies [61d1f1f]
- Updated dependencies [01b15d3]
- Updated dependencies [3ca2cde]
  - @nodaro/shared@3.74.0
  - @nodaro/prompts@1.61.0

## 2.79.0

### Minor Changes

- d1b773e: Favorites for everything a person keeps:

  - `client.library.list({ favorited })` lists only the files you favorited (or did not), together with the type, source and search filters and the cursor; each file carries `favorited`.
  - `client.library.favorite(assetId, favorited?)` stars or unstars a library file by its asset id, an upload too. A file a job made shares its job's favorite, so uploads and generations are one favorites list.
  - `client.favorites` (new, also `@nodaro/sdk/favorites`): `list({ kinds, limit, cursor })` reads every kind of favorite in one list, newest first — generations, uploads, voices, node presets and picker options; `listCatalog(catalog?)`, `addCatalog(catalog, optionId)` and `removeCatalog(catalog, optionId)` keep favorite picker options (styles, looks, moods, camera moves, music genres and moods, instruments, voices, deliveries, Person settings, shot shapes, Style Gallery looks).

- 68bd4e3: "First Remake on us": `UserBalance.firstRemakeOffer` (`{ status, allowed }`), present only while the signed-in account never bought anything and has not used its first Video Remake run (the offer); `VideoRemakeEstimate.firstRemakeOffer` and `TrendEstimate.firstRemakeOffer` (`{ allowed, coverCredits }`), what the offer would cover of that quote. New types `FirstRemakeOfferState` and `FirstRemakeOfferQuote`.
- b681717: `UserBalance.freeVideoLimits` (`{ enabled, maxSeconds }`): the free-credit video limits, present only while they apply to the signed-in account (it never paid). `BillingPlan.freeVideoLimits`: the same limits on the free plan of `billing.plans()`, readable signed out (`null` on a paid plan). Lock the video options the server would refuse (402 `free_video_limit`) with the functions of `@nodaro/shared/free-video-limits`.
- d1b773e: `jobs.update(id, { title?, cover? })` changes one of your results — its name, its cover picture, or both — on any kind of result (a song, a speech take, a sound effect, a video, an image, a dubbing, a Remake run). `cover` is one of your images on Nodaro, `{ assetId }` or `{ url }` (`JobCoverInput`), or `null` to clear it; PNG, JPEG, WebP or GIF, at most 10 MB, 64–8192 pixels on each side. `jobs.rename` keeps working. New `coverUrl` on `Job`, `SharedJob` and `LibraryAsset`: the owner's cover, else the provider's art (a Suno song's), else `null` — the one picture to show for a result.
- baacb23: `GenerateVideoParams` and `TextToVideoParams` take `fps`: the frame rate on a model with a frame-rate setting (LTX 2.5: 24, 25, 48 or 50; default 24, the same price at each). LTX 2.5 Fast runs at most 10 s at 48 / 50 fps or 1440p, and a longer `duration` is priced and sent as 10 s and reported in `adjustments`. Every other model ignores it.
- 1b1edc9: Typed bodies for two video tools on `nodes.run` / `nodes.runAndWait` / `nodes.quote`. `"switchx"` (Relight & Switch) takes `RelightSwitchParams`: the source video, `alphaMode` (`auto`, `fill`, `select`, `custom`), the mask image or mask video, the mask's frame, a reference image and/or a prompt, and `maxResolution` (720 or 1080); `runAndWait` resolves a `RelightSwitchJobOutput`. `"edit-video-pro"` (Nodaro Cloud) takes `EditVideoProParams`: the source video, the span's start and end in seconds (4 to 120 seconds), the prompt, the model (`EditVideoProProvider`) and up to 9 reference images. Both accept `origin` and `sessionId`. `nodes.quote("edit-video-pro", …)` is new on the platform: the most the edit can cost, with a `settles_to_actual` warning; a span the run refuses is refused by the quote too. Each node's limits come back as a `400` with its own code and a sentence to show (`VIDEO_TOO_MANY_FRAMES`, `SOURCE_TOO_LARGE`, `MISSING_STYLE_INPUT`, `MISSING_ALPHA`, `span_exceeds_source`).
- d1b773e: Share links preview better in chats and on social networks. `shares.set(...)` takes an optional `locale` (the interface language the link is shared in, e.g. `"de"`, `"pt-BR"`, `"he"`): the link's preview line is written in it. `Share` gains `locale` (or `null` for English). `SharedJob` gains `toolName` (what a person calls the tool that made it, e.g. `"Song Mashup"`) and `songTitle` (a song's own title, when it has one). All fields are additive.
- dbbbf5d: `client.shares` (also `@nodaro/sdk/shares`): view-only share links to one result (a job), a generation session or a project. `get({ kind, targetId })` reads your link for one of your items (`null` when it was never shared); `set({ kind, targetId, shared, allowCopy? })` turns it on or off — turning it on again brings back the same token, and `allowCopy` omitted keeps its value. `getPublic(token)` and `publicItems(token, { cursor?, limit?, sessionId? })` read what a link shows and work signed out: the result(s), the prompt as it was written, the public model name and the settings (never an address or an id), plus the reference files when the owner allowed copying; a trend run shows as its trend. A link that is turned off, unknown, or whose item is gone answers 404. New types: `ShareKind`, `Share`, `GetShareParams`, `SetShareInput`, `PublicShare`, `SharedJob`, `SharedSession`, `SharedProject`, `SharedReference`, `SharedSettingValue`, `PublicShareItemsParams`, `PublicShareItemsPage`.
- d1b773e: `nodes.run("suno-add-vocals", …)` and `nodes.run("suno-add-instrumental", …)` are typed: `SunoAddVocalsParams` / `SunoAddInstrumentalParams` (and the shared `SunoAddTrackParams`, all from `@nodaro/sdk/nodes`). The song is `uploadUrl` (a direct link to its audio file) or a Suno track made on Nodaro (`taskId` + `audioId`). New optional direction: `style`, `title`, `negativeTags`, `vocalGender` (`"male"` / `"female"`), `styleWeight`, `weirdnessConstraint`, `audioWeight` (0 to 1), and on Add Vocals `prompt` (the lyrics, or a direction for the voice). With no `style`, the original song's style is used when it is a Suno song of your own; otherwise the call answers `400 suno_add_track_style`. The price does not change with these fields.
- d928f4b: Video Remake's Face chip: a person role takes `face?: "new" | "original"` (`VideoRemakePersonRole.face`; from the picture, the default, or from the video, which keeps the person's own face), and `client.videoRemake.styleChoice()` answers `roleFace?: boolean`, whether this deployment's engine keeps faces (absent from an older server: treat it as `false`; elsewhere `face: "original"` is refused 409 `engine_unsupported`). A trend slot's chips (`TrendChips`, `TrendChipKey`) take `face` too, listed only on a trend that offers it where the engine keeps faces.
- 2143bb3: Video Remake's Flash choices: Nodaro Prism Flash (`engine: "nodaro-prism-flash"`) and Nodaro Pulse Flash (`engine: "nodaro-pulse-flash"`), each its engine's run on the faster, lower-cost model of the same family at that model's own price, offered only where `styleChoice()` answers `flash` true for the engine (elsewhere a request naming one is refused 409 `flash_not_offered`). `@nodaro/shared/models` adds `VIDEO_REMAKE_FLASH_ENGINES`, `VIDEO_REMAKE_FLASH_ENGINE_NAMES`, `NODARO_MOTION_ENGINE_OF_FLASH`, `VIDEO_REMAKE_FLASH_RESOLUTIONS`, `videoRemakeFlashEngineOf`, `videoRemakeFlashEngineFrom` and `nodaroMotionEngineOfFlash`; the SDK adds `VideoRemakeFlashEngine` and `VideoRemakeEngineChoice` (taken by `run` / `estimate` and answered by `estimate()`), `VideoRemakeStyleChoice.flash`, and the error codes `flash_not_offered` and `flash_model_unsupported`; `castSwapEngineOfRun` reads a Flash choice as its engine's run.
- cb70b92: Video Remake checks a request's words before a run: `videoRemake.intent(params)` (`POST /v1/video-remake/intent`, free, signed in, 12 calls a minute per account) takes the same body as `estimate()` and `run()` and answers `{ checked, fits, code? }` (`VideoRemakeIntentCheck`): whether the typed words (`prePrompt`, `postPrompt`, a custom style) ask for something Video Remake does, and when they do not, a `code` saying what they ask for instead. It never refuses a run: `checked: false`, an error, a timeout (10 s by default, `options.timeoutMs` for another) and an unknown code all mean "go ahead", and the check answers `checked: false` wherever the deployment has it switched off. A run that went ahead after a `fits: false` answer may say so with the new optional `intent: { code, action: "continued" | "unserved" }` on `run()`. New types, also from `@nodaro/sdk/video-remake`: `VideoRemakeIntentCheck`, `VideoRemakeIntentCode`, `VideoRemakeIntentPopupCode`, `VideoRemakeIntentReportedCode`, `VideoRemakeIntentAction` and `VideoRemakeRunIntent`.
- fbff039: Video Remake plans the roles of a 3D previz clip: `videoRemake.planRoles()` takes `clipKind: "footage" | "previz"` and `previz` (`VideoRemakePrevizOptions`), as `run()` and `estimate()` do. With `clipKind: "previz"` each planned role comes back as a previz run's role: `name` is the locator of its model in the clip and `subject`, where one could be had, says who or what the model becomes. Send the roles to `estimate()` and `run()` as they are, with the same `clipKind`. `styleChoice()` answers `planRolesPreviz` (one boolean): send `clipKind` to `planRoles()` only where it is `true` (a server that does not plan such a clip refuses the field, 400 `validation_error`). `VideoRemakePlanRolesRefusalCode` gains the previz refusals a plan can answer: `previz_not_available`, `previz_needs_prism`, `previz_needs_clip_kind`, `previz_role_needs_locator` and `previz_not_for_trends`.
- 47b5fc5: Video Remake plans roles from the prompt: `videoRemake.planRoles({ videoUrl, prompt, images, engine?, roles?, references?, preview?, previewStart? })` (`POST /v1/video-remake/plan-roles`, free, signed in, 6 calls a minute and 60 a day per account) reads a request in the person's own words and 1–30 loose reference images (the request may be empty or left out: the images alone are enough) and answers `{ prompt, roles, decisions?, references, postPrompt, removed, unresolved }` (`VideoRemakePlannedRoles`): the new roles and fixed references exactly as `run()` and `estimate()` take them, the rest of the request as the run's `postPrompt`, every image it could not place with why (`unresolved`), and how each role was decided (`decisions`, one per role: `{ role, basis: "request" | "inferred", evidence?, confidence?: "clear" | "guess", alternatives? }`). `styleChoice()` answers `planRoles` (one boolean): offer it only where it is `true`. New types, also from `@nodaro/sdk/video-remake`: `VideoRemakePlanRolesParams`, `VideoRemakePlannedRoles`, `VideoRemakePlanRolesUnresolved`, `VideoRemakePlanRolesUnresolvedReason`, `VideoRemakePlanRolesDecision` and `VideoRemakePlanRolesRefusalCode` (`plan_roles_not_available`, `image_unreadable`, `clip_out_of_range`, `preview_out_of_range`, `video_unreadable`, `plan_roles_failed`).
- 276d736: `videoRemake.previews({ locale })` (`GET /v1/video-remake/previews`, public) lists the before-and-after previews Nodaro's pages show of what Video Remake does, in their order: each `{ id, kind, title, caption, sourceUrl, resultUrl, sweepUrl, stackedUrl, posterUrl, stackedPosterUrl, href }` (`VideoRemakePreview`, also from `@nodaro/sdk/video-remake`). `kind` is `restyle`, `motion`, `object`, `background` or `edit`; `title` and `caption` are in `locale` (English when left out, unknown, or without copy in that language); `sweepUrl` shows the original wiping into the result and `stackedUrl` the original above the result, with `posterUrl` and `stackedPosterUrl` still frames of each; `href` is a path on the Nodaro tools site. The list is empty on a deployment that does not show Nodaro's previews, or one without Video Remake. No sign-in needed; the answer may be up to five minutes old.
- a5cc133: Video Remake takes a 3D previz clip: `videoRemake.run()` and `videoRemake.estimate()` take `clipKind: "footage" | "previz"` (`VideoRemakeClipKind`; left out: an ordinary clip, as before). A previz clip (simple untextured models moved and filmed as the video to make will be) is rendered into the run's look instead of edited: its art style or custom style, else real-world live-action footage. On such a run each role's `name` is the locator of its model in the clip (`"the pink model"`), its new optional `subject` says what it is (`"the detective"`), and `previz: { lighting?: boolean, sound?: "clip" | "generated" }` (`VideoRemakePrevizOptions`) says whether the clip's lighting is followed and whose sound the result has. Nodaro Prism only, no draft and no Full Quality. `styleChoice()` answers `previz` (one boolean): offer it only where it is `true`. New types, also from `@nodaro/sdk/video-remake`: `VideoRemakeClipKind`, `VideoRemakePrevizOptions`, `VideoRemakeRolePrevizSettings` and `VideoRemakePrevizRefusalCode` (`previz_not_available`, `previz_needs_prism`, `previz_not_for_trends`, `previz_no_draft`, `previz_role_needs_locator`, `previz_needs_clip_kind`, `previz_no_full_quality`).
- a6fe823: `client.videoRemake.sideBySide(jobId)` (`POST /v1/video-remake/:jobId/side-by-side`): a finished run's original clip and its result in one video, the result's sound, "Original" / "Remake" labels. Answers `{ status: "making" | "waiting" }` until the file is rendered, then `{ status: "ready", url, fileName, width, height, layout }`. New type `VideoRemakeSideBySide`.
- 72ffe70: Video Remake's upscale choice. `videoRemake.run()` and `estimate()` take `upscale: "off" | "next"`: `"next"` delivers the finished video upscaled to the next size (480p to 720p, 720p to 1080p). Left out, a run is upscaled where the choice is offered and not elsewhere. It is not offered on 1080p runs, drafts or trend runs, or where the deployment has not turned it on; a `"next"` sent there runs as `"off"`. The estimate now answers `resolution` (the engine's size), `outputResolution` (the size delivered), `upscale` (the choice the run would be made with), `upscaleOffered` and, on a `"next"` run, the price in `breakdown.upscale`. `styleChoice()` answers `upscaleChoice`, whether the deployment takes the choice at all. New types `VideoRemakeUpscaleChoice`, `VideoRemakeUpscaleOutcome` and `VideoRemakeJobOutput` (a completed job's `outputResolution`, and `upscale: "applied" | "skipped"` on a `"next"` run).
- d3773ac: `workflows.viewLink` — a workflow's read-only view link: a page of its canvas (its nodes, their results, prompts and notes) that anyone holding the link opens without signing in, at `/view/<token>`, and an embed of the same canvas for an iframe on another site, at `/embed/view/<token>`. `get`, `enable({ locale? })`, `update({ indexable })` (whether search engines may index it, on by default), `saveExport({ includeAssets })` / `removeExport` (a frozen copy of the workflow viewers can download and import into their own account) and `disable` are for the workflow's creator; `read(token)` and `readExport(token)` take no credential. Separate from the presentation link, which lets a viewer run the workflow. New types `WorkflowViewLink`, `WorkflowViewExportState`, `PublicWorkflowView`, `EnableWorkflowViewLinkInput`.

### Patch Changes

- d1b773e: Favorites documentation: `client.favorites.list()` can return a page with fewer items than `limit`, even none, while `nextCursor` is set — page on `nextCursor` until it is `null`. `client.library.list({ favorited })` and `client.library.favorite()` describe the Trash rule (a job's favorite counts while the job is out of the Trash; a file whose job is in the Trash has its own star) and that sending the wanted state is idempotent. `client.favorites.addCatalog()` notes the cap of 1000 favorite options.
- e692c85: `LlmChatParams.referenceFileUrls` documents the models that read files now: GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.2 Astra, Gemini 4 Hydrogen and Gemini 4 Neon. Gemini 4 Neon takes at most 10 attachments of any kind in one call (`400 too_many_attachments` above that).
- f8d7ef1: `client.library.list({ q })` also finds a generated song by its title: a word may match the file's name or the name the file is shown by (`metadata.name`), which a song's Library file now carries. The doc comments of `ListLibraryParams.q` and `LibraryResource` say so; no type changes.
- 4dafbea: `videoRemake.planRoles()` now waits 200 s by default, whatever the client's `timeoutMs`: the plan and the checks the server runs on it can take up to about three minutes. Pass a second argument `{ timeoutMs?, signal? }` to wait another time or to cancel.
- f85099a: Video Remake quotes may name an `upscale` part: a Topaz video upscale of the result, scaled back to the run's resolution, added when the deployment's setting runs that step for a Precise Nodaro Prism run (and for a draft's Full Quality at 1080p). `VideoRemakeEstimate.breakdown.upscale` and `VideoRemakeFullQualityEstimate.breakdown.upscale` type it; the CLI labels it "Topaz upscale".
- bbc702f: `SharedJob` (`client.shares.getPublic()` / `publicItems()`) gains `displayPrompt?: string | null`: the shared prompt as a person reads it, each reference token shown as the name on its pill — `@maya:1` → `@Maya`, `@image-1:1:background` → `@Image 1` when the reference has no name of its own, `{video:1:clip}` → `@clip`. Show it on a share page; `prompt` stays exactly as sent, for reuse. `null` for a trend run, absent from an older server.
- 7ec10b6: Video Remake's Flash choices go by their full names: `VIDEO_REMAKE_FLASH_ENGINE_NAMES` now reads "Nodaro Prism Flash" and "Nodaro Pulse Flash", and the SDK's comments name them the same way. The engine ids (`nodaro-prism-flash`, `nodaro-pulse-flash`) are unchanged.
- 6e7936b: Video Remake: a run's roles share one limit. `VideoRemakeParams.roles` takes at most 15 roles in all, in any mix of person, pet, product and location roles (it was at most 6 person, 1 location, 3 pet and 3 product roles). More than one location role is allowed, each naming a different setting of the video; two with the same name, or two left unnamed, are refused with `place_roles_need_names`. The 30 images of a run are counted as sent: a role whose pictures are prepared sends one. A run whose preparation fails and whose own pictures then pass the engine's limit fails (the run's own fee is refunded; the pictures already prepared stay charged): with the code `too_many_images_prism` on Nodaro Prism, `too_many_images` on Nodaro Pulse. A previz clip takes several location roles too. A trend's run is unchanged. The doc comments of `VideoRemakeParams.roles` and of the resource's refusals say so; no type changes.
- f64e726: `client.videoRemake.sideBySide(jobId)`: each half is the result's size up to a 1080p picture's pixels (a 4K result is scaled down, its shape kept; `width` / `height` are the file's). A developer app's token needs `jobs:read` and a `:write` or `:execute` scope (403 `insufficient_scope`).
- Updated dependencies [b7f2997]
- Updated dependencies [b681717]
- Updated dependencies [44bf5f0]
- Updated dependencies [e692c85]
- Updated dependencies [0fea0d0]
- Updated dependencies [f4f9f3b]
- Updated dependencies [baacb23]
- Updated dependencies [baacb23]
- Updated dependencies [6b5c7ca]
- Updated dependencies [8c4259a]
- Updated dependencies [d1b773e]
- Updated dependencies [2143bb3]
- Updated dependencies [7ec10b6]
- Updated dependencies [b7f2997]
  - @nodaro/shared@3.73.0
  - @nodaro/prompts@1.60.1

## 2.78.0

### Minor Changes

- 73f23e8: `refineFromVideoUrl` is removed from `GenerateObjectMotionInput` and `GenerateCreatureMotionInput` (`objects.generateMotion()`, `creatures.generateMotion()`). The option could not run: a motion clip is made from `sourceImageUrl` on an image-to-video model, and none of the models these routes accept takes a clip as its source, so a request that set it failed. `POST /v1/generate-location-motion`, `/v1/generate-object-motion` and `/v1/generate-creature-motion` now refuse a body that sends it with a 400 `validation_error` (path `refineFromVideoUrl`) before anything is reserved. Code that sets the field no longer type-checks: drop it. To keep a clip's motion, camera and timing and change what is in it, use Video Remake (`client.videoRemake`, `POST /v1/video-remake`); to edit a clip by instruction, `POST /v1/video-to-video`. A request without the field is unchanged.
- c9dce77: Tighten Episode takes `tightness` (`"light" | "standard" | "tight"`), how far long pauses are shortened: light shortens pauses over 600 ms to 350 ms, standard (the default) pauses over 350 ms to 220 ms, tight pauses over 250 ms to 150 ms. It is on `TightenEpisodeInput` (`client.edit.tightenEpisode` and `client.edit.estimateTightenEpisode`) and on `nodaro edit tighten-episode` as `--tightness`.
- a859468: `videoRemake.artStyles({ locale })` (`GET /v1/video-remake/art-styles`, public) lists the art styles the Video Remake page's art style picker offers, in its order: each `{ id, label, clipUrl, stillUrl }` (`VideoRemakeArtStyle`, also from `@nodaro/sdk/video-remake`). `id` is a run's `direction.style`, `label` the style's name in `locale` (English when left out, unknown, or not named in that language), `clipUrl` a short preview clip and `stillUrl` a still cut from it, both absolute. The list is empty on a deployment that does not show Nodaro's previews, or one without Video Remake or its art styles. No sign-in needed; the answer may be up to five minutes old.

  `@nodaro/shared/i18n` exports `STYLE_SIDECAR_LOADERS`: the `style` catalog's locale sidecars as lazy loaders for `registerSidecarLoaders`, for a host with no bundler glob of its own (a Node server). Each language stays its own chunk.

- 8801c82: Video Remake takes a custom style: `direction: { customStyle: "<text>" }` on `videoRemake.run()` and `estimate()` gives the style in your own words in place of a catalog art style (`direction: { style }`; never both), at most 600 characters, on Nodaro Prism. `videoRemake.describeStyle({ imageUrl, note? })` (`POST /v1/video-remake/describe-style`, free, signed in, 10 calls a minute per account) answers `{ text, medium?, tones? }` (`VideoRemakeDescribedStyle`): an image's visual style in words, ready to send as `customStyle`. `styleChoice()` answers `customStyle` per engine: offer it only where it is `true`. New types, also from `@nodaro/sdk/video-remake`: `VideoRemakeArtStyleDirection`, `VideoRemakeCustomStyleDirection`, `VideoRemakeDescribeStyleParams`, `VideoRemakeDescribedStyle`, `VideoRemakeStyleMedium`, `VideoRemakeStyleTones` and `VideoRemakeCustomStyleRefusalCode` (`custom_style_with_art_style`, `custom_style_empty`, `custom_style_too_long`, `custom_style_not_available`, `image_unreadable`, `describe_style_failed`, `style_not_described`).
- 0602c24: The default Video to Video model is now Seedance 2.5 Edit (`seedance-2-5`), which edits the clip by instruction and keeps its length and aspect ratio. A `POST /v1/video-to-video` request, an MCP `modify_video` call, an SDK `nodes.run("video-to-video", …)` call or a Video to Video node that names no model runs it, including a node saved earlier with no model: it needs a prompt (the edit instruction) and a 4–30 second clip, renders at 480p unless a resolution is given, and is priced as a Seedance 2.5 edit. Wan 2.6 (`wan`) and Wan 2.6 Flash (`wan-flash`) stay selectable and unchanged; they make a new clip featuring the input video's subject and are no longer a default.

  `@nodaro/shared/models`: `DEFAULT_VIDEO_TO_VIDEO_PROVIDER` is `"seedance-2-5"`; new `videoToVideoProviderOf(named)` (the model a request or node runs on: the one it names, else the default) and `QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER` (`"wan"`: the model of a `video-to-video` job queued earlier with no provider).

  `@nodaro/prompts`: the six Video to Video look presets (Anime, Claymation, Cyberpunk Neon, Oil Painting, 3D Animated, Watercolor) run on `seedance-2-5`, and the node's preset group "Restyle Looks" is renamed "Looks"; the Wan prompt guidance points an edit at an edit model and a restyle at Video Remake.

  `@nodaro/sdk`: `VideoToVideoParams.provider` documents the new default. To restyle a clip (keep its motion, camera and timing, change the art style) use `client.videoRemake.run({ …, direction: { style } })`.

- 0bc2a4f: `nodes.run("video-to-video", …)` takes Video Remake's two engines as named providers, `"nodaro-prism"` and `"nodaro-pulse"` (`VideoToVideoRemakeParams`). For these the platform starts no job: the call resolves a `VideoToVideoRemakeQuote` (`quoteOnly: true`, Video Remake's quote, and the body to pass to `client.videoRemake.run`). Every other call is typed and answered as before, and a request naming no provider still runs the default. New exports: `VideoToVideoRemakeParams`, `VideoToVideoRemakeQuote`, `VideoToVideoRemakeRun` and the guard `isVideoToVideoRemakeQuote`. `nodes.quote("video-to-video", …)` accepts the same providers, and `nodes.runAndWait` rejects them with `quote_only_provider` before anything is sent.

### Patch Changes

- Updated dependencies [a859468]
- Updated dependencies [0602c24]
- Updated dependencies [ff7a56e]
  - @nodaro/shared@3.72.0
  - @nodaro/prompts@1.60.0

## 2.77.0

### Minor Changes

- 9574d1f: `edit.tightenEpisode` and `edit.speakerLayout` take `speakerNames` (speaker label → the name to show): the job keeps the names and returns them on `output_data.speakers[].name`, and the run itself never reads them. The results of the podcast runs are typed and exported from `@nodaro/sdk/edit`: `ClipPackClip` / `ClipPackOutputData` (each clip's `sourceStartMs`, `sourceEndMs` and `sourceSpans` in the recording, and `failedClipList`, the clips that could not be rendered, as `ClipPackFailedClip`) and `UseCaseSpeaker` / `TightenEpisodeOutputData` / `SpeakerLayoutOutputData` (`speakers`, with each one's `talkMs`). Every field is optional: a run that finished before them has none.
- 119eb24: `edit.podcastPack(input, options?)` runs several podcast tools (Tighten Episode, Chapters, Trailer, Clip Pack, Speaker Layout) on one recording for one price, set by the recording's length with every chosen tool included, and `edit.estimatePodcastPack(input)` quotes it with nothing created or charged. The input takes the recording once (`mediaUrl` or `mediaUrls`, with `masterAudioUrl` and `cameras`), `speakerNames`, and `tools`: each tool's own settings, typed as what its own method takes without the recording fields. The answer names the pack's job and each tool's job, plus any tool that did not start; an `Idempotency-Key` retry answers `{ jobId, deduped: true }`. A tool that fails is continued free with `continueUseCase`. New exports from `@nodaro/sdk/edit`: `PODCAST_PACK_TOOLS` and the `PodcastPack*` types. `edit.startPodcastPackTool(packJobId, tool)` starts, free and once per tool, a tool the pack paid for that did not start (`PodcastPackToolStarted`).
- 6b43b7b: Replace Audio (Nodaro Cloud): `@nodaro/sdk` adds `media.replaceAudio(input, options?)` — `POST /v1/replace-audio`, keep a video's speech and replace its music (or all its sound) as one job, the music a file or a prompt — with the `ReplaceAudioInput`, `ReplaceAudioOutput` and `ReplaceAudioRunStep` types. `@nodaro/shared` counts the `replace-audio` node among the video producers, so its output connects wherever a video goes.
- 2c1fbf6: Trends: `TrendDetailSlot.emptyFill` says, on each optional slot of a trend's page, what a run takes when you leave that slot empty: `"default"` (its original look, `defaultImages`), `"example"` (the chosen example's pictures for it; none when that example has none) or `"original"` (no pictures: the role stays as in the original). Absent on a required slot. The doc comments state the rule behind it: an empty optional slot takes its original look when it has one, whatever its kind; without one, a person takes the chosen example's pictures and a place, product or pet stays as in the original. A Full depth trend never uses an example, and a trend that hides its original fills every such slot from the example.
- 18485e3: `videoRemake.advanced()` (`GET /v1/video-remake/advanced`, public) answers `{ show: boolean }` (`VideoRemakeAdvanced`, also from `@nodaro/sdk/video-remake`): whether the Video Remake page shows `prepareReferences` and `prePrompt` under its Advanced options, `false` until Nodaro turns them on. It describes the page only: `run()` and `estimate()` take both fields as sent. No sign-in needed; the answer may be up to a minute old.

### Patch Changes

- 1465e79: Trends: the doc comments on `TrendDetailSlot.defaultImages`, `TrendDetailSlot.emptyFill` and `TrendRunDisplaySlot.fromDefault` say that on a trend that hides its original, an optional slot left empty takes the pictures of the example shown as the original, served as that slot's `defaultImages` with `emptyFill: "default"`. No type changed.
- Updated dependencies [2b8f8b5]
- Updated dependencies [e1e0748]
- Updated dependencies [21718eb]
- Updated dependencies [f9f120e]
- Updated dependencies [2b8f8b5]
- Updated dependencies [9574d1f]
- Updated dependencies [6b43b7b]
- Updated dependencies [2b8f8b5]
- Updated dependencies [e42ff95]
  - @nodaro/shared@3.71.0
  - @nodaro/prompts@1.59.1

## 2.76.0

### Minor Changes

- 42d0e86: `uploads.uploadLarge(file, { filename, onProgress, signal, concurrency })` uploads a file of any size, choosing the lane by size. A file of `UPLOAD_MAX_BYTES` (500 MB, `POST /v1/upload`'s limit, now exported) or less goes through `uploads.upload` exactly as today. Only a bigger video or audio file goes straight to the platform's storage in parts (`POST /v1/uploads/large/start`, one `PUT` per part, `POST /v1/uploads/large/complete`). That large lane is limited by length instead of size: a file longer than 30 minutes rejects with the new `MediaTooLongError` (HTTP 422 `media_too_long`). Parts go three at a time by default, a failed part is tried twice more, and a failure or cancel aborts the upload. A file over 500 MB on a server without the lane (409 `large_upload_unavailable`, or 404 on an older server) throws the new `LargeUploadUnavailableError`.
- 5471b09: `TrendDetailSlot.defaultImages`: an optional slot's original look, 1–3 https pictures of that role as it is in the trend's original, when the trend has them (absent on a required slot and on a trend that hides its original). `client.trends.get()` returns it, so an app can show it on an empty slot.
- 7430094: `client.videoRemake` (also `@nodaro/sdk/video-remake`) is Video Remake, formerly Nodaro Motion, calling `/v1/video-remake`: `run`, `estimate`, `styleChoice`, `fullQualityEstimate` and `fullQuality`, with its types named `VideoRemake*`. Its engines are `VideoRemakeEngine`: `"nodaro-prism"` (Nodaro Prism) and `"nodaro-pulse"` (Nodaro Pulse); `estimate()` answers the engine by its current id whichever id the server named, and a request still takes every earlier id (`VideoRemakeEngineLegacyId`, deprecated). `client.castSwap`, `CastSwapResource` and every `CastSwap*` type stay as deprecated aliases of the same resource and types.

### Patch Changes

- Updated dependencies [a3cfe3e]
- Updated dependencies [d8be278]
- Updated dependencies [eab674d]
- Updated dependencies [1a93a78]
- Updated dependencies [7430094]
  - @nodaro/shared@3.70.0

## 2.75.0

### Minor Changes

- f8353e9: Buy inside your own page. `billing.checkout()` and `billing.loadCredits()` take `uiMode: "embedded"` (the new `BillingUiMode`; absent or `"hosted"` is the Stripe Checkout page, as before) and then answer `{ url: null, clientSecret, sessionId }` (a load adds `credits`) for Stripe's embedded Checkout, which never redirects. `billing.plans()` gains `stripePublishableKey` (`string | null`; `null` means the deployment has no embedded form: use the page). The new `billing.checkoutStatus(sessionId)` answers `{ status, paymentStatus, mode, granted }` (`BillingCheckoutStatus`) for one of your own sessions; poll it after the form completes until `granted` is true.
- 97adf73: `billing.checkout()` and `billing.loadCredits()` take `replacesSessionId`: an earlier Checkout session of yours (an embedded form's `sessionId`) that the new one replaces. The platform expires it first, so the two are never payable at once. A `NodaroError` with status 409 and code `checkout_already_complete` (that purchase is paid) or `checkout_in_progress` (its payment is being confirmed) means nothing new was started.
- 35eaf48: `billing.checkoutStatus()` answers `paymentUnderWay`. `true` means a `checkout()` or `loadCredits()` naming that session as `replacesSessionId` would be refused `checkout_in_progress`. `false` means no submitted payment is seen on the session; a replacement can still be refused, so after a `checkout_in_progress` ask again once the status reads `open` with `paymentUnderWay: false`, or `expired`, and then only on the person's action or with spaced retries. The field is optional in `BillingCheckoutStatus`: an older platform leaves it out. A `replacesSessionId` that names a session of another purchase (a pack's session for a plan, another pack, another load amount) is now a `NotFoundError` with code `checkout_session_not_found`, as for a session that is not yours.
- 4dfc210: `nodes.run("video-to-video", …)` accepts `provider: "seedance-2-5-flash"`, the Seedance 2.5 Flash edit: it edits the whole clip by instruction, takes up to 10 reference images, 5 reference videos and 5 reference audio clips, and a request over those caps is refused before any credits are held.
- 77e190d: The welcome popup can open again after a close without an answer. `balance().welcomeOffer` gains the optional `popupDue`: open the popup by itself now, decided by the server (the grant is unclaimed, "Maybe later" was never answered, and the popup has opened by itself fewer than three times, none of them in the last 24 hours). `popupSeen` stays, as `!popupDue`, for apps written before it; a server released before `popupDue` leaves it out, so read `popupDue ?? popupSeen === false`. `client.credits.markWelcomeOfferSeen(event?)` takes the new `WelcomeOfferSeenEvent`: `"shown"` when the popup opened by itself (counts one showing while the popup is due; a second within 24 hours, or one after "Maybe later" or the third showing, is not counted), `"later"` when the user answered "Maybe later" (it does not open by itself again). A close without an answer (the ×, Escape, a click outside) is reported by not calling it, and an app should not open the popup by itself twice in one visit. Called with no event it sends no body, which the server reads as `"later"`, so existing calls keep their meaning. To adopt: open the popup on `popupDue ?? popupSeen === false` instead of `!popupSeen`, call `markWelcomeOfferSeen("shown")` when it opens by itself and `markWelcomeOfferSeen("later")` on "Maybe later", and stop calling it on other closes.

### Patch Changes

- 85c61d0: `BillingSubscription.status` can be `"unpaid"`: a subscription whose payment retries ended without payment.
- Updated dependencies [d8585f8]
- Updated dependencies [977e316]
- Updated dependencies [c237040]
- Updated dependencies [c237040]
- Updated dependencies [81d852e]
- Updated dependencies [cb7abbe]
- Updated dependencies [dfc544b]
- Updated dependencies [dfc544b]
- Updated dependencies [4dfc210]
- Updated dependencies [4dfc210]
  - @nodaro/shared@3.69.0
  - @nodaro/prompts@1.59.0

## 2.74.0

### Minor Changes

- c0cfbcb: `LlmChatParams` (`nodes.run("llm-chat", …)`, `POST /v1/llm-chat/generate`) gains `referenceVideoFps`: the frames sampled per second of each reference video (above 0, up to 24; a model reads 1 frame per second when it is left out). It needs `advancedMode: true` on a Gemini model, because only the provider's own API carries a sampling rate; without it the call answers `400 video_fps_needs_advanced_mode`. More frames are more input tokens, charged at the model's rate as the rest of the prompt is.
- b68bbb5: `ConnectedApp` (`client.connectedApps()`) gains an optional `grantedBy: "assertion_exchange"`, present on a grant an app obtained through the MCP assertion exchange — a deployment's own application getting MCP tokens for the user from its sign-in, with no consent screen (`POST /v1/oauth/token` with the `urn:ietf:params:oauth:grant-type:jwt-bearer` grant, where a deployment turns it on). Absent on every grant the user approved on a consent screen, so existing code is unaffected.

### Patch Changes

- ba63f74: Docs: a picker option's `imageUrl` / `imageLargeUrl` (`pickerCatalogs`, `catalogs`) and a factory preset's `previewUrl` / `previewUrls` (`presets.listFactory`, `presets.listFactoryGroups`) may be a path on the deployment's own site (`/brand/…`) when the deployment ships its own pictures there. Resolve such a path against the address you call the API at (`new URL(imageUrl, baseUrl)`); a page served by that site can use it as it is. The types are unchanged (`string`).
- Updated dependencies [edc1b7d]
- Updated dependencies [da4cd42]
- Updated dependencies [da4cd42]
- Updated dependencies [da4cd42]
- Updated dependencies [ba63f74]
- Updated dependencies [ba63f74]
  - @nodaro/shared@3.68.0
  - @nodaro/prompts@1.58.1

## 2.73.0

### Minor Changes

- dbd380c: A `dubbing` resource (also `@nodaro/sdk/dubbing`) for a dub after it is made. `dubbing.get(jobId)` (`GET /v1/dubbing/:jobId`) answers its `DubbingStructure`: the original lines, every language with its lines and status, the speakers, what can be done to it now (`capabilities`) and what adding a language is charged. `dubbing.captions(jobId, { language, format })` (`GET /v1/dubbing/:jobId/captions`) answers the text of an SRT or WebVTT file for one language, or for the original speech with `language: "source"`. Both are free, and only the account that made the dub reads it. `dubbing.addLanguage(jobId, { targetLanguage, confirmationId? })` (`POST /v1/dubbing/:jobId/languages`) adds a language to the dub and answers the job that delivers it; it is charged per started minute of the dub, at the price `get()` names. `dubbing.create(input)` starts a dub: the same call as `voices.dub(input)`, which stays. A refusal is a `NodaroError` whose `code` is a `DubbingErrorCode` (`dubbing_not_ready`, `dubbing_language_not_found`, …). The dubbing types are exported from the SDK, so typing a dub needs no second dependency.
- 1df1b24: `ModelSummary` (from `client.models.list()`, `GET /v1/models`) types `defaultResolution?: string`: the size a request that names no `resolution` lands on, where the model declares one (`"1K"` on FLUX 3 Klein, `"2K"` on Seedream 5.5 and MiniMax H3 Image, `"720p"` on PixVerse V6 Max). Absent on every other model and on an older server.

### Patch Changes

- b77923a: `GenerateVideoParams.characterReferences` documents that a character's `videoUrl` is priced like an image subject on both Kling 4.0 and Kling 4.0 Flash, so it adds nothing.
- dbd380c: `TranscribeTargetLanguage`, the type of `audio.transcribe`'s `targetLanguage`, is exported from `@nodaro/sdk` and `@nodaro/sdk/audio`, beside `TranscribeProvider`.
- acbe602: `BillingSubscription.status` can be `"incomplete_expired"`: a subscription whose first payment never arrived.
- Updated dependencies [dbd380c]
- Updated dependencies [2dab02e]
- Updated dependencies [2dab02e]
- Updated dependencies [1df1b24]
- Updated dependencies [1df1b24]
- Updated dependencies [b77923a]
  - @nodaro/shared@3.66.0
  - @nodaro/prompts@1.58.0

## 2.72.0

### Minor Changes

- 564ee46: `voices.textToDialogue` takes Google's Gemini speech models as `provider` (`gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts`, `gemini-2-5-pro-tts`) for a dialogue of one or two speakers, each line's `voice` one of the model's own named voices (a `400` otherwise, before anything is charged). New optional fields: a line's `styleDirection` (3.8: how that line is spoken), `speakers` (3.1 / 2.5: each voice's style, pace, accent and audio profile) and `fillerWords` (3.8, two speakers). ElevenLabs Dialogue v3 stays the default. `outputFormat` picks the file on a Gemini model, as on `textToSpeech`: `mp3_44100_128` (the default), `mp3_44100_192` or `wav_24000`, at the same credits; the ElevenLabs dialogue models deliver the default MP3 only. For ElevenLabs dialogue callers: a non-default `outputFormat`, or a malformed or duplicated `speakers` entry, is now a `400` naming the field, where it was dropped before.
- 564ee46: `TextToSpeechParams.replica` and a dialogue speaker's `replica` (`voices.textToDialogue`): on `gemini-3-8-flash-tts`, speak in a person's own voice cloned for this request alone and not saved, from two real WAV recordings of the same adult given as https links — a 10–30 s reference and a consent recording of the same person reading the consent sentence (`REPLICA_CONSENT_SENTENCE`). No extra charge. A recording the platform cannot take, or a model that does not clone, is a `400` before anything is charged. A clone must carry `consent: true` (`TtsReplicaRequest`): the caller's confirmation of `REPLICA_CONSENT_ATTESTATION`, the sentence the editor's consent checkbox shows; without it the request is a `400` before anything is read or charged.
- 564ee46: `TextToSpeechParams` takes Google's Gemini speech models as `provider` (`gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts`, `gemini-2-5-pro-tts`) and their style direction: `styleDirection` (free text on 3.8; one of the model's styles on 3.1 / 2.5), `pace`, `accent` and `audioProfile` (3.1 / 2.5). A Gemini model speaks only its own named voices: `voice` must be one of them (a `400` otherwise, before anything is charged), and none runs the model's default. `voices.list({ model })` answers a Gemini model's voices (the premade list as before without `model`, or with an ElevenLabs one).
- e53282b: `nodes.run("llm-chat", params)` is typed: `LlmChatParams` (from `@nodaro/sdk/nodes`), including `referenceFileUrls` — up to 5 public links to PDF documents a model that reads files (GPT-6.1 Terra) reads with the prompt. A file on another model, or one that is not a PDF, cannot be read or is past a limit, answers `400` before any credits are held.

### Patch Changes

- af8d59a: `GenerateVideoParams.characterReferences` documents `videoUrl` on Kling 4.0 and Kling 4.0 Flash: a 3–8 s single-shot clip of the character makes the entry a subject built from that video (at most 3 per request), billed as one of the run's reference videos. The field itself comes from `@nodaro/shared`'s `VideoCharacterReference`.
- 70a48ec: `GenerateVideoParams.characterReferences` documents how a character's `videoUrl` is priced on each model. Kling 4.0 bills it as a reference video. Kling 4.0 Flash prices it like an image subject, so it adds nothing.
- Updated dependencies [564ee46]
- Updated dependencies [564ee46]
- Updated dependencies [564ee46]
- Updated dependencies [564ee46]
- Updated dependencies [564ee46]
- Updated dependencies [b26c865]
- Updated dependencies [af8d59a]
- Updated dependencies [70a48ec]
- Updated dependencies [e53282b]
- Updated dependencies [d8f8e4a]
- Updated dependencies [e53282b]
- Updated dependencies [60b1f87]
- Updated dependencies [8903a09]
  - @nodaro/prompts@1.57.0
  - @nodaro/shared@3.65.0

## 2.71.0

### Minor Changes

- b46bdac: `media.addCaptions` takes `transcribeProvider: "nemotron-3-5-transcribe"` (NVIDIA Nemotron 3.5 Transcribe, always with word timings). A render that transcribes on it is one charge, the render plus the video's started minutes: the video (an https link to a public host, up to 60 minutes) is measured before anything is held, and the run is charged for the length the model decoded (up or down; a video whose length cannot be read holds 60 minutes). Anything but an https link to a public host, or a video over 60 minutes, is a `400` before anything is charged. Nemotron's own file-size limit does not apply to the video: only its audio track is sent for transcription.

### Patch Changes

- e29fbbb: `ImageToImageParams.referenceImageUrls` names FLUX 3 Klein's limit beside Seedream 5.5's: 9 reference images beside the source (10 in all).
- Updated dependencies [b46bdac]
- Updated dependencies [68f8354]
- Updated dependencies [68f8354]
- Updated dependencies [a4d8274]
- Updated dependencies [a4d8274]
- Updated dependencies [725cad1]
- Updated dependencies [725cad1]
- Updated dependencies [e29fbbb]
- Updated dependencies [9ed060b]
- Updated dependencies [d07e7f3]
- Updated dependencies [62f0aaf]
- Updated dependencies [13f8275]
- Updated dependencies [f6944b4]
- Updated dependencies [62f0aaf]
- Updated dependencies [bcf7072]
- Updated dependencies [9ed060b]
  - @nodaro/shared@3.64.0
  - @nodaro/prompts@1.56.0

## 2.70.0

### Minor Changes

- daf4108: `audio.transcribe` takes `provider: "nemotron-3-5-transcribe"` (NVIDIA Nemotron 3.5 Transcribe: 40 languages detected automatically, word timings with a speaker per word when `wordTimestamps: true`) and a new `targetLanguage` (a `TranscribeTargetLanguage`, exported beside `TranscribeProvider`): on that engine only, it translates the speech instead, to or from English, with no word timings. A translation on another engine, or beside `wordTimestamps: true`, is a `400 validation_error`. The engine is priced per started minute of the audio: the file is measured before anything is held, and the run is charged for the length the model decoded (up or down; a file whose length cannot be read up front holds 60 minutes). Anything but an https link to a public host, a file over 60 minutes or 200 MB, or a link to a video's page is a `400` before anything is charged. `media.addCaptions`'s `transcribeProvider` is typed `CaptionTranscribeLane` (exported from `@nodaro/sdk/media`), the three lanes it takes, as before.
- 61e4620: `VideoUpscaleParams` takes `provider: "nodaro-video-upscale"` and `targetResolution: "2k"`: Nodaro Video Upscale upscales a clip of up to 60 seconds and 50 MB into a 1080p, 2K or 4K frame, priced per second of the clip (`"2k"` is its target only: every other provider still refuses it with a 400). It is offered only where `models.list` lists it; elsewhere the request is refused with `403 model_not_available`. Its other refusals: `400` for a clip past a limit or one that cannot be read, `403 link_imports_disabled` for a link to another site where the deployment turned such links off, `422 upload_blocked` where its upload policy refuses the clip, and `429 input_busy` or `503 input_timed_out` / `input_failed` when the clip could not be fetched just now. Every refusal comes before anything is charged.
- 9b7d47a: `PickerOption.imageLargeUrl` (`client.pickerCatalogs.get()`) and `ProjectedCatalogOption.imageLargeUrl` (`client.catalogs.list()`): the absolute URL of an option's enlarged picture, present only on a deployment that shows its own picker pictures (`catalogs.images: "own"`) and gave one for that option. `client.catalogs.list()` also returns `data` with `curated: false` on such a deployment: the catalogs are the bundled ones, with the deployment's pictures in them.
- 958abf7: `FactoryPresetEntry.previewWidth` / `previewHeight` (`presets.listFactory`, `GET /v1/node-presets/factory`): a built-in preset's tile picture's real width and height, so a client boxes the picture at its own shape before it loads. A preset's `data.aspectRatio` is what it generates, which is not always its picture's shape.
- 7daa028: `client.media.splitIntoLayers(input, options?)` takes per-call options: `idempotencyKey` (sent as the `Idempotency-Key` header, so a retry of the same request answers the job it already started, `deduped: true`, instead of starting and charging a second one), `signal` and `timeoutMs`. Its body, `SplitIntoLayersInput`, now takes `sessionId` (file the job in one of your sessions) and `origin` (your app's slug), as every job-creating request does. It resolves `MediaJobStarted` (`{ jobId, deduped? }`); the new `MediaRunOptions` and `MediaJobStarted` types are exported from `@nodaro/sdk` and `@nodaro/sdk/media`.

  `client.nodes.quote` is typed for `"edit-image"` (`EditImageParams`), and the platform now quotes it for every edit model: Nodaro Image Upscale is quoted at the exact price of the picture it is sent, measured as the run measures it with nothing stored. `"split-into-layers"` is quotable with the same body as `splitIntoLayers`: its `reserve` is the hold, the most the run can cost. A `settles_to_actual` warning marks a `reserve` that is such a maximum; the new codes `output_size`, `max_images` and `image_size_unmeasured` are documented on `QuoteAdjustment` and `QuoteWarning`.

### Patch Changes

- 12870e5: The metered LLM price key named in `credits.modelCosts` (sdk) and `nodaro models cost` (cli) can also carry the effort a call sends — `<feature>:<model>[:direct | :effort-<level>]` — on a model whose price depends on it.
- cee0b5a: A Seedance 2.5 draft now declares its reference task type. `resolveSeedanceTaskType` (`@nodaro/shared/models`) no longer drops a declaration on a draft: a `draft: true` request declares `reference`, `edit` or `extend`, and is forced to the same aspect ratio and length, exactly as the same request without Draft. The `draft` field of `SeedanceTaskTypeFacts` is now optional and deprecated: it is not read, and a caller that still passes it compiles unchanged.

  `@nodaro/sdk`: the `referenceTaskType` comments on `GenerateVideoParams` and `VideoToVideoParams` say that a draft takes the setting like any other run (at 480p). No type changes.

- Updated dependencies [d789b04]
- Updated dependencies [a809415]
- Updated dependencies [d8d8088]
- Updated dependencies [3d9832f]
- Updated dependencies [12870e5]
- Updated dependencies [daf4108]
- Updated dependencies [61e4620]
- Updated dependencies [65da2da]
- Updated dependencies [9b7d47a]
- Updated dependencies [9b7d47a]
- Updated dependencies [2f72f88]
- Updated dependencies [2f72f88]
- Updated dependencies [958abf7]
- Updated dependencies [cee0b5a]
- Updated dependencies [ab47f4c]
- Updated dependencies [2a6d905]
  - @nodaro/shared@3.63.0
  - @nodaro/prompts@1.55.0

## 2.69.0

### Minor Changes

- f29d508: `EditImageParams` takes `provider: "nodaro-image-upscale"` (Nodaro Image Upscale) and `upscaleFactor` is now `UpscaleFactor` — "1", "2" or "4" on `topaz-image-upscale`, and "1", "2", "4" or "8" on `nodaro-image-upscale` (a factor the model does not take answers `400 validation_error`). Nodaro Image Upscale is priced by its output's size and refuses an output past 67,108,864 pixels or 16,384 pixels on a side with `400 image_too_large`, before anything is charged.
- 3c04f85: `FactoryPresetGroupSummary.previewUrls` (`presets.listFactoryGroups`, `GET /v1/node-presets/factory/groups`): each category's first three example pictures, in catalog order, each once (empty when none has one), beside `previewUrl`, its first. For a menu that shows a few examples of a category.
- 5895212: `presets.listFactoryGroups(nodeType)` (`GET /v1/node-presets/factory/groups`, public): the built-in catalog's categories in the order a picker shows them (shelf by shelf, then the design's order, then catalog order), each `{ group, shelf, count, previewUrl }` (`FactoryPresetGroupSummary`), a few KB where `listFactory()` is the whole catalog.
- 8ef5c9f: Seedance 2.5 reference task type (`@nodaro/shared/models`): `SEEDANCE_REFERENCE_TASK_TYPES` (`auto`, `reference`, `edit`, `extend`) names what a request's reference media is for, so the model no longer has to guess it from the prompt. `supportsReferenceTaskType(provider)` reads the new catalog capability `referenceTaskTypes` (on `seedance-2-5`), and `listedSeedanceTaskType(provider, value)` returns the value only when that model's list holds it (exact match), else `undefined`. `resolveSeedanceTaskType(facts)` decides in one place whether a request declares one and what that forces: `edit` (every reference video measured and 4–30 s, `SEEDANCE_EDIT_REF_VIDEO_SEC`) runs at `"adaptive"` and Auto length, `extend` at `"adaptive"` with a fixed length (Auto becomes the model's default), and `reference` changes nothing. A draft, a request without the media a type needs, or any other value declares nothing and changes nothing. Each change comes back as a `ModelInputAdjustment` with a readable reason; a ratio that already runs at the one a type forces is not a change (`"Auto"` with a reference video runs at `"adaptive"`). `isVideoAutoAspectToken(value)` and `videoAutoAspectRunsAt(model, hasVisualInput)` (`@nodaro/shared/model-catalog`) state that one rule: the video request's `"Auto"` ratio runs at `"adaptive"` when there is a frame or reference media to match and the model lists `"adaptive"`, and at the provider's fixed default otherwise. `SEEDANCE_VIDEO_EDIT_TASK_TYPE` (`"edit"`) is the task type a purpose-built Seedance video edit requests beside `SEEDANCE_VIDEO_EDIT_SHAPE`, which is unchanged. `seedanceTaskTypeFitsMedia(type, { imageCount, videoCount, audioCount })` (type `SeedanceReferenceMediaCount`) is the one rule for the reference media each declared type needs: `reference` takes any reference media, `edit` and `extend` need a reference video; start and end frames are not reference media.

  `@nodaro/sdk`: `GenerateVideoParams` and `TextToVideoParams` take `referenceTaskType?: "auto" | "reference" | "edit" | "extend"`, sent as-is on `nodes.run("generate-video" | "text-to-video", …)`, `runAndWait` and `quote`. Only `seedance-2-5` reads it: `edit` takes the reference video's own shape and length when every reference video is 4 to 30 seconds long, `extend` continues it and the platform does not join the source clip to the result, `reference` keeps your ratio and length, and `auto` (the default) leaves the choice to the model. `ModelSummary.referenceTaskTypes?: Array<"reference" | "edit" | "extend">` (from `models.list()`) lists the values a model takes; it is present on `seedance-2-5` only.

- 593e33c: Split into Layers: `client.media.splitIntoLayers({ imageUrl, maxLayers?, size?, prompt? })` (`POST /v1/split-into-layers`) splits one image into a base picture and separate layers, each element on its own transparent PNG. `maxLayers` (1–99, default 9) caps the layers, `size` (`1K` default, `1.5K`, `2K` or `auto`) sets each image's pixel budget, and `prompt` names what to separate. The completed job's `output_data` is a `SplitIntoLayersOutput`: the base picture (`imageUrl`), the layer files bottom to top (`layers`), how many layers were saved (`layerCount`) and how many could not be saved (`layersNotSaved`; the run is charged only for the images saved), and one `SplitLayer` per saved layer (`layerData`: name, description, stacking order `zIndex`, the layer file's own `width`/`height`, and the `box` it sits in on the base, in the base's pixels and on a 0–1000 scale). Types `SplitIntoLayersInput`, `SplitIntoLayersSize`, `SplitIntoLayersOutput`, `SplitLayer` and `SplitLayerBox` from `@nodaro/sdk/media`.

  Each `SplitLayer` also carries `baseUrl`: the stored base picture the layer was cut from, the job's own `imageUrl`. After a run once per picture, pair each layer with its base by `baseUrl`. A picture whose run failed has no base, so a layer's place among the bases can differ from its picture's number.

- 3fb15c1: Video Overlay layers can carry a video. A layer takes exactly one of `imageUrl` or `videoUrl`; a video layer can have `sound: { volume }` (0 to 1) and fades in and out only when `animate` is set. A request is refused with `layer_two_sources` for a layer with both, `too_many_video_layers` past 2 video layers, and `sound_without_video` for sound on an image layer that carries its own `imageUrl`; on a wired slot whose wire is an image at run time, `assembleVideoOverlayRequest` skips a stored `sound` instead, so the run goes ahead. `videoOverlayWiredLayerKind({ type, handle, declaredMediaType }, url)` tells whether a wired source is an image or a video: the medium its pip or declared port carries first, then a single-medium producer, then the URL's extension, else an image; the video pips of the producers that hand on a video or an audio file (Adjust Volume, Pitch & Tempo, Voice Changer, Voice Changer Pro, Dubbing, Split Media) are videos whatever their file is named. `declaredOutputMediaType` reads the medium a component or sub-workflow port declares, and `listColumnMediaType` a List column's type (`image-url`, `video-url`), which ranks below the URL's extension: a `.png` stays an image in any column, and the column type decides only a link with no recognisable extension, and `videoOverlayHasVideoLayer` tells whether a request has any video layer. The assembly drops an empty-string `imageUrl` or `videoUrl`. A video layer that names a preset but no `start` starts at 0, as the default layer does (an image layer without one is still refused). `normalizeVideoOverlayNodes` stores a wired slot's layer with only the `animate` it was written with — its default follows the wire's kind, which is read at the run, so a video wired in later does not fade — and `withoutImpliedVideoOverlayAnimate` is that rule for any other writer.

  The base video can be placed with `baseBox` (a layer's box: `anchor`, `x`, `y`, `width`, `height`, `fit`; needs an `outputAspect`). On the request it is a `VideoOverlayBaseBoxSpec`: `anchor` and `width` are required, `x` and `y` default to 0 and `fit` to contain; `ExpandedVideoOverlayRequest` carries the box as stored or sent (`Partial<VideoOverlayBox>`), and the render fills the rest. A request can name a `layout`: `video-bottom`, `video-top`, `stack-whole`, `stack-filled` or `pip`. `expandVideoOverlayLayout` writes a layout's boxes, `resolveVideoOverlayStackRects` and `resolveVideoOverlayBaseRect` give the stacked and placed rects, and the new refusals are `base_box_needs_aspect`, `layout_needs_aspect`, `layout_needs_video_layer` and `layout_conflicts_base_box` (a stack layout places the base itself, so it takes no `baseBox`). `videoOverlayCompositionKey` takes the wired slots that are videos (`videoSlots`), so a wire whose kind changes while its link does not marks a result old; a node with no wired video keeps its key. An empty `layout` reads as none, and `assembleVideoOverlayRequest` drops a stored base box's `null` fields, which every reader treats as absent. `clampVideoOverlayAspect` holds a video's aspect between 1:8 and 8:1 (`VIDEO_OVERLAY_ASPECT_BOUNDS`) before it is placed, and `evenVideoOverlayRect` rounds a video's rect down to the even pixels the render draws, so a preview and the render place a video identically; `placeVideoOverlayVideos` is that one placement of the base and every video layer (a stack, a base box, each video layer's own box), which both the render and the canvas preview call.

  A run with a video layer takes a base of at most 60 s (`VIDEO_OVERLAY_VIDEO_MAX_BASE_SEC`), at most 2 video layers and a layer video file of at most 200 MB (`VIDEO_OVERLAY_MAX_LAYER_VIDEO_BYTES`). Its price: `videoOverlayCreditId(hasVideoLayer)` names the row — the flat `video-overlay` row for an image-only run, or `video-overlay:video` when any layer is a video — and `videoOverlayVideoUnits(baseSec)` the units of the video row, one per started 5 s of the base (a base not known yet counts the 60 s cap, 12 units). `videoOverlayBaseTooLong(baseSec)` tells a base past the cap, on the same priced seconds, and `VIDEO_OVERLAY_PRICING` holds the ids, the unit and the cap. `VIDEO_OVERLAY_REMEASURE_SLACK_SEC` (0.5) is how much longer a base may measure when it is rendered than when the run was priced, before the render refuses it as changed. `videoOverlayWireMediumBeforeRun(source, { target, knownUrls })` tells what a wired source hands a Video Overlay before the run — `image`, `video`, or `unknown` when its content follows a file not known yet — by the same rule on a layer handle; on the `layerPlan` handle only a plan pip answers `image` (UGC Cards' plan is its card images).

  `@nodaro/sdk`: `client.media.videoOverlay` sends video layers (`videoUrl`, with `sound: { volume }`), `baseBox` (only `anchor` and `width` are required) and `layout`. Its request is `VideoOverlayRequest` from `@nodaro/shared/video`, whose layer type takes `imageUrl` or `videoUrl`, never both; the method's documentation covers video layers, sound, the base box, the five layouts and the price of a run with a video layer.

  `@nodaro/cli`: `nodaro media video-overlay` takes `--layout <id>` (`video-bottom`, `video-top`, `stack-whole`, `stack-filled`, `pip`) and `--base-box <json>` (a layer box as a JSON object; it needs `--aspect`). Video layers come through `--layers-file`: an entry with `videoUrl` instead of `imageUrl`, and `sound: { volume }` to mix its audio in. Positional layer URLs stay image layers.

### Patch Changes

- b2f971c: The `characterReferences` and `keepOriginalSound` docs on `GenerateVideoParams` / `TextToVideoParams` cover Kling 4.0 Flash (`kling-4-flash`): the same named subjects as Kling 4.0, with `referenceAudioUrls` clip N as the voice of entry N when that entry has 2–4 images (otherwise the clip is dropped). No type changes.
- d91ddea: `ModelSummary.maker` is documented as absent on a model the instance offers under its own label (it names no maker); its `logoUrl` is then `null`. The type is unchanged.
- 6161188: `Job.error_detail` is documented as `null` on a job of a workflow run whose workflow you cannot open (someone else's share link or published app you ran), since the words can quote that workflow's prompt. The type is unchanged.
- 2695c5f: `ImageResolution` takes `1.5K` (Seedream 5.5's middle size). The `background` notes on `GenerateImageParams` and `ImageToImageParams` say where a transparent background renders at 1K only (GPT Image) and where at any size (Seedream 5.5), and `ImageToImageParams.referenceImageUrls` names each model's own limit (15 on GPT Image 2.6, 9 on Seedream 5.5).
- Updated dependencies [ef1c692]
- Updated dependencies [cfb554e]
- Updated dependencies [f8d0ecb]
- Updated dependencies [f8d0ecb]
- Updated dependencies [f6016d7]
- Updated dependencies [f6016d7]
- Updated dependencies [b2f971c]
- Updated dependencies [b2f971c]
- Updated dependencies [6a112ad]
- Updated dependencies [ca800e2]
- Updated dependencies [f29d508]
- Updated dependencies [d91ddea]
- Updated dependencies [5895212]
- Updated dependencies [ea0018f]
- Updated dependencies [8ef5c9f]
- Updated dependencies [2695c5f]
- Updated dependencies [593e33c]
- Updated dependencies [6ffb265]
- Updated dependencies [3fb15c1]
- Updated dependencies [f6016d7]
  - @nodaro/shared@3.62.0
  - @nodaro/prompts@1.54.0

## 2.68.2

### Patch Changes

- 8a4de41: `ImageToImageParams.maskUrl` documents the GPT Image 2.6 Flare and Sunburst edits among the models that take a mask: the rest of the picture is kept as it was, the result is the source's size, and a mask costs nothing extra.
- b1a17e6: A deployment can keep a failed job's provider words for its administrators. There, `Job.error_detail` and `JobStatusResult.error_detail` are `null`, and a failed node's `errorDetail` is absent from its `NodeExecutionStateWire` entry, for every caller who is not an administrator, exactly as for a failure that had no provider text. The types are unchanged; their documentation now says so.
- Updated dependencies [8a4de41]
- Updated dependencies [8a4de41]
- Updated dependencies [b1a17e6]
  - @nodaro/shared@3.61.0

## 2.68.1

### Patch Changes

- da7c94b: Nodaro Motion and trend runs at 480p are plain unless they ask for a draft. `CastSwapParams.draft` and `TrendRunRequest.draft` now document `false` as the default: a run that leaves `draft` out at 480p is plain 480p, and `draft: true` (Nodaro Motion Prism, 480p only) makes a draft whose same take `castSwap.fullQuality()` can finish at 1080p. Full Quality is offered on Prism drafts only: a plain run is refused with `not_a_draft`, and Nodaro Motion Pulse runs have no Full Quality (run them again at 1080p). `CastSwapFullQualityKind` keeps `"new-take"` for code that reads it; a quote no longer answers it. No type changes.
- Updated dependencies [da7c94b]
  - @nodaro/shared@3.60.1

## 2.68.0

### Minor Changes

- 6206af5: `GenerateImageParams` and `ImageToImageParams` type `outputFormat` (`png`, `jpeg`, `webp`, `gif`, `svg`), `gifFrames`, `gifFrameDurationMs` and `svgLevel`, on the models that list them (GPT Image 2.6 Flare and Sunburst). `ModelSummary` carries `outputFormats`, `gifFrameSize`, `gifFrames`, `gifFrameDurationMs` and `svgLevels`.
- ec3c7fd: A failed job now tells its owner what the provider itself said. `Job.error_detail` and `JobStatusResult.error_detail` carry the provider's own words for the failure (links cut to their host, secrets removed; `null` when the failure had no provider text), beside the platform's `error_message`; a failed node of a workflow run carries them as `errorDetail` on its `NodeExecutionStateWire` entry. Display them, and keep branching on `error_hint` / `errorCode`. `EXECUTION_DATA_KEYS` lists `errorDetail` as run state, so a saved preset never captures it.
- 712a587: `SurfaceAvailability` (`client.surface.availability()`) types `models.restricted`, which `GET /v1/surface/availability` now serves: `true` when the deployment restricts models (a profile `models.allow` / `models.deny`, or an Admin → Availability models override that leaves a model off). A model an admin switched off is listed in `models.denied` without being a restriction. The field is optional: a server that predates it omits it, which reads as `false`.

### Patch Changes

- Updated dependencies [6206af5]
- Updated dependencies [ec3c7fd]
- Updated dependencies [c32360a]
- Updated dependencies [712a587]
  - @nodaro/shared@3.60.0
  - @nodaro/prompts@1.53.2

## 2.67.0

### Minor Changes

- 9e0addc: Camera Switch `lagMs`: delay each cut by this long, in whole milliseconds (0–5000, default 0), the counterpart of `leadMs`. `CAMERA_SWITCH_BOUNDS` gains `lagMs`, and the new `CAMERA_SWITCH_NODE_SETTINGS` lists the four numeric settings a Camera Switch node carries (`lagMs` is a request setting only, so `cameraSwitchSettingsPayload` never sends it). The SDK's `CameraSwitchInput` gains `lagMs` and `client.edit.cameraSwitch` sends it; the CLI gains `nodaro edit switch-cameras --lag-ms <ms>`.
- 0bdd91c: `ModelSummary` (`client.models.list()`) types the fields `GET /v1/models` now serves on a model whose sizes depend on its aspect ratio or its background: `resolutionsByAspectRatio` (the ratios at which the model renders fewer sizes than `resolutions`, each with the sizes it renders there; a ratio not listed renders every size — GPT Image 2.5 renders 27:16, 16:27, 9:8 and 8:9 at 1K only), `transparentResolution` (the one size a transparent background renders at) and `backgroundOnlyAtTransparentResolution` (the model takes a background setting at that size only). It also types `defaultDuration` and `autoDuration`, which the endpoint already served.
- 9e0addc: `client.edit.editPlanCapabilities()` reads `GET /v1/edit-plan/capabilities`: the Edit Plan modes this server can plan (`modes`), who answered (`source`: `server`, `nodaro.ai` or `nodaro.ai-unreachable`) and whether Edit Plan is charged per started minute (`perMinute`), typed as the new `EditPlanCapabilities`. A mode it does not list is refused by `editPlan` before anything is charged.
- 00c61f3: `err.code` on a 403, 404 or 429 error now carries the server's own code — for example `node_not_available`, `insufficient_scope`, `continuation_not_found` or `rate_limit_exceeded` — as every other status already did. Before, a `ForbiddenError`, `NotFoundError` or `RateLimitedError` always read `forbidden`, `not_found` or `rate_limited`, whatever the server sent. The classes, their messages and `ForbiddenError.missingScope` are unchanged, and `code` still reads `forbidden`, `not_found` or `rate_limited` when the server sends no code. Code that compares `err.code` with `forbidden`, `not_found` or `rate_limited` should compare the error class instead (`err instanceof ForbiddenError`, `NotFoundError`, `RateLimitedError`); code that already checks the class needs no change.
- 1966fd6: `userSettings.update({ mcpPreferences })` takes `null` for a field, which clears that saved MCP default so the tools fall back to their own (`update({ mcpPreferences: { image: { model: null } } })`). The patch is typed by the new `UserMcpPreferencesPatch`; `UserMcpPreferences` stays the shape the settings are read in. The server used to refuse a `null` with `400 validation_error`.

### Patch Changes

- 9e0addc: `EpisodeTrailerInput.formats`: a list that names a format twice is now refused by the server (`400 validation_error`, naming the format: "The format 9:16 is listed twice: name each format once.") before anything is written or charged, on `episodeTrailer` and `estimateEpisodeTrailer` alike. It used to be accepted and each format delivered once.
- Updated dependencies [9e0addc]
- Updated dependencies [51ed9d5]
- Updated dependencies [042d555]
- Updated dependencies [2574d82]
- Updated dependencies [0397100]
  - @nodaro/shared@3.59.0
  - @nodaro/prompts@1.53.1

## 2.66.1

### Patch Changes

- 5557a2f: GPT Image 2.6's own `auto` aspect ratio renders a portrait photo square, so the six GPT Image 2.6 catalog entries now carry `autoAspectFromSourceImage: true`: `auto` stays in their `aspectRatios` (every menu still offers it), and `autoAspectNeedsSourceImage` answers true for it, so `"auto"` with a photo is resolved by `normalizeModelInput` to the 2.6 ratio nearest the photo, as on a model without a native auto. With no photo, or one whose size is unknown, the model's own `auto` is kept as before. GPT Image 2.5 keeps its native `auto`. The SDK's `aspectRatio` doc comment on image-to-image says so.
- 5557a2f: Add `LLM_STRUCTURED_SYSTEM_MAX` (200,000): the `system` prompt of `POST /v1/llm/structured` and `POST /v1/llm/structured/jobs` now takes up to 200,000 characters, twice `LLM_TEXT_INPUT_MAX`, so a client whose schema writes in its own vocabulary has room for that vocabulary to grow. `input` stays at 100,000. The SDK's `LlmStructuredInput.system` doc states the new limit.
- Updated dependencies [4caf2ed]
- Updated dependencies [5557a2f]
- Updated dependencies [5557a2f]
- Updated dependencies [90fcdde]
  - @nodaro/shared@3.58.0
  - @nodaro/prompts@1.53.0

## 2.66.0

### Minor Changes

- 22ff9db: The credit reads carry an optional `display` object on a deployment that shows its own unit instead of credits: the same figures, converted by the server, with the unit's label and decimals. `client.credits.balance()` (`UserBalance.display`), `client.credits.modelCosts()` (`ModelCostsResult.display`) and the single-id lookup's `ModelCostResult.display`. Render these instead of converting credits yourself; `null` in them means unavailable, never zero. `UserBalance` also types `allowance`, the per-user allowance the server sends on a deployment with a single payer. Absent elsewhere, and every existing field is unchanged.
- 45f1902: `GenerateImageParams` and `ImageToImageParams` type `background` (`auto`, `opaque`, `transparent`), on the GPT Image models that take it. `ModelSummary` carries `backgrounds`.
- 3a6fa3f: A name of the person's own on any result: `client.jobs.rename(id, title)`.

  - `jobs.rename(id, title | null)` (`PATCH /v1/jobs/:id`): name one of your jobs — "Wedding toast, final" on a picture, a clip, a track or a speech take — or clear the name with `null` (or `""`). Trimmed; one line of plain text, 1–120 characters, any language (`validation_error` otherwise). The owner only (anyone else's job is `NotFoundError`); free; any job type and status, the Trash included; nothing else about the job changes. Answers `{ data: { jobId, title } }` (`RenameJobResult`). OAuth apps need `assets:write`. Named `rename`, like `rate`, rather than a general `update`: the route takes this one field.
  - `Job.title` (`string | null`, `null` until named) wherever a job is returned — `jobs.get`, `jobs.list`, a session's items (`SessionItem.job`), `client.trash.list()` — and the same name as `title` on `GalleryItem` (public, beside the prompt) and on `LibraryAsset` (the name of the job that made the file; not its `filename`). Absent from a server older than this release. Webhook job payloads carry it too.
  - CLI: `nodaro jobs rename <id> <title>` and `nodaro jobs rename <id> --clear`.

- db740ae: The credit reads' `display` object (`UserBalance.display`, `ModelCostsResult.display`, `ModelCostResult.display`) can carry `unitLabels`: on a deployment that names its unit per interface language, the word for each language beside the single `unit`. Show `unitLabels[locale] ?? unit`. Absent everywhere else, and every existing field is unchanged.
- d2ff226: `createSharedSupabaseClient` (`@nodaro/sdk/supabase`) takes a new `retiredSupabaseUrls` option: the Supabase projects an app has moved away from. When the client is created in a browser, it deletes every cookie those projects left (`sb-<project-ref>-…`: the session and its chunks, the code verifiers, the stored user), on `cookieDomain` and host-only, so a session nothing reads any more stops being sent with every request. The current project's cookies are never deleted, even if its URL is listed.
- af790ff: New `client.surface.availability()` (`GET /v1/surface/availability`, also published as `@nodaro/sdk/surface`): what the deployment offers the caller. That means the node types and models it does not offer and the Web Scrape sources it withdraws, and now every world of the shared site header with whether the caller is offered it (`worlds: [{ id, enabled }]`, in the deployment's display order). A world is enabled when the deployment lets it through and every node type it runs is available to the caller. Types: `SurfaceAvailability`, `SurfaceAvailabilityWorld`.
- a82e34b: Speech: the audio file a run delivers, and favorite voices.

  - `TextToSpeechParams` (`nodes.run("text-to-speech", …)`) takes `outputFormat`: `mp3_44100_128` (the default, as before), `mp3_44100_192` or `wav_24000` — same credits, the job's `audioUrl` ends in `.mp3` or `.wav` accordingly. The values are `TTS_OUTPUT_FORMATS` in `@nodaro/shared/models` (with `DEFAULT_TTS_OUTPUT_FORMAT` and `TTS_OUTPUT_FORMAT_FILES`). `withTimestamps` is now typed too.
  - `client.voices.listFavorites()`, `favorite(input)` and `unfavorite(voiceId)`: the signed-in user's favorite voices — a premade voice, a Voice Library voice or one of their clones — starred from any client and read back by all of them, newest first, each with the `voiceId` / `voiceType` a speech run takes and the `name` / `previewUrl` it was starred with. Types `VoiceFavorite`, `VoiceFavoriteInput` and `VoiceFavoriteType` (its values as `VOICE_FAVORITE_TYPES`) in `@nodaro/shared/pipeline` and `@nodaro/sdk/voices`.
  - `VOICE_LIBRARY_USE_CASES` / `VoiceLibraryUseCase` (`@nodaro/shared/pipeline`): the seven `use_cases` values `voices.searchLibrary()` groups the Voice Library by (`advertisement`, `characters_animation`, `conversational`, `entertainment_tv`, `informative_educational`, `narrative_story`, `social_media`); `VoiceLibraryParams.use_cases` is typed to them and still takes any string.
  - CLI: `nodaro voice favorites`, `nodaro voice favorite <voiceId> --name … --type premade|library|custom [--preview <https url>]` (both options required), `nodaro voice unfavorite <voiceId>`.

- 3c2e500: Voice Library: how many voices each category, tone and language has, and each voice's tone and languages.

  - `client.voices.libraryFacets(params?)` (`GET /v1/voices/library/facets`, public, no credits): for the listing's filters (`use_cases`, `language`, `descriptives`, `gender`, `age`, `accent`, `category`, `featured`, `search`), how many library voices match (`total`) and that number broken down by every facet — `use_cases`, `languages`, `descriptives`, `genders`, `ages`, `accents`, `categories` — each as `[{ value, count }]` sorted by count, zero counts left out, each facet ignoring its own filter so every category keeps its count while one is chosen. Counted over the platform's own copy of the library, refreshed on a schedule (`updatedAt`); `languages` counts a voice under every language it is verified for, which is what the listing's `language` filter matches. With `search` the counts are a lower estimate and `approximate` is true. For the few minutes after a deployment first reads the library the route answers `503 voice_library_warming` with `Retry-After`. Types `VoiceLibraryFacets`, `VoiceLibraryFacetCount`, `VoiceLibraryFacetsParams` (`@nodaro/shared/pipeline`, `@nodaro/sdk/voices`).
  - `searchLibrary()` voices now carry `descriptive` (the library's one-word tone, `""` when it states none), `language` and `locale` (the primary language, `""` when unstated) and `verifiedLanguages` (every language code the voice is verified for, primary first), so a card can say "Cute · Spanish" without a second call.
  - `VOICE_LIBRARY_DESCRIPTIVES` / `VoiceLibraryDescriptive` (`@nodaro/shared/pipeline`): the 34 tone words the library labels its voices with today, alphabetical (`anxious` … `wise`); `VoiceLibraryParams.descriptives` is typed to them and still takes any string — the facets route says which exist now.

### Patch Changes

- 5ab3e17: The `castSwap.styleChoice()` doc comments now say what each answer does: `"flex"` makes every direct run and estimate on that engine Flex whatever the request's `style` says, while `"precise"` changes no request (Nodaro's own apps run Precise there and hide their Style control; a request's `style` is taken as sent).
- 7bbde1c: `ImportRefusedError` knows the new refusal `link_imports_disabled`: a deployment that turned link imports off refuses a link to another site, before any job or fetch.
- Updated dependencies [fa16b02]
- Updated dependencies [f4678cb]
- Updated dependencies [331ba80]
- Updated dependencies [3ba7c05]
- Updated dependencies [45f1902]
- Updated dependencies [7dc454f]
- Updated dependencies [18dd86c]
- Updated dependencies [52a1a24]
- Updated dependencies [a27499d]
- Updated dependencies [ac55661]
- Updated dependencies [db740ae]
- Updated dependencies [a82e34b]
- Updated dependencies [3c2e500]
  - @nodaro/shared@3.56.0
  - @nodaro/prompts@1.51.0

## 2.65.1

### Patch Changes

- 1b11030: `billing.changePlan()` and `billing.checkout()` document how plan changes are billed: an upgrade is charged at once and applies only when paid, adding the difference between the plans' monthly credits once per billing period; a plan's checkout answers 409 while the account already has a subscription; promotion codes apply to plans, not credit packs. An upgrade waiting on its payment answers a 409 `NodaroError` with code `plan_change_payment_required` and `details.invoiceUrl`; plan changes are limited to 5 per account per day.
- d1f5a26: `client.castSwap`: the doc comment of `direction` says that a Precise run with an art style that Nodaro makes the way a Flex run is made keeps the style it was sent with in its job (`input_data.style` absent, or `"precise"`), while its estimate, price and Full Quality are a Flex run's.
- Updated dependencies [7bcf459]
- Updated dependencies [878e2b4]
- Updated dependencies [a683c9d]
- Updated dependencies [e2bd3c7]
- Updated dependencies [2783ed0]
- Updated dependencies [03168b3]
  - @nodaro/shared@3.55.0
  - @nodaro/prompts@1.50.1

## 2.65.0

### Minor Changes

- 9682d99: `JobErrorHint` gains `RequestRefusedHint` (`kind: "request-refused"`): the provider refused the request as it was sent, naming a fault of it, so the same request is refused again. Change the input images, the video, the prompt or the settings before running it again. `TrendRun.error.code` can carry the same value, and `input-refused` when the video provider refused the trend's own clip.
- 0d720ba: `SafetyBlockHint.subject` gains `"prompt"`: the provider's own words named the prompt in its refusal, so changing the prompt is the fix. It also gains `"audio"`: the provider's own words blamed the generated audio, not the picture. Treat a `subject` you do not know as absent. `CastSwapStyleChoice` gains `preciseArtStyleAlone`: per engine, whether an art style alone is a Precise run's change; Nodaro may run such a request as a Flex run, which it does not say; it answers `false` until the engine takes such runs, and a server from before it leaves it out (read as `false`).
- d0f74f3: `audio.transcribe()` and `voices.dub()` take `confirmationId`: the content rights confirmation for a link someone else's video is fetched from (a transcription's `audioUrl` that is a link to a video's page, a dub's `sourceUrl`).
- 76d9772: `TrendRun.error` gains an optional `refused: true` on a Full Quality version another try can't get past: deleting that try offers Full Quality again. `TrendRun.fullQuality.refused` now also covers a block for a copyright or a likeness, and `RequestRefusedHint.subject` a refusal that names the clip for having no character in it.
- ad946be: `RequestRefusedHint` gains an optional `subject: "input_video"`, when the provider's words name the input video's length or size. `TrendRun.fullQuality` gains an optional `refused: true`, when the provider refused that Full Quality try as it was sent or refused its clip, so another try fails the same way.

### Patch Changes

- c73e7e4: `client.castSwap`: the docs of `direction` and `CastSwapStyleChoice.preciseArtStyle` say that Nodaro may run a Precise run with an art style on Nodaro Motion Prism as a Flex run, its estimate alike (its engine does by default, unless Nodaro turns that off).
- Updated dependencies [acf8184]
- Updated dependencies [1877e5b]
- Updated dependencies [a1160d5]
- Updated dependencies [a1160d5]
  - @nodaro/shared@3.54.1
  - @nodaro/prompts@1.50.0

## 2.64.0

### Minor Changes

- 1c1ae1f: `castSwap.styleChoice()` answers `preciseArtStyle` per engine: whether a Precise run (no `style`, or `"precise"`) takes an art style (`direction`) there, as a Flex run does — Precise's edit of the clip, drawn in the art style. `CastSwapStyleChoice` gains `preciseArtStyle?: Partial<Record<CastSwapEngine, boolean>>`; Nodaro Motion Pulse is always `false` (it takes no art style), and an older server leaves it out (read it as `false` for every engine). An art style is not a Precise run's change on its own: a Precise run with nothing else to change is still refused. Where it is `true`, an engine whose style is forced to Precise keeps a Flex request's art style. The doc comment of `CastSwapParams.direction` now says which runs take one and which codes refuse it.
- 2fd6dcd: `castSwap.styleChoice()` answers `styleOnly` per engine: whether a Flex run with an art style and nothing to swap restyles the whole clip there. Elsewhere on Nodaro Motion Prism an art style alone is refused, and one with a pre or post prompt runs as any other art-style run. It follows the engine alone: an engine answered `"precise"` drops the art style, so such a request is refused as `validation_error` and, with anything else to change, runs as Precise. `CastSwapStyleChoice` gains `styleOnly?: Partial<Record<CastSwapEngine, boolean>>`; Nodaro Motion Pulse is always `false` (it takes no art style), and an older server leaves it out (read it as `false` for every engine). Such a run (`style: "motion"` on Nodaro Motion Prism, a `direction.style`, no role with images and no fixed reference) restyles the whole clip, keeping its people, places, motion and sound. The doc comments of `CastSwapParams.roles`, `direction` and `inPreview` and the `no_roles_in_preview` refusal now say what the engine accepts: a role with images, a fixed reference, a pre or post prompt, or an art style. `CastSwapEstimate.breakdown` names `referenceAudio`, a part the server already answers when that step runs.
- a58b50a: Shot Cuts and Split into Chunks' shots mode:

  - `client.media.shotCuts({ videoUrl, frames? })` (`POST /v1/shot-cuts`): where every shot of a video starts and ends, measured from the file; with `frames: true` each shot's first and last frame as images. Types `ShotCutsInput`, `ShotCutsResult`, `ShotCutsShot` and `ShotCutsOutput` from `@nodaro/sdk/media`.
  - `client.media.splitMedia({ videoUrl, mode: "shots" })` cuts a video into one part per shot; the completed job adds `shotCount` and `shots` (each part's start and end on the video). `SplitMediaInput` is now the union of `SplitMediaByDurationInput` (unchanged fields) and `SplitMediaByShotsInput`; `SplitMediaShot` is the shot type.

  Shot Cuts is not yet enabled on nodaro.ai.

### Patch Changes

- Updated dependencies [8b0420f]
- Updated dependencies [8b0420f]
- Updated dependencies [a58b50a]
- Updated dependencies [731b67b]
  - @nodaro/shared@3.54.0

## 2.63.0

### Minor Changes

- ee66907: `ImportRefusedError` carries a new code, `imports_blocked`: imports of links are blocked on the account, or the account is closed, under the deployment's repeat-infringer policy; the message says until when. `IMPORT_REFUSAL_CODES` includes it, so a 403 with that code from any link import (`media.downloadVideo`, `uploads.importUrl`, the audio imports) is an `ImportRefusedError`, where an older SDK answers a plain `ForbiddenError`.
- eb09a3a: Styles: each style now says how it makes its pictures and which outputs offer it, and five styles are offered for video alone.

  - `@nodaro/prompts`: every `Style` declares its `medium` (`"photo"`, `"3d"` or `"2d"`) and, where it names tones rather than colours, its `tones` (`"black-and-white"` or `"one-colour"`). The 49 existing styles keep the classification video restyles already gave them. A new `media` field lists the outputs a style is offered for; absent means both. New helpers: `getStyleMedium`, `getStyleTones`, `styleOffersMedia`, `stylesForMedia`, plus `STYLE_MEDIUMS` and `STYLE_MEDIA`.
  - Five video-only styles (`media: ["video"]`, medium `"3d"`): Felt Puppet (`felt-puppet`), Knitted Yarn (`knitted-yarn`), Toy Figure 3D (`toy-figure-3d`), Painterly 3D (`painterly-3d`) and Painted Clay (`painted-clay`). Each carries a video wording that restyles the people and the whole set (each one restyled every shot of the same live-action clip in a Seedance 2.5 test), and an image wording for an image that names one anyway. Image style lists leave them out.
  - The `style` picker catalog carries `media` on these options, in memory and on the wire at both detail levels (`ProjectedCatalogOption.media` in `@nodaro/shared`, `PickerOption.media` in `@nodaro/sdk`), so a thin client can leave them out of an image style list.
  - Style labels and descriptions for the five are translated in every locale `@nodaro/shared` ships.
  - On Nodaro Cloud the style picker shows a rendered picture for each of the five, on the same scene as every other style's picture.
  - Restyle lists: a style that does not hold up as a restyle of filmed footage carries `restyle: false` (Fantasy, Surrealism and Concept Art, which came out as the same plain 2D cartoon in tests). New helpers `styleOffersRestyle` and `stylesForRestyle`; the catalog carries `restyle` in memory and on the wire (`ProjectedCatalogOption.restyle`, `PickerOption.restyle`). Video generation still offers every style.

### Patch Changes

- Updated dependencies [de22e82]
- Updated dependencies [eb09a3a]
- Updated dependencies [a3af456]
  - @nodaro/shared@3.53.0
  - @nodaro/prompts@1.49.0

## 2.62.0

### Minor Changes

- 1ce3dea: Content rights, the standing authorization: an import through an API key or an AI agent has nobody to tick a box per link, so the person authorizes those imports once, in their own session. `client.contentRights.authorization()` reads the account's current authorization (`null` when there is none, or it was given under an older declaration), `client.contentRights.authorize({ declarationVersion })` records one, and `client.contentRights.revokeAuthorization()` ends it. Every import a key or an agent then makes is recorded as a confirmation derived from it. `ImportRefusedError` gains the code `rights_authorization_required`: the deployment requires a confirmation, the import came through a key or an agent, and the account holds no standing authorization.

## 2.61.0

### Minor Changes

- e37b1f2: Nodaro Motion: `castSwap.styleChoice()` (`GET /v1/cast-swap/style-choice`, public) answers, per engine, whether people choose a direct run's style or an admin forced one (`CastSwapStyleChoice`: `{ engines: { "motion-prism", "motion-pulse" } }`, each a `CastSwapStyleChoiceOption`: `"user"`, `"precise"` or `"flex"`). A forced style overrides a run's `style`, so a client hides its Style control for that engine.
- 23ab5e0: Nodaro Motion: a person, pet or product role of a direct run may leave out its `name` (`CastSwapPersonRole.name`, `CastSwapPetRole.name`, `CastSwapProductRole.name` are now optional). An unnamed role is named by its first picture and needs at least one image (400 `unnamed_role_needs_picture` otherwise); a trend run's roles are always named.
- e2a5605: Content rights: `client.contentRights.declaration()` reads the text a person confirms before a link is imported, `client.contentRights.confirm({ url, declarationVersion })` records the confirmation, and `media.downloadVideo` takes its id as `confirmationId`. A download without one is still accepted until the deployment turns `content_rights_required` on.
- fd78551: `uploads.importUrl(url, { confirmationId })` passes the content rights confirmation (`contentRights.confirm({ url })`) with a picture imported from a link. A `403` refusing an import of a link (`media.downloadVideo`, `uploads.importUrl`, the audio imports) is now an `ImportRefusedError` (a `ForbiddenError`) whose `code` is the server's own: `import_source_disabled` for a site an administrator disabled, or a `rights_confirmation_*` code saying what is wrong with the confirmation (`IMPORT_REFUSAL_CODES` lists them). Before, such a 403 was a plain `ForbiddenError` with `code: "forbidden"`.
- 783d857: Jobs, workflow runs and pipelines that wait for a free concurrency slot now say where they stand in line. `Job`, `JobStatusResult`, `WorkflowExecution` and `PipelineRecord` gain an optional `queue` field (`JobQueueInfo`: `{ lane, position, limit, running, reason, waitedSeconds, upgradeHint }`), present only while the job or pipeline is `queued` (or the run waits for its turn, its status staying `pending`). `JobQueueInfo` is exported from `@nodaro/sdk` and `@nodaro/sdk/jobs`. Concurrency limits are not enforced in this release, so nothing waits for a slot yet and the field does not appear yet.

  `nodes.runAndWait()`, `runMany()` and `runBatchAndWait()` no longer count the time a job spends waiting for a free slot (`queued`) toward `maxMs`, so waiting for a slot never uses up the wait. Every other status, `pending` included, counts as before. `BillingPlan.parallelism`'s description notes what it means once concurrency limits are enforced.

- 38da18d: `trendRadar.approve(id, { confirmationId })` passes the admin's content rights confirmation (`contentRights.confirm({ url: candidate.topPost.url, declarationVersion })`) for the top post's clip, which is downloaded under it when the candidate becomes a draft trend. A confirmation that does not fit the top post as the server has it answers `403` with the content rights code before anything is created.
- 66093d7: Trend Radar: `client.trendRadar` (`@nodaro/sdk/trend-radar`) — the candidate trends the daily radar run found on Nodaro Cloud, and an admin's decisions on them: `summary()`, `candidates()`, `candidate(id)`, `approve(id)` (creates a draft trend), `watch(id)`, `reject(id, { reason })`, `settings()`, `updateSettings(patch)`, `run()`. Every method answers a signed-in admin session only; an API key or an app token gets `ForbiddenError`.

### Patch Changes

- e2edcfc: `media.downloadVideo` and `nodaro media download` describe their input as a link to the video's page or a direct video file link; the wording no longer lists sites. No behaviour change.
- Updated dependencies [49e3a4e]
- Updated dependencies [783d857]
- Updated dependencies [3c3dbaf]
- Updated dependencies [c9430df]
- Updated dependencies [294b909]
  - @nodaro/shared@3.51.0

## 2.60.1

### Patch Changes

- 436726d: `CastSwapEstimate.breakdown.prompt`: the part of a Nodaro Motion quote for the prompt a language model writes for the run, when the engine's setting asks for one.

## 2.60.0

### Minor Changes

- e92a7b8: Jobs: `error_hint` may carry a new arm, `QueueTimeoutHint` (`{ kind: "queue-timeout", reason: "timeout" | "lost" | "live-wait", waitedMinutes }`), on a job that never got a concurrency slot and did not run (its credits are refunded). The type is exported from `@nodaro/sdk` and `@nodaro/sdk/jobs`. Treat an unknown `kind` as an unclassified failure, as before.

### Patch Changes

- Updated dependencies [cfa0e74]
  - @nodaro/shared@3.50.0

## 2.59.0

### Minor Changes

- ea0557c: Trends: a trend's quote (`trends.estimate`) names the engine it priced the run on, `engine` (`"motion-prism"` / `"motion-pulse"`) and `engineName`, as the trend's detail does. Absent from an older server.

## 2.58.0

### Minor Changes

- 326dad2: Trends: every video on a trend's card and page (`cover`, `original`, `examples[]`) may carry `webUrl` and `webSizeBytes`, a light copy the platform made for playback (H.264 ~2.5 Mbit/s, AAC 160 kbit/s) to play as it is, with no CDN transform; absent on an older version until it is made. The shared shape is exported as `TrendVideo`.

## 2.57.1

### Patch Changes

- 10ffd8e: `grok-upscale` is retired: it never upscaled an image. The provider endpoint it was wired to upscales a Grok _video_ task, and the provider offers no Grok image upscale, so every run was refused upstream. It leaves the model catalog, `IMAGE_EDIT_PROVIDERS` and `TASK_CHAINED_EDIT_PROVIDER_IDS` (now `grok-2-edit` and `grok-2-segment` only); `POST /v1/edit-image` answers the id with a 400 `validation_error` naming the replacement (`recraft-upscale` or `topaz-image-upscale`). The SDK's `EditImageParams` task form takes the two remaining Grok 2 ops.
- Updated dependencies [791d02e]
- Updated dependencies [10ffd8e]
  - @nodaro/shared@3.49.0

## 2.57.0

### Minor Changes

- 790b6ea: `uploads.importUrl(url)`: copy a picture from a web address into your storage; `StorageExceededError.reason` carries the platform's code for a 413 (`file_too_large` is one file over the limit, not a full storage).

## 2.56.0

### Minor Changes

- 159f409: `CastSwapParams.direction?: { style }` — Flex's art style for a direct Nodaro Motion run (`style: "motion"`): a `style` picker-catalog id that restyles the whole video, worded by the platform. Refused with 400 `unknown_art_style`, `art_style_not_supported` (a saved moodboard) or `art_style_needs_flex` (Precise or a trend run); it never changes the price, and the job records it in `input_data.direction`.
- 5c0129e: New `ModelUnavailableError` (a `ForbiddenError`): a 403 refusing the MODEL rather than the caller — a model this deployment does not offer (`code: "model_not_available"`) or one an admin switched off (`code: "model_disabled"`). It is answered by the credit guard before any credits are held, and `code` keeps the server's own code, so a client can tell it from every other 403 and show its own sentence without reading the English message. `MODEL_UNAVAILABLE_CODES` lists the two codes. A 403 with `insufficient_scope`, any other code or none stays a plain `ForbiddenError` with `code: "forbidden"`.

  A behaviour change for code that compared `err.code === "forbidden"` to mean "any 403": check `err instanceof ForbiddenError` instead, which still catches both.

## 2.55.0

### Minor Changes

- 8edc157: `SafetyBlockHint.subject` can now be `"input_image"`: the provider refused one of the job's input images as possibly copyrighted (always with `class: "copyright"`). Send a different picture; changing the prompt or retrying will not help.
- 15f1456: `Character`, `Creature`, `Location` and `Object` carry their Nodaro Keepers shelf state: `catalog` (on the shared shelf), `catalogSort` (the shelf order) and `catalogCategory` (the shelf heading) — what `setCatalog` writes, now readable from the item's own `get` and `list`. `false` / `0` / `null` on everyone else's rows and on every copy.
- 370b7d2: `client.media.discard({ url })` (`POST /v1/media/discard`) throws away a file you just made and no longer need — a link download replaced before use, a cut superseded by a newer one, a picture imported then cancelled. Not a general delete: the file goes only when it is your own, was made by `downloadVideo`, `process` or a URL import, is under 24 hours old, and no job of yours uses it (output or input); otherwise 409 `not_discardable` and nothing is touched. `discarded: false` = nothing of yours at that address. New type `MediaDiscardResult`. `downloadVideo` gains `exactSection` (cut the section at exactly its range). `media.process(input, { timeoutMs, signal })` takes per-call options, so a client can wait out a long cut (the platform allows 300 s); the core's request options gain `timeoutMs` for that.
- 4fcf98d: Trends: support trends that hide their original clip. On such a trend, `TrendCard.original` and `TrendDetail.original` are the trend's first example, `examples` starts from its second example, and the original clip is never sent. A run's `example` (`TrendRunRequest.example`, `TrendRun.example`) numbers the examples as the trend page lists them; `TrendRun.example` is now optional, absent when a run of such a trend used the example shown as its original.

### Patch Changes

- 33960ee: Trends: document that an example may have no pictures for an optional slot (no key in `TrendExample.slots`). A run that leaves that slot empty with that example keeps it as in the original (`fromExample: false`) instead of being refused with `missing_slot`.
- Updated dependencies [15f1456]
- Updated dependencies [d8aaf38]
  - @nodaro/shared@3.48.0
  - @nodaro/prompts@1.47.0

## 2.54.0

### Minor Changes

- ad5e6c5: `client.characters.generate()` and `client.creatures.generate()` take an optional `subject` — who the picture shows as picker-catalog ids (a person's age, hair and styling, a held prop, a material, an animal), the same `Subject` type and bounds as `nodes.generateImage`'s. The platform writes the wording and folds it into the prompt it sends (after `seedPrompt` / `description`), so a client sends ids instead of phrasing a pick itself; without it the prompt is unchanged.
- ea34461: Nodaro Keepers — a shared catalog of characters, creatures, locations and objects. `client.keepers.catalog({ kind?, cursor?, limit? })` reads the shelf (public: display fields only, cursor-paginated, in shelf order), `client.keepers.copy(kind, id)` puts a copy of an item into the caller's own account through the same rule as cloning a community listing (their own row with the public text, the main image and the variant assets, every file copied into their own storage; a custom voice reduced to its name and sample; editable in Studio; the same copy on every later call; no credits; 413 `storage_limit_exceeded` when the files do not fit), and the admin-only `client.characters.setCatalog(id, { catalog, sort?, category? })` — and the same on `creatures`, `locations` and `objects` — puts one of the admin's own items on the shelf or takes it off. Types: `KeeperKind`, `KeeperCatalogItem`, `KeeperCatalogPage`, `CopyKeeperResult`, `SetKeeperCatalogInput`, `SetKeeperCatalogResult`; subpath `@nodaro/sdk/keepers`.
- f4e983e: `generateVideo` / `textToVideo`: new `audioSoundtrack` option for Kling 4.0. The first reference audio clip plays as the result's soundtrack by default (billed as a reference-video run); `false` keeps every clip a voice sample.
- bf23be9: `trends.list()`: each `TrendCard` now carries the trend's `original` (its display copy, the same address as `TrendDetail.original`, without its length and preview start; absent on a version without one) and `examples` (every example's video in order, `{ videoUrl, posterUrl?, width, height }`, without the pictures its slots used; `[]` on a trend with only its original), so a catalog can show and play each clip without reading every trend's page. `cover` is unchanged.

### Patch Changes

- f2edcc5: `TrendRunDisplaySlot` gains an optional `fromDefault: true`: a slot left empty on a run that the trend's own default pictures filled (`fromExample` is then `false`). Absent on every other slot, so existing runs read exactly as before. Its JSDoc now says that a Full depth trend fills an empty optional slot with the trend's default image for that role if one is set, otherwise the original's look, never an example's pictures.
- Updated dependencies [ad5e6c5]
- Updated dependencies [f4e983e]
- Updated dependencies [ae4a043]
- Updated dependencies [54c3869]
  - @nodaro/prompts@1.46.0
  - @nodaro/shared@3.47.0

## 2.53.1

### Patch Changes

- 33deac2: `client.trends.estimate()` / `run()` document `409 trend_unavailable`: the trend's setup is out of date, so it cannot run until it is updated and a retry gets the same answer (it was a `503`). It arrives as a `NodaroError` with `status` 409 and `code` `"trend_unavailable"`.

## 2.53.0

### Minor Changes

- 767acb7: `castSwap.run()` and `castSwap.estimate()` take `style` (`CastSwapStyle`, also exported): `"precise"` (the default) follows the clip exactly; `"motion"` follows the clip's movement and takes the looks from your photos, more freely. Its price may differ from Precise's: the estimate shows the exact price.

### Patch Changes

- Updated dependencies [767acb7]
  - @nodaro/shared@3.46.0

## 2.52.0

### Minor Changes

- e6a6c14: `client.userSettings.get()` / `update(patch)`: the signed-in person's own settings (`GET` / `PATCH /v1/user/settings`) — the interface language, the gallery visibility, the node-menu and canvas preferences, and `monthlyStatementEmail`, the monthly credit statement opt-in. This release is also the first on npm to carry the Stripe price ids on `billing.plans()` (`prices.monthly.priceId`, `prices.yearly.priceId`, a pack's `priceId`), listed under 2.51.0 in the changelog but published after it.

## 2.51.0

### Minor Changes

- 61bfa44: `billing.plans()` names each price's Stripe id: `prices.monthly.priceId` and `prices.yearly.priceId` on a plan (what `checkout()` and `changePlan()` take, and what the subscription's `stripe_price_id` matches), and `priceId` on a credit pack (`null` when the pack has no fixed Stripe price; a pack can always be bought as a load of its amount).
- 61bfa44: `client.credits.usageSummary()` sums a period's credit usage the way a billing screen draws it: totals (used, purchased, granted, refunded, runs, the average per run), the spend by model and by category, a series over time by day, week or month with no holes, and the spend by session and by workflow. The CLI gains `nodaro billing summary`.

## 2.50.0

### Minor Changes

- 65430eb: `client.billing` reaches the whole billing screen for a first-party app signed in with the person's session: `purchases()` (credit purchases with receipt links), `invoices()` (every payment as a document — Stripe invoices with their PDF, receipts for credit packs and loads), `paymentMethod()` (the card and billing details on file), `autoRecharge()` / `setAutoRecharge()`, `checkout()`, `loadCredits()`, `portal()` and `changePlan()`. The three that send the person to Stripe take `returnPath`, a path on the calling origin to come back to. These routes refuse an API key and an app's OAuth token (`ForbiddenError`).
- 40d4696: `client.credits.history()` lists every movement of the balance, newest first — runs, purchases, grants, refunds, adjustments, expiries — with the balance after each one, the model, the settled charge and the job on a usage row, filters (`kind`, `model`, `from`, `to`, `q`) and a cursor; `client.credits.exportHistory()` is the same as a CSV file. The CLI gains `nodaro billing history` (`--csv` for the file).

## 2.49.0

### Minor Changes

- ba1c2c3: Factory preset pictures come in two sizes: the tile picture (512px wide, `previewUrl`) and a full-screen one (1024px wide). `GET /v1/node-presets/factory` entries carry `previewSrcSet` — both with their widths, ready for an `<img srcset>` — when the preset has both files; `FactoryPresetEntry.previewSrcSet` in the SDK. `@nodaro/prompts/presets` exports the large file map (`FACTORY_PRESET_PREVIEW_LARGE_FILES`), `factoryPresetPreviewSrcSet` and the two widths.
- f99913b: A job's `credits_charged` now includes the steps it ran (the child jobs a run such as Nodaro Motion makes for its reference preparation, mask and video), and jobs carry `credits_held` (the run's hold, its steps' included) and `credits_released` (what went back once every hold in the run settled). A trend run's `creditsCharged` includes its steps the same way, beside `creditsHeld` and `creditsReleased`.

### Patch Changes

- Updated dependencies [ba1c2c3]
  - @nodaro/prompts@1.44.0

## 2.48.0

### Minor Changes

- 5d62976: Nodaro Motion's engines are renamed: **Nodaro Motion Prism** (`"motion-prism"`, was `"motion-pro"`) and **Nodaro Motion Pulse** (`"motion-pulse"`, was `"motion-lite"`). The earlier ids are still accepted wherever an engine is sent and are read as the new ones. The trend routes, the MCP tools and the SDK's `castSwap.estimate()` answer the new ids; until every environment runs the renamed Nodaro Motion engine, a job's `input_data.engine` (and its output's `engine`), and a quote read straight from `POST /v1/cast-swap/estimate`, may still name an earlier id.

  `@nodaro/shared/models`: `NODARO_MOTION_ENGINES` is `["motion-prism", "motion-pulse"]` and `NODARO_MOTION_ENGINE_NAMES` names them Prism and Pulse. `NODARO_MOTION_ENGINE_NAMES` and `CAST_SWAP_ENGINE_OF_NODARO_MOTION` keep the earlier ids as keys, answering the engine each became. `castSwapEngineFrom` reads every id (current, earlier and internal), and `CAST_SWAP_ENGINE_IDS_ACCEPTED` lists them all. New: `NODARO_MOTION_LEGACY_ENGINES` / `NODARO_MOTION_LEGACY_ENGINE_OF` (each earlier id and the id it became), `NodaroMotionLegacyEngine`, and `nodaroMotionEngineFrom` (the public id any engine id names).

  `@nodaro/sdk`: `CastSwapEngine` (and `TrendEngine`) is now `"motion-prism" | "motion-pulse"`. `CastSwapEngineLegacyId` adds `"motion-pro"` and `"motion-lite"`, still accepted in a request. `castSwap.estimate()` answers the quote's `engine` by the current id even when the server names an earlier one. TypeScript code that compares a response's `engine` with `"motion-pro"` or `"motion-lite"` must compare with the new ids.

  `@nodaro/cli`: help text names Nodaro Motion Prism and Pulse.

### Patch Changes

- d8f4384: `TrashSession` documents its fields (`title` `null` = untitled; `projectId` `null` when the session has no project).
- Updated dependencies [ecd39bd]
- Updated dependencies [de7d07b]
- Updated dependencies [5d62976]
- Updated dependencies [edcd8d5]
  - @nodaro/prompts@1.43.0
  - @nodaro/shared@3.45.0

## 2.47.0

### Minor Changes

- 0b69f2b: Nodaro Motion quotes name the run's base fee `breakdown.base` (it was `breakdown.castSwap`), in both the run quote (`CastSwapEstimate`) and the Full Quality quote (`CastSwapFullQualityEstimate`).

  `@nodaro/sdk`: the breakdown types `base`; `castSwap` stays, optional and deprecated, for an older server, which sends only that name. Read `base`, else `castSwap`.

  `@nodaro/cli`: quotes label the part "Nodaro Motion" whichever name the server sent, and `--json` answers `base` only (an older server's `castSwap` renamed).

## 2.46.0

### Minor Changes

- 0c8270a: Cast Swap is now **Nodaro Motion**, with two engines: **Nodaro Motion Pro** (`"motion-pro"`) and **Nodaro Motion Lite** (`"motion-lite"`). Face masking is set by Nodaro per engine; a run no longer sets it.

  `@nodaro/shared/models`: `NODARO_MOTION_ENGINES`, `NodaroMotionEngine`, `NODARO_MOTION_ENGINE_NAMES`, `CAST_SWAP_ENGINE_OF_NODARO_MOTION` / `NODARO_MOTION_ENGINE_OF_CAST_SWAP`, `nodaroMotionEngineOf`, `nodaroMotionEngineName`, `castSwapEngineFrom` (reads either id) and `CAST_SWAP_ENGINE_IDS_ACCEPTED`.

  `@nodaro/sdk`: `CastSwapEngine` is now `"motion-pro" | "motion-lite"`, the id every response names (a trend's `engine`, a trend run's `engine`, a quote's `engine`), with `engineName` beside it on trends and trend runs. A request still takes the old ids (`CastSwapEngineLegacyId`, deprecated). `CastSwapParams.faceMasking` and `CastSwapFaceMasking` are deprecated: the server accepts and ignores them. TypeScript code that compares a response's `engine` with `"seedance-2-5"` or `"kling-4"` must compare with the new ids.

  Quote and completion keys get neutral names: `breakdown.motion` (was `seedance` / `kling`), `breakdown.motionExpected` (was `seedanceExpected`), `breakdown.motionHd` (was `seedanceHd`), `breakdown.privacy` (was `masking`), `privacyCredits` (was `maskingCredits`) and the completion's `privacy` (was `faceMasking`). A Lite run's length fit is `motionLength` (`CastSwapMotionLength`; `klingLength` / `CastSwapKlingLength` still accepted, deprecated). `@nodaro/sdk` types the new names (`maskingCredits` stays, deprecated, for an older server).

  `@nodaro/cli`: help text says Nodaro Motion; quotes list their parts by label, and its `--json` answers the neutral names (an older server's old ones renamed).

- 125054e: The Trash, Move and "everything in this project" for generation sessions and jobs.

  - `client.trash.list(params?: ListTrashParams): Promise<TrashPage>` lists the Trash (`GET /v1/trash`), newest first: `TrashEntry` is `{ kind: "removed", removedAt, session: TrashSession, job }` (an item removed from a session) or `{ kind: "deleted", deletedAt, purgeAt, job }` (a deleted job, kept 30 days). Scope it with `projectId` (`"none"` for the sessions with no project and General), `tool` and `type`.
  - `client.sessions.removeItem(id, jobId, { forever? })` now moves the item to the session's Trash; `{ forever: true }` deletes an item already removed for good (a 409 `NodaroError` `not_in_trash` on a live one). `client.sessions.restoreItem(id, jobId)` brings it back. `client.sessions.moveItems(targetId, { jobIds, fromSessionId })` moves items between sessions in one transaction (the source keeps them as removed, so a move is undoable) — a session in another project is how an item moves to another project. `client.sessions.items(id, { removed: true })` lists a session's removed items; `ListSessionsParams.projectId` takes `"none"`; `GenerationSession.removedCount` and `SessionItem.removedAt` are new; `importItems` revives a removed item.
  - **Behavior change for `client.jobs.delete` callers:** `DELETE /v1/jobs/:id` now answers `404` (a `NotFoundError`) for a job that is not yours or does not exist — it used to answer success whatever the id — and an OAuth app now needs the `assets:write` scope to delete or restore a job (it needed none).
  - `client.jobs.delete(id, { forever? })` now moves the job to the Trash (hidden from every read, restorable for 30 days, then deleted for good, as a delete always was (the job and its private media; a copy saved to the Library stays)); `{ forever: true }` deletes a job already in the Trash now. `client.jobs.restore(id)` brings it back into every session it was in. `ListJobsParams` takes `projectId` (`string | "none"`), `inSession` (`false` = General) and `withSessions`; `Job.sessions?: JobSessionRef[]` and `Job.deleted_at?` are new.

- 84ee89f: `VideoUpscaleParams` takes `targetResolution` ("720p" | "1080p" | "4k") and `targetFps` (15–60) for Topaz; `upscaleFactor` is deprecated (still accepted, mapped over the source's size).

### Patch Changes

- Updated dependencies [6f9d4f8]
- Updated dependencies [0c8270a]
- Updated dependencies [84ee89f]
  - @nodaro/shared@3.44.0

## 2.45.1

### Patch Changes

- 9d9fe04: `VIDEO_MASK_RECIPE` (`@nodaro/shared/media`): the version of what a Video Mask run's mask looks like for a given clip and settings, starting at `"2026-10-25"`. Every finished `video-mask` job now reports it as `output_data.recipe`, so a mask stored and reused later can tell when the algorithm that made it has changed.

  `@nodaro/sdk`: `media.videoMask`'s documentation lists the output's new `recipe`.

- Updated dependencies [9d9fe04]
  - @nodaro/shared@3.43.0

## 2.45.0

### Minor Changes

- 12f9aac: Trends show their original. `TrendDetail.original?` (`TrendOriginal`: `{ videoUrl, posterUrl?, width, height, durationSec, previewStartSec? }`) is the clip every run of the trend starts from, as you may show it: a browser-safe (H.264 MP4) copy, with where the 4-second preview starts when the trend offers one (`0` included). It is absent only on a version without a display copy (and from an older server). `TrendDetailSlot.hintImageUrl?` is a picture of who or what the slot is in the original, for an empty slot; a run never sends it. A trend may now be published with no example: its `examples` is `[]` and its card's `cover` is the original's copy (`TrendCard.cover` is the first example, else the original). On such a trend, leave `TrendRunRequest.example` out (sending one answers `400 example_out_of_range`): an optional slot left out then stays as in the original (no pictures, `fromExample: false`), and the run records `TrendRun.example` `0` ("no example"; never show it as "Example 0").

### Patch Changes

- 906b8ed: Estimated credit figures are marked `≈N` (was `~N`) in `nodaro nodes list`, `nodaro models cost` and `nodaro workflows` output, matching the editor and the apps. The SDK's doc comments for estimate fields say `≈N` too; no type or behaviour changes.
- 7c5daf4: `RenderFinalQuote` gains `holdCredits`: what the run holds while it renders (a UGC clip at its hold), never below `estimatedCredits`. `sufficient` is checked against it, and a refused `renderFinal` names it as `InsufficientCreditsError.required`.
- 14402d5: Video Mask: `holdLastMask` / `--hold-last-mask` now say the mask is held for at most 1 second.
- 1999c19: Video Mask re-detection: `nodaro media video-mask --redetect-every <sec>` (0 = off, or 1–10) sends `redetectEverySec`, and `client.media.videoMask` documents it — the subject is detected again every that many seconds, so someone who walks in or turns to the camera mid-shot is masked. Slower; same price.
- Updated dependencies [2c92a8c]
- Updated dependencies [14402d5]
- Updated dependencies [1999c19]
  - @nodaro/shared@3.42.0
  - @nodaro/prompts@1.42.1

## 2.44.0

### Minor Changes

- 914e157: Cast Swap runs on two engines. `CastSwapParams.engine` (`CastSwapEngine`: `"seedance-2-5" | "kling-4"`; left out = Seedance 2.5, as before) chooses it on `run()` and `estimate()`. Kling 4 renders `"720p"` (its default) or `"1080p"` and has no draft: `draft: true` answers `400 draft_unsupported`, and 480p is refused. Its Full Quality makes a NEW take at 1080p from a completed 720p run's inputs: `CastSwapFullQualityEstimate.kind` (`CastSwapFullQualityKind`: `"same-take" | "new-take"`; absent from an older engine = same take) says which. Trends: `TrendDetail.engine?` (`TrendEngine`; absent = Seedance 2.5) and its `resolutions` (Kling 4: `["720p", "1080p"]`, default first), `TrendRun.engine?` (absent = Seedance 2.5), a Kling 4 720p run's `fullQualityUntil`, and the `draft_unsupported` / `resolution_unsupported` refusals of `estimate()` / `run()`. A Kling 4 quote names its `engine`, prices the take as `breakdown.kling` (in place of `seedance` / `seedanceExpected`), with `expectedCredits` equal to `totalCredits` and `settlesLower: false`; a Kling 4 Full Quality quote has `breakdown.kling` in place of `seedanceHd`. So `CastSwapEstimate.breakdown.seedance` and `CastSwapFullQualityEstimate.breakdown.seedanceHd` are now optional (absent on Kling 4). Kling 4's own refusals: `draft_unsupported`, `resolution_unsupported`, `output_format_unsupported` and `too_many_images` (more than 10 images in a run); its 8,000-character prompt cap answers `prompt_too_long`. `CastSwapParams.klingLength` (`CastSwapKlingLength`: `"cut-end"` — the default — or `"cut-start"`) sets which end of the clip a Kling 4 run cuts to whole seconds; Seedance 2.5 ignores it.

  Release order: the Cast Swap engine that declares `engines` (and reads `klingLength`) must be pinned on an environment BEFORE this platform version is relied on for Kling 4 there. A platform whose engine predates it refuses a Kling 4 trend run (`engine_unsupported`) or MCP `cast_swap` (`engine_unavailable`) instead of letting it run on Seedance.

- 54d4de2: List your MCP conversations — each a flow an assistant built from its steps: `client.workflows.listMcpConversations({ month, sources })` (`GET /v1/mcp-conversations`) and `nodaro workflows mcp-conversations [--month YYYY-MM] [--source claude,chatgpt]`.
- dc55645: `PickerOption.imageSrcSet`: a picker option pictured by a Nodaro CDN render (on Nodaro Cloud: the look pickers and, new, the music and voice pickers' pictures) also carries its picture at 240, 480, 960 and 1920px wide as an HTML `srcset` value, so a large tile stays sharp.

### Patch Changes

- Updated dependencies [914e157]
- Updated dependencies [a76b30a]
- Updated dependencies [dc55645]
- Updated dependencies [dc55645]
  - @nodaro/shared@3.41.0
  - @nodaro/prompts@1.42.0

## 2.43.0

### Minor Changes

- fea87e4: `client.jobs.list({ source })` filters your jobs by the surface that created them (`"mcp"`, `"cli"`, `"sdk"`, `"web"`, …), one value or a list; the `JobSource` type names them.

## 2.42.0

### Minor Changes

- 7621ecf: Trends: a trend can offer only some chips on a slot. `TrendDetailSlot.chips` (always present) lists the chips you may set on that slot, in its kind's order (`[]` = none), and `defaults` covers only those; the new `TrendChipKey` type names a chip. A chip of the slot's kind that it does not list is fixed by the trend, and `estimate()` / `run()` refuse sending it with `400 chip_not_offered` (`err.details` is `{ slot, chip }`). The CLI's `--choice` help says to send only the chips `trends get` lists.

## 2.41.0

### Minor Changes

- 9ab753b: `CastSwapEstimate` gains the charge a Cast Swap run is expected to come to: `expectedCredits` (the hold with the video model's expected charge in place of its hold; never above `totalCredits`) and `breakdown.seedanceExpected` (that expected video-model charge, which takes `breakdown.seedance`'s place in `expectedCredits`). `totalCredits` is now documented as what is held when the run starts; the run is charged what it actually costs. Both new fields are optional: an older Cast Swap engine leaves them out, so read `totalCredits` then.

## 2.40.0

### Minor Changes

- b9864da: `GenerateVideoParams` and `TextToVideoParams` type `keepOriginalSound` (Kling 4.0: keep a reference video's own sound), and the `characterReferences` docs cover Kling 4.0's named subjects (up to 7, 2–4 images each through `bodyImageUrl` / the new `extraImageUrls`).

### Patch Changes

- Updated dependencies [b9864da]
  - @nodaro/shared@3.40.0
  - @nodaro/prompts@1.41.0

## 2.39.0

### Minor Changes

- 37ac7be: Cast Swap face masking leaves 10 % margins at the left and right of the frame by default: a face centred there (someone walking in at the edge) is not masked. `CAST_SWAP_FACE_MASKING_DEFAULTS` gains `zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 }` and names the default fill, `fill: "blur"`. The SDK's `CastSwapFaceMasking.zone` documents that default and now also takes `null`, which, like all four margins 0, means no margins.

### Patch Changes

- Updated dependencies [37ac7be]
  - @nodaro/shared@3.39.0

## 2.38.0

### Minor Changes

- d20adcd: Studio operation receipts type `detail` and the ops answers type `warningDetails`: the same lines as data (`StudioOpsText`, `{ template, vars }`), for a client that words them in the person's language. `summary` and `warnings` stay the English fallback.

## 2.37.0

### Minor Changes

- 27048fa: Cast Swap (`client.castSwap`) finishes a draft at Full Quality: `fullQualityEstimate(jobId)` (`POST /v1/cast-swap/:jobId/full-quality/estimate`, free) returns `CastSwapFullQualityEstimate` (`{ totalCredits, breakdown: { castSwap, seedanceHd }, availableUntil }`; `seedanceHd` is 0 when an earlier try's 1080p render is reused), and `fullQuality(jobId, { sessionId? })` (`POST /v1/cast-swap/:jobId/full-quality`, spends credits) re-renders the draft's take at 1080p as a new job, answering `{ jobId }`, or `{ jobId, existing: true }` when this draft's Full Quality is already running or done. `jobId` is a finished draft run (a Cast Swap or trend run made as a draft), within 7 days of completing. Refusal codes are typed as `CastSwapFullQualityRefusalCode` (`unauthorized`, `not_found`, `not_completed`, `not_a_draft`, `draft_expired`, `full_quality_pending`, `full_quality_unavailable`, `insufficient_credits` and the workspace caps, `job_blocked`, `job_read_failed`, `estimate_unavailable`, `host_too_old`); `full_quality_pending` (409, `details.retryable: true`) is not final — an earlier try's 1080p render of the draft is being reviewed or has not started yet, so try again later — while `full_quality_unavailable` is final. `CastSwapParams` gains `references` (`CastSwapReference[]`, at most 5): fixed references, each 1–3 images of one thing plus the `line` that names it (`{image}` in the line stands for its first image), sent as given and counted toward the 30 images.

  Trends (`client.trends`): `TrendRunRequest` gains `origin` — on `run()`, the client app's slug (e.g. `"tools"`), stored on the run's job as `input_data.origin` so `jobs.list({ origin })` finds it.

- 45a4c2d: Errors keep more of the server's answer. Every `NodaroError` now carries `details`: the error envelope's fields other than `code` and `message`, as sent (a trend refusal's `slot`, a publish refusal's `reasons`, a validation error's `issues`, …), so a caller can act on them without an SDK release.

  A 402 keeps its own code (a behaviour change). `InsufficientCreditsError.code` now carries the server's code — the 402 envelope's `error.code` — instead of always `insufficient_credits` (for example `free_video_limit`, `insufficient_app_credits`), and a spending cap someone else set — `budget_exceeded` (a workspace's budget), `member_cap_exceeded` (your cap in a workspace), `user_allowance_exceeded` (a deployment's per-user allowance) — is the new `CreditCapExceededError`, a subclass of `InsufficientCreditsError` (so existing `instanceof` catches still catch it). `CREDIT_CAP_CODES` and the `CreditCapCode` type are exported. An allowance's `remaining` is read as `available`. Code that compared `err.code === "insufficient_credits"` to mean "any 402" should check `err instanceof InsufficientCreditsError` instead.

- 45a4c2d: `client.trends` gains `getRun(jobId)` (`GET /v1/trends/runs/:jobId`: one of your trend runs, in the same shape as `runs()`; a job that is not your own trend run is a `NotFoundError`) and `tags({ locale? })` (`GET /v1/trends/tags`: the tags in use on published trends, most used first, as `TrendTag { tag, label, count }` with the label in your language). A Full Quality version of a draft is now listed as a run of its own: `TrendRun` gains `fullQualityOf` (the draft it was made from, else `null`); only the newest Full Quality try per draft is listed (running, done, or its last failure; an older failed or cancelled try is left out of `runs()`, and `getRun()` still reads it by its id); a draft's `fullQuality` becomes a pointer only to that newest try, `{ jobId, status } | null` (its `videoUrl` is gone — read the upgrade's video from its own run). `"tags"` joins `"runs"` as a slug the slug methods refuse before any request.

## 2.36.0

### Minor Changes

- e6b7cbb: `CastSwapParams` takes `faceMasking?: CastSwapFaceMasking` (`POST /v1/cast-swap` and `/v1/cast-swap/estimate`): cover the faces in the source clip before the video model sees it, keeping their movement and lip timing. `mode` is `"off"` (as if left out), `"always"` (masked before the first attempt) or `"auto"` (retried once with the faces masked, only if the video model refuses the source clip); optional `fill` (`"blur"`, the default, or `"depth"`), `minFaceHeightPct` (default 15), `maxFaceHeightPct` (default 0 = no limit), `zone` (`CastSwapFaceMaskingZone`: frame margins, 0–49 % each, where a face is not masked), `blurStrengthPct` (default 2) and `threshold` (default 0.5). `CastSwapEstimate` gains `breakdown.masking?` (in `totalCredits` with `"always"`) and `maskingCredits?` (`"auto"`: charged only if the masked retry runs; not in `totalCredits`). With `"auto"`, `breakdown.masking` is also present (equal to `maskingCredits`) but not added to `totalCredits`. A completed job's output carries `faceMasking: { applied, reason }`.
- a62ed2b: Cast Swap (`client.castSwap`) takes pet and product roles: `CastSwapPetRole` (`{ kind: "pet", name, images, body?, coat? }`) and `CastSwapProductRole` (`{ kind: "product", name, images, shape?, finish? }`), up to 3 of each beside 6 people and 1 location, with at most 30 images in all. `CastSwapParams` gains `resolution` (`"480p"` default, `"720p"`, `"1080p"`), `draft` (on by default at 480p, refused above it) and `prepareReferences` (default `true`: each person, pet and product's images are first made into one clean reference picture, for extra credits and about a minute; `false` uses your images as they are); `quality` is deprecated in favor of `resolution` + `draft`. `CastSwapEstimate.breakdown` gains `references`, the reference-preparation cost (0 when it is off or there is nothing to prepare), and `totalCredits` includes it.
- b64cf61: `CastSwapParams` takes `prePrompt?: string` (`POST /v1/cast-swap` and `/v1/cast-swap/estimate`): your own words placed at the start of the prompt, before the role instructions, at most 4,000 characters. Mention a role as `{role:N}`, as in `postPrompt`; the same refusals apply (`invalid_role_mention`, `raw_reference_token`). Like `postPrompt`, a `prePrompt` alone is enough to run (no role needs images).
- b64cf61: Every Cast Swap role type (`CastSwapPersonRole`, `CastSwapLocationRole`, `CastSwapPetRole`, `CastSwapProductRole`) takes the preview-only settings of the new `CastSwapRolePreviewSettings`: `previewName?: string`, the name used instead of `name` when `preview` is `true`, and `inPreview?: boolean` (default `true`), where `false` leaves the role out of the preview — its images are not sent, prepared or charged. A full run ignores both. A preview with every role left out (always, even with a `prePrompt` or `postPrompt`), or with no role kept in it that has images and no `prePrompt` or `postPrompt`, answers 400 `no_roles_in_preview`. A prompt that would build too long now answers 400 `prompt_too_long` before anything is charged.
- 6ca1576: `JobErrorHint` gains a third arm, `CreditsHint` (`{ kind: "credits", code }`, exported): a job that ran out of credits partway — a step that reserves its own credits, such as the video a Cast Swap or trend run dispatches, was refused — carries it on `error_hint`. The job is refunded; `code` is the refusal's code (`insufficient_credits`, or a plan or workspace cap such as `free_video_limit`). A trend run's `error.code` is then `credits`. Code that narrows `JobErrorHint` with a two-way `if`/`else` should check `kind` explicitly.
- a7b7f73: `JobErrorHint` gains a fourth arm, `InputRefusedHint` (`{ kind: "input-refused", subject: "input_video" }`, exported): the provider refused the job's input video without naming a content-policy class. `SafetyBlockHint` gains an optional `subject: "input_video"`, present when a content-policy block (for example `copyright`) was about the input video rather than the prompt, a reference image or the output. Either way the fix is a different clip. Code that narrows `JobErrorHint` with an exhaustive `if`/`else` should check `kind` explicitly.
- da72776: `credits.modelCosts()` results carry the metered LLM estimates: `ModelCostsResult.estimates?: string[]` lists the identifiers whose figure is an estimate (show `~N`), and `ModelCostsResult.errorCodes?` says why an identifier in `errors` has no price (`llm_model_unpriced`). New `ModelCostResult` type for `GET /v1/credits/model-cost` (`estimate?: true`). Both fields are omitted for a batch of fixed-price identifiers, which answers exactly as before.
- da72776: Apps, templates and tutorials carry `estimatedCreditsIsEstimate?: true` when the listed price holds a metered LLM call's estimate (show it `~N`), and a use-case estimate (`UseCaseEstimate`) carries `estimate?: true` when a step is one.
- da72776: `NodeDescriptor.estimate?: true` (`nodes.list()` / `nodes.get()`): a metered LLM node's `creditCost` is its default model's typical-call estimate — charged its actual usage after the run, so show it `~N`. Absent for a fixed price.
- 23af759: `TextToVideoParams` takes `contentPolicyRewrite?: boolean` (`POST /v1/text-to-video`). Absent or `true` keeps today's behaviour; `false` = a copyright refusal fails the job instead of retrying once with a reworded prompt.
- e6b7cbb: `client.trends`: `TrendRunRequest.previewJobId?` (a uuid) — on a full run, the `jobId` of your own completed preview run of the same trend. When that preview showed the clip needs its faces masked, the full run masks them from the start (and `estimate()` prices it that way); any other job is ignored without an error. `TrendEstimate.maskingCredits?`: on a trend that masks faces only when needed, the credits charged on top if the video model refuses the clip and the run is retried with the faces masked. It is not part of `expectedCredits` or `holdCredits`, and `breakdown.masking`, listed beside it, is not either.
- 71f379d: `client.trends` (also `@nodaro/sdk/trends`): browse the published trend catalog and run a trend with your own pictures. `list(params?)` (`GET /v1/trends`; `q`, `tag`, `favorites: true`, `locale`, `cursor`, `limit` 1–60) and `runs(params?)` (`GET /v1/trends/runs`; `trend`, `cursor`, `limit`) return `{ data, next }` pages; `get(slug, { locale }?)` returns a `TrendDetail`; `estimate(slug, request)` returns `{ expectedCredits, holdCredits, breakdown }` and spends nothing; `run(slug, request, { idempotencyKey }?)` starts a run (202) and returns `{ jobId }` (the key is sent as the `Idempotency-Key` header); `favorite(slug)` / `unfavorite(slug)` (`PUT` / `DELETE /v1/trends/:slug/favorite`, 204). Types: `TrendCard`, `TrendDetail`, `TrendDetailSlot`, `TrendExample`, `TrendRunRequest`, `TrendRunSlot`, `TrendChips`, `TrendChoice`, `TrendSlotKind`, `TrendResolution`, `TrendEstimate`, `TrendRunOptions`, `TrendRun`, `TrendRunDisplaySlot`, `ListTrendsParams`, `ListTrendRunsParams`, `TrendPage`. Refusals: 400 (`validation_error`, `missing_slot`, `unknown_slot`, `invalid_choice`, `example_out_of_range`, `preview_unavailable`, `invalid_slot_mention`, `prompt_too_long`; slot errors carry `slot`), 401, 404 `not_found`, 502 `engine_error`, 503 `engine_unsupported` / `trend_unavailable`, 503 `not_available` (no trend catalog on this server yet). `estimate` / `run` answer the video engine's refusals with the trend routes' own codes and fixed text, never the engine's message or `issues`: 400 `trend_run_rejected` (or `clip_out_of_range`, `preview_out_of_range`, `video_unreadable`, `unsafe_url`, `raw_reference_token`), 402 as given, 413 `storage_limit_exceeded`, 422 `job_blocked`, 429 `rate_limited`, 503 `engine_unsupported` / `estimate_unavailable`, else 502 `engine_error`. `"runs"` is never a slug: `get` / `estimate` / `run` / `favorite` / `unfavorite` throw a `TypeError` for it before any request. `sessionId` and `projectId` are accepted but not yet applied (trend runs are not filed into sessions or projects yet). Cloud edition only.

### Patch Changes

- da72776: `client.jobs.cancel(id)`: `CancelJobResult` now types the `inFlight?: boolean` the server already returns. Its JSDoc (and `cancelOnAbort`'s) states how a metered LLM job is cancelled. If its call has started, the cancel answers `{ success: true, cancelled: 0, inFlight: true }`, and the job finishes and is charged only what it used. If it is stopped before its call starts, it is refunded, except for what an earlier attempt of the same job already used (a retry after a billed attempt), which is charged. A synchronous metered LLM request cancelled before its call is sent answers `409 job_cancelled`; one whose call start cannot be recorded answers `503 job_start_failed`. Neither is charged. Both arrive as a `NodaroError` with that `code`.
- da72776: `RenderFinalQuote.estimatedCreditsIsEstimate?: true` (`workflows.estimateRenderFinal()`): present when the quoted run executes an LLM node, which is charged its actual usage after the run — show the figure `~N`. The prompt helper's `advancedMode` documentation now states how a direct-lane call is billed per model (its actual usage at the vendor's direct rate), and the one-rung bump only where the server prices LLM calls by tier.
- 5730599: Mask Composite takes `fill`: `"video"` (the default — the foreground, as before), `"pixelate"` (the background itself in blocks of `pixelSizePct` % of the frame width, 0.2–10, default 1.25) or `"blur"` (the background blurred, gaussian sigma `blurStrengthPct` % of the frame width, 0.1–5, default 2) — both relative, so a setting looks the same at any resolution. Pixelate and blur take no foreground: `MaskCompositeRequest.foregroundUrl` is now optional (required for the video fill), the result follows and is priced on the background, and the result always carries the background's sound (`audioSource` is ignored for these fills). `@nodaro/shared` adds `MASK_COMPOSITE_FILLS`, the `PIXEL_SIZE_PCT_*` / `BLUR_STRENGTH_PCT_*` bounds, the new defaults and settings fields, and `maskCompositeFillOf` / `maskCompositeUsesForeground` / `maskCompositeLeadHandle` / `maskCompositeEffectiveAudioSource`. `nodaro media mask-composite` gains `--fill`, `--pixel-size-pct` and `--blur-strength-pct`; with `--fill pixelate|blur` it takes `<backgroundUrl> <maskUrl>`.
- 23af759: Mask Composite takes `opacity` (0–1, default 1): how strongly the foreground covers the background inside the mask — inside it the result is `opacity × foreground + (1 − opacity) × background`. `MASK_COMPOSITE_BOUNDS` gains `OPACITY_MIN` / `OPACITY_MAX`, `MASK_COMPOSITE_DEFAULTS` and `MaskCompositeSettings` gain `opacity`, and `resolveMaskCompositeSettings` clamps it. `client.media.maskComposite` documents the field (its `MaskCompositeRequest` carries it).
- 5730599: Video Mask takes `holdLastMask` (default false): frames where the subject is lost — a mask covering under 0.002 % of the picture (`VIDEO_MASK_LIMITS.HOLD_EMPTY_BELOW_FRACTION`) — repeat the most recent non-empty mask; frames before the first detection stay empty, and the frame count, rate and size are unchanged. `VIDEO_MASK_DEFAULTS` and `VideoMaskRequest` gain the field; the job output reports `heldFrames` when it is on. `nodaro media video-mask` gains `--hold-last-mask`.

  Video Mask also takes `minSubjectHeightPct` (0–100, default 0 = off): every connected region (8-connected) whose bounding box is shorter than that % of the frame height is dropped from each frame, before `holdLastMask` — so a frame left with only small regions is held from the last frame with a big subject. `VIDEO_MASK_LIMITS` gains `MIN_SUBJECT_HEIGHT_PCT_MIN` / `MAX`; the job output reports `droppedRegions` when it is on. `nodaro media video-mask` gains `--min-subject-height <pct>`.

  Video Mask also takes `maxSubjectHeightPct` (0–100, default 0 = off), the mirror of the minimum: regions TALLER than that % of the frame height are dropped, in the same pass and before `holdLastMask`. With both set a region is kept when min ≤ height ≤ max; min > max is refused (400). `VIDEO_MASK_LIMITS` gains `MAX_SUBJECT_HEIGHT_PCT_MIN` / `MAX`. `nodaro media video-mask` gains `--max-subject-height <pct>`.

- a7b7f73: `client.media.videoMask`: the job's output now carries `kept` (boolean) — whether any region is left on any frame after the size and zone filters (false only for an empty mask). Read it rather than `coverage`, which is rounded to 4 decimals, so a mask of a few pixels reads 0 there.
- a7b7f73: Video Mask `zone` and `perShot`, on every surface.

  - `@nodaro/shared`: `VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN` / `ZONE_MARGIN_PCT_MAX` (0–49 % a side), `VIDEO_MASK_DEFAULTS.zone` (`null`, off), `VIDEO_MASK_DEFAULTS.perShot` (`false`, off), the `VideoMaskZone` type (`{ leftPct, rightPct, topPct, bottomPct }`) and `resolveVideoMaskZone`, which reads a zone the way the region filter does (margins clamped to 0–49, anything else 0, all 0 = null).
  - `POST /v1/video-mask` accepts `zone`: only the regions whose bounding-box centre lies inside the inner rectangle the margins leave are kept, after the size cuts and before `holdLastMask`. It accepts `perShot`: the clip's scene cuts are found first and every cut starts a new model request, so the subject is detected again in every shot (a subject that appears after a cut is found) and `holdLastMask` never carries a mask across a cut; each shot's mask is fitted to that shot's exact frame count, so a clip with no cut gives the same mask, fitted to the clip's exact frame count. The job's output reports `shots`.
  - `@nodaro/sdk`: `VideoMaskRequest` (and so `client.media.videoMask`) gains `zone?: { leftPct?, rightPct?, topPct?, bottomPct? } | null` (each 0–49 % of the frame, a margin left out is 0; null = off) and `perShot?: boolean`.
  - `@nodaro/cli`: `nodaro media video-mask` gains `--zone L,R,T,B` (each margin a plain decimal — `5`, `5.`, `.5` — as the API reads it) and `--per-shot`.

- Updated dependencies [e6b7cbb]
- Updated dependencies [da72776]
- Updated dependencies [da72776]
- Updated dependencies [da72776]
- Updated dependencies [5730599]
- Updated dependencies [23af759]
- Updated dependencies [5730599]
- Updated dependencies [a7b7f73]
  - @nodaro/shared@3.38.0

## 2.35.0

### Minor Changes

- bab9181: Add `client.jobs.fromUpload(params)`: record an image edited in the browser (stored with `client.uploads.upload`) as a completed, private, free `image-edit` job linked to the job or upload it was made from, so it can be rated, favorited, listed and filed into a session like any image job. One upload is one job. Add `client.uploads.uploadJson(json)` to store an editor's design state and pass its url as `editStateUrl`. New types: `JobFromUploadParams`, `UploadJsonResult`.

## 2.34.0

### Minor Changes

- 22bd5d0: `client.castSwap` (also `@nodaro/sdk/cast-swap`): `run(params, { idempotencyKey }?)` starts a Cast Swap job (`POST /v1/cast-swap`, 202 `{ jobId }`; `idempotencyKey` is sent as the `Idempotency-Key` header, 8–200 characters or the server answers 400, and a repeat with the same key within the ~10 s dedup window answers 200 `{ jobId, deduped: true }` with an `X-Dedup-Hit` header) that replaces the people and/or location in a short video, and `estimate(params)` quotes it first (`POST /v1/cast-swap/estimate`). Types: `CastSwapParams`, `CastSwapRunOptions`, `CastSwapRole` (`CastSwapPersonRole` / `CastSwapLocationRole`), `CastSwapTraitSource`, `CastSwapEstimate`. Refusals: 400 (`validation_error`, `raw_reference_token`, `invalid_role_mention`, `unsafe_url`, `video_unreadable`, `clip_out_of_range`, `preview_out_of_range`), 401, 402, 404, 422 `job_blocked`, 503 `host_too_old` / `estimate_unavailable`. Cloud edition only.
- 5e6861c: `VideoToVideoParams` types a Seedance edit's `referenceImageUrls`, `referenceVideoUrls` (extra clips after the source, `{video:2}` on) and `referenceAudioUrls`, and `nodes.quote("video-upscale", VideoUpscaleParams)` is typed: a Seedance 2.5 draft's 1080p finalize can be priced before it runs.

## 2.33.0

### Minor Changes

- fbf0b82: `client.edit.clipPack` and `client.edit.estimateClipPack` take the recordings of one conversation, as Tighten Episode and Trailer do: `ClipPackInput` extends `UseCaseRecordingsInput` — `mediaUrls` (in order, instead of `mediaUrl`), an optional `masterAudioUrl` and the `cameras` settings (`{ wide, synced, speakerCameras }`); each clip then cuts to whoever is talking. Its `mediaUrl` is now optional; existing calls send the same body. Passing both `mediaUrl` and `mediaUrls`, or neither, rejects with a `TypeError` before any request. Several recordings or a Master audio need Speaker Map: where it is not available to the caller, the request is refused `403 node_not_available`. `ClipPackInput.framingSource` (`"auto" | "static" | "tracking"`) picks how a framed pack follows its speakers: `"tracking"` runs Speaker Frames once over the whole pack.

  `nodaro edit clip-pack` takes the same recordings flags as `edit tighten-episode`: repeat `--media` for the cameras of one conversation (in order), `--master-audio <url>`, and `--wide-camera <n>`, `--synced` and `--speaker-camera <speaker>=<recording>` (repeatable; 0 = the wide shot), and `--framing-source <auto|static|tracking>` (not with `--framing none`). One `--media` sends the one-recording request as before.

- b3dbb2a: Speaker Layout: frame a whole recording by speaker — the same length, nothing cut. The SDK gains `client.edit.speakerLayout(input, options?)` (`POST /v1/speaker-layout`) and `client.edit.estimateSpeakerLayout(input)` (`POST /v1/speaker-layout/estimate`), with the `SpeakerLayoutInput` type: one recording (`mediaUrl`) or the recordings of one conversation (`mediaUrls`, `masterAudioUrl`, `cameras`), `targetAspect`, `layout`, `switchType`, `emphasisStyle`, `framingSource` and `reviewBeforeRender`. `continueUseCase` continues its runs; a Render final takes no `editedEdl` (refused `400 use_case_no_plan`). The CLI gains `nodaro edit speaker-layout`, and `nodaro edit continue-use-case --type speaker-layout`. Not yet enabled on nodaro.ai.
- caf9fb6: Tighten Episode can follow faces: `edit.tightenEpisode` / `edit.estimateTightenEpisode` take `framingSource` (`"auto"`, `"static"` or `"tracking"`) with a framing, and `nodaro edit tighten-episode` takes `--framing-source <source>` with `--framing`. `"static"` (the default) splits the frame evenly by speaker; `"tracking"` follows faces with Speaker Frames (charged per started block of 1,000 sampled frames; refused where Speaker Frames is not available to you); `"auto"` follows faces while Speaker Frames is available to you, else the even split.
- 4636a3e: `client.edit.episodeTrailer` and `client.edit.estimateEpisodeTrailer` take the recordings of one conversation, as Tighten Episode does: `EpisodeTrailerInput` extends `UseCaseRecordingsInput` — `mediaUrls` (in order, instead of `mediaUrl`), an optional `masterAudioUrl` and the `cameras` settings (`{ wide, synced, speakerCameras }`). Its `mediaUrl` is now optional; existing calls send the same body. Passing both `mediaUrl` and `mediaUrls`, or neither, rejects with a `TypeError` before any request. Several recordings or a Master audio need Speaker Map: where it is not available to the caller, the request is refused `403 node_not_available`.

  `nodaro edit episode-trailer` takes the same flags as `edit tighten-episode`: repeat `--media` for the cameras of one conversation (in order), `--master-audio <url>`, and `--wide-camera <n>`, `--synced` and `--speaker-camera <speaker>=<recording>` (repeatable; 0 = the wide shot). One `--media` sends the one-recording request as before; a Cameras flag without several recordings or a Master audio exits 1 before any request.

- bc00ecf: `client.edit.tightenEpisode` and `client.edit.estimateTightenEpisode` take the recordings of one conversation: `mediaUrls` (in order, instead of `mediaUrl`), an optional `masterAudioUrl` and the `cameras` settings (`{ wide, synced, speakerCameras }`) — the new `UseCaseRecordingsInput`, merged into `TightenEpisodeInput` (its `mediaUrl` is now optional; existing calls are unchanged). Passing both `mediaUrl` and `mediaUrls`, or neither, rejects with a `TypeError` before any request. Several recordings or a Master audio need Speaker Map: where it is not available to the caller, the request is refused `403 node_not_available`.

  `nodaro edit tighten-episode` takes the same: repeat `--media` for the cameras of one conversation (in order), `--master-audio <url>`, and the Cameras flags `--wide-camera <n>`, `--synced` and `--speaker-camera <speaker>=<recording>` (repeatable; 0 = the wide shot). One `--media` sends the one-recording request as before; a Cameras flag without several recordings or a Master audio, or a malformed one, exits 1 before any request.

### Patch Changes

- Updated dependencies [fbf0b82]
- Updated dependencies [82169cf]
- Updated dependencies [fbf0b82]
- Updated dependencies [f75505f]
- Updated dependencies [b3dbb2a]
- Updated dependencies [866182e]
- Updated dependencies [bc00ecf]
- Updated dependencies [4636a3e]
  - @nodaro/shared@3.37.0

## 2.32.0

### Minor Changes

- 1f772b2: `nodes.quote(type, params)` prices a run before it starts (`POST /v1/quote`): the credits it reserves, what it is expected to cost, and why — typed for `text-to-video`, `generate-video` and `video-to-video`. `nodes.run("video-to-video", VideoToVideoParams)` is typed (Seedance 2.5 edits included), and every typed video overload takes `{ idempotencyKey }`. `GenerateMaskRequest` / `GenerateMaskOutput` are exported again.
- afcd88d: `client.credits.claimWelcomeOffer()` accepts an optional `locale` — the interface language the user answered in, the id of a language Nodaro ships such as `"en"`, `"ja"` or `"pt-BR"`. It is recorded with the consent as the language of the latest one; a value that does not match an id exactly is stored as absent, never refused.

### Patch Changes

- Updated dependencies [1f772b2]
  - @nodaro/shared@3.36.0

## 2.31.0

### Minor Changes

- 589f01a: Clip Pack (`clip-pack`) — a podcast or interview recording cut into a pack of short clips, each framed and captioned by default, in one call.

  - `@nodaro/shared`: `clip-pack` joins `FAN_OUT_EACH_HANDLES` (its `clips` output is one clip per planned clip: each on an Each wire), `DYNAMIC_PRODUCER_TYPES` (its clips are video, or audio for an audio recording) and `REVIEW_HOLDING_USE_CASE_TYPES` (a Clip Pack with Review before render on holds what follows it, like Tighten Episode). Its `json` output (the plan's clip set) is declared an EDL, and its clips present as media. New `SpeakerSwitchId` type (a Speaker View switch id: `cut`, `pan`, `zoom` or `xfade:<transition>`). New `USE_CASE_NOTHING_KEPT` (`"use_case_nothing_kept"`) and `USE_CASE_NOTHING_KEPT_MESSAGE`: a Render final whose review dropped every clip is refused 409 before anything is held or written.
  - `@nodaro/sdk`: `client.edit.clipPack` and `client.edit.estimateClipPack` (`ClipPackInput`, its `framing.switchType` a `SpeakerSwitchId` and its `emphasisStyle` a `ClipPackEmphasis`, `CLIP_PACK_MIN_TARGET_SEC`, `CLIP_PACK_MAX_TARGET_SEC`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"clip-pack"`, and `continueUseCase` continues a Clip Pack run (from where it failed, or its Render final of the kept clips) on its own route. An earlier SDK does not know `"clip-pack"`: it continues a Clip Pack run on the Tighten Episode route, which answers `not_found` — upgrade to continue Clip Pack runs.
  - `@nodaro/cli`: `nodaro edit clip-pack --media <url> [--count <n>] [--length <sec>] [--framing <aspect>|none] [--layout <layout>] [--switch <id>] [--emphasis <style>] [--no-captions | --caption-style <style>] [--review] [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints each clip when the run completes; with `--review`, how to render the kept clips); `nodaro edit continue-use-case --type` accepts `clip-pack`.

- e3da394: Speaker Map — which camera each speaker is on, from the cameras' own microphones:

  - `@nodaro/sdk`: `client.edit.speakerMap(input)` (`POST /v1/speaker-map`) with the `SpeakerMapInput` / `SpeakerMapSource` types and `SpeakerMapResult` re-exported from `@nodaro/sdk/edit`; `client.edit.cameraSwitch` takes a Speaker Map result as `speakerMapResult` and folds it into `speakerMap` (a label in `speakerMap` wins, then the result, then the n-th speaker heard gets the n-th camera).
  - `@nodaro/cli`: `nodaro edit speaker-map --source <[id=]url> … --transcript <file> [--offsets <file>] [--master <id>] [--wide <id>] [--margin-db <db>]`, and `nodaro edit switch-cameras --speaker-map-result <file>`.

  Speaker Map is not yet enabled on nodaro.ai.

### Patch Changes

- Updated dependencies [e3da394]
- Updated dependencies [589f01a]
- Updated dependencies [589f01a]
- Updated dependencies [e3da394]
  - @nodaro/shared@3.35.0

## 2.30.0

### Minor Changes

- ea9cb97: A failed run of a saved workflow can be continued from where it stopped. `client.workflows.run` takes `continueMode: "from-failed"` with `continueFromExecutionId` (the run that failed); `nodeIds` is optional with it (default: the nodes the first run of its chain was started on — every node for a run of every node — plus every node the failed run left failed or held back), and the run executes only the nodes that run did not complete — what it completed is handed on, never run or charged again (per node: a node that failed runs again in full, every list item included). When a later continuation of that run completed only part of what it left, the run builds on the newest such one, and `RunWorkflowResult.continuedFrom` names the execution it continued from. `client.workflows.run` also takes a third argument, `{ idempotencyKey }`, sent as the `Idempotency-Key` header (a retry with the same key answers the run already started, `deduped: true` on the result). A run a later continuation supersedes is refused with `continuation_superseded`: one that failed is the one to continue, and one that completed everything the run left means the work is done. The CLI's `nodaro workflows run` takes `--continue-from <executionId>`, `--from-failed` and `--idempotency-key <key>`, and says when a continuation was built on a later one. A Render final, or a run of named nodes, that continues the newest later continuation joins the chain too. When the newest later continuation stopped at a Preview review — of a render, or of a Tighten Episode with review on — the run is refused with `continuation_preview_pending`: the answer names that run, what holds it, and the one run that finishes it (`next`, to send as the body of `client.workflows.run`; for a single render it is that run's Render final). The SDK throws it as the new `ContinuationPreviewPendingError` (`@nodaro/sdk/errors`: `executionId`, `renderNodeIds`, `reviewNodeIds`, and `next`, typed `HeldFinalRun`), so `client.workflows.run(workflowId, error.next)` finishes it. A Tighten Episode or Chapters node resumes its earlier failed attempt only when its inputs and settings are still the ones that attempt ran with; otherwise it runs fresh. `@nodaro/shared`: the `continuation_not_failed` and `continuation_superseded` codes now document the saved-workflow lane too, and the new `CONTINUATION_PREVIEW_PENDING` code joins `RUN_CONTINUATION_CODES`.
- 641e2e9: Chapters (`episode-chapters`) — list a podcast recording's chapters in one call.

  - `@nodaro/shared`: its chapter list is declared a JSON output that is neither a Transcript nor an EDL, and a published app shows its show notes as text.
  - `@nodaro/sdk`: `client.edit.episodeChapters` and `client.edit.estimateEpisodeChapters` (`EpisodeChaptersInput`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"episode-chapters"`, and `continueUseCase` continues a Chapters run on its own route. An earlier SDK knows only `"tighten-episode"`: it continues a Chapters run on the Tighten Episode route, which answers `not_found` — upgrade to continue Chapters runs.
  - `@nodaro/cli`: `nodaro edit episode-chapters --media <url> [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints the show notes when the run completes); `nodaro edit continue-use-case --type` accepts `episode-chapters`.

- 25c5f17: Trailer (`episode-trailer`) — a 20–40 second trailer of a podcast recording, delivered in each chosen social format, in one call.

  - `@nodaro/shared`: `episode-trailer` joins `FAN_OUT_EACH_HANDLES` (its `media` output is one trailer per format: each on an Each wire), `VIDEO_PRODUCER_TYPES` and `REVIEW_HOLDING_USE_CASE_TYPES` (a Trailer with Review before render on holds what follows it, like Tighten Episode). Its `json` output is declared an EDL, and its `introCard` input is not a prompt lane. A client that branches on a refused review run already matches every code with `isPreviewRefusalCode`.
  - `@nodaro/sdk`: `client.edit.episodeTrailer` and `client.edit.estimateEpisodeTrailer` (`EpisodeTrailerInput`, `TRAILER_FORMATS`, `TrailerFormat`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"episode-trailer"`, and `continueUseCase` continues a Trailer run (from where it failed, or its Render final) on its own route. An earlier SDK does not know `"episode-trailer"`: it continues a Trailer run on the Tighten Episode route, which answers `not_found` — upgrade to continue Trailer runs.
  - `@nodaro/cli`: `nodaro edit episode-trailer --media <url> [--intro-card <url>] [--formats 9:16,1:1,4:5,16:9] [--review] [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints each format's trailer when the run completes, then the formats that could not be rendered; with `--review`, how to render it final); `nodaro edit continue-use-case --type` accepts `episode-trailer`.

- 447292c: Typed `subject` on generate-image: `GenerateImageParams.subject` (and `TextToVideoParams.subject`, which already took one) is the new exported `Subject` type — a flat map of picker field → catalog id(s) saying who is in the shot (the Person and Styling dimension fields plus `heldProp`, `material` and `animal`; `customAge` is the one number). The platform writes the wording and folds it in after your `prompt`; the caller never writes prompt text for it. Field names and ids come from `client.pickerCatalogs.get("person")`, `get("styling")`, `get("held-prop")`, `get("material")` and `get("animal")`. Without a preset the route validates the map (an over-long key, id or list is a `400`); with `presetId` the subject replaces the preset's own and is folded into the preset's prompt, over-long values dropped rather than rejected, and is not recorded on `input_data` (as with `direction` and `structured`). The route already accepted the field, so nothing changes on the wire: an app that passed `subject` untyped keeps working and now gets it checked at compile time; `import type { Subject } from "@nodaro/sdk"` to name it.
- 994c55a: `client.apps.resume(slug, runId, { dryRun?, version? })` retries a failed app run from where it stopped: only the steps the run did not complete run and are charged, and every step it completed hands on its result. It runs the version the run ran, with the inputs the run applied. `{ dryRun: true }` returns what the Retry would run and charge (`AppRunResumePlan`: the steps, `estimatedCredits`, `reusedClips`, `sufficient`, `available`) and starts nothing; otherwise it returns the Retry's execution (`AppRunResumeResult`). Refusal codes are typed as `AppRunResumeRefusalCode`; a Retry refused because the app is on another version throws the new `AppRunVersionChangedError` (`@nodaro/sdk/errors`), carrying `runVersion` and `appVersion` — send `{ version: runVersion }` to continue on the run's own version, or start the run over with `apps.run`. A 409 `already_running` that names the execution under way (a top-level `executionId` — from `apps.resume` or `workflows.run`) now throws the new `AlreadyRunningError` (a `NodaroError`, same `code` and `status`) carrying that `executionId`, so the caller can follow it without another read; one that names a job is still a `ContinuationRefusedError`. `AppRunResumePlan.sufficient` covers the runner's app credits as well as the balance, and the plan carries `appCreditsAllowance` when the app credits are what stops the Retry.
- cdda07e: New `NodaroClientCore` (`@nodaro/sdk/core`, also exported from the root): the client without its resources — config, auth, the request transport and `me()` / `connectedApps()` / `revokeConnectedApp()`. Extend it with only the resources you use, and the other resource modules are never loaded:

  ```ts
  import { NodaroClientCore, StaticTokenAuth } from "@nodaro/sdk/core";
  import { JobsResource } from "@nodaro/sdk/jobs";
  import { NodesResource } from "@nodaro/sdk/nodes";

  class AppClient extends NodaroClientCore {
    readonly jobs = new JobsResource(this);
    readonly nodes = new NodesResource(this); // polls through `jobs`
  }
  ```

  `NodaroClient` (what `createClient` returns) now extends it, with the same public members, types and behavior: every resource is still built when the client is. In its type declarations the transport and identity members are now inherited from `NodaroClientCore`, and `Object.keys(client)` lists `workspaceId` before the resources rather than after them. Every resource constructor now takes a `NodaroClientCore` (`NodesResource` one that also has `jobs`, `Scene3DResource` one that also has `nodes`), so a `NodaroClient` is still accepted everywhere. The auth strategies are exported by `@nodaro/sdk/core` as well as `@nodaro/sdk/client`.

  The transport and identity methods (`request`, `requestText`, `requestBytes`, `me`, `connectedApps`, `revokeConnectedApp`, the `fetch` getter) now live on `NodaroClientCore.prototype`, one level up from `NodaroClient.prototype`: `Object.getOwnPropertyNames(NodaroClient.prototype)` no longer lists them and `NodaroClient.prototype.hasOwnProperty("request")` is `false`, while calling them is unchanged; and `ConstructorParameters<typeof XResource>[0]` is now the core type (`NodaroClientCore`, or the core plus `jobs` / `nodes`) instead of `NodaroClient`.

- d1bbb43: Generate Mask from the CLI: `nodaro media generate-mask <imageUrl> <prompt> [--threshold <n>] [--watch]` selects a subject described in plain text in an image (`POST /v1/generate-mask`, Grounded SAM) and returns a job whose output carries `maskUrl` (a black-and-white mask PNG, white = the subject) and `imageUrl` (the source image, passed through unchanged). It runs through the SDK's typed `nodes.run("generate-mask", …)`, the one SDK way to start it. `@nodaro/shared/media` adds the wire contract — `GenerateMaskRequest`, `GenerateMaskOutput` and `GENERATE_MASK_LIMITS` (prompt 1–500 characters, threshold 0–1, default 0.3) — which the route now validates against.
- 345cabf: Subpath entry points: `@nodaro/sdk/<entry>` for each resource and for `client` (`createClient`, `NodaroClient`, the auth providers) and `errors` (ESM, CJS and types for each). The entries are `apps`, `audio`, `billing`, `catalogs`, `characters`, `client`, `collections`, `community`, `competitors`, `copilot`, `creatures`, `credits`, `developer-apps`, `edit`, `errors`, `executions`, `gallery`, `jobs`, `library`, `llm`, `locations`, `media`, `models`, `moodboards`, `node-presets`, `nodes`, `oauth`, `objects`, `organizations`, `palettes`, `picker-catalogs`, `pipelines`, `projects`, `prompt-helper`, `recast`, `reduce`, `saved-posts`, `scene3d`, `sessions`, `shots`, `studio`, `templates`, `tutorials`, `uploads`, `video-pro`, `voices`, `webhooks`, `workflows`, `workspaces`. Importing a subpath loads only that resource's module instead of the whole SDK. Additive: the root `@nodaro/sdk` still exports every name it did, and is the union of the subpaths; `@nodaro/sdk/supabase` and `@nodaro/sdk/signup-signals` are unchanged. The build is now split into shared chunks, so a value imported from a subpath and from the root is the same instance (`instanceof` holds across them).

  CJS only: because the CommonJS build is now split into chunks, its exports are defined as getters (enumerable, read-only) instead of writable data properties. Code that assigns to a `require()`d export or spies on it in place (for example `jest.spyOn` on the module object) must mock the module instead; ESM consumers are unaffected.

- b5f28a5: Typed image routes beside generate-image: `nodes.run` / `runAndWait` now have overloads for `image-to-image` (`ImageToImageParams`), `edit-image` (`EditImageParams` — either `imageUrl`, or `taskId` with one of the Grok task-op providers, never both), `generate-mask` (`GenerateMaskParams`; `runAndWait` resolves `GenerateMaskJobOutput`, the source `imageUrl` and its `maskUrl`) and `split-image` (`SplitImageParams` on `run` only — it is free and synchronous and answers `SplitImageResult`, the tiles as `{ name, url }[]`). The three job routes answer `ImageJobStarted`, so `result.jobId` is a `string` without a cast. `GenerateImageParams` also types the inpaint fields `baseImageUrl` and `maskUrl` (white = the area to change), plus `strength` and `guidanceScale`. The params take the platform's own vocabularies, re-exported from the SDK: `ModifyImageProvider`, `ImageEditProvider`, `TaskChainedEditProvider`, `ImageAspectRatio`, `ImageResolution`, `ImageQuality`, `ImageRenderingSpeed`, `ImageEditTargetResolution`, `TopazUpscaleFactor`, `ImageToImageAttachColumn`.

  `@nodaro/shared` exports those lever vocabularies as tuples the routes' validation is now built from — `IMAGE_RESOLUTION_VALUES`, `IMAGE_QUALITY_VALUES`, `IMAGE_RENDERING_SPEED_VALUES`, `IMAGE_EDIT_TARGET_RESOLUTION_VALUES`, `IMAGE_TO_IMAGE_ATTACH_COLUMNS` — and `TASK_CHAINED_EDIT_PROVIDER_IDS` (with its type `TaskChainedEditProvider`), from which `TASK_CHAINED_EDIT_PROVIDERS` is now built. The values are the ones the routes already accepted, so nothing changes on the wire: an app that sent these bodies untyped keeps working (the generic `run(type: string, …)` overload is unchanged). The compile-time check applies to a body typed as the params type (`const params: EditImageParams = …`, or `{ … } satisfies EditImageParams`): a body written inline that the typed overload rejects still falls through to the untyped overload and resolves the untyped `RunNodeResult`, so use `satisfies` to get the check.

- a44baa3: A generation session's cover: `sessions.update(id, { coverJobId })` picks one of the session's items to lead its previews (`null` goes back to automatic), and `GenerationSession.coverJobId` reports it — `previewUrls` then starts with the cover's image. The CLI's `nodaro sessions update` gains `--cover <jobId>` and `--auto-cover`.
- 3840a98: `USE_CASE_NODE_TYPES` is now `@nodaro/shared`'s list (`@nodaro/shared/nodes`), re-exported as before, and `continueUseCase` builds each continuation route from it (`POST /v1/<type>/continue`). `continueUseCase` rejects with `use_case_type_unknown` when the run's type cannot be read — pass `nodeType`: a key without the `jobs:read` scope, or a job that records no use-case type, no longer falls back to the Tighten Episode route, and nothing is posted. In the CLI, a key without `jobs:read` now needs `--type` on `nodaro edit continue-use-case`, and the error says so ("pass --type <node type>"; code `use_case_type_unknown`, kept under `--json`).
- b40902e: `client.edit.continueUseCase` continues a run on its own node type's route (`POST /v1/<type>/continue`). It takes an optional `nodeType`; without one it reads the job first (`GET /v1/jobs/:id`) for the type the run records, and when that read cannot tell (a token without `jobs:read`, or a job that records no use-case type) the type must be passed as `nodeType`. New exports: `UseCaseNodeType`, `USE_CASE_NODE_TYPES`, and `UseCaseJobResult` / `UseCaseEstimate` (the `TightenEpisodeJobResult` / `TightenEpisodeEstimate` shapes, which stay as aliases). The CLI's `nodaro edit continue-use-case` takes an optional `--type <type>`, passed through so the job is not read for it.
- 0541d0b: Typed welcome offer. `UserBalance` gains `welcomeOffer` (`{ popupSeen, consentPending, credits }`, present only while the deployment has the offer on), `freeGrantState` and `freeGrantNotice`; `welcomeOffer.credits` is the amount a claim grants, sent by the server, so an app shows that figure instead of a hard-coded number that goes stale when the grant changes. Two new helpers replace raw `client.request(...)` calls: `client.credits.claimWelcomeOffer({ sourceApp, browserKey, deviceKey })` (records the email consent and claims the grant; resolves `{ consent, grant, credits }`) and `client.credits.markWelcomeOfferSeen()` (the one-time popup was shown; resolves `{ ok: true }`). New exported types: `FreeGrantState`, `WelcomeOfferState`, `WelcomeOfferClaimInput`, `WelcomeOfferClaimResult`, `WelcomeOfferSeenResult`. Both routes are browser-session only: they work from a first-party web app signed in with a Supabase session and answer 403 to an API key or OAuth app token, and 409 `welcome_offer_disabled` while the offer is off. To adopt: read the amount from `balance().welcomeOffer.credits` and swap your raw calls for the two helpers; nothing else changes.

### Patch Changes

- 8686499: CLI: `nodaro workflows render-final <workflowId> --from <executionId> [--render <nodeId>]` renders the final of a run that stopped at a Preview render (the render at Final and every node after it, continuing that run); `--render` defaults to the workflow's only render, `--estimate` quotes it and runs nothing, and `--watch` follows it. `nodaro workflows run` takes `--override nodeId.field=value` (a per-node override for that run) and `--next <json|file|->`, which sends the `next` of a `continuation_preview_pending` answer exactly as given; a `--from-failed` refused with `continuation_preview_pending` now prints the exact command that finishes the held run. `--next` refuses a body that carries `continueMode` or `renderFinal` (a `next` never does), and the printed command quotes an argument that starts with `=`, which zsh would otherwise expand.

  SDK: documents that a continuation (a run of named nodes, a `renderFinal`, a `next`, or a `continueMode: "from-failed"`) its payer cannot cover throws `InsufficientCreditsError` before any execution exists.

- 87448e1: A continue-from-failed (`continueMode: "from-failed"`, `nodaro workflows run --from-failed`) counts every id in `nodeIds` / `--node` as named: a node of work no run of its chain ever ran (each only handed on its saved results) runs and is priced, while a source, trigger, parameter picker or container keeps what the run handed on and a node set to skip never runs. The SDK's `RunWorkflowParams.nodeIds` and `continueMode` docs and the CLI's `--from-failed` help say so; the `nodeIds` doc no longer says the default is every node.
- 5d9e2cd: What a continue-from-failed (`continueMode: "from-failed"`, `nodaro workflows run --from-failed`) sent no `nodeIds` / `--node` considers: the nodes the first run of its chain was started on — a run started on named nodes (the editor's Run selected, an API `nodeIds`, a Render final) is continued on those; a run of every node, or one started before the nodes were recorded, on every node — plus every node left failed or held back by the run being continued, by a newer continuation it is built on, or by an earlier run of its chain, so a failure outside those nodes is always retried. `nodeIds` you send replace those nodes, and the run is built on the chain's newest continuation when it failed or its work is done (one held at a Preview review still answers `continuation_preview_pending`), and a node they name that is still left runs. The SDK's `RunWorkflowParams.continueMode` doc and the CLI's `--from-failed` help say so. `WorkflowExecution` gains `nodeScope` (`client.executions.get`): the nodes the first run of its chain was started on, `null` for every node.
- 2caffe2: Library rows carry the originating `jobId` when known: `LibraryAsset.jobId` (optional, `string | null`) on `client.library.list()` results names the job that made the file, `null` for an upload or once that job's history was deleted. A client app can go from a generation's job id to its stored file without comparing URLs. Nothing to change in an existing app; the field is absent when talking to a server from before it.
- 8f5eec1: Node descriptors carry a per-unit rate where a node is charged per unit of its own measure: `NodeDescriptor.creditRate` (`NodeCreditRate`: `identifier`, `unit`, `creditsPerUnit`, `minUnits`, `rounding: "ceil-run-total"`, `note`) on `client.nodes.list()` / `get()`. Speaker Frames is the first: its `creditCost` stays `"per-1000-frames"`, and `creditRate.creditsPerUnit` is the exact charged credits of one block of 1,000 sampled frames — a run is charged `ceil(blocks × creditsPerUnit)` once. Nothing to change in an existing app; the field is absent when talking to a server from before it, and on editions without credits.
- b60db72: The built-in ("factory") preset catalog is readable without a token: `GET /v1/node-presets/factory` is now a public route, so `client.presets.listFactory(nodeType)` works on a tokenless client (`createClient({ baseUrl, auth: { getToken: async () => null } })`) — a client app can show the catalog (names, example pictures via `previewUrl`, how many photos a preset needs via `minReferences` / `needsImage`) to visitors who are not signed in and ask for a login only when they generate. The response is cached for 5 minutes like the model catalog, and an invalid or expired token sent with the request is ignored (an OAuth app needs no scope for it). `@nodaro/prompts`: `getFactoryPresets()` and `presetMinReferences()` answer an empty catalog / zero for a node type that is not a catalog key even when it names an `Object.prototype` member (`constructor`, `toString`), instead of throwing. Your own presets, favorites and folders still need auth exactly as before. Nothing to change in an existing app. CLI: `nodaro presets list --factory --node-type <type>` no longer needs a saved profile (`--base-url <url>` asks another instance; without `--factory`, `presets list` still needs one).
- 4f2c840: Generate Mask has one type contract: `GenerateMaskParams` is now `@nodaro/shared`'s `GenerateMaskRequest` plus the session fields (`sessionId`, `origin`), and `GenerateMaskJobOutput` is `NodeJobOutput & GenerateMaskOutput`, instead of copies of the same fields. No public name is removed and the wire is unchanged. One modifier follows the shared contract: `GenerateMaskParams`' `imageUrl`, `prompt` and `threshold` are now `readonly`, as on `GenerateMaskRequest`. Passing a body is unaffected; only assigning to those fields of a variable typed `GenerateMaskParams` after creating it stops compiling.
- Updated dependencies [ea9cb97]
- Updated dependencies [641e2e9]
- Updated dependencies [25c5f17]
- Updated dependencies [435c134]
- Updated dependencies [42001e0]
- Updated dependencies [d551823]
- Updated dependencies [b4ce8e5]
- Updated dependencies [c645465]
- Updated dependencies [8eacb99]
- Updated dependencies [5cf6e9d]
- Updated dependencies [b60db72]
- Updated dependencies [d1bbb43]
- Updated dependencies [b5f28a5]
- Updated dependencies [42001e0]
- Updated dependencies [8eacb99]
- Updated dependencies [2f89724]
- Updated dependencies [25c5f17]
- Updated dependencies [3840a98]
- Updated dependencies [aa97e61]
- Updated dependencies [3e4a5cd]
- Updated dependencies [3e4a5cd]
  - @nodaro/shared@3.34.0
  - @nodaro/prompts@1.40.0

## 2.29.0

### Minor Changes

- a4793b7: Plans and prices: `client.billing` — `plans()` lists the plans and credit packs on sale with what each costs (`GET /v1/billing/plans`, public: it works signed out, Nodaro Cloud only); `subscription()` returns the account's subscription and the tier its entitlements follow (`effectiveTier` — match it to a plan `id` to mark the current plan); `surface()` and `account()` read how the deployment bills and the caller's plan and balance in its unit. Prices are `{ amount, currency }` in the currency's major unit; each price carries what it grants (`credits: { amount, per }`, `null` when not stated), the free plan its one-time `signupCredits`; a price that cannot be stated right now is `null`, never free. Buying stays in the Nodaro app. New CLI commands: `nodaro billing plans | subscription | account | surface` — `plans` and `surface` need no sign-in (`--base-url` to ask another instance).
- dd16c1d: Connected apps and character training on the SDK, and readable errors from older routes.

  - `client.connectedApps()` lists every app with access to the signed-in user's account (`ConnectedApp`: `authorizationId`, `name`, `kind`, `homepageUrl`, `scopes`, `connectedAt`, `lastUsedAt`), and `client.revokeConnectedApp(authorizationId)` ends one app's access and every token under it. Both answer a signed-in browser session only (`supabaseAuth`); an API key or app token gets `UnauthorizedError`.
  - `client.characters.train(id, { selectedImageUrls? })`, `trainingStatus(id)` and `deleteLora(id)` train, follow and remove a character's high-fidelity model (Nodaro Cloud only; elsewhere `NotFoundError`). With an OAuth app token, `train` and `deleteLora` need the `assets:write` scope (`ForbiddenError` otherwise). New types: `TrainCharacterInput`, `TrainCharacterResult`, `CharacterTrainingStatus`, `CharacterTrainingState`, `TrainCharacterRefusalCode`.
  - `throwFromResponse` now reads the error bodies some older routes send — `{ error: "<code>", message? }`, OAuth's `{ error, error_description }` and a bare `{ message, issues }` (`validation_error`) — so those refusals carry their real `code` and `message` instead of `internal_error` / "Request failed". At HTTP 500 and above only their code is read, never text from outside the `{ error: { code, message } }` envelope. Typed classes are still chosen by status; one with no message from the server keeps its default ("Not found", "Authentication required") instead of "Request failed". `InsufficientCreditsError.required` / `.available` are now filled from the `required` / `balance` the credit guard sends beside the envelope. Nothing to change unless you matched on `code === "internal_error"` for such a route.
  - CLI: `nodaro characters train <id> [--image <url> …] [--watch]`, `nodaro characters training <id> [--watch]` (exit 0 succeeded, 2 failed or could not be started, 130 cancelled or removed; a 4xx ends the watch) and `nodaro characters delete-lora <id>`.

- f38f7f9: Search the saved characters, locations, objects and creatures by words: `q` on `characters.list()`, `locations.list()`, `objects.list()` and `creatures.list()` keeps the rows whose name or description contains every word of it (split on spaces, the first five), in any order and ignoring case — `"red car"` finds "Car, red" — and combines with every other filter and with cursor paging. `library.list()` takes the same `q` for its filename search; `search` still works and is deprecated. Each word is matched as written: `%`, `_` and `*` are not wildcards, and punctuation is kept. A blank `q` is no search. The CLI's `characters list`, `locations list` and `objects list` take `--search <words>` (or `--q <words>`). `q` needs a server from this release: an older one ignores it and returns the unfiltered list.
- 8d60d35: Several images in one generate-image call. `GenerateImageParams` types `count` (1–4 images, each its own job) and `models` (the same request on 2–4 image models instead of `provider`; with `count`, per model, at most 8 images), plus `seed` (image i gets `seed + i`) and `userPrompt` (the prompt as your user typed it — stored on the job, never sent to the model). With a literal `count` above 1 or `models`, `nodes.run("generate-image", …)` is typed to answer `GenerateImageBatchResult` — every job id grouped by model (`jobIds`, `groups` with credits and per-model corrections, `batchId`, `totalCredits`); the batch is checked against the balance and charged as a whole or not at all, and with an `idempotencyKey` each image is keyed `<key>:<i>` so a retry returns the same jobs. The new `nodes.runBatchAndWait("generate-image", params, opts)` submits once and waits for every job, resolving `{ batch, results }` with one `BatchJobOutcome` per job, so one image failing never discards the others. `runAndWait` and `runMany` now refuse a batch request before anything is sent (`batch_requires_run_batch_and_wait`) instead of silently waiting for its first job. `jobs.list({ batchId })` lists a batch's jobs. `origin` and `sessionId` (`GenerationSessionParams`) are now typed on every generation params type — video upscale / depth / narrated video, the 3D scene params and the character / object / location / creature generate inputs — since the platform stamps them on every job-creating request; an `origin` that is not a slug is refused with a 400. The CLI's `nodaro nodes run generate-image` takes `--count` and `--models`, prints the job ids grouped by model, and `--watch` follows every job of the batch.
- 7f63d32: `GenerateImageParams` types `presetId` and `presetVariables`: `POST /v1/generate-image` now applies a node preset exactly as the editor does (prompt and pre/post text, placeholder defaults, style, negative prompt, levers), so `nodes.run("generate-image", { presetId })` sends the editor's request. The CLI's `nodes run` help shows a preset example.
- 6043437: An image job's output now carries the image's pixel size: `width` and `height` of `imageUrl` as it is stored (what you download, EXIF orientation applied), and, beside `imageUrls` when a job made several images, `images` — one `{ url, width, height }` per image, in the same order. `NodeJobOutput` types all of them (and `imageUrls`), and the new `JobOutputImage` type names one entry. Present on image jobs completed after this release; older jobs, and sizes the server could not read, have none of them, so treat them as optional. Nothing to change to adopt it: upgrade, then read `output.width` / `output.height` (or `output.images`) from `nodes.runAndWait`, or cast `output_data` to `NodeJobOutput` after `jobs.get` / `jobs.getStatus`.
- 1e4e50d: Favorites, ratings and filtered job lists. `client.jobs.list()` filters by `status` (one status or a list), by several `type`s at once, by your favorites (`favorited: true | false`) and by your rating (`rating: "good" | "bad" | "rated" | "unrated"`), all combined with AND; every `Job` it or `jobs.get()` returns carries `favorited` and `rating` (left out when the server cannot read them for a moment — treat a missing field as unknown, never as `false`). `client.jobs.rate(id, "good" | "bad" | null)` rates one of your jobs (`null` clears the rating). The new `client.gallery` resource browses the public gallery (`browse()`) and keeps your favorites: `toggleFavorite(jobId)` answers `{ favorited }`, `favorites()` your favorited job ids, newest first. New types: `JobRating`, `JobRatingFilter`, `RateJobResult`, `GalleryItem`, `GalleryMediaType`, `BrowseGalleryParams`, `GalleryPage`, `ToggleFavoriteResult`.

  The CLI gains `nodaro jobs list` (the same filters; `--no-favorited` for the jobs you did not favorite), `nodaro jobs rate <id> good|bad|clear` and `nodaro gallery browse | favorite <jobId> | favorites` (`gallery browse --favorites` lists your own favorited items).

  Existing calls are unchanged. An OAuth app needs `assets:write` to rate a job or toggle a favorite, and `assets:read` or `jobs:read` to list favorites; favoriting another person's private job is a `NotFoundError`. `browse({ favoritesOnly: true })` lists your own favorites only: pass your own `userId` — another person's favorites are refused.

- 9ddf163: Every model in the catalog names the company that made it, and can carry that company's mark. `client.models.list()` (`GET /v1/models`) adds two optional fields to each `ModelSummary`, both absent on an older server: `maker` — `{ id, name }` (new exported type `ModelMaker`), the company behind the model, with a stable id per company (`"google"`, `"black-forest-labs"`) an app can key its own assets on — and `logoUrl`, the maker's official mark (an SVG) on the instance's own media CDN, or `null` when the instance publishes none. Nothing has to change to keep working. To show the marks, read `maker` and `logoUrl`, use the address as given (it carries the file's version, so a replaced mark arrives under a new address), and draw a fallback such as the maker's name or initial when either is missing or `null`, or the maker id is one you do not know. A `logoUrl` is listed only once its file is in the instance's storage, never before it is uploaded. `@nodaro/shared`: `ModelCatalogEntry` gains a required `maker`, with the `MODEL_MAKERS` registry, `ModelMakerId`, `ModelMaker`, `isModelMakerId` and `modelMakerOf` (undefined for an entry whose maker is not in the registry; code that builds its own catalog entries must add a `maker`). `nodaro models list` shows a maker column, and `--json` carries both fields.
- ab1a3f2: Outbound webhooks: register an https endpoint and your server is POSTed every `job.completed` / `job.failed` of your account instead of polling `jobs.get()` — signed, retried with backoff for about 43 hours, every attempt in a delivery log. `client.webhooks` — `create` (returns the endpoint's `whsec_…` signing secret, this once), `list`, `get`, `update` (address, events, description, switch on/off), `delete`, `rotateSecret` (a new secret; the old one keeps signing beside it for a grace period, a day by default, `gracePeriodSeconds: 0` to end it at once), `deliveries` (the log), `getDelivery` (one delivery by id) and `test` (a ping) — over the new `/v1/webhook-endpoints` routes, plus `verifyWebhookSignature` (and `WebhookSignatureError`) to check a delivery's `Nodaro-Signature` header on the raw body with Web Crypto (Node 20+, edge runtimes, browsers). Nothing changes for an app that does not register an endpoint. OAuth app tokens need `jobs:read`, and an endpoint registered with an app's token receives only the jobs that app submitted. CLI: `nodaro webhooks list | get | create | update | delete | rotate-secret [--grace <seconds>] | deliveries | test [--wait]`.

  `@nodaro/shared`: `isPrivateOrReservedIP` (and `isLocalOrPrivateHostname`) now refuse the whole of link-local `fe80::/10` (it matched only `fe80:`), site-local `fec0::/10`, local-use NAT64 `64:ff9b:1::/48`, Teredo `2001::/32` and the IPv4 `192.0.0.0/24`, and judge NAT64 `64:ff9b::/96` and 6to4 `2002::/16` addresses by the IPv4 address they reach. Anything with a colon that is not a valid IPv6 address is refused.

- e5c4123: Your own colour palettes and moodboards, usable as a generate-image direction.

  - **SDK:** `client.palettes` and `client.moodboards` (`list` / `get` / `create` / `update` / `delete`) with their types (`ColorPalette`, `Moodboard`, `MoodboardImage`, …). Use one on `nodes.run("generate-image", …)` as `direction: { colorLook: paletteDirectionId(id) }` — the palette's colours, each by an everyday name and its hex, go into the prompt — or `direction: { style: moodboardDirectionId(id) }` — the moodboard's description goes into the prompt and its images go to the model as style references, after your own references and up to the model's reference limit. `GenerateImageParams.direction` is now typed (`DirectionFields`) and documents both values; a run's answer types `warnings?: RunNodeWarning[]` (`moodboard_images_not_sent` when some images did not fit). A malformed value answers 400, one that is not yours 404 `direction_not_found`, and one beside `presetId` 400 for now. OAuth apps need `assets:read` / `assets:write` for the new resources; nothing else changes for existing callers.
  - **CLI:** `nodaro palettes list|get|create|update|delete` and `nodaro moodboards list|get|create|update|delete` (`--image <url[|caption]>`, repeatable).
  - **Prompts:** the `colorLook` and `style` direction rows take a user-owned reference (`palette:<id>`, `moodboard:<id>`; `parseUserDirectionRef`, `directionKeyForUserRef`); the fold renders the clause a caller resolved for it (`renderDirectionHints` / `partitionStyleClauses` option `refs`, `assembleImageInput`'s `directionRefs`); `assembleImageInput` takes fill-only `styleReferences` and reports `styleReferencesSent`; `renderPaletteClause`, `renderMoodboardClause`, `styleReferenceDescription` and `nearestColorName` give the wording; the catalog-curation guard leaves a user-owned reference on its own key alone. Everything is additive: a fold without them is byte-identical.

- 94478f0: Node presets can be written over the API. `client.presets` gains `create`, `update(id, patch, { expectedUpdatedAt })`, `delete`, `import`, `reorder`, `favorites`, `addFavorite`, `removeFavorite`, `createGroup`, `updateGroup` and `deleteGroup`. Your own API key may call them; an OAuth app needs the `assets:write` scope (reads still need `presets:read`); a key limited to some workflows cannot reach presets.

  Every preset now says how many connected photos it works from and shows an example picture: `minReferences` and `needsImage` (`minReferences > 0` — Reference Sheet, Portrait Transformations, Edits and every template using `{image:N}`) and `previewUrl` (an absolute URL, or `null` while a preset has none) on each factory entry (the new `FactoryPresetEntry` type) and on `NodePreset`. A preset of your own can store a picture: pass `previewUrl` on create, update or import — an image already stored on the platform (an upload or a finished result); `null` removes it. The preset keeps its own copy, so the `previewUrl` it answers with is the copy's address, not the one you sent. To use it: show `previewUrl` when it is not null, and ask for `minReferences` reference images before running a preset whose `needsImage` is true. The fields are optional in the types because older servers leave them out.

  The CLI gains `nodaro presets create`, `update`, `delete`, `import <file>` (what `presets export` writes, or a JSON list), `favorites`, `favorite`, `unfavorite`, and `presets groups create|update|delete` (bare `presets groups` still lists); `presets list --factory` shows each preset's photo count and whether it has a picture.

  `@nodaro/prompts`: `FactoryPreset` gains an optional `minReferences` declaration, with `presetMinReferences(nodeType, data, declared?)` (the count from a preset's `{image:N}` tokens and its declaration), `factoryPresetPreviewUrl(presetId, baseUrl)` and the committed picture map `FACTORY_PRESET_PREVIEW_FILES`.

  Behavior changes on the existing routes: `DELETE /v1/node-presets/:id` of a preset that is not yours, or is already gone, answers `404 not_found` (it answered `200`, as folders already did not) — `client.presets.delete` then throws, so treat a 404 as already deleted; `DELETE /v1/node-presets/:id` and `DELETE /v1/node-preset-groups/:id` answer `404 not_found` for an id that is not a uuid (it was a `500`), and `DELETE /v1/node-presets/:id?expectedUpdatedAt=…` answers `404` rather than `409 conflict` for a preset that is not yours. Each account keeps at most 5,000 presets, 500 folders and 2,000 favorites (`409 limit_reached` past that), and one reorder from an API key or an OAuth app moves at most 500 presets and 100 folders.

### Patch Changes

- Updated dependencies [9ddf163]
- Updated dependencies [ab1a3f2]
- Updated dependencies [e5c4123]
- Updated dependencies [94478f0]
  - @nodaro/shared@3.33.0
  - @nodaro/prompts@1.39.0

## 2.28.0

### Minor Changes

- 0dae8d0: Generation sessions inside projects: `client.sessions` — `create`, `list` (with `itemCount` and `previewUrls`), `get`, `update` (title, archive), `delete`, the session feed `items`, `importItems` (your own jobs, as links, all-or-nothing) and `removeItem` (the link only). Send `sessionId` on a generation request to file its job in a session; `sessionId` and `origin` are typed on `GenerateImageParams`, `GenerateVideoParams` and `TextToVideoParams` (`GenerationSessionParams`), `GenerateImageParams` also types `promptPrefix` / `promptSuffix`, and `Job` carries `session_id`.
- 9ad0760: Published apps, components and templates carry the "up to" end of their listed price range: `maxEstimatedCredits`, `maxPerMinuteCredits` and `maxPerItemCredits` on an app or component, `maxEstimatedCredits` and `maxEstimatedPerMinuteCredits` on a template — the most a run can cost over the choices its user has. Present only when they differ from the "from" figures.

## 2.27.0

### Minor Changes

- bc867a8: `Job.credits_charged` (`client.jobs.get()` / `client.jobs.list()`): what a job actually cost once its credit hold settled. It can be lower than `credits` — the amount held when the job was accepted, which never changes — because some jobs hold more than they end up using and the rest goes back to the balance; it is `0` when the hold was refunded and `null` while the job is still running. Sum `credits_charged` to total spend. Additive.
- 2019569: `client.credits.transactions({ limit?, cursor? })` reads `GET /v1/credits/transactions` — a page of the caller's credit transactions with `credits_charged` (what each run cost once settled) beside `credits_reserved` (the hold), plus `nextCursor` for paging. New exported types: `CreditTransaction`, `CreditTransactionsPage`, `CreditTransactionsOptions`.
- 38373ca: Tighten Episode — tighten a podcast recording in one call.

  - `@nodaro/sdk`: `client.edit.tightenEpisode`, `client.edit.estimateTightenEpisode` and `client.edit.continueUseCase` (with the `TightenEpisodeInput`, `TightenEpisodeJobResult`, `TightenEpisodeEstimate`, `UseCaseContinueInput` and `UseCaseRequestOptions` types; an optional `idempotencyKey` is sent as the `Idempotency-Key` header). New `ContinuationRefusedError` (a `NodaroError`): a 409 whose body names a job (`already_running`, `continuation_superseded`, `render_final_already_rendered`) now carries that `jobId`; every other 409 is unchanged. `client.audio.mix` takes `endAt` (`"longest"`, the default, or `"voice"`: the mix ends when the ducked-under voice ends).
  - `@nodaro/cli`: `nodaro edit tighten-episode --media <url> [--music <url>] [--output video|audio] [--framing <aspect> [--layout <layout>]] [--no-captions] [--review] [--plan-tier <tier>] [--instructions <text>] [--watch]`, and `nodaro edit continue-use-case <jobId> --mode from-failed|render-final [--edit <file.json>] [--idempotency-key <key>] [--watch]` — a refusal that names another job prints its code and that job.
  - `@nodaro/shared`: the `tighten-episode` node type joins `DYNAMIC_PRODUCER_TYPES` (its output is video or audio by its settings), the video output types of the presentation helpers, the JSON output kinds (its `json` is the plan's EDL) and `NON_PROMPT_TEXT_LANES` (its `music` input is never a prompt). New continuation exports: `CONTINUATION_NOT_FAILED`, `CONTINUATION_SUPERSEDED`, `CONTINUATION_SETTLING` (a retry answer, outside `RUN_CONTINUATION_CODES`), `RENDER_FINAL_ALREADY_RENDERED` and `RENDER_FINAL_ALREADY_RENDERED_MESSAGE`. `RUN_CONTINUATION_CODES` / `RunContinuationCode` widen with `continuation_not_failed` and `continuation_superseded` — an exhaustive `switch` over `RunContinuationCode` needs two new cases.
  - `@nodaro/shared` (the preview stop rule): a Tighten Episode node with Review before render on holds a run like a render at Preview. New `REVIEW_HOLDING_USE_CASE_TYPES` and `isPreviewHoldingType(type)` (a render node or such a use-case node); `rendersAsPreview(node)` widens to a review-on use-case node that is not running as its own Render final (a `useCaseContinue` render-final naming a job), so `previewStops` and everything built on it hold what follows that node. Four new refusal codes say what held a refused run — `PREVIEW_REVIEW_REQUIRED_REVIEW_ON` (`preview_review_required_review_on`), `PREVIEW_REVIEW_REQUIRED_MIXED` (`preview_review_required_mixed`), `PREVIEW_RENDER_NESTED_REVIEW_ON` (`preview_render_nested_review_on`), `PREVIEW_RENDER_NESTED_MIXED` (`preview_render_nested_mixed`) — recorded on a failed execution, a trigger's refused fire and a sub-workflow node's error; a render-held refusal keeps `preview_review_required` / `preview_render_nested`, as do the HTTP refusals. New `isPreviewRefusalCode(code)` matches all six. **Thin clients that pin `@nodaro/shared` and branch on `preview_review_required` / `preview_render_nested` should switch to `isPreviewRefusalCode`**: a run held by a review-on node otherwise reads as an unknown failure. `RENDER_FINAL_ALREADY_RENDERED` (`render_final_already_rendered`) also fails a Tighten Episode node inside a Render-final continuation run that would render an edit already rendered (nothing is charged, and its descendants do not run).
  - `@nodaro/shared`: `useCaseContinue` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` — a use-case node's continuation is one run's override, so `stripTransientRuntimeData` drops it from every saved graph.
  - `@nodaro/shared`: `withRunOverrides` drops a saved `useCaseContinue` (the new `RUN_ONLY_NODE_FIELDS`) from every node before it merges the run's overrides, as the server's engine does: only the run's own override can make a use-case node continue an earlier run. A node with no override and no such field is still returned as is; apply it once, to the saved graph.

### Patch Changes

- ec1af00: Import `@nodaro/shared` and `@nodaro/prompts` by subpath entry (`@nodaro/shared/models`, `@nodaro/prompts/person`, …) instead of the package roots. No API change. These subpaths exist only from the `@nodaro/shared` and `@nodaro/prompts` minors released alongside, so this release raises both dependency ranges to those versions.
- Updated dependencies [877d84f]
- Updated dependencies [fbd36eb]
- Updated dependencies [8f6f970]
- Updated dependencies [9ec9451]
- Updated dependencies [8b88e2e]
- Updated dependencies [80ac0c8]
- Updated dependencies [8b88e2e]
- Updated dependencies [6aad69d]
- Updated dependencies [7df1ca0]
- Updated dependencies [38373ca]
- Updated dependencies [85af0b7]
- Updated dependencies [04d3831]
- Updated dependencies [0cbb622]
- Updated dependencies [7a150e4]
- Updated dependencies [5ae85ef]
- Updated dependencies [a5e47fa]
- Updated dependencies [f997550]
- Updated dependencies [6f27570]
- Updated dependencies [8db580c]
  - @nodaro/shared@3.32.0
  - @nodaro/prompts@1.38.0

## 2.26.0

### Minor Changes

- a099cbc: `client.credits.claimSignupGrant(keys)` (`POST /v1/credits/claim-signup-grant`) claims the account's free signup grant with the browser signals of the page making the claim, and the new browser-only subpath `@nodaro/sdk/signup-signals` computes them (`collectSignupKeys`, `computeDeviceKey`, `computeBrowserKey`, `sha256Hex`; `@fingerprintjs/fingerprintjs` is an optional peer dependency for the browser key). Every Nodaro surface reports the same two signals through this one implementation. Additive.
- aed3ad2: Seedance 2.5 Draft mode: `draft` on Seedance 2.5 generation (480p, same price as a 480p run) and the `seedance-2-5-hd` Video Upscale provider that finalizes a draft as the same take at 1080p (`isSeedanceDraftCapable`, `seedanceDraftFinalizeCreditId`, catalog entry; SDK `draft` + typed `VideoUpscaleParams`).
- ea015e7: Split into Chunks on the SDK and CLI. `client.media.splitMedia(input)` (`POST /v1/split-media`) cuts a video and/or an audio file into consecutive parts of at most `chunkDuration` and at least `minPartDuration` seconds (default 4), frame/sample-exact; the new `SplitMediaInput` and `SplitMediaOutput` types describe the body and the completed job's `output_data` (`videoUrls`, `audioUrls`, `chunkCount`, `partDurationsSec`, `audioPartDurationsSec`). The CLI gains `nodaro media split-media --video <url>|--audio <url> --chunk-duration <sec> [--min-part-duration <sec>] [--format mp3|wav|aac] [--watch]`. Additive.
- d46fc97: UGC video nodes (Nodaro Cloud).

  `@nodaro/shared`:

  - `ugc-node-wires` (new): the request bodies and outputs the editor and the workflow engine share for UGC Creator, UGC Script, UGC Clips, UGC Clip and UGC Cards, with UGC Creator's option reader and its pick helpers (`ugcCreatorCandidates`, `ugcCreatorCallsToRender`, `ugcCreatorCandidate`, `ugcCreatorPick`, `ugcAwaitsPick`), UGC Script's result (`ugcScriptResult`), a kept node's outputs (`ugcKeptOutputs`) and `ugcPipValue`; the readers of a saved script's length and of its screenshot cards, beat by beat (`ugcPlanLengthSec`, `ugcPlanScreenshotCount`), and the script's length bounds (`UGC_SCRIPT_DEFAULT_TARGET_SEC`, `UGC_SCRIPT_MIN_TARGET_SEC`, `UGC_SCRIPT_MAX_TARGET_SEC`); the pickers a creator reads (`UGC_CREATOR_PICKER_TYPES`); and the sentences the UGC nodes fail with, by id (`UGC_NODE_MESSAGES`, `UgcNodeMessageId`, `UGC_SCRIPT_NEEDS_CHANGES`).
  - `ugc-run-state`: the waiting-for-a-pick checks (`ugcPickPending`, `ugcRunWaitsForPick`, `UGC_PICK_FIRST_MESSAGE`, `UGC_CREATOR_CANDIDATES_KEY`). `UGC_NODE_RUN_STATE_KEYS` also lists UGC Creator's options, their note and its image, UGC Clip's takes and Re-render marks, and UGC Cards' Notes; `stripUgcRunState` also removes the fields in the new `UGC_PUBLISH_PRIVATE_FIELDS` (UGC Creator's photo).
  - `producer-types`: `ugc-clip` joins the video producers, and `ugc-clips` fans out from its Clips output only (`FAN_OUT_EACH_HANDLES`).
  - `json-kinds`: the UGC nodes' JSON outputs are declared.
  - `entity-image-handle`: an output that carries a plain medium reads as that medium to every classifier (`OUTPUT_PIP_EFFECTIVE_TYPES`, `outputPipSourceType`, read by `resolveEffectiveSourceType`): UGC Creator's image as an image, and UGC Script's category, UGC Clips' transcript and UGC Cards' Notes as one text each.
  - `node-runtime-keys`: `NODE_TYPE_EXECUTION_DATA_KEYS`, `isExecutionDataKey` and `executionDataKeysOf`: a run result a node type keeps under a generic name (UGC Clips' `quote`, UGC Clip's `durationSec` and Re-render marks, …) is execution data on that type only. `EXECUTION_DATA_KEYS` gains `__listResultMeta`. `extractPresetData` takes the node type to apply them (`node-preset-extract`; `node-preset-export` passes it), and `stripExportContent` strips them (`workflow-export`).
  - `presentation-utils`: UGC Cards' output is text (its Notes).

  `@nodaro/sdk`: `JobStatusResult.completed_at`, when the job finished on the server's clock (`null` until it has), on the lean status `jobs.getStatus` returns.

### Patch Changes

- bb9fbb6: `nodes.run(type)` now posts every node type to the route that runs it. Node types whose route is not `POST /v1/<type>` — `llm-chat`, `image-to-text`, `video-composer`, `after-effects`, `motion-graphics`, `lottie-overlay`, `3d-title`, `telegram-channel-feed`, the `suno-*` nodes and the social post nodes — used to get a 404; they now reach their real route, and a per-platform social post node (`x-post`, …) fills in its `platform` when the body leaves it out. A node type with no route of its own (`modify-image`, `paint-mask`, …) rejects with a `NodaroError` of code `node_not_runnable` naming what to run instead, without calling the API; a type that runs only inside a workflow (`upload-image`, `combine-text`, …) rejects with the same error when the API answers that it has no route for it, instead of a bare `NotFoundError`. A `404` about a missing resource is still a `NotFoundError`, which now carries the server's message when the response has no error object.

  `@nodaro/shared` exports the route table the SDK and the platform share: `NODE_RUN_ROUTES`, `NODE_TYPES_WITHOUT_RUN_ROUTE`, `nodeRunRoute(type)` and `SOCIAL_POST_NODE_PLATFORM`.

  `nodaro nodes run <type>` runs through `nodes.run`, so the CLI (standalone binaries included) picks up the same routing and the same early error.

- Updated dependencies [7ae9066]
- Updated dependencies [bb9fbb6]
- Updated dependencies [aed3ad2]
- Updated dependencies [7ec852c]
- Updated dependencies [d46fc97]
- Updated dependencies [b3cac89]
  - @nodaro/shared@3.31.0

## 2.25.0

### Minor Changes

- 1f10432: - `client.nodes.run("video-depth", …)` / `runAndWait("video-depth", …)` are typed: `VideoDepthParams` (`videoUrl`, `provider?`, `modelSize?`, `colormap?`, `resolution?`, `sideBySide?`), and the `VideoDepthProvider` / `VideoDepthModelSize` / `VideoDepthColormap` / `VideoDepthResolution` vocabularies are re-exported from `@nodaro/shared`.
  - CLI: `nodaro nodes run --help` shows a `video-depth` example.

### Patch Changes

- Updated dependencies [90e11f7]
  - @nodaro/prompts@1.37.1

## 2.24.0

### Minor Changes

- 9402962: - `client.characters.generate({ attachPortrait: false })`: a candidate-only portrait take. The job completes and lists in the character's `portraitCandidates` / `previousCandidates` like any other, but the worker never writes it to the portrait; only `approvePortrait()` does.
  - `client.characters.get(id, { candidates: "all" })` (`GetCharacterOptions`): `previousCandidates` also carries the current portrait's own take, flagged `isPortrait: true` (the alternates stay at most 5; the default still leaves the current portrait out). Every `previousCandidates` entry gains optional `provider`, `aspectRatio` and `isPortrait`.

### Patch Changes

- Updated dependencies [c82a744]
  - @nodaro/shared@3.29.0

## 2.23.0

### Minor Changes

- db3a4ed: Pitch & Tempo (`pitch-tempo`): shift pitch by semitones and change tempo without changing pitch (Rubber Band), on audio or video.

  - `@nodaro/shared`: the per-minute pricing helpers (`PITCH_TEMPO_PRICING`, `PITCH_TEMPO_LIMITS`, `pitchTempoCreditId`, `pitchTempoStartedMinutes`, `parsePitchTempoCreditId`, `pitchTempoBaseCredits`, `semitonesToPitchRatio`); `pitch-tempo` joins `DYNAMIC_PRODUCER_TYPES` and `AUDIO_PRODUCER_TYPES`.
  - `@nodaro/sdk`: `client.audio.pitchTempo({ audioUrl | videoUrl, semitones?, tempo?, preserveFormants? })` → `POST /v1/pitch-tempo`.
  - `@nodaro/cli`: `nodaro audio pitch-tempo --audio <url>|--video <url> [--semitones] [--tempo] [--no-preserve-formants]`.

- 3ddd7d7: Video Mask and Mask Composite. `@nodaro/shared` adds the wire contracts (`VideoMaskRequest`, `VIDEO_MASK_LIMITS`, `videoMaskCreditId`, `MaskCompositeRequest`, `MASK_COMPOSITE_*`, `resolveMaskCompositeSettings`); `@nodaro/sdk` adds `media.videoMask()` (`POST /v1/video-mask` — a text-prompted SAM 3 mask video) and `media.maskComposite()` (`POST /v1/mask-composite` — a foreground video over a background video through a mask); `@nodaro/cli` adds `nodaro media video-mask` and `nodaro media mask-composite`.
- 99e7ae6: Video Mask: SAM 3.1 (`provider: "sam-3.1"`, the new default) beside SAM 3, and clips up to 5 minutes (segmented in 60-second chunks); `VIDEO_MASK_DEFAULTS`, new price rows per model and length. Mask Composite is priced per started 5 seconds of its result (`maskCompositeUnits`, `MASK_COMPOSITE_UNIT_SEC`). `nodaro media video-mask --model`.

### Patch Changes

- Updated dependencies [db3a4ed]
- Updated dependencies [3ddd7d7]
- Updated dependencies [99e7ae6]
  - @nodaro/shared@3.28.0

## 2.22.0

### Minor Changes

- 63e91d0: Collection records know whether they were used, and a delete moves a record to the collection's Trash instead of removing it.

  - `usedAt` / `usedBy` and `deletedAt` on every record; `usage` (`all` / `unused` / `used`), `status` (`active` / `trash`), `until`, `order`, and numbered pages (`offset`, with the result's `total`) on the records list; `usedCount` and `trashCount` on a collection; the saving workflow's name and project on a record's `source`.
  - `PATCH /v1/collections/:id/records/:recordId` (`{ used }`) marks one; `DELETE …/records/:recordId` moves it to the Trash; `POST …/records/:recordId/restore` brings it back; `DELETE …/records/:recordId/permanent` deletes a record already in the Trash for good; `POST …/records/bulk` (`{ ids, action: "trash" | "restore" | "delete" }`) does any of those for up to 100 at once.
  - Save to Collection reads a `mediaUrl` (with `mediaKind`) into the record's media.
  - SDK: `collections.records({ usage, status, until, order, offset })`, `collections.setUsed`, `collections.deleteRecord` (to the Trash), `collections.restoreRecord`, `collections.deleteRecordForever`, `collections.bulkRecords`. CLI: `collections records --usage --status --until --order --offset`, `collections mark-used`, `collections remove [--forever]`, `collections restore`, `collections export --until --usage`.

### Patch Changes

- Updated dependencies [ea4b6ca]
- Updated dependencies [51afaf9]
- Updated dependencies [174047e]
- Updated dependencies [63e91d0]
- Updated dependencies [8e9b058]
- Updated dependencies [70ed87f]
- Updated dependencies [16d1284]
- Updated dependencies [8c9fa49]
- Updated dependencies [710f392]
- Updated dependencies [e6d25de]
- Updated dependencies [d72e045]
- Updated dependencies [dc1075b]
- Updated dependencies [d72e045]
- Updated dependencies [326978f]
  - @nodaro/shared@3.27.0
  - @nodaro/prompts@1.36.0

## 2.21.1

### Patch Changes

- b4dce5a: Image models are now chosen by role, from one table: `IMAGE_MODEL_ROLE_DEFAULTS` (characters, general text-to-image and video anchors on `gpt-image-2`; edits on `gpt-image-2-5-flare-i2i`) and `defaultImageModel(role, aspectRatio)`. A ratio the role's model can't draw moves to the next model in `IMAGE_MODEL_RATIO_FALLBACKS` that can: GPT Image 2.5 Sunburst for 21:9, 3:2, 2:3 and other wide or in-between ratios, Nano Banana Pro for 4:5 / 5:4. Nano Banana Pro is no longer a default; it remains the last ratio fallback and the safety-block retry. Decided 2026-10-08 from a blind five-model comparison, quality first.

  The catalog's quick recommendations follow the same comparison: GPT Image 2 for typography and highest fidelity, GPT Image 2.5 Flare i2i for edits. GPT Image 2 is the featured image model in place of Nano Banana Pro.

  `@nodaro/prompts`: all 97 factory presets that ran on Nano Banana Pro moved, by role, after a preset re-test:

  - GPT Image 2 for boards, character sheets, portraits from a photo, product, scenes and the Cast & Consistency grids.
  - GPT Image 2.5 Sunburst where the preset is 2:3.
  - Nano Banana 2.1 for 4:5 presets and labelled illustrated sheets.
  - GPT Image 2.5 Flare (`-i2i` on Modify Image) for the Edits and Stylized Subject presets.

  `@nodaro/cli` and `@nodaro/sdk`: help text and examples name the new default.

- 4a2d2dc: LLM calls are priced on the lane they run on. `llmServesDirect(modelId, reasoningEffort, advancedMode)` is new: a call runs on the vendor's own API when Advanced mode is on, or when it carries a reasoning effort on a model whose effort only works there (`LlmModelDef.effortRequiresDirect` — the Claude family). `buildLlmCreditIdentifier` bills such a call one rung up on the new four-rung ladder `LLM_CREDIT_RUNGS` (`economy` / `standard` / `premium` / `premium-direct`), so a premium model served direct now bills `<feature>:premium-direct`; `llmCreditIdForRung` and `llmTierCreditIds` list the ids. `supportsAdvancedMode` now also covers models with a direct Anthropic lane (Claude), and `ADVANCED_MODE_UNAVAILABLE_REASON` says so. Every Claude model is KIE-first (`preferKie`), and `gemini-3.1-pro` is no longer direct-first. `CONTENT_RECIPE_IDEAS_CREDIT_IDS` gains the `:premium-direct` ids. The SDK's prompt-helper docs and the CLI's `--advanced` help say Advanced mode covers Gemini and Claude models.
- Updated dependencies [09bd431]
- Updated dependencies [b4dce5a]
- Updated dependencies [28960d7]
- Updated dependencies [4a2d2dc]
- Updated dependencies [4a2d2dc]
- Updated dependencies [f24b666]
- Updated dependencies [8c938fa]
  - @nodaro/shared@3.26.0
  - @nodaro/prompts@1.35.0

## 2.21.0

### Minor Changes

- 0320eec: `PublishedApp.perItemCredits`: credits for each item beyond the creator's saved items of a list input the app's user fills. `PublishedAppDetail.runEstimatedCredits`, `runPerMinuteCredits` and `runPerItemCredits`: the app run alone, the listed price less its Render final part. All optional and additive. `PublishedAppDetail.editPlanPerMinute`: whether the server charges Edit Plan per started minute of the recording (otherwise in steps); optional and additive.
- 0320eec: Listing prices per minute of the recording: `TemplateBrowseCard.estimatedPerMinuteCredits`, `TutorialFlowItem.estimatedPerMinuteCredits` and `PublishedApp.perMinuteCredits` (with `PublishedApp.estimatedCredits`). When the per-minute figure is above 0 the listed price follows the length of the recording the template or app is given: the fixed `estimatedCredits` plus that many credits per minute. All optional and additive.

### Patch Changes

- 1f414c9: ElevenLabs Dialogue v4's total-character cap across lines rises from 5,000 to 10,000 (`getDialogueCapabilities("elevenlabs-dialogue-v4").maxChars`): a 10,000-character v4 dialogue was voiced whole in a live check on 2026-10-06, well inside the platform's time limit. v3 dialogue stays at 5,000. The SDK's `voices.textToDialogue()` JSDoc and `nodaro voice dialogue --help` state each model's own cap.
- Updated dependencies [b9e7c8a]
- Updated dependencies [1f414c9]
- Updated dependencies [cd26efd]
- Updated dependencies [23a9098]
- Updated dependencies [d61bff7]
- Updated dependencies [a36adeb]
- Updated dependencies [1f21d46]
- Updated dependencies [1766435]
- Updated dependencies [887bfdf]
- Updated dependencies [cec354b]
  - @nodaro/shared@3.25.0
  - @nodaro/prompts@1.34.0

## 2.20.0

### Minor Changes

- a451774: `edit.applyEdl` accepts an optional `clipKey`: the plan clip a render cuts (`edlSpanKey(clip)` from `@nodaro/shared`). The job's result carries it back as `output_data.clipKey`, beside `output_data.quality` (`"proxy"` for a preview, `"final"` otherwise), which every Apply EDL result now carries. Additive.
- c48a85e: `edit.applyEdl` accepts an optional `planBasis`: the plan value a render cuts (`renderReadBasis(value)` from `@nodaro/shared`, 16 lowercase hex digits). The job's result carries it back as `output_data.planBasis`, beside `output_data.renderBasis`, which the server stamps on every Apply EDL result (the render's output, crossfade and effective sources). Additive.
- 9d492ee: Collections — where a workflow's records live. A collection is a named set of records (a title, a text, a link, media links, extra fields, provenance) that a workflow writes to and reads back; text and links only, never files. The same link saved twice is one record; past the plan's cap the oldest records are evicted after a write.

  - `@nodaro/shared`: `Collection`, `CollectionRecord`, `CollectionMedia`, `CollectionRecordSource`, the caps by tier (`COLLECTION_TIER_CAPS`, `collectionCapsForTier`), the wire shapes (`ListCollectionsResult` with `available` and `caps`, `ListCollectionRecordsResult`, `AddCollectionRecordInput` / `AddCollectionRecordResult` with `outcome: "inserted" | "duplicate" | "replayed"` and `evicted`), and the one rule every surface renders records with: `collectionRecordHeadline`, `collectionRecordsDigest(records, "headlines" | "full")`, `ingestRecordFromJson(item)` (any JSON item — a feed post, a search result, an article object — mapped to a record), `normalizeDedupeKey`, `normalizeCollectionMedia`, `normalizeCollectionFields`, `isCollectionUrl`.
  - `@nodaro/sdk`: `client.collections` — `list`, `get`, `create`, `update`, `delete`, `records`, `addRecord` (with an `idempotencyKey`), `deleteRecord`, `export` (CSV or JSON text).
  - `@nodaro/cli`: `nodaro collections list | create | show | update | delete | records | add | remove | export`.

- 023327b: Competitors over time. Scans are kept for a window that follows the plan (`CompetitorListResult.historyMonths` on the list; `client.competitors.listWithPlan()`), every platform tally carries the account's `followers`, `client.competitors.get(id, { scan })` opens a brand as of one scan, `history(id)` (`CompetitorHistory`) is the brand's scans oldest first with what each found and read per platform, and `compare(id, { from, to, vsFrom?, vsTo? })` (`CompetitorCompareResult`) answers one or two periods: posts by publish date, usual reach, followers and their change, what worked, the best posts. The CLI gains `competitors history <id>` and `competitors compare <id> --from --to [--vs-from --vs-to]`.
- 94c1fbf: Runs that find nothing new end `completed` with `outcome: "nothing_new"` instead of failing. A text-requiring node (`llm-chat`, `generate-script`, `text-to-speech`, `generate-music`, `text-to-audio`, the legacy `ai-writer`) whose wired text came from a node that produced nothing in this run is skipped with `skipReason: "empty_input"` on its node state, and the nodes behind it are skipped with it.

  - `@nodaro/shared`: `NodeSkipReason`, `skipReason` on `NodeExecutionStateWire`, `ExecutionOutcome` + `executionOutcome(status, nodeStates)` + `countEmptyInputSkips(nodeStates)` (the one rule every surface derives the outcome with — never a stored column), `__runSkipReason` among the transient runtime keys.
  - `@nodaro/sdk`: `WorkflowExecution` / `WorkflowExecutionSummary` gain `outcome?: "succeeded" | "nothing_new"`; `nodeStates[id].skipReason`; `executionOutcome`, `countEmptyInputSkips`, `NodeSkipReason` and `ExecutionOutcome` re-exported.
  - `@nodaro/prompts`: `TEXT_REQUIRED_NODE_TYPES`, `computeNodeSendText(type, data, args)` and `computeAiWriterInput(data, args)` — what a text-requiring node would send, by its executor's own rule.

- 1d106aa: Character references on the video lanes. `@nodaro/shared`: the `VideoCharacterReference` type (portrait `imageUrl`, optional `bodyImageUrl`, `description`, optional `name`), a `characters` cap on `VIDEO_REF_LIMITS_BY_PROVIDER` (3 on `gemini-omni-video` and `gemini-omni-flash`), and the helpers that apply it: `videoCharacterRefCap`, `videoCharacterRefProviders`, `videoCharacterRefUnits` and `videoCharacterRefProblem` (provider support, the start- and end-frame limits, and the shared 7-unit input budget). `@nodaro/sdk`: `characterReferences` on `GenerateVideoParams` and `TextToVideoParams`, and the `VideoCharacterReference` type re-exported. Additive. Pinned voices: an optional `voice` on each character reference (`VideoCharacterVoice`: a `preset` from `GEMINI_OMNI_VOICE_PRESETS` / `GEMINI_OMNI_VOICE_PRESET_IDS` — the 30 Gemini voice ids with their gender / style / pitch labels, exported as data — plus an optional `description` and `exampleLine`), a `voices` cap on `VIDEO_REF_LIMITS_BY_PROVIDER`, and `videoCharacterVoiceCap` / `videoCharacterVoiceKey` / `videoCharacterDistinctVoices` / `videoCharacterVoiceProblem`. `@nodaro/sdk`: `VideoCharacterVoice` and `GeminiOmniVoicePresetId` re-exported.
- ceca5b3: `audio.mix` accepts an optional `duck`: every track except `duck.under` (the voice) dips while that track is loud and rises back in its pauses, so a music bed sits under speech. `amount` (0-100) sets how hard; `thresholdDb`, `ratio`, `attackMs` and `releaseMs` are optional fine controls. The CLI gains `nodaro audio mix --duck-under <index> [--duck-amount <0-100>]`. Additive; a mix without `duck` is unchanged.
- 989c285: Render final for agents. `workflows.renderFinal(id, { renderNodeId, continueFromExecutionId })` renders the final of an Apply EDL render whose run stopped at its preview: the render at Final for that run only, and every node after it (Camera Switch first, in multicam), continuing that execution. The server works out which nodes run, by the same rule as the editor's Render final button, so the caller sends only the render and the execution. `workflows.estimateRenderFinal(id, params)` quotes it first — the nodes it runs, the override it runs with, its estimated credits and whether the payer can cover them (`sufficient`, `available`) — without creating anything; a Render final its payer cannot cover throws `InsufficientCreditsError` before any execution exists. `@nodaro/shared` adds the stable refusal codes `RENDER_FINAL_NODE_NOT_FOUND`, `RENDER_FINAL_NOT_A_RENDER` and `RENDER_FINAL_CODES`. Additive.
- 2047248: A run can continue from an earlier execution. `workflows.run(id, { nodeIds, continueFromExecutionId })` runs only `nodeIds`; every other node hands on what that execution produced (an Edit Plan's plan with the person's review applied), never the workflow's saved results. Render final after a run that stopped at its preview is one: `{ nodeIds: [renderId, ...tail], inputOverrides: { [renderId]: { quality: "final" } }, continueFromExecutionId }`. The execution must be the caller's own completed run of the same workflow and the same version of its graph. `@nodaro/shared` adds the stable refusal codes `CONTINUATION_SUBSET_REQUIRED`, `CONTINUATION_NOT_FOUND`, `CONTINUATION_WORKFLOW_MISMATCH`, `CONTINUATION_VERSION_MISMATCH`, `CONTINUATION_NOT_COMPLETED`, and `RUN_CONTINUATION_CODES`. Additive.
- fd20c51: `voices.textToDialogue` and `nodaro voice dialogue` can choose the dialogue model (`elevenlabs-dialogue`, the default, or `elevenlabs-dialogue-v4`) and send similarity; stability is any 0–1 value on v4 and 0, 0.5 or 1 on v3. The SDK's `stability` type widens from `0 | 0.5 | 1` to `number` (source-compatible for existing callers).
- 9c2120c: `workflows.run(id, { inputOverrides })`: per-node field overrides for one run, `{ [nodeId]: { field: value } }`. A workflow whose Apply EDL render is set to Preview is refused through the API (`preview_review_required`) unless the run sets it to Final with `{ [renderNodeId]: { quality: "final" } }`.
- 7dd35ec: `nodes.run("text-to-speech", …)` and `runAndWait` are typed (`TextToSpeechParams`) and take `previousText` / `nextText` — the lines spoken just before and after the clip, so a model that stitches (ElevenLabs v4, Turbo v2.5 and Multilingual v2; not v3) keeps one continuous intonation across clips produced separately. Up to 1,000 characters each. The CLI's `nodes run` help shows the two parameters.
- 63fade1: `VoiceChangerProVoice.engine` (the per-voice setting of `voices.recast`) now also takes `"v4"`: Re-speak on the newer model — the performance is regenerated from the transcript like `"v3"`, with any `stability` from 0 to 1 and `similarityBoost` honoured (`style` / `useSpeakerBoost` ignored); each line is generated with its neighbouring lines as context for smoother joins. Priced like a `"v3"` Re-speak voice, per started 1,000 characters. `"v3"` is unchanged. Requires a Nodaro Cloud release that accepts the engine.

### Patch Changes

- 0be3860: Export `NodeSkipReason` and `ExecutionOutcome` from the package root, beside the other execution types (they were only reachable through the executions resource module).
- 68f8146: `nodaro edit apply-edl` takes `--clip-key <key>`: the plan clip a render cuts (`"<first inMs>-<last outMs>"` of a clips-mode plan clip), passed as `clipKey` and stamped back on the job's result, as `edit.applyEdl` already allowed. The SDK's `edit` resource documentation now describes the multicam flow (`audioSync` → `editPlan` → `cameraSwitch` → a Preview, then the final) and that `cameraSwitch` relays from a connected self-hosted install like `editPlan`. Additive.
- 835c6d3: `WorkflowExecution` / `WorkflowExecutionSummary` (from `client.executions.get` / `listForWorkflow`) gain `kind`: `"execution"` for an orchestrator run, `"job"` for a single-node job the list shows beside the runs. `ExecutionTriggerType` now also names the `telegram`, `telegram_account`, `api` and `mcp` lanes the server already reported. Types only: no call changed.
- ff32a3f: Document `output_data.transcript` on text-to-dialogue jobs (per-word timings and per-line speakers on every dialogue model) and the `withTimestamps` request field of text-to-speech.
- 1a11a27: `edit.editPlan` docs: a `"trailer"` plan's `output_data` is one `Edl`, like `"tighten"`, and `targetAspect` also applies to the teaser.
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
- Updated dependencies [3bec25f]
- Updated dependencies [9d492ee]
- Updated dependencies [023327b]
- Updated dependencies [9cb2a0d]
- Updated dependencies [86df84c]
- Updated dependencies [8777f7b]
- Updated dependencies [1a11a27]
- Updated dependencies [8777f7b]
- Updated dependencies [1a11a27]
- Updated dependencies [fd20c51]
- Updated dependencies [94c1fbf]
- Updated dependencies [9cb2a0d]
- Updated dependencies [1d106aa]
- Updated dependencies [835c6d3]
- Updated dependencies [3b4e26c]
- Updated dependencies [c91946b]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9c2120c]
- Updated dependencies [1e1ef73]
- Updated dependencies [989c285]
- Updated dependencies [829dc76]
- Updated dependencies [c48a85e]
- Updated dependencies [c48a85e]
- Updated dependencies [a451774]
- Updated dependencies [2047248]
- Updated dependencies [7603c20]
- Updated dependencies [747151b]
- Updated dependencies [ff32a3f]
- Updated dependencies [d81639f]
- Updated dependencies [7dd35ec]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
- Updated dependencies [9cb2a0d]
  - @nodaro/shared@3.22.0
  - @nodaro/prompts@1.31.0

## 2.19.0

### Minor Changes

- 3fb30e4: Competitors, platform by platform. `CompetitorCardsResult.brands` gives each tracked brand's latest scan per platform (`CompetitorBrandTally`: the scan id, its time and one `CompetitorPlatformTally` per platform — the brand's own posts and posts about it there, the searches that ran and the ones that failed, its usual reach with its unit, and the strongest lesson). `CompetitorDetail.platforms` gives the same for one brand, and `TrackedCompetitor.searchPlan` lists what its next scan searches (`CompetitorSearch`). All three are optional: a server older than them leaves them out. The SDK re-exports the new types.

### Patch Changes

- Updated dependencies [3fb30e4]
- Updated dependencies [605638c]
- Updated dependencies [6e2cfac]
  - @nodaro/shared@3.20.0

## 2.18.0

### Minor Changes

- 470cbe2: Add `edit.cameraSwitch({ edl, transcript, speakerMap?, speakerNames?, minShotMs?, leadMs?, maxShotMs?, wideEvery?, layoutHints? })`: put each cut of an EDL on the camera of whoever is speaking (Cloud; flat price). A transcript with no speaker labels rejects with a `NodaroError` (`code: "no_speakers"`) before any request.
- ba1ae16: Did it work? "I did this" on an action card, and how it went. `@nodaro/shared` adds the mark types (`CardAction`, `CardActionResult`, `CardOutcome`, `CardOutcomeState`, `CardSnapshot`, `CardVerdict`, `AdviceRecord`, `AdviceFamily`, `CompetitorActionsResult`, `MarkCardInput`, `UpdateCardActionInput`, `CARD_OUTCOME_STATES`, `ADVICE_FAMILIES`), `adviceFamilyOf` and `isMeasurableCard`, and `CompetitorCardsResult.record`. `@nodaro/sdk` adds `client.competitors.tried()`, `markDone(cardId, { postUrl })`, `linkPost(markId, url | null)`, `markSeen(markId)` and `unmark(markId)` (`/v1/competitors/actions*`), and re-exports the lesson and mark types. `@nodaro/cli` adds `nodaro competitors done`, `tried`, `link` and `undo`, and `cards` shows the id to mark a card done.
- d80feff: What works for a brand (stage 4 of the research rollout): `@nodaro/shared` adds the lesson types (`BrandLesson`, `BrandPlatformLessons`, `BrandLessons`, `CompetitorLessonsResult`, `BRAND_LESSON_KINDS`); `@nodaro/sdk` adds `client.competitors.lessons(id)` (`GET /v1/competitors/:id/lessons`); `@nodaro/cli` adds `nodaro competitors lessons <id>`.

  `socialSearchPostVideo` answers `{ kind: "none" }` for an image or a text post, which has no video to analyze.

- 95523c6: Competitor tracking (Nodaro Cloud): `@nodaro/shared` adds the tracked-brand, scan and action-card shapes, the card `kind` vocabulary and the scan price (`competitor-scan:<n>`, one Social Search page per search). `@nodaro/sdk` adds `client.competitors` (`list`, `get`, `create`, `update`, `delete`, `cards`, `discover`, `scan`) and re-exports the types. `@nodaro/cli` adds `nodaro competitors` (`list`, `add`, `discover`, `scan`, `cards`, `show`, `update`, `remove`).
- 17d734b: `edit.editPlan` takes `offsets` (an `audioSync` result over the same source ids) and `transcriptSourceId`. The measured offsets are written onto the sources before the request; a source that was not measured or matched weakly, an unmeasured master, or a transcript made from a source off the master's clock rejects with a `NodaroError` (`code: "edit_plan_sources"`) before any request or charge.
- 086003b: Pipelines: `approveSubGate` could never clear Stage 6's `match_cut_break_pending`. The sub-gate routes only resolve Stage 7's gates, and that gate clears one break at a time.

  - `@nodaro/shared`: `ANIMATE_SUB_GATES` / `AnimateSubGateSchema` / `AnimateSubGate` are the sub-gates `POST /v1/pipelines/:id/sub-gates/:gate/{approve,reject}` resolves (`silent_cut_preview`, `dialogue_recheck`), and `MATCH_CUT_BREAK_GATE` names the one that clears per break. The routes answer the match-cut gate with a 400 `invalid_sub_gate` that names the helper route, instead of a 404 or 409.
  - `@nodaro/sdk`: `pipelines.acceptMatchCutBreak(id, sceneId, shotId)` accepts one break (`POST /v1/pipelines/:id/entities/:sceneId/helpers/accept_match_cut_break`) and returns how many are left. `approveSubGate` now takes an `AnimateSubGate`.
  - `@nodaro/sdk`: the entry point exports the types its resources re-export but it did not: `PipelineInput`, `PipelineStatus`, `PipelineMode`, `SubGateName`, `AnimateSubGate`, `ChatEnabledStage`, `ProposedChange` and `CommunityFullDetail`.

- df2f7b4: Saved posts, the inspiration wall: `@nodaro/shared` adds the `SavedPost` shape and the request and answer types of `/v1/saved-posts`. `@nodaro/sdk` adds `client.savedPosts` (`list`, `save`, `lookup`, `update`, `delete`) and re-exports the types. `@nodaro/cli` adds `nodaro saved-posts` (`list`, `save --file`, `update`, `delete`).
- 5b8496b: The SDK's types and docs now match the server.

  - `runAndWait` / `runMany` take `cancelOnAbort: true` to also cancel the job (and release its credit hold) when `signal` aborts. Without it, aborting stops only the waiting: the job keeps running and is charged. The `JobAbortedError` now always carries the `jobId` once the job was submitted.
  - `DeveloperAppScope` is `OAuthScope` from `@nodaro/shared`, the server's own list. It gains `presets:read`, `workspaces:read` and `workspaces:write`.
  - `recast.estimate` / `create` / `start` type `segmentSec` as `RecastSegmentPack` (`"max" | "scenes-max" | "scenes"`), the values the server accepts, and the entry point exports them as `RECAST_SEGMENT_PACKS`. It was typed as a number of seconds, which the server rejects.
  - The entry point exports `RecastSegmentPack`, plus 20 types that resource methods take or return but callers could not import: `CreatureVoice`, `GenerateLocationMotionInput`, `ModelFamilyGroup`, `ReferenceCaptionParams`, `AssembleNarratedVideoParams`, `RunNodeOptions`, `TextToPickerParams`, `TextToPickerResult`, `PipelineRecord`, `PendingApproval`, `PipelineTimeline`, the five `Pro3DRender*` types, `Collaborator`, `AddCollaboratorInput`, `SharedWorkflow` and `DroppedCollaborator`.
  - The README links nodaro.ai/docs, and its agent primer matches the raw copy again (the voice and audio section was missing; voice cloning, retired, is gone from it).

- 10d0467: Social Search (Nodaro Cloud): `@nodaro/shared` adds the node's vocabulary, the `SocialPost` shape every platform's results share, the `SocialSearchParams` request, its credit ids and the rule for which posts a run passes on. `@nodaro/sdk` types `nodes.run("social-search", …)` and `nodes.runAndWait("social-search", …)` (resolving `SocialSearchJobOutput`) and re-exports the post and request types.
- 09b138b: `StudioProductionCapabilities.operations` gains the optional `mediaSlots` and `clipSlotInputs` flags. An older host omits them; read an absent flag as `false`.
- 524c266: Transitions can declare their own options, and the wipe gains a Direction. A catalog row may now carry `options` (each `{ field, label, choices }`, `auto` first) and a `promptTemplate` with one `{<field>}` token per option; its `promptHint` is the template on every `auto` choice, so plain readers still see a finished sentence. The `wipe` row declares `WIPE_DIRECTION` (`wipeDirection`: `auto`, `left-to-right`, `right-to-left`, `top-to-bottom`, `bottom-to-top`, `top-left-to-bottom-right`, `top-right-to-bottom-left`). `composeTransitionHintFromConnections` takes the choices as `options.optionValues`, `renderTransitionBases` as a third argument, and `getTransitionPromptHint` as a second; a transition node's `wipeDirection` is read by `getParameterPromptHint`. New exports: `WIPE_DIRECTION`, `getTransitionOptions`, `TRANSITION_OPTION_FIELDS`, `readTransitionOptionValues` and the `TransitionOption` / `TransitionOptionChoice` / `TransitionOptionValues` types. The picker catalog publishes a row's options on that option as `params`, and the wire projection (`GET /v1/picker-catalogs/:nodeType`, the MCP `get_picker_catalog` tool) carries them at both detail levels — `@nodaro/shared`'s `ProjectedCatalogOption` and the SDK's `PickerOption` gain the optional `params`.

  **Prompt wording change (wipe):** the wipe's default description now reads "a clean straight edge sweeps across the frame" instead of "a clean diagonal line sweeps across the frame"; a chosen direction replaces that phrase (for example "a clean vertical edge sweeps across the frame from left to right").

  **Style (seven rows).** `debris-shower`, `garden-bloom`, `smoke-puff`, `sakura-petals`, `aurora-sweep`, `sand-storm` and `white-flash` each declare a **Style** — one `style` field shared by the styled rows, with each row's own looks as its choices. A styled row's `promptTemplate` is `{style}`: a choice's `phrase` is the row's whole description, so a style swaps the look rather than a phrase. `auto` is the row's DEFAULT look and is labelled with its name ("Full cover (default)"); every other id starts with its row's id (`debris-shower-light-sweep`), so a stored style never carries to another row, and a foreign or unknown id reads as the default. New exports: `TRANSITION_STYLE_FIELD`, `DEBRIS_SHOWER_STYLE`, `GARDEN_BLOOM_STYLE`, `SMOKE_PUFF_STYLE`, `SAKURA_PETALS_STYLE`, `AURORA_SWEEP_STYLE`, `SAND_STORM_STYLE`, `WHITE_FLASH_STYLE`. The looks (default first): debris-shower Full cover / Light sweep; garden-bloom Grow & part / Hedge doors; smoke-puff Engulf / Full cover; sakura-petals Swirling veil / Side sweep; aurora-sweep Sky glow / Veil; sand-storm Full cover / Light sweep; white-flash Flash / Overexposure. `white-flash`'s default look is a new description (a camera-flash pop to white that holds, then fades down to the second shot), so a white-flash pick with no style now renders it; its previous description is the Overexposure look. Each body is the text a tested take was generated from. On the canvas, a two-pick of two styled rows shows one Style control holding both rows' looks.

  **Prompt wording change (Style):** `debris-shower`'s default description is now its tested "Full cover" body (the old body stays available as the "Light sweep" style), and `white-flash`'s is its tested "Flash" body (the old body stays available as the "Overexposure" style). Every other styled row's default is its existing text — `aurora-sweep`'s is the body 1.26.1 already ships, and its pre-1.26.1 body returns as the "Veil" style — so picks with no style keep their words. No other row changes.

### Patch Changes

- e98ff5b: Advanced mode's help text now says its one-tier credit bump is capped at premium: a request already at the premium tier stays there.
- 8dc01f1: Listed prices are now the prices a run is charged. `GET /v1/models` (`client.models.list()`), `GET /v1/nodes` (`client.nodes.list()` / `get()`) and the MCP `list_models` tool serve the same credits as the node's Run button, where they used to list the catalog's base price. The field docs say so: `PriceVariant.credits` is the catalog's list price, and the SDK's `pricing` and `creditCost` are the charged price.
- Updated dependencies [470cbe2]
- Updated dependencies [8dc01f1]
- Updated dependencies [ba1ae16]
- Updated dependencies [d80feff]
- Updated dependencies [95523c6]
- Updated dependencies [5f14bf9]
- Updated dependencies [17d734b]
- Updated dependencies [3134831]
- Updated dependencies [bac18b7]
- Updated dependencies [ec71996]
- Updated dependencies [10054f4]
- Updated dependencies [086003b]
- Updated dependencies [3e8a8dc]
- Updated dependencies [5b8496b]
- Updated dependencies [d1c208e]
- Updated dependencies [5e636b4]
- Updated dependencies [1197130]
- Updated dependencies [df2f7b4]
- Updated dependencies [8905992]
- Updated dependencies [2a61d66]
- Updated dependencies [20edcd9]
- Updated dependencies [08c60ee]
- Updated dependencies [3d9bae0]
- Updated dependencies [10d0467]
- Updated dependencies [fa682e5]
- Updated dependencies [09b138b]
- Updated dependencies [7363396]
- Updated dependencies [420aaa2]
- Updated dependencies [028f3ef]
- Updated dependencies [00ff1cf]
- Updated dependencies [8d61db1]
- Updated dependencies [8096ebe]
- Updated dependencies [5f0cbab]
- Updated dependencies [255d9e0]
- Updated dependencies [8d1e320]
- Updated dependencies [3bae2cb]
- Updated dependencies [43ea304]
- Updated dependencies [f801037]
- Updated dependencies [9377f6e]
- Updated dependencies [693baee]
- Updated dependencies [f801037]
- Updated dependencies [778de30]
- Updated dependencies [d127205]
- Updated dependencies [524c266]
  - @nodaro/shared@3.15.0
  - @nodaro/prompts@1.28.0

## 2.17.0

### Minor Changes

- 029f594: Picker options now come with their pictures. Every option that has a picture carries an absolute `imageUrl` in `GET /v1/picker-catalogs/:nodeType`, `GET /v1/catalogs` and the MCP `get_picker_catalog` tool: the photos of the Person, Styling, Held Prop, Material and Animal pickers and the art of the music and voice pickers, served by the installation itself on its public address, plus — on Nodaro Cloud only — a still of each look picker's rendered preview from the Nodaro CDN. An option without a picture has no `imageUrl`. Person and Styling also return `sections`: the topics their settings are grouped under, in order, each with its round picture. The directory (`GET /v1/picker-catalogs`) adds `imageCount` per picker.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageUrl`, `ProjectedCatalog.sections`, `ProjectedCatalogSection`.
  - `@nodaro/prompts`: the picture maps move here (`CHARACTER_ART_FILES`, `SOUND_ART`, `SOUND_ART_FILES`, `LOOK_PREVIEW_SETS`) with their path helpers, `STYLING_DIMENSION_SECTIONS`, and an `images` option on `projectPickerCatalog`, `projectAllCatalogs` and `summarizePickerCatalogs` (`imageCount` on `PickerCatalogSummary`).
  - `@nodaro/sdk`: `PickerOption.imageUrl`, `PickerCatalog.sections` (`PickerCatalogSection`), `PickerCatalogSummary.imageCount`; the same on the `catalogs` types. `client.catalogs.list()` now returns `CatalogsListResponse` — `{ curated, packs, version, data? }` — which is what the server has always sent: `data` is absent when the deployment registered no catalog packs.
  - `@nodaro/cli`: `nodaro pickers list` shows how many options of each picker have a picture.

### Patch Changes

- Updated dependencies [029f594]
- Updated dependencies [fe35884]
- Updated dependencies [6bfd179]
- Updated dependencies [9f90e8c]
- Updated dependencies [79609a9]
  - @nodaro/shared@3.14.0
  - @nodaro/prompts@1.27.0

## 2.16.0

### Minor Changes

- 0634fd8: Add `client.edit.audioSync({ sources, reference? })` (`POST /v1/audio-sync`): measure how far apart the clocks of 2–6 recordings of one conversation are, from their sound. The finished job's `output_data.json` is an `AudioSyncResult` — `{ version, reference, offsets: [{ sourceId, offsetMs, confidence, driftMsPerHour }], notes }`, with `referenceMs = sourceMs + offsetMs`. New types: `AudioSyncInput`, `AudioSyncSource`, `AudioSyncOffset`, `AudioSyncResult`.

## 2.15.0

### Minor Changes

- 7872bd7: Video Overlay: `client.media.videoOverlay(input)` (`POST /v1/video-overlay`) places 1–20 timed image layers over a video, and `nodaro media video-overlay <videoUrl> [layerUrls...]` exposes it (`--at <start[-end]>` per layer, `--preset`, `--corner`, `--layers-file`, `--aspect`, `--base-fit`, `--background-color`, `--watch`).

### Patch Changes

- Updated dependencies [161a68a]
- Updated dependencies [02a08ae]
- Updated dependencies [0e7624c]
- Updated dependencies [e379928]
- Updated dependencies [7872bd7]
  - @nodaro/shared@3.13.0
  - @nodaro/prompts@1.26.0

## 2.14.0

### Minor Changes

- d612708: Studio clip generation: `mode` accepts `"start-end"`.

  `StudioShotGenerationInput.mode` and `StudioGenerateRequest.mode` are now `"start" | "start-end" | "references"`. `start` sends only the start frame (a pinned end frame is not sent); `start-end` sends the start and the end frame; omit `mode` to let the scene's saved inputs decide. Requires a platform whose studio route accepts `start-end` — an older one refuses the value.

### Patch Changes

- Updated dependencies [0ea567d]
  - @nodaro/prompts@1.23.0

## 2.13.0

### Minor Changes

- 81be5f2: Captions: named "look" presets + a typed SDK `media.addCaptions()`.

  `@nodaro/shared` gains `CAPTION_LOOK_IDS`, `CAPTION_LOOKS`, `DEFAULT_CAPTION_LOOK`, `KINETIC_ONLY_CAPTION_LEVER_KEYS`, `autoStrokeWidth`, `resolveCaptionLook`, and the types `CaptionLookId`, `CaptionLookLevers`, `KineticOnlyCaptionLeverKey`. A look is a bundle of visual levers (font, weight, colour, outline, spoken-word colour, casing) so a kinetic caption reads well from one field: `outline` (Montserrat 900, uppercase, white on a black outline sized `max(2, round(fontSize·0.1))`px, yellow spoken word — the TikTok/CapCut read) and `clean` (Inter, soft shadow, no casing/outline). `resolveCaptionLook(look, explicit, fontSize)` merges an explicit lever over the look; an UNSET look resolves to `outline`. Structural/config vocabulary only — no creative doctrine.

  `@nodaro/sdk`: new `client.media.addCaptions(input)` — burns captions into a video via `POST /v1/add-captions`, with the `look` preset, the explicit look levers, and per-segment captions. New exported types `AddCaptionsInput`, `CaptionLookInput`, `CaptionSegmentInput`, `CaptionEntry`.

- a3e000a: `media.addCaptions()` gains `animate` (freeze per-word motion on kinetic styles).
- 65b4cdd: `media.addCaptions()` gains `maxWordsPerLine`, and `audio.transcribe()` takes
  every engine the route does.

  `maxWordsPerLine` (1-20) caps how many words one caption LINE — or one
  `tiktok-words` page — may hold, on top of the frame-width budget, sentence ends
  and pauses that already close a line; 1-2 gives the short, punchy read, and an
  unset value fits the width as before. It lives on `CaptionLookInput`, so it
  exists top-level AND on every `segments[]` entry, and a segment that does not
  name its own inherits the top-level value. It applies to `word-highlight`,
  `karaoke`, `bouncy` and `tiktok-words`, and — like the other STYLING levers — to
  the static `subtitle` style, which then renders through Remotion (the only path
  that groups lines at all). It is inert on `word-pop`, which is always one word.

  `audio.transcribe()`'s `provider` is `TranscribeProvider`, which now accepts
  `elevenlabs-stt`, `whisper` and `incredibly-fast-whisper` — the re-widened
  `/v1/transcribe` enum. Only the type moved; the capability did not, and the
  JSDoc now says which is which: `whisper` returns NO word timings whether you
  name it or reach it by omitting `provider`, so asking it for them
  (`wordTimestamps: true`) is a `400` at ingress, while `elevenlabs-stt` (always
  word-level, and the lane that honours `diarize` / `tagAudioEvents`) and
  `incredibly-fast-whisper` can answer. A word-timed caption render has to name
  one of those two.

  Additive — no existing call changes shape.

- a7774fc: Add the `edit` resource for the phase-1 editorial (podcast-editing) primitives.
  `client.edit` exposes:

  - `silenceDetect(input)` → `POST /v1/silence-detect` — detect silence ranges in
    an audio/video source (keyless ffmpeg pass).
  - `applyEdl(input)` → `POST /v1/apply-edl` — render an edit decision list into a
    video or audio cut, with optional positional source overrides, a transcript to
    remap, output/quality and a default crossfade.
  - `editPlan(input)` → `POST /v1/edit-plan` (Cloud edition) — plan a
    transcript-driven cut / clips / chapters from a timed transcript and media
    sources.
  - `remapTranscript(edl, transcript)` — a PURE client-side helper (no request)
    that runs `@nodaro/shared`'s `remapTranscriptThroughEdl`.

  The EDL / transcript / result vocabulary (`Edl`, `Transcript`, `EditPlanMode`,
  `EditPlanTier`, `EdlClipSet`, `ChapterSet`, `SilenceRanges`) and the
  `unwrapEditPlanOutput` result-normalizer are re-exported for one-dependency use.
  Additive — no existing surface changes.

  The `@nodaro/shared` patch bump carries no source change: it exists only to lift
  the SDK's `@nodaro/shared` floor to a version that ships `edl.ts`. The new
  resource static-imports `remapTranscriptThroughEdl` / `unwrapEditPlanOutput` from
  `@nodaro/shared`, so pairing this SDK with an older shared (pre-`edl.ts`) would
  fail the whole SDK at import — the changeset rewrites the dependency range so a
  consumer can never resolve that stale sibling.

- a610640: Add `client.audio.transcribe(input)` — the SDK's first way to reach
  `POST /v1/transcribe`.

  `transcribe({ audioUrl, provider?, language?, diarize?, tagAudioEvents?,
wordTimestamps? })` returns a job id to poll. `provider` is typed as
  `TranscribeProvider` (the ENABLED enum from `@nodaro/shared`), which holds all
  three engines the route serves. The types do not pick for you, so the JSDoc
  does: `elevenlabs-stt` is always word-level and is the lane that honours
  `diarize` / `tagAudioEvents`, `incredibly-fast-whisper` returns word timings when
  asked, and `whisper` returns none at all — named explicitly or reached by
  omitting `provider`, which still falls back to it. Asking `whisper` for word
  timings is a `400` at ingress, before any credit is spent.

  `TranscribeProvider` itself is re-exported from `@nodaro/shared` (same pattern
  as `AudioFxPreset`), so a consumer can name the type without a second
  dependency.

  Two new exported result types describe what comes back on the job:
  `TranscribeWord` (one word: `text`/`startMs`/`endMs`, plus `speaker` on a
  diarized run) and `TranscribeJobOutput` (`text`, `language`, `words`, `json` —
  the normalized `Transcript` — and `segments`). The units are the trap and are
  documented on both: `words` and `json` are in MILLISECONDS, the top-level
  `segments` are in SECONDS.

  `TranscribeWord` is deliberately the same shape as `media.addCaptions()`'s
  `CaptionEntry`, so a transcribe job's `output_data.words` can be handed to
  `addCaptions({ captions, autoTranscribe: false })` verbatim — correct a word's
  `text` in between and the correction is what burns in. `addCaptions`' JSDoc
  gained one sentence pointing at that composition and at the fact that a word's
  `startMs`/`endMs` is its SPOKEN window (what times the `word-highlight`
  highlight), not how long its line is on screen.

  Additive — no existing surface changes.

- 1c8b7de: Video URL node + social-video import: `@nodaro/shared` gains `video-link.ts` — the social-video host allowlist (`SOCIAL_VIDEO_HOSTS`, `YOUTUBE_HOSTS`, `INSTAGRAM_HOSTS`, `hostnameMatchesAllowlist`, `isSocialVideoUrl`, `detectVideoLinkPlatform`; exact-host matching, one list for the server's download gate and the editor), `hasUrlParserHazard` (a link carrying a backslash or a control character is one that URL parsers read differently, and is refused as a video link), the node's output rule (`resolveVideoLinkOutput`, `videoLinkDownloadedFile`, `videoLinkNeedsDownload` — a downloaded file is emitted only when it belongs to the node's current link) and `VIDEO_LINK_TOLERANT_CONSUMER_TYPES` (the node types that read a Video URL node without its file). `downloadPercent` / `downloadPhase` join `TRANSIENT_RUNTIME_KEYS`, so a download's progress ticks no longer dirty or reach a saved workflow. `@nodaro/sdk`: `media.downloadVideo()` accepts `requireAudio?: boolean` — a result with no audio stream fails by default; `false` accepts a clip that really has no sound. The route also answers `429 too_many_downloads` past 4 running downloads per account.

### Patch Changes

- 06d7acf: Expose the optional shared-wallet balance on credit balance responses.
- Updated dependencies [e37fe27]
- Updated dependencies [81be5f2]
- Updated dependencies [a3e000a]
- Updated dependencies [65b4cdd]
- Updated dependencies [f75ebfe]
- Updated dependencies [00ac720]
- Updated dependencies [d1c71f3]
- Updated dependencies [2263cf6]
- Updated dependencies [a48b462]
- Updated dependencies [a48b462]
- Updated dependencies [dcaaa20]
- Updated dependencies [a7774fc]
- Updated dependencies [d4b3145]
- Updated dependencies [2b32c90]
- Updated dependencies [f86ad38]
- Updated dependencies [a49c7c6]
- Updated dependencies [6ad3d61]
- Updated dependencies [1a89eff]
- Updated dependencies [6a69e7d]
- Updated dependencies [368e95a]
- Updated dependencies [c79489e]
- Updated dependencies [a976e32]
- Updated dependencies [1126801]
- Updated dependencies [7f5159d]
- Updated dependencies [9e25b67]
- Updated dependencies [ccb8a93]
- Updated dependencies [5b9f5ed]
- Updated dependencies [a436fab]
- Updated dependencies [8efa462]
- Updated dependencies [5c672cb]
- Updated dependencies [a610640]
- Updated dependencies [8e97188]
- Updated dependencies [ccb8a93]
- Updated dependencies [74e4373]
- Updated dependencies [d4b3145]
- Updated dependencies [1c8b7de]
  - @nodaro/shared@3.12.0
  - @nodaro/prompts@1.22.0

## 2.12.0

### Minor Changes

- e5a3719: Correct character motion catalog copy, add everyday and accessible movements, bind animal and object recipients, preserve literal reference names, and expose authored sequence diagnostics and discovery metadata. Existing motion IDs remain resolvable.
- 14ef0be: `nodes.run("generate-video", …)` gains typed `frameFit`, `frameDelivery` and `endFrameUrl` fields. `frameFit` resizes a start/end frame to the model's measured output canvas before dispatch (default), and `frameDelivery` chooses frame vs bound-reference delivery (default auto, per model).

### Patch Changes

- Updated dependencies [ed142b9]
- Updated dependencies [e5a3719]
- Updated dependencies [d552b19]
- Updated dependencies [56249e3]
- Updated dependencies [14ef0be]
  - @nodaro/prompts@1.21.0
  - @nodaro/shared@3.11.0

## 2.11.0

### Minor Changes

- 026f944: Voice cloning is retired platform-wide. `@nodaro/shared` drops the `voice-clone` catalog entry and `ModelMode` member (`VoiceClone` stays — the list route still returns it). `@nodaro/sdk` keeps `voices.createClone()` / `voices.createCloneFromFile()` for source compatibility but marks them `@deprecated`: the routes now answer `410 voice_cloning_retired`. `@nodaro/cli` removes `voice clones create`; `voice clones list` / `delete` and `voice list --clones` keep working for clones made before the retirement.
- ef42aa7: A FAILED node in a workflow execution now carries what its run RETAINED.

  `NodeExecutionState.output` was an unstated convention of the COMPLETED path:
  every consumer read it under `status === "completed"`, so a run that refused its
  result and kept what it produced had nowhere to put it. The 3D-scene authoring
  lanes are exactly that case — once the repair budget is spent and the visual
  reviewer refuses, the run has already published a real, renderable revision, and
  the job settles `failed` holding it.

  - **`@nodaro/shared`** declares the contract once: `NodeExecutionStateWire` (the
    shape the orchestrator writes and every client reads), the `NodeExecutionStatus`
    union, and `OUTPUT_BEARING_NODE_STATUSES` / `nodeStateMayCarryOutput()` — the
    rule that `completed` AND `failed` may carry `output`, and nothing else can.
  - **`@nodaro/sdk`**: `NodeExecutionState` extends that wire type, so `output` is
    a typed, documented field rather than something reachable only through the
    index signature. `NodeExecutionStatus`, `OUTPUT_BEARING_NODE_STATUSES` and
    `nodeStateMayCarryOutput` are re-exported from the package root.

  Additive on the wire — a client that does not read `output` on a failed node
  sees byte-identical behaviour. Two rules for one that does: gate on the FIELD
  rather than the status, and never read a present `output` as success. The node
  failed; it failed holding something.

### Patch Changes

- 6e53ed5: Scene3D declares the ADVISORY delivery: a scene the visual reviewer refused, but
  that passed every mandatory assertion, is delivered rather than withheld once the
  repair budget is spent. The job completes, the video is real, and the refusal
  rides along in two places the delivery contract already had.

  - `metadata.review` — the whole verdict, typed as `Scene3DReviewVerdict`:
    `{ verdict: "refused", objections: [{ category, what, correction?, frames }], observed? }`.
    There is no `severity` on an objection because severity is the FILTER — only
    blocking findings become objections — and `objections` may legitimately be
    EMPTY, which reports a refusal that named nothing actionable.
  - `validation.warnings[]` entries coded `SCENE_REVIEW_REFUSED` (exported as
    `SCENE3D_REVIEW_REFUSED_CODE`) — one per objection, carrying the `shotId` when
    every frame it cites falls inside one shot. Distinct from the `SCENE_QUALITY_*`
    codes, which appear on a job that FAILED.

  `validation.status` stays `"passed"` on an advisory delivery, so the new
  `scene3DReviewVerdictOf(output)` helper is the reader to use: testing the status,
  or counting warnings, both get it wrong.

  Also declares top-level `admissionRetries` beside `repairPasses` — pre-build
  planner retries, which re-ask a recipe the compiler would not admit without
  spending a repair pass. Optional, and absent on a run that needed none.

  Nothing changes on the wire: the reader schemas were already `.passthrough()`,
  so these fields were arriving and were simply invisible to a typed caller. The
  new `review` sub-schema is deliberately tolerant — a delivered scene with a real
  MP4 must never fail to parse over a malformed advisory.

- 0317bab: Scene3D authoring results now DECLARE the three fields an advanced engine
  already delivers, so an SDK caller can read them without casting.

  - `validation.warnings[]` entries coded `SCENE_AUTHORING_ASSUMPTION` — the
    planner's assumptions, carrying any normalization the engine applied. The new
    `SCENE3D_AUTHORING_ASSUMPTION_CODE` export is the one place that string is
    written down.
  - `metadata.summary` — the planner's one-or-two-sentence description of what it
    authored; on a repaired run, of the repair.
  - top-level `repairPasses` — repairs actually RUN, never the authoring-pass
    count, so a scene accepted first time reports `0`.

  All three are optional on `Pro3DRenderJobOutput` (and its reader schema) and on
  `Scene3DJobOutputAny` / `Scene3DJobOutputV2` via the new
  `Scene3DAuthoringDelivery` mixin. Nothing changes on the wire: the schemas were
  already `.passthrough()` and the fields were already arriving — they were simply
  invisible to a typed caller. A render-only export authored nothing and still
  reports no summary and omits `repairPasses` rather than claiming `0`; the
  deterministic Basic lane carries none of the three.

- 3147e1f: Scene3D authoring results declare two more things an advanced engine already
  delivers: `mechanicalPasses` and `restoredAssertions`.

  **`mechanicalPasses`** — repairs the engine authored ITSELF. When a mandatory
  finding that refused a build carries the compiler's own structured remedy, the
  engine applies that remedy and rebuilds, with no planner call.

  Those passes are counted **apart** from `repairPasses` and never folded into it,
  the same way `admissionRetries` is, because they buy their own quoted allowance:
  a `mechanical` line on the quote, bounded and released when unspent, rather than
  one of the caller's repairs. The pass identity the pricing keeps is
  `buildPasses === authoringPasses + repairPasses + mechanicalPasses`.

  Two consequences a reader has to know:

  - The two counts are independent, so a run may legitimately report **more**
    mechanical passes than repairs. Nothing may assert a relation between them.
  - There is one exception, and the **quote** is what discriminates it — not the
    result. A run quoted before that allowance existed has no `mechanical` quote
    line, and there the pass charged a repair, making the count a subset of
    `repairPasses`. The result reports the same field either way, so read the
    quote you were given rather than deriving the accounting from the counts.

  **`restoredAssertions`** — mandatory assertions the engine put back after a
  planner answer re-shaped one the feedback had not named, restored to the last
  admitted recipe's exact form so the run continues instead of being refused over
  a value the engine already held. Each entry is `{op, path, value?, assertionId,
reason}` (`value` is `unknown`: a restored assertion holds whatever it holds),
  and each is also an `ASSERTION_RESTORED` warning. An assertion the feedback DOES
  name is left alone.

  Both are declared on `Pro3DRenderJobOutput` (and its reader schema) and on the
  `Scene3DAuthoringDelivery` mixin, so they reach every lane that already carried
  `repairPasses`. New `SCENE3D_REMEDY_AUTO_APPLIED_CODE` and
  `SCENE3D_ASSERTION_RESTORED_CODE` exports give the two warning codes one place to
  be read from, as the assumption and review codes already have.

  Nothing changes on the wire: the reader schemas are `.passthrough()`, so these
  fields were already arriving and were simply invisible to a typed caller. The
  `restoredAssertions` sub-schema is deliberately tolerant — it rides a result with
  a real MP4, which must never fail to parse over a malformed advisory.

- 2dfaaf0: Scene3D makes the recipe a REFUSED authoring run retained retrievable.

  A 3D Render Pro run whose recipe the compiler refused on every pass publishes no
  scene revision, no poster and no `.blend` — a composition needs geometry and
  shots, and the plan is the compiler's own output. The refusal report and the
  planner's last admitted recipe are the entirety of what that run produced, and
  the recipe was retained and then served nowhere.

  - `GET /v1/3d-scene/deliveries/{jobId}` now lists a `source-json` descriptor
    (usage `checkpoint`) beside the refusal report on a `refused-authoring`
    delivery, and `/assets/{assetId}` serves its bytes as `application/json`.
    Reading it needs `edit` on the job's workflow — the same access the `.blend`
    export costs. A reader with less sees no descriptor and gets 404 on the bytes,
    never a 403 that would confirm a recipe exists. Nowhere else does a
    `source-json` become readable: a delivered scene's own recipe is pinned by its
    REVISION, and neither revision read lane lists checkpoint kinds.
  - `scene3d.retainedRecipe(jobId)` fetches and parses it in one call, answering
    `null` when the delivery lists none. Read it to see what was attempted and to
    inform the next prompt; there is no input that takes a recipe back, because a
    refused run published no revision to re-run from.
  - `Scene3DDeliveryAsset` grows the two kinds the route has always been able to
    return: `shot-still` (with its `shotIndex` / `frame` / `width` / `height`) and
    `source-json`. `deliveryAssetBytes` now checks the kind/usage PAIR against the
    exported `SCENE3D_DELIVERY_ASSET_USAGE` map instead of a hardcoded pair — which
    fixes a real refusal: the SDK rejected every shot still the route would have
    served.
  - `Scene3DAuthoringValidation.sourceRetained` is declared: the failed row's own
    flag for whether there is a recipe to fetch, so a caller can tell without a
    round trip. Present on the refused-authoring shape alone, and `false` rather
    than absent when no pass ever cleared admission.

  Reading a retained recipe is free, exactly like reading any other delivered
  evidence.

- 0af3e2d: Scene3D: a visual review its provider could not perform is now a typed verdict,
  and no longer blanks the delivered video.

  An advanced authoring run whose review never reaches its provider asks once more
  after a bounded pause and, if it is still unreachable, delivers the
  assertion-passing scene unreviewed rather than throwing it away. That result
  carries `metadata.review = { verdict: "unavailable", reason: "provider",
attempts, objections[], observed? }`, and `validation.warnings[]` leads with the
  new `SCENE_REVIEW_UNAVAILABLE` code.

  **The reader fix.** `Scene3DReviewVerdict` was declared with `verdict: "refused"`
  as a literal, and `pro3DRenderReviewVerdictSchema` matched it. So the new shape
  did not merely read as "no review": `isPro3DRenderJobOutput` returned `false`
  for the WHOLE result, blanking a real, paid, playable MP4 over an advisory
  field. The verdict is now a discriminated union — a consumer switching on
  `verdict` needs one new arm and no re-typing of the arm it has — and the
  schema's `review` degrades to absent rather than refusing the result, so a
  verdict a future engine invents costs at most itself.

  **New exports.** `SCENE3D_REVIEW_UNAVAILABLE_CODE`, the `Scene3DReviewFindings`
  / `Scene3DReviewRefused` / `Scene3DReviewUnavailable` arms, and
  `scene3DReviewNote(verdict)` — one user-safe sentence for either verdict, so a
  surface cannot report "the reviewer refused this scene" about one nobody saw.
  `scene3DReviewVerdictOf` reads both arms and clamps a nonsense `attempts` rather
  than discarding an otherwise good verdict.

  `objections` may be non-empty on the `unavailable` arm: a review is batched, and
  whichever batches answered before the outage are real evidence that is **not** a
  verdict on the scene. An empty list there is silence, not approval.

  Additive and optional throughout — a client that ignores the new verdict behaves
  as it did, except that it no longer loses the result it was already being given.

- c383883: Scene3D: an unreviewed delivery now says WHY there is no verdict, instead of
  always blaming the provider.

  `metadata.review = { verdict: "unavailable", reason, attempts, ... }` has a
  second `reason`. `"provider"` still means the review never reached its
  provider. `"unusable"` is new: the provider answered, but every asking came back
  with nothing usable — an answer that failed the review contract, one that cited
  a frame it was never shown, or a refusal that was not a transport fault. The
  engine asks such a review once more and then delivers the assertion-passing
  scene unreviewed. `verdict` is unchanged, and so is every other field.

  `pro3DRenderReviewVerdictSchema` used to rewrite `"unusable"` to `"provider"`
  on the way in, and `scene3DReviewVerdictOf` hard-coded `"provider"`, so
  `scene3DReviewNote` told the caller the review "did not reach its provider"
  about a provider that had answered. Both readers now keep `"unusable"`, and the
  note says "the visual review returned no usable verdict in N attempts; it was
  delivered unreviewed" — the same words the leading `SCENE_REVIEW_UNAVAILABLE`
  warning carries. A reason neither reader knows still falls back to
  `"provider"` rather than dropping the verdict.

  **New exports.** `SCENE3D_REVIEW_UNAVAILABLE_REASONS` (the one list every reader
  uses), the `Scene3DReviewUnavailableReason` type, and the
  `isScene3DReviewUnavailableReason` guard. `Scene3DReviewUnavailable["reason"]`
  widens from `"provider"` to `"provider" | "unusable"`. A `switch` on it that
  handled only `"provider"` still compiles, but it should add the new case.

- Updated dependencies [3086f29]
- Updated dependencies [40c4d3a]
- Updated dependencies [ae1a9e4]
- Updated dependencies [247326a]
- Updated dependencies [456aad9]
- Updated dependencies [363a5a1]
- Updated dependencies [026f944]
- Updated dependencies [6e53ed5]
- Updated dependencies [0317bab]
- Updated dependencies [ef42aa7]
- Updated dependencies [3147e1f]
- Updated dependencies [2dfaaf0]
- Updated dependencies [0af3e2d]
- Updated dependencies [c383883]
- Updated dependencies [946f71d]
- Updated dependencies [4657aef]
- Updated dependencies [834b7c5]
  - @nodaro/shared@3.10.0
  - @nodaro/prompts@1.20.0

## 2.10.0

### Minor Changes

- f79ff5d: Scene3D deliveries can now describe a Pro run whose recipe never compiled: `Scene3DDelivery` gains `sourceKind`, and `sceneRevisionId`/`sourcePlanSha256` are nullable for the `refused-authoring` kind, which retains the compiler's refusal report without a scene behind it.
- 4f4879b: `llm.structuredJob` accepts `analysisJobId`: draft from a finished `video-analysis` job you own instead of analyzing `videoUrl` again — no second analysis, no second analysis charge. A fresh movie run's row now also carries `analysisCredits` (in `input_data` and `output_data`) from the moment its analysis child is created, not only at completion.

### Patch Changes

- Updated dependencies [0114b68]
- Updated dependencies [a8e6d21]
  - @nodaro/prompts@1.19.0
  - @nodaro/shared@3.9.0

## 2.9.0

### Minor Changes

- d1cac05: `oauth.getAppInfo(clientId, redirectUri?)` — pass the redirect URI and the answer carries `redirectUriRegistered`, so a consent screen can refuse to redirect anywhere unregistered.
- dd3003b: `DeveloperApp.kind` — how the app came to exist (`user`, `dynamic_mcp`, `first_party_mcp`, `community_instance`). Only `user` apps count toward the per-user registration cap.

### Patch Changes

- 36f8d20: Document what a 3D scene render costs on `RenderScene3DParams`.

  The price follows the plan's own `width`/`height`, not any node setting, so the
  type a caller fills in is the right place to say so: up to 1920 px on the
  longest side the render settles under `render-video`, above that under
  `render-video:3d-large` (1.5x) or `render-video:3d-xlarge` (2.5x above 5.12
  megapixels). Doc comments only — no behaviour change.

- Updated dependencies [9d19c35]
- Updated dependencies [15c8b12]
- Updated dependencies [42d48e0]
- Updated dependencies [e1280b7]
- Updated dependencies [36f8d20]
- Updated dependencies [7caeaec]
  - @nodaro/shared@3.8.0
  - @nodaro/prompts@1.18.0

## 2.8.0

### Minor Changes

- 6b2de5b: Type a studio ops receipt's `impact` the way the route writes it. It is a
  dependency SCOPE — `{ keyframeIds, shotIds }`, ids the caller has to go and
  refresh — not the sentence the declaration claimed, and it rides the receipt
  projection the route builds ONCE for both answers, so it now sits on
  `StudioOpsReceipt` (an apply reports it too) rather than only on the preview.
  Exported as `StudioOpsImpact`.

  The preview's own two fields are narrowed to what is actually sent:
  `class` is the vocabulary's four-letter confirmation table (`StudioOpClass` —
  `S` safe, `D` delete, `P` publish, `$` spends), which is what makes a rule like
  "never a `D` without asking" writable; `restorable` is `true` or absent, never
  `false`, because a delete that destroys has no bin entry to name.

## 2.7.0

### Minor Changes

- ef73308: Add `media.suggestOverlayPlacement()` — ask a vision model where one overlay layer should sit on a base image (`POST /v1/image-overlay/suggest-placement`). Answers synchronously with `anchor` / `x` / `y` / `width` in `media.imageOverlay()`'s own percent units plus a one-sentence reason, so the box drops straight onto a layer. The `OverlayPlacement` type is exported too.

### Patch Changes

- Updated dependencies [ef73308]
  - @nodaro/shared@3.7.0

## 2.6.0

### Minor Changes

- c6f68c7: Preview a studio operation batch before it lands: `studio.productions.ops(id, { …, dryRun: true })` returns typed receipts of what the batch WOULD do. The flag is proved on an empty batch first, so a deployment that predates the preview cannot silently apply the caller's batch — that case throws `StudioPreviewUnavailable` with nothing sent, and a batch applied anyway by a second deployment throws `StudioPreviewAppliedError` carrying the write.

  Adds `client.copilot`: threads, and one assistant turn as a typed stream of frames. The package's SSE reading now lives in one shared reader, which `media.downloadVideoProgress` uses unchanged.

## 2.5.0

### Minor Changes

- 0fc9fee: Add `media.imageOverlay()` — place up to 4 image layers (logo, badge, cut-out) on a base image, pixel-exactly, via `POST /v1/image-overlay`.

### Patch Changes

- Updated dependencies [6cf8565]
- Updated dependencies [0fc9fee]
  - @nodaro/shared@3.5.0

## 2.4.0

### Minor Changes

- a4b5102: Add immutable 3D input selectors for advanced scene generation and Pro prompt sources. Select existing GLBs by revision and artifact ID while the server resolves permissions and byte receipts. Basic generation refuses imported geometry instead of silently ignoring it.

### Patch Changes

- Updated dependencies [a4b5102]
  - @nodaro/shared@3.4.0

## 2.3.0

### Minor Changes

- b52d08e: Add Studio production discovery, reads, semantic editing and separate manual frame generation/review methods. These are public API transport contracts; creative planning and validation remain server-side.

  Add revision-checked editor saves that preserve protected frame and job state and expose availability through production capabilities.

  Add compatible production bundle import with capability discovery and server-verified retained frame copying.

  Add revision-checked bundle append with complete frame dependencies, explicit insertion and film-look choices, and capability discovery.

  Expose manual result-rejection capability for the semantic editor without submitting generation jobs.

  Expose sequence-plan editing capability for atomic endpoint/order edits and single-segment detachment with continuous-group splitting.

  Expose exact linked-take retake requests and capability discovery, retaining explicit quote review and submission tokens.

  Add owner-controlled editable-copy permission on revisioned sharing and capability discovery for authenticated shared-plan copies.

### Patch Changes

- Updated dependencies [aace203]
  - @nodaro/shared@3.3.0

## 2.2.0

### Minor Changes

- 5a90703: Add the `pro-3d-render` ("3D Render Pro") wire contract and SDK surface.

  Generate/Edit 3D Scene share an authoring-engine resolver so connected retained
  scenes use Advanced consistently on the canvas and in headless workflows. The
  output presentation helpers also classify Pro as a video producer while keeping
  its separate composition output.

  `@nodaro/shared` gains the node type, the strict discriminated `source` union
  (`prompt` / `scene` / `local-export`), the engine, quality, style, aspect-ratio
  (including `21:9`) and correction-budget vocabularies, the request bounds, the
  `Pro3DRenderQuote` and `Pro3DRenderCapabilities` shapes, the full
  `Pro3DRenderJobOutput` reader schema (video + composition + revision, poster,
  validation, renderer and metadata), and the shared `buildPro3DRenderSource` /
  `pro3DRenderTimingOverrides` helpers both execution engines use so an in-browser
  run and a headless one mean the same thing. `pro-3d-render` also joins
  `COMPOSER_PLAN_MAP` (so a stored composition re-renders through the existing
  `render-video` lane) and `VIDEO_PRODUCER_TYPES` (so its video output connects
  downstream), and `ASPECT_RATIO_DIMENSIONS` gains `21:9` (1680x720).

  `@nodaro/sdk` gains `scene3d.quotePro()` / `scene3d.runPro()` /
  `scene3d.renderProAndWait()`, typed `nodes.run` / `runAndWait` overloads for the
  node, per-call `Idempotency-Key` plumbing on `nodes.run`/`runAndWait`, and
  `capabilities().pro` for discovering which engines, quality profiles, styles and
  aspect ratios a deployment can serve. Additive apart from the new options
  parameter: no existing method, type or route changes.

- 9109815: Add authenticated scene delivery metadata and bounded poster/report asset reads that remain scoped to both delivery and source permissions.

### Patch Changes

- Updated dependencies [5a90703]
  - @nodaro/shared@3.1.0

## 2.1.0

### Minor Changes

- a35ac60: **@nodaro/sdk** — `client.studio.productions`: the studio production document,
  from a script.

  A studio production is a workflow whose `settings.studio` holds the shots — each
  one a framed still, an optional animated clip, and the plan, looks, cast
  bindings, frames and voice that made them. Until now the only code that could
  read or write that document ran in the studio app's browser tab. This resource
  is the SDK half of `/v1/studio/productions`, so a script, an agent and the app
  work on ONE production instead of three opinions about one row.

  The read half — `skill()`, `validatePlan()`, `list()`, `get()`, `exportPlan()` —
  returns the route's envelopes typed and the production DOCUMENT as open JSON:
  `detail: "summary"` (counts and the active urls) or `"full"` (every result with
  the context that regenerates it), with `shotId` for a single shot. The
  document's field-level types ship with the studio app, the one consumer that
  narrows them; everything a caller branches on — `version`, `rebased`,
  `receipts`, `warnings`, a quote's `credits`, a run's `jobIds` — is typed here.

  The write half is `ops()`: a batch of semantic operations, applied atomically.
  Operations address by stable KEY — a shot id, a role slug, a result's job id or
  url — and never by position, which is what lets two writers hold one production
  open: a batch composed against a slightly older version still applies to the
  newest document and the response says `rebased: true`. `strict: true` refuses
  instead. `receipts` says what each operation did, in the words a change log
  would use.

  Generation is run-then-poll: `generate()` — and its `generateStill()` /
  `generateClip()` spellings, which only fill in `kind` — submit and record
  pending markers, and `reconcile()` turns finished jobs into results, no browser
  required. The request is assembled server-side from the shot's own plan, so a
  scripted run and a press of the button produce the same media. `dryRun` prices
  without writing (the reply is the quote — narrow it with
  `isStudioGenerateEstimate`), and `clientRequestId` makes a retry safe: the same
  token answers with the jobs the first call started and submits nothing.
  `describe()` turns a brief into scenes, `frame()` / `voice()` / `revoice()` /
  `music()` cover the per-shot media, and `share()` / `unshare()` / `clone()` the
  audience and copies.

  Two error mappings come with it: `409 production_busy` now maps to
  `WorkflowConflictError` (the same situation and the same remedy as
  `workflow_conflict` — its `code` says which arrived), and a 4xx carrying an
  `opIndex` maps to the new `StudioOpError`, which names the operation that was
  refused. Selected by SHAPE rather than by a list of codes, so a new refusal
  reason reaches callers without an SDK release.

## 2.0.0

### Major Changes

- 32493ee: Add named Scene3D generation, editing, render-only export, and capability discovery helpers. Preserve the existing node transport and expose explicit optional authoring-engine parameters.

### Patch Changes

- Updated dependencies [32493ee]
  - @nodaro/shared@3.0.0
  - @nodaro/prompts@1.17.2

## 1.30.1

### Patch Changes

- 33b783f: Allow scene edits to replace or clear their complete reference set explicitly.

## 1.30.0

### Minor Changes

- 2c1f0b2: Add the versioned Scene3D wire contract, deterministic edit operations, and typed SDK inputs/results for 3D scene generation, editing and composition rendering. Register scene authoring prompt fields for consistent canvas and workflow execution.

### Patch Changes

- Updated dependencies [2c1f0b2]
  - @nodaro/shared@2.27.0
  - @nodaro/prompts@1.17.1

## 1.29.0

### Minor Changes

- 88a6e05: `StructuredReferenceParams.describedReferences` — up to 10 `{ name, description }` entries for a subject you can name and describe but have no media for, on `generate-image`, `generate-video` and `text-to-video`. They attach nothing and claim no `@image_N` seat; each reaches the model as a `<Name> — <description>.` line, correlated with the prose BY NAME. `GenerateVideoParams` / `TextToVideoParams` also gain `referenceVideoCaptions` / `referenceAudioCaptions`, index-aligned with the rail url arrays. `DescribedReference` is re-exported from the SDK.

### Patch Changes

- Updated dependencies [88a6e05]
- Updated dependencies [88a6e05]
  - @nodaro/prompts@1.17.0
  - @nodaro/shared@2.23.0

## 1.28.0

### Minor Changes

- 2b5287e: `pending_review` — a job a deployment's job policy held for human review.

  **`@nodaro/sdk`**

  - `JobStatus` gains `"pending_review"`. It is **in-flight, not terminal**: the
    output exists, the credit reservation stays `"reserved"`, and a human decides
    whether it is released. It resolves to `completed` (approved), `failed`
    (rejected) or `cancelled`. Only appears on deployments that register a job
    policy. A `switch` over `JobStatus` that must stay exhaustive needs a new arm.
  - `JobErrorHint` becomes a **discriminated union** on `kind`:
    `SafetyBlockHint` (`kind: "safety-block"` — the provider's own filter, the
    previous single shape, unchanged) `| PolicyBlockHint` (`kind: "policy-block"`,
    carrying `policyId`, a user-safe `reason` and `hookPoint: "request" | "result"`).
    Code that read `error_hint.class` without first narrowing on `kind` now needs
    the check. `JobErrorHint`, `SafetyBlockHint`, `PolicyBlockHint` and
    `CreditStatus` are exported by name for the first time — they were reachable
    from `Job` / `JobStatusResult` but not nameable, so narrowing or annotating
    against them was impossible.
  - New `JobHeldError` (`code: "job_held"`, `status: 0`, carries `jobId`).
    `nodes.runAndWait` / `nodes.runMany` throw it on the **first** `pending_review`
    tick instead of polling out `maxMs` (~15 min by default) and then reporting a
    `JobTimeoutError` that misdescribes what happened. It does **not** cancel the
    job — re-fetch with `jobs.get(jobId)` later, or surface "awaiting review" and
    poll `jobs.getStatus()` yourself. Do not re-run the request: a duplicate would
    be held too.
  - New `JobBlockedError` (`code: "job_blocked"`, `status: 422`), thrown by
    `throwFromResponse` when a job policy refuses a request before it runs — no
    job created, nothing reserved, nothing charged. Selected by `code`, so any
    other 422 stays a plain `NodaroError`. `message` is the policy's user-safe
    text; show it as-is.

  **`@nodaro/shared`**

  `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` both gain
  `jobAwaitingReview` — the editor's per-tick "this node's result is under
  review" flag. Transient, so a flip into review neither marks a passive tab
  dirty nor is captured by a node preset or the save payload.

  **`@nodaro/cli`**

  `--watch` stops on `pending_review`, prints
  `awaiting review (a human decision is pending; not a failure)` and exits **3**
  (documented beside 0 / 2 / 130 in `docs/cli.md`) instead of polling until the
  process is killed. As with `failed` and `cancelled`, `--json` prints the
  payload and returns rather than setting the exit code.

- 1031ce4: `client.jobs.delete(id)` — delete a job and its private media (`DELETE /v1/jobs/:id`)
- 2d082a0: `nodes.run("text-to-video", …)` / `runAndWait` are typed — `TextToVideoParams` (prompt-only video lane; frames stay on `generate-video`)

### Patch Changes

- a3ef2c8: `jobs.list()` — `ListJobsPage.data` documents what the endpoint has always been
  free to do and now regularly does: a page may hold fewer than `limit` rows —
  even none — and still carry a `next`. The server pages off the last row the
  database returned, then drops the inner jobs of component-node runs from that
  page, so a page whose rows were all component jobs comes back empty with a live
  cursor. Page on `next`, never on `data.length`. JSDoc only; no runtime or type
  change.
- Updated dependencies [2b5287e]
- Updated dependencies [1e0206c]
  - @nodaro/shared@2.21.1

## 1.27.0

### Minor Changes

- 14f930d: `Job` and `JobStatusResult` gain `error_hint?: JobErrorHint | null` — the worker's structured content-policy verdict (`{ kind: "safety-block", class: "copyright" | "likeness" | "safety", retried, suggestedProvider? }`), present on a job the worker classified as a final safety/content-policy block — and `credit_status?: "reserved" | "committed" | "refunded" | null`, the job's credit-reservation lifecycle derived server-side from `usage_logs.status`. Both are `null`/absent when not applicable; `credits` (the reserved amount) is unchanged.

### Patch Changes

- Updated dependencies [94d22ab]
- Updated dependencies [7ba3b9e]
- Updated dependencies [bb58724]
- Updated dependencies [14f930d]
- Updated dependencies [14f930d]
- Updated dependencies [5955108]
- Updated dependencies [bb58724]
- Updated dependencies [7810119]
- Updated dependencies [bb58724]
- Updated dependencies [bb58724]
- Updated dependencies [b47bd25]
  - @nodaro/shared@2.21.0
  - @nodaro/prompts@1.16.0

## 1.26.0

### Minor Changes

- 158b2e6: Organizations: usage reports (rollout-gated). `client.organizations.usage(orgId, query)` and `client.workspaces.usage(workspaceId, query)` return credits by workspace, member, model or day for an inclusive date range (`from`/`to`, IANA `tz`), with in-flight vs settled credits split out and the platform-absorbed overrun listed separately; `usageRows` pages the underlying runs; `usageCsv` returns the same report as CSV. The CLI gains `nodaro org usage` and `nodaro workspace usage` (`--csv`). `@nodaro/shared` adds the `UsageReport`, `UsageReportRow`, `UsageVarianceRow`, `UsageLogEntry`, `UsageQuery` wire types, the `USAGE_GROUP_BYS` list and the `audit_unavailable` error code.
- dfd4fed: `client.llm.structured(body)` / `client.llm.structuredJob(body)` — the forced-schema LLM call, typed, and its asynchronous twin (`POST /v1/llm/structured/jobs`: `{ jobId }` at once; optional `label`, and `videoUrl` + `videoAnalysis` to draft from a video's analysis). `client.jobs.list({ type, origin, limit, cursor })` — your jobs, filtered on `input_data.type` / `.origin`, cursor-paginated. `client.media.process(input)` — the free, synchronous cut/crop (`POST /v1/media/process`).

### Patch Changes

- 703d5ae: Add `resolveNormalizedImageGen` (and its `NormalizedImageGen` result type) to
  the public API. It snaps an image request's catalog-governed levers
  (`aspectRatio` / `resolution` / `quality`) to a combination the model actually
  accepts via `normalizeModelInput`, applied against the post-T2I→I2I-swap model
  id, and computes the credit identifier from the **snapped** values.

  `adjustments` is the disclosure contract: one entry per lever that changed,
  each carrying `field`, `from`, `to` and a human-readable `reason`. `to` is
  `undefined` when the lever was dropped because the model has no such setting.
  The array is empty when the caller's values were already valid, and unknown
  model ids pass through untouched.

  `resolveImageGenCreditIdentifier` keeps its exact signature and return type and
  now delegates to the new primitive, so the credit identifier is identical for
  every already-valid input. Because both image routes compute the identifier
  twice — the `creditGuard` CHECK and the `reserveCreditsForJob` DEBIT — and a
  commit never collects an upward delta, putting the snap inside the primitive
  keeps those two sites and the workflow orchestrator in agreement by
  construction instead of by convention.

  Also adds `IMAGE_ASPECT_RATIO_VALUES` (and its `ImageAspectRatio` element type)
  — the ONE image aspect-ratio vocabulary the `/v1/generate-image`,
  `/v1/image-to-image` and `/v1/edit-image` Zod enums are now built from, instead
  of three literal lists that drifted. It is the union of every ratio any
  `kind: "image"` catalog entry declares, so a ratio the picker offers can no
  longer 400 at the route (that gap shipped twice — Wan 2.7's `8:1`/`1:8` and
  Nano Banana 2 Lite's `4:1`/`1:4`), and a superset test fails the build if a new
  model declares a ratio the tuple is missing. It bounds the VOCABULARY only; the
  per-model gate stays the catalog snap, which corrects and discloses rather than
  rejects.

  Widens `MODEL_PARAM_NODE_TYPES` — the node-type gate `normalizeNodeModelParams`
  reads at the workflow-JSON write boundary — to cover `modify-image` and
  `edit-image` alongside `generate-image` and `image-to-image`. A node written
  straight into workflow JSON by an agent, an import or a template never meets
  the config panel's provider-aware dropdown or its stale-value effect, so those
  two types carried the same un-healable invalid pairs the other two used to.
  `edit-image`'s `targetResolution` is an upscale target, a field the normalizer
  never reads, so its price is untouched by the widening.

  The image node routes (`generate-image`, `image-to-image`, `edit-image`) now
  return an optional `adjustments[]` alongside `jobId` when a parameter was
  corrected; `RunNodeResult` types it as `RunNodeAdjustment[]`.

- Updated dependencies [1e9e962]
- Updated dependencies [5a67501]
- Updated dependencies [158b2e6]
- Updated dependencies [c6be4ac]
- Updated dependencies [4c5dedb]
- Updated dependencies [703d5ae]
  - @nodaro/shared@2.20.0
  - @nodaro/prompts@1.15.0

## 1.25.0

### Minor Changes

- 3979aa4: Workflow export/import now carries the `@`-chips' entities. `collectAssetIds` harvests the entity ids bound in `ConnectedReference` chips (`generatedResults[].references[]`, `beats[].references[]`, anywhere else a `references` array sits in node data — and in the workflow's freeform `settings`, where an app can keep its own index of the same work), not only the four entity-node `*DbId` fields — so a graph that binds its entities through chips alone exports its characters, objects, creatures and locations instead of none of them, and imports with every chip, in the graph and in `settings` alike, re-pointed at the rows created under the importer.

  `WorkflowImportReport` gains two optional fields: `assetIdMap` (bundled entity id → the row created for it, for chips a client holds outside the graph; present whenever the bundle carried `assets`, `{}` when nothing was created) and `assetsSkipped` (`{ kind, id, name, reason }[]` — entities storage quota left uncreated; the workflow still lands). A bundled entity's images are now copied into the importer's own storage even when they already sit on the same instance, because they are the exporter's bytes; the export's `portability.unreachableMedia` covers them too. The per-import copy cap applies per HALF — the graph's media and the bundled entities' each get the full budget, so neither can starve the other.

- a6bc7bd: Dubbing full surface: video in -> dubbed VIDEO out (+ the dubbed audio track), `sourceUrl` for public links ElevenLabs fetches itself, start/end dub windows, `numSpeakers` 0=auto, resolution/profanity/accent/watermark options, and per-minute pricing of the dubbed span (max 30 minutes). `voices.dub()` accepts the new source object and options; dubbing joins the shared dual-mode producer set.
- 220ec75: Voice Changer Pro: per-voice `engine` — `"sts"` (default recast) or `"v3"` (Re-speak: the performance is regenerated from the transcript with eleven_v3, `[audio tags]` supported). Analyze results now carry per-segment transcript `text` (the paid input for a v3 speaker, editable before conversion). Requires a platform running cloud-plugins >= 0.216.0; on older platforms the fields are accepted-and-ignored.

### Patch Changes

- Updated dependencies [9193ea3]
- Updated dependencies [3979aa4]
- Updated dependencies [a6bc7bd]
- Updated dependencies [7abf3ed]
- Updated dependencies [d1b83cd]
- Updated dependencies [fc51a97]
- Updated dependencies [2f48344]
- Updated dependencies [c3fa6a4]
- Updated dependencies [d10d8b8]
  - @nodaro/shared@2.17.0
  - @nodaro/prompts@1.12.0

## 1.24.0

### Minor Changes

- a136e52: ElevenLabs v3 dialogue goes direct: the v3 TTS per-request cap rises to 5,000 characters (dialogue: 5,000 total across lines, at most 10 unique voices), the model catalog gains a dedicated `dialogue` mode, the SDK gains `voices.textToDialogue()` (multi-speaker script -> one audio file; any voice including clones, `[audio tags]`, seed + text normalization), and the CLI gains `nodaro voice dialogue --line "Voice: text"`.

### Patch Changes

- Updated dependencies [d746992]
- Updated dependencies [988ba38]
- Updated dependencies [a136e52]
- Updated dependencies [e40d384]
- Updated dependencies [df7adc4]
  - @nodaro/prompts@1.11.0
  - @nodaro/shared@2.16.0

## 1.23.0

### Minor Changes

- 9963ec5: Prompt pre & post text: `promptPrefix` / `promptSuffix` node-data fields on every AI prompt node (`PromptAffixFields`, `applyPromptAffixes`, `nodeSupportsPromptAffixes`); `apps.run(slug, inputs, { inputOverrides })`; `nodaro apps run --override nodeId.field=value`.

### Patch Changes

- Updated dependencies [db47f72]
- Updated dependencies [68d0464]
- Updated dependencies [9963ec5]
- Updated dependencies [a305fd5]
- Updated dependencies [b08b3dc]
  - @nodaro/prompts@1.9.0
  - @nodaro/shared@2.13.0

## 1.22.0

### Minor Changes

- 0ac4f4c: Image collage storyboard badges can be placed in either top corner — default is now **top-left**.

  `@nodaro/sdk`: `media.imageCollage(input)` accepts `badgePosition?: "top-left" | "top-right"`. The number/label badges default to the image's top-left corner (the storyboard convention — the shot number leads the frame in reading order); `"top-right"` keeps them clear of a subject composed left-of-centre. Existing callers that relied on the previous top-right placement should pass `badgePosition: "top-right"` explicitly.

  `@nodaro/cli`: `nodaro media collage` gains `--badge-position <top-left|top-right>` (default `top-left`); any other value is a hard error.

## 1.21.0

### Minor Changes

- 06805b8: Image collage gains storyboard badges — optional per-image sequence numbers and captions.

  `@nodaro/sdk`: `media.imageCollage(input)` accepts two new optional fields. `numbered` (boolean) stamps a 1-based sequence badge at each image's top-right, in `imageUrls` order — storyboard mode. `imageLabels` (`Array<string | null>`, index-aligned with `imageUrls`; `null`/`""`/omitted = no caption for that image) captions images after the number, rendered as `3 · Close-up`. Both are optional and default off; badges are an overlay only and never change the layout, the output size, or the credit cost.

  `@nodaro/cli`: `nodaro media collage` gains `--numbered` (stamp the sequence badges) and a repeatable `--label <text>` flag, index-aligned with the image arguments in order (pass `""` to skip one image). More `--label` values than images, or any label over 80 characters, is a hard error.

### Patch Changes

- Updated dependencies [ded5ac2]
- Updated dependencies [8802a1e]
  - @nodaro/shared@2.12.2

## 1.20.0

### Minor Changes

- ca8594e: Add `client.catalogs.list()` + `GET /v1/catalogs` — the tag-free, pack-composed catalog projection. Reflects the deployment's registered vendored packs so thin clients rendering their own pickers honor a deployment's curation.
- 74d5f37: `objects.list()`, `creatures.list()` and `locations.list()` (and their `listArchived` variants) now accept optional `limit` (cap 500) and `cursor` parameters and return `nextCursor`, mirroring `characters.list()`. Pagination is opt-in: omitting `limit` returns the full legacy listing with no `nextCursor`, exactly as before. Loop until `nextCursor` is `null` to read a library of any size.
- 5569422: Workflow sharing reaches the SDK and CLI.

  `@nodaro/sdk`: `client.workflows` gains `setVisibility(id, visibility)`, `move(id, { projectId })`, `sharedWithMe()`, and a nested `collaborators` resource — `list` / `add` / `update` / `remove` over `/v1/workflows/:id/collaborators`. The active workspace already travels on every request (`withWorkspace()`), so `list` / `get` / `run` follow it unchanged. No new `@nodaro/shared` types — `WorkflowVisibility` and `CollaboratorRole` were already exported.

  `@nodaro/cli`: `nodaro workflows share`, `move`, `shared-with-me`, and a `collaborators` subcommand group (`list` / `add` / `update` / `remove`). The global `--workspace <id>` flag already scopes `list` / `create` / `run`. A collaborator is added by user id or by any email address.

- 1096ad2: Compact professional `term` on every picker-catalog entry.

  `@nodaro/prompts`: each catalog entry can now carry a short `term` beside its long `promptHint` — the two-to-four word phrase a professional would actually write in a prompt ("whip pan left", "hard cut", "medium close-up"). `label` stays what users see, `promptHint` is what models read in verbose hint mode, `term` is what they read in compact hint mode. New `term.ts` (`deriveTerm` / `isSuspiciousDerivedTerm` / `resolveTerm` / `TERM_MAX_CHARS`) plus a `get<Name>Term(id)` getter alongside every `get<Name>PromptHint(id)`, and roughly 1,370 explicit terms authored where the lowercased label is not the trade term. A guard test walks every registered catalog and fails for a suspicious label with no authored term, for a term over the length or word cap, and for two ids in one catalog that would inject the same fragment — so the convention is enforced rather than documented. `PickerOption.term` is always present and already resolved (`""` for a no-op "auto"/"none" entry that injects nothing) — including on options added by a catalog pack, which are resolved at composition so a pack built against an older `@nodaro/prompts` still injects in compact mode. Consumers render `label` and inject `term`, never deriving one from the other.

  Where a catalog's grammar carries its meaning, the term keeps that grammar rather than leaving a consumer to re-add it: Material terms read `"made of polished gold"` (not `"polished gold"`, which would only name a material present in the scene) and Held Prop terms keep the held-in-hand verb (`"cradling a cat"`). Mood terms name the subject's expression, matching the register of their hints.

  Selecting a register: `PickerHintMode` (`"full" | "compact"`) is exported from `term.ts`, the `build*Hints` family (`buildFramingHints`, `buildPersonHints`, `buildStylingHints`, `buildLightingHints`, …) takes an optional trailing `mode: PickerHintMode = "full"` so existing calls are unchanged, and `getParameterPromptHint` reads `data.hintMode` off the node — absent or unrecognized means `"full"`. A compact Camera Motion / Transition node propagates the mode into the pickers wired to its `startState` / `endState` handles; a wired picker that declares its own `hintMode` wins over what it inherits.

  Pack authors are NOT required to supply it: `registerCatalogPack` accepts term-less options/dimensions/catalogs (`PickerOptionInput` / `PickerDimensionInput` / `PickerCatalogInput`) and resolves `term` at composition, so an existing vendored pack keeps compiling.

  `@nodaro/shared`: `ProjectedCatalogOption` gains `term?: string` — the `GET /v1/catalogs` wire shape carries it at **both** detail levels, so a thin client rendering its own pickers gets the injectable term without a second `detail=full` fetch. The four object-entity catalogs (animals / vehicles / weapons / furniture) gain the same optional `term?` field, authored only where the label is a UI compound ("Airship / Dirigible" → `airship`, "Plasma Sword / Lightsaber" → `plasma sword`); everywhere else the label _is_ the professional term and `@nodaro/prompts` derives it the same way it derives every other catalog's (lowercased, parentheticals stripped).

  `@nodaro/sdk`: `PickerOption` and `ProjectedCatalogOption` mirror the new field, so `client.pickerCatalogs.get()` and `client.catalogs.list()` are typed for it at both detail levels.

  `@nodaro/cli`: `nodaro catalog` snapshots now record an entry's `term`, and `diff-upstream`'s three-way merge counts a term-only upstream edit as a real content change — previously an upstream entry whose only edit was its `term` never reached a vendored pack's merge plan. That behaviour change is what makes this a minor rather than a patch. `nodaro pickers get` also documents `term` on its default (compact) detail level.

### Patch Changes

- Updated dependencies [18766f4]
- Updated dependencies [ca8594e]
- Updated dependencies [d7c78e5]
- Updated dependencies [5947e21]
- Updated dependencies [83c38a7]
- Updated dependencies [584d953]
- Updated dependencies [d0b73c6]
- Updated dependencies [1096ad2]
- Updated dependencies [1aacfca]
- Updated dependencies [646062e]
  - @nodaro/shared@2.11.0
  - @nodaro/prompts@1.8.0

## 1.19.0

### Minor Changes

- cdef4ed: Organizations reach the SDK.

  `@nodaro/shared` gains the RESPONSE half of the organization wire contract — `OrganizationView`, `OrgMemberView`, `WorkspaceView`, `WorkspaceMemberView`, `InvitationView`, `InvitationDelivery`, `InvitationPreview`, `JoinCodeView`, `OrgAuditEntry`, `OrgPage<T>`, and the `OrganizationSummary` / `WorkspaceSummary` / `MeOrganizations` shapes `GET /v1/me` carries. Contract only: no resolution logic, no access rules, no vocabulary.

  `@nodaro/sdk` gains `client.organizations` and `client.workspaces` covering organizations, members, workspaces, invitations, join codes and the audit log, plus `createClient({ workspaceId })` and `client.withWorkspace(id)` — which returns a NEW client rather than mutating a shared one, so two concurrent operations cannot race over which workspace they are in. `client.me()` is now typed to carry the organizations block, keeping its three states distinct: the fields absent (this instance has no organizations), present and empty (you belong to none), and `organizationsUnavailable` (the lookup failed — keep the selection you had).

  The workspace header decides SCOPE, never ACCESS: it selects which workspace a list reads from and where a create lands, and cannot widen access or move a charge.

### Patch Changes

- Updated dependencies [8c4110e]
- Updated dependencies [0134594]
- Updated dependencies [cdef4ed]
- Updated dependencies [62bb3dd]
- Updated dependencies [f14fa42]
  - @nodaro/shared@2.10.0

## 1.18.0

### Minor Changes

- 8f8099c: Expose revisioned Recast audio manifests plus typed quote and Apply methods for Music replacement and downloadable mix changes.
- b49a7ff: Slideshow: `client.media.slideshow({ imageUrls, audioUrl?, imageDurations?, ... })` and `nodaro media slideshow` — 2–100 images + one optional audio track → MP4 via `POST /v1/slideshow`, locally rendered (FFmpeg), zero credits. Audio-anchored timing (equal split / pinned rows with disclosed proportional scaling); silent output without audio. Shared adds `PICKER_TO_COMBINE_TRANSITION` + `resolveSlideshowTransition` (transition-picker → xfade vocabulary mapping).
- b49a7ff: Still to Video: `client.media.stillToVideo({ imageUrl, audioUrl, motion?, intensity?, resolution?, aspectRatio?, fps?, fit?, padColor? })` and `nodaro media still-to-video` — one still image + one audio track → MP4 via `POST /v1/still-to-video`, locally rendered (FFmpeg), zero credits. The output duration is the audio's duration (no duration field); optional motion presets (zoom / pan / ken-burns) with intensity 1–10.
- 9df6f33: Workflow bundles now carry a `portability` note when they reference media another instance cannot fetch (a private host's own storage), and `workflows.import()` returns an `importReport` describing which media was copied onto the importing instance, which was unreachable, and which was skipped.

### Patch Changes

- Updated dependencies [1606089]
- Updated dependencies [ff52285]
- Updated dependencies [d964b4d]
- Updated dependencies [d1ad395]
- Updated dependencies [c7fde04]
- Updated dependencies [4282945]
- Updated dependencies [776e7f5]
- Updated dependencies [b49a7ff]
- Updated dependencies [6b8cfab]
- Updated dependencies [3488681]
- Updated dependencies [823b629]
- Updated dependencies [9df6f33]
  - @nodaro/prompts@1.7.3
  - @nodaro/shared@2.9.0

## 1.17.0

### Minor Changes

- 6fe2aae: Surface-parity catch-up — every recent platform feature reachable through the SDK:

  - New `client.shots` resource — Cine share → remix records: `create` / `get` / `update` / `delete` over `/v1/shots` (unguessable capability ids, private-by-default visibility, signed-URL rejection documented on the types).
  - New `client.recast` resource — the authored-script lane (`authoringSkill()`, `validateScript()`, `importScript()` with its required rights attestation) and the run lane (`estimate` / `create` / `get` / `start` / `resolveGate`, including the `clientCapabilities` gate opt-in such as `["sheet-gate"]`). Cloud edition only.
  - `NodeDescriptor` catches up with what `GET /v1/nodes` actually serves: new optional `maxDurationSec`, `sparseProviders`, `providerResolutions`, `providerResolutionWire`, and `soundtrack` fields.

### Patch Changes

- 8221886: **@nodaro/shared**

  - `resolveEffectiveSourceType` now also remaps aggregate lane handles: a wire leaving `collect` / `group` on `out-image` / `out-video` / `out-audio` / `out-text` resolves to the plain producer of that lane's type (`upload-image` / `upload-video` / `upload-audio` / `list`), so lane pips connect to typed inputs exactly like the equivalent upload node. New export `AGGREGATE_LANE_SOURCE_TYPES`.
  - New `computeAggregateLanes(nodeId, wiredTypes, buckets, edges)` in the group-aggregation module — the lane set an aggregate node exposes (wired-input types ∪ bucket contents ∪ lanes referenced by outgoing edges).
  - Reduce strategy registry ("Choose Best"): labels/descriptions rewritten in plain language (`AI picks the best`, `Join into one text`, `First that has content`, `Count them`, `Most common answer`, `Merge JSON objects`); the `pick-best-llm` config schema gains optional `llmModel` (the judge model id from the LLM registry).
  - New `LlmFeature` `"pick-best-llm"` with an entry in `LLM_FEATURE_DEFAULTS`. Its credit identifiers tier by the judge model like every other LLM feature (`reduce:pick-best-llm[:economy|:premium]`).

  **@nodaro/sdk**

  - `client.reduce` docs: `pick-best-llm` accepts `strategyConfig.llmModel` (judge model; omitted = default; its tier sets the credit price).

- f86c20f: **@nodaro/sdk**

  - `ModelSummary.pricing` is now optional — `GET /v1/models` (and the MCP `list_models` twin) omit per-variant credit pricing on editions without a credit system (community/business), the same principle `/v1/nodes` applies to `creditCost`. JSDoc on `NodeDescriptor.creditCost` and on `workflows.delete()` / `developerApps.delete()` now states the edition behavior and the `NotFoundError` thrown when the id doesn't exist or isn't yours.

  **@nodaro/cli**

  - `nodaro models list` renders `-` in the credits column for models served without pricing (creditless editions) instead of crashing on the missing field.

- Updated dependencies [8221886]
- Updated dependencies [3792fbb]
- Updated dependencies [d36034c]
  - @nodaro/shared@2.6.0
  - @nodaro/prompts@1.7.1

## 1.16.0

### Minor Changes

- bbea01b: `UserBalance` gains `effectiveTier` — the derived entitlement tier ("payg" for pay-as-you-go users: no subscription, purchased credits, full model access). `tier` keeps the stored billing tier for back-compat.

### Patch Changes

- Updated dependencies [bbea01b]
  - @nodaro/shared@2.4.0

## 1.15.0

### Minor Changes

- 8c09cd5: `client.models.list({ kind?, mode?, family?, featuredOnly? })` — the new public
  `GET /v1/models` endpoint (REST twin of the MCP `list_models` tool): model
  capability sheets, per-variant credit pricing, `promptTips`, and the
  `doctrineCovered` truth flag for per-model optimizer badges.
- a066015: `client.pickerCatalogs.analyzeText({ text, targetPickers?, ... })` — the new
  `POST /v1/text-to-picker` endpoint: fill picker selections from a free-text
  scene description (same `pickerJson` + `gaps` shape as describe-to-picker;
  omit `targetPickers` to analyze against every catalog).

### Patch Changes

- Updated dependencies [8c09cd5]
- Updated dependencies [34b3b31]
- Updated dependencies [2554aea]
- Updated dependencies [a066015]
  - @nodaro/prompts@1.7.0
  - @nodaro/shared@2.2.1

## 1.14.0

### Minor Changes

- 0043047: `characters.list()` is now cursor-paginated. `ListCharactersParams` accepts an opaque `cursor`, and the result adds `nextCursor` (`string | null`) alongside `characters` — page until it is `null`.

  Previously the call returned at most `limit` rows (default 100) with no way to reach the rest, so a user with more characters than the limit could not see them at all. Existing callers reading `.characters` keep working unchanged, but a single call was never "all characters" and now says so: the new `ListCharactersResult` type is exported.

## 1.13.1

### Patch Changes

- Updated dependencies [c6487c9]
- Updated dependencies [fec478a]
  - @nodaro/shared@2.0.0

## 1.13.0

### Minor Changes

- 1cd6bc1: feat: `Job.source` / `Job.source_detail` — job provenance (which kind of caller created the job: `internal | mcp | app | cli | sdk | extension | web | api` + a narrowing detail) is now exposed on owner-facing job reads, so library views can label and filter media by origin. Browser extensions are recognized as their own source kind (extension-scheme `Origin`, optionally refined by an `X-Nodaro-Client: extension/<name>` label).
- 44b4556: feat: `LibraryAsset.source` / `sourceDetail` + a `source` filter on `client.library.list()` — media can now be labeled and filtered by the surface that produced it (browser extension, studio, CLI, MCP, …) without hydrating each item's job.
- 26c067e: feat: `UserIdentity.isAdmin` on `client.me()` (descriptive only — server-side `requireAdmin` stays the enforcement), plus public marketplace resources: `client.templates.{browse,get,clone}` and `client.tutorials.list()`. Admin/creator template surfaces stay deliberately outside the public SDK.

## 1.12.0

### Minor Changes

- 6cf8fc5: Identify the calling client to the backend, so job origin is recordable.

  Both packages now send an `X-Nodaro-Client` header — `sdk/<version>` and
  `cli/<version>` respectively — which the backend stores as the job's origin.
  Until now an operator looking at a job could not tell a CLI run from an SDK
  integration from a raw REST call: all three looked identical on the server.

  `createClient` gains a `clientLabel` option for anyone building another wrapper
  around the SDK; the CLI uses it to avoid reporting itself as plain SDK traffic.
  Both versions are injected at build time from `package.json`, so the reported
  version cannot drift from the released one.

  The header is sent only where it adds information: in a browser the `Origin`
  header already identifies the app and the backend prefers it, so the default
  label is suppressed there. That also avoids making browser apps depend on the
  header being present in the server's CORS `Access-Control-Allow-Headers` — a
  lagging or self-hosted backend would otherwise fail the preflight and break
  every call from the page.

  No behaviour changes for existing callers, and older versions keep working —
  they are simply recorded as generic API calls.

### Patch Changes

- 46e2def: Don't send `X-Nodaro-Client` from a browser, and let `Origin` identify the app.

  The header was introduced (unreleased) so the backend could tell CLI and
  server-side SDK traffic apart. In a browser it is both redundant and risky:

  - Redundant — the browser already sends `Origin`, which names the actual product
    (`studio.nodaro.ai`) rather than the library that made the call. The backend
    now prefers `Origin`, so a browser-sent header is discarded on arrival.
  - Risky — `X-Nodaro-Client` is not a CORS-safelisted request header, so sending
    it from a page requires an exact match in the server's
    `Access-Control-Allow-Headers`. Against a backend that predates that entry the
    PREFLIGHT fails, breaking every API call from the app rather than just its
    provenance. Self-hosted and lagging deployments make that a real risk.

  The default label is therefore suppressed in browsers. An explicit `clientLabel`
  is always sent — naming yourself is a deliberate act — which is how `@nodaro/cli`
  stays distinguishable.

  No action needed by browser apps: they are identified by `Origin`, which they
  already send.

- Updated dependencies [320ea3c]
- Updated dependencies [320ea3c]
  - @nodaro/shared@1.24.0

## 1.11.0

### Minor Changes

- cb52000: Expose LLM Advanced mode on every programmatic surface, and single-source the
  route defaults it seeds from.

  Advanced mode pins an LLM call to the vendor's own API — the only lane where
  `temperature`, `maxTokens` and the full reasoning-effort range actually take
  effect — and bills one credit tier up. It shipped on the canvas and the REST
  routes, but the SDK, CLI and MCP tools had no way to send it, so anything built
  on top of Nodaro was stuck on the aggregator lane with no signal that the
  sampling knobs it was passing were being ignored.

  - `@nodaro/shared` — new `LLM_ROUTE_DEFAULTS` / `llmRouteDefaults(feature)`: the
    per-feature `temperature` / `maxTokens` / `structuredOutput` each LLM route
    runs with. Previously these lived as literals inside ten separate routes while
    the config panel displayed a hardcoded 0.7/2048, so a node showed one number
    and ran another — and a single arrow-key press committed the wrong one.
  - `@nodaro/sdk` — `promptHelper.*` accepts `advancedMode` / `temperature` /
    `maxTokens`.
  - `@nodaro/cli` — `--advanced`, `--temperature`, `--max-tokens` on the prompt
    subcommands.

### Patch Changes

- Updated dependencies [cb52000]
- Updated dependencies [56d91a3]
  - @nodaro/shared@1.23.0

## 1.10.0

### Minor Changes

- e0964c1: Workflow optimistic concurrency, first-class in the SDK: `UpdateWorkflowInput` gains `expectedUpdatedAt` / `expectedVersion`, and a stale write now throws the new `WorkflowConflictError` (409 `workflow_conflict`) carrying `currentUpdatedAt`, `currentVersion`, and `currentRecord` — the full current workflow returned by the server on conflict, so callers merge-and-retry without a follow-up GET instead of last-writer-wins clobbering concurrent tabs.

### Patch Changes

- Updated dependencies [9e92137]
- Updated dependencies [4938964]
  - @nodaro/shared@1.19.0

## 1.9.0

### Minor Changes

- 1b9b784: Add `client.media.imageCollage()` — composite 2–30 images into one 2K/4K collage via `POST /v1/image-collage`, including the new per-image `imageSizes` relative size hints (`0` auto / `1` big / `2` medium / `3` small, index-aligned with `imageUrls`; smart layout only).

### Patch Changes

- Updated dependencies [72858e1]
- Updated dependencies [ee8061e]
  - @nodaro/prompts@1.5.0
  - @nodaro/shared@1.16.0

## 1.8.0

### Minor Changes

- 7370b4d: Generate Video Pro run control — `client.videoPro.stop(jobId)` (graceful stop: keep + deliver the completed segments as the final video, refund the untouched remainder; the in-flight segment is billed) and `client.videoPro.continueRun(jobId, { fromSegment? })` (a NEW job that reuses the delivered segments and regenerates from `fromSegment` on, billed only for the regenerated part; works on stopped, failed, and completed runs). CLI: `nodaro video-pro stop <jobId>` and `nodaro video-pro continue <jobId> [--from-segment N] [--watch]`.

### Patch Changes

- Updated dependencies [606997d]
- Updated dependencies [2f32c1b]
- Updated dependencies [89bee09]
- Updated dependencies [0dedf9b]
- Updated dependencies [774a2d1]
  - @nodaro/shared@1.14.0
  - @nodaro/prompts@1.4.0

## 1.7.1

### Patch Changes

- 2087527: Content-rejection hardening from the first app_reports batch: the `feature-midriff-visible` / `feature-navel-visible` prompt hints move to garment language (no "bare stomach" anatomy emphasis), `buildPersonHints` folds the pair into ONE neutral clause when both are picked, and `buildStylingHints` skips `makeup-bold-lips` when the shared value map already carries the person catalog's `lip-state-bold-red` (single-map consumers were doubling the lipstick clause). SDK: `GenerateCharacterInput` and `GenerateAssetInput` gain optional `origin` — client-app attribution for the platform's diagnostic reports.
- Updated dependencies [2087527]
  - @nodaro/prompts@1.3.1

## 1.7.0

### Minor Changes

- 87e7d64: New `@nodaro/sdk/supabase` subpath export: `createSharedSupabaseClient` — a browser Supabase client that stores the session in cookies (optionally scoped to a parent domain such as `.nodaro.ai`) instead of localStorage, enabling shared login across sibling-subdomain apps. Includes one-time adoption of an existing localStorage session. `@supabase/ssr` + `@supabase/supabase-js` are optional peer dependencies used only by this subpath.

### Patch Changes

- Updated dependencies [dca72ad]
- Updated dependencies [02cc802]
  - @nodaro/shared@1.13.0
  - @nodaro/prompts@1.2.1

## 1.6.0

### Minor Changes

- 8c019ad: `client.media.downloadVideoProgress(downloadId)` — stream a `downloadVideo` import's live progress (server-sent events) as an async iterable of `{ phase, percent, videoUrl?, thumbnailUrl?, error? }` events, ending after `completed`/`failed`. New exported `DownloadVideoProgress` type; `AudioFxPreset` is now re-exported from the package root (it types `voiceFx.preset` / `applyFx.preset`).

## 1.5.0

### Minor Changes

- 6d3c4c7: Voice adjacent ops on `client.voices`, bringing the SDK to parity with the MCP surface: adds `design()` (`POST /v1/voice-design`), `remix()` (`POST /v1/voice-remix`), `dub()` (`POST /v1/dubbing`), and `createCloneFromFile()` (`POST /v1/voice-clones`, multipart — the file counterpart to `createClone` from a URL). Also fills a param gap on the single-voice `change()`: `model`, `useSpeakerBoost`, and `seed` are now accepted (the backend already supported them). New exported types: `VoiceDesignInput`, `VoiceRemixInput`, `DubbingInput`. README `client.voices` summary corrected to reflect the full surface.
- 66dc3d5: Two new SDK namespaces for the media/audio building blocks a Voice Changer Pro flow composes. `client.media`: `downloadVideo` (social-video import, with range/section fetch), `saveToStorage` (copy a URL into storage), `trimVideo`, `trimAudio`, and `videoMetadata` (probe duration/dimensions without downloading). `client.audio`: `separate` (Demucs stems), `isolate` (denoise/voice-isolate), `applyFx` (reverb/echo/telephone/megaphone), `mix` (layer tracks), `adjustVolume`, and `combine` (concatenate segments). Each generation op returns a job id to poll; `videoMetadata` is a direct read. New exported `VideoMetadata` type.

## 1.4.0

### Minor Changes

- ad8606e: Voice Changer Pro interactive flow on `client.voices`: adds `analyze()` (detect speakers without recasting — `POST /v1/voice-changer-pro/analyze`), extends `recast()` with `output: "video" | "stems"` and `analysis` (pass a prior analyze result to skip re-detection), and adds `exportMix()` (render a mixed set of stems into the final video — `POST /v1/voice-changer-pro/export`). New exported types: `VcpAnalyzeInput`, `VcpAnalysis`, `VcpAnalysisSpeaker`, `VcpExportInput`, `VcpExportTrack`. Together these let any SDK consumer build a full VCP editor (detect → pick a voice per speaker → mix tracks → export), not just the one-shot recast.

## 1.3.0

### Minor Changes

- 774aa2d: Add reasoning-effort control and 6 new KIE LLM models (gpt-5.6-luna/terra/sol, gpt-5.5, claude-sonnet-5, claude-opus-4.8) end-to-end.

  - `@nodaro/shared`: new `LLM_REASONING_EFFORTS` (`none`/`low`/`medium`/`high`/`xhigh`/`max`) + `LlmReasoningEffort` type, `EFFORT_TIER_BUMP` set, and `effectiveReasoningEffort()` helper (clamps a requested effort down to the highest level the target model actually supports). `LLM_MODELS` gains 6 new entries plus per-model `reasoningEfforts`, `supportsTemperature`, and `preferKie` capability fields. `buildLlmCreditIdentifier()` / `resolveLlmCreditId()` take an optional `reasoningEffort` third argument — `xhigh`/`max` (after clamping) bill one credit tier up (economy→standard, standard→premium, premium stays premium); `high` is the Claude-family server default and never bumps.
  - `@nodaro/sdk`: prompt-helper wizard resources' `CommonInput` gains an optional `reasoningEffort` field, forwarded automatically by the existing request-builder spread.
  - `@nodaro/cli`: `nodaro prompt` wizard subcommands gain a `--reasoning-effort <level>` flag (model-dependent; accepts `none|low|medium|high|xhigh|max`).

  `grok-4.5` was evaluated but deferred — its KIE chat endpoint is not yet live, so no registry entry, rate row, or docs were added for it in this release.

### Patch Changes

- Updated dependencies [774aa2d]
  - @nodaro/shared@1.9.0

## 1.2.0

### Minor Changes

- de3f995: Voice Changer Pro: `VoiceChangerProInput.orderedVoices` now accepts `null` entries (keep-slots). A `null` at position i means "keep speaker i's original voice" instead of recasting it. Additive — existing non-null callers are unaffected.

## 1.1.2

### Patch Changes

- 50e2721: Documentation-only: voice changer pro JSDoc now describes behavior without implementation internals.
- Updated dependencies [910fd2d]
  - @nodaro/shared@1.5.0

## 1.1.1

### Patch Changes

- 8661d4a: Registry restore after the license-split wipe: all pre-split packages were removed from npm (their Apache grants covered prompt craft that now lives in FSL-licensed `@nodaro/prompts`). npm permanently burns unpublished version numbers, so every package takes a patch bump. No code changes.
- Updated dependencies [8661d4a]
  - @nodaro/shared@1.4.1
  - @nodaro/prompts@1.0.1

## 1.1.0

### Minor Changes

- cd33c25: License split: creative/prompt modules (person + picker catalogs with hints, identity-lock, entity prompt builders, brand presets, prompt/reference assembly) moved from Apache-licensed `@nodaro/shared` into the new **`@nodaro/prompts`** package (FSL-1.1-Apache-2.0 — free for any non-competing use, Apache after two years per version). `@nodaro/shared` keeps the structural public contract (types, wire enums, model catalog, new `entity-asset-types` vocabulary, hint-graph types). `@nodaro/sdk` now depends on `@nodaro/prompts` and keeps its full API — `buildPersonHints`, `buildPersonSeedPrompt`, and the `PEOPLE` catalog re-exports are unchanged for consumers. Shipped as minors while the packages have no external consumers (registry copies of prior versions are being replaced).

### Patch Changes

- Updated dependencies [cd33c25]
  - @nodaro/shared@1.4.0

## 1.0.3

### Patch Changes

- 37f1805: No functional changes. Republish so the npm provenance attestations reference the repository's current (post-history-rewrite) source commits — earlier versions' attested commit links point at rewritten-away SHAs.
- Updated dependencies [37f1805]
  - @nodaro/shared@1.2.1

## 1.0.2

### Patch Changes

- 6bcdb96: README overhaul for agent-first onboarding: "LLM quick start" moved directly after the server quick start and split into a **universal primer** (reusable in any project; also published raw as `sdk-agent-primer.txt` with `curl | pbcopy` one-liners) and a separate **example project brief** ("animated postcard" — image shown immediately, live % progress via `onProgress`, cancel via `AbortSignal`). The primer names recommended models (`nano-banana-2`, `seedance-2-fast` @ 4s — the platform default) and links full model lists + runtime discovery. New "Connect via MCP" section with per-client connect badges, the Claude Code one-liner, and the MCP-delivered Skills (Film Director / Video Director). Credential cells now deep-link `app.nodaro.ai/settings/api` and `/settings/developer-apps`.
- ccc07e7: README agent primer: published as a raw copyable file (`sdk-agent-primer.txt` on the docs site) with `curl | pbcopy` one-liners, and extended with UX rules for generation apps — show intermediate results while later steps run, drive a live progress bar via `runAndWait`'s `onProgress` (or `jobs.getStatus`), and wire an `AbortSignal` for cancel.
- Updated dependencies [6bcdb96]
  - @nodaro/shared@1.2.0

## 1.0.1

### Patch Changes

- efba386: README: add a "Getting credentials" guide (personal API token vs OAuth app vs self-hosted Supabase mode — and which to use when), a "Run AI nodes directly" quick start showing `nodes.runAndWait`, the full 22-resource table, live docs links, and a "Building with an LLM" section with a paste-into-your-agent primer (auth, core pattern, a complete animated-postcard example, credit/error rules, llms.txt pointer). The hosted base URL in examples is now app.nodaro.ai.

## 1.0.0

### Major Changes

- a33d6ab: Remove the `popularIds` field from `presets.listFactory()` / `GET /v1/node-presets/factory`. The static "Popular" preset band has been removed in favor of a user-driven Favorites feature; `popularIds` is no longer returned.

### Minor Changes

- ca65d28: Add typed support for the new `assemble-narrated-video` node: `AssembleNarratedVideoParams` with typed `client.nodes.run`/`runAndWait` overloads in `@nodaro/sdk`, and the `assembleNarratedVideoCredits` credit estimator (`3 + ceil(blocks/6)`) exported from `@nodaro/shared`.
- 5585889: Admins can now share/unshare community listings via the SDK + CLI. `@nodaro/sdk`: `community.publish()`, `community.unpublish()`, `community.sharedListing()`. `@nodaro/cli`: `community publish/unpublish/shared-status`. (All require an admin token; publishing requires owning the source entity and, for characters, a likeness attestation.)
- 3e14899: Add the `community` resource: browse, get, favorites, clone, favorite, and report shared characters/locations/objects. (Publishing is admin-only via the editor and is intentionally not exposed in the SDK.)
- 5c184c3: Add an optional `duration` (seconds) field to `GenerateCreatureMotionInput` and `GenerateObjectMotionInput`, mirroring `generate-video`'s per-model i2v duration lever. The value is validated server-side against the chosen provider's allowed durations (`POST /v1/generate-creature-motion` / `/v1/generate-object-motion`) and passed through to the underlying video model; when omitted the model's own default is used, so there is no behavior change for current callers. Longer clips on duration-priced models (kling, kling-3.0, wan-i2v, seedance, …) reserve credits at the correct duration tier.
- 4909967: Add `CreaturesResource` to `@nodaro/sdk`, exposed as `client.creatures`, with 13 methods (`list` / `listArchived` / `get` / `create` / `update` / `delete` / `permanentDelete` / `restore` / `generate` / `generateAsset` / `generateMotion` / `approveMainImage` / `recaption`). Mirrors `ObjectsResource` against the deployed creature routes (`/v1/creatures*` + `/v1/generate-creature*`).

  Creature-specific deltas vs objects:

  - `species` free-text field (the creature subject) — the primary differentiator object has no equivalent of
  - `poses` asset bucket where object has `materials`
  - 4-value asset-type enum (angles / poses / variations / custom) — NO `motion` value (creature motion flows through the dedicated `generate-creature-motion` endpoint)
  - free-text `category` (a creature can be any type — not object's fixed 10-value enum)
  - `attachToCreatureId` replaces `attachToObjectId`
  - `generate-motion` reuses the object aspect-ratio enum (5-value: 1:1 / 3:4 / 16:9 / 9:16 / 4:3) and the object motion defaults (provider `kling-turbo` + aspect ratio `1:1`)

  New public exports: `Creature`, `CreatureDetail`, `CreatureReferencePhoto`, `CreatureReferencePhotoKind`, `CreateCreatureInput`, `UpdateCreatureInput`, `UpsertCreatureInput`, `Generate*` input/result types, `CreatureAssetType`, `CreatureAttachColumn`, `CreatureAspectRatio`, plus the runtime tuples `CREATURE_ASSET_TYPES` / `CREATURE_ATTACH_COLUMNS` / `CREATURE_ASPECT_OPTIONS` / `CREATURE_ASPECT_DEFAULTS`.

- ddeb67a: Initial public release.

  - `@nodaro/shared` — types, model registries, prompt helpers, presentation utils, edge/range logic, identity-lock helpers shared across the Nodaro stack.
  - `@nodaro/sdk` — typed REST client for the Nodaro API. Three auth modes (StaticTokenAuth, supabaseAuth, CallbackAuth), 7 resources (workflows, projects, jobs, executions, nodes, developerApps, oauth), typed error hierarchy.

- e6a514f: Added `client.locations` SDK resource and `nodaro locations` CLI subcommand group.

  New SDK methods: `list`, `get`, `create`, `update`, `delete` (soft), `restore`, `generate`, `generateAsset`, `approveMainImage`, `recaption`.

  New CLI subcommands: `list` (supports `--archived`), `get`, `create`, `update`, `delete`, `restore`, `generate` (supports `--watch`), `generate-asset`, `approve-main-image`, `recaption`.

  **Breaking change:** `client.locations.delete(id)` now soft-deletes (returns `{ success: true, archived: true }`). Hard-delete is no longer exposed via SDK; use the archive gallery in the editor for permanent destruction.

  Atmosphere motion clips + archive gallery + 5 environmental tabs ship in PR-2.

- 216f3bb: Added atmosphere motion clip support to Location Studio.

  New SDK method: `client.locations.generateMotion()`.

  New CLI subcommand: `nodaro locations generate-motion`.

  Other changes shipping in this release:

  - Location Studio modal now has all 7 tabs (Appearance + Time of Day + Weather + Seasons + Angles + Lighting + Motion)
  - Archive gallery at `/library/locations` with restore + permanent-delete (typed-name confirmation)
  - 11 locale catalogs for the 46 preset variant labels (English placeholders pending translator pass)
  - Full `docs/location-platform.md` and rewritten `docs/nodes/assets/location.md`
  - New MCP tool `generate_location_motion` (scope: `workflows:execute`)
  - 6th badge on canvas location node (atmosphere motions, amber tint to distinguish video from image badges)

- 9798fad: Add Object Studio surface to SDK + CLI.

  - `@nodaro/sdk`: new `ObjectsResource` exposed as `client.objects`, with 13 methods (`list` / `listArchived` / `get` / `create` / `update` / `delete` / `permanentDelete` / `restore` / `generate` / `generateAsset` / `generateMotion` / `approveMainImage` / `recaption`).
  - `@nodaro/cli`: new `objects:*` subcommand group with 11 commands. `--watch` polls completion inline.

  Object-specific deltas vs locations:

  - 10-value category enum (furniture / vehicle / weapon / food / clothing / electronics / nature / tool / animal / other)
  - 5-value asset-type enum (angles / materials / variations / motion / custom) → 4 attach columns (motion routes to `motion_clips`)
  - 5-value aspect-ratio union (adds 4:3 for product-showcase framing)
  - `generate-motion` defaults: provider `kling-turbo` + aspect ratio `1:1` (not the location `kling` / `16:9` cinematic defaults)
  - `delete --permanent` flag for hard-delete (archived rows only); mirrors SDK's `permanentDelete()`
  - `approve-main-image --expected-updated-at` for optimistic-concurrency-guarded approval
  - `--seed-prompt-hint` on `generate` / `generate-asset` / `generate-motion` (Pass 7 F-77 parameter-picker pass-through)

- acd2564: Add a facial-geometry layer to the structured Person catalog in `@nodaro/shared` and surface it through `@nodaro/sdk`.

  `@nodaro/shared`: new `PersonValue` fields + `PEOPLE` catalog options for a facial-geometry / feature-ratio control layer under the Face section — `cheekbones`, `facialFullness`, `eyelidType`, `canthalTilt`, `eyeSpacing`, `eyeSetBrow`, `noseTip`, and the split `lipFullness` + `lipShape` (the old combined `lips` is kept as a deprecated alias that still resolves). Each option contributes a precise prompt fragment via `buildPersonHints`; neutral options inject nothing. New export `migratePersonValue(value)` relocates legacy `eyeShape` / `lips` values onto the new fields. Backward compatible — option ids are stable, so existing data emits identical prompts.

  `@nodaro/sdk`: re-export `PersonValue`, `PEOPLE`, `PERSON_DIMENSION_ORDER`, `PERSON_DIMENSION_LABELS`, and `buildPersonHints`, plus a new `buildPersonSeedPrompt(value)` helper that collapses a `PersonValue` into the comma-joined seed-prompt fragment for `characters.generate({ seedPrompt })`.

- fbcd7c8: Add picker-catalog discovery: `client.pickerCatalogs` (`list`/`get`) over the new public `/v1/picker-catalogs` endpoints, plus `summarizePickerCatalogs`/`projectPickerCatalog` helpers in `@nodaro/shared`.
- 5380a50: Add chat methods to the pipelines resource (Phase 1D.2b Guided Mode, §5.9):

  - `pipelines.chatStage(pipelineId, stage, message)` — send a refinement message to the Showrunner Refinement Director; persists user+assistant turns and returns the assistant's reply plus an optional `proposed_change`.
  - `pipelines.applyChatProposal(pipelineId, stage, turnId)` — accept a proposed `edit_artifact` change from a prior assistant turn; the backend validates the JSON Patch, inserts a new attempt, and flips the stage to approved.
  - `pipelines.getStageChat(pipelineId, stage)` — fetch the chat history for a stage (empty array when no turns exist yet).

- 55e3782: Add `client.pipelines.branch(id, { fromStage })` — create a new pipeline by re-running from a completed stage (§5.9).
- bed0093: Rename `client.collect` → `client.reduce` (BREAKING for dev). The existing fan-in reducer node was misnamed "Collect" — its function is to reduce N upstream values into one (Pick best LLM, Concat, First-non-empty, Count, Vote, Merge JSON). Renamed to "Reduce" both to fit the canonical functional-programming term AND to free the "Collect" name for a true type-bucketing aggregator landing in a parallel PR. The route is now `POST /v1/reduce`, the MCP tool is `reduce`, and the SDK exposes `client.reduce.run(...)`. Saved workflows referencing the old `"collect"` node type are auto-migrated on load via a backward-compat shim in the orchestrator (removable once all workflows are migrated; companion DB migration 151 rewrites `workflows.data` JSON + `model_pricing` rows in one pass). Type renames: `CollectStrategyId` → `ReduceStrategyId`, `CollectMeta` → `ReduceMeta`, `CollectInput` → `ReduceInput`, `CollectResult` → `ReduceResult`, `CollectResource` → `ReduceResource`.
- 93adc04: voices.recast(): per-voice recast settings (stability/similarity/style/speakerBoost/seed/volumeMode/volume) + separationQuality + node-level voiceFx (reverb/echo applied to the combined recast voices before the background is mixed back) + node-level musicVolumeMode / musicVolume (level of the preserved background music — match / normalize / manual %)
- 7f38813: Add `voices.recast()` for the multi-speaker Voice Recast capability (`POST /v1/voice-recast`). Recasts each detected speaker to the voice at its position in `orderedVoices`; speakers beyond the array keep their original voice. Accepts `audioUrl` or `videoUrl`, optional `model`, `preserveBackground`, and `removeBackgroundNoise`. Cloud-only, runs async — poll `jobs.get(jobId)`. New public export: `VoiceRecastInput`.

### Patch Changes

- c42a82f: Centralize community listing types in `@nodaro/shared` (single source of truth, re-exported by `@nodaro/sdk`), and add a `community` command group to `@nodaro/cli` (`browse`, `get`, `favorites`, `clone`, `favorite`, `report`) mirroring the SDK resource. Publishing remains admin/editor-only and is intentionally not exposed.
- 0f8bb8b: Fix: surface re-exports that tsup was tree-shaking out of `@nodaro/sdk`'s built bundle. `buildPersonSeedPrompt`, `buildPersonHints`, `PEOPLE`, `PERSON_DIMENSION_ORDER`, `PERSON_DIMENSION_LABELS`, and the `PersonValue` type — plus the pre-existing `CHARACTER_STYLES` value and `EntityStyle` type — were declared/re-exported in the characters resource but never re-exported from `src/index.ts` (which re-exports characters symbols selectively, not `export *`). As a result they were absent from the bundle and `import { buildPersonSeedPrompt } from "@nodaro/sdk"` did not resolve. All are now re-exported from the package entry point.
- bcf5e08: Add `jobs.getStatus(id)` — a lean job-status fetch hitting `GET /v1/jobs/:id/status`. Returns only `id`, `status`, `progress`, `output_data`, and `error_message` (no `input_data`, cost columns, or timestamps), making it cheaper for poll loops than `jobs.get(id)`. Additive and non-breaking; `jobs.get(id)` is unchanged.
- e0aec7e: Correct the license statement in the `@nodaro/shared` and `@nodaro/sdk` READMEs (the packages are Apache-2.0, not the repository-root Sustainable Use License) and add `repository`/`homepage`/`bugs` metadata to all three published package.json files so npm links back to the source monorepo.
- Updated dependencies [ca65d28]
- Updated dependencies [c42a82f]
- Updated dependencies [5585889]
- Updated dependencies [4260c1e]
- Updated dependencies [64d6d81]
- Updated dependencies [ddeb67a]
- Updated dependencies [acd2564]
- Updated dependencies [7a38259]
- Updated dependencies [b3f214b]
- Updated dependencies [fbcd7c8]
- Updated dependencies [e0aec7e]
  - @nodaro/shared@1.1.0

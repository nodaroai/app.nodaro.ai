# @nodaro/shared

## 3.99.1

### Patch Changes

- 74d829f: `MODEL_CATALOG` pricing rows: Kling 3 Omni (`kling-3-omni`) costs less at every length, at 720p and at 1080p, with and without sound. A run with a start or end frame together with reference images keeps the price it had, on rows of its own: `kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`.

## 3.99.0

### Minor Changes

- 8951cd4: A film has lip sync only when its settings ask for it, because each spoken line is charged. `PipelineConfigSchema` reads a `config` without `lipsync_enabled` as `false` (was `true`): to have a film's lines lip-synced, start it with `config: { lipsync_enabled: true }`. A line longer than its shot keeps all its words: the shot's clip is repeated to the end of the line, and the shot becomes as long as the line (not on a self-hosted install whose storage the providers cannot reach, where the line is heard up to the end of the clip). New exports from `@nodaro/shared/pipeline`: `PIPELINE_LIP_SYNC_DEFAULT` and `filmLipSyncEnabled`, which reads the choice from a film's settings. New from `@nodaro/shared/credits`: `filmLipSyncLineCost` (for a spoken line of a film on a video model: the price id its lip sync is held under, that id's listed price, which is the most the line is charged, the longest line in seconds that price is for, and which of the film's lines are lip-synced), `FILM_LIP_SYNC_PROVIDER` (`latentsync`, the Lip Sync model films use), the type `FilmLipSyncLineCost`, and a last argument of `estimateFilmCredits`, `{ lipSync: true }`, that counts one lip-synced line in every shot. In the SDK, the description of `pipelines.create` says that lip sync is off unless asked for.
- 4ac6df9: Gemini Omni Flash costs what Gemini Omni Video costs for the same clip. A new clip is priced by its length at its resolution, so 1080p has rows of its own: `buildVideoCreditModelIdentifier` returns `gemini-omni-flash:1080p:<4|6|8|10>` for it, where it returned the 720p id. A video edit is priced by the seconds of the clip it edits: `geminiOmniBillsSourceClip` is true and `geminiOmniEditCreditId` returns `gemini-omni-flash[:1080p|:4k]:vref:<1-10>s` for this model too. The ids without a length stay, as the price of a run whose length nobody states. The Gemini Omni prompt guide says that both models cost the same and that 4K costs over twice the credits on both.
- dfb6b5f: A Kling 3 Omni run that sends a start or end frame together with reference images has a price id of its own, `kling-3-omni:frame-refs:<N>s:<720p|1080p>[:audio]`: `buildVideoCreditModelIdentifier` takes a last argument that says so, `videoGenerationCreditId` a `framesWithReferences` field. New exports from `@nodaro/shared/models`: `requestSendsFramesWithReferences` (reads it off a request: a start or end frame beside at least one reference image, unless the frames are delivered as references), `sendsFramesWithReferences` (the same from counts), `pricesFramesWithReferencesApart`, `FRAME_REFS_PRICE_PART` and the types `VideoPictureRequest` and `VideoRunPictureCounts`. Every other model's ids stay as they are. `PricingPageSetting` gains the optional `framesWithReferences`, set beside `withReference` on such a price, so a pricing page can say what it is for: a run from reference images alone is not charged it.
- dfb6b5f: What a Kling 3 Omni run is sent. `VIDEO_AUDIO_CAPABILITY["kling-3-omni"].field` is `audio` (was `generateAudio`; the request fields that set it stay as they are). Its negative prompt is worded into the prompt, as `Avoid: …`: `NATIVE_NEGATIVE_VIDEO_PROVIDERS` no longer lists it, so `applyVideoNegativePrompt` folds it in. Its prompt takes up to 3072 characters (`MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`, 8000 before). The catalog says that it takes no seed (`noSeed`). A run that sends frames together with reference images keeps the 8000 characters and a negative prompt of its own: `getMaxVideoPromptChars`, `applyVideoNegativePrompt` and the new `takesNativeVideoNegative` take a last argument, `framesWithReferences`, that says so, and `FRAMES_WITH_REFERENCES_APART_PROVIDERS` lists the models it counts for. In `@nodaro/prompts`, the run that `effectiveVideoPromptCeiling` and `videoPromptCeilingFor` take as their third argument has the same `framesWithReferences`, and they answer the ceiling of such a run.
- 57bf987: Volcengine Lip Sync and InfiniTalk are priced for every whole second of their audio. `buildLipSyncCreditId` now returns `volcengine-lipsync:<N>s` for every N from 1 to 300 (was the 15 / 30 / 60 / 120 / 300 second tiers) and `infinitalk:<480p|720p>:<N>s` for every N from 1 to 15 (was the bare `infinitalk`), its resolution given by a new optional third argument, 720p without one. `isPerSecondLipSyncProvider("infinitalk")` is now true, and `lipSyncPricedLengths` lists every second for both. `lipSyncFifteenSecondCreditId` takes the resolution as an optional second argument and returns an id for InfiniTalk, where it returned `undefined`. The older ids still resolve: `infinitalkCreditId` and the bare ids are the price of the longest audio a model takes. The catalog prices of both models are the new ones.
- ab934d5: Readings of the wires that carry a list, for a client that plans or prices a run as Nodaro does. `resolveListFanOut` and `planFanOut` name the wires whose lists make the runs (`wireIds`, the driving one last) when their candidates carry a `wireId`. Combine Text, Split Text and Extract Field are in `FAN_IN_TARGETS`: they take the list wired into them in one run. `fanOutTextFeedsPrompt` is false for a field's own input and for Audio Style. `resolveIndex` reads a number as well as text, `buildConditionVariables` hands its reader the wire, and `resolveFieldMappings` reads the output that a mapping names (`sourceHandle`). `collectAncestorRefs` takes time that grows with the graph, however long a chain of texts it goes behind. New: `wiredSettingsOf`, `withWiredSettings` for every node of a graph. In `@nodaro/prompts`, `composeSoundHintFromConnections` and `assembleSunoInput` take the words that wires on Audio Style bring.
- f861a18: The size of a stored picture is asked by its address. New in the workflow entry: `StoredImageSize` (`{ url, width, height }`, the server's measurement of one stored file), `asStoredImageSize`, `storedImagesOfOutput` (the whole records a job's `output_data.storedImages` carries), `StoredImageLookup` (`(url) => size | undefined`, what a caller knows from server answers), `sentImageUrl` (the address a one-picture node hands on, by the rule both engines use), `ownFileImageSize`, `SETTINGS_THAT_BRING_NO_PICTURE` (the settings a node may carry for its picture to be named) and `RUN_WAITS_FOR_INPUT_KEY`.

  `firstSentImageSize` and `wiredImageSize` take an optional `StoredImageLookup` as their last argument.

  `firstSentImageSize` (what an edit on "auto" of a model that renders at its source's size is estimated from) reads no size from a workflow. It answers the lookup's size for the picture the run measures, and only for the graphs in which a single plain wire can bring that picture: a Generate Image node's first `references` wire, or a Modify Image node's one `image` wire, from a one-picture node, where the node carries nothing but settings that bring no picture (no base image, mask, references, image url, characters, look, order or field mapping of its own, no `providers` list other than one that names only its `provider`, no `@name:1` mention and no `{Label}` reference in its text) and nothing else is wired into it but text on `prompt` / `negative` from a node that is read, never run. It answers nothing, so the estimate shows the larger size, for every other node type and graph, for an address the lookup does not know, for an upload with anything wired into it, an app input still to be filled (`RUN_WAITS_FOR_INPUT_KEY`), a wire with an output mode of its own, a source made again in the same run, and without a lookup. The node priced must be in `nodes`.

  `wiredImageSize` (a masked edit, an image upscale) reads the first `image` wire only: the lookup's size for the address it sends when known, else the size the wired node states in its own data, as before (that size is the one the editor drew or an upload recorded, not the stored file's); nothing when the first wire states none (it no longer moves on to a later wire).

- 9ee6c41: Wan 2.7 VideoEdit is priced for every second of the clip it delivers, with no minimum above its shortest clip. New export from `@nodaro/shared/credits`: `wanVideoEditCreditId(billedSeconds, resolution)`, the id such a run reserves, `wan-videoedit:<N>s:<720p|1080p>` (2–10 s, one id per second; 1080p unless the run asks for 720p). Also new: `wanVideoEditAskedSeconds(videoEditDuration)`, the output length such a run asks for: a whole number from 2 to 10 is that many seconds, everything else is 0, the whole clip. `videoToVideoClipPrice` and `videoToVideoEstimatePrice` return that id for this model, with no `units`, and no longer read the `rowOf` they are given. `V2V_CLIP_RATES` and `V2V_CLIP_RATE_IDS` hold HappyHorse Edit's rates only. The bare id `wan-videoedit` stays, as the price of 5 s at 1080p, and so do the two `:per-4s` ids, as the price of four seconds. Deprecated, still exported: `WAN_VIDEOEDIT_FLOOR_CREDIT_ID` (no run is charged that id) and `wanVideoEditRateFromSeconds` (always `undefined`).

### Patch Changes

- d6ddc8f: `FILM_LIP_SYNC_PROVIDER`, the Lip Sync model films use, is `latentsync`. `filmLipSyncLineCost` answers the price of the length step a line falls in and the longest line that step covers, for a model priced by length steps as for one priced by the second.

## 3.98.0

### Minor Changes

- e16b3ee: Merge Layers (`merge-layers`) joins the image producers: the new node draws a split picture's layers back on its base, and its `image` output connects wherever an image is accepted.
- 42149ef: A GLB 3D model result says whether a viewer may open it: `Model3dJobOutput` gains `modelPreviewable` (present for a `glb` only: `true` when the stored file is a self-contained glTF 2.0 binary that names no file outside itself, needs no decoder and is within the preview's limits), `model3dOutputOf` answers it as `previewable`, and a Library file of a `glb` carries `metadata.modelPreviewable`.
- 79792a8: Texture a Mesh joins the nodes whose result is a 3D model: `texture-a-mesh` is in `MODEL3D_PRODUCER_TYPES`, so its output is typed, shown and connected as a 3D model like Image to 3D's.

### Patch Changes

- d145f13: `firstSentImageSize` (the size an estimate reads for an edit on "auto" that is priced by its source picture) now answers nothing for every node. No node states the size of the stored file it sends: a result's size is the on-screen copy's (a 4K file reads as a small picture), and an upload's measured size is not tied to the picture the upload sends. An estimate that asks therefore shows the larger size the run holds, never one below it; the run still measures the file and settles on it.

## 3.97.0

### Minor Changes

- 7ec8565: Ideogram 4.6 Dev joins the catalog as a text-to-image id (`ideogram-4-6-dev`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`ideogram-4-6-dev-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with images runs on the edit id (`T2I_TO_I2I_VARIANT`). It is a new Ideogram model beside Ideogram V3, Ideogram Edit and Ideogram Remix, which stay as they are. It renders at `1K`, `2K` (the default) or `4K` in nine aspect ratios, each one fixed pixel size (`IDEOGRAM_4_6_DEV_OUTPUT_SIZES`, also the entries' `outputSizes`; `ideogram46DevOutputSize` reads it). The edit adds `auto`, listed last: the result is the source image's own size, the one setting that keeps what was not asked to change. An edit takes the image it edits and up to 4 references (5 in all), and both ids take a seed.

  It is priced by the size of the picture alone, the same on both ids, 1K and 2K at one price and 4K above it, with no charge per input image: `ideogram46DevCreditId` builds `ideogram-4-6-dev:<size>` and, whenever an image is sent, `ideogram-4-6-dev-i2i:<size>`. An edit on `auto` is priced by its source image (the catalog entry's new `autoRendersSourceSize`): above 2048 x 2048 pixels at 4K, otherwise at the size asked (2K when 4K was asked), and at 4K while the image's size is not known. `resolveNormalizedImageGen` applies it; `normalizeModelInput` does only when its context carries the new `pricesRun`, so a stored node's size is never rewritten. `sourceImageSizeNeeded` now asks for the size on such a run. New: the `IDEOGRAM_4_6_DEV_*` constants, `isIdeogram46Dev`, `isIdeogram46DevI2i`, `ideogram46DevResolution`, `ideogram46DevRatio`, `ideogram46DevIsLarge`, `ideogram46DevPricedLarge`, `autoRendersSourceSize`, `autoSourcePricedResolution`, `estimatedAutoSourceResolution` (the size an estimate prices such a node at) and `autoSizeSettledCreditId` (the row a run held at 4K settles on once its picture is known to be at or below the line); `priceReadsInputImages` is true for both ids. The prompt wizard describes both new ids. `imageGenAutoAspectNeedsSourceImage` is also true for such a run, so a Generate Image run reads its picture. Also new: `firstSentImageSize` (the size of the first picture a node's run sends, when the graph makes that picture certain; a node type on `SizedGraphNode`) and `autoSourcePricingOfNode` (which nodes' runs price an edit on `auto` by its picture). A picture is placed against the line with each side rounded up to a multiple of 32 (`IDEOGRAM_4_6_DEV_SIDE_MULTIPLE`, the rule's `sideMultiple`). `firstSentImageSize` takes the ids of the nodes a run makes again, and answers nothing for a wired node among them: its picture is not made yet.

- 7ec8565: Kling 4.5 Preview (`kling-4-5-preview`) takes up to 9 reference pictures. Its catalog entry gains the `reference-image` and `reference-to-video` features, `VIDEO_REF_LIMITS_BY_PROVIDER` gains its row (`images: 9`), and a wired start or end frame is seated after the pictures in the same list (`videoProviderAppendsFrames`, `videoProviderRefModeFrameSeats`). `KLING_45_PREVIEW_REFERENCE_PROMPT_MAX` (20000, in `@nodaro/shared/models`) is the prompt length of a run with reference pictures, and `getMaxVideoPromptCharsForRun(provider, referenceImages)` answers the length of the run that will be sent; the model's own cap stays 30000. The model is not offered in Generate Video Pro (`gvpExcluded`) and takes no reference delivery of a lone frame (`videoProviderTakesReferenceDelivery`). `countVideoReferencePictureWires(provider, edges, nodeId)` and `VIDEO_ASSETS_HANDLE` (in `@nodaro/shared/models`) count the wires that bring a video node a reference picture: its reference-image handles, and each asset wired into Assets on a model that takes reference pictures and is not a keyframes model. Given the graph's nodes, an asset counts only when it carries a picture (`wiredAssetCarriesPicture`) or is among the nodes the run executes.
- 7ec8565: A 3D model as a kind of result: `OutputType` gains `"model3d"` (a node whose result is a 3D model file, shown as a download), `MODEL3D_PRODUCER_TYPES` lists the nodes that make one, and `@nodaro/shared/media` exports the model fields of a job's output (`Model3dJobOutput`, `model3dOutputOf`, `MODEL3D_FORMATS`, `model3dContentType`, `model3dIsSingleFile`). `getNodeResult` names such a result on a new `model` field, never on `url`.

  A workflow export, a template and a published app's graph no longer carry a node unit's results that were missing from `EXECUTION_DATA_KEYS`: a generated 3D model (`generatedModel`, `generatedModelUrl`), cut-out objects and layers (`generatedObjectUrls`, `generatedLayerUrls`, `generatedLayerData`), a shot list's frames (`generatedFirstFrames`, `generatedLastFrames`) and a speaker map's edit (`generatedEdl`).

### Patch Changes

- 7ec8565: A Calendar node's `calendarPosts` (the posts its last run put on the calendar) joins `EXECUTION_DATA_KEYS`: a preset, a template, an export and an undo step leave it behind, as with any run's result.
- 7ec8565: Seedance 2.6 Flash and Seedance 2.6 Flash Extend cost less. The catalog's price rows for `seedance-2-6-flash` and `seedance-2-6-flash-extend` carry the new base credits: the default 8 s render at 720p is 278 (346 before), 8 s at 1080p is 559 (692), 8 s with a reference video is 166 at 720p and 333 at 1080p (206 and 412), and the default extend, 8 s added to a source of 10 s or more, is 373 at 720p and 748 at 1080p (463 and 927). The ids and the pricing rule are unchanged.

## 3.96.0

### Minor Changes

- 7d5568c: An Extend Video run priced by the seconds it sends can now be named by those seconds. `seedanceExtendRunCreditId(sourcePictureSec, duration, resolution, provider, generateAudio)` builds `<provider>:<resolution>:sent-<S>s:added-<A>s` (for example `seedance-2-5-extend:720p:sent-8.04s:added-8s`), with `:silent` at the end for a run whose sound is turned off (`generateAudio: false`; on or not set writes nothing): the seconds of the source sent exactly as measured (its last 10 seconds, or all of a shorter source; the whole window when the length is not known) and the seconds added. It returns `undefined` for a source the extend refuses. `GET /v1/credits/model-cost` and `POST /v1/credits/model-costs` answer the id with what that run is held at, including where a model's price follows the alternate route. The units id (`seedanceExtendSourceCreditId`) keeps working: on the default provider it answers the same figure, and where the price follows the alternate route it answers the route's row × the units: at or above the hold, or under it by less than one step of the route's price rounding. The units id does not name the run's sound; the seconds id does, and is answered as the run with that sound setting is held.

  The id has the spelling a Gemini Omni Flash 1.2 Extend run's id already has. `parseExtendRunQuoteCreditId` reads any id of that shape (`{ provider, resolution, sentSec, addedSec }`, with `silent: true` for an id that ends in `:silent`; anything else after the seconds added is not an id), `extendRunQuoteCreditIdOf` writes one, and `seedanceExtendMeasuredSentSec(sourcePictureSec)` gives the seconds sent as measured. `geminiOmniExtendQuoteCreditId` and `parseGeminiOmniExtendQuoteCreditId` answer as before (that model's id names no sound setting, so one with the marker is not read as its id).

- 61cf58f: Grok Imagine video is priced by its length and resolution: `buildVideoCreditModelIdentifier` and `videoGenerationCreditId` now return `grok-i2v:<6|10>s:<480p|720p|1080p>` for `grok` (from text) and `grok-i2v` (from an image) instead of `grok-i2v:<6|10|15>s`. A request with no resolution is priced at the one its mode renders, which `videoDefaultResolution` answers: 720p from text (`grok`), 480p from an image (`grok-i2v`). `normalizeVideoRequestParams` holds `grok` to the sizes of its video runs. New exports: `grokImagineResolution` (the size a run renders at) and the type `GrokImagineResolution` from `@nodaro/shared/models`, and `GROK_IMAGINE_RESOLUTIONS` and `videoRunLevers` (the sizes and lengths a video run on a model takes, also for `grok`, whose catalog entry is the image model's) from `@nodaro/shared/model-catalog`.
- cf7b08c: Hailuo 2.3, Hailuo 2.3 Pro and Hailuo 02 Standard are priced by length and resolution. `buildVideoCreditModelIdentifier` keeps `<model>:6s` and `<model>:10s` for 768P, the default, and names another size: `hailuo-2.3:6s:1080p`, `hailuo-2.3-pro:6s:1080p` (1080P renders 6 seconds only), `hailuo-standard:6s:512p` and `hailuo-standard:10s:512p` (image-to-video only; text-to-video renders 768P). `MODEL_CATALOG` lists the new rows and the new prices of Hailuo 2.3 Pro and Hailuo 02 Pro (`minimax`), gives Hailuo 02 Pro the one length it renders, 6 seconds (it said 5), and says that Hailuo 2.3 and 2.3 Pro render at most 6 seconds at 1080P (`longClipLimit`). New exports from `@nodaro/shared/models`: `hailuoRender` (the length and resolution a run renders), `isHailuoSizedProvider`, `HAILUO_DEFAULT_RESOLUTION` and the type `HailuoSizedProvider`. A Generate Video node that runs from text is quoted with `nodeType: "text-to-video"`, at the 768P it renders.
- 29889ea: Kling AI Avatar is priced for every whole second of its audio, and Kling 3 Omni per second at the resolution and sound it renders. `buildLipSyncCreditId` now returns `kling-avatar:<N>s` and `kling-avatar-pro:<N>s` for every N from 1 to 300 (was the 15 / 30 / 60 / 120 / 300 second tiers, which the other tiered models keep), and `buildVideoCreditModelIdentifier` returns `kling-3-omni:<N>s:<720p|1080p>[:audio]` for every length from 3 to 15 seconds (was `kling-3-omni:<5|10|15>s`). The older ids still resolve. `videoAudioIntent` reads `generateAudio` ahead of `sound` on Kling 3 Omni, whose own switch it is. New exports from `@nodaro/shared/credits`: `lipSyncPricedLengths`, `pickLipSyncPricedLength`. New exports from `@nodaro/shared/models`: `KLING_3_OMNI_PROVIDER`, `isKling3OmniProvider`, `kling3OmniResolution`. The catalog prices of Kling 2.5 Turbo, Kling 2.6, Kling AI Avatar and Kling 3 Omni are the new ones.
- 1ef7170: One rule says which clip a Kling 3.0 run renders. `kling3Clip({ multiShot, shots, duration, sound })` gives its length (`durationSec`) and its `sound`: with multi-shot on, the shots' lengths added up, always with sound; otherwise the run's own. Shots that cannot make a clip (a shot without a length, a total outside 3 to 15 seconds, `shots` that are not a list) carry a `problem`, a sentence that says what to change. `kling3SettingsAsRun(provider, settings)` writes that length and sound into a run's settings, and hands back the same object for every other run. `videoGenerationCreditId` takes a run's `multiShot` and `shots` and names the row of the clip they make, and `extractVideoDurationFromNode` reads that length off a node. New exports from `@nodaro/shared/models`: `kling3Clip`, `kling3SettingsAsRun` and the types `Kling3Clip` and `Kling3ClipSettings`.
- e8cd0b6: `withWiredSettings` (`@nodaro/shared/nodes`) also reads a length, a model or an aspect ratio that a node takes from another node: a wire into the field's own handle (`field-duration`, `field-provider`, `field-aspectRatio`) or a mapping of the field (`fieldMappings`), in the order a run reads them (the field's wire, then the Settings input, then the mapping). It read the Settings input alone, so a price worked out from its answer was the price of the node's saved length and model. Only a source whose value the graph holds is read (Duration, Provider and Aspect Ratio nodes, a Text); any other source, or one that is gone, leaves the saved value.
- 4e31150: The `{Name}` references of a text are found and replaced in time that grows with the text's length, however many brackets it holds, and a text grows to at most ten million characters as they are replaced: past that, the references that are left stay as written. `nodeRefTokens(text)` gives every token of a text, `replaceNodeRefTokens(text, replacer)` replaces them, and `RESOLVED_AT_MOST` is the limit.
- 928889d: Records that show a video now name its kept original, as a job's output does with `originalVideoUrl`: `TrendRun.originalVideoUrl` (`trends.runs`, `trends.getRun`), `LibraryAsset.originalVideoUrl` (`library.list`) and `ClipPackClip.originalVideoUrl` (`@nodaro/shared/edl`: each row of a run's `output_data.clips` on `jobs.get`). A row of `output_data.formats` (`{ format, url }`, which has no exported type) carries the same optional field. The field is present only for the owner of the job that made the video, when that job keeps an untouched original (an HDR, 10-bit or HEVC result) that is not restricted: download it, keep playing the record's own address. Absent otherwise (a shared library item another person made, a share link's result), and from an older server.
- 813cdd3: The model catalog states the length a run with reference pictures renders at. A video `ModelCatalogEntry` gains `referenceRunDurationSec`: the one length (seconds) a run that carries reference pictures is sent and rendered at, whatever `duration` the request names (`8` on `veo3_lite`; absent on every other model). It is declared only on a model whose price does not depend on the length. `videoReferenceRunDurationSec(provider)` reads it (a retired id answers as the model it runs as). Whether a request is sent as a reference run is `videoRunSendsAsReferences(inputs)`, on `VideoRunReferenceInputs` (`referenceImageCount`, `generationType`, `hasStartFrame`, `lane`), which `videoRunReferenceInputsOf(body, lane)` reads off a request body or node payload; `videoReferenceRunLengthSec(provider, inputs)` answers the fixed length of such a run (else `undefined`) and `videoRunDurationSec(provider, duration, inputs)` the length a run renders (else `pricedOutputDurationSec`). `VIDEO_REFERENCE_GENERATION_TYPE` is the declaring `generationType`. The entry also gains `referenceRunIgnoresLoneEndFrame` (`true` on `veo3_lite`): an end frame sent beside reference pictures with no start frame is not used; `videoReferenceRunIgnoresLoneEndFrame(provider)` reads it. All are exported from `@nodaro/shared/models`. Nothing changes what any run sends, or what a clip costs: the server already ran these runs this way and now reads the same field.

  The free-credit rule judges such a run on the length it delivers: `FreeVideoRequest` gains `referenceRun` (the inputs above) and `freeVideoDurationLock` a fourth argument for them, so a reference run on `veo3_lite` is locked while the limit is under 8 seconds. Without them, both answer as before.

- 85c069e: A retired video model now says that it ran as another. `retiredVideoProviderNotice(id)` returns, for an id in `RETIRED_VIDEO_PROVIDERS` (`veo3.1`, `veo3`, `seedance`, `seedance-2-extend`), a `RetiredModelNotice`: `code: "model_retired"`, the `field` it was named in (`provider`), the id named (`from`), the id that runs and is priced (`to`), both display names (`fromLabel`, `toLabel`) and one English sentence (`message`, e.g. "VEO 3.1 Fast is retired. It runs as VEO 3.1 Lite, at VEO 3.1 Lite's price."). Any other value gives `undefined`. `RETIRED_VIDEO_PROVIDER_LABELS` holds the names the retired ids had (they have no catalog entry); `RETIRED_MODEL_NOTICE_TEMPLATE` and `retiredModelSentence` are the sentence; `retiredChoiceNotice` builds a notice from a field, two values and their names; `retiredModelAdjustment` turns one into the `{ field, from, to, reason }` correction the run routes answer in `adjustments`. `MODEL_INPUT_ADJUSTMENT_FIELDS` (and so `ModelInputAdjustmentField`) gains `"provider"`: a run naming a retired model is answered with that correction. Nothing changes which model runs or what it costs.

  `PRESET_EXCLUDED_KEYS` gains `__retiredChoices`: the retired model a workflow node was saved on, which the editor keeps on the node (`{ provider: "veo3.1" }`) for the note under its model. A node preset never captures it, so `extractPresetData` leaves it out.

- 85c069e: A retired VEO Extend tier now says that it ran as VEO Extend's one tier. `retiredVeoExtendTierNotice(model)` returns, for a VEO Extend `model` naming a retired tier (`fast` or `quality`, in any letter case, trimmed, as `readVeoExtendTier` reads it), a `RetiredModelNotice` with `field: "model"`, the value as named (`from`), `lite` (`to`), the names `VEO Extend Fast` / `VEO Extend Quality` (`fromLabel`) and `VEO Extend` (`toLabel`), and the sentence, e.g. "VEO Extend Fast is retired. It runs as VEO Extend, at VEO Extend's price." Lite, no tier or any other value gives `undefined`. `retiredVeoExtendTierOf(model)` reads the retired tier (`"fast"`, `"quality"` or `undefined`); `RETIRED_VEO_EXTEND_TIER_LABELS` holds the two names. `MODEL_INPUT_ADJUSTMENT_FIELDS` (and so `ModelInputAdjustmentField`, `RetiredChoiceField` and the SDK's `RunNodeAdjustment`) gains `"model"`: an `extend-video` run on VEO Extend naming a retired tier is answered with `{ field: "model", from, to: "lite", reason }` in `adjustments`, and its quote with `model_retired`. Nothing changes which tier runs or what it costs.
- e0fa2f5: The runtime config carries two more deployment settings: `brand.contactEmail`, the address shown on the pricing page, and `billing.publicPricing`, which opens the pricing page to visitors who are not signed in.
- 813e007: Seedance 2, Seedance 2 Fast and Seedance 2 Mini declare the resolution they render when a request names none: 720p. `buildVideoCreditModelIdentifier` prices such a request on the 720p row, `pricedVideoSelection` fills 720p, and the free-credits rule judges it at 720p. A request that names a resolution is unchanged. New `videoDefaultResolution(provider)` answers the default the price and the request share. An app that builds a price id with this package and sends no resolution needs this version to show what the request is charged.
- 7ac3b3b: Seedance 2, Seedance 2 Fast and Seedance 2 Mini have a price for each length from 4 to 15 seconds. `buildVideoCreditModelIdentifier` names the length asked for (a 5-second clip is `seedance-2-fast:5s:720p`), and `VIDEO_DURATION_TIERS` has one step per second for the three models. In the catalog, Seedance 2 Fast and Seedance 2 Mini cost less, and the plain ids `seedance-2`, `seedance-2-fast` and `seedance-2-mini` carry the price of an 8-second clip at 720p, the one a request that names neither a length nor a size renders. The 4, 8, 12 and 15 second ids are still priced, so a client on an older version keeps working.
- 1651e4c: Seedance v1 (`bytedance-lite`, `bytedance-pro`, `bytedance-pro-fast`) is priced by the clip's length and resolution: `buildVideoCreditModelIdentifier` returns `<model>:<5|10>s:<480p|720p|1080p>` instead of the bare id. The resolution is the one the run renders (`seedanceV1RenderResolution`): the one it names, else 480p from an image and 720p from text on Lite and Pro, and 720p on Pro Fast. The bare ids stay priced, at the default run from an image. New exports from `@nodaro/shared/models`: `seedanceV1RenderResolution`, `SEEDANCE_V1_PROVIDERS` and `isSeedanceV1Provider`.
- 84378d7: A range selector's step is read one way everywhere: `selectorRangeStep(step)` takes a number as it is and a numeric string as its number (an API or MCP client may write `"2"`), each rounded toward zero, and walks every item for 0, a missing step, or anything that is not a finite number. `applyRange`, `applyRangeIndices`, `selectListItems`, `buildRangeLabel` and `isDefaultSelectorConfig` all read the step through it. This changes what a run selects, not only what an estimate counts:

  - a `null` step (as a JSON write can leave it) on a forward range used to select nothing; it now selects every item. On a backward or one-item range it used to loop without end; it now reads as a step of 1, as a missing step does (a backward range selects nothing, a one-item range its item);
  - a step of `2.5` used to land on fractional positions, which select no item; it is now read as `2`;
  - a string step such as `"2"` used to be joined as text instead of added; it is now read as `2`.

  `listExpressionTerms(expr)` returns a list expression's terms in order (`SelectorListTerm`), to count what it keeps without building the list.

  `estimateCombineVideosCreditsOfRuns(data, runs)` prices a Combine Videos given its clips as runs (`CombineVideosClipRun`: `count` clips of `sec` seconds each, in join order): the same price as `estimateCombineVideosCredits` over every clip listed, at a cost that does not grow with the number of clips.

- e42bc24: The Calendar node (`social-calendar`): its contract names one JSON output, `posts`.
- d947adb: Speech to Video is priced by the length of its clip at its resolution (`speechToVideoRun` reads a run's settings once, for what is sent and what is charged; above 16 frames a second a clip costs what its frames cost at 16), Gemini Omni Video has prices for each resolution and length, a video edit on it is priced by the seconds of the clip it edits (`geminiOmniEditCreditId`, `geminiOmniEditSec`, `geminiOmniBillsSourceClip`), and InfiniTalk is priced at the longest audio it takes, at the size it renders (`infinitalkResolution`, `infinitalkCreditId`). Also new: `SPEECH_TO_VIDEO_RESOLUTIONS`, `SPEECH_TO_VIDEO_SECONDS`, `SPEECH_TO_VIDEO_FRAMES` and `SPEECH_TO_VIDEO_FPS` (the settings a Speech to Video run takes) from `@nodaro/shared/credits`, and `geminiOmniRenderResolution` (the size a Gemini Omni run renders) from `@nodaro/shared/models`.

  `estimateFilmCredits` answers in today's credits: 450 for the plan, 15 for each shot's keyframe, 20 for its critic pass, and each clip at its video model's own listed price, so a one-minute film with no model named is 2,790. `VideoClipCost` has a required `creditId`, the id its price is listed under. New from `@nodaro/shared/credits`: `filmClipCost` (the clip a film on a model is estimated at) and `FILM_KEYFRAME_CREDIT_ID`; `estimateFilmCredits` takes an optional `priceOf`, for a caller that knows the prices its deployment charges.

- 631bd49: `speechToVideoRun` also reads the inference steps of a Speech to Video run, held to the 2 to 40 the model takes (`SPEECH_TO_VIDEO_STEPS`, from `@nodaro/shared/credits`), so a form can show the number its run sends. A run that names none has none, and the steps change neither the clip's length nor its price.
- 8b8a383: Remove FX (`suno-remove-fx`) joins the audio producers: the new node returns one audio track dry (reverb, delay and other effects removed), and its `audio` output connects wherever audio is accepted.
- 383009b: `videoRunDeclaresReferenceMode(wiring)` (in `@nodaro/shared/models`, with the `VideoRunWiring` type) answers whether a video request declares reference mode (`generationType: "REFERENCE_2_VIDEO"`) for what a run wires: its start frame, its reference pictures, a reference video, and the run's own choice of reference mode. A start frame beside reference pictures declares none, so the server keeps the frame: the pictures are sent first and the frame after them, named in the prompt as the opening frame. The server's direct route, its workflow runs and the editor's Run all take this rule, so a client that builds its own request can take it too.

  `videoRunSendsAsReferences` now reads two more shapes as a reference run on the image lane, as the server sends them: reference pictures with no start frame under any named `generationType`, and a start or end frame with `frameDelivery: "reference"`. `VideoRunReferenceInputs` gains the optional `hasEndFrame` and `frameDelivery`, which `videoRunReferenceInputsOf` reads from a body's `endFrameUrl` and `frameDelivery`; `VIDEO_REFERENCE_FRAME_DELIVERY` names the delivery. `countFrameEdges(edges, nodeId)` (in `@nodaro/shared/workflow`) counts the start and end frames wired into a node.

- 631bd49: `uiDurationFill` returns each model's own default length (its catalog `defaultDuration`), the one a run that names no length renders and is charged for: 6 seconds on MiniMax H3, 8 on Seedance 2. It used to answer for some model families only, and a menu built on it showed the first length of the list for the others. `mergeNodeInputOverrides` makes a size asked of a Kling 3.0 node take effect: an override that names a `resolution` and no `mode` sets the `mode` that renders it, 4K included, in place of the node's saved one (and of the older `kling3Mode`), which its run reads before the size. `mergeExposedSettings` leaves out a Kling 3.0 size equal to the one the component was published with, so a component keeps the size its creator set until a workflow picks another; the new `chosenComponentSettings` gives the settings a component's run sends.
- d7be962: Wan 2.6, Wan 2.6 Flash and Wan 2.2 Turbo are priced by the length, resolution and (Flash) audio a run is made with: new pricing rows per setting, Wan 2.6 text to video lists its 5, 10 and 15 second lengths, and `wanRun` tells what a run renders and its price id.
- 63d756b: Wan 2.7 image-to-video and text-to-video are priced per second at the size they render: `buildVideoCreditModelIdentifier` now returns `wan-2.7-i2v:<N>s:<720p|1080p>` and `wan-2.7-t2v:<N>s:<720p|1080p>` (2–15 s, one id per second) instead of the bare id. The size is 1080p, the model's own default, unless the run asks for 720p; the bare ids stay, as the price of that default run (5 s at 1080p). Wan 2.7 VideoEdit at 720p has a rate of its own, `wan-videoedit:720p:per-4s`, in `V2V_CLIP_RATES`. New exports from `@nodaro/shared/models`: `WAN_27_VIDEO_PROVIDERS`, `isWan27VideoProvider`, `WAN_27_VIDEO_DEFAULT_RESOLUTION` and `normalizeWan27VideoResolution`.

### Patch Changes

- 9461ab0: `chosenComponentSettings` (and `mergeExposedSettings`, which reads through it): a stored model or `generateAudio` equal to the value the component was published with is nobody's choice, and is left out of the run, as a Kling 3.0 size already is. Sent, the model would be the only one run on an image node saved with several, and the sound would replace the one the node holds under another name. In a workflow that picked another model the sound is sent.
- cc7ff93: `editVideoProProviderRefusal` answers for every model Edit Video Pro does not offer. It used to answer for Seedance 2.5 Flash alone, so a run naming MiniMax H3, for one, was priced and started on a model the node has no way to run.
- e8cd0b6: An image node's estimated input images count the pictures a story step placed on it (`extractedReferenceUrls`), and on Kling Image 4.0 a character mentioned with a role (`@maya:1:clothes`) or by its former default name as the portrait its run sends.
- 631bd49: `videoAudioIntent` reads Kling 4.5 Preview's own switch, `generateAudio`, before `sound`, as its runs do: a request that carries both used to be read the other way round. `VIDEO_AUDIO_CAPABILITY` declares it (`readsGenerateAudio: "first"`).
- e8cd0b6: `klingImage4EstimatedItems` (and `pricedEstimatedImages`, which reads through it for Kling Image 4.0): in an edit whose wired media were put in an order (`connectedMediaOrder`), a Reference Sheet counts as one image, as the run then sends the sheet itself and not its panels. Its panels stay counted where the edit is also given a mask, a character or another entity, which may send more than one image each.
- e8cd0b6: `klingImage4EstimatedItems` counts every panel of a Reference Sheet whose `panels` output is wired to an edit's source input: the first panel is the picture edited, and each of the others is an input item, as the run sends them. Until now that wire counted as the source alone, so a Modify Image on Kling Image 4.0 with a sheet of nine panels was shown the price of one picture.
- 8ca2bbe: `MODEL_CATALOG` pricing rows: MiniMax H3 video (`minimax-h3`) costs less at every length, at 2K and at 768P. The price ids do not change.
- 9461ab0: `resolveSourceThroughConnectedList`: something among a List's `rows` that is no row (a `null`, a text, a number for a cell), or `rows` that is no list, no longer throws. It holds no text, so a List that holds none is read through to what is wired into it.
- d47a952: An image model priced per input image is quoted for every panel of a Reference Sheet wired to its references, as its run is charged. `countImageInputEdges` (`@nodaro/shared/workflow`) takes the graph's nodes as a third argument and counts the panels a sheet holds, one image each; without the nodes, or for a sheet with no panels yet, a wire is one image as before. `klingImage4EstimatedItems` counts them the same way.
- 9461ab0: `mergeNodeInputOverrides` (and `withRunOverrides`, which reads through it): a model chosen for a run is the one it runs. An override that sets `provider` now leaves out the several models (`providers`) the node was saved with, unless it lists several itself. Before, the run rendered every saved model and ignored the one chosen. An override that names no model, or clears it, still runs the saved ones.
- 631bd49: `mergeNodeInputOverrides`: a run that sets a video node's `generateAudio` gets that sound. A `sound` saved on the node, which most models read first, no longer hides it. Kling 2.6 and Kling 3.0 read `sound` alone, so there a run sets `sound`.
- d47a952: `extractAllGeneratedResults` reads a saved `generatedResults` that is not a list, or an entry of it that holds no link or text, as nothing instead of throwing.
- 249ec95: `MODEL_CATALOG` pricing rows: Wan 2.7 (`wan-2.7`) and Wan 2.7 Pro (`wan-2.7-pro`) cost less, and the same at 1K, 2K and 4K.

## 3.95.0

### Minor Changes

- d3c782b: Nano Banana 3 reads one video as a reference for an image. A new catalog field, `videoReference`, declares it (Nano Banana 3: one MP4, MOV or WebM file, up to 100 MB and 10 minutes, never beside its own mask), and `maskedEdit` gains `noVideo`. New helpers: `imageVideoReferenceOf`, `imageVideoReferenceModels`, `imageVideoReferenceLimit`, `IMAGE_VIDEO_REFERENCE_MAX` and `imageVideoReferenceProblem`, the one rule that says why a run cannot use its video (a model that takes none, more than one, beside a mask, a video site's page, a file that is not such a video). `REFERENCE_HANDLE_MAP` routes the new `videoReference` handle into `referenceVideoUrls`, `IMAGE_VIDEO_REFERENCE_NODE_TYPES` names the nodes that take it, and `getEffectiveProviders` is exported. The SDK adds `referenceVideoUrls` to `GenerateImageParams` and `ImageToImageParams`, `videoReference` to `ModelSummary`, and gives `POST /v1/generate-image` the slow-route time limit, as the route now reads the video before it answers.

## 3.94.0

### Minor Changes

- 5ceb905: Nano Banana 3 takes an inpainting mask on its edits: `nano-banana-3` joins `I2I_MASK_SUPPORT` and lists the `mask` feature in its catalog entry. A new catalog field, `maskedEdit`, declares what a model takes beside its own mask (Nano Banana 3: the `auto` ratio, no background setting, at most 13 input images), and `normalizeModelInput` applies it when `context.masked` is set. `requestImageLimit` takes `{ masked }` and returns the lower limit for such a model. The SDK's `ImageToImageParams.maskUrl` documentation names Nano Banana 3 and its rules. Until now a `maskUrl` sent with `nano-banana-3` on an edit was ignored: a saved node or API call that already sends one now runs as a masked edit (the ratio follows the picture, the background setting is not applied, 13 images at most).
- 73c334a: Segment Objects: cut named or marked objects out of one picture, one transparent PNG per object. Adds `client.media.segmentObjects` (and `nodes.quote("segment-objects", …)`), the `nodaro media segment-objects` command, and the node's output contract rows (its first cutout and its list of cutouts).

### Patch Changes

- 1a2883a: `MODEL_CATALOG` pricing rows: Kling 4.5 Preview (`kling-4-5-preview`) and its draft finish (`kling-4-5-preview-hd`) cost more. A 4-second clip at 480p is charged 132 credits (was 99), and a 5-second clip at 1080p, or the 1080p finish of a 5-second draft, 616 credits (was 495).

## 3.93.0

### Minor Changes

- 5e6b342: Offer Lite and Smart for video analysis and document how to turn selected shots into timed prompts.
- 7905eee: The runtime config's `surface.brand` may carry `legalLinks` (`terms`, `privacy`, `refund`: a same-site path or an https URL each), a deployment's own legal pages (`RuntimeSurfaceLegalLinks`).
- 59df39f: New in `@nodaro/shared/models`: `videoProviderTakesReferenceDelivery`, the one rule for where a wired start or end frame can travel as a reference image (a model that takes reference images, not a keyframes model, and has a frame field to move the frame out of). Muse Video 2.0 has no frame field and seats a start frame as a reference image by itself, so it offers no reference delivery; every other model delivers its frames as before.
- 424c4cf: HappyWan Prime (`happywan-prime`) renders 4K, takes an HDR setting at 4K, and offers the `UHD` (3840x2160) and `DCI` (4096x2160) frames at 4K. Its catalog entry lists `resolutions: ["480p", "720p", "1080p", "4k"]`, the feature `hdr` with `hdr: { resolutions: ["4k"], addonCreditPrefix: "happywan-prime-hdr" }`, and the ratios `UHD` and `DCI`. `normalizeWan3Resolution` takes the model as a second argument and returns `"4K"` for a 4K request on a model that lists 4K (every other model still collapses it to its default tier), so the credit identifiers price `happywan-prime:<N>s:4k`. HappyWan Prime Extend (`happywan-prime-extend`) renders 4K for a source that is already 4K, at the row `happywan-prime-extend:4k:per-2s`; both models join `EXPLICIT_4K_ONLY_VIDEO_MODELS`.

  New catalog fields: `generateOnlyResolutions` (sizes a model renders on a new clip but never in an edit or a Generate Video Pro segment; HappyWan Prime's 4K) and `limitedAspectRatios` (ratios a model takes only at some sizes and with no start or end frame, and the ratio it renders otherwise). New: `videoAspectRatioThatRenders`, `videoEditResolutions`, `editResolutionProblem` (a 4K edit on HappyWan Prime is refused before anything is held), `seedanceExtendSentSecondWeight` and `SEEDANCE_EXTEND_SENT_SECOND_WEIGHT_AT` (a second sent on a 4K HappyWan Prime extension counts 0.608 of a second added). `seedanceExtendUnits` takes the run's resolution as an optional fourth argument. `normalizeModelInput` takes `framed` in its context and moves `UHD` / `DCI` to `16:9` at a size or with a frame that does not render them; `normalizeVideoRequestParams` does the same by size, and `normalizeNodeModelParams` does it for a Generate Video node's stored ratio. The two ratios are labelled `UHD 16:9 (3840×2160)` and `DCI 17:9 (4096×2160)`.

  HDR below its sizes: `normalizeModelInput` now turns HDR off and keeps the size when a video model's HDR needs another size (Kling 4.0 at 720p, HappyWan Prime below 4K), reporting a `dynamicRange` adjustment (`hdr` to `sdr`); so do `normalizeNodeModelParams` at a workflow write and a model switch in the editor. The new context flag `hdrRaisesSize: true` keeps the earlier move of the size up to the first HDR size, for the person turning HDR on. New: `videoNamedFrameRatios` (the named frames the catalog lists: `uhd`, `dci`), `videoNamedFrameProblem` and `VIDEO_NAMED_FRAME_CODE` (`aspect_ratio_unsupported`): `UHD` or `DCI` asked of a model whose catalog does not list it is refused, never moved to another ratio.

- 819f094: Muse Video 2.0 Extend is offered again (decided 2026-12-20). Its answer can be the new seconds alone or the clip it was sent followed by the new seconds; the platform reads which from the answer's opening frames and joins only the new seconds onto the whole source, so nothing plays twice and none of the source is replaced. `@nodaro/shared/models` adds `isModelWithdrawn`, `modelWithdrawnMessage` and `WITHDRAWN_MODEL_IDS`: a model listed there is offered nowhere and refused before anything is held. None is listed today. The Muse Video 2.0 prompt guidance in `@nodaro/prompts` tells a writer to describe only what happens next.
- 59df39f: Muse Video 2.0 joins Extend Video as `muse-video-2-extend`: a 4–30 s continuation (default 10 s) of any video's last 10 seconds at 720p, always with sound, charged per second added at the generation's own per-second price (the seconds sent are not charged). It follows the prompt: describing a new subject or place can start a new shot. New in `@nodaro/shared`: the `MODEL_CATALOG` entry, `MUSE_VIDEO_2_EXTEND_PROVIDER` and `isMuseVideo2ExtendProvider` (`/models`), and `MUSE_EXTEND_BILLS_SOURCE_SECONDS` and `MUSE_EXTEND_MIN_SOURCE_SEC` (`/credits`); the id is in `EXTEND_VIDEO_PROVIDERS` and `TAIL_EXTEND_PROVIDERS`, and `tailExtendCreditId` prices it as `muse-video-2-extend:720p:per-2s:<units>u`, units = seconds added ÷ 2. `@nodaro/prompts`: its prompt-wizard description and a Continuing-a-clip section in Muse Video 2.0's prompt doctrine.
- cb14fa8: Add Muse Video 2.0 (`muse-video-2`) to the model catalog: 720p video with sound, 4-30 seconds or an automatic length, up to 20 reference images, 5 reference videos and 5 audio clips named `@Image1` / `@Video1` / `@Audio1`, and a start frame that guides the clip as a reference image. Its prompt guidance and reference wording join `@nodaro/prompts`.
- 52c457a: Nano Banana 3 Upscale (`nano-banana-3-upscale`) joins `UPSCALE_IMAGE_PROVIDERS` and `IMAGE_EDIT_PROVIDERS`, with its `MODEL_CATALOG` entry: one PNG or JPEG to a target size of 2K, 4K or 8K (`resolutions`), priced by that size. `buildCreditModelIdentifier` prices it by `targetResolution` (2K is the bare id, 4K and 8K composites); `@nodaro/shared/credits` adds `NANO_BANANA_3_UPSCALE_MODEL_ID`, `NANO_BANANA_3_UPSCALE_RESOLUTIONS`, `NANO_BANANA_3_UPSCALE_DEFAULT_RESOLUTION` and `nanoBanana3UpscaleResolution`, and `resolveUpscaleFactor` sends it no factor.

  Nano Banana 3 gets `outputFormats: ["auto", "png", "jpeg", "webp"]`. `auto`, its default, is the model's own pick (a JPEG, or a PNG with a transparent background), what it delivered before the setting existed. New in `@nodaro/shared/models`: `IMAGE_OUTPUT_FORMAT_AUTO`, `IMAGE_OUTPUT_FORMAT_REQUEST_VALUES` and `ImageOutputFormatRequest`, the `outputFormat` vocabulary a request may name (`IMAGE_OUTPUT_FORMAT_VALUES` stays the file formats). New in `@nodaro/shared/model-catalog`: `defaultOutputFormatOf`, the format a model writes when none is named. `TRANSPARENT_OUTPUT_FORMATS` adds `auto`, and `IMAGE_OUTPUT_FORMAT_LABELS` labels it "Auto".

- d487b3e: The model catalog can mark a video or image model as served only by a route (`routeOnly`): a model the platform has no request of its own for, offered only where a deployment's route carries it. Generate Video Pro's models (`GVP_SUPPORTED_PROVIDERS`) leave such a model out. No shipped model sets the flag yet.
- 69c4b5c: Add three models served only by a route (`routeOnly`) to the model catalog: Seedance 2.6 (`seedance-2-6`: 4-30 seconds at 720p, 1080p or 4K, text, frames or up to 30 / 10 / 10 references), Seedance 2.6 Flash (`seedance-2-6-flash`: 720p or 1080p, up to 10 / 5 / 5 references, plus an edit of one clip and Extend Video as `seedance-2-6-flash-extend`) and Muse Image 2 (`muse-image-2`, with its edit `muse-image-2-i2i`: 1K or 2K in eleven ratios, up to 10 reference images). A reference-video run of either Seedance 2.6 model is billed on at least 5/3 of its output seconds (`REF_VIDEO_MIN_BILLED_OUTPUT`, `refVideoMinBilledSec`). Seedance 2.6 Flash Extend is priced per exact second: its rate rows are the price of 2,000 seconds (`seedance-2-6-flash-extend:<resolution>:per-2000s`, whole-run ids `…:per-2000s:<billed seconds ÷ 2000>u`), and the seconds a provider's extend row prices are `seedanceExtendRateSeconds(provider)` (`SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER`; two on every other provider). `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain `audioNeedsVisual` (set on both Seedance 2.6 models): reference audio, or a voiced run's dialogue track, needs a frame, a reference image or a reference video beside it. A reference-video run of either that does not declare an edit renders its requested length (`refVideoRunRendersRequestedLength` answers true for them), so it is held and priced on that length, not its longest clip's. Catalog entries gain `pictureOnlyAspectRatios` (set on both Seedance 2.6 models: `{ adaptive: "16:9" }`): a ratio a model renders in the shape of a picture the run sends (a start or end frame, or a reference image), with the ratio a run that sends none is made at. `pictureOnlyAspectRatioAt(provider, ratio, pictured)` and `videoRunSendsPicture({ frame, referenceImages })` read it, and `videoAspectRatioThatRenders`, `normalizeModelInput` (context `pictured`) and `normalizeVideoRequestParams` (input `pictured`) apply it when told the run sends no picture; a caller that does not say keeps the ratio. Muse Image 2's edit joins `IMAGE_EDIT_PROVIDERS` (Edit Image, `POST /v1/edit-image`). Seedance 2.6 Flash is open on free credits; Seedance 2.6 is not. Their prompt guidance and wizard rows join `@nodaro/prompts`.
- fcc6d82: Seedance 2.5 HD (from draft) finishes a draft at 1080p or 4K. The `seedance-2-5-hd` catalog entry lists the resolutions `1080p` (the default) and `4k` and the 4K price rows (`seedance-2-5-hd:<N>s:4k`, and `-ref` for a draft with a reference video), so `normalizeNodeModelParams` now reads a Seedance 2.5 HD node's `targetResolution` as 1080p or 4K (any other value becomes 1080p, with an adjustment). New in `@nodaro/shared/model-catalog`: `SEEDANCE_DRAFT_FINALIZE_RESOLUTIONS`, the type `SeedanceDraftFinalizeSize`, `seedanceDraftFinalizeResolutionOf` (the size a `targetResolution` asks for), `seedanceDraftFinalizeResolutionOfCreditId`, and an optional size argument on `seedanceDraftFinalizeCreditId` (its 1080p ids are unchanged).
- a9db0eb: Seedream 5.5 (`seedream-5-5`, `seedream-5-5-i2i`) renders 3K: `SEEDREAM_5_5_RESOLUTIONS` is `["1K", "1.5K", "2K", "3K"]`, the default stays 2K, and the catalog prices `seedream-5-5:3K` and `seedream-5-5-i2i:3K:<N>ref`. `"3K"` joins `IMAGE_K_RESOLUTION_VALUES` and `IMAGE_RESOLUTION_VALUES` (labelled `3K (Ultra)`); on any other model `normalizeModelInput` moves it to a size that model lists, as any unlisted size.

  New catalog fields: `resolutionsByNameOnly` (sizes used only when a request names them: Seedream 5.5's 3K, so `imageResolutionFor8K` and an 8K request still land on 2K) and `nativeAutoAspect` (the sizes a model's own `"auto"` is taken at, and the ratio sent without a photo). Seedream 5.5's edit takes its own `"auto"` at 1K, 1.5K and 2K only: at 3K, `normalizeModelInput` turns `"auto"` into the listed ratio nearest the context's `sourceImage`, else `1:1`, reporting an `aspectRatio` adjustment, and never moves the size. New: `nativeAutoAspectRefusedAt`, `ratioForRefusedNativeAuto`, `SEEDREAM_5_5_NATIVE_AUTO_RESOLUTIONS`, `SEEDREAM_5_5_BY_NAME_ONLY_RESOLUTIONS`. `sourceImageSizeNeeded`, `autoAspectNeedsSourceImage` and `imageGenAutoAspectNeedsSourceImage` take the request's resolution as an optional last argument (field).

### Patch Changes

- 819f094: Muse Video 2.0 Extend is held per second of video sent and added, and charged for the seconds the model returns (decided 2026-12-20): `MUSE_EXTEND_BILLS_SOURCE_SECONDS` is now true, so a second of the source it sends counts as a second added on `muse-video-2-extend:720p:per-2s` in every quote and hold, as on the Seedance 2.5 extends. Its `MODEL_CATALOG` figures now name the holds of runs on a source of 10 seconds or more (`:10u`, `:7u`, `:20u`).

## 3.92.0

### Minor Changes

- 8048ad3: Billing: a plan's first-month price (`firstMonth`), plans off sale that still renew (`offSale`), whether an account may take the first month (`firstMonthEligible`), and the pricing page's comparison (`comparison`, with each maker's mark, `logoUrl`). The Starter plan is in the pipeline limits per plan.
- 982ebc9: Support Lite video analysis and duration-based quotes derived from Smart.

## 3.91.0

### Minor Changes

- d2e05ee: A tracked brand's or topic's row can now say what a deployment's external wallet said when it declined the row's scan. `TrackedCompetitor` and `TrackedTopic` may carry `lastScanWalletRefusal` beside `lastScanError`: the wallet's `reason`, and its `offer` with `actionUrl`, each present only when the wallet said it. A row without it is exactly as before.
- f83785d: Why a deployment's external wallet declined a run, and the next step it offers. The `402 external_wallet_denied` refusal may now carry three optional fields beside `code` and `message`: `reason` (`daily_cap`, `insufficient_funds`, `payg_cap`, `payg_payment` or `not_in_plan`), `offer` (`enable_payg` or `upgrade`) and `actionUrl`, the `https` address where the offer is taken (present only with `offer`). Each appears only when the wallet sent it and the server kept it; a refusal without them is exactly as before. A failed node's state carries the same fields as `walletRefusal`.

  This is part of the public API contract (the 402 envelope and the node state's wire shape):

  - `@nodaro/shared` (`@nodaro/shared/credits`): `EXTERNAL_WALLET_DENY_REASONS`, `EXTERNAL_WALLET_OFFERS`, `EXTERNAL_WALLET_ACTION_URL_MAX_LENGTH`, the types `ExternalWalletDenyReason`, `ExternalWalletOffer` and `ExternalWalletRefusal`, and the readers `isExternalWalletDenyReason`, `isExternalWalletOffer`, `externalWalletActionUrl`, `externalWalletRefusalOf` (the kept fields of a refusal's `error` object: known values only, an offer only beside an `https` link with no user name or password) and `hasExternalWalletRefusal`.
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `NodeExecutionStateWire.walletRefusal`.

- d1de349: Add Kling 4.5 Preview video generation and draft finalization to the model catalog, prompt choices and client.
- ed77e7e: Add LongCat Avatar 1.6 to Lip Sync with resolution-specific audio pricing and hundredth-second measurements. Use LipSyncParams to quote or run a LongCat portrait from the SDK.
- a793bdf: A deployment's own picker picture may carry a short clip. On a deployment that shows its own pictures (`catalogs.images: "own"`), a picker option it gave a clip for carries `imageClipUrl` on the REST replies (`GET /v1/catalogs`, `GET /v1/picker-catalogs/{nodeType}`): an absolute https address of the clip (`.mp4`, `.webm`, `.mov` or `.m4v`) on its media host, to play over `imageUrl` (looping, muted, only while on screen, with the picture shown until the clip plays and whenever it cannot). The MCP tool leaves it out, as it leaves out `imageLargeUrl`. Every other option, and every option on any other deployment, is exactly as before.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageClipUrl`.
  - `@nodaro/prompts`: `PickerOwnPicture.clipUrl` (`@nodaro/prompts/picker-art`), carried as `PickerOptionImage.clipUrl` when a srcset is asked for (`srcSet: true`, like `largeUrl`) and projected as `imageClipUrl`.
  - `@nodaro/sdk`: `ProjectedCatalogOption.imageClipUrl` (`client.catalogs.list()`) and `PickerOption.imageClipUrl` (`client.pickerCatalogs.get()`).

- eb323bd: Add PixVerse V7 video generation with text, first-frame and multimodal Fusion inputs.
- cb9b3ec: Add Suno V6.1 and V6.1 Wild music models and prompt guidance. Calls without a model still use V6 for music.
- 3b1e03c: Support optional Max Mode for Suno music requests and resolve the corresponding credit identifiers.
- 2e71df6: Support one MIDI reference in compatible Simple Mode music requests and workflow fields.
- 2a00289: A white-label deployment's surface profile may give its own words for a mini app and its own clips for the tiles of the apps-first menus. `RuntimeSurface["toolApps"]` (`@nodaro/shared/runtime-config`) gains `words` (by language, then by app id: any of `name`, `tagline`, `use` and `get`, each replacing the product's word) and `clips` (by the keys `pictures` uses, each 1 to 80 characters: an `https://` address of a `.mp4`, `.webm`, `.mov` or `.m4v` clip with no user name or password, played over the tile's picture). Both are `{}` when the deployment sets none, so every other surface reads exactly as before.

  - `toolAppWordsOf` and `toolAppClipsOf` read the two keys as the contract does (a word trimmed and 1 to 400 characters, a clip an https address of a clip file, at most 200); `appWordOf` reads one word, and `isTileClipAddress` says whether an address is a clip's.
  - `APP_WORD_FIELDS`, `MAX_APP_WORD`, `MAX_TILE_CLIPS`, `MAX_TILE_CLIP_KEY`, `MAX_TILE_CLIP_URL` and the types `AppWordField`, `SurfaceAppWords` and `SurfaceToolAppWords`.

- f83785d: What a deployment's external wallet said is now kept for a run's parts it declined, not only for a whole run. Each field below is optional and present only when the wallet said why (`reason`) or offered a next step (`offer` with `actionUrl`); a run the wallet did not decline reads exactly as before.

  - `@nodaro/shared` (`@nodaro/shared/nodes`): `RunResultRowStamp.walletRefusal`, on the row of a list run's item the wallet declined.
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `__listWalletRefusals` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (the editor's row-aligned copy of those refusals, never saved).
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `walletRefusal` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` (what the wallet said about a node's failed run, for the editor to say while the session lasts, never saved).
  - `@nodaro/shared` (`@nodaro/shared/workflow`): `WALLET_REFUSAL_DATA_KEYS`, `nodeDataWithoutWalletRefusals`, `nodeWithoutWalletRefusals` and `nodesWithoutWalletRefusals`, which take what a wallet said out of the places a run writes it into node data: the node's own `walletRefusal`, `failedClipsWalletRefusal` and `__listWalletRefusals`, a list row's stamp, a Clip Pack result and its declined clips, and a failed job's credits hint (`errorHint`), which keeps only its `kind` and `code`. A value of the same name anywhere else in node data (a field of a JSON result, a List item) is the workflow's own and is kept. `stripTransientRuntimeData` now applies it, so no save stores what a wallet said: it belongs to the person who ran the run, and a saved graph is what a published app or a template hands to others. A graph without those fields is saved exactly as before, every node the same object.
  - `@nodaro/shared` (`@nodaro/shared/edl`): `ClipPackFailedClip.walletRefusal` on each clip the wallet kept from being rendered, and `ClipPackOutputData.failedClipsWalletRefusal`, the first of them in the plan's order.
  - `@nodaro/sdk` (`pipelines`): `PipelineRecord.walletRefusal`, on `get()` while the pipeline is under way or failed and its newest finished step is one the wallet declined.

### Patch Changes

- 8dfbdaa: Show the one-second starting price and describe Smart video analysis by its output.

## 3.90.0

### Minor Changes

- 86ce9c1: LLM catalog: three GPT models are retired by their provider.

  - `gpt-5.4` and `gpt-5.5` are now answered by GPT-6.1 Sol. They leave every model picker and advertised list but stay in `LLM_MODEL_IDS`, so saved nodes and API calls naming them keep running. Their entries now describe GPT-6.1 Sol's call: its endpoint (`kieSlugOrModel: "gpt-6-1-sol"`, `kieServedAs: "gpt-6.1-sol"`), its Effort levels (`low` to `max`), reasoning on by default, no temperature, its output caps and its structured-output handling. A saved `none` effort (GPT-5.5 offered it) now runs at Auto, as it does on GPT-6.1 Sol, and the model still reasons there. GPT-5.4 gains `xhigh` and `max`.
  - `gpt-6-luna` is retired and nothing answers it. It stays in `LLM_MODEL_IDS`, so a request naming it is refused with a clear sentence ("GPT-6 Luna was retired by its provider. Pick another model.") rather than a validation error.

  New: `LlmModelDef.noLongerServed` (only together with `retired`) marks a model nothing serves any more. `isLlmModelNoLongerServed(id)` tells whether an id names one, and `llmNoLongerServedMessage(id)` returns its refusal sentence, built from the model's display name.

- 9320be3: Smart Video Analysis quotes each started second. Use buildVideoAnalysisCreditId with the source duration and request that identifier through modelCosts. Other analysis tiers retain their duration buckets.
- cd68c88: `VideoMaskRequest` (`POST /v1/video-mask`, `media.videoMask()`) takes two optional fields, both for the `sam-3.1` model only (`VIDEO_MASK_OBJECT_PROVIDERS`, `videoMaskTakesObjectFields`; with `sam-3` either is a 400): `objectMasks: true` keeps each subject's own mask beside the mask video — the job's output then carries `objects` (`VideoMaskObjectInfo[]`) and `objectMasksUrl`, a gzipped JSON file described by `VideoMaskObjectMasksFile`, or `objectMasks: "unavailable"` when the model answered without them — and `maxObjects` (`VIDEO_MASK_LIMITS.MAX_OBJECTS_MIN`–`MAX_OBJECTS_MAX`, 1–128) sets the most subjects the model follows in one request. Left out, a request and its output are exactly as before. `media.videoMask()` documents both.
- 67215f3: Video Remake: a third engine, `"nodaro-wave"` (Nodaro Wave), joins `NODARO_MOTION_ENGINES` and `CAST_SWAP_ENGINES`, with its name, its sizes (480p, 720p and 1080p, no draft) and an entry in every per-engine table. A deployment offers it only where it has switched it on.

  Per-run choices beside an engine now live in one table, `VIDEO_REMAKE_CHOICES`: the two Flash choices and `"nodaro-wave-prime"` (Nodaro Wave Prime), each with its engine, its kind (`VIDEO_REMAKE_CHOICE_KINDS`: `"flash"` or `"prime"`), its name, its sizes and its limits. Read it with `VIDEO_REMAKE_CHOICE_IDS`, `videoRemakeChoiceFrom`, `videoRemakeChoiceOf`, `videoRemakeChoicesOf` and `nodaroMotionEngineOfChoice` (types `VideoRemakeChoice`, `VideoRemakeChoiceId`, `VideoRemakeChoiceKind`). A choice is still never read as an engine by `castSwapEngineFrom`; `castSwapEngineOfRun` answers the engine of any choice.

  Every Flash export keeps its value. `videoRemakeFlashEngineOf` changes: its argument is now typed as the engines that have a Flash choice (`"nodaro-prism"` and `"nodaro-pulse"`), since Nodaro Wave has none, and it answers each of those as before. A call that passes it anything else without the type (Nodaro Wave, an unknown id) now answers `undefined`, where it used to answer `"nodaro-prism-flash"` for every value but `"nodaro-pulse"`. Ask `videoRemakeChoicesOf(engine)` for the choices of any engine. `castSwapEngineHasDraft` answers `false` for an id that is no engine, as before. `NODARO_MOTION_LEGACY_ENGINE_OF` has no key for Nodaro Wave, which never had another id, and `NODARO_MOTION_EARLIER_ENGINES_OF` lists none for it.

## 3.89.0

### Minor Changes

- 85c7b74: `LlmModelDef` gains `kieSchemaAlsoInPrompt`, set on ten of the GPT models the aggregator serves on its responses lane: a structured call on them carries its JSON Schema in the model's instructions as well as in the request's schema field, because that field was not applied on every call (measured 2026-12-14). `llmSendsSchema` is unchanged for every model; the schema's text in the instructions counts as input.
- ed730a6: VEO Extend (`veo-extend`) runs on VEO 3.1 Lite, the one tier the provider still serves: the catalog entry is no longer `docsHidden`, and its pricing is one row, `veo-extend` (a flat price per extension); the `veo-extend:quality` row is gone. Whether it is offered is the deployment's model switch on that row (`model_pricing.is_enabled`), which starts off: while it is off, `/v1/models` and the model menus leave it out, and a run is refused before any credits are held. New in `@nodaro/shared/models`: `VEO_EXTEND_TIER` (`"lite"`), `VEO_EXTEND_REQUEST_TIERS` (the tiers an Extend Video request may name: `lite`, and the retired `fast` and `quality`), `RETIRED_VEO_EXTEND_TIERS` (each retired tier with the tier it runs as), `readVeoExtendTier(value)` (Lite for none or a tier it knows, `null` for anything else) and `veoExtendTier(requested)`, which reads any of them, or none, as Lite, so a saved node or a request on `fast` or `quality` runs, and is priced, as Lite.

## 3.88.0

### Minor Changes

- 22c259c: Add GPT-6.3 Astra (`gpt-6.3-astra`) to the LLM registry: the flagship GPT, listed above GPT-6.2 Astra, which stays selectable as the previous flagship. It reads text, images and PDF documents, takes reasoning efforts `low` to `max`, and returns JSON Schema output. GPT-6.2 Astra and GPT-6.3 Astra are both served over the provider's streaming connection, so a run that sends a PDF without streaming no longer comes back empty. If the provider's stream itself carries no answer, the run fails with an error in place of an empty answer.

## 3.87.0

### Minor Changes

- e999dbf: Video Face Mesh: `VIDEO_FACE_MESH_RECIPE` is now `2026-12-14`. With a mask (`maskUrl`), the lines of a feature that something in front of the face covers are left out on the frames it is covered: the lip outline when a hand or a microphone is over the mouth, an eye's outline and its iris when something is over that eye. A feature counts as covered when less than half of its outline lies on the mask, held steady over a few frames so a line never flickers off for one frame. A face whose features are all in view draws exactly as before, and a request without a mask draws exactly as before. `VideoFaceMeshOutput` reports `framesWithLipsCovered` (with the lips drawn) and `framesWithEyesCovered` (with the eyes or irises drawn) for a request with a mask: the frames where a covered feature's lines were left out. `framesWithFaces` and `facesDrawn` count only faces that still got a line.
- 32205f5: "auto" with a photo on GPT Image 2's edit (`gpt-image-2-i2i`) now follows the photo's shape. The model's own auto turned a tall phone screenshot (512x1112, about 9:19.5) into 3:4, so `normalizeModelInput` now resolves "auto" from the source image's size there, as it does on GPT Image 2.6. It picks among the fifteen ratios the provider renders for this model, not only the six its menus offer, and takes the nearest one that renders at the size asked. That screenshot resolves to 9:21 at 1K (or with no size named) and to 1:2 at 2K and 4K, because 9:21 does not render at those sizes. The size, and so the price, is never moved by this. With no source image, or one whose size cannot be read, the model's own "auto" is still sent. A ratio named in a request is still held to the six listed ratios, and `aspectRatios` is unchanged, so no menu gains or loses an option.

  New optional catalog field `ModelCatalogEntry.autoAspectRatios`: a map from each ratio "auto" may resolve to onto the sizes it renders at. It is read only where "auto" is resolved from a photo, and is declared on `gpt-image-2-i2i` only. `GET /v1/models` and MCP `list_models` do not serve it.

- 08339ad: `veo3.1` (VEO 3.1 Fast) and `veo3` (VEO 3.1 Quality) are retired: the provider stopped serving both on 2026-12-09 and serves VEO 3.1 Lite only. They leave the model catalog, `IMAGE_TO_VIDEO_PROVIDERS` / `TEXT_TO_VIDEO_PROVIDERS`, `VEO_PROVIDERS`, `VEO_RESOLUTION_TIERED_PROVIDERS`, `PIPELINE_PINNABLE_VIDEO_MODELS`, the reference, audio, film-cost, output-canvas, quality-map and directive tables, and the model recommendations. `RETIRED_VIDEO_PROVIDERS` maps both to `veo3_lite`, so a saved node, an app run or an API call that names either runs, and is priced, as VEO 3.1 Lite (same lengths, ratios, sizes, end frame and audio). The Scene Director's `VIDEO_MODEL_CAPS` entry moves from `veo3.1` to `veo3_lite`, and the new `videoModelCapsOf(model)` reads a scene's stored model through the retired-id map. `estimateFilmCredits` and `mapShotIntentToProviderDirectives` read a retired id as the model it runs as. In `@nodaro/prompts`, the factory Generate Video presets that named `veo3.1` now name `veo3_lite`, and the VEO doctrine and prompt-wizard descriptions cover Lite only. The new `runningAllowedValues(field, values)` reads a published app's allowed values on a `provider` field the same way, and `isVeoProvider` reads a retired VEO id as VEO. The Scene Director's `veo3_lite` entry offers no `video_continuation`. The catalog's `veo-extend` (VEO Extend) is marked `docsHidden`: the provider retired both of its tiers, so it leaves the docs and the agent tools' model lists. Code that names the literal `"veo3"` or `"veo3.1"` as a member of those lists' types no longer compiles: pass it through `canonicalVideoProvider` or use `veo3_lite`.
- ed246eb: Trim Video, Loop Video and Combine Videos count their 5-second units on whole milliseconds. An output length worked out from decimal seconds (a cut's end less its start, a clip less its trims, copies of a clip, clips joined less their overlaps) could land a hair past a 5-second mark through floating-point arithmetic alone — a cut from 6.1 to 16.1 seconds came out at 10.000000000000002 seconds — and was then counted one unit more. `estimateTrimVideoCredits`, `estimateLoopVideoCredits`, `estimateCombineVideosCredits` and `estimateLoopTrimAddonCredits` now round the length to the millisecond before counting, so such a cut is 2 units, while a length genuinely past a mark (10.001 seconds) still counts the next one. The rule only ever lowers the plain count, and never below one unit for a positive length. It is exported as `startedLengthUnits(lengthSec, unitSec)` from `@nodaro/shared/credits` (new export), so the editor and the server count length-priced units with one rule; a unit that is not a whole number of milliseconds is counted the plain way.

### Patch Changes

- a12b34e: `dubbing.addLanguage()` and `DUBBING_ERROR_CODES` document that adding Hebrew to a regular dub can be refused with the platform's own retryable `probe_unavailable` (503) when the server could not read the dub's source just then.

## 3.86.0

### Minor Changes

- e59049f: Public contract: Mask Composite gains a fourth fill and a heavier blur.

  - `MASK_COMPOSITE_FILLS` (`@nodaro/shared/media`) gains `"solid"`: the masked area becomes one flat mid grey (`#808080`, a fixed colour with no setting of its own), through the same mask chain as `pixelate` and `blur` (invert, grow, feather and opacity all apply). Like them it takes no foreground, so `maskCompositeUsesForeground`, `maskCompositeLeadHandle` and `maskCompositeEffectiveAudioSource` treat it as a background fill, and `MaskCompositeFill` widens to include it.
  - `MASK_COMPOSITE_BOUNDS.BLUR_STRENGTH_PCT_MAX` goes from 5 to 20 (% of the frame width), so `resolveMaskCompositeSettings` now keeps a `blurStrengthPct` up to 20 and clamps only above it.

## 3.85.0

### Minor Changes

- e67cf15: `SurfaceAppExample` (`@nodaro/shared/runtime-config`) gains three optional fields for a video app's example: `beforeVideo` and `afterVideo`, the clip the run started from and the clip it made (each a path on the deployment's own site or an https address, by the same rule as `before` and `after`), and `phone: true` for an upright result. `parseRuntimeSurface` keeps each clip when it is such an address and leaves it out alone otherwise, and keeps `phone` only when it is `true`; an example without them reads exactly as before.

  `/config.js` gains one optional top-level key, `providerDetailsHidden: true`, for a deployment that hides its provider details from its admins and users: it is in `RUNTIME_CONFIG_KEYS` and on `NodaroRuntimeConfig`, and `parseRuntimeConfig` keeps it only when it is `true`.

## 3.84.0

### Minor Changes

- 0dfee2b: HappyWan and HappyWan Prime edit a video (`happywan`, `happywan-prime`): their catalog entries list the `v2v` mode and the `edit` reference task type, and both join `SEEDANCE_VIDEO_EDIT_PROVIDERS` (and so `VIDEO_TO_VIDEO_NODE_PROVIDERS`). A catalog entry that lists `edit` now carries `editSource`: the source clip lengths its edit accepts (Seedance 2.5 and Flash 4–30 s, HappyWan 2–45 s) and, on HappyWan, `oneVideo`, an edit of exactly one clip. New exports: `editSourceVideoSecFor()` (that window), `editTakesOneSourceVideo()` and `editSourceProblem()` (the sentence that refuses an edit sent several reference videos on such a model). `resolveSeedanceTaskType()` reads each model's own window, declares a HappyWan edit only with one reference video, and declares it for a clip of unknown length there (HappyWan's window is its own clip limits). `refVideoRunRendersRequestedLength()` takes an optional second argument, the run's reference task type: a declared edit renders its source clip's own length, so it answers `false` then.
- 072ec41: Extend Video on HappyWan and HappyWan Prime (`happywan-extend`, `happywan-prime-extend`): catalog entries (2–45 s added, 480p / 720p / 1080p) and two new `EXTEND_VIDEO_PROVIDERS` members, run as tail-recipe extends (`TailExtendProvider`) and priced per second sent and added like Seedance 2.5 Extend (`SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS`, rows `<provider>:<res>:per-2s`). New exports: `isHappyWanExtendProvider()` / `HappyWanExtendProvider`, and `SEEDANCE_EXTEND_SENT_SECOND_WEIGHT`, what a second sent counts against a second added per provider (1, and 0.6 on HappyWan Prime); `seedanceExtendUnits()` reads it, so a HappyWan Prime run's units are (sent × 0.6 + added) ÷ 2. `extendHasSoundSwitch()` is true for both.
- feb592c: HappyWan and HappyWan Prime (`happywan`, `happywan-prime`), Alibaba video models beside Wan 3.0: catalog entries (text or image to video, a first frame, a last frame or both, or up to 50 image / 10 video / 10 audio references; 2–45 s or a length the model picks, `autoDuration`; 480p / 720p / 1080p; adaptive or seven fixed ratios including 21:9; native audio; no seed) with per-second pricing rows, their reference and prompt limits, and their dropdown defaults. New exports: `isHappyWanProvider()` / `HAPPYWAN_PROVIDERS`; `speaksWan3Request()`, true for the models that take Wan 3.0's request shape (Wan 3.0 and HappyWan); `billsReferenceVideoInputPart()` and `REF_VIDEO_INPUT_PRICE_HEAD`, naming models whose reference-video seconds are priced as a part of their own beside the output's row; and `referenceVideoInputPartCreditId()`, the price id of that part. `billsReferenceVideoSeconds()` now includes both models. `videoRefWireCaps(provider)` names the longest reference image, video and audio lists a video request on a model may send: the model's own cap, never below `VIDEO_REF_LEGACY_WIRE_FLOOR` (30 / 10 / 10, the bound every model was held to before), so only HappyWan takes more (50 images). `VIDEO_REF_WIRE_MAX` is the longest of those on any model (today 50 / 10 / 10).
- 072ec41: Nano Banana 3 (`nano-banana-3`), Google's newest Nano Banana, one id for generation and editing: a catalog entry (up to 14 reference images; fourteen ratios plus `auto`; 1K / 2K / 4K / 8K, 1K by default; a background of `auto`, `opaque` or `transparent`; no seed) with pricing rows for each size, its prompt and reference limits, and its dropdown defaults. `buildCreditModelIdentifier()` names its 8K as `nano-banana-3:8K`; the pipeline image pin (`PIPELINE_PINNABLE_IMAGE_MODELS`) offers it.
- 072ec41: Seed Audio 1.5 on four audio nodes: `seed-audio-1-5` (Text to Dialogue: one prompt for a whole scene), `seed-audio-1-5-v2a` (Video SFX: a soundtrack with speech), `seed-audio-1-5-dubbing` (Dubbing: 30 target languages) and `seed-audio-1-5-separation` (Audio Separation). Adds the shared Seed Audio module (ids, limits, the dubbing languages, the per-second price ladders and their credit ids), their model catalog entries with three new model modes (`scene-audio`, `video-to-audio`, `separation`), and the provider lists `VIDEO_SFX_PROVIDERS`, `DUBBING_PROVIDERS` and `AUDIO_SEPARATION_PROVIDERS`.
- 51cb332: `voiceChangerProAnalyzeQuoteCreditId(seconds)` names the price of a Voice Changer Pro analyze of a clip that long (`voice-changer-pro-analyze:<seconds>s`), which the price lookups answer with the credits the analyze reserves; `parseVoiceChangerProAnalyzeQuoteCreditId` reads it back.

### Patch Changes

- 072ec41: HappyWan and HappyWan Prime have new per-second prices at every resolution, and HappyWan Prime Extend a new price for two seconds added; the catalog's HappyWan price rows follow.

## 3.83.0

### Minor Changes

- f201626: `OAUTH_SCOPES` and the `OAuthScope` type gain `editor:read` and `editor:write`: an OAuth app granted them can open a session with the person's video editor over MCP, read the open timeline and, with `editor:write`, edit it. Personal API keys are not given either scope.

## 3.82.0

### Minor Changes

- ad5cd9f: Wan 3.0 and Wan 3.0 Prime (`wan-3`, `wan-3-prime`) with reference videos: `billsReferenceVideoSeconds()` now includes them, and the new `billsReferenceVideoOnOutputLadder()` names models whose reference-video runs are billed the model's own per-second row for `ceil(output seconds + total reference-video seconds)`, at most 30. The new `refVideoRunRendersRequestedLength()` names models whose reference-video runs render exactly the requested length (Kling 4.0 and Wan 3.0). `VIDEO_REF_VIDEO_DURATION_LIMITS` gains rows for both Wan models (each clip 1–15 s, 15 s together) and a new optional `maxWithOutputSec` field (reference seconds plus output seconds, 30 s on Wan 3.0), which `checkRefVideoDurations()` checks when it is given the run's output seconds as a new optional third argument. Its refusal messages now show a measured length in hundredths, rounded away from the bound it broke (a 15.03 s clip reads "15.03s", never "15.0s").

### Patch Changes

- b561511: `MODEL_CATALOG` pricing rows: Wan 3.0 (`wan-3`) is cheaper, and Seedance 2.5 (`seedance-2-5`) lists a fixed price for its runs without a reference video at 480p, 720p and 1080p. A 5-second Wan 3.0 clip at 720p is charged 189 credits (was 220), and a 5-second Seedance 2.5 clip at 480p 264. MiniMax H3 video (`minimax-h3`) is now labelled "MiniMax H3" (was its id); its id and prices are unchanged.

## 3.81.0

### Minor Changes

- 791e8fd: `@nodaro/shared/pricing-page`: `PricingPageModel.resultKind` (additive, optional), only on a row whose `kind` is `"other"` (a tool: an upscale, a lip sync, a voice changer): what one result of it is, `"image"`, `"video"` or `"audio"`, or `null` where it is none of the three (a transcript, an analysis). Its type, `PricingPageResultKind`, is exported from `@nodaro/shared/pricing-page` and from the SDK's package entry beside the other pricing page types.
- 791e8fd: `@nodaro/shared/pricing-page`: `PricingPageSetting.from` (additive, optional), `"text"` or `"image"`, only on a request that names no setting of a model whose run from text and from an image are charged differently: which of the two the row prices. The full table lists such a request once for each; a card states the dearer, with no `from`. Its type, `PricingPageStartsFrom`, is exported beside the other pricing page types, and from the SDK. A request that names no setting now also reads as the request it is charged as (its size, length and level), where the page can word it.
- 452e1f3: New entry `@nodaro/shared/pricing-page`: the types of `GET /v1/billing/pricing-page` (`PricingPage` and its parts: the plans with their struck prices and what each includes, the credit packs, the custom amount, the models on the cards and in the full table with what each plan and pack makes of them, the starting values and the facts the page states), a wording type that carries one text for every page language and only the languages worded otherwise (`pricingPageTextIn` reads a language's wording), plus `pricingPageResults` (how many of a price some credits make, rounded down), `pricingPageCustomCredits` (the credits a custom amount buys at the packs' rate) and `pricingPageCharacterThousands` (a count of a characters rate in thousands of characters).
- 791e8fd: `@nodaro/shared/pricing-page`: a `minutes` unit carries `estimate` (additive, optional) where the minute is estimated, not measured: `{ from: "characters", charactersPerMinute: 1000 }`. The pricing page now shows a voice model priced by length per minute of voice with this unit, priced at exactly what a request of 1,000 characters is charged, its counts in minutes; word them as about that many. A minute is counted as `PRICING_PAGE_VOICE_CHARS_PER_MINUTE` (1,000) characters, deliberately more than a minute of speech usually holds, so a minute is never stated cheaper than it is. The constant and the type `PricingPageVoiceMinuteEstimate` are exported beside the other pricing page types, and the type from the SDK.
- 18da0f2: Song Mashup gets a Vocals choice, a price for each choice and a lines-per-turn setting.

  `@nodaro/shared/models` adds:

  - the limits `SUNO_MASHUP_LYRICS_MAX` (5000) and `SUNO_MASHUP_STYLE_MAX` (1000);
  - `SUNO_MASHUP_VOCALS` (`songs`, `song1`, `song2`, `music-only`, `lyrics`), its type `SunoMashupVocals` and `DEFAULT_SUNO_MASHUP_VOCALS` (`songs`);
  - `sunoMashupVocalsOf` (a stored value, read as the default when it is missing), `sunoMashupVocalsRefusal` (why a stored value that is set but none of the five cannot run), `sunoMashupVocalsRequested` (a request's choice, reading the older `lyrics` / `instrumental` spellings) and `sunoMashupSongOf`;
  - `SUNO_MASHUP_LINES_PER_TURN` (2, 4, 8), its type `SunoMashupLinesPerTurn`, `DEFAULT_SUNO_MASHUP_LINES_PER_TURN` (4), `sunoMashupLinesPerTurnOf` and `sunoMashupLinesPerTurnRefusal`: how many lines each song sings before the other takes over, when the two songs' own words take turns.

  `@nodaro/shared/credits` adds `sunoMashupCreditId` and `SUNO_MASHUP_CREDIT_IDS`, the price id of each Vocals choice: `suno-mashup` for `songs` (also what a request without a choice is charged), and `suno-mashup:song1`, `suno-mashup:song2`, `suno-mashup:music-only`, `suno-mashup:lyrics`.

  `@nodaro/sdk` types `client.nodes.run("suno-mashup", params)` with the new `SunoMashupParams`: the two songs, `vocals`, `linesPerTurn`, `lyrics`, `model`, `style`, `title` and `vocalGender`.

### Patch Changes

- 791e8fd: `MODEL_CATALOG`: Nano Banana 2 and 2.1 (`nano-banana-2`, `nano-banana-2-1`) and GPT Image 2 and 2.5 (`gpt-image-2`, `gpt-image-2-i2i`, `gpt-image-2-5-flare`, `gpt-image-2-5-flare-i2i`, `gpt-image-2-5-sunburst`, `gpt-image-2-5-sunburst-i2i`) declare `defaultResolution: "1K"`, the size a run that names none is sent at and the size their bare price is for. `GET /v1/models` and `list_models` serve it, and the pricing page states it for their default request. Nothing else changes: it was already the first size each offers, so the size an editor shows does not move.
- 35bdf1b: `@nodaro/shared/pricing-page`: `PRICING_PAGE_PLAN_ROWS_SHOWN` counts every row a plan card shows before "more", its big number (the first row) among them. The value is unchanged; the description of `planPlace` says the same.
- 1bcb6cd: The three Runway catalog entries (`runway-kie`, `runway-aleph`, `runway-extend`) are marked `docsHidden`: the provider they run through no longer serves Runway, so the model tables and the model lists built from the catalog (`modelIdsByKindMode`) leave them out. The entries, their capabilities and their prices are unchanged. `docsHidden`'s description now also names the other places that leave such a model out: the models the `extend_video` and `modify_video` MCP tools offer, and the per-model prompting advice in the node guides.

## 3.80.0

### Minor Changes

- 062f986: Kling 3.0 is priced per second at the mode it renders: `buildVideoCreditModelIdentifier` now returns `kling-3.0:<N>s:<720p|1080p|4k>[:audio]` (3–15 s, one id per second) instead of the 5 / 10 / 15 s tiers `kling-3.0:<5|10|15>s[:audio]`. The mode is the request's `mode` (`std` = 720p, `pro` = 1080p, `4K`), else the `resolution` it asks for (`720P` → std), else pro. New exports from `@nodaro/shared/models`: `KLING_3_PROVIDER`, `isKling3Provider`, `kling3RenderMode` (the mode a run renders at) and `kling3PricedResolution` (the price tier of that mode), and the type `Kling3Mode`.
- 295fe1d: Voices: a designed voice can be saved and used again.

  - `client.voices.saveDesign({ jobId, name })` saves the result of a completed `voices.design()` job as a voice of the account (`POST /v1/voice-clones/from-design`) and answers it as a `VoiceClone`: its `elevenlabsVoiceId` is the voice to pass to text to speech (`voiceType: "custom"`), the voice changer and Voice Changer Pro. No credits. Saving the same job again answers the voice already saved. It rejects with `403 paid_plan_required` on an account with no subscription where the deployment keeps saving for accounts with one (Nodaro Cloud: a free account, or one that only bought credits), `409 limit_reached` at the account's limit of saved designed voices, `409 monthly_limit_reached` when the account has saved as many times as it may in any 30 days, `410 preview_expired` when the design has to be run again, and `503 feature_disabled` where the deployment has not switched saved voices on.
  - `client.voices.savedVoicesStatus()` answers `{ enabled, upgradeRequired, limit, used }`: whether a designed voice can be saved on the deployment, whether the account needs a subscription first, and how much of the account's room is taken.
  - `client.voices.listClones()` now lists the saved designed voices beside the voices cloned before cloning was retired; each carries `source` (`"design"` or `"clone"`).
  - A `voices.design()` job does not carry a reusable voice id: until the job is saved, `output_data.generatedVoiceId` is a preview handle, and `saveDesign` is what makes a voice. The method comments said otherwise.
  - `GET /v1/voice-clones` (`listClones`, `savedVoicesStatus`) now asks an OAuth app for `assets:read`, and renaming or deleting a voice (`deleteClone`) for `assets:write`, as the favorite voices do. First-party sessions and personal API tokens are not affected.
  - Types `SaveDesignedVoiceInput`, `SavedVoicesStatus` and `VoiceCloneSource` (its values as `VOICE_CLONE_SOURCES`) in `@nodaro/shared/pipeline` and `@nodaro/sdk/voices`; `VoiceClone` gains the optional `source`.
  - `NODE_TYPE_EXECUTION_DATA_KEYS` (`@nodaro/shared/workflow`) gains a `voice-design` row, `savedVoices`: the voice each of the node's results was saved as is kept out of presets, templates and undo, like the results it describes.
  - CLI: `nodaro voice save <jobId> --name <name>` saves a design job and prints its `voice_id`; `nodaro voice list --clones` and `nodaro voice clones list` show a `kind` column (`designed` or `cloned`).

### Patch Changes

- 730aa81: Video Remake, Full Quality and trends: doc comments and the `nodaro trends run --example` help now state only the contract — the fields, values, refusals, prices and outcomes a caller sees. No type, export or value changed.

## 3.79.0

### Minor Changes

- 309516a: MAGI-2 (`magi-2`) changes how it is offered:

  - It takes no seed: its catalog entry sets `noSeed`, so `modelTakesSeed("magi-2")` is false. A seed a request still carries is ignored, never refused.
  - It is no longer offered in Generate Video Pro. The new catalog field `gvpExcluded` (a reason) leaves a model that meets the pro engine's bar out of `GVP_SUPPORTED_PROVIDERS`; MAGI-2 sets it because its runs may take no exact start frame, and Generate Video Pro chains its segments on exact frames. Its `modes` and `features` are unchanged, and it stays in Generate Video.
  - Its catalog prices are 40 credits a second of output video at 1080p (4 s 160, 5 s 200, 10 s 400, 15 s 600, 30 s 1200; the bare id is the 5 s price).
  - Its description and prompt tips say that a wired first (and last) frame guides the clip and is not guaranteed to be its exact first frame, and that there is no seed.

### Patch Changes

- 22f4985: MAGI-2 (`magi-2`) is priced per second of output video: 40 credits a second at 1080p (4 s 160, 5 s 200, 10 s 400, 15 s 600, 30 s 1200; the bare id is the 5 s price). Reference images, videos and audio do not change the price, on the default route or the alternate one. Its catalog description and its prompt doctrine say so.

## 3.78.1

### Patch Changes

- 9282ce8: Hebrew Color / Look catalog: six film-emulation tiles get names short enough to show whole on the tile (Technicolor, Technicolor מוקדם, Kodak Tri-X 400, Aerochrome, Fuji Instax, פילם פג תוקף). Their descriptions are unchanged.

## 3.78.0

### Minor Changes

- 3761931: The Long Image node (`long-image`) joins the node contracts as an image producer: its Image output is one picture, so it is an image source to every node that takes one. Nothing changes for any existing node.
- 6f20a46: The runtime config contract has an optional `storageOrigins` key: the https origins of the deployment's own storage that its download routes accept. `parseRuntimeConfig` keeps only the https origins it lists, and drops the key when there are none.

## 3.77.0

### Minor Changes

- 833fcda: MAGI-2 (`magi-2`), a new video model by Sand AI (the new `MODEL_MAKERS` id `sand-ai`): 1080p video with its sound in one pass, 4–30 s in whole seconds (default 5), from text, a first frame with an optional last frame, or up to 10 image / 5 video / 5 audio references (a prompt with reference audio alone works). It is in `IMAGE_TO_VIDEO_PROVIDERS` and `TEXT_TO_VIDEO_PROVIDERS`, priced per second by `buildVideoCreditModelIdentifier` as `magi-2:<N>s:1080p` (any resolution reads as 1080p), and offered on Generate Video Pro (keyframes). Its reference limits are in `VIDEO_REF_LIMITS_BY_PROVIDER` (a request over them is refused), `VIDEO_REF_VIDEO_DURATION_LIMITS` and `VIDEO_REF_AUDIO_RULES` (2–30 s a clip, 30 s together; other audio formats are converted to MP3), and `videoProviderFoldsLoneEndFrame("magi-2")` is true.

  New: `MAGI_2_PROVIDERS`, `isMagi2Provider`, `MAGI_2_RESOLUTION`, and `VIDEO_REF_VIDEO_FORMATS` with `refVideoFormatProblem` — the containers a model takes a reference video in (MAGI-2: MP4 or MOV), so a clip in another one is refused before anything is held.

## 3.76.0

### Minor Changes

- 5baf435: Seedance 2.5 renders native 4K. `MODEL_CATALOG["seedance-2-5"].resolutions` gains `"4k"` (with 8 s and 30 s 4K pricing anchors), and so does `seedance-2-5-extend`, whose 4K is offered only for a source that is already 4K (its short side 2160 pixels or more). `SEEDANCE_EXTEND_RATE_CREDIT_IDS` gains `"4k"` (`seedance-2-5-extend:4k:per-2s`).

  New in `@nodaro/shared/models`: `EXPLICIT_4K_ONLY_VIDEO_MODELS`, `FOUR_K_SPELLINGS`, `explicitFourKOf`, `fourKSpellingReason`, `isFourKResolution` and `resolutionsALooseRequestMayLandOn`. On Seedance 2.5 (and Seedance 2.5 Extend) only an explicit 4K renders 4K: `4k`, `2160p` or `UHD`, in any case, each read as `4k` by the normalizers, the price ids, Lip Sync and Extend, with an adjustment when it was another spelling. Otherwise `normalizeVideoRequestParams` still snaps a size the model does not list (`2k`, `1440p`) to 1080p, and `seedanceLipSyncResolution` sends such a size at 1080p, as before, rather than at the new top tier. `normalizeModelInput` and `normalizeVideoRequestParams` now keep `4k` on Seedance 2.5 instead of moving it.

## 3.75.0

### Minor Changes

- 0590952: Kling 4.0 (`kling-4`, `kling-4-keyframes`) renders 4K and takes an HDR setting, and offers the 4:3 aspect ratio. Both catalog entries list `resolutions: ["720p", "1080p", "4k"]`, the `4:3` ratio and the feature `hdr`, with a new catalog field `hdr: { resolutions, addonCreditPrefix }` (HDR at 1080p and 4K, priced as its own add-on). `normalizeKling4Resolution` now returns `"4k"` for a 4K request (it used to collapse it to 720p), so the credit identifiers price `kling-4:<N>s:4k` and `kling-4:<N>s:4k-ref`. Kling 4.0 Flash is unchanged.

  New: `VIDEO_DYNAMIC_RANGES`, the `VideoDynamicRange` type, `videoTakesHdr`, `videoRunsHdr`, `videoHdrResolution`, `videoHdrResolutionProblem` (with `VIDEO_HDR_RESOLUTION_CODE` and the `VideoHdrResolutionProblem` type: HDR at a size that does not render it is refused before anything is held) and `videoHdrAddonCreditId` (the add-on's `kling-4-hdr:<N>s:<res>` id on the output seconds). `normalizeModelInput` takes and returns `dynamicRange`: dropped on a model without the setting, an unknown value read as `sdr`, and HDR at 720p (or with no size) moves the size to 1080p; `MODEL_INPUT_ADJUSTMENT_FIELDS` gains `dynamicRange`. `normalizeNodeModelParams` holds a Generate Video node's stored `dynamicRange` the same way.

- 03126fc: `@nodaro/shared/runtime-config`: `toolApps.examples`, a white-label deployment's own before-and-after examples for its mini apps, by app id, for the app's page to show. Each example is `{ before, after }`, both an address `ownPictureAddress` accepts (a path on the site or an https address), with an optional `ask`, `title` and `text`. A key that is not an app id, a value that is not a list, an example without both pictures and an app left with no example are left out; an `ask`, `title` or `text` that is empty or over its limit is left out alone. `RuntimeSurface["toolApps"]` always carries `examples`, `{}` when the deployment gives none. Also the type `SurfaceAppExample` and the limits `MAX_APP_EXAMPLES`, `MAX_APP_EXAMPLE_ASK`, `MAX_APP_EXAMPLE_TITLE` and `MAX_APP_EXAMPLE_TEXT`; `MAX_TOOL_APPS` also bounds the apps that may have examples.

### Patch Changes

- 82b764f: Hebrew picker catalogs read as native Hebrew. The `he` sidecars of the picker catalogs (settings, lighting, lenses, poses, people, animals, vehicles, music, motions and the rest) were reviewed entry by entry: word-for-word translations and English word order rewritten, wrong meanings fixed, English left where Hebrew is natural replaced, gender agreement and pose names (action nouns) corrected, the same English word given the same Hebrew within a catalog, and the house typography applied (straight quotes, maqaf, the single ellipsis character). Ids, prompt hints and English text are unchanged.

## 3.74.0

### Minor Changes

- 5825df3: Kling Image 4.0 joins the catalog: `kling-image-4` (text to image) and `kling-image-4-i2i` (with input images, run by itself when images are added). Sizes `2K`, `4K` and `8K` (`defaultResolution` 2K, no 1K), eight ratios plus `auto`, up to 10 input items. It is priced by size, by each input item (a reference image or a named subject) and, for a set, by each image.

  `8K` joins `IMAGE_RESOLUTION_VALUES` and `IMAGE_K_RESOLUTION_VALUES`; on any other model `normalizeModelInput` moves it to a size that model lists. A catalog entry may declare `imageSet: { min, max }`: the model returns a coherent set of images from one task. `normalizeModelInput` takes and returns `imageSetCount`, keeping it only on such a model (and never on a masked edit), with an adjustment when it is dropped or moved (`MODEL_INPUT_ADJUSTMENT_FIELDS` gains `imageSetCount`). `buildCreditModelIdentifier` takes an optional eighth argument, the set's image count, and `resolveNormalizedImageGen` an `imageSetCount` option (returned when kept). New: the `KLING_IMAGE_4_*` constants, `isKlingImage4`, `isKlingImage4I2i`, `klingImage4CreditId`, `klingImage4Resolution`, `klingImage4SetCount` and `imageSetCountInputOf`.

  `klingImage4ItemsFromSubjects` and `klingImage4EstimatedItems` count a Kling Image 4.0 run's input items (a character's views grouped into one subject of at most 4, each image once); `pricedEstimatedImages` takes an optional graph (`ImageInputGraph`) to count them for an estimate.

- 0f58c36: `listModels({ mode: "lip-sync" })` lists every model the Lip Sync node takes: the lip-sync-mode models, then the video models the node runs a portrait and a voice through (`LIP_SYNC_PROVIDERS`: the Seedance 2 family, MiniMax Hailuo 3, LTX 2.5 Fast), each once. Every other mode filter, and every model's own `modes`, is unchanged. `@nodaro/shared/models` exports `portraitVideoLipSyncModels()`: the Lip Sync models that make a new clip from a portrait and a voice.
- 61d1f1f: Nodaro Video Upscale has two modes: `NODARO_VIDEO_UPSCALE_MODES` (`"transparent"`, `"sharp"`), `NODARO_VIDEO_UPSCALE_DEFAULT_MODE` (`"transparent"`) and `nodaroVideoUpscaleModeOf`, the one reading every lane uses (unset or unknown is transparent). Transparent also takes 720p (`NODARO_VIDEO_UPSCALE_TRANSPARENT_TIERS`, `nodaroVideoUpscaleTiersFor`, `nodaroVideoUpscaleModeTakes`, `NODARO_VIDEO_UPSCALE_MODE_BOX`, `nodaroVideoUpscaleBoxFor`: both modes deliver inside the tier's box, Transparent's 720p box being 1280×720). `videoUpscaleResolutionsFor` and `normalizeVideoUpscaleResolution` take an optional `mode`, so a sharp request for 720p is coerced to 1080p. The catalog entry lists 720p among its resolutions and describes both modes. A request that names no mode now runs transparent. `nodaroVideoUpscaleEffectiveMode(asked, transparentServes)` is the one decision every lane uses: an explicit mode is kept; with no mode, a clip Transparent cannot serve at the chosen tier (or an install that cannot run it) runs Sharp at Sharp's price. `nodaroVideoUpscaleQueuedModeOf` reads a queued or stored job, where no mode means Sharp (a job queued before modes existed).
- 61d1f1f: Video Upscale gains the `topaz-rhea` provider (Topaz's Rhea model): `VIDEO_UPSCALE_PROVIDERS` lists it, `TOPAZ_RHEA_VIDEO_UPSCALE_PROVIDER` and `isTopazRheaVideoUpscaleProvider` name it, and `MODEL_CATALOG` has its entry (`topaz-rhea`, 720p / 1080p / 4k, priced per second of the clip by target). The entry is `pickerHidden`: it is run by the platform and reachable by the API, and is not listed by `listModels` or offered by the editor. Required by the public API contract (the route's provider enum).
- 01b15d3: `@nodaro/shared/runtime-config`: `toolApps.apps`, the mini apps a white-label deployment offers, by id. Presence is what narrows: a list offers exactly its apps (each still only while the viewer may run it), `[]` none, and without the key every app the viewer may run is offered, as before. A value that is not a list reads as `[]`. `RuntimeSurface["toolApps"]` carries it only when the deployment set it. Also `isToolAppId` and the limit `MAX_TOOL_APPS`.
- 3ca2cde: `@nodaro/shared/runtime-config`: three surface keys for a deployment whose header is white-label, each absent unless the deployment sets it. `toolApps` (`menus`, `pages`, `pictures`): whether the tools app's mini apps are offered there, each switch on only for the literal `true`, and the deployment's own pictures by key. `worlds.soon`: worlds it will open later; `worldSoon` answers one, and `worldAllowed` now refuses it. `samples` (`image`, `video`): its own welcome samples, with the types `SurfaceSample` and `SurfaceVideoSample`. Also `ownPictureAddress` (a path on the site or an https address) and the limits `MAX_TOOL_APP_PICTURES`, `MAX_SURFACE_SAMPLES`, `MAX_VIDEO_SAMPLE_PROMPT` and `MAX_SAMPLE_REFERENCES`. `RuntimeSurface` always carries `toolApps` and `samples`, at their defaults when the deployment sets neither.

### Patch Changes

- 6f4e40e: `manualReferenceImages` reads the pictures attached to an image node by hand (`{ id, url }` entries, or the older single `referenceImageUrl`), and the Kling Image 4.0 estimate (`klingImage4EstimatedItems`) now counts them through it, so an uploaded reference is no longer left out of the estimate.

## 3.73.0

### Minor Changes

- b681717: New subpath `@nodaro/shared/free-video-limits`: the free-credit video limits rule, the same one the server refuses a run with (HTTP 402, code `free_video_limit`), so an app can lock the video options it would refuse before a run. `freeVideoModelLock`, `freeVideoDurationLock` and `freeVideoResolutionLock` judge one option, `freeVideoLock` a whole request; each answers a structured `FreeVideoLock` (`model`, `upscale`, `extend`, `shortest`, `auto`, `duration`, `resolution` or `size`, with the model's label) or `null`. Also `FREE_VIDEO_LIMITS_DEFAULTS`, the types `FreeVideoLimits`, `FreeVideoRequest` and `FreeVideoModelLockOptions`, and the rule's lists and helpers. The limits to judge against come from the server: `freeVideoLimits` on `GET /v1/user/credits` (present only while they apply to the account) or on the free plan of `GET /v1/billing/plans`. Every name is also exported from the root.
- e692c85: LLM catalog gains three models (`@nodaro/shared/llm-models`):

  - `gemini-4-neon` — Gemini 4 Neon, premium, vendor `google`, between Gemini 4 Hydrogen and Gemini 4 Carbon. Served on the aggregator only (no `directGeminiModel`, so no Advanced mode). Reasoning `low | medium | high | xhigh`, and it reasons by default (`none` runs at Auto, `max` at `xhigh`). It takes no temperature. It has no trusted structured-output mode, so it is not a `STRUCTURED_VISION_MODELS` member; its schema is sent as a hint (`structuredOutputHint`) and every answer is validated and re-asked. It reads images, video, audio and PDF (`file`) on the LLM nodes only (`LLM_NODE_ONLY_MEDIA_MODELS`), with `fileWire: { kie: "image-url" }`.
  - `gpt-6.2-sol` — GPT-6.2 Sol, premium, listed directly above `gpt-6.1-sol`.
  - `gpt-6.2-astra` — GPT-6.2 Astra, premium, the flagship GPT, listed directly above `gpt-6-astra`.

  Both GPT-6.2 models take reasoning `low | medium | high | xhigh | max` (no `none`), reason by default, take no temperature, return enforced structured output (`responses-json-schema`) and read images and PDF files (`fileWire: { kie: "input-file" }`).

  New registry field `maxAttachments` and helper `llmMaxAttachments(modelId)`: the most attachments (images, videos, audio clips and documents together) one call to a model may carry, where its provider documents a limit. Only `gemini-4-neon` declares one (10).

  Descriptions: `gpt-6-astra` now reads "Previous flagship GPT-6, deep reasoning" and `gpt-6.1-sol` "Previous GPT-6 Sol, thorough but slower". No feature default, role or tier of an existing entry changes.

- 0fea0d0: LTX 2.5 Fast makes a video from an audio clip: the catalog entry gains the `audio-to-video` feature and `drivingAudio` (the 2-20 s the endpoint takes), and `@nodaro/shared/credits` exports the rule such a run is priced by (`drivingAudioRun`, `drivingAudioQuoteId`, `drivingAudioMaxSec`): the clip's measured length rounded up to a whole second, one price row per second. A free-credit request can say it is audio-driven (`audioDriven`), and is then judged by the shortest audio clip the model takes.
- f4f9f3b: LTX 2.5 Fast joins `LIP_SYNC_PROVIDERS`: on the Lip Sync node it makes a talking clip from a portrait and a voice line, as long as the voice, priced and sent by the same audio-to-video rule as Generate Video's (`driving-audio.ts`). `@nodaro/shared/credits` exports `isDrivingAudioLipSyncProvider` and `drivingAudioLipSyncResolution` (the node's 720p by default, the model's own tiers as asked). The Lip Sync lever table lists it as taking a resolution and a seed, not fast mode.
- baacb23: A new KIE video model family in the catalog: **LTX 2.5 Fast** (`ltx-2.5-fast`) and **LTX 2.5 Pro** (`ltx-2.5-pro`), made by Lightricks. A different model from LTX 2.3 (`ltx-2.3-pro`, `ltx-2.3-fast`), which is unchanged.

  - Catalog entries: one id per tier over two provider endpoints, chosen by whether a start frame is connected (image-to-video keeps the frame's shape; text-to-video takes `16:9`, `9:16`, `1:1`, `3:2` or `2:3`). Picture and sound in one pass on every run (feature `audio`; `VIDEO_AUDIO_CAPABILITY` `{ mode: "ambient", alwaysOn: true, defaultOn: true }`, no switch, nothing priced or sent for it). Fast: 6–20 s in 2 s steps at `720p` / `1080p` / `1440p`; Pro: 6 / 8 / 10 s at `720p` / `1080p`. Declared defaults `1080p` (`defaultResolution`, `unlistedResolutionRendersAs`, `PRICING_DEFAULT_RESOLUTION`) and 10 s. Seeded, no end frame, prompts up to 5,000 characters. Listed in both `IMAGE_TO_VIDEO_PROVIDERS` and `TEXT_TO_VIDEO_PROVIDERS`, no `VIDEO_MODE_ALIASES` row.
  - New catalog fields: `frameRates` (the frame rates a video model renders, the first its default — LTX 2.5: 24, 25, 48, 50), `longClipLimit` (`{ maxSeconds, resolutions?, frameRates? }`: lengths past `maxSeconds` render only at the other resolutions and frame rates — LTX 2.5 Fast: 10 s at 1440p or 48 / 50 fps) and `noNegativePrompt` (the model takes no negative prompt: `applyVideoNegativePrompt` drops it instead of folding an `Avoid:` line).
  - New helpers: `videoFrameRateFor(modelId, fps)` and `videoDurationsAt(modelId, { resolution, fps })` (`@nodaro/shared/model-catalog`), `videoDurationCappedAt(provider, seconds, { resolution, fps })`, `LTX_2_5_PROVIDERS`, `isLtx25Provider()`, `LTX_2_5_DEFAULT_RESOLUTION`, `normalizeLtx25Resolution()` and type `Ltx25Provider` (`@nodaro/shared/models`).
  - Credit identifiers: `ltx-2.5-fast:<N>s:<resolution>` and `ltx-2.5-pro:<N>s:<resolution>`. `buildVideoCreditModelIdentifier` never names a row past a model's `longClipLimit` at the resolution it is given; `pricedVideoSelection` and `videoGenerationCreditId` take an optional `fps` and apply the frame-rate half of the limit (read only for a model that declares one, so every other model's identifiers are unchanged). `VIDEO_DURATION_TIERS`, `RESOLUTION_DURATION_PRICING`, `DURATION_PRICED_PROVIDERS` and `VIDEO_VARIABLE_PRICING` (`"duration+resolution"`) gain both ids.
  - Catalog field `aspectRatiosTextOnly`: the ratios apply to text-only runs, and a start frame keeps its own shape — `resolveFrameFitAspect` gives no crop target for such a model (LTX 2.5).
  - `MODEL_INPUT_ADJUSTMENT_FIELDS` gains `"fps"`, for a frame rate a request named and the model does not render.
  - `uiResolutionFill` / `uiDurationFill` return 1080p / 10 s for both ids; `QUALITY_MAP` maps low / mid / high to 720p / 1080p / 1440p (Fast) and 720p / 1080p / 1080p (Pro).

- d1b773e: New limits for Suno Add Vocals / Add Instrumental (`@nodaro/shared/models`): `SUNO_ADD_TRACK_PROMPT_MAX` (5000, the lyrics or vocal direction), `SUNO_ADD_TRACK_STYLE_MAX` (1000) and `SUNO_ADD_TRACK_NEGATIVE_MAX` (200, the styles to keep out).
- 2143bb3: Video Remake's Flash choices: Nodaro Prism Flash (`engine: "nodaro-prism-flash"`) and Nodaro Pulse Flash (`engine: "nodaro-pulse-flash"`), each its engine's run on the faster, lower-cost model of the same family at that model's own price, offered only where `styleChoice()` answers `flash` true for the engine (elsewhere a request naming one is refused 409 `flash_not_offered`). `@nodaro/shared/models` adds `VIDEO_REMAKE_FLASH_ENGINES`, `VIDEO_REMAKE_FLASH_ENGINE_NAMES`, `NODARO_MOTION_ENGINE_OF_FLASH`, `VIDEO_REMAKE_FLASH_RESOLUTIONS`, `videoRemakeFlashEngineOf`, `videoRemakeFlashEngineFrom` and `nodaroMotionEngineOfFlash`; the SDK adds `VideoRemakeFlashEngine` and `VideoRemakeEngineChoice` (taken by `run` / `estimate` and answered by `estimate()`), `VideoRemakeStyleChoice.flash`, and the error codes `flash_not_offered` and `flash_model_unsupported`; `castSwapEngineOfRun` reads a Flash choice as its engine's run.
- b7f2997: Voice Changer is priced by the length of its audio, as the server reads it before anything is held (a video's sound when the run is given a video): one unit of the new row `elevenlabs-voice-changer:per-10s` per started 10 seconds, at least one, for audio up to 5 minutes. New exports from `@nodaro/shared/credits`: `voiceChangerUnits`, `checkVoiceChangerLength` (refuses audio past 5 minutes), `voiceChangerEstimateUnits` (an estimate quotes the 5-minute price when the length is not known), `voiceChangerTooLongMessage` and the `VOICE_CHANGER_*` constants. The `elevenlabs-voice-changer` catalog entry now lists the per-10-second row; the flat `elevenlabs-voice-changer` row is unchanged.

### Patch Changes

- b7f2997: The `elevenlabs-dubbing` catalog entry lists the per-minute row dubbing is priced from.
- 6b5c7ca: The art style catalog's German translation now names every style: it gives "Ukiyo-e", "Glitch-Art" and "ASCII-Art" as explicit names.
- 8c4259a: The art style catalog's Spanish translation now names every style, in sentence case. It keeps the loanwords Spanish speakers use ("Anime", "Noir", "Cyberpunk", "Steampunk", "Vaporwave", "Ukiyo-e", "Pixel art", "Pop art", "Concept art", "Low poly", "Glitch art") as explicit names, and gives "Aguada de tinta", "Animación con plastilina", "Arte ASCII" and "Plano técnico" for ink wash, claymation, ASCII art and blueprint.
- 7ec10b6: Video Remake's Flash choices go by their full names: `VIDEO_REMAKE_FLASH_ENGINE_NAMES` now reads "Nodaro Prism Flash" and "Nodaro Pulse Flash", and the SDK's comments name them the same way. The engine ids (`nodaro-prism-flash`, `nodaro-pulse-flash`) are unchanged.

## 3.72.0

### Minor Changes

- a859468: `videoRemake.artStyles({ locale })` (`GET /v1/video-remake/art-styles`, public) lists the art styles the Video Remake page's art style picker offers, in its order: each `{ id, label, clipUrl, stillUrl }` (`VideoRemakeArtStyle`, also from `@nodaro/sdk/video-remake`). `id` is a run's `direction.style`, `label` the style's name in `locale` (English when left out, unknown, or not named in that language), `clipUrl` a short preview clip and `stillUrl` a still cut from it, both absolute. The list is empty on a deployment that does not show Nodaro's previews, or one without Video Remake or its art styles. No sign-in needed; the answer may be up to five minutes old.

  `@nodaro/shared/i18n` exports `STYLE_SIDECAR_LOADERS`: the `style` catalog's locale sidecars as lazy loaders for `registerSidecarLoaders`, for a host with no bundler glob of its own (a Node server). Each language stays its own chunk.

- 0602c24: The default Video to Video model is now Seedance 2.5 Edit (`seedance-2-5`), which edits the clip by instruction and keeps its length and aspect ratio. A `POST /v1/video-to-video` request, an MCP `modify_video` call, an SDK `nodes.run("video-to-video", …)` call or a Video to Video node that names no model runs it, including a node saved earlier with no model: it needs a prompt (the edit instruction) and a 4–30 second clip, renders at 480p unless a resolution is given, and is priced as a Seedance 2.5 edit. Wan 2.6 (`wan`) and Wan 2.6 Flash (`wan-flash`) stay selectable and unchanged; they make a new clip featuring the input video's subject and are no longer a default.

  `@nodaro/shared/models`: `DEFAULT_VIDEO_TO_VIDEO_PROVIDER` is `"seedance-2-5"`; new `videoToVideoProviderOf(named)` (the model a request or node runs on: the one it names, else the default) and `QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER` (`"wan"`: the model of a `video-to-video` job queued earlier with no provider).

  `@nodaro/prompts`: the six Video to Video look presets (Anime, Claymation, Cyberpunk Neon, Oil Painting, 3D Animated, Watercolor) run on `seedance-2-5`, and the node's preset group "Restyle Looks" is renamed "Looks"; the Wan prompt guidance points an edit at an edit model and a restyle at Video Remake.

  `@nodaro/sdk`: `VideoToVideoParams.provider` documents the new default. To restyle a clip (keep its motion, camera and timing, change the art style) use `client.videoRemake.run({ …, direction: { style } })`.

- ff7a56e: Wan 2.6 (`wan`) and Wan 2.6 Flash (`wan-flash`) are no longer listed as edit models. The catalog mode `v2v` lists the models that edit the clip they are given, and Wan 2.6 video-to-video makes a new clip featuring the input video's subject instead. `wan` now carries `modes: ["t2v"]` and `wan-flash` carries no mode, so neither is returned by `GET /v1/models?mode=v2v` or MCP `list_models` with `mode: "v2v"`, and a client that builds an "edit" list from that mode no longer offers them. `wan` keeps its text-to-video listing. Both remain Video to Video providers (`VIDEO_TO_VIDEO_PROVIDERS`): the node's menu still offers them and a request that names `provider: "wan"` or `"wan-flash"` runs as before, at the same price. The catalog label of `wan-flash` is now "Wan 2.6 Flash" (was "Wan Flash V2V"); its id is unchanged.

## 3.71.0

### Minor Changes

- 2b8f8b5: Audio Isolation is priced by the length of its audio, as the server reads it before anything is held: one unit of the new row `elevenlabs-isolation:per-10s` per started 10 seconds, at least one, for audio up to 30 minutes. New exports from `@nodaro/shared/credits`: `audioIsolationUnits`, `checkAudioIsolationLength` (refuses audio past 30 minutes), `audioIsolationEstimateUnits` (an estimate quotes the 30-minute price when the length is not known), `audioIsolationTooLongMessage` and the `AUDIO_ISOLATION_*` constants. The `elevenlabs-isolation` catalog entry now lists the per-10-second row.
- e1e0748: A brand can hold up to 100 search terms (`COMPETITOR_SEARCH_TERMS_MAX`, was 15), and the new `COMPETITOR_SCAN_SEARCH_LIMIT` (100) is the most searches one scan runs. A plan's cap on terms is unchanged; with no cap, what bounds a brand is the size of its scan: one search per account, plus one per platform for each term.
- f9f120e: Motion Transfer is priced from the length of its driving video as the server measures it. New exports from `@nodaro/shared/credits`: `motionTransferPrice` (the row a run reserves and, for a per-second rate, its units), `checkMotionTransferLength` (the 3-second minimum and each model's limit: 10 s on Kling while the character keeps the image's orientation, 30 s following the video's, 30 s on Wan Animate), `motionTransferBilledSeconds`, `motionTransferEstimatePrice` / `motionTransferEstimateSeconds` (an estimate quotes the orientation's limit when the length is not known), `motionTransferRateOf`, `motionTransferMaxSec`, `motionTransferOrientation`, and the `MOTION_TRANSFER_*` constants. Kling 3.0 at 720p is charged per second of the video through a new four-second row, `kling-3.0-motion:720p:per-4s`, listed in its catalog entry's pricing; every other model and size keeps its rows. `buildMotionCreditModelIdentifier` is unchanged and names the tier rows only.
- 2b8f8b5: Motion Transfer is charged per second of its motion video on every model and size. `MOTION_TRANSFER_SECOND_RATES` now gives Kling 2.6 (720p, 1080p), Kling 3.0 (720p, 1080p), Wan Animate Replace (480p, 580p, 720p) and Wan Animate Move (720p) a four-second row each (`motion-transfer:720p:per-4s`, `motion-transfer:1080p:per-4s`, `kling-3.0-motion:1080p:per-4s`, `wan-animate-replace:480p:per-4s`, `wan-animate-replace:580p:per-4s`, `wan-animate-replace:720p:per-4s`, `wan-animate-move:720p:per-4s`), listed in the catalog entries' pricing. Wan Animate is never charged below its flat price for the size: a rate names its `floorId`, and the new `motionTransferChargedPrice` / `motionTransferBaseCharge` pick the row a run is charged at (the floor row once when it is at least the per-second price, else the rate row × its units). `motionTransferRateOf` now always answers a rate (a model Motion Transfer does not have is priced as Kling 2.6), `motionTransferPrice` carries the `floorId`, and `MOTION_TRANSFER_RATE_IDS` lists each row once; `MOTION_TRANSFER_FLOOR_IDS` is new. Wan Animate Move runs at 720p, the only size it supports: its catalog entry lists `720p` alone, so `motionTransferResolution` (and `buildMotionCreditModelIdentifier`) move a 480p or 580p Move run to 720p.
- 9574d1f: The podcast use-case runs' results are typed (`@nodaro/shared/edl`): `ClipPackClip` and `ClipPackOutputData` (each clip's place in the recording: `sourceStartMs`, `sourceEndMs` and, for a clip cut from several stretches, `sourceSpans`), `ClipPackFailedClip` (`failedClipList`: the clips that could not be rendered, by name, in plan order), and `UseCaseSpeaker` with `TightenEpisodeOutputData` and `SpeakerLayoutOutputData` (`speakers`: each speaker's label, the name the request gave it and how long they talk). Every field is optional: a run that finished before them has none.
- 2b8f8b5: Video to Video on HappyHorse Edit and Wan 2.7 VideoEdit is priced by the length of the clip it edits, as the server reads it before anything is held. New exports from `@nodaro/shared/credits`: `videoToVideoClipPrice` (the row a run reserves and, for a rate, its units; Wan 2.7 VideoEdit is charged the larger of its flat row and its per-second rate), `checkVideoToVideoClipLength` (HappyHorse Edit takes 3–60 s, Wan 2.7 VideoEdit 2–10 s), `videoToVideoBilledSeconds` (HappyHorse Edit: every started half-second; Wan 2.7 VideoEdit: whole seconds of the clip it delivers), `videoToVideoEstimatePrice` / `videoToVideoEstimateSeconds` (an estimate quotes the model's longest clip when the length is not known), `videoToVideoSentResolution` (HappyHorse Edit runs and is priced at 720p unless 1080p is named), `videoToVideoClipRateOf`, `wanVideoEditRateFromSeconds`, `isClipPricedV2vProvider` and the `CLIP_PRICED_V2V_PROVIDERS`, `V2V_CLIP_RATES`, `V2V_CLIP_RATE_IDS`, `HAPPYHORSE_EDIT_*`, `WAN_VIDEOEDIT_*` constants. Three new four-second rows are listed in the catalog entries' pricing: `happyhorse-edit:720p:per-4s`, `happyhorse-edit:1080p:per-4s` and `wan-videoedit:1080p:per-4s`; the existing rows are unchanged.

### Patch Changes

- 21718eb: LatentSync's catalog rows list its new holds: 40 credits plus 4 per second of the audio-length tier (100 / 160 / 280 / 520 / 1240), in place of 4.5 per second. The charge is unchanged: a run is charged what it used.
- 6b43b7b: Replace Audio (Nodaro Cloud): `@nodaro/sdk` adds `media.replaceAudio(input, options?)` — `POST /v1/replace-audio`, keep a video's speech and replace its music (or all its sound) as one job, the music a file or a prompt — with the `ReplaceAudioInput`, `ReplaceAudioOutput` and `ReplaceAudioRunStep` types. `@nodaro/shared` counts the `replace-audio` node among the video producers, so its output connects wherever a video goes.
- e42ff95: Wan 2.6 video-to-video (`wan`, `wan-flash`) is described as what it does: it makes a new clip featuring the subject of the input video, in the scene the prompt describes, and does not edit or restyle the clip. The two catalog descriptions, the prompt wizard's capability line for `wan` and the Wan prompt doctrine say so; `wan`'s `useCases` lists `reference` in place of `restyle`. Wording only: no model, default or parameter changes.

## 3.70.0

### Minor Changes

- a3cfe3e: Competitor search terms and topic tracking (`@nodaro/shared/social`). A tracked brand can carry `searchTerms`: phrases or #hashtags that the searches for posts about it use instead of its name, and that a post must name to count as about it. A plan caps how many (`CompetitorListResult.limits`). `normalizeSearchTerms` cleans a list the way the server keeps it. `competitorScanSearches` counts one about-search per platform per term, and `competitorScanPages` the pages a scan runs. Scans are now charged per Social Search page at `COMPETITOR_SCAN_PAGE_CREDIT_ID`, summed, so a scan of more than twelve searches is priced in full; `competitorScanCreditId` is deprecated. New `topics` contract: `TrackedTopic`, `TopicListResult`, `CreateTopicInput`, `TopicDetail`, `TopicHistory`, `TopicCardsResult`, `TOPIC_PLATFORMS`, `TOPIC_POST_COUNTS` (20/40/60), `topicScanPages` and `TOPIC_SCAN_PAGE_CREDIT_ID`, for following a hashtag or phrase with no brand around it.
- d8be278: `gemini-4-hydrogen` now reads PDF files: its `LLM_MODALITY_CAPS` row gains `file: true`, so `llmAcceptsFiles("gemini-4-hydrogen")` is true and `LLM_FILE_MODELS` lists it beside `gpt-6.1-terra`. LLM Chat and `generate_text` take `referenceFileUrls` / `file_urls` on it, within the same limits (PDF only, up to 5 files, 6 MB and 100 pages in all).

  New in `@nodaro/shared/llm-models`:

  - `LlmModelDef.fileWire` (`LlmFileWire`): how a document is sent to a model on each lane that can serve it. Declared by exactly the models that read files.
  - `llmFileWire(modelId)`: that declaration, or `undefined` for a model that reads no files.

  The `file` cap is read by the LLM nodes only: it enrols the model in no other product. GPT-6.1 Terra's caps and behaviour are unchanged.

- eab674d: LatentSync (Lip Sync) is priced by the length of its audio and charged what the run used (`@nodaro/shared/credits`). It joins the models held by a length bucket (`isPerSecondLipSyncProvider`, `buildLipSyncCreditId` now returns `latentsync:<bucket>s`, `getLipSyncMaxAudioSeconds` is 300 for it), and the new `LIP_SYNC_CHARGED_AT_RUN_COST` / `isLipSyncChargedAtRunCost` name the models whose bucket row is a hold: the run is settled at what it used, below or above that hold. Its catalog entry lists the hold rows in place of the single price.
- 1a93a78: Suno Speech and Suno stem ids (`@nodaro/shared/models`). The new `suno-speech` node is an audio producer (its row in the unit contracts). Suno Separate's output now names the Suno ids of its stems: `SUNO_SEPARATE_ID_FIELDS` lists `sunoTaskId` (the separation's task) and `sunoStemIds` (each stem's or take's own id, by its result field), and `sunoSeparateHandleField` / `sunoSeparateHandleIds` give the result field and the `{ taskId, audioId }` pair behind a handle — what Suno Convert to WAV takes a stem by. A run that Demucs or the connected cloud delivered carries no stem ids.
- 7430094: Video Remake (formerly Nodaro Motion): its engines are Nodaro Prism and Nodaro Pulse, with the public ids `"nodaro-prism"` and `"nodaro-pulse"`. `NODARO_MOTION_ENGINES`, `NODARO_MOTION_ENGINE_NAMES`, `nodaroMotionEngineOf` and `nodaroMotionEngineFrom` answer them. Every earlier id is still read wherever an engine is read (`castSwapEngineFrom`, `CAST_SWAP_ENGINE_IDS_ACCEPTED`) and answered as the current one; `NODARO_MOTION_EARLIER_ENGINES_OF` lists each engine's earlier ids, newest first.

## 3.69.0

### Minor Changes

- d8585f8: `gemini-4-hydrogen` now reads video and audio (`LLM_MODALITY_CAPS`: `{ image: true, video: true, audio: true }`), so LLM Chat and `generate_text` take video and audio references on it.

  Its media caps are for the LLM nodes only. New exports in `@nodaro/shared/llm-models`:

  - `LLM_NODE_ONLY_MEDIA_MODELS`: the models whose video and audio caps enrol them in no other product. Today it lists `gemini-4-hydrogen`.
  - `readsMediaOnLlmNodesOnly(modelId)`: whether a model is in that list.
  - `readsVideoOutsideLlmNodes(modelId)` and `readsAudioOutsideLlmNodes(modelId)`: whether a model reads video (or audio) for a product other than the LLM nodes — its cap, less that list. A product that derives "the models that read video" asks these instead of the caps table.

  `VIDEO_ANALYSIS_LLM_MODELS` leaves those models out, so Gemini 4 Hydrogen is not a video-analysis model. No tier, price or stored `llmModel` passthrough reaches it. Every other model's caps and video-analysis membership are unchanged.

- 977e316: LLM catalog gains `gemini-4-hydrogen` (`@nodaro/shared/llm-models`): Gemini 4 Hydrogen, premium, vendor `google`, a fast multimodal Gemini 4 with a 1M-token context, taking text and image input.

  - Reasoning `low | medium | high | xhigh` on both lanes, and it reasons by default. There is no `none` level: a `none` request runs at Auto, and `max` runs at `xhigh`.
  - Served on the aggregator first, with Google's own API as its fallback and under Advanced mode.
  - It has no trusted structured-output mode, so it is not a `STRUCTURED_VISION_MODELS` member. Its schema is still sent on both lanes as a hint (`structuredOutputHint`), and every answer is validated and re-asked.
  - Image-only modality caps for now; it is not a video-analysis model.

  New registry field `directXhighThinking`: the model's own Google API takes thinking level `XHIGH`, so an `xhigh` effort on that lane is sent as `XHIGH`. Every other Gemini model still sends `HIGH` for `xhigh` and `max`.

  No feature default, role or existing entry changes.

- c237040: A new Extend Video provider: **Gemini Omni Flash 1.2 Extend** (`gemini-omni-flash-1-2-extend`), made by Google. It continues a 16:9 or 9:16 video from its last 10 seconds and joins the new seconds onto the original clip.

  - Catalog entry `gemini-omni-flash-1-2-extend` (mode `extend`): 3–10 s added (default 8), `360p` / `720p` / `1080p` / `4k`. It joins `EXTEND_VIDEO_PROVIDERS`, `TailExtendProvider` / `CatalogExtendProvider` (no reference images, no sound switch: its sound is always on) and `MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER` (20,000).
  - A run is charged per second of video sent and added, and is priced under ONE id that names both lengths and the resolution: `gemini-omni-flash-1-2-extend:<resolution>:sent-<S>s:added-<A>s`. New `geminiOmniExtendQuoteCreditId({ sourcePictureSec, duration, resolution })` builds it (the seconds sent counted as the charge counts them; no known source: the whole 10 s window), `parseGeminiOmniExtendQuoteCreditId()` reads it back, with the type `GeminiOmniExtendQuoteCreditIdParts`. `GET /v1/credits/model-cost` and `POST /v1/credits/model-costs` answer it with exactly what the run is charged. `tailExtendCreditId()` / `buildVideoCreditModelIdentifier()` name the whole-window id for this provider, and its catalog figures are such ids.

- cb7abbe: Gemini Omni Flash 1.2 (`gemini-omni-flash-1-2`) takes character references.

  - `VIDEO_REF_LIMITS_BY_PROVIDER["gemini-omni-flash-1-2"]` now declares `characters: 2`, so `videoCharacterRefCap()`, `videoCharacterRefProviders()` and `videoCharacterRefProblem()` accept up to two `characterReferences` on it. `VIDEO_CHARACTER_REFS_WIRE_MAX` is unchanged.
  - New optional limits key `charactersOutsideImageBudget`: the model's characters count toward no input budget. `videoCharacterRefProblem()` skips the 7-unit Gemini Omni budget for such a model and still refuses a start or end frame beside characters (with a sentence that says the platform does not combine them on that model) and a `voice` on a model with no `voices` cap.
  - New optional limits key `characterIdScope`: a scope the provider layer adds to its cached character ids, so an id minted for that model is never served to another. Set on Gemini Omni Flash 1.2.
  - The `character_voice_unsupported` message now names the models that take a pinned voice.

- dfc544b: A new Extend Video provider: **Seedance 2.5 Flash Extend** (`seedance-2-5-flash-extend`), made by ByteDance — Seedance 2.5 Extend's recipe on Seedance 2.5 Flash.

  - Catalog entry `seedance-2-5-flash-extend` (mode `extend`): 4–30 s added (default 8), `480p` / `720p` (no 1080p), listed at its default run (8 s added at 720p to a source of 10 s or more, `seedance-2-5-flash-extend:720p:per-2s:9u`). It joins `EXTEND_VIDEO_PROVIDERS`, `SeedanceExtendProvider` (reference images, the sound switch) and so `TailExtendProvider` / `CatalogExtendProvider`, and `MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER` (20,000).
  - It is priced like Seedance 2.5 Extend: per second of video sent and added, on its own two-second rate rows `seedance-2-5-flash-extend:<480p|720p>:per-2s`. New exports `SEEDANCE_EXTEND_SENT_PRICED_PROVIDERS` and `SEEDANCE_EXTEND_RATE_CREDIT_IDS_BY_PROVIDER` (each sent-priced provider's rows, read from its catalog resolutions); `SentPricedSeedanceExtendProvider` now names both providers, `isSeedanceExtendPricedBySecondsSent()` and `isSeedanceExtendRateCreditId()` answer for both, and `tailExtendCreditId()` / `buildVideoCreditModelIdentifier()` name the Flash whole-run quote.
  - `seedanceExtendRateCreditId()`, `seedanceExtendSourceCreditId()` and `seedanceExtendFullWindowCreditId()` take an optional trailing `provider` (default `seedance-2-5-extend`, so existing calls are unchanged). `SEEDANCE_EXTEND_SENT_PRICED_PROVIDER` and `SEEDANCE_EXTEND_RATE_CREDIT_IDS` keep naming Seedance 2.5 Extend.
  - New export `VIDEO_REF_VIDEO_PICTURE_LIMITS` (type `RefVideoPictureLimit`): the picture a model takes for a reference video — total pixels, width ÷ height and frames per second (Seedance 2.5 Flash: 409,600–927,408 pixels, 0.4–2.5, 24–60 fps). New `refVideoAspectProblem()`: why a model cannot take a reference video of a given size for its shape, as a sentence, or undefined.
  - New `SEEDANCE_EXTEND_MIN_SOURCE_SEC` and `seedanceExtendSourceRefused(provider, sourcePictureSec)`: the shortest source each sent-priced extend continues (1.8 s; 2 s on Seedance 2.5 Flash Extend). `seedanceExtendRefusesSource()` keeps answering for Seedance 2.5 Extend, and `seedanceExtendSourceCreditId()` names no id for a Flash source under 2 s.

- 4dfc210: A new KIE video model in the catalog: **Seedance 2.5 Flash** (`seedance-2-5-flash`), made by ByteDance — the faster, lower-cost tier of Seedance 2.5, listed beside it.

  - Catalog entry `seedance-2-5-flash`: modes `i2v`, `t2v` and `v2v` (a video edit by instruction, as on `seedance-2-5`), 4–30 s (default 8, Auto length accepted), `480p` / `720p` (an omitted resolution prices and renders 720p; no 1080p), aspect ratios as the Seedance 2 family with `adaptive` forced for a start frame or a start and end frame, native audio on by default, reference task types `reference` / `edit` / `extend`, no seed, prompts up to 20,480 characters. Price rows `seedance-2-5-flash:<N>s:<res>` and `…-ref` (a reference-video run, billed on input + output seconds), one per second.
  - It joins `SEEDANCE_2_PROVIDERS`, so it takes the family's frames, references and reference-video billing; its own limits are per-model rows: `VIDEO_REF_LIMITS_BY_PROVIDER` (10 images / 5 videos / 5 audio — new export `SEEDANCE_2_5_FLASH_REF_LIMITS`), `VIDEO_REF_VIDEO_DURATION_LIMITS` (2–30 s each, 30 s together), `VIDEO_REF_AUDIO_RULES` (2–30 s a clip and 30 s together; a clip that is not WAV or MP3 is converted to MP3 — new `RefAudioRule` fields `convertsTo` and `maxTotalSec`, and the check code `audio_total_too_long`), `FRAME_MODE_ADAPTIVE_ONLY_ASPECT`, `PRICING_DEFAULT_RESOLUTION` (720p) and `MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`.
  - It is a Seedance edit model (`SEEDANCE_VIDEO_EDIT_PROVIDERS`, `VIDEO_TO_VIDEO_NODE_PROVIDERS`) and a lip-sync model (`LIP_SYNC_PROVIDERS`, `SEEDANCE_LIP_SYNC_PROVIDERS`). It has no draft mode (`SEEDANCE_DRAFT_MODELS` is unchanged). It derives into `GVP_SUPPORTED_PROVIDERS`, `GVP_EXTEND_PROVIDERS` and `GVP_END_FRAME_PROVIDERS` (Generate Video Pro at 480p / 720p).
  - New exports `EDIT_VIDEO_PRO_HELD_BACK_PROVIDERS` and `isEditVideoProProvider()`: Edit Video Pro does not offer Seedance 2.5 Flash, while the rest of the Seedance 2 family stays on offer there.
  - New `requestRefusesOverLimit` on a `VIDEO_REF_LIMITS_BY_PROVIDER` row (set for Seedance 2.5 Flash), with `videoReferencesOverLimitProblem()` and `trimVideoReferencesToLimits()`: a direct request over the caps is refused, while the editor sends the first references up to them.
  - New `editVideoProProviderRefusal()`: an Edit Video Pro run on a model it does not offer is refused before it is priced.
  - New `seedanceLipSyncCreditId()`, `seedanceLipSyncResolution()`, `isSeedanceLipSyncProvider()` and `SEEDANCE_LIP_SYNC_SECONDS`: a Seedance Lip Sync run (no reference video) is priced on the model's plain 8-second row at the resolution it sends, a resolution the model does not render clamped to its top tier.
  - `checkRefAudioRules()` takes an optional `{ canConvert }`: where a converted copy cannot reach the provider, a clip outside the rule's formats is refused as before.
  - New `referenceAudioLipSyncCreditId()` and `MINIMAX_H3_LIP_SYNC_CREDIT_ID`: the one Lip Sync credit id for the models that take the voice line as reference audio — the Seedance family's plain 8-second row, and `minimax-h3:8s` for MiniMax Hailuo 3.

### Patch Changes

- 81d852e: `@nodaro/shared/models` exports `GROK_EXTEND_SOURCE_NODE_TYPES`: the video node types whose run Grok Extend can continue (Generate Video, Text to Video, Image to Video, set to a Grok Imagine model). It was a private copy in two places; the Grok Extend quote reads the same list as before.

## 3.68.0

### Minor Changes

- edc1b7d: Runtime config: how a deployment's own lists withhold what it offers, for a client to apply before the platform's per-viewer answer (`GET /v1/surface/availability`) has arrived or after it could not be read. `listsWithhold` and `listsSet` read an `allow` / `deny` pair (`surface.nodes`, `surface.models`); `nodeListsWithhold` is the node lists' rule (a whitelist never withholds a node in `ALLOW_LIST_EXEMPT_NODE_TYPES` by leaving it out, and a deny of the Voice Clone node withholds a one-off clone too); `worldOffered` says whether a world is offered by the profile's `worlds.allow` and the node types it runs. The platform applies the same rule.
- da4cd42: `estimateCombineVideosCredits` takes an optional `trimFramesPerSecond`: the frame rate a join's frame trims are cut at, when it is known. Without it the estimate keeps its 24 fps assumption.

  `estimateCombineVideosCredits` now takes the frame trims off only where two clips meet, as the join cuts them: the start of every clip but the first and the end of every clip but the last, `(trimStartFrames + trimEndFrames)` for each of the n − 1 joins, instead of for every clip. An estimate with frame trims can therefore be a little higher than before.

  `estimateCombineVideosCredits` takes an optional `transitions` list (per-join overrides, as Combine Videos takes them): each join takes off its own transition's overlap, the global one where none is set, at most 90% of the shortest clip, as the join renders it.

- da4cd42: The steps that measure their input and round with no grace of their own now hold and charge a measured length up to 0.05 seconds past a mark at that mark (`CLIP_PRICE_GRACE_SEC`, the same grace Mask Composite, Video Mask and Video Depth price by). New exports read it: `videoSfxHeldCreditId(measuredSec)` (Video SFX's rows), `pitchTempoHeldCreditId(measuredSec)` (Pitch & Tempo's minutes) and `lipSyncHeldSeconds(rate, measuredSec)` (a per-second-rate Lip Sync model). The quote functions (`videoSfxQuoteCreditId`, `pitchTempoQuoteCreditId`, `lipSyncEstimateSeconds`) still read a length exactly, so a quote is never below the charge of a file up to 0.05 seconds past it.

  `gracedMeasuredSec` (in `@nodaro/shared/media`): a measured length less the 0.05 s grace and float noise, the one arithmetic the held rows of Video SFX, Pitch & Tempo, Dubbing and OmniHuman 2.0 read.

- da4cd42: Nemotron 3.5 Transcribe: a run holds a measured file at its started minutes less one second, the same second its charge already forgives, so a file up to 1 second past a whole minute is held and charged as that minute. New exports: `NEMOTRON_UPWARD_GRACE_SEC` (1), `nemotronHeldMinutes(measuredSec)`, `nemotronTranscribeHeldCreditId(measuredSec)` and `addCaptionsNemotronHeldCreditId(measuredSec)` (Add Captions transcribing on Nemotron). The quote ids (`nemotronTranscribeQuoteCreditId`, `addCaptionsNemotronQuoteCreditId`) and the price of each per-minute id are unchanged.

### Patch Changes

- ba63f74: Catalog projection docs: on a deployment that shows its own pictures (`catalogs.images: "own"`), an option's `imageUrl` and `imageLargeUrl` may be a path on the deployment's own site (`/brand/…`) on the REST replies, resolved against the address the API was called at. The MCP tools give that path absolute.

## 3.67.0

### Minor Changes

- 9c5baa6: Edit with AI in a frame, through the `media` entry. The platform serves the Edit with AI panel at `AI_PANEL_PATH` (`/embed/edit-with-ai`), for a product that embeds the video editor (FreeCut) to frame beside it. The editor takes commands only from the page that frames it, so that page carries the panel's edit requests to the editor and the editor's answers back: `routeAiPanelMessage(event, context)` says where one message goes (or `null` when it is not the panel's), and `createAiPanelRelay({ host, panel, panelOrigin, editor, editorOrigin })` does it until disposed. An answer reaches the panel only for a request the panel made, and an import's buffers are handed over again. The panel and its host speak `NODARO_AI_PANEL_READY`, `NODARO_AI_PANEL_INIT` (`AiPanelInitPayload`: the editor's capabilities, the videos the host can give an address for as `AiPanelVideo`, the video the editor was opened on, and `project`, which the host changes when it starts a fresh project), `NODARO_AI_PANEL_LAYOUT` (`AiPanelLayoutPayload`) and `NODARO_AI_PANEL_CLOSE`; `aiPanelOffered(capabilities)` says whether an editor can be edited by the panel (`AI_PANEL_EDITOR_CAPABILITIES`). The editor's own edit messages are now named here too: `NODARO_GET_TIMELINE`, `NODARO_APPLY_OPS`, `NODARO_UNDO_EDIT`, `NODARO_PLAYBACK`, `NODARO_PRESENCE` and their answers `FREECUT_TIMELINE`, `FREECUT_OPS_RESULT`, `FREECUT_UNDO_RESULT`.

## 3.66.0

### Minor Changes

- dbd380c: The wire contract of a dub that is already made, through the `media` entry. `DubbingStructure` is what `GET /v1/dubbing/:jobId` answers: the original lines (`DubbingSourceSegment`), every language with its lines (`DubbingLanguage`, `DubbingLanguageStatus`, `DubbingSegment`), the speakers (`DubbingSpeaker`, `DubbingSpeakerVoice`), what can be done to the dub now (`DubbingCapabilities`) and what adding a language is charged (`DubbingAddLanguagePrice`). For the captions export (`GET /v1/dubbing/:jobId/captions`): `DubbingCaptionFormat` with `DUBBING_CAPTION_FORMATS` (`srt`, `vtt`) and `DUBBING_SOURCE_LANGUAGE` (`"source"`, the original speech). For adding a language (`POST /v1/dubbing/:jobId/languages`): `DubbingAddLanguageInput` (`targetLanguage`, and `confirmationId` for a dub made from a link) and `DubbingAddLanguageResult` (the `jobId` that delivers the language). `DubbingErrorCode` with `DUBBING_ERROR_CODES` lists the codes these calls refuse with, and `DUBBING_LANGUAGE_STATUSES` the states a language can be in.
- 1df1b24: A request over a model's image limit is refused on every model with a request image limit of its own, and a workflow run keeps its documented trim. `hasOwnRequestImageLimit(model)` says whether a model has such a limit (Seedream 5.5, GPT Image 2.6 Flare and Sunburst, MiniMax H3 Image, FLUX 3 Klein; a text-to-image id reads its edit model's). `refusesImagesOverLimitOn(model, run)`, with `run` an `ImageRunKind` (`"request"` or `"workflow"`), says whether that kind of run is refused past the limit rather than having images left out: a request on every model with its own limit, a workflow run only on a model whose catalog entry carries `refusesImagesOverLimit` (FLUX 3 Klein). Every model held to the default limit is unchanged. All three are exported from `@nodaro/shared/models`.

### Patch Changes

- 2dab02e: FLUX 3 Klein (`flux-3-klein`, `flux-3-klein-i2i`) declares its default size, `defaultResolution: "1K"`, so a client reads 1K from the catalog (`defaultResolutionFor`) rather than from the order of its sizes. A catalog entry can carry `refusesImagesOverLimit: true`: a run that would send the model more input images than `requestImageLimit` allows, a base image counted, is refused with a message saying how many to remove, and no image is left out to make it fit. Both FLUX 3 Klein ids carry it; every other model, Seedream 5.5 included, is unchanged. `refusesImagesOverLimit(model)` from `@nodaro/shared/models` reads it.
- b77923a: Kling 4.0 prices a character's video subject like an image subject, as Kling 4.0 Flash does: it adds no reference-video seconds and does not move a run onto the reference-video rate. The clip still counts toward the model's 5 videos, the videos' 30 s total and its 3–8 s limit. The `kling-4` row of `VIDEO_REF_LIMITS_BY_PROVIDER` no longer sets `videoCharactersBillAsReferenceVideo`, so no model sets it today. The field, `videoCharacterClipsBilledAsReferenceVideo` and `pricedReferenceVideoUrls` stay, for a model whose provider bills the clip as reference video.

## 3.65.0

### Minor Changes

- 564ee46: Google's Gemini speech models voice two-speaker dialogue: `gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts` and `gemini-2-5-pro-tts` join `DIALOGUE_PROVIDERS` under the same ids (their catalog `modes` are now `["tts", "dialogue"]`, one sheet and one price row for both); ElevenLabs v3 dialogue stays the default. `TtsCapabilities` gains `dialogueSpeakers` (the most distinct voices a script may use: 2 on Gemini) and `fillerWords` (3.8: filler words between two speakers on request). New dialogue helpers from `@nodaro/shared/models`: `dialogueMaxSpeakers`, `dialogueTakesFillerWords`, `dialogueVoicesOf`, `dialogueVoicesForModel` (each line's voice when the model and the voices were chosen apart: a Gemini model keeps the voices it speaks and moves the others onto its voices the script does not use yet, so two speakers stay two; an ElevenLabs model drops a Gemini voice), `dialogueLineStyleMaxChars` / `dialogueLineStyleFor` (3.8: a free-text style per line), `dialogueTakesSpeakerDirection` / `dialogueSpeakerDirectionFor` (3.1 / 2.5: a style, pace, accent and audio profile per speaker), `dialogueProblem` (the one check every dialogue door runs: the speaker limit, the model's own voices, the line style's length, a speaker's choices), `ELEVENLABS_DIALOGUE_MAX_VOICES`, and the types `DialogueRequestShape`, `DialogueProblem`. A dialogue's file: `TtsCapabilities.dialogueAnyOutputFormat` (Gemini: every `TTS_OUTPUT_FORMATS`), `dialogueOutputFormats(provider)` (the ElevenLabs dialogue models: the default MP3 only) and `dialogueOutputFormatFor(provider, value)`; `dialogueProblem` refuses a format the model does not deliver.
- 564ee46: A one-off voice clone on Gemini 3.8 Flash: `TtsCapabilities.replica` marks a model that clones a speaker's voice for one request from two recordings (`TtsReplica`: `sourceAudioUrl`, `consentAudioUrl`), nothing saved as a voice; `gemini-3-8-flash-tts` only. New: `ttsTakesReplica`, `replicaModels`, `replicaOf`, `ttsReplicaProblem` (from `@nodaro/shared/model-catalog`), `dialogueReplicaVoices` and `dialogueReplicaOf` (a dialogue's cloned speakers; `dialogueVoicesForModel` and `dialogueProblem` take them into account), and the limits `REPLICA_MAX_BYTES`, `REPLICA_SOURCE_MIN_SEC`, `REPLICA_SOURCE_MAX_SEC`, `REPLICA_CONSENT_MAX_SEC` and the sentence `REPLICA_CONSENT_SENTENCE` (from `@nodaro/shared/models`). An API or MCP clone carries its consent: `TtsReplicaRequest` (`consent: true`), `REPLICA_CONSENT_ATTESTATION` (the sentence the caller confirms, the editor checkbox's) and `replicaConsentProblem`.
- 564ee46: Google's Gemini text-to-speech models, one speaker: `gemini-3-8-flash-lite-tts`, `gemini-3-8-flash-tts`, `gemini-3-1-flash-tts` and `gemini-2-5-pro-tts` join `TTS_PROVIDERS` and the catalog (maker `google`, mode `tts`); ElevenLabs v4 stays the default. A speech model's capability sheet (`TtsCapabilities`) gains optional fields, absent on every existing model: `voices` and `defaultVoice` (a model that speaks only its own named voices — 70 on 3.8, grouped by use; 30 on 3.1 / 2.5), `tagSyntax: "angle"` and `tags` (3.8 writes its tone tags `<laugh>`, `<short pause>`, … from a closed list), `direction` (`TtsDirectionSheet`: free-text `styleDirection` on 3.8; a style, pace, accent and audio profile on 3.1 / 2.5) and `ratePer1kChars` (the model's length price is quoted per 1,000 characters). New helpers from `@nodaro/shared/model-catalog`: `ttsNamedVoices`, `ttsAcceptsVoice`, `ttsNamedVoiceFor`, `ttsVoiceForModel` (the voice a run on a model speaks when the model and the voice were chosen apart: a Gemini model's default for a voice not on its list, none for a Gemini voice on an ElevenLabs model), `ttsDirection`, `ttsDirectionFor`, `ttsDirectionProblem`, `ttsAngleTags`, and the types `TtsNamedVoice`, `TtsDirectionSheet`, `TtsDirectionValues`, `GeminiTtsVoiceGroup`. From `@nodaro/shared/models`: `GEMINI_TTS_VOICE_GROUPS`, `GEMINI_3_8_TTS_VOICES`, `GEMINI_3_1_TTS_VOICES`, `GEMINI_3_8_DEFAULT_VOICE`, `GEMINI_3_1_DEFAULT_VOICE`, `GEMINI_3_8_TONE_TAGS`, `GEMINI_3_1_TTS_STYLES`, `GEMINI_3_1_TTS_PACES`, `GEMINI_3_1_TTS_ACCENTS`, `GEMINI_TTS_MAX_CHARS`, `TTS_DIRECTION_MAX_CHARS`.

  Length pricing learns a rate row quoted per 1,000 characters, `<model>:per-1k-chars` (`SPEECH_PER_1K_CREDIT_SUFFIX`): the count is unchanged (started 100 characters, at least 8) and a request costs its hundreds × the row ÷ 10, rounded up once. `speechUnitCreditId(model)` names the row a model is charged at (per 100 or per 1,000), `speechRowUnits(model)` how many hundreds one row prices (1 or 10), `speechRowCredits(units, row, rowUnits)` and `speechCreditsFor(model, chars, row)` the base of a request. A request's quote id keeps one shape for every model, `<model>:per-100-chars:<N>u` (N in started hundreds), so a client that builds it with `speechQuoteCreditId(model, speechPriceUnits(chars))` quotes the new models unchanged; `parseSpeechQuoteCreditId` now also answers `rowUnits`, and `isSpeechLengthPriceId` / `speechLengthPriceModel` read a `:per-1k-chars` row too.

- af8d59a: Video subjects on Kling 4.0 and Kling 4.0 Flash: a character can be made from a short clip of itself.

  - `VideoCharacterReference.videoUrl` (optional): a 3–8 s single-shot clip of the character. On a model that takes video subjects the character is sent as a subject built from that clip. The clip rides as one of the run's reference videos, so it is measured, limited and billed exactly as a reference video.
  - New from `@nodaro/shared/video`:
    - `seatCharacterVideos({ provider, referenceVideoUrls, characterReferences })` returns the reference-video list with each character's clip added. It refuses, with a code and a sentence: a model that takes none, more clips than the model's cap, two characters on one clip, and reference videos plus clips over the model's video cap. On a model that takes video subjects, plain reference videos alone past its cap are refused too (`reference_videos_over_limit`), where a 6th one used to be left out silently.
    - `characterVideoUrls`, `videoCharacterVideoCap`, `videoCharacterVideoProviders`, and the `CharacterVideoSeatProblem` type.
    - `wiredCharacterSubjectClips(consumerId, nodes, edges, provider)`: the clips a Generate Video run sends as its characters' video subjects, read off the graph (a character that gives an image, the model's first characters, none on a model that takes no video subjects) — for an estimate that must name exactly the run's clips.
    - `characterReferencesFromWired` takes an optional map of clips by character slug.
  - New from `@nodaro/shared/models`:
    - `VIDEO_CHARACTER_CLIP_DURATION_LIMITS` (3–8 s on `kling-4` and `kling-4-flash`) and `checkCharacterClipDurations`. A character's clip must be measured to be accepted: one the probe could not read is refused as `character_video_unreadable`, where a plain reference video is not. A clip of the wrong length is refused with its measured length rounded up to hundredths ("8.03 s").
    - `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain `videoCharacters`, the most characters that may be made from a video (3 on both Kling 4.0 ids).
  - New from `@nodaro/shared/entities`: `wiredCharacterVideoUrls(consumerId, nodes, edges)`, the clip each Character node wired into a node carries (its `subjectVideoUrl`), by the slug it goes by.

- 70a48ec: Kling 4.0 Flash prices a character's video subject like an image subject: it adds no reference-video seconds and does not move a run onto the reference-video rate. The clip still counts toward the model's 5 videos and the videos' 2–20 s total. Kling 4.0 keeps pricing a video subject as a reference video.

  - `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain `videoCharactersBillAsReferenceVideo`, set on `kling-4`: the provider bills a video subject's clip as reference-video seconds. Absent, a video subject is priced like an image subject.
  - New from `@nodaro/shared/video`:
    - `videoCharacterClipsBilledAsReferenceVideo(provider)`, which reads that flag;
    - `pricedReferenceVideoUrls({ provider, referenceVideoUrls, characterReferences })`, the reference videos a run is priced on. It returns the sent list without the seats that are a character's clip, on a model that does not bill them, and returns the same value when nothing is removed.

- e53282b: LLM models that read documents. `LLM_MODALITY_CAPS` gains an optional `file` capability, declared on GPT-6.1 Terra alone (never derived for another model): it reads PDF files sent with the prompt. New exports from `@nodaro/shared/llm-models`: `llmAcceptsFiles(modelId)`, `LLM_FILE_MODELS`, the limits `LLM_REFERENCE_FILES_MAX` (5 files), `LLM_REFERENCE_FILES_MAX_TOTAL_BYTES` (6 MB in all), `LLM_REFERENCE_FILES_MAX_PAGES` (100 pages in all) and `LLM_REFERENCE_FILE_MIME_TYPES` (`application/pdf`), and the `LlmModalityCaps` type that `getLlmModalityCaps` now returns.
- d8f8e4a: `wiredCharacterNames`: two wired Character nodes with the same typed name in a script the mention slug cannot spell (two "マヤ", two "מאיה", two "마야") are now one character, as two "Maya" nodes already were. The second node takes the first one's `character-N` key and uses no number of its own. Names compare after Unicode NFKC normalisation and case folding, with runs of punctuation and spaces read as one separator.

  A name with a letter of another script is now keyed on that whole name, never on the Latin part the slug can spell. Before, different characters could merge: "マヤ 1" and "レオ 1" both went by `1`, and "マヤ A" went by `a`, the same as a character named "A". They are now different characters. Such a name keeps its own slug as its mention key while no other wired character claims that slug; otherwise it takes a `character-N` key, as a name the slug cannot spell does. A name whose letters are all Latin and that the slug can spell (accents included: "José" stays `jos`) is keyed by its slug exactly as before. An all-Latin name the slug cannot spell at all ("Ñ", "Ö") now follows the same-name rule as any name the slug cannot spell: two "Ñ" nodes are one character, while "Ñ" and "Ö" are two (before, every such node was a character of its own). New from `@nodaro/shared/entities`: `wiredCharacterSlug(names, nodeId, data)`, the slug a Character node goes by for the node it feeds ("" when it has none). `wiredCharacterKey` now reads it, so a node with a non-Latin name, wired only by its image pip, files its elements under the wired character with the same whole name, never under a character that shares only its Latin part. In the other direction, a Latin-named node wired only by its image pip ("A") is never filed under a wired character of another name that goes by its slug ("マヤ A", which is `a` while no other character claims it).

- 60b1f87: Video Analysis gains the `ultra` tier: `VIDEO_ANALYSIS_TIERS.ultra` resolves to `gemini-4-carbon`, `VIDEO_ANALYSIS_TIER_ORDER` lists it right after `smart`, and `VIDEO_ANALYSIS_TIER_LABELS.ultra` is "Ultra". The default tier stays `pro`. `gemini-4-carbon` now declares video and audio input in `LLM_MODALITY_CAPS` (it was image-only), which makes it a `VIDEO_ANALYSIS_LLM_MODELS` member and lets LLM Chat send it video and audio references.

  `VIDEO_ANALYSIS_BUCKET_CREDITS` gains the `video-analysis:gemini-4-carbon:<bucket>s` rows (349 / 375 / 1054 / 1745 base credits), above `mixed` and below `smart` in every bucket, and `MODEL_CATALOG` gains `gemini-4-carbon-video-analysis` ("Video Analysis (Ultra)"). No other price changes.

### Patch Changes

- b26c865: `grokExtendWiredSourceResolution(nodeId, nodes, edges, rerunIds?)` now quotes a Grok Extend from the clip the wired Grok Imagine node already made — the take its task (`kieTaskId`) names, which the run extends — instead of the node's current setting, and from the same fact the charge reads: the resolution that take's job recorded, which the result row carries as `recordedResolution`. `480p` (any case) → the 480p row; anything else, none, or no result naming the task (a result made before results recorded it, or a deleted one) → the 720p row, so a quote is never below the charge. A file's pixel size is never read. A node that has not run yet, or that makes a new clip in the quoted run (`rerunIds`, the nodes that run executes, frozen ones excluded), is quoted at its setting as before. Without `rerunIds` (one node's own price) nothing upstream runs again.
- e53282b: GPT-6.1 Terra's registry notes: the input its aggregator adds to every call is now counted at the ceiling it has been seen at, the same with or without an effort, so the model stays priced the same at every effort (not `effortPriced`). No API change.
- 8903a09: The `gemini-4-carbon-video-analysis` catalog entry (Video Analysis Ultra) no longer carries the `most-accurate` use-case tag, which Smart keeps. Its `useCases` now say what it is best for: `fast-cuts`, `many-people` and `no-invented-cuts`, beside `video-analysis`, `shot-list` and `premium`.

## 3.64.0

### Minor Changes

- b46bdac: Add Captions transcribes on Nemotron 3.5 Transcribe: `nemotron-3-5-transcribe` joins `CAPTION_TRANSCRIBE_LANES` (at the end) and so `CaptionTranscribeLane`. A caption render that transcribes on it is one charge, the Remotion render plus the video's started minutes, held as `add-captions:kinetic:nemotron:<N>m` (N = 1..60). New from `@nodaro/shared/credits`: `ADD_CAPTIONS_KINETIC_CREDIT_ID`, `ADD_CAPTIONS_NEMOTRON_ID_PREFIX`, `addCaptionsNemotronMinutesId`, `addCaptionsNemotronCreditId`, `addCaptionsNemotronQuoteCreditId` (an unknown length quotes 60 minutes), `parseAddCaptionsNemotronCreditId` and `addCaptionsNemotronBaseCredits`. New from `@nodaro/shared/captions`: `captionsNeedTranscription` (whether a caption render transcribes its audio) and `isStaticTextCaptionSource`, moved from the platform so every price of a caption run asks the same question. From `@nodaro/shared/nodes`: `transcribeNodeReturnsWords` (whether a Transcribe node's run returns word timings, as its data and the graph say: what a caption render downstream can take as its words).
- 68f8354: Grok joins Extend Video: **`grok-extend`**, a new `EXTEND_VIDEO_PROVIDERS` member with its own catalog entry (`MODEL_CATALOG["grok-extend"]`, made by xAI). It extends only a Grok Imagine video made from text or an image (`grok` / `grok-i2v`) on the same account, named by its task id, as the VEO and Runway extends are. It adds 6 or 10 seconds (default 6) at the source video's own resolution (480p or 720p), which is never a request lever; the result is Grok's video as it returns it. Its own catalog entry lets a deployment withhold or release it apart from Grok Imagine.

  - New in `@nodaro/shared/models`: `GROK_EXTEND_PROVIDER`, `GrokExtendProvider` and `isGrokExtendProvider()`; `GROK_EXTEND_SOURCE_MODELS` and `isGrokExtendSourceModel()`, the Grok Imagine video models it can extend (`grok`, `grok-i2v`). Grok is not a `CatalogExtendProvider` (its resolution is its source's).
  - New in `@nodaro/shared/credits`: `grokExtendSeconds(duration?)` (6 or 10, 6 when unset, any other length at the nearer of the two), `grokExtendCreditId(duration?, sourceResolution?)` (`grok-extend:<6|10>s:<480p|720p>`; any source resolution but `480p`, a source not known yet included, at the dearer 720p row), `grokExtendWiredSourceResolution(nodeId, nodes, edges)` (the source resolution a quote may use: `480p` only for a wired Grok Imagine video node set to 480p) and the `GrokExtendSourceResolution` type.
  - `buildVideoCreditModelIdentifier` prices `grok-extend` at the dearer 720p row: a resolution handed to it is never a Grok extension's.
  - `EXECUTION_DATA_KEYS` gains `outputKieTaskId`, the task an Extend or Upscale Video node's own run produced (its `kieTaskId` is the task it works on): run data, never undo, preset or template state.

- a4d8274: Kling 4 joins Extend Video: **`kling-4-extend`**, a new `EXTEND_VIDEO_PROVIDERS` member with its own catalog entry (`MODEL_CATALOG["kling-4-extend"]`, made by Kuaishou). It continues any video by URL the way the Seedance extend providers do: the source's last frame opens the new footage and its last seconds ride as the `@video_1` reference, then the two are stitched into one clip. 3–30 s added (default 5), at 720p or 1080p; its sound is always on, and it takes no reference images. Its own catalog entry lets a deployment withhold or release it apart from Kling 4.0 generation.

  - New in `@nodaro/shared/models`: `TailExtendProvider` (`seedance-2-5-extend`, `seedance-2-0-extend`, `kling-4-extend`) and `isTailExtendProvider()`, the Extend Video providers that continue a clip from its tail. `isSeedanceExtendProvider()` keeps answering for the two Seedance providers, whose own levers (reference images, the sound switch) Kling 4 does not have.
  - New in `@nodaro/shared/credits`: `tailExtendCreditId(provider, duration?, resolution?)` and `tailExtendResolution(provider, resolution?)`, the price row and render resolution of any tail-recipe extend: one row per second added and resolution (`kling-4-extend:<N>s:<720p|1080p>`, as well as the Seedance rows). A resolution the model does not render (`480p` on Kling 4) is priced and rendered at 720p. `seedanceExtendCreditId` and `seedanceExtendResolution` stay, deprecated, as the same builders for the Seedance providers.
  - `buildVideoCreditModelIdentifier` prices `kling-4-extend` on its own rows, as it does the Seedance extend providers.
  - `MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER["kling-4-extend"]` is 7869: Kling 4.0's 8000, less the room the run's own wording around the prompt takes, so a prompt at the cap reaches the model whole.

- 725cad1: PixVerse V6 joins Extend Video: **`pixverse-v6-extend`**, a new `EXTEND_VIDEO_PROVIDERS` member with its own catalog entry (`MODEL_CATALOG["pixverse-v6-extend"]`, made by PixVerse). It extends any video by URL natively: the whole source goes to PixVerse's own extend, and the run joins only the new seconds onto your original clip. 1–15 s added (default 5), at 360p, 540p, 720p or 1080p (default 720p), with a sound switch (on unless turned off); it takes no reference images. Its own catalog entry lets a deployment withhold or release it apart from PixVerse V6 Max.

  - New in `@nodaro/shared/models`: `PIXVERSE_V6_EXTEND_PROVIDER`, `PixverseExtendProvider` and `isPixverseExtendProvider()`; `CatalogExtendProvider` and `isCatalogExtendProvider()`, the Extend Video providers whose seconds added and resolution come from their own catalog entry and are priced one row per second and resolution (the tail recipes and PixVerse V6); `extendHasSoundSwitch()`, true for Seedance's and PixVerse V6's.
  - New in `@nodaro/shared/credits`: `pixverseExtendQuality(resolution?)` (360p / 540p / 720p / 1080p as asked, `480p` at the nearest offered, 540p, anything else at 720p) and `pixverseExtendCreditId(duration?, resolution?, generateAudio?)` (`pixverse-v6-extend:<N>s:<quality>`, `:audio` appended unless `generateAudio` is `false`); `catalogExtendResolution()` and `catalogExtendCreditId()`, one builder for every catalog extend provider.
  - `buildVideoCreditModelIdentifier` prices `pixverse-v6-extend` on its own rows, its sound read from `generateAudio`, else `sound`.
  - `MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER["pixverse-v6-extend"]` is 5000.

- e29fbbb: FLUX 3 Klein joins the catalog as a text-to-image id (`flux-3-klein`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`flux-3-klein-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images runs on the edit id (`T2I_TO_I2I_VARIANT`). It is the light model of FLUX 3 from Black Forest Labs, a different model from FLUX 2 Klein. It renders at `1K` (the default), `2K` or `4K` in nine aspect ratios, and the edit adds `auto`, listed last; both entries declare `strictAspectRatios`. It writes `png` (the default) or `jpeg` (`outputFormats`). An edit takes 1 to 10 images, a base image included, and it takes a seed. It is priced by size alone, the same on both ids, with no charge per reference image: `flux3KleinCreditId` builds `flux-3-klein:<size>` and, whenever an image is sent, `flux-3-klein-i2i:<size>`. New: the `FLUX_3_KLEIN_*` constants, `isFlux3Klein`, `isFlux3KleinI2i` and `flux3KleinResolution`, and `priceReadsInputImages`, true for a model whose price id reads the images a run sends (the models priced per input image, and FLUX 3 Klein): `pricedSentImages` now counts a base image for it too. The prompt wizard describes both new ids.

  `assembleImageInput` takes `reservedImageSeats`: seats of the model's reference limit another image of the run takes (a base image FLUX 3 Klein counts against its limit). A moodboard's style references fill only the seats left; 0, the default, changes nothing.

- 9ed060b: `LlmModelDef.kieSchemaInPrompt`: the KIE lane sends a structured call on this model no `response_format` and carries the schema in the system prompt instead, in the wire form that field sent; the model's `structuredOutputMode`, its trust and its direct lane are unchanged, and the direct lane is asked once when a call's KIE answers never validate. Set on `gemini-3.8-flash` and `gemini-3.7-flash` (served by the same KIE endpoint), whose KIE endpoint fails any request that carries `response_format`. `llmSendsSchema` counts a schema sent either way.
- d07e7f3: `MODEL_CATALOG` (`@nodaro/shared/model-catalog`) gains three Lip Sync models and three Suno versions. All were already accepted values of their routes and nodes; with an entry, a deployment's model allow list can name them, and `GET /v1/models` and MCP `list_models` list them.

  - Lip Sync (kind `video`, mode `lip-sync`, no size lever): `latentsync` (LatentSync, ByteDance), priced at its existing `latentsync` row; `heygen-lipsync-precision` (HeyGen Lipsync Precision) and `lipsync-2-pro` (Lipsync 2 Pro, Sync Labs), each priced at its existing rows: the bare id (the 5-minute ceiling) and the `:15s`, `:30s`, `:60s`, `:120s` and `:300s` duration buckets.
  - Suno (kind `audio`, mode `music`): `suno-v4_5plus`, `suno-v4_5all` and `suno-v4_5`, with `dataValue` `V4_5PLUS`, `V4_5ALL` and `V4_5`.

  `MODEL_MAKERS` gains `heygen` (HeyGen).

  `SUNO_VERSION_CREDIT_KEYS` (`@nodaro/shared/credits`) gains `V4_5PLUS` → `suno-v4_5plus`, `V4_5ALL` → `suno-v4_5all` and `V4_5` → `suno-v4_5`, so `sunoCreditType` prices a generate, cover or extend on one of them under its version's row instead of the operation's (`suno-generate`, `suno-cover`, `suno-extend`). The new rows carry the same price as the operation rows, so no run changes price. Only V4 still falls back to the operation's row.

- 62f0aaf: A video node's stored Seedance reference task type is held to the models the node runs. On a `generate-video`, `image-to-video`, `text-to-video` or `video-to-video` node, `referenceTaskType` is kept, the node returned as it came, while a model the node runs lists the value (`MODEL_CATALOG[id].referenceTaskTypes`, matched as `listedSeedanceTaskType` matches it; a node with several providers keeps it while any one lists it). Otherwise that key is removed, so the value can no longer sit unused on a model that ignores it and take effect when the node is later switched to one that reads it. `auto`, and any value no model lists, is removed too: Auto is the key left unset. A node that names no model is judged on the model its run uses by default. Nothing a run sends or is charged changes, since a run already ignores such a value.

  - New in `@nodaro/shared/nodes`: `withListedReferenceTaskTypes(nodes)`, that one rule over a stored graph. It removes only that key and nothing else, and returns the same array when no node changes (any value that is not an array is returned as it came). Every path that stores a workflow graph runs it.
  - `normalizeNodeModelParams` runs the same rule and reports each removal as an adjustment (`field: "referenceTaskType"`, `to: undefined`); `NodeParamAdjustment.field` now also names `"referenceTaskType"`.
  - New in `@nodaro/shared/pipeline`: `isCodecOwnedDocument(nodes, settings)`, whether a workflow document is one a server codec owns (a Studio settings block holding keyframes, sequences or settled jobs, or any node carrying `keyframeId`, `sequenceBinding` or the dependent-frames declaration), whose stored graph only the codec's writer may change. The editor and the server ask the same predicate.
  - New in `@nodaro/shared/models`: `LEGACY_VIDEO_NODE_DEFAULT_PROVIDER` (`"kling"`), the model an Image to Video or Text to Video node runs when it names none.

- 13f8275: Wav2Lip, VideoReTalking and SadTalker are retired from Lip Sync. `wav2lip`, `video-retalking` and `sadtalker` leave `LIP_SYNC_PROVIDERS` (and so the `LipSyncProvider` type) and `REPLICATE_LIP_SYNC_PROVIDERS`. `POST /v1/lip-sync` and a server-run workflow refuse a request or node that names one, before anything is reserved, with a `400 validation_error` whose message says the model is no longer available for Lip Sync and another Lip Sync model must be picked. No request is moved to another model.

  New in `@nodaro/shared/models`: `RETIRED_LIP_SYNC_PROVIDERS` (each retired id and the name it is shown by), `retiredLipSyncProviderName(provider)` and `retiredLipSyncProviderMessage(provider)` (the refusal's sentence). `VIDEO_INPUT_LIP_SYNC_PROVIDERS` and `FLEXIBLE_INPUT_LIP_SYNC_PROVIDERS` keep the retired ids, so a saved node on one keeps the inputs its connections attach to until another model is picked.

- f6944b4: Seedance 2.5 Extend (`seedance-2-5-extend`) is charged per second of the video it sends the model (the source's last 10 seconds, or all of a shorter source) plus the seconds it adds, rounded up once, on three rate rows, one per resolution, each the price of two seconds: `seedance-2-5-extend:720p:per-2s`, `seedance-2-5-extend:480p:per-2s` and `seedance-2-5-extend:1080p:per-2s`.

  - `tailExtendCreditId("seedance-2-5-extend", …)` and `buildVideoCreditModelIdentifier("seedance-2-5-extend" | "seedance-2-extend", …)` now return the whole-run quote id of the most a run of that length costs — the whole 10-second window sent: `seedance-2-5-extend:<resolution>:per-2s:<units>u`, units = (10 + seconds added) ÷ 2 (`seedance-2-5-extend:720p:per-2s:9u` for 8 seconds at 720p). The price lookups answer it at the rate row's current price, so a quote built on it is never below the charge. Seedance 2.0 Extend and Kling 4 Extend keep their per-length rows.
  - New exports in `@nodaro/shared/credits`: `seedanceExtendFullWindowCreditId`, `seedanceExtendRateCreditId`, `isSeedanceExtendPricedBySecondsSent`, `isSeedanceExtendRateCreditId`, `SEEDANCE_EXTEND_SENT_PRICED_PROVIDER`, `SEEDANCE_EXTEND_CONTEXT_MAX_SEC`, `SEEDANCE_EXTEND_RATE_SECONDS`, `SEEDANCE_EXTEND_RATE_CREDIT_IDS` and the type `SentPricedSeedanceExtendProvider` — the rate rows and quote ids a client prices an extend with.
  - The model-catalog price rows of Seedance 2.5 Extend list its default run (8 seconds added to a source of 10 seconds or more) at each resolution as whole-run quote ids, `seedance-2-5-extend:<resolution>:per-2s:9u`; `PriceVariant.identifier` may now be such an id (a rate's row × the units, as the price table prices it).
  - The earlier per-length ids (`seedance-2-5-extend:<N>s:<resolution>`) price no run; they are priced at the most a run of that length costs, so a client still naming them never quotes below the charge.

- 62f0aaf: New in `@nodaro/shared/credits`: `seedanceExtendSourceCreditId(sourcePictureSec, duration?, resolution?)`, the one id a Seedance 2.5 Extend run on a known source is charged. It is the whole-run quote `seedance-2-5-extend:<resolution>:per-2s:<units>u`, with units = (seconds of the source sent + seconds added) ÷ 2, by the rule the server charges the run by: the seconds sent are the source's last 10 seconds, or all of a shorter source, its picture length read by the container-overhang rule (8.04 s counts as 8 s, 8.3 s as 8.3 s). `GET /v1/credits/model-cost` and `POST /v1/credits/model-costs` answer it with exactly what that run is charged. A length not known or not readable (undefined, null, not a positive finite number) gives the full-window id, `seedanceExtendFullWindowCreditId`'s, which now reads the same rule and returns the same ids as before. A measured source shorter than the shortest the extend takes (`SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC`, 1.8 s) gives `undefined`, whatever the seconds added: the extend refuses that source, so no run on it is made or charged (`seedanceExtendRefusesSource` answers the same question).

  The seconds rule itself moves here from the private render rules, unchanged, so clients and the server read one rule: `seedanceExtendSentSec`, `seedanceExtendSourceSec`, `seedanceExtendAddedSec` and `seedanceExtendUnits`, with `seedanceExtendRefusesSource` beside them.

- bcf7072: `ModelCatalogEntry` gains `pickerHidden`: a model the platform runs on its own, never one a person or a client picks. Such an entry is left out of `listModels` (so `GET /v1/models` and MCP `list_models`), `buildModelTree` and `searchModelVariants` (the editor's Models tab and add-node search) and `modelIdsByKindMode` (even with `includeHidden`), and stays a model a deployment's restriction can name.

  `MODEL_CATALOG` gains `flux-lora-character` (Trained character (FLUX LoRA), Black Forest Labs, mode `t2i`, `pickerHidden`), priced at its existing `flux-lora-character` row: the model a Generate Image run switches to when its one character has a trained model. With an entry, a deployment's model allow list can withhold it; where it is withheld, a run does not switch and uses the character's reference pictures instead.

- 9ed060b: Video Analysis's `fast` tier resolves to `gemini-3.8-flash` (`VIDEO_ANALYSIS_TIERS.fast`): the provider stopped serving `gemini-3-flash`. `gemini-3.8-flash` gains video and audio input in `LLM_MODALITY_CAPS`, which makes it a `VIDEO_ANALYSIS_LLM_MODELS` member, and `gemini-3-flash` joins `VIDEO_ANALYSIS_LEGACY_MODELS` (`fast`), so a stored raw `llmModel: "gemini-3-flash"` keeps resolving and keeps its own price rows.

  `VIDEO_ANALYSIS_BUCKET_CREDITS` gains the `video-analysis:gemini-3.8-flash:<bucket>s` rows (186 / 193 / 534 / 880), and the `mixed` (275 / 298 / 748 / 1209) and `smart` (416 / 508 / 1280 / 2097) rows move with it, as their plans also run the fast model. `VIDEO_AUDIT_BUCKET_CREDITS`'s `video-audit:auto` family follows the fast row (401 / 483 / 1197 / 1953). Every other row is unchanged.

  `MODEL_CATALOG` gains `gemini-3.8-flash-video-analysis` ("Video Analysis (Fast)"), and `gemini-3-flash-video-analysis` is relabelled "Video Analysis (Fast — previous)".

## 3.63.0

### Minor Changes

- d789b04: `CONTAINER_OVERHANG_SEC` (`@nodaro/shared/video`): how far past a whole second a delivered clip's container may read without counting as longer (a quarter second; 8.04 s is an 8 s clip). The Seedance 2.5 draft finalize's billable seconds now read this one constant; every value is unchanged.
- d8d8088: `MODEL_CATALOG` (`@nodaro/shared/model-catalog`) gains `flux-fill` (FLUX Fill Pro, Black Forest Labs): kind `image`, mode `edit`, feature `mask`, priced at its existing `flux-fill` row. It was already an accepted `provider` of image-to-image and Modify Image (`IMAGE_I2I_PROVIDERS`, `MODIFY_IMAGE_PROVIDERS`) and a mask model (`I2I_MASK_SUPPORT`); with an entry, a deployment's model allow list can name it, and `GET /v1/models` and MCP `list_models` list it.

  It declares no aspect ratios, sizes or qualities: its result keeps the size of the image it is given. `normalizeModelInput` therefore drops a value a request carries for one of those levers, and reports it in `adjustments`, as it does for Ideogram Edit. What the model is sent and what a run costs do not change.

- 3d9832f: `NodaroLoadVideoPayload` (`@nodaro/shared/media`) takes an optional `saveExit`. `"video"` asks the editor's Save & Exit to render the timeline and answer with `FREECUT_EXPORT_COMPLETE`: the video and the project JSON. Absent or `"project"`, Save & Exit answers as it does today, with the project JSON alone.
- 12870e5: LLM catalog gains three models (`@nodaro/shared/llm-models`), all taking text and image input:

  - `kimi-k3.1-pro` (Kimi K3.1 Pro, premium, vendor `moonshot`): reasoning `low | high | max`, reasons by default, enforced structured output.
  - `gpt-6.1-terra` (GPT-6.1 Terra, standard, vendor `openai`): reasoning `low | medium | high | xhigh | max` (no `none`: a `none` request runs at Auto), enforced structured output. Its price depends on the effort a call sends (`effortPriced`).
  - `gemini-4-carbon` (Gemini 4 Carbon, premium, vendor `google`): reasoning `low | medium | high`, reasons by default, served on the aggregator first with Google's own API as its fallback (and under Advanced mode). It has no trusted structured-output mode, so it is not a `STRUCTURED_VISION_MODELS` member; its schema is still sent on both lanes as a hint (`structuredOutputHint`), and every answer is validated and re-asked. Image-only modality caps for now.

  New registry fields and helpers:

  - `structuredOutputHint` and `structuredWireMode(model)`: the wire field a structured call's schema goes in — the trusted `structuredOutputMode`, else the hint. Trust decisions keep reading `structuredOutputMode` alone. `llmSendsSchema(modelId, feature?)` says whether a structured call on a model sends its schema at all.
  - `effortBelowLowestSendsLowest`: a requested effort below the model's lowest level is sent as that level rather than dropped (Kimi K3 and Kimi K3.1 Pro: `none` sends `low`; Auto still sends nothing). `effectiveReasoningEffort` follows it.
  - `effortPriced` and the price key: on such a model `llmPriceKey` adds `:effort-<level>` naming the effort the call sends (`LLM_PRICE_KEY_EFFORT`; `LLM_PRICE_KEY_DIRECT` is `:direct`). Every other model's key is unchanged. `parseLlmPriceKeyModel` reads a key's model part back, and refuses any suffix no key carries.

  No feature default, role or existing entry changes.

- daf4108: Nemotron 3.5 Transcribe, a fourth transcription engine: `nemotron-3-5-transcribe` joins `TRANSCRIBE_PROVIDERS` and `TRANSCRIBE_LANES` (at the end: `elevenlabs-stt` stays first and the node default, `whisper` the route default) and the catalog (maker `nvidia`, a new `MODEL_MAKERS` entry; mode `stt`; priced per started minute of the file through a row that prices four minutes). It transcribes 40 languages, detected automatically, returns word timings with a speaker per word on request, and is the one engine that translates. `TRANSCRIBE_PROVIDER_CAPABILITIES` rows gain `translation`. New from `@nodaro/shared/models`: `TRANSCRIBE_TARGET_LANGUAGES` and `TranscribeTargetLanguage` (the languages it translates into, to or from English), `transcribeProvidersWithTranslation`, `transcribeLaneSupportsTranslation`, and `CAPTION_TRANSCRIBE_LANES` / `CaptionTranscribeLane` (the three lanes Add Captions transcribes on, unchanged). From `@nodaro/shared/nodes`: `transcribeTranslationRefusal` (the refusal every run surface gives: a translation on another engine, into a language it does not take, or beside word timings) and `transcribeTargetLanguageOf`; `transcribeWordTimestampsRefusal` takes an optional target language, and `findWordlessTranscriptFeeds` treats a translating node as wordless. From `@nodaro/shared/credits`: `NEMOTRON_TRANSCRIBE_ID`, `NEMOTRON_TRANSCRIBE_PRICING`, `nemotronTranscribeStartedMinutes`, `nemotronTranscribeCreditId`, `nemotronTranscribeQuoteCreditId`, `parseNemotronTranscribeCreditId` and `nemotronTranscribeBaseCredits`.
- 61e4620: Nodaro Video Upscale, a new Video Upscale provider: `nodaro-video-upscale` joins `VIDEO_UPSCALE_PROVIDERS` and the catalog (`ownLabel`, kind `video`, mode `video-upscale`, resolutions `1080p` / `2k` / `4k`, priced per second of the clip through one row per tier that prices four seconds). It upscales a clip of up to 60 seconds and 50 MB into a 1080p, 2K or 4K frame, keeping its shape, frame rate, length and sound. New exports from `@nodaro/shared/models`: `NODARO_VIDEO_UPSCALE_PROVIDER`, `NODARO_VIDEO_UPSCALE_TIERS`, `NODARO_VIDEO_UPSCALE_DEFAULT_TIER`, `NODARO_VIDEO_UPSCALE_BOX`, `NODARO_VIDEO_UPSCALE_MAX_SEC`, `NODARO_VIDEO_UPSCALE_MAX_BYTES`, `isNodaroVideoUpscaleTier`, `isNodaroVideoUpscaleProvider` and the `NodaroVideoUpscaleTier` type. From `@nodaro/shared/model-catalog`: `VIDEO_UPSCALE_RESOLUTIONS` (every provider's targets), `videoUpscaleModelOf`, `videoUpscaleResolutionsFor` and `normalizeVideoUpscaleResolution`, which coerces a Video Upscale target to one its provider takes for a provider whose catalog entry declares its resolutions (today Nodaro Video Upscale; a value it does not take becomes its 1080p default); `normalizeNodeModelParams` applies it to `video-upscale` nodes on that provider and leaves every other provider's node as it is.
- 65da2da: OmniHuman 2.0 joins the Lip Sync models as `omnihuman-2-0` (in `LIP_SYNC_PROVIDERS` and the model catalog), beside OmniHuman 1.5, which is unchanged. It animates one image from 4 to 300 seconds of audio at 720p and takes an optional prompt of up to 300 characters (`MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`); it has no resolution choice, fast mode or seed.

  It is charged per second of its audio at one rate, never by duration bucket. `LIP_SYNC_AUDIO_RATES` names each such model's one-second price row (`OMNIHUMAN_2_0_PER_SECOND_CREDIT_ID`, `omnihuman-2-0:per-second`) and its minimum and maximum seconds; `lipSyncAudioRateOf` reads it, `lipSyncBilledSeconds` gives the seconds a run is charged (the audio's length rounded up to a whole second, at least the minimum), `lipSyncEstimateSeconds` the seconds an estimate quotes, and `lipSyncFifteenSecondCreditId` the id of a 15-second run for any lip-sync model priced by its audio (`LIP_SYNC_UNMEASURED_ESTIMATE_SECONDS`). `isPerSecondLipSyncProvider` and `buildLipSyncCreditId` keep their bucketed models only. `LIP_SYNC_MAX_AUDIO_SECONDS` includes each rate model's maximum.

  `lipSyncLeversNotTaken`, `lipSyncTakesLever`, `lipSyncLeverClearPatch` and `withoutLipSyncLeversNotTaken` (`@nodaro/shared/models`) name the Lip Sync levers (`LIP_SYNC_MODEL_LEVERS`: resolution, fast mode, seed) a model does not take, so a node switched to it, or a request sent to it, carries none of them. Only OmniHuman 2.0 is listed; every other model keeps its levers.

- 9b7d47a: `ProjectedCatalogOption.imageLargeUrl` (the `GET /v1/catalogs` and `GET /v1/picker-catalogs/{nodeType}` option shape): the absolute URL of an option's enlarged picture, the larger version to show where a picker shows the option big. It is present only on a deployment that shows its own picker pictures (`catalogs.images: "own"`) and gave one for that option, on its media host like `imageUrl`; absent everywhere else, so a client that ignores it draws `imageUrl` as before.
- 2f72f88: A new KIE video model in the catalog: **PixVerse V6 Max** (`pixverse-v6-max`), made by PixVerse — a new maker, `pixverse` in `MODEL_MAKERS`.

  - Catalog entry `pixverse-v6-max`: one id over two provider endpoints, chosen by what is connected. A start frame runs image-to-video, where the image is the exact first frame and the clip takes its shape (no aspect ratio is sent); no image runs text-to-video at one of eight aspect ratios (`16:9`, `4:3`, `1:1`, `3:4`, `9:16`, `2:3`, `3:2`, `21:9`). Both modes, 1–15 s (default 5), `360p` / `540p` / `720p` / `1080p` with a declared default of `720p` (`defaultResolution`, `unlistedResolutionRendersAs`, `PRICING_DEFAULT_RESOLUTION`), a seed, no end frame, no reference images, videos or audio, prompts up to 5,000 characters. Feature `audio` only. Free credits treat it like any other video model: within their limits (360p, 1–4 s).
  - Native audio behind its own switch: `VIDEO_AUDIO_CAPABILITY["pixverse-v6-max"]` is `{ mode: "ambient", field: "generateAudioSwitch", affectsCost: true, defaultOn: true, readsGenerateAudio: true }`. `VideoAudioCapability` gains the field value `"generateAudioSwitch"` (written as `generate_audio_switch`) and the flag `readsGenerateAudio`. The model joins `AUDIO_ADDON_PROVIDERS`; its audio is the request's `sound`, else `generateAudio`, and a request that names neither renders and bills audio on.
  - One reading of a request's audio fields: new `videoAudioIntent(provider, { sound, generateAudio })` and `videoAudioPricedOn(provider, request)` (type `VideoAudioRequest`). `applyVideoAudioToggle` and `buildVideoCreditModelIdentifier` both resolve through it. Kling keeps reading `sound` alone and every other model `sound`, else `generateAudio`, as before.
  - Credit identifiers: `pixverse-v6-max:<N>s:<quality>` per second without audio and `pixverse-v6-max:<N>s:<quality>:audio` with it. `buildVideoCreditModelIdentifier`'s audio argument now also takes the whole audio request (`{ sound, generateAudio }`; a boolean is `sound`, as before), and it appends `:audio` after every other dimension; the Kling ids it builds (`kling-3.0:10s:audio`, `kling:5s:audio`) are unchanged. `videoGenerationCreditId` takes `generateAudio`. Any other quality bills (and is sent) as 720p. `VIDEO_VARIABLE_PRICING` gains the value `"duration+resolution+audio"`.
  - Generate Video Pro: the catalog field `gvpWithoutReferences` admits a model that takes a start frame but no reference images; `pixverse-v6-max` sets it and joins `GVP_SUPPORTED_PROVIDERS` (keyframes only, no end anchor). `resolveGvpAnchorWire(choice, provider?)` takes the model: a stored `"reference"` on such a model resolves to Auto.
  - New exports `PIXVERSE_V6_MAX_PROVIDER`, `isPixverseV6MaxProvider()`, `PIXVERSE_V6_MAX_DEFAULT_QUALITY` and `normalizePixverseV6MaxQuality()` (folds case, collapses anything else to 720p — the runner sends and the credit identifier bills through it).
  - `uiResolutionFill` / `uiDurationFill` return 720p / 5 s for `pixverse-v6-max`; `QUALITY_MAP` maps low / mid / high to 540p / 720p / 1080p.

- cee0b5a: A Seedance 2.5 draft now declares its reference task type. `resolveSeedanceTaskType` (`@nodaro/shared/models`) no longer drops a declaration on a draft: a `draft: true` request declares `reference`, `edit` or `extend`, and is forced to the same aspect ratio and length, exactly as the same request without Draft. The `draft` field of `SeedanceTaskTypeFacts` is now optional and deprecated: it is not read, and a caller that still passes it compiles unchanged.

  `@nodaro/sdk`: the `referenceTaskType` comments on `GenerateVideoParams` and `VideoToVideoParams` say that a draft takes the setting like any other run (at 480p). No type changes.

- 2a6d905: `MODEL_CATALOG` (`@nodaro/shared/model-catalog`) gains `wan-animate-move` (Wan Animate Move) and `wan-animate-replace` (Wan Animate Replace), both Alibaba: kind `video`, mode `motion-transfer`, sizes 480p / 580p / 720p (`defaultResolution` 720p), priced at their existing `wan-animate-move`, `…:580p`, `…:720p` rows (and the same for Replace). They were already accepted `provider` values of Motion Transfer (`MOTION_TRANSFER_PROVIDERS`); with an entry, a deployment's model allow list can name them, and `GET /v1/models` and MCP `list_models` list them.

  New: `motionTransferResolution(provider, resolution)` (`@nodaro/shared/credits`) — the size a Motion Transfer run is sent and charged at, with what moved (`adjustments`). A size the model does not have moves to its catalog `defaultResolution`: a Wan Animate request at 1080p runs, and is charged, as 720p. `buildMotionCreditModelIdentifier` prices through it, so `buildMotionCreditModelIdentifier("wan-animate-move", "1080p")` is now `wan-animate-move:720p` (it was the 480p row `wan-animate-move`). The Kling motion options are sent the size they name, as before, and their ids are unchanged. `normalizeNodeModelParams` applies the same rule to a Motion Transfer node's `resolution`.

### Patch Changes

- a809415: `NodaroRuntimeConfig` documents a deployment that gives the app's pages their own host without moving them. `flowUiOrigin` and `linkOrigin` can now arrive without `legacyUiHosts`: every host keeps serving the pages, and a browser's saved settings carry over to the Flow host. A page calls the API same-origin, and developer-facing links name `linkOrigin`, only once `legacyUiHosts` is there too. No type or value changes.
- ab47f4c: `gpt-6.1-terra` no longer carries `effortPriced`: its price does not depend on the effort a call sends, so its price key is the bare `<feature>:gpt-6.1-terra` at every effort. The `effortPriced` flag, the `:effort-<level>` key suffix and `parseLlmPriceKeyModel` stay for any model whose price does.

## 3.62.0

### Minor Changes

- ef1c692: New `wiredCharacterNames()` / `wiredCharacterNamesOf()` (with `characterOwnName()`, `wiredCharacterBySlug()`, `wiredCharacterKey()`, `aliasRetiredCharacterMentions()`, `CHARACTER_NODE_DEFAULT_LABEL`) and `entityImageUrl()`: what each Character node wired into one node is called, and the one image it sends. A node keeps the name it was given (its `characterName`, else a label someone typed); one still carrying the default label "Character Asset" is unnamed, and each unnamed node is its own character, "Character 1", "Character 2", … in wire order, skipping a number another wired character is already called. A typed name the mention slug cannot spell ("マヤ") is kept as typed and keyed `character-N` from the same sequence. A mention saved as `@character-asset:N` or `@character:N` reads as the only unnamed character wired in, and stays plain text when there are several. A character's portrait is the image its node outputs (`entityImageUrl`: the starred default asset, else the active result, else the source image). The editor's Run, the workflow run and the editor's panels all read these, so every path names the same characters the same way and sends one image for each.
- cfb554e: Extend Video runs Seedance as two providers, one per model: `seedance-2-5-extend` (Seedance 2.5, 4–30 s added) and `seedance-2-0-extend` (Seedance 2.0, 4–15 s added). Both are in `EXTEND_VIDEO_PROVIDERS` and in `MODEL_CATALOG` with their own durations, resolutions and price rows. The earlier single id `seedance-2-extend` is retired (`RETIRED_VIDEO_PROVIDERS`): `canonicalVideoProvider` maps it to `seedance-2-5-extend`, so a saved or sent `seedance-2-extend` keeps working and runs, and is priced, as Seedance 2.5. Code that names the literal `"seedance-2-extend"` as an `ExtendVideoProvider` no longer compiles: pass it through `canonicalVideoProvider` or use `seedance-2-5-extend`.

  New in `@nodaro/shared/models`: `SeedanceExtendProvider` and `isSeedanceExtendProvider`. New in `@nodaro/shared/credits`: `seedanceExtendCreditId(provider, duration?, resolution?)`, the credit identifier a Seedance extend is priced at — one row per second added and resolution for each model (`seedance-2-5-extend:<N>s:<res>`, `seedance-2-0-extend:<N>s:<res>`) — and `seedanceExtendResolution(provider, resolution?)`, the resolution that row is priced at and the run renders at (the requested one when the model offers it, else 720p). `buildVideoCreditModelIdentifier` prices both Seedance extend providers, and the retired id, through it, so it never returns a bare, unpriced extend id. Seedance 2.0 Extend is no longer priced on the `seedance-2-extend:<tier>:<res>` length tiers. `DURATION_PRICED_PROVIDERS` and `RESOLUTION_DURATION_PRICING` no longer list `seedance-2-extend` (no price is read through those keys); `VIDEO_DURATION_TIERS["seedance-2-extend"]` stays, unread, beside the earlier rows it describes.

  `@nodaro/prompts`: the prompt wizard's Extend Video capabilities list both Seedance providers.

- f8d0ecb: Grok Imagine Video 1.5 takes a start frame only at 1080p.

  - New catalog field `startFrameOnlyResolutions` names the resolutions at which a video model takes a start frame only: no end frame, loop or in-between frames. `grok-imagine-video-1.5` declares `["1080p"]`.
  - New `videoStartFrameOnlyProblem(provider, { resolution, durationSec, hasEndFrame, inBetweenFrameCount, nothingCharged })` answers whether a run is refused for that, and with what sentence. In-between frames are counted after the clip's cap (`videoKeyframesMiddleCap`), so a run whose extra frames are all dropped is a start-only run. A loop counts as an end frame.
  - Also new: `VIDEO_START_FRAME_ONLY_CODE` (`"start_frame_only_resolution"`), `videoStartFrameOnlyResolution()` and `videoStartFrameOnlyMessage()`.

- f6016d7: Grok Imagine Video 1.5 (`grok-imagine-video-1.5`) gains frames and a 1080p tier.

  - Catalog entry: features `end-frame`, `reference-image` and `keyframes` — the start frame is the exact first frame, an end frame the exact last frame (the same image as both makes a seamless loop), and the Image References are up to 4 in-between frames, never loose references. Still image-to-video only (no `reference-to-video`: in-between frames need the start frame), so it stays out of `GVP_SUPPORTED_PROVIDERS`. Resolutions `480p` (default) / `720p` / `1080p`, `unlistedResolutionRendersAs: "480p"`, `noSeed`. Pricing rows follow the new per-second ladder at all three resolutions, with no per-image part.
  - `VIDEO_REF_LIMITS_BY_PROVIDER["grok-imagine-video-1.5"]` is `{ images: 4 }`, and the model joins `VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL`. `RESOLUTION_DURATION_PRICING` adds `1080p`; `buildVideoCreditModelIdentifier` bills the resolution through the same normalizer the runner sends, so `"1080P"` bills the 1080p row and anything unknown the 480p row.
  - New exports `GROK_VIDEO_15_PROVIDER`, `isGrokVideo15Provider()`, `GROK_VIDEO_15_DEFAULT_RESOLUTION`, `normalizeGrokVideo15Resolution()`, `GROK_VIDEO_15_MAX_MIDDLE_FRAMES`, `grokVideo15MiddleFrameSlots()` (one in-between frame per whole second inside the clip, at most 4) and `videoKeyframesMiddleCap()`.
  - New `videoProviderTakesLoneEndFrame()` (Kling 4.0 Keyframes and Gemini Omni Flash 1.2 take an end frame alone) and `videoProviderRefsReplaceStartFrame()` (whether wired reference images can stand in for a missing start frame). Both answer exactly as before for every other model.
  - `PRICING_DEFAULT_RESOLUTION["grok-imagine-video-1.5"]` is `480p`: a request that names no resolution is judged (free tier), filled (`pricedVideoSelection`) and billed at 480p.
  - The quality map's `high` rung for this model is `1080p`.

- b2f971c: A new KIE video model in the catalog: **Kling 4.0 Flash** (`kling-4-flash`), made by Kuaishou — the faster, lower-cost Kling 4.0 at 720p.

  - Catalog entry `kling-4-flash`: one id over two provider endpoints, chosen by what is connected. A start frame on its own is the exact opening frame; everything else (plain text, reference images, reference videos, characters, or a start frame beside any of them) runs on the reference endpoint, where a start frame joins the reference images as on `kling-4`. Both modes, 3–20 s (default 5), `720p` only, aspect `auto` / `16:9` / `9:16` / `1:1` / `21:9`, native audio always on (classified `ambient`), no seed, no end frame, prompts up to 8,000 characters. Series `Kling`; unlike the other Kling models it is open to free credits, within their limits (3–4 s at 720p).
  - Features `audio`, `reference-image`, `reference-to-video`, `character-subjects` and `voice-references`: up to 10 reference images, 5 reference videos and 7 characters (15 in all). There is no standalone voice: reference audio clip N becomes the voice of character N, in the order the characters are wired; a character needs 2–4 images to carry a voice, otherwise its clip is dropped, as is any clip past the last character. It derives into `GVP_SUPPORTED_PROVIDERS` (keyframes only, at 720p) and not `GVP_EXTEND_PROVIDERS`.
  - `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain an optional `audioBindsToCharacters` flag (set for `kling-4-flash`): its audio clips take no seat in the `materials` budget that `videoCharacterRefProblem` checks.
  - `VIDEO_REF_VIDEO_DURATION_LIMITS["kling-4-flash"]`: reference videos 2–20 s each and 20 s together, refused before a run is reserved.
  - New exports `KLING_4_FLASH_PROVIDER`, `isKling4FlashProvider()`, `KLING_4_FLASH_RESOLUTION` and `isKling4RunnerProvider()` (Kling 4.0, Kling 4.0 Keyframes and Flash). `KLING_4_PROVIDERS` / `isKling4Provider()` are unchanged and do not include Flash.
  - Credit identifiers: `kling-4-flash:<N>s:720p` per second; a run with a reference video bills `kling-4-flash:<N>s:720p-ref`, the per-second rate of output + max(output, reference seconds) (`VIDEO_REF_RATE_PROVIDERS`, `billsReferenceVideoSeconds()`). Any resolution asked bills 720p.
  - `uiResolutionFill` / `uiDurationFill` / `uiAspectRatioFill` return 720p / 5 s / `auto` for `kling-4-flash`.

- 6a112ad: New in `@nodaro/shared/media`: `MASK_COMPOSITE_REMEASURE_SLACK_SEC` (0.5) — how much longer a Mask Composite's leading video (the foreground, or the background with a pixelate or blur fill) may measure when it is rendered than when the run was priced, before the render refuses it as changed and the charge is refunded. It is taken off the seconds, not the units, before the price's own 0.05 s grace past a whole second: a run priced for 10 s renders a leading video of up to about 10.55 s.
- ca800e2: MiniMax H3 Image joins the catalog as a text-to-image id (`minimax-h3-image`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`minimax-h3-image-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images runs on the edit id (`T2I_TO_I2I_VARIANT`). It renders at 1K, 2K (the default) or 4K in ten aspect ratios or `auto`, writes PNG or JPEG, takes a seed, and an edit takes 1 to 16 reference images. It is priced by size, the same at 1K and 2K, and an edit also by each reference image: `minimaxH3ImageCreditId` builds `minimax-h3-image:<size>` and `minimax-h3-image-i2i:<size>:<N>ref`.

  `isPricedPerInputImage`, `pricedSentImages` and `pricedEstimatedImages` count the input images a run sends for every model priced per input image (GPT Image 2.6 Flare and Sunburst, MiniMax H3 Image). `gptImage26SentImages` and `gptImage26EstimatedImages` are deprecated in their favour; their results are unchanged. The prompt wizard describes both new ids.

- f29d508: Nodaro Image Upscale (`nodaro-image-upscale`): a new image upscaler on Upscale Image and `/v1/edit-image`, at 1x (enhance only), 2x, 4x or 8x, that restores detail and keeps lettering exactly as written. It joins `IMAGE_EDIT_PROVIDERS`, `UPSCALE_IMAGE_PROVIDERS` and `MODEL_CATALOG`, offered under the deployment's own label (`ownLabel: true`, family "Nodaro Upscale"), and is listed only where a deployment offers it. It is priced by the output's size: `nodaro-image-upscale:2K` / `:4K` / `:8K` for an output up to 2048², 4096² and 8192² pixels, and the bare `nodaro-image-upscale` for a run whose image size is not known before it starts. Adds `UPSCALE_FACTORS` / `UpscaleFactor` (every factor an upscaler takes: "1", "2", "4", "8"), `NODARO_IMAGE_UPSCALE_FACTORS`, `NODARO_IMAGE_UPSCALE_DEFAULT_FACTOR`, `NODARO_IMAGE_UPSCALE_MODEL_ID`, `resolveNodaroImageUpscaleFactor`, `upscaleFactorsFor` (the factors one model takes), `resolveUpscaleFactor` (the factor a request renders at: Topaz's through `resolveTopazUpscale`, any other model's as given, except "8", which only Nodaro Image Upscale takes and is never sent to another model) and `snappedUpscaleFactor` (the factor a node must carry after a switch to a model that does not take its stored one, or `null` when an "8" is left on a model with no factor list and is cleared), all on `@nodaro/shared/credits`. Topaz's factors are unchanged.
- d91ddea: A catalog model may be offered under the deployment's own label: `ModelCatalogEntry` now takes exactly one of `maker` (the company that made it, as before) or `ownLabel: true` (no maker). `ModelCatalogEntry` becomes a type alias over the new `ModelCatalogEntryFields` interface plus that choice, so `entry.maker` reads as `ModelMakerId | undefined`; `modelMakerOf` returns `undefined` for an own-label model. No catalog model uses `ownLabel` yet. If you read the catalog: narrow with `entry.ownLabel` or `entry.maker === undefined` before indexing `MODEL_MAKERS[entry.maker]`, and an `interface … extends ModelCatalogEntry` no longer compiles (use an intersection type, e.g. `ModelCatalogEntry & { … }`).
- 8ef5c9f: Seedance 2.5 reference task type (`@nodaro/shared/models`): `SEEDANCE_REFERENCE_TASK_TYPES` (`auto`, `reference`, `edit`, `extend`) names what a request's reference media is for, so the model no longer has to guess it from the prompt. `supportsReferenceTaskType(provider)` reads the new catalog capability `referenceTaskTypes` (on `seedance-2-5`), and `listedSeedanceTaskType(provider, value)` returns the value only when that model's list holds it (exact match), else `undefined`. `resolveSeedanceTaskType(facts)` decides in one place whether a request declares one and what that forces: `edit` (every reference video measured and 4–30 s, `SEEDANCE_EDIT_REF_VIDEO_SEC`) runs at `"adaptive"` and Auto length, `extend` at `"adaptive"` with a fixed length (Auto becomes the model's default), and `reference` changes nothing. A draft, a request without the media a type needs, or any other value declares nothing and changes nothing. Each change comes back as a `ModelInputAdjustment` with a readable reason; a ratio that already runs at the one a type forces is not a change (`"Auto"` with a reference video runs at `"adaptive"`). `isVideoAutoAspectToken(value)` and `videoAutoAspectRunsAt(model, hasVisualInput)` (`@nodaro/shared/model-catalog`) state that one rule: the video request's `"Auto"` ratio runs at `"adaptive"` when there is a frame or reference media to match and the model lists `"adaptive"`, and at the provider's fixed default otherwise. `SEEDANCE_VIDEO_EDIT_TASK_TYPE` (`"edit"`) is the task type a purpose-built Seedance video edit requests beside `SEEDANCE_VIDEO_EDIT_SHAPE`, which is unchanged. `seedanceTaskTypeFitsMedia(type, { imageCount, videoCount, audioCount })` (type `SeedanceReferenceMediaCount`) is the one rule for the reference media each declared type needs: `reference` takes any reference media, `edit` and `extend` need a reference video; start and end frames are not reference media.

  `@nodaro/sdk`: `GenerateVideoParams` and `TextToVideoParams` take `referenceTaskType?: "auto" | "reference" | "edit" | "extend"`, sent as-is on `nodes.run("generate-video" | "text-to-video", …)`, `runAndWait` and `quote`. Only `seedance-2-5` reads it: `edit` takes the reference video's own shape and length when every reference video is 4 to 30 seconds long, `extend` continues it and the platform does not join the source clip to the result, `reference` keeps your ratio and length, and `auto` (the default) leaves the choice to the model. `ModelSummary.referenceTaskTypes?: Array<"reference" | "edit" | "extend">` (from `models.list()`) lists the values a model takes; it is present on `seedance-2-5` only.

- 2695c5f: Seedream 5.5 joins the catalog: `seedream-5-5` (text to image) and `seedream-5-5-i2i` (image to image, up to 10 input images, run by itself when images are added). Sizes `1K`, `1.5K` and `2K` (`defaultResolution` 2K), a `background` of `auto`, `opaque` or `transparent`, and `png` or `jpeg` (`outputFormats`). It is priced by size and, on an edit, by each input image.

  `1.5K` joins `IMAGE_RESOLUTION_VALUES` (and the new `IMAGE_K_RESOLUTION_VALUES`); on any other model `normalizeModelInput` moves it to a size that model lists. New: `isPricedPerInputImage`, `isPricedPerInputImageEdit`, `pricedSentImages` and `pricedEstimatedImages`, which count the input images of every model priced per input image (GPT Image 2.6 Flare and Sunburst, Seedream 5.5) the same way; the `SEEDREAM_5_5_*` constants; and `MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER` / `getMinImagePromptChars`, the shortest prompt a model takes (5 characters on Seedream 5.5).

  A catalog entry may declare `strictAspectRatios: true`: its provider refuses an aspect ratio the model does not list (read from the provider's schema, not inferred from the list). Only Seedream 5.5's two ids declare it.

- 593e33c: The Split into Layers node (`split-into-layers`) joins the node contracts: an image producer (its Base output) whose Layers output is a list of image files — `isListOutputHandle("split-into-layers", "layers")` is true, and a wire from it runs the next node once per layer by default (`defaultEdgeOutputMode` answers `"each"`) — and whose Layer data output (`layerData`) is JSON. Nothing changes for any existing node.
- 6ffb265: A node can now hand on a list of files from one run on one output (for example, every layer of a split image). `LIST_OUTPUT_HANDLES` names those outputs and `isListOutputHandle(type, handle)` asks about one. A wire leaving such an output runs the next node once per item by default: `defaultEdgeOutputMode` now answers `"each"` for it. Nothing changes for any existing node.
- 3fb15c1: Video Overlay layers can carry a video. A layer takes exactly one of `imageUrl` or `videoUrl`; a video layer can have `sound: { volume }` (0 to 1) and fades in and out only when `animate` is set. A request is refused with `layer_two_sources` for a layer with both, `too_many_video_layers` past 2 video layers, and `sound_without_video` for sound on an image layer that carries its own `imageUrl`; on a wired slot whose wire is an image at run time, `assembleVideoOverlayRequest` skips a stored `sound` instead, so the run goes ahead. `videoOverlayWiredLayerKind({ type, handle, declaredMediaType }, url)` tells whether a wired source is an image or a video: the medium its pip or declared port carries first, then a single-medium producer, then the URL's extension, else an image; the video pips of the producers that hand on a video or an audio file (Adjust Volume, Pitch & Tempo, Voice Changer, Voice Changer Pro, Dubbing, Split Media) are videos whatever their file is named. `declaredOutputMediaType` reads the medium a component or sub-workflow port declares, and `listColumnMediaType` a List column's type (`image-url`, `video-url`), which ranks below the URL's extension: a `.png` stays an image in any column, and the column type decides only a link with no recognisable extension, and `videoOverlayHasVideoLayer` tells whether a request has any video layer. The assembly drops an empty-string `imageUrl` or `videoUrl`. A video layer that names a preset but no `start` starts at 0, as the default layer does (an image layer without one is still refused). `normalizeVideoOverlayNodes` stores a wired slot's layer with only the `animate` it was written with — its default follows the wire's kind, which is read at the run, so a video wired in later does not fade — and `withoutImpliedVideoOverlayAnimate` is that rule for any other writer.

  The base video can be placed with `baseBox` (a layer's box: `anchor`, `x`, `y`, `width`, `height`, `fit`; needs an `outputAspect`). On the request it is a `VideoOverlayBaseBoxSpec`: `anchor` and `width` are required, `x` and `y` default to 0 and `fit` to contain; `ExpandedVideoOverlayRequest` carries the box as stored or sent (`Partial<VideoOverlayBox>`), and the render fills the rest. A request can name a `layout`: `video-bottom`, `video-top`, `stack-whole`, `stack-filled` or `pip`. `expandVideoOverlayLayout` writes a layout's boxes, `resolveVideoOverlayStackRects` and `resolveVideoOverlayBaseRect` give the stacked and placed rects, and the new refusals are `base_box_needs_aspect`, `layout_needs_aspect`, `layout_needs_video_layer` and `layout_conflicts_base_box` (a stack layout places the base itself, so it takes no `baseBox`). `videoOverlayCompositionKey` takes the wired slots that are videos (`videoSlots`), so a wire whose kind changes while its link does not marks a result old; a node with no wired video keeps its key. An empty `layout` reads as none, and `assembleVideoOverlayRequest` drops a stored base box's `null` fields, which every reader treats as absent. `clampVideoOverlayAspect` holds a video's aspect between 1:8 and 8:1 (`VIDEO_OVERLAY_ASPECT_BOUNDS`) before it is placed, and `evenVideoOverlayRect` rounds a video's rect down to the even pixels the render draws, so a preview and the render place a video identically; `placeVideoOverlayVideos` is that one placement of the base and every video layer (a stack, a base box, each video layer's own box), which both the render and the canvas preview call.

  A run with a video layer takes a base of at most 60 s (`VIDEO_OVERLAY_VIDEO_MAX_BASE_SEC`), at most 2 video layers and a layer video file of at most 200 MB (`VIDEO_OVERLAY_MAX_LAYER_VIDEO_BYTES`). Its price: `videoOverlayCreditId(hasVideoLayer)` names the row — the flat `video-overlay` row for an image-only run, or `video-overlay:video` when any layer is a video — and `videoOverlayVideoUnits(baseSec)` the units of the video row, one per started 5 s of the base (a base not known yet counts the 60 s cap, 12 units). `videoOverlayBaseTooLong(baseSec)` tells a base past the cap, on the same priced seconds, and `VIDEO_OVERLAY_PRICING` holds the ids, the unit and the cap. `VIDEO_OVERLAY_REMEASURE_SLACK_SEC` (0.5) is how much longer a base may measure when it is rendered than when the run was priced, before the render refuses it as changed. `videoOverlayWireMediumBeforeRun(source, { target, knownUrls })` tells what a wired source hands a Video Overlay before the run — `image`, `video`, or `unknown` when its content follows a file not known yet — by the same rule on a layer handle; on the `layerPlan` handle only a plan pip answers `image` (UGC Cards' plan is its card images).

  `@nodaro/sdk`: `client.media.videoOverlay` sends video layers (`videoUrl`, with `sound: { volume }`), `baseBox` (only `anchor` and `width` are required) and `layout`. Its request is `VideoOverlayRequest` from `@nodaro/shared/video`, whose layer type takes `imageUrl` or `videoUrl`, never both; the method's documentation covers video layers, sound, the base box, the five layouts and the price of a run with a video layer.

  `@nodaro/cli`: `nodaro media video-overlay` takes `--layout <id>` (`video-bottom`, `video-top`, `stack-whole`, `stack-filled`, `pip`) and `--base-box <json>` (a layer box as a JSON object; it needs `--aspect`). Video layers come through `--layers-file`: an entry with `videoUrl` instead of `imageUrl`, and `sound: { volume }` to mix its audio in. Positional layer URLs stay image layers.

### Patch Changes

- ea0018f: `NodeExecutionStateWire.errorDetail` is documented as reaching only a reader who can open the workflow the run executed: a person running someone else's share link, like a published app's runner, never receives it. The type is unchanged.

## 3.61.0

### Minor Changes

- 8a4de41: GPT Image 2.6 Flare and Sunburst edits take an inpainting mask: `gpt-image-2-6-flare-i2i` and `gpt-image-2-6-sunburst-i2i` join `I2I_MASK_SUPPORT`, and their catalog entries list the `mask` feature (`/v1/models`, MCP `list_models`). The rest of the picture is kept as it was, and a mask costs nothing extra.
- 8a4de41: A masked GPT Image 2.6 Flare or Sunburst edit follows its photo. `normalizeModelInput` takes `context.masked`: on a model whose catalog entry sets `maskEditMatchesSource`, the run keeps the photo's shape ("auto", whatever ratio it names) and renders at the size of its new `outputSizes` table nearest the photo's long side, each change reported in `adjustments`; with the photo's size unknown the size asked is kept. `resolveNormalizedImageGen` takes `masked`. Adds `maskEditMatchesSource`, `sourceImageSizeNeeded`, `resolutionNearestSource` and `maskedEditResolution` (model catalog), and `wiredImageSize`, `recordedImageSize` and `nodeIsMasked` (workflow), for an estimate that knows the photo's size from the node it comes from.

### Patch Changes

- b1a17e6: A deployment can keep a failed job's provider words for its administrators. There, `Job.error_detail` and `JobStatusResult.error_detail` are `null`, and a failed node's `errorDetail` is absent from its `NodeExecutionStateWire` entry, for every caller who is not an administrator, exactly as for a failure that had no provider text. The types are unchanged; their documentation now says so.

## 3.60.1

### Patch Changes

- da7c94b: The `CAST_SWAP_RESOLUTIONS_BY_ENGINE` doc comment says a Nodaro Motion Prism run at 480p is plain unless it asks for a draft.

## 3.60.0

### Minor Changes

- 6206af5: GPT Image 2.6 Flare and Sunburst write PNG, JPEG, WebP, an animated GIF or an SVG. Adds the `outputFormat` vocabulary (`IMAGE_OUTPUT_FORMAT_VALUES`, `ImageOutputFormat`, `IMAGE_OUTPUT_FORMAT_MIME`, `IMAGE_OUTPUT_FORMAT_EXT`) and `svgLevel` (`IMAGE_SVG_LEVEL_VALUES`, `ImageSvgLevel`); catalog entries carry `outputFormats`, `gifFrames`, `gifFrameDurationMs` and `svgLevels` (`outputFormatOptionsByKind`, `svgLevelOptionsByKind`, `IMAGE_GIF_FRAME_SIZE`, `TRANSPARENT_OUTPUT_FORMATS`). `normalizeModelInput` and `resolveNormalizedImageGen` snap the format and its levers (a GIF ignores the aspect ratio and size, a transparent background is kept only in PNG and WebP) and report them in `adjustments` (new fields in `MODEL_INPUT_ADJUSTMENT_FIELDS`). `buildCreditModelIdentifier` takes an optional `imageFormat` argument: a GIF is priced by its band of frames (`<id>:<quality>:gif-<band>`) and an SVG by its level (`<id>:<quality>:<size>:svg-<level>`); PNG, JPEG and WebP keep their ids. Adds `imageFormatInputOf`, `imageFormatLeversOf`, `gptImage26GifBand` and `gptImage26PricedFormat`.
- ec3c7fd: A failed job now tells its owner what the provider itself said. `Job.error_detail` and `JobStatusResult.error_detail` carry the provider's own words for the failure (links cut to their host, secrets removed; `null` when the failure had no provider text), beside the platform's `error_message`; a failed node of a workflow run carries them as `errorDetail` on its `NodeExecutionStateWire` entry. Display them, and keep branching on `error_hint` / `errorCode`. `EXECUTION_DATA_KEYS` lists `errorDetail` as run state, so a saved preset never captures it.
- 712a587: `DEFAULT_VIDEO_TO_VIDEO_PROVIDER` (`@nodaro/shared/models`): the model a Video to Video request or node that names none runs on (`wan`). The route, the worker and the editor's model menu now read this one constant.

## 3.59.0

### Minor Changes

- 9e0addc: Camera Switch `lagMs`: delay each cut by this long, in whole milliseconds (0–5000, default 0), the counterpart of `leadMs`. `CAMERA_SWITCH_BOUNDS` gains `lagMs`, and the new `CAMERA_SWITCH_NODE_SETTINGS` lists the four numeric settings a Camera Switch node carries (`lagMs` is a request setting only, so `cameraSwitchSettingsPayload` never sends it). The SDK's `CameraSwitchInput` gains `lagMs` and `client.edit.cameraSwitch` sends it; the CLI gains `nodaro edit switch-cameras --lag-ms <ms>`.

### Patch Changes

- 51ed9d5: GPT Image 2 (`gpt-image-2`, `gpt-image-2-i2i`) renders every aspect ratio it offers at 1K, 2K and 4K, `auto` and 1:1 included. `normalizeModelInput` no longer moves a 2K or 4K request at `auto` to 1K, or a 4K request at 1:1 to 2K, and reports no adjustment for either: the size asked is the size sent, and the price id is that size's (`gpt-image-2:2K`, `gpt-image-2:4K`). The two entries carry no `resolutionsByAspectRatio`, so `resolutionsAtAspectRatio` offers all three sizes at every ratio and `resolutionAtAspectRatio` returns the size asked.
- 042d555: `isLegacyUiHost` (`@nodaro/shared/runtime-config`): the rule for a host a deployment's app pages move away from, a bare host name in lower case. The server refuses to start on a `LEGACY_UI_HOSTS` entry that is not one.
- 0397100: The runtime config contract gains three optional keys for a deployment that has moved its app pages to a host of their own: `flowUiOrigin`, `legacyUiHosts` and `linkOrigin`. Absent on every other deployment, so nothing changes for a reader that does not use them.

## 3.58.0

### Minor Changes

- 4caf2ed: GPT Image 2.5 (Flare and Sunburst, text-to-image and edit) renders the 27:16, 16:27, 9:8 and 8:9 aspect ratios at 1K only. A catalog entry can now say which sizes a ratio renders (`resolutionsByAspectRatio`), and the four GPT Image 2.5 entries declare 1K for those four ratios. `normalizeModelInput` moves a 2K or 4K request at such a ratio to 1K and reports the adjustment, before the request is priced, so `resolveNormalizedImageGen` prices the size that renders. Two helpers read the rule: `resolutionsAtAspectRatio(modelId, aspectRatio)` lists the sizes a menu should offer at a ratio, and `resolutionAtAspectRatio(modelId, aspectRatio, resolution)` gives the size a request renders at.
- 5557a2f: GPT Image 2.6's own `auto` aspect ratio renders a portrait photo square, so the six GPT Image 2.6 catalog entries now carry `autoAspectFromSourceImage: true`: `auto` stays in their `aspectRatios` (every menu still offers it), and `autoAspectNeedsSourceImage` answers true for it, so `"auto"` with a photo is resolved by `normalizeModelInput` to the 2.6 ratio nearest the photo, as on a model without a native auto. With no photo, or one whose size is unknown, the model's own `auto` is kept as before. GPT Image 2.5 keeps its native `auto`. The SDK's `aspectRatio` doc comment on image-to-image says so.
- 5557a2f: Add `LLM_STRUCTURED_SYSTEM_MAX` (200,000): the `system` prompt of `POST /v1/llm/structured` and `POST /v1/llm/structured/jobs` now takes up to 200,000 characters, twice `LLM_TEXT_INPUT_MAX`, so a client whose schema writes in its own vocabulary has room for that vocabulary to grow. `input` stays at 100,000. The SDK's `LlmStructuredInput.system` doc states the new limit.
- 90fcdde: Gemini Omni Flash 1.2 names its images in plain words. `VideoReferenceSyntax` and the catalog's `referenceSyntax` gain `"image N"`, declared on `gemini-omni-flash-1-2`. When its frames share the image list with reference images, the prompt now reads "image 3 is the opening (first) frame of the video. image 1 and image 2 are references for the subject; they are not frames.", the form KIE's own example uses, instead of the `@image_N` sentences. In that mode the frame guides the clip, usually as its subject, and is not an exact opening frame in either wording; only a start frame (and end frame) wired without references is sent as an exact frame.

  `@nodaro/prompts`: `imageBindingFor` accepts `"image N"`, and the `ImageBinding` it returns also carries `frames(first, last)` and `identities(first, last)`, so `placeFramesAfterReferences` writes every sentence in the provider's own syntax. New type `ImageReferenceSyntax`.

## 3.57.0

### Minor Changes

- 6c9df11: Add Gemini Omni Flash 1.2 (`gemini-omni-flash-1-2`): 3-15 second video with native sound from 360p to 4K, from text, reference images, exact first and last frames, or a video edit, priced per second.

### Patch Changes

- 838ae6d: Seedance 2.5 now lists `v2v` among its catalog modes: it edits a clip through `/v1/video-to-video`, like the other edit models, and still makes a clip from words or a picture.

## 3.56.0

### Minor Changes

- f4678cb: GPT Image 2.6 after its first real runs: `requestImageLimit` gives the most input images one request may carry per model (16 on Flare and Sunburst, 14 otherwise), the four extra aspect ratios are gone, GPT Image 2 no longer offers a background setting, and Economy is left out of the docs through the new `docsHidden` catalog flag.
- 331ba80: GPT Image 2.6 becomes the platform's default where GPT Image 2.5 was: `edit` moves to `gpt-image-2-6-flare-i2i`, and a ratio GPT Image 2 can't draw now goes to `gpt-image-2-6-sunburst`, with GPT Image 2.5 Sunburst behind it for the ratios only it draws. `MODEL_RECOMMENDATIONS` follows. Adds `defaultImageModelForNode(nodeType, aspectRatio)`, the model an image node naming none runs on.
- 45f1902: GPT Image 2.6 joins the catalog: `gpt-image-2-6-flare`, `gpt-image-2-6-sunburst` and `gpt-image-2-6-economy`, each with an `-i2i` sibling. Flare and Sunburst take an `auto`, `low`, `medium`, `high`, `xhigh` or `max` quality at 1K, 2K or 4K, and an edit is priced by how many images it is given. Economy is a flat price at 1K.

  Adds the `background` lever (`IMAGE_BACKGROUND_VALUES`, `ImageBackground`) on GPT Image 2, 2.5 and 2.6: `backgrounds` and `transparentResolution` on catalog entries, `background` through `normalizeModelInput` and `resolveNormalizedImageGen`, and `backgroundOptionsByKind`. `"low"` joins `IMAGE_QUALITY_VALUES`.

- 18dd86c: New subpath entry `@nodaro/shared/runtime-config`: the contract for a deployment's `/config.js` (`window.__NODARO_RUNTIME__`), which every product served from the same site reads before it starts. It has the key names and their types, a lenient `parseRuntimeConfig` / `readRuntimeConfig` that never throws and never returns the server-only billing keys, and the same-origin sentinel helpers `resolveRuntimeApiBase` (`"/"` resolves to a relative base, never to an absolute URL) and `resolveRuntimeSupabaseUrl`. It also carries the surface keys client apps read: `worlds`, `imports.links`, `catalogs.images`, `locale.offered`, `header`, `brand.logo` and `auth.requireSignIn`, with `surfaceRequiresSignIn`, `isBrandLogoRef` and `isSsoOnly`. Last, the worlds a deployment can offer (`WORLD_IDS`) and the node types each world runs (`WORLD_REQUIRED_NODE_TYPES`), with `worldAllowed` and `orderWorlds`.
- 52a1a24: The runtime config contract (`@nodaro/shared/runtime-config`) gains one optional top-level key, `mediaOrigin`: the https origin a white-label deployment serves user media from, so a page can trust images from that host. `parseRuntimeConfig` keeps it only when it is an https origin spelled exactly as a browser spells one (no path, trailing slash or credentials), and the new `isHttpsOrigin` guard states that rule for a reader that handles the raw value. The key is absent on every other deployment, and absent means a reader behaves as it does today.
- a27499d: `UI_STRING_PRODUCTS` adds `tools` and `voice` beside `flow`, so one `surface.strings` block in a deployment's profile can word the tools app and the voice app as well as the workflow editor. Each product still reads only its own namespace, and its overrides are checked against its own key manifest (`uiStringManifestFile(product)`).
- ac55661: `@nodaro/shared/runtime-config` adds two surface keys. `surface.strings` is a deployment's own wording for a product's UI strings, as `product → locale → message key → text`, and the platform validates it before it reaches a page. `UI_STRING_PRODUCTS` names the products that read their own namespace (`flow`, the workflow editor), `parseRuntimeStrings` keeps only text, and `surfaceStringOverride(strings, product, locale, key)` reads one entry. `brand.favicon` lists the page's icons as paths on the site itself, checked with the new `isSameSitePath`, which refuses another site, and any character that could end an HTML attribute. A product's build describes its dictionary to the platform with a `UiStringManifest` (keys and placeholder names, no text): `buildUiStringManifest` makes one, `uiStringManifestFile` names the file, and `uiStringPlaceholders` reads a text's `{placeholders}`.
- db740ae: The runtime config contract (`@nodaro/shared/runtime-config`) gains one optional billing key, `unitLabels`: a deployment's word for its credit unit per interface language, beside the single `unitLabel`. `parseRuntimeSurface` keeps it only beside a coherent unit (the label and rate together), with text words only. The new `surfaceUnitLabel(labels, locale, single)` is the rule every reader shares: the word for the language on screen, else the single label. Absent means a reader behaves as it does today.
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

- fa16b02: Model descriptions no longer state a fixed filter setting ("safety_tolerance=5", "no safety filter"): a deployment can now change it per model.
- 3ba7c05: GPT Image 2.6 estimates count source images wired into a node and a node's extra references, once each.

## 3.55.0

### Minor Changes

- 2783ed0: Video Face Mesh: `VIDEO_FACE_MESH_PARTS` gains `"contours"`, which draws the face oval, both eyebrows, the nose and the eye and lip outlines, with no wireframe. `VideoFaceMeshParts`, `VideoFaceMeshRequest.parts` and `VideoFaceMeshResponse.parts` take it. `"full"` stays the default.
- 03168b3: Video Face Mesh takes `layers` in place of `parts`: any set of the wireframe, the eye outlines, the lip outline, the contours (with them on, every line leaves out what a turned face hides), the irises and bold lines (`VIDEO_FACE_MESH_LAYERS`, `VideoFaceMeshLayers`, on `VideoFaceMeshRequest.layers` and `VideoFaceMeshOutput.layers`). Every `parts` value is one set of layers (`videoFaceMeshLayersOfParts`, `videoFaceMeshPartsOfLayers`) and draws exactly as before.

### Patch Changes

- 7bcf459: The usage report's doc comments (`UsageReportTotals`, `UsageVarianceRow`) now say that its absorbed app-fee total covers earlier runs only: an organization-approved app's creator fee is collected only up to the workspace budget's headroom, and the creator is credited only that, so new runs absorb nothing.
- e2bd3c7: The art style catalog's Brazilian Portuguese and Korean translations now name every style. Brazilian Portuguese keeps the loanwords its speakers use ("Anime", "Noir", "Pixel art", "Pop art", "Concept art", "Cyberpunk", "Steampunk", "Vaporwave", "Low poly", "Ukiyo-e", "Glitch art") as explicit names, and gives "Animação em massinha", "Arte ASCII" and "Planta técnica" for claymation, ASCII art and blueprint. Korean adds "우키요에" and "아스키 아트".

## 3.54.1

### Patch Changes

- acf8184: `VIDEO_LINK_TOLERANT_CONSUMER_TYPES` no longer lists `dubbing`: Dubbing dubs the file wired into it, so `videoLinkNeedOf` and `videoLinkRunNeeds` answer `file` for a Video URL node it reads, and that video is downloaded first. A Dubbing node with its own `sourceUrl` reads nothing wired into it, so `videoLinkRunNeeds` does not count it as a reader.
- a1160d5: The 3D animated film style has a translated display name in every locale. `entryMatchesQuery` also matches an entry's id, so an entry stays findable by it after its display name changes.

## 3.54.0

### Minor Changes

- 8b0420f: `pricedClipSeconds` and `CLIP_PRICE_GRACE_SEC`: the whole seconds Video Depth (both providers), Video Mask, Mask Composite and the face mesh price a clip at, its length rounded up after ignoring up to 0.05 s past a whole second. `videoDepthCreditId`, `videoMaskCreditId`, `videoFaceMeshCreditId` and `maskCompositeUnits` read it. A 12 s cut of a 29.97 fps clip can come out 12.012 s long and is priced as 12 s; a 15 s cut, 15.015 s long, stays in Depth Anything per frame's 15 s tier.
- a58b50a: Shot Cuts' JSON pips (`shot-cuts`: `json`, `firstFrames` and `lastFrames`, each other JSON) join the published unit contracts (`UNIT_JSON_PIPS`), so a wire from any of its outputs is read as JSON.

### Patch Changes

- 8b0420f: Model catalog: the listed prices of Seedance 2.5 at 1080p (8 s 3160, with a reference video 1900; 30 s 11850) and of GPT Image 2 at 2K and 4K (25 and 40, image-to-image too) follow the platform's price table.
- 731b67b: Video Depth: `videoDepthCreditId` names one price row per whole second of the clip for Depth Anything per frame too (`depth-anything-frames:<n>s`, the length rounded up after ignoring up to 0.05 s past a whole second, `:1s` … `:80s`) in place of its length buckets; a length that is unknown, not positive or past 80 s names the `:80s` row. The model catalog's `depth-anything-frames` pricing lists representative per-second rows, and its bare row is now the price of the 80 s row. `VIDEO_DEPTH_BUCKETS` stays exported; no price row is picked from it any more.

## 3.53.0

### Minor Changes

- eb09a3a: Styles: each style now says how it makes its pictures and which outputs offer it, and five styles are offered for video alone.

  - `@nodaro/prompts`: every `Style` declares its `medium` (`"photo"`, `"3d"` or `"2d"`) and, where it names tones rather than colours, its `tones` (`"black-and-white"` or `"one-colour"`). The 49 existing styles keep the classification video restyles already gave them. A new `media` field lists the outputs a style is offered for; absent means both. New helpers: `getStyleMedium`, `getStyleTones`, `styleOffersMedia`, `stylesForMedia`, plus `STYLE_MEDIUMS` and `STYLE_MEDIA`.
  - Five video-only styles (`media: ["video"]`, medium `"3d"`): Felt Puppet (`felt-puppet`), Knitted Yarn (`knitted-yarn`), Toy Figure 3D (`toy-figure-3d`), Painterly 3D (`painterly-3d`) and Painted Clay (`painted-clay`). Each carries a video wording that restyles the people and the whole set (each one restyled every shot of the same live-action clip in a Seedance 2.5 test), and an image wording for an image that names one anyway. Image style lists leave them out.
  - The `style` picker catalog carries `media` on these options, in memory and on the wire at both detail levels (`ProjectedCatalogOption.media` in `@nodaro/shared`, `PickerOption.media` in `@nodaro/sdk`), so a thin client can leave them out of an image style list.
  - Style labels and descriptions for the five are translated in every locale `@nodaro/shared` ships.
  - On Nodaro Cloud the style picker shows a rendered picture for each of the five, on the same scene as every other style's picture.
  - Restyle lists: a style that does not hold up as a restyle of filmed footage carries `restyle: false` (Fantasy, Surrealism and Concept Art, which came out as the same plain 2D cartoon in tests). New helpers `styleOffersRestyle` and `stylesForRestyle`; the catalog carries `restyle` in memory and on the wire (`ProjectedCatalogOption.restyle`, `PickerOption.restyle`). Video generation still offers every style.

### Patch Changes

- de22e82: Video Face Mesh: `VIDEO_FACE_MESH_RECIPE` is now `2026-11-03`. A face gets lines only when it is found in at least 3 frames of its track (found faces at the same place in frames at most 2 apart), so a face found in only one or two frames (a tiny face far back, a dark gap read as a face) is never drawn. The same clip draws another mesh, and every finished job reports the new recipe (`output_data.recipe`). The request, the output and the lines' tones and widths are unchanged; `framesWithFaces` and `facesDrawn` count the faces drawn.
- a3af456: Video Depth: `videoDepthCreditId` names one price row per whole second of the clip for Video Depth Anything (`video-depth-anything:<n>s`, the length rounded up, `:1s` … `:300s`) in place of its 15/30/60/120/300 s buckets; a length that is unknown, not positive or past 300 s still names the `:300s` ceiling. Depth Anything per frame (`depth-anything-frames`) keeps its length buckets. The model catalog's `video-depth-anything` pricing lists representative per-second rows.

## 3.52.1

### Patch Changes

- b1e6343: Video Face Mesh: `VIDEO_FACE_MESH_RECIPE` is now `2026-11-02`. The points come from MediaPipe's refined face landmark model (478 points, read from a 256 × 256 crop) instead of the basic one, so the same clip draws a different mesh: the lips and eyes follow the face more closely. The request, the output and the lines' tones and widths are unchanged.

## 3.52.0

### Minor Changes

- 4a4c00d: Video Face Mesh: `VideoFaceMeshRequest` takes `parts` (one of `VIDEO_FACE_MESH_PARTS`): `"full"` (the default: the wireframe and the eye and lip outlines, as before), `"features"` (the eye and lip outlines only) or `"mouth"` (the lip outline only). `VideoFaceMeshOutput` reports `parts` when it was not the full mesh. `VIDEO_FACE_MESH_RECIPE` is unchanged: the full mesh draws exactly as before.

## 3.51.0

### Minor Changes

- 49e3a4e: Video Face Mesh: the lines are drawn in tones of the picture under them instead of blue and green — gray on a gray depth map or a blurred face, and, on a coloured depth map, a colour of that map. `VideoFaceMeshRequest` takes `colormap` (one of `VIDEO_DEPTH_COLORMAPS`) and `depthUrl` (the grayscale depth render of the clip); `VideoFaceMeshOutput` reports the `colormap` used. `VIDEO_FACE_MESH_RECIPE` is now `2026-11-01`.
- 783d857: `queueInfo` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS`: the editor keeps where a node's job stands in line while it waits for a free concurrency slot under this key. It is run state, so it never marks a workflow as changed and is never saved with it. Concurrency limits are not enforced in this release, so nothing waits for a slot yet and the key is never written yet.

  `NodeExecutionStateWire` declares two optional keys a single-node job's node state carries while its job waits for a free concurrency slot: `queued` (`true`) and `waitedSeconds` (whole seconds waited, counted from when it first started waiting). They are present only while the job waits, so they do not appear yet either.

- 3c3dbaf: Every model names its product line (`series`). `ModelCatalogEntry.series` is now required, and `LlmModelDef` gains a required `series` ("Claude", "GPT", "Gemini", "Grok", "Kimi", "DeepSeek"), so a model can be filtered by its line. A catalog entry or LLM model you build yourself must now set it. The two AI Audit catalog rows carry the series "AI Audit"; the Models tab still lists only models that create a node.
- c9430df: Marketplace templates: a ninth use case, `mcp` in `TEMPLATE_CATEGORIES` — workflows an AI agent built through the MCP server, published whole so every step can be opened, changed and run again. It has no legacy values (`templateCategoryStoredValues("mcp")` is `["mcp"]`).

### Patch Changes

- 294b909: A Video URL node's `rightsConfirmationId` — the content rights confirmation a run fetches the node's link under — is a run-only field: it joins `RUN_ONLY_NODE_FIELDS` (`withRunOverrides` drops a saved one before it merges the run's overrides, as the server's engine does), `TRANSIENT_RUNTIME_KEYS` (never saved) and `VIDEO_LINK_DERIVED_FIELDS` (a run request that points the node at another link drops it with the rest). One confirmation opens one download of one link within an hour, so only the run's own override can supply it.

## 3.50.0

### Minor Changes

- cfa0e74: Video Face Mesh (`@nodaro/shared/media`): `VIDEO_FACE_MESH_RECIPE`, `VIDEO_FACE_MESH_PATH`, `VIDEO_FACE_MESH_LIMITS`, the price rows (`videoFaceMeshCreditIds`, `videoFaceMeshCreditId`) and the request / output types of the internal `POST /v1/video-face-mesh` step.

## 3.49.0

### Minor Changes

- 10ffd8e: `grok-upscale` is retired: it never upscaled an image. The provider endpoint it was wired to upscales a Grok _video_ task, and the provider offers no Grok image upscale, so every run was refused upstream. It leaves the model catalog, `IMAGE_EDIT_PROVIDERS` and `TASK_CHAINED_EDIT_PROVIDER_IDS` (now `grok-2-edit` and `grok-2-segment` only); `POST /v1/edit-image` answers the id with a 400 `validation_error` naming the replacement (`recraft-upscale` or `topaz-image-upscale`). The SDK's `EditImageParams` task form takes the two remaining Grok 2 ops.

### Patch Changes

- 791d02e: Document that the `"body"` Cast Swap face mask target also applies to a face mask: it hides the whole person.

## 3.48.0

### Minor Changes

- 15f1456: `KEEPER_CATALOG_SORT_MAX` and `KEEPER_CATALOG_CATEGORY_MAX` (`@nodaro/shared/entities`): the bounds of a Nodaro Keepers shelf entry — the order is an integer within ±1,000,000, the heading at most 80 characters — the values `setCatalog` is held to.

## 3.47.0

### Minor Changes

- f4e983e: Model catalog: two new video feature flags. `voice-references` marks a model that takes each reference audio clip as a voice sample and makes its own sound (Kling 4.0). `audio-soundtrack` marks a model whose first reference audio clip the platform plays as the result's soundtrack, sent as a sound-carrying reference video (Kling 4.0, on by default). New helpers: `audioSoundtrackActive`, `audioSoundtrackClipSec`, `audioSoundtrackPrompt`, `AUDIO_SOUNDTRACK_MIN_SEC`.
- ae4a043: Model catalog: a new video feature flag, `audio-to-video`, marks a model that one reference audio clip drives (LTX 2.3 Pro).

## 3.46.0

### Minor Changes

- 767acb7: `@nodaro/shared/models`: `CAST_SWAP_STYLES` (`["precise", "motion"]`) and the `CastSwapStyle` type — how a direct Nodaro Motion run follows its clip (`style`). `CAST_SWAP_FACE_MASK_TARGETS` adds `"body"` (the whole person), which only a trend clip that keeps its people as filmed takes.

  `VIDEO_REF_VIDEO_DURATION_LIMITS["kling-4"]` adds `maxTotalSec: 30`: Kling 4 refuses reference videos that add up to more than 30 seconds, so such a set is refused before the run instead of failing at the provider.

## 3.45.0

### Minor Changes

- 5d62976: Nodaro Motion's engines are renamed: **Nodaro Motion Prism** (`"motion-prism"`, was `"motion-pro"`) and **Nodaro Motion Pulse** (`"motion-pulse"`, was `"motion-lite"`). The earlier ids are still accepted wherever an engine is sent and are read as the new ones. The trend routes, the MCP tools and the SDK's `castSwap.estimate()` answer the new ids; until every environment runs the renamed Nodaro Motion engine, a job's `input_data.engine` (and its output's `engine`), and a quote read straight from `POST /v1/cast-swap/estimate`, may still name an earlier id.

  `@nodaro/shared/models`: `NODARO_MOTION_ENGINES` is `["motion-prism", "motion-pulse"]` and `NODARO_MOTION_ENGINE_NAMES` names them Prism and Pulse. `NODARO_MOTION_ENGINE_NAMES` and `CAST_SWAP_ENGINE_OF_NODARO_MOTION` keep the earlier ids as keys, answering the engine each became. `castSwapEngineFrom` reads every id (current, earlier and internal), and `CAST_SWAP_ENGINE_IDS_ACCEPTED` lists them all. New: `NODARO_MOTION_LEGACY_ENGINES` / `NODARO_MOTION_LEGACY_ENGINE_OF` (each earlier id and the id it became), `NodaroMotionLegacyEngine`, and `nodaroMotionEngineFrom` (the public id any engine id names).

  `@nodaro/sdk`: `CastSwapEngine` (and `TrendEngine`) is now `"motion-prism" | "motion-pulse"`. `CastSwapEngineLegacyId` adds `"motion-pro"` and `"motion-lite"`, still accepted in a request. `castSwap.estimate()` answers the quote's `engine` by the current id even when the server names an earlier one. TypeScript code that compares a response's `engine` with `"motion-pro"` or `"motion-lite"` must compare with the new ids.

  `@nodaro/cli`: help text names Nodaro Motion Prism and Pulse.

## 3.44.0

### Minor Changes

- 6f9d4f8: Cast Swap face masking (admin-set) chooses what a mask covers: `faceMasking.target`, `"head"` (the default: the whole head, hair included, and people seen from behind) or `"face"` (the face only; the hair stays visible).

  `@nodaro/shared/models`: `CAST_SWAP_FACE_MASK_TARGETS` (`["face", "head"]`), the `CastSwapFaceMaskTarget` type, and `CAST_SWAP_FACE_MASKING_DEFAULTS.target` (`"head"`).

- 0c8270a: Cast Swap is now **Nodaro Motion**, with two engines: **Nodaro Motion Pro** (`"motion-pro"`) and **Nodaro Motion Lite** (`"motion-lite"`). Face masking is set by Nodaro per engine; a run no longer sets it.

  `@nodaro/shared/models`: `NODARO_MOTION_ENGINES`, `NodaroMotionEngine`, `NODARO_MOTION_ENGINE_NAMES`, `CAST_SWAP_ENGINE_OF_NODARO_MOTION` / `NODARO_MOTION_ENGINE_OF_CAST_SWAP`, `nodaroMotionEngineOf`, `nodaroMotionEngineName`, `castSwapEngineFrom` (reads either id) and `CAST_SWAP_ENGINE_IDS_ACCEPTED`.

  `@nodaro/sdk`: `CastSwapEngine` is now `"motion-pro" | "motion-lite"`, the id every response names (a trend's `engine`, a trend run's `engine`, a quote's `engine`), with `engineName` beside it on trends and trend runs. A request still takes the old ids (`CastSwapEngineLegacyId`, deprecated). `CastSwapParams.faceMasking` and `CastSwapFaceMasking` are deprecated: the server accepts and ignores them. TypeScript code that compares a response's `engine` with `"seedance-2-5"` or `"kling-4"` must compare with the new ids.

  Quote and completion keys get neutral names: `breakdown.motion` (was `seedance` / `kling`), `breakdown.motionExpected` (was `seedanceExpected`), `breakdown.motionHd` (was `seedanceHd`), `breakdown.privacy` (was `masking`), `privacyCredits` (was `maskingCredits`) and the completion's `privacy` (was `faceMasking`). A Lite run's length fit is `motionLength` (`CastSwapMotionLength`; `klingLength` / `CastSwapKlingLength` still accepted, deprecated). `@nodaro/sdk` types the new names (`maskingCredits` stays, deprecated, for an older server).

  `@nodaro/cli`: help text says Nodaro Motion; quotes list their parts by label, and its `--json` answers the neutral names (an older server's old ones renamed).

- 84ee89f: Topaz video upscale target: `TOPAZ_VIDEO_RESOLUTIONS` (720p / 1080p / 4k, the frame's short side), the 15–60 fps range and `resolveTopazVideoTarget`, which maps the legacy 1×/2×/4× factor over the source's size. The `topaz-video` catalog entry is priced per Topaz unit (`topaz-video:per-unit`, metered).

## 3.43.0

### Minor Changes

- 9d9fe04: `VIDEO_MASK_RECIPE` (`@nodaro/shared/media`): the version of what a Video Mask run's mask looks like for a given clip and settings, starting at `"2026-10-25"`. Every finished `video-mask` job now reports it as `output_data.recipe`, so a mask stored and reused later can tell when the algorithm that made it has changed.

  `@nodaro/sdk`: `media.videoMask`'s documentation lists the output's new `recipe`.

## 3.42.0

### Minor Changes

- 2c92a8c: `seedance` (Seedance 1.5 Pro) is retired: the provider stopped serving the model on 2026-10-25. It leaves the model catalog, `IMAGE_TO_VIDEO_PROVIDERS` / `TEXT_TO_VIDEO_PROVIDERS` / `VIDEO_GEN_PROVIDERS`, `OBJECT_MOTION_PROVIDERS` (where `seedance-2-mini` takes its place), the duration and audio tables, `PIPELINE_PINNABLE_VIDEO_MODELS` and the prompt-wizard descriptions. New `RETIRED_VIDEO_PROVIDERS` + `canonicalVideoProvider()` map a retired id to the model it now runs as (`seedance` → `seedance-2-mini`), and `resolveVideoProviderForMode` applies it, so a saved or sent `seedance` keeps working. The CLI's `objects motion --provider` offers `seedance-2-mini` instead of `seedance`. Code that names the literal `"seedance"` as one of those lists' member types (`ObjectMotionProvider`, `TextToVideoProvider`, `VideoGenProvider`, `PipelinePinnableVideoModel`) no longer compiles: pass it through `canonicalVideoProvider` or use `seedance-2-mini`.
- 14402d5: `VIDEO_MASK_LIMITS.HOLD_MAX_SEC` (1): Video Mask's `holdLastMask` holds a mask for at most one second of frames.
- 1999c19: Video Mask `redetectEverySec`: `VIDEO_MASK_LIMITS.REDETECT_EVERY_SEC_MIN` / `_MAX` / `_STEP` (1 / 10 / 1), `VIDEO_MASK_DEFAULTS.redetectEverySec` (0 = off), `resolveVideoMaskRedetectSec`, and the optional `redetectEverySec` on `VideoMaskRequest` — detect the subject again every N seconds (the clip, or each shot with `perShot`, is sent in pieces of at most that length), so a subject that appears mid-shot is masked. Not a cut: `holdLastMask` holds across these boundaries. Slower; same price.

## 3.41.0

### Minor Changes

- 914e157: Cast Swap engines: `CAST_SWAP_ENGINES` (`"seedance-2-5"`, `"kling-4"`), the `CastSwapEngine` type, `CAST_SWAP_ENGINE_WHEN_OMITTED` (Seedance 2.5), `CAST_SWAP_RESOLUTIONS_BY_ENGINE` (each engine's resolutions, its default first) and `castSwapEngineHasDraft`. `CAST_SWAP_KLING_LENGTHS` (`"cut-end"`, `"cut-start"`), the `CastSwapKlingLength` type and `CAST_SWAP_KLING_LENGTH_WHEN_OMITTED` (`"cut-end"`). Kling 4's image cap: `CAST_SWAP_KLING_MAX_IMAGES` (10).
- dc55645: `ProjectedCatalogOption.imageSrcSet`: the `srcset` (240–1920px) of an option pictured by a Nodaro CDN render.

### Patch Changes

- a76b30a: `stripExportContent` drops the exporter's job id from a node's `mcpProvenance` (where an MCP conversation step came from) and keeps the rest.

## 3.40.0

### Minor Changes

- b9864da: Two new KIE video models in the catalog: **Kling 4.0** (`kling-4`) and **Kling 4.0 Keyframes** (`kling-4-keyframes`), made by Kuaishou.

  `@nodaro/shared`:

  - Catalog entry `kling-4` (reference-to-video): text-to-video with nothing connected, or up to 10 reference images, 5 reference videos (2–30 s each), 7 characters as named subjects and 3 voice clips — 15 materials in all. A wired start frame joins the reference images. Features `audio`, `reference-image`, `reference-to-video` and the new `character-subjects` (a wired Character reaches the model as a named subject). Reference videos are taken, but `video-reference` is not declared, so it derives into `GVP_SUPPORTED_PROVIDERS` (keyframes only) and not `GVP_EXTEND_PROVIDERS`.
  - Catalog entry `kling-4-keyframes` (keyframe-to-video): a start frame, up to 8 in-between frames (the Image References, in order) and an end frame, with the new `keyframes` feature. Its frames ride their own channel (`VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL`), and `deriveGvpSupportedProviders` leaves any `keyframes` model out.
  - Both: both modes, 3–30 s (default 5), `720p` (default) / `1080p`, aspect `auto` / `16:9` / `9:16` / `1:1` / `21:9`, native audio always on (classified `ambient`), no seed, prompts up to 8,000 characters. Series `Kling`, so both are closed to the free tier.
  - New exports `KLING_4_PROVIDERS` / `isKling4Provider()`, `KLING_4_DEFAULT_RESOLUTION`, `normalizeKling4Resolution()`, `KLING_4_MAX_MIDDLE_FRAMES` and `kling4KeyframeFrameCap()` (the provider's frames-per-duration table: 3 s → 4 … 9 s or longer → 10).
  - Credit identifiers: `kling-4:<N>s:<resolution>` and `kling-4-keyframes:<N>s:<resolution>` per second; a `kling-4` run with a reference video bills `kling-4:<N>s:<resolution>-ref` (new `VIDEO_REF_RATE_PROVIDERS`), the per-second rate of output + max(output, reference seconds). New `billsReferenceVideoSeconds()` names the models whose reference-video runs bill the clips' seconds (Seedance 2, Kling 4.0).
  - `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain an optional `materials` budget (Kling 4.0: 15), which `videoCharacterRefProblem` checks in place of the Gemini Omni unit budget; it now also takes an optional `audioCount`.
  - `VideoCharacterReference` gains optional `extraImageUrls` (up to `VIDEO_CHARACTER_EXTRA_IMAGES_MAX`, 3); new `characterReferencesFromWired()` groups wired Character entries into one reference per character, portrait first.
  - `uiResolutionFill` / `uiDurationFill` / `uiAspectRatioFill` return 720p / 5 s / `auto` for both ids.

  `@nodaro/prompts`:

  - A new `KLING_4_DOCTRINE` entry for both ids: the two endpoints, how each material is named in the prompt (`@image_1`, `@video_1`, a character's `@Name`, `@audio_1`; `@first_frame` / `@keyframe_N` / `@last_frame`), the frame cap per duration and the reference-video behaviour, built from the provider's contract and live probes.
  - Prompt-wizard capability lines for `kling-4` and `kling-4-keyframes`.

## 3.39.0

### Minor Changes

- 37ac7be: Cast Swap face masking leaves 10 % margins at the left and right of the frame by default: a face centred there (someone walking in at the edge) is not masked. `CAST_SWAP_FACE_MASKING_DEFAULTS` gains `zone: { leftPct: 10, rightPct: 10, topPct: 0, bottomPct: 0 }` and names the default fill, `fill: "blur"`. The SDK's `CastSwapFaceMasking.zone` documents that default and now also takes `null`, which, like all four margins 0, means no margins.

## 3.38.0

### Minor Changes

- e6b7cbb: `@nodaro/shared/models` (and the root): Cast Swap's input limits — `CAST_SWAP_POST_PROMPT_MAX` (4000), `CAST_SWAP_FACE_MASKING_BOUNDS` (each `faceMasking` number's `[min, max]`) and `CAST_SWAP_FACE_MASKING_DEFAULTS` — and a trend's prompt limits, `TREND_PROMPT_LIMITS` (`trendPromptMax`, `prePromptMax`, `detailsMax`, `engineTextReserve`).
- da72776: Claude Fable 5 is offered again on Describe to Picker, Text to Picker and
  `POST /v1/llm/structured`: metered LLM pricing charges each read what it really
  costs, so `DESCRIBE_TO_PICKER_MODELS` is the whole structured vision list.
  `DESCRIBE_TO_PICKER_WITHHELD_MODELS` and `LLM_STRUCTURED_WITHHELD_MODELS` are now
  empty and deprecated; both stay exported.
- da72776: `scrapeAnalysisPriceParts` / `SCRAPE_ANALYSIS_FEATURE` (`@nodaro/shared/social`): the two price parts of a Meta Ads or Instagram scrape with AI analysis while LLM calls are billed per model — the scrape's fixed id, the analysis model and the item count — one rule for the server's and a client's estimate. `resolveScriptModelId` / `SCRIPT_LEGACY_PROVIDER_MODELS` (`@nodaro/shared/llm-models`): the model a Generate Script call runs on (an explicit model, else a legacy script provider's, else the default). `scrapeAnalysisQuoteId` (`@nodaro/shared/social`): the whole analysis of such a scrape as one `<key>:<items>u` price id, which `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer with the figure the run is held at (rounded and marked up once).
- da72776: `llmPriceKey(feature, modelId, reasoningEffort?, advancedMode?)` (`@nodaro/shared/llm-models`): the price key of a metered LLM call — `<feature>:<modelId>`, plus `:direct` when the call is served on the vendor's own API (`llmServesDirect`). With no effort given, the default effort of the feature the call borrows its defaults from applies. `modelId` must be the resolved model (an empty id throws). Ask `POST /v1/credits/model-costs` for the key to get the call's estimated price. Also `LLM_FEATURE_DEFAULTS_FROM` / `llmDefaultsFeature(feature)`: which feature's defaults Generate Structured (`llm-structured`), Text to Picker (`text-to-picker`) and the Choose Best judge (`reduce:pick-best-llm`) run with.
- 5730599: Mask Composite takes `fill`: `"video"` (the default — the foreground, as before), `"pixelate"` (the background itself in blocks of `pixelSizePct` % of the frame width, 0.2–10, default 1.25) or `"blur"` (the background blurred, gaussian sigma `blurStrengthPct` % of the frame width, 0.1–5, default 2) — both relative, so a setting looks the same at any resolution. Pixelate and blur take no foreground: `MaskCompositeRequest.foregroundUrl` is now optional (required for the video fill), the result follows and is priced on the background, and the result always carries the background's sound (`audioSource` is ignored for these fills). `@nodaro/shared` adds `MASK_COMPOSITE_FILLS`, the `PIXEL_SIZE_PCT_*` / `BLUR_STRENGTH_PCT_*` bounds, the new defaults and settings fields, and `maskCompositeFillOf` / `maskCompositeUsesForeground` / `maskCompositeLeadHandle` / `maskCompositeEffectiveAudioSource`. `nodaro media mask-composite` gains `--fill`, `--pixel-size-pct` and `--blur-strength-pct`; with `--fill pixelate|blur` it takes `<backgroundUrl> <maskUrl>`.
- 23af759: Mask Composite takes `opacity` (0–1, default 1): how strongly the foreground covers the background inside the mask — inside it the result is `opacity × foreground + (1 − opacity) × background`. `MASK_COMPOSITE_BOUNDS` gains `OPACITY_MIN` / `OPACITY_MAX`, `MASK_COMPOSITE_DEFAULTS` and `MaskCompositeSettings` gain `opacity`, and `resolveMaskCompositeSettings` clamps it. `client.media.maskComposite` documents the field (its `MaskCompositeRequest` carries it).
- 5730599: Video Mask takes `holdLastMask` (default false): frames where the subject is lost — a mask covering under 0.002 % of the picture (`VIDEO_MASK_LIMITS.HOLD_EMPTY_BELOW_FRACTION`) — repeat the most recent non-empty mask; frames before the first detection stay empty, and the frame count, rate and size are unchanged. `VIDEO_MASK_DEFAULTS` and `VideoMaskRequest` gain the field; the job output reports `heldFrames` when it is on. `nodaro media video-mask` gains `--hold-last-mask`.

  Video Mask also takes `minSubjectHeightPct` (0–100, default 0 = off): every connected region (8-connected) whose bounding box is shorter than that % of the frame height is dropped from each frame, before `holdLastMask` — so a frame left with only small regions is held from the last frame with a big subject. `VIDEO_MASK_LIMITS` gains `MIN_SUBJECT_HEIGHT_PCT_MIN` / `MAX`; the job output reports `droppedRegions` when it is on. `nodaro media video-mask` gains `--min-subject-height <pct>`.

  Video Mask also takes `maxSubjectHeightPct` (0–100, default 0 = off), the mirror of the minimum: regions TALLER than that % of the frame height are dropped, in the same pass and before `holdLastMask`. With both set a region is kept when min ≤ height ≤ max; min > max is refused (400). `VIDEO_MASK_LIMITS` gains `MAX_SUBJECT_HEIGHT_PCT_MIN` / `MAX`. `nodaro media video-mask` gains `--max-subject-height <pct>`.

- a7b7f73: Video Mask `zone` and `perShot`, on every surface.

  - `@nodaro/shared`: `VIDEO_MASK_LIMITS.ZONE_MARGIN_PCT_MIN` / `ZONE_MARGIN_PCT_MAX` (0–49 % a side), `VIDEO_MASK_DEFAULTS.zone` (`null`, off), `VIDEO_MASK_DEFAULTS.perShot` (`false`, off), the `VideoMaskZone` type (`{ leftPct, rightPct, topPct, bottomPct }`) and `resolveVideoMaskZone`, which reads a zone the way the region filter does (margins clamped to 0–49, anything else 0, all 0 = null).
  - `POST /v1/video-mask` accepts `zone`: only the regions whose bounding-box centre lies inside the inner rectangle the margins leave are kept, after the size cuts and before `holdLastMask`. It accepts `perShot`: the clip's scene cuts are found first and every cut starts a new model request, so the subject is detected again in every shot (a subject that appears after a cut is found) and `holdLastMask` never carries a mask across a cut; each shot's mask is fitted to that shot's exact frame count, so a clip with no cut gives the same mask, fitted to the clip's exact frame count. The job's output reports `shots`.
  - `@nodaro/sdk`: `VideoMaskRequest` (and so `client.media.videoMask`) gains `zone?: { leftPct?, rightPct?, topPct?, bottomPct? } | null` (each 0–49 % of the frame, a margin left out is 0; null = off) and `perShot?: boolean`.
  - `@nodaro/cli`: `nodaro media video-mask` gains `--zone L,R,T,B` (each margin a plain decimal — `5`, `5.`, `.5` — as the API reads it) and `--per-shot`.

## 3.37.0

### Minor Changes

- 82169cf: `LLM_FEATURE_DEFAULTS["describe-to-picker"]` is now `gemini-3.8-flash` (it was `claude-opus-5.5`), so a Describe to Picker or Text to Picker call that omits `llmModel` runs on Gemini 3.8 Flash at Auto. `LLM_FEATURE_DEFAULT_EFFORTS` changes shape: each entry is now `{ model, effort }` — the model the effort belongs to — instead of a bare effort (a consumer reading the table directly must read `.effort`; `defaultReasoningEffort(feature, modelId)`, the sanctioned reader, keeps its signature and now returns `"high"` only for `claude-opus-5.5` on `describe-to-picker` — every other model, the default included, gets `undefined`, Auto). New: `DESCRIBE_TO_PICKER_MODELS`, the models the node offers and its route accepts (the structured vision models minus `DESCRIBE_TO_PICKER_WITHHELD_MODELS` — Claude Fable 5), and `LLM_STRUCTURED_WITHHELD_MODELS`, the same set as every legend-sized structured read (`POST /v1/text-to-picker`, `POST /v1/llm/structured`) withholds it.
- fbf0b82: `renderLoneRow(renderId, nodes, edges, batchOf)`: the row a render run once reads behind a pass-through node (Camera Switch) whose batch has exactly one delivered row — so a multicam Clip Pack whose every clip's Camera Switch but one failed still stamps that clip's `clipKey` and plan basis. Pass `row ?? renderLoneRow(…)` to `renderPlanClipKey` / `renderPlanBasis`. Additive.
- f75505f: `ScheduleRetry` — the Schedule Trigger's "Retry on failure" policy (`afterMinutes`, `maxAttempts`, `cheapLanesOnly` — the latter keeps the run's model calls that honour it off the direct-vendor fallback), with `normalizeScheduleRetry`, `SCHEDULE_RETRY_LIMITS` and `SCHEDULE_RETRY_DEFAULTS`, exported from `@nodaro/shared/workflow`. A schedule trigger's `config.retry` (the triggers API) and the node's `data.retry` carry it.
- b3dbb2a: Speaker Layout (`speaker-layout`) joins the published use-case node list (`USE_CASE_NODE_TYPES`) and the unit contracts: a video producer whose `json` pip is an edit (EDL), whose review holds what follows it, and whose `masterAudio` input is not a prompt input.
- 866182e: Suno Separate contract (`@nodaro/shared/models`). This is a public API contract: the separation modes, the stem names and the result/handle fields the API accepts and returns. `SUNO_SEPARATE_TYPES` lists the three modes (`separate_vocal`, `split_stem`, and the new `split_stem_advanced`, which isolates one named instrument). `SUNO_STEM_NAMES` lists the 98 instrument names that mode accepts, with `DEFAULT_SUNO_STEM_NAME` (`"Lead Vocal"`). `SUNO_SEPARATE_STEM_FIELDS` / `SUNO_SEPARATE_TAKE_FIELDS` / `SUNO_SEPARATE_RESULT_FIELDS` / `SUNO_SEPARATE_META_FIELDS` name the fields a run's output carries: the per-stem URLs plus a new `otherUrl`, the one-instrument takes `isolatedUrl` / `withoutUrl` / `isolated2Url` / `without2Url`, and `separateType`, `stemName`, `engineUsed`, `sunoRefused`, `fallbackReason`. `sunoSeparateCreditId` gives the credit id each mode is priced from. `sunoSeparateHandleUrl` and `sunoSeparatePrimaryUrl` map a run's output to the URL behind each handle. A stem that did not come back stays empty and is never filled with the main audio.

  `NODE_TYPE_EXECUTION_DATA_KEYS` gains a `suno-separate` entry: every result field and the run facts `separateType`, `engineUsed`, `sunoRefused` and `fallbackReason` (not `stemName`, which is the node's setting). A finished run's stems and takes therefore stay out of undo history, node presets and exported templates.

### Patch Changes

- fbf0b82: Clip Pack's Master audio input is a non-prompt input in the published unit contracts.
- bc00ecf: Tighten Episode's Master audio input is a non-prompt input in the published unit contracts, and a node preset no longer carries a use-case node's recordings order (`mediaOrder`) or its last run's cameras report (`useCaseCameras`).
- 4636a3e: Trailer's Master audio input is a non-prompt input in the published unit contracts.

## 3.36.0

### Minor Changes

- 1f772b2: `luma-modify` has a `MODEL_CATALOG` entry (video, `v2v`), made by the new `luma` maker, so `/v1/models` and `list_models` list it.

## 3.35.0

### Minor Changes

- 589f01a: Clip Pack (`clip-pack`) — a podcast or interview recording cut into a pack of short clips, each framed and captioned by default, in one call.

  - `@nodaro/shared`: `clip-pack` joins `FAN_OUT_EACH_HANDLES` (its `clips` output is one clip per planned clip: each on an Each wire), `DYNAMIC_PRODUCER_TYPES` (its clips are video, or audio for an audio recording) and `REVIEW_HOLDING_USE_CASE_TYPES` (a Clip Pack with Review before render on holds what follows it, like Tighten Episode). Its `json` output (the plan's clip set) is declared an EDL, and its clips present as media. New `SpeakerSwitchId` type (a Speaker View switch id: `cut`, `pan`, `zoom` or `xfade:<transition>`). New `USE_CASE_NOTHING_KEPT` (`"use_case_nothing_kept"`) and `USE_CASE_NOTHING_KEPT_MESSAGE`: a Render final whose review dropped every clip is refused 409 before anything is held or written.
  - `@nodaro/sdk`: `client.edit.clipPack` and `client.edit.estimateClipPack` (`ClipPackInput`, its `framing.switchType` a `SpeakerSwitchId` and its `emphasisStyle` a `ClipPackEmphasis`, `CLIP_PACK_MIN_TARGET_SEC`, `CLIP_PACK_MAX_TARGET_SEC`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"clip-pack"`, and `continueUseCase` continues a Clip Pack run (from where it failed, or its Render final of the kept clips) on its own route. An earlier SDK does not know `"clip-pack"`: it continues a Clip Pack run on the Tighten Episode route, which answers `not_found` — upgrade to continue Clip Pack runs.
  - `@nodaro/cli`: `nodaro edit clip-pack --media <url> [--count <n>] [--length <sec>] [--framing <aspect>|none] [--layout <layout>] [--switch <id>] [--emphasis <style>] [--no-captions | --caption-style <style>] [--review] [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints each clip when the run completes; with `--review`, how to render the kept clips); `nodaro edit continue-use-case --type` accepts `clip-pack`.

- e3da394: Speaker Map's JSON pips (`speaker-map`: `json` other, `edl` edit) join the published unit contracts (`UNIT_JSON_PIPS`), so a wire from either output is read as that kind of JSON.

### Patch Changes

- e3da394: `NON_PROMPT_TEXT_LANES` routes Camera Switch's new `speakerMap` input (a wired Speaker Map result) off the prompt: a list fanned into it is never written into the prompt.
- 589f01a: A node preset never captures or applies `settingsBeforeAudio` (`PRESET_EXCLUDED_KEYS`): the picture settings an audio recording turned off on a Tighten Episode or Clip Pack node are that node's own memory of its wiring, given back when a video is wired again — never a reusable setting. A preset saved from an audio-locked node carries none.

## 3.34.0

### Minor Changes

- ea9cb97: A failed run of a saved workflow can be continued from where it stopped. `client.workflows.run` takes `continueMode: "from-failed"` with `continueFromExecutionId` (the run that failed); `nodeIds` is optional with it (default: the nodes the first run of its chain was started on — every node for a run of every node — plus every node the failed run left failed or held back), and the run executes only the nodes that run did not complete — what it completed is handed on, never run or charged again (per node: a node that failed runs again in full, every list item included). When a later continuation of that run completed only part of what it left, the run builds on the newest such one, and `RunWorkflowResult.continuedFrom` names the execution it continued from. `client.workflows.run` also takes a third argument, `{ idempotencyKey }`, sent as the `Idempotency-Key` header (a retry with the same key answers the run already started, `deduped: true` on the result). A run a later continuation supersedes is refused with `continuation_superseded`: one that failed is the one to continue, and one that completed everything the run left means the work is done. The CLI's `nodaro workflows run` takes `--continue-from <executionId>`, `--from-failed` and `--idempotency-key <key>`, and says when a continuation was built on a later one. A Render final, or a run of named nodes, that continues the newest later continuation joins the chain too. When the newest later continuation stopped at a Preview review — of a render, or of a Tighten Episode with review on — the run is refused with `continuation_preview_pending`: the answer names that run, what holds it, and the one run that finishes it (`next`, to send as the body of `client.workflows.run`; for a single render it is that run's Render final). The SDK throws it as the new `ContinuationPreviewPendingError` (`@nodaro/sdk/errors`: `executionId`, `renderNodeIds`, `reviewNodeIds`, and `next`, typed `HeldFinalRun`), so `client.workflows.run(workflowId, error.next)` finishes it. A Tighten Episode or Chapters node resumes its earlier failed attempt only when its inputs and settings are still the ones that attempt ran with; otherwise it runs fresh. `@nodaro/shared`: the `continuation_not_failed` and `continuation_superseded` codes now document the saved-workflow lane too, and the new `CONTINUATION_PREVIEW_PENDING` code joins `RUN_CONTINUATION_CODES`.
- 25c5f17: Trailer (`episode-trailer`) — a 20–40 second trailer of a podcast recording, delivered in each chosen social format, in one call.

  - `@nodaro/shared`: `episode-trailer` joins `FAN_OUT_EACH_HANDLES` (its `media` output is one trailer per format: each on an Each wire), `VIDEO_PRODUCER_TYPES` and `REVIEW_HOLDING_USE_CASE_TYPES` (a Trailer with Review before render on holds what follows it, like Tighten Episode). Its `json` output is declared an EDL, and its `introCard` input is not a prompt lane. A client that branches on a refused review run already matches every code with `isPreviewRefusalCode`.
  - `@nodaro/sdk`: `client.edit.episodeTrailer` and `client.edit.estimateEpisodeTrailer` (`EpisodeTrailerInput`, `TRAILER_FORMATS`, `TrailerFormat`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"episode-trailer"`, and `continueUseCase` continues a Trailer run (from where it failed, or its Render final) on its own route. An earlier SDK does not know `"episode-trailer"`: it continues a Trailer run on the Tighten Episode route, which answers `not_found` — upgrade to continue Trailer runs.
  - `@nodaro/cli`: `nodaro edit episode-trailer --media <url> [--intro-card <url>] [--formats 9:16,1:1,4:5,16:9] [--review] [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints each format's trailer when the run completes, then the formats that could not be rendered; with `--review`, how to render it final); `nodaro edit continue-use-case --type` accepts `episode-trailer`.

- 435c134: LLM catalog: `gemini-3.7-flash` is retired. It leaves every model picker and advertised model list (`PICKABLE_LLM_MODELS`, `groupLlmModelsByVendor`, `orderedLlmModels`) but stays in `LLM_MODEL_IDS`, so saved nodes and API calls naming it keep validating and running. Its KIE lane now sends `gemini-3.8-flash`'s endpoint and declares it with the new `kieServedAs` field; its direct Google lane (and Advanced mode) still serves Gemini 3.7 Flash. `getLlmModel("gemini-3-8-flash-openai")` always resolves to `gemini-3.8-flash`, and the old `gemini-3-7-flash-openai` slug still resolves to `gemini-3.7-flash`. New: `LlmModelDef.retired`, `LlmModelDef.kieServedAs`, `PICKABLE_LLM_MODELS`, `pickableLlmModels(currentId?)`, `isLlmModelRetired(id)`.
- 42001e0: LLM catalog gains `gemini-4-argon` (`@nodaro/shared/llm-models`), premium tier, served ONLY on Google's own API: the new `directOnly` registry flag says a model has no aggregator lane (no primary, no fallback), and `llmServesDirect` is true for such a model on every call, so it always builds the direct credit rung (`<feature>:premium-direct`). Reasoning is `low | medium | high` — Google refuses its minimal level on this model, so `none` is not offered. It reasons with no effort sent (`thinkingDefaultOn`). Image-only modality caps by decision: the model reads video and audio, but it stays out of the video-analysis models until a Video Analysis bake-off decides its tier. It is the default of no feature.
- 8eacb99: `DESCRIBE_TO_PICKER_FALLBACK_MODEL` (`@nodaro/shared/llm-models`): the model describe-to-picker re-asks once, at its own price, when a Claude analyzer is unavailable for a reason on the platform's side — `gemini-3.8-flash`.
- 5cf6e9d: Claude Sonnet 5.5 joins the film pipeline's pinnable Script LLMs: `PIPELINE_PINNABLE_SCRIPT_LLMS` (and so `PIPELINE_ACCEPTED_SCRIPT_LLMS` and `PipelineConfigSchema`'s `script_llm`) now lists `claude-sonnet-5-5`. A pipeline pinned to `claude-sonnet-4-6` keeps its pin.
- d1bbb43: Generate Mask from the CLI: `nodaro media generate-mask <imageUrl> <prompt> [--threshold <n>] [--watch]` selects a subject described in plain text in an image (`POST /v1/generate-mask`, Grounded SAM) and returns a job whose output carries `maskUrl` (a black-and-white mask PNG, white = the subject) and `imageUrl` (the source image, passed through unchanged). It runs through the SDK's typed `nodes.run("generate-mask", …)`, the one SDK way to start it. `@nodaro/shared/media` adds the wire contract — `GenerateMaskRequest`, `GenerateMaskOutput` and `GENERATE_MASK_LIMITS` (prompt 1–500 characters, threshold 0–1, default 0.3) — which the route now validates against.
- b5f28a5: Typed image routes beside generate-image: `nodes.run` / `runAndWait` now have overloads for `image-to-image` (`ImageToImageParams`), `edit-image` (`EditImageParams` — either `imageUrl`, or `taskId` with one of the Grok task-op providers, never both), `generate-mask` (`GenerateMaskParams`; `runAndWait` resolves `GenerateMaskJobOutput`, the source `imageUrl` and its `maskUrl`) and `split-image` (`SplitImageParams` on `run` only — it is free and synchronous and answers `SplitImageResult`, the tiles as `{ name, url }[]`). The three job routes answer `ImageJobStarted`, so `result.jobId` is a `string` without a cast. `GenerateImageParams` also types the inpaint fields `baseImageUrl` and `maskUrl` (white = the area to change), plus `strength` and `guidanceScale`. The params take the platform's own vocabularies, re-exported from the SDK: `ModifyImageProvider`, `ImageEditProvider`, `TaskChainedEditProvider`, `ImageAspectRatio`, `ImageResolution`, `ImageQuality`, `ImageRenderingSpeed`, `ImageEditTargetResolution`, `TopazUpscaleFactor`, `ImageToImageAttachColumn`.

  `@nodaro/shared` exports those lever vocabularies as tuples the routes' validation is now built from — `IMAGE_RESOLUTION_VALUES`, `IMAGE_QUALITY_VALUES`, `IMAGE_RENDERING_SPEED_VALUES`, `IMAGE_EDIT_TARGET_RESOLUTION_VALUES`, `IMAGE_TO_IMAGE_ATTACH_COLUMNS` — and `TASK_CHAINED_EDIT_PROVIDER_IDS` (with its type `TaskChainedEditProvider`), from which `TASK_CHAINED_EDIT_PROVIDERS` is now built. The values are the ones the routes already accepted, so nothing changes on the wire: an app that sent these bodies untyped keeps working (the generic `run(type: string, …)` overload is unchanged). The compile-time check applies to a body typed as the params type (`const params: EditImageParams = …`, or `{ … } satisfies EditImageParams`): a body written inline that the typed overload rejects still falls through to the untyped overload and resolves the untyped `RunNodeResult`, so use `satisfies` to get the check.

- 42001e0: The Meta Ads and Instagram per-post AI analysis gains a `premium-direct` rung (`@nodaro/shared/social`): `META_ADS_ANALYSIS_TIERS` is now the LLM credit rungs (`LLM_CREDIT_RUNGS`) and `metaAdsAnalysisTier(model)` returns the rung a call on that model bills on. A model served on its provider's own API (a `directOnly` one, e.g. `gemini-4-argon`) moves one rung up, so a premium one prices at `META_ADS_ANALYSIS_CREDITS_PER_AD["premium-direct"]` and on the `<scrape>:<tier>:analysis:premium-direct` / `<feature>-analysis:premium-direct` ids. Every other model returns exactly the tier, id and price it did before. New `llmCreditRung(modelId, reasoningEffort?, advancedMode?)` (`@nodaro/shared/llm-models`) is the rung half of `buildLlmCreditIdentifier`, for features with their own id shape.
- 8eacb99: `LLM_FEATURE_DEFAULTS`: every feature that defaulted to `claude-sonnet-4.6` — `ai-writer`, `scene-graph-ai`, `after-effects`, `motion-graphics`, `motion-graphics-lottie`, `lottie-overlay`, `3d-title`, `3d-scene`, `image-to-text`, `image-critic`, `pick-best-llm` — now defaults to `claude-sonnet-5.5`. Same standard tier, so the same credit rung; `claude-sonnet-4.6` stays in the registry for callers that name it.
- 2f89724: Speaker Map's result contract (`SpeakerMapResult`, `speakerMapResultOf`, `speakerMapByOrdinal`, its version and limits), and Camera Switch takes a wired Speaker Map result and an ordinal override (`speakerMapByOrder`) in `cameraSwitchSettingsPayload`, merged by one exported rule (`cameraSwitchSpeakerMap`).
- 25c5f17: `FAN_OUT_EACH_HANDLES` (`@nodaro/shared/nodes`) can now include rows declared by node units, as well as its hand-written ones. A unit declares its row in `contract.fanOutEach`: the output pips an "each" edge reads one item at a time when the node ran once per item, and the pip that an edge naming no pip reads. Each row holds only a node type id and pip ids. `defaultEdgeOutputMode`, `listResultsServeHandle` and the table's shape are unchanged, and so are its hand-written rows.
- 3840a98: `USE_CASE_NODE_TYPES`, `UseCaseNodeType` and `isUseCaseNodeType` are exported from `@nodaro/shared/nodes`: the use-case node types, each a route `POST /v1/<type>` (+ `/estimate`, `/continue`). The node-unit contract (`generated/unit-contracts.ts`) also carries the JSON pip kinds, the non-prompt inputs, the review holds and the published-app presentation of node units; the existing tables compose them, and their contents are unchanged.
- aa97e61: One frame-slot convention for every video model whose frames share its reference-image list: the caller's own reference images come first, in order, so an image token N always means their Nth reference; a wired start (and end) frame is appended after them and bound in the prompt as the opening (closing) frame in the provider's own syntax; at the image cap the frames are kept and trailing caller references are dropped.

  `@nodaro/shared`:

  - New exports `videoProviderAppendsFrames()` (the model puts its frames after the caller's references in one image list), `videoProviderRefModeFrameSeats()` (how many image seats a reference run's frames take: the start frame, plus the end frame where the model takes one) and `videoProviderReferenceSyntax()` / `VideoReferenceSyntax` (`"@image_N"` | `"@image(n)"` | `"[Image N]"`), plus `VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL`. A client that budgets or cites references by ordinal (the cloud plugins) can derive from these instead of a hand-kept list.
  - New optional catalog field `referenceSyntax`, declared on Grok Imagine 1 (`@image(n)`) and HappyHorse Ref2V (`[Image N]`).

  `@nodaro/prompts`:

  - New `placeFramesAfterReferences()` — the one implementation of the convention, used by the Seedance 2 resolver (byte-identical output) and by the Gemini Omni, VEO and Grok / HappyHorse assemblies.
  - New `imageBindingFor(syntax)`; `identityRefsSentence()` takes an optional ordinal renderer.

- 3e4a5cd: References-only video runs are decided by a catalog capability.

  - A new catalog feature, `reference-to-video`: the model's provider runs from reference images alone, with no start frame. Declared on every video model whose provider contract accepts that — the Seedance 2 family, MiniMax H3, Wan 3.0 / Prime, Gemini Omni / Flash, VEO 3.1 Fast / Lite, Grok Imagine 1 (`grok-i2v`), HappyHorse Ref2V and Vidu Q4 — and requires `reference-image`.
  - New export `videoProviderRunsFromReferences()`.
  - `resolveVideoModeForInputs` now sends a references-only run on a single-id model with no text-to-video mode that declares the feature (HappyHorse Ref2V, Vidu Q4) to `image-to-video`, so it is no longer refused as "image required" by any surface that resolves through it. Every other model resolves exactly as before, and a run with nothing wired still resolves to the gated text-to-video lane.

- 3e4a5cd: A new KIE video model in the catalog: **Vidu Q4** (`vidu-q4`), made by ShengShu.

  `@nodaro/shared`:

  - Catalog entry `vidu-q4`: one id over two provider endpoints, picked by what is wired — a start frame alone runs image-to-video (the output keeps the frame's shape, the prompt is optional); any reference image or reference audio runs reference-to-video (1–15 reference images, up to 3 reference audio clips, a prompt required, aspect `16:9` / `9:16` / `1:1` / `4:3` / `3:4`). A wired start frame joins the reference images in reference mode. 3–16 s in whole seconds (default 5), `540p` / `720p` (default) / `1080p` / `2k` / `4k`, native audio behind a boolean `audio` lever (on by default, classified `ambient`), no seed.
  - `modes` is `["i2v"]`: the provider has no text-to-video and no start/end-frame mode, so `vidu-q4` joins `IMAGE_TO_VIDEO_PROVIDERS`, the image-required section of `TEXT_TO_VIDEO_PROVIDERS`, and the derived `VIDEO_PROVIDERS_REQUIRING_IMAGE`. No `end-frame` feature. It derives into `GVP_SUPPORTED_PROVIDERS` (keyframes only — no `video-reference`, so not `GVP_EXTEND_PROVIDERS`).
  - A new maker, `shengshu` ("ShengShu").
  - New exports `VIDU_Q4_PROVIDERS` / `isViduQ4Provider()`, `VIDU_Q4_DEFAULT_RESOLUTION` and `normalizeViduQ4Resolution()` — the provider's wire enum is lowercase, so the normalizer only folds case and collapses an unknown value to 720p; the credit identifier bills through the same function, so the billed tier always matches the rendered one.
  - New exports `VIDEO_REF_AUDIO_RULES` and `checkRefAudioRules()` (types `RefAudioRule`, `RefAudioProbe`, `RefAudioCheck`): a provider's documented per-clip reference-audio contract (accepted formats, minimum and maximum length). Vidu Q4 accepts MP3 only, 3–12 s per clip; an unreadable probe field is ignored, never rejected.
  - Credit identifiers: `vidu-q4:<N>s:<resolution>` — one per-second ladder for both endpoints and for audio on or off (no reference or audio dimension). An omitted resolution prices the 720p tier and an omitted duration the 5 s tier, matching what renders; `uiResolutionFill` / `uiDurationFill` return the same defaults.

  `@nodaro/prompts`:

  - A new `VIDU_Q4_DOCTRINE` entry: the two-endpoint mode pick, the start-frame fold in reference mode, the reference caps and the MP3 / 3–12 s audio rule, built from the provider's contract only.
  - Prompt-wizard capability lines for `vidu-q4`.

### Patch Changes

- 641e2e9: Chapters (`episode-chapters`) — list a podcast recording's chapters in one call.

  - `@nodaro/shared`: its chapter list is declared a JSON output that is neither a Transcript nor an EDL, and a published app shows its show notes as text.
  - `@nodaro/sdk`: `client.edit.episodeChapters` and `client.edit.estimateEpisodeChapters` (`EpisodeChaptersInput`); `USE_CASE_NODE_TYPES` / `UseCaseNodeType` gain `"episode-chapters"`, and `continueUseCase` continues a Chapters run on its own route. An earlier SDK knows only `"tighten-episode"`: it continues a Chapters run on the Tighten Episode route, which answers `not_found` — upgrade to continue Chapters runs.
  - `@nodaro/cli`: `nodaro edit episode-chapters --media <url> [--plan-tier <tier>] [--instructions <text>] [--style-guide <text>] [--watch]` (with `--watch`, prints the show notes when the run completes); `nodaro edit continue-use-case --type` accepts `episode-chapters`.

- d551823: The producer sets (`VIDEO_PRODUCER_TYPES`, `AUDIO_PRODUCER_TYPES`, `IMAGE_PRODUCER_TYPES`, `DYNAMIC_PRODUCER_TYPES` in `@nodaro/shared/nodes`) now also take their members from generated per-node contract rows (a node type and its producer kind). There are none yet, so every set is unchanged.
- b4ce8e5: `gif-to-video`'s producer kind now comes from a generated contract row instead of the hand-written `VIDEO_PRODUCER_TYPES` list. The set has the same members; `gif-to-video` is now listed after the hand-written ones.
- c645465: `remove-audio` is the first node whose producer kind comes from a generated contract row instead of the hand-written `VIDEO_PRODUCER_TYPES` list. The set has the same members; `remove-audio` is now listed last.

## 3.33.0

### Minor Changes

- 9ddf163: Every model in the catalog names the company that made it, and can carry that company's mark. `client.models.list()` (`GET /v1/models`) adds two optional fields to each `ModelSummary`, both absent on an older server: `maker` — `{ id, name }` (new exported type `ModelMaker`), the company behind the model, with a stable id per company (`"google"`, `"black-forest-labs"`) an app can key its own assets on — and `logoUrl`, the maker's official mark (an SVG) on the instance's own media CDN, or `null` when the instance publishes none. Nothing has to change to keep working. To show the marks, read `maker` and `logoUrl`, use the address as given (it carries the file's version, so a replaced mark arrives under a new address), and draw a fallback such as the maker's name or initial when either is missing or `null`, or the maker id is one you do not know. A `logoUrl` is listed only once its file is in the instance's storage, never before it is uploaded. `@nodaro/shared`: `ModelCatalogEntry` gains a required `maker`, with the `MODEL_MAKERS` registry, `ModelMakerId`, `ModelMaker`, `isModelMakerId` and `modelMakerOf` (undefined for an entry whose maker is not in the registry; code that builds its own catalog entries must add a `maker`). `nodaro models list` shows a maker column, and `--json` carries both fields.

### Patch Changes

- ab1a3f2: Outbound webhooks: register an https endpoint and your server is POSTed every `job.completed` / `job.failed` of your account instead of polling `jobs.get()` — signed, retried with backoff for about 43 hours, every attempt in a delivery log. `client.webhooks` — `create` (returns the endpoint's `whsec_…` signing secret, this once), `list`, `get`, `update` (address, events, description, switch on/off), `delete`, `rotateSecret` (a new secret; the old one keeps signing beside it for a grace period, a day by default, `gracePeriodSeconds: 0` to end it at once), `deliveries` (the log), `getDelivery` (one delivery by id) and `test` (a ping) — over the new `/v1/webhook-endpoints` routes, plus `verifyWebhookSignature` (and `WebhookSignatureError`) to check a delivery's `Nodaro-Signature` header on the raw body with Web Crypto (Node 20+, edge runtimes, browsers). Nothing changes for an app that does not register an endpoint. OAuth app tokens need `jobs:read`, and an endpoint registered with an app's token receives only the jobs that app submitted. CLI: `nodaro webhooks list | get | create | update | delete | rotate-secret [--grace <seconds>] | deliveries | test [--wait]`.

  `@nodaro/shared`: `isPrivateOrReservedIP` (and `isLocalOrPrivateHostname`) now refuse the whole of link-local `fe80::/10` (it matched only `fe80:`), site-local `fec0::/10`, local-use NAT64 `64:ff9b:1::/48`, Teredo `2001::/32` and the IPv4 `192.0.0.0/24`, and judge NAT64 `64:ff9b::/96` and 6to4 `2002::/16` addresses by the IPv4 address they reach. Anything with a colon that is not a valid IPv6 address is refused.

## 3.32.0

### Minor Changes

- 877d84f: `styleCaptionPlan` returns its segments as the add-captions segment schema parses them, so a caption plan's word entries carry `timestampMs` / `confidence` (null) exactly as a route request would. New `isBareDashToken` / `trimEdgeDashTokens`: the rule that a caption line never starts or ends on a lone dash token.
- 80ac0c8: `videoSfxQuoteCreditId` and `pitchTempoQuoteCreditId`: the price id an estimate names before a run. A known length is the id its run is charged; an unknown length is the most a run can be charged — Video SFX's 300-second row, Pitch & Tempo's 30-minute id — so a quote is never below the charge.
- 8b88e2e: Subpath entry points: `@nodaro/shared/<entry>` for `apps`, `captions`, `catalogs`, `credits`, `edl`, `entities`, `i18n`, `llm-models`, `media`, `model-catalog`, `models`, `nodes`, `organizations`, `pipeline`, `scene3d`, `social`, `types`, `ugc`, `video` and `workflow` (ESM, CJS and types for each). Importing a subpath loads only that domain's modules instead of the whole package. Additive: the root `@nodaro/shared` still exports every name it did, and is the union of the subpaths. The build is now split into shared chunks, so a value imported from a subpath and from the root is the same instance.

  CJS only: because the CommonJS build is now split into chunks, its exports are defined as getters (enumerable, read-only) instead of writable data properties. Code that assigns to a `require()`d export or spies on it in place (for example `jest.spyOn` on the module object) must mock the module instead; ESM consumers are unaffected.

- 6aad69d: The Site Capture node's wire contract: `siteCapturePageUrl`, `siteCaptureMaxStills`, `siteCaptureStills`, `siteCaptureStillUrls` and `siteCaptureNodeOutputs` read what the node captures and what its `image` (the stills, in page order) and `json` pips hand on.
- 7df1ca0: Speech quotes that equal the charge: `speechQuoteCreditId(model, units)` names the exact price of a whole length-priced speech request (`<model>:per-100-chars:<N>u`), which `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer on an instance that prices speech by length. `parseSpeechQuoteCreditId`, `isSpeechLengthPriceId` and `speechLengthPriceModel` read such ids back. A request is priced as a whole and rounded once, so a client quotes that answer instead of multiplying the per-100-characters row by the units, which can come to more; the `:per-100-chars` row's catalog note now says so.
- 38373ca: Tighten Episode — tighten a podcast recording in one call.

  - `@nodaro/sdk`: `client.edit.tightenEpisode`, `client.edit.estimateTightenEpisode` and `client.edit.continueUseCase` (with the `TightenEpisodeInput`, `TightenEpisodeJobResult`, `TightenEpisodeEstimate`, `UseCaseContinueInput` and `UseCaseRequestOptions` types; an optional `idempotencyKey` is sent as the `Idempotency-Key` header). New `ContinuationRefusedError` (a `NodaroError`): a 409 whose body names a job (`already_running`, `continuation_superseded`, `render_final_already_rendered`) now carries that `jobId`; every other 409 is unchanged. `client.audio.mix` takes `endAt` (`"longest"`, the default, or `"voice"`: the mix ends when the ducked-under voice ends).
  - `@nodaro/cli`: `nodaro edit tighten-episode --media <url> [--music <url>] [--output video|audio] [--framing <aspect> [--layout <layout>]] [--no-captions] [--review] [--plan-tier <tier>] [--instructions <text>] [--watch]`, and `nodaro edit continue-use-case <jobId> --mode from-failed|render-final [--edit <file.json>] [--idempotency-key <key>] [--watch]` — a refusal that names another job prints its code and that job.
  - `@nodaro/shared`: the `tighten-episode` node type joins `DYNAMIC_PRODUCER_TYPES` (its output is video or audio by its settings), the video output types of the presentation helpers, the JSON output kinds (its `json` is the plan's EDL) and `NON_PROMPT_TEXT_LANES` (its `music` input is never a prompt). New continuation exports: `CONTINUATION_NOT_FAILED`, `CONTINUATION_SUPERSEDED`, `CONTINUATION_SETTLING` (a retry answer, outside `RUN_CONTINUATION_CODES`), `RENDER_FINAL_ALREADY_RENDERED` and `RENDER_FINAL_ALREADY_RENDERED_MESSAGE`. `RUN_CONTINUATION_CODES` / `RunContinuationCode` widen with `continuation_not_failed` and `continuation_superseded` — an exhaustive `switch` over `RunContinuationCode` needs two new cases.
  - `@nodaro/shared` (the preview stop rule): a Tighten Episode node with Review before render on holds a run like a render at Preview. New `REVIEW_HOLDING_USE_CASE_TYPES` and `isPreviewHoldingType(type)` (a render node or such a use-case node); `rendersAsPreview(node)` widens to a review-on use-case node that is not running as its own Render final (a `useCaseContinue` render-final naming a job), so `previewStops` and everything built on it hold what follows that node. Four new refusal codes say what held a refused run — `PREVIEW_REVIEW_REQUIRED_REVIEW_ON` (`preview_review_required_review_on`), `PREVIEW_REVIEW_REQUIRED_MIXED` (`preview_review_required_mixed`), `PREVIEW_RENDER_NESTED_REVIEW_ON` (`preview_render_nested_review_on`), `PREVIEW_RENDER_NESTED_MIXED` (`preview_render_nested_mixed`) — recorded on a failed execution, a trigger's refused fire and a sub-workflow node's error; a render-held refusal keeps `preview_review_required` / `preview_render_nested`, as do the HTTP refusals. New `isPreviewRefusalCode(code)` matches all six. **Thin clients that pin `@nodaro/shared` and branch on `preview_review_required` / `preview_render_nested` should switch to `isPreviewRefusalCode`**: a run held by a review-on node otherwise reads as an unknown failure. `RENDER_FINAL_ALREADY_RENDERED` (`render_final_already_rendered`) also fails a Tighten Episode node inside a Render-final continuation run that would render an edit already rendered (nothing is charged, and its descendants do not run).
  - `@nodaro/shared`: `useCaseContinue` joins `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` — a use-case node's continuation is one run's override, so `stripTransientRuntimeData` drops it from every saved graph.
  - `@nodaro/shared`: `withRunOverrides` drops a saved `useCaseContinue` (the new `RUN_ONLY_NODE_FIELDS`) from every node before it merges the run's overrides, as the server's engine does: only the run's own override can make a use-case node continue an earlier run. A node with no override and no such field is still returned as is; apply it once, to the saved graph.

- 85af0b7: UGC videos whose clips are cut from one recorded speech: the `ugc-finish-clips` node type (a video producer that folds its clips into one run), the UGC Script `language` choice, and the wires that run UGC Clips' speech-first steps and UGC Finish (`ugcPrelude`, `ugcClipsPhase`, `ugcFinishPlan`, `ugcFinishOutputs`, `ugcFinishWired`).
- 0cbb622: `ugcClipsOutputs` also answers `finishes`: whether the clips go through UGC Finish's job (the plan-out carries a finish call), so the canvas quote can price the finish.
- 7a150e4: UGC wires: `ugcRunEstimateInput`, `ugcRenderHoldBody` and `ugcRenderHoldVerdict`, the input, the request and the reading of the check a video cut from one recorded speech makes before its clips render (the clips' quote against what the run was checked for), and the sentence it stops with (`UGC_OVER_HOLD_MESSAGE`, `UGC_NODE_MESSAGES.overHold`).
- 5ae85ef: Whole-run quote ids for every run priced per unit: `unitQuoteCreditId(rateId, units)` names the exact price of `units` of a one-unit price row (`<rateId>:<units>u` — the minutes of an Apply EDL or Speaker View render, the 5-second units of Trim / Loop / Combine Videos / Assemble Narrated Video / Mask Composite, the seconds of an LTX 2.3 Pro extend or retake), which `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer with the figure the run is charged; `parseUnitQuoteCreditId` reads one back. A run is priced as a whole and rounded once, so a client quotes that answer instead of multiplying the one-unit row by the units, which can come to more. `speechQuoteCreditId` is this id on a speech model's per-100-characters row.
- a5e47fa: `nodeAspectRatio(nodeType, aspectRatio)` and `PHOTO_AUTO_ASPECT_NODE_TYPES`: on Generate Image and Modify Image an unset aspect ratio is `"auto"`, the value their dropdown shows for it. Both engines now send it, instead of no ratio (which let the model's own default reframe the image).
- 6f27570: `voiceChangerProQuoteCreditId` names each Re-speak slot's engine and whether it speaks a translation (`respeak-v4-<chars>`, `respeak-v4t-<chars>`); `parseVoiceChangerProQuoteCreditId` returns `respeakEngines` and `respeakTranslated` beside the counts. Ids without an engine keep their meaning (the default engine, v3).
- 8db580c: A whole Voice Changer Pro convert as one price id: `voiceChangerProQuoteCreditId(slots)` names the exact price of a convert with these recast voices (`voice-changer-pro:<slot>,…` — `sts-<seconds>` per speech-to-speech voice, `respeak-<characters>` per Re-speak voice, the bare kind for an unknown measure), which `POST /v1/credits/model-costs` and `GET /v1/credits/model-cost` answer with the credits the convert reserves; `parseVoiceChangerProQuoteCreditId` reads one back. The convert is charged the sum of its voices, rounded once, so a client quotes that answer instead of adding up per-voice prices. A dub of N started minutes is quoted as `elevenlabs-dubbing:<N>u` (`unitQuoteCreditId`).

### Patch Changes

- f997550: **@nodaro/shared**

  - `VIDEO_ANALYSIS_BUCKET_CREDITS`, `VIDEO_AUDIT_BUCKET_CREDITS` and the model catalog's video-analysis / video-audit pricing rows are back on the deployed schedule (1–5 credits lower per row than the previous release), so every estimate built on them matches the price a run is charged.

## 3.31.0

### Minor Changes

- 7ae9066: `ModelCatalogEntry.noSeed` and `modelTakesSeed(modelId)`: the catalog now says which models take no seed (Seedance 2.5, HappyHorse 1.1), so a client can hide a Seed control that would have no effect.
- bb9fbb6: `nodes.run(type)` now posts every node type to the route that runs it. Node types whose route is not `POST /v1/<type>` — `llm-chat`, `image-to-text`, `video-composer`, `after-effects`, `motion-graphics`, `lottie-overlay`, `3d-title`, `telegram-channel-feed`, the `suno-*` nodes and the social post nodes — used to get a 404; they now reach their real route, and a per-platform social post node (`x-post`, …) fills in its `platform` when the body leaves it out. A node type with no route of its own (`modify-image`, `paint-mask`, …) rejects with a `NodaroError` of code `node_not_runnable` naming what to run instead, without calling the API; a type that runs only inside a workflow (`upload-image`, `combine-text`, …) rejects with the same error when the API answers that it has no route for it, instead of a bare `NotFoundError`. A `404` about a missing resource is still a `NotFoundError`, which now carries the server's message when the response has no error object.

  `@nodaro/shared` exports the route table the SDK and the platform share: `NODE_RUN_ROUTES`, `NODE_TYPES_WITHOUT_RUN_ROUTE`, `nodeRunRoute(type)` and `SOCIAL_POST_NODE_PLATFORM`.

  `nodaro nodes run <type>` runs through `nodes.run`, so the CLI (standalone binaries included) picks up the same routing and the same early error.

- aed3ad2: Seedance 2.5 Draft mode: `draft` on Seedance 2.5 generation (480p, same price as a 480p run) and the `seedance-2-5-hd` Video Upscale provider that finalizes a draft as the same take at 1080p (`isSeedanceDraftCapable`, `seedanceDraftFinalizeCreditId`, catalog entry; SDK `draft` + typed `VideoUpscaleParams`).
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

- 7ec852c: `ugcClipSavedList`: what a list read takes from a UGC Clip — its last batch, else exactly the take it shows (never its earlier takes).
- b3cac89: `UGC_NODE_RUN_STATE_KEYS["ugc-script"]` now includes `exampleLines`, the display-only spoken lines a template's example run shows on UGC Script until its own first script.

## 3.30.0

### Minor Changes

- 0c1e562: `speakerViewCreditId(quality, tier)` names Speaker View's four per-output-minute rows: `speaker-view` / `speaker-view:proxy` (the `standard` tier) and `speaker-view:complex` / `speaker-view:complex:proxy` (the `complex` tier); a tier that is not exactly `standard` names the `complex` row. `SPEAKER_VIEW_PRICE_TIERS` and `SPEAKER_VIEW_CREDIT_IDS` list them. The render-node registry's `creditId` takes an optional third argument, the render's `priceTier`, and each descriptor lists the ids it can name (`creditIds`). Ids only: which tier a render is in, and its price, are the platform's.

## 3.29.0

### Minor Changes

- c82a744: Video Depth node contract: providers, levers, length gate, credit buckets, catalog entries.

## 3.28.0

### Minor Changes

- db3a4ed: Pitch & Tempo (`pitch-tempo`): shift pitch by semitones and change tempo without changing pitch (Rubber Band), on audio or video.

  - `@nodaro/shared`: the per-minute pricing helpers (`PITCH_TEMPO_PRICING`, `PITCH_TEMPO_LIMITS`, `pitchTempoCreditId`, `pitchTempoStartedMinutes`, `parsePitchTempoCreditId`, `pitchTempoBaseCredits`, `semitonesToPitchRatio`); `pitch-tempo` joins `DYNAMIC_PRODUCER_TYPES` and `AUDIO_PRODUCER_TYPES`.
  - `@nodaro/sdk`: `client.audio.pitchTempo({ audioUrl | videoUrl, semitones?, tempo?, preserveFormants? })` → `POST /v1/pitch-tempo`.
  - `@nodaro/cli`: `nodaro audio pitch-tempo --audio <url>|--video <url> [--semitones] [--tempo] [--no-preserve-formants]`.

- 3ddd7d7: Video Mask and Mask Composite. `@nodaro/shared` adds the wire contracts (`VideoMaskRequest`, `VIDEO_MASK_LIMITS`, `videoMaskCreditId`, `MaskCompositeRequest`, `MASK_COMPOSITE_*`, `resolveMaskCompositeSettings`); `@nodaro/sdk` adds `media.videoMask()` (`POST /v1/video-mask` — a text-prompted SAM 3 mask video) and `media.maskComposite()` (`POST /v1/mask-composite` — a foreground video over a background video through a mask); `@nodaro/cli` adds `nodaro media video-mask` and `nodaro media mask-composite`.
- 99e7ae6: Video Mask: SAM 3.1 (`provider: "sam-3.1"`, the new default) beside SAM 3, and clips up to 5 minutes (segmented in 60-second chunks); `VIDEO_MASK_DEFAULTS`, new price rows per model and length. Mask Composite is priced per started 5 seconds of its result (`maskCompositeUnits`, `MASK_COMPOSITE_UNIT_SEC`). `nodaro media video-mask --model`.

## 3.27.1

### Patch Changes

- 9fe25a3: `speaker-view`'s `tracks` input (Speaker Frames' face-track descriptor) joins the non-prompt input lanes: a list fanned through it is never written into a prompt. Ids only.

## 3.27.0

### Minor Changes

- ea4b6ca: Generate Image's "auto" keeps a wired photo's shape too. `normalizeNodeModelParams` now keeps `aspectRatio: "auto"` on generate-image nodes whose model — or the i2i sibling references swap it to — has no native auto (new `AUTO_ASPECT_AT_RUN_NODE_TYPES`: the source-image types plus generate-image), so the run can resolve it against the photo it sends; with no photo the run snaps it exactly as the write boundary did before. New exports: `normalizedImageGenModelId` — the catalog model `resolveNormalizedImageGen` snaps against (the i2i sibling once references attach), now also used inside it — and `imageGenAutoAspectNeedsSourceImage`, whether "auto" on a Generate Image request can need its photo's size (asked about that model with the assembled reference count, or about both the provider and its sibling when the count is not known yet).
- 51afaf9: `aspectRatio: "auto"` keeps the source photo's shape on models without a native auto. `normalizeModelInput` takes an optional third argument, `{ sourceImage: { width, height } }`: when the request asks for `"auto"`, the model's catalog ratios lack it and the source size is known, the result is the listed ratio nearest the source (`nearestCatalogAspectRatio`: log space, and on this source-size path a tie goes to the ratio listed first). Without a size the result is unchanged. `resolveNormalizedImageGen` accepts the same `sourceImage`. The ratio-token fit (`fitAspectRatioToModel`, used by `normalizeVideoRequestParams`) is unchanged. New exports: `nearestCatalogAspectRatio`, `autoAspectNeedsSourceImage`, `isAutoAspectToken`, `SOURCE_IMAGE_NODE_TYPES` and the `SourceImageSize` / `ModelInputContext` types. `normalizeNodeModelParams` now keeps `"auto"` on image-to-image, modify-image and edit-image nodes for the run to resolve against the source image.
- 174047e: Claude Haiku 5.5 joins the LLM registry as `claude-haiku-5.5` (economy tier): the first Haiku with reasoning effort levels (`low` to `max`). It reasons by default (`thinkingDefaultOn`), does not accept `temperature`, and binds its thinking blocks to the conversation (`conversationBoundThinking`). Claude Haiku 4.5 stays available; its picker description now reads "Previous Haiku".
- 63e91d0: Collection records know whether they were used, and a delete moves a record to the collection's Trash instead of removing it.

  - `usedAt` / `usedBy` and `deletedAt` on every record; `usage` (`all` / `unused` / `used`), `status` (`active` / `trash`), `until`, `order`, and numbered pages (`offset`, with the result's `total`) on the records list; `usedCount` and `trashCount` on a collection; the saving workflow's name and project on a record's `source`.
  - `PATCH /v1/collections/:id/records/:recordId` (`{ used }`) marks one; `DELETE …/records/:recordId` moves it to the Trash; `POST …/records/:recordId/restore` brings it back; `DELETE …/records/:recordId/permanent` deletes a record already in the Trash for good; `POST …/records/bulk` (`{ ids, action: "trash" | "restore" | "delete" }`) does any of those for up to 100 at once.
  - Save to Collection reads a `mediaUrl` (with `mediaKind`) into the record's media.
  - SDK: `collections.records({ usage, status, until, order, offset })`, `collections.setUsed`, `collections.deleteRecord` (to the Trash), `collections.restoreRecord`, `collections.deleteRecordForever`, `collections.bulkRecords`. CLI: `collections records --usage --status --until --order --offset`, `collections mark-used`, `collections remove [--forever]`, `collections restore`, `collections export --until --usage`.

- 70ed87f: A feature can declare the reasoning effort its default model runs at. New exports: `LLM_FEATURE_DEFAULT_EFFORTS` (`describe-to-picker` → `"high"`) and `defaultReasoningEffort(feature, modelId?)`, which returns that effort only when `modelId` is the feature's default model or omitted, and `undefined` otherwise, so a caller on another model keeps its Auto.
- 16d1284: EDL slots can name the face track they followed: `EdlLayout.slots[].follow` (`EdlSlotFollow`: `{ sourceId, trackId, motion: "static" | "glide" }`), optional and additive. `validateEdl` reports a `follow` whose `sourceId` is not the slot's own `source`, an empty `trackId`, or a `motion` other than `static` / `glide` as issues. `normalizeEdl` carries a well-formed `follow` through (unknown keys inside it dropped) and drops a malformed one rather than guessing it. New exports (types only, no runtime values): `EdlSlotFollow`, `EdlSlotFollowMotion`. An EDL without `follow` is unchanged.
- e6d25de: Claude Haiku 5.5 replaces Claude Haiku 4.5 as the film pipeline's offered Haiku Script LLM: `PIPELINE_PINNABLE_SCRIPT_LLMS` now lists `claude-haiku-5-5`. A saved pipeline pinned to `claude-haiku-4-5` keeps its pin. New exports: `PIPELINE_LEGACY_PINNED_SCRIPT_LLMS` (still honoured, no longer offered) and `PIPELINE_ACCEPTED_SCRIPT_LLMS` (both lists, what `PipelineConfigSchema` validates `script_llm` against).
- d72e045: A render's remapped transcript has a declared home: `RenderNodeDescriptor.transcriptOutput` (`{ handle, dataField }`) names the pip and saved node-data field it comes out on — Apply EDL's `json` / `generatedJson`, Speaker View's own `transcript` / `generatedTranscript`. Adds `RENDER_JSON_HANDLE`, `renderTranscriptOutputOf`, `isRenderDataHandle` and `renderSavedJsonOutputs`; `declaredJsonOutput` answers a render's transcript pip as a Transcript, the wordless-transcript preflight walks through it, and `generatedTranscript` is execution data (`EXECUTION_DATA_KEYS`).
- dc1075b: `speaker-frames` joins the `transcript` input lane, folds its `edl` wire (`FAN_IN_TARGETS`: a clip pack runs once over the union of its clips' spans), and declares its `tracks` output as JSON of kind `other` (the stored track file's descriptor). Ids only; no price is set.
- d72e045: `remapTranscriptThroughEdl` keeps a word's full length when it runs across two TOUCHING segments — the next segment resumes the master clock exactly where this one ends (`seg[i].outMs === seg[i + 1].inMs`) and starts on the output exactly where this one ends (no crossfade / `xfade` into it). Such a word used to be clipped at the boundary; a jump in the master clock or an overlap transition still clips it to its first kept part. `normalizeTranscript` is now the one transcript reader with the Cloud plugin's rules: it reads the `start`/`end` aliases when `startMs`/`endMs` are absent (numbers or numeric strings), keeps a zero-width word or segment (also one that rounds to zero width) as a point, as before, drops only a broken one — a missing start or end, a time that is not a finite non-negative number, or an end before its start (an inverted word used to be clamped into a point) — and returns words sorted by start time. `transcriptSpeakerLabels` reads through it, so an untimed word names no speaker and first appearance is in time order.
- 326978f: `Transcript` gains an optional `speakerNames` field: the raw speaker label → display name map a renamed transcript carries (Camera Switch publishes it on its named transcript), so a later node can still find a speaker's original label. `normalizeTranscript` keeps it (entries whose label and name are both non-empty strings; the field is left out when none is left), and `remapTranscriptThroughEdl` carries it through.

### Patch Changes

- 8c9fa49: `claude-fable-5` now declares `thinkingDefaultOn: true`. Its thinking is always on, so consumers give every call the reasoning output floor (`reasoningOutputFloor`, 32768) instead of the plain 16384 cap its reasoning used to share with the answer.
- 710f392: `minimax-h3` copy now names the model "MiniMax H3" (was "MiniMax Hailuo 3"): the `MODEL_CATALOG` description in `@nodaro/shared`, and the `PROVIDER_CAPABILITIES` descriptions and provider doctrine heading in `@nodaro/prompts`. Ids, pricing and capabilities are unchanged.

  Korean picker labels for the Hasselblad Medium Format, Leica M Rangefinder and Daguerreotype camera formats (`camera-format.ko`).

## 3.26.0

### Minor Changes

- b4dce5a: Image models are now chosen by role, from one table: `IMAGE_MODEL_ROLE_DEFAULTS` (characters, general text-to-image and video anchors on `gpt-image-2`; edits on `gpt-image-2-5-flare-i2i`) and `defaultImageModel(role, aspectRatio)`. A ratio the role's model can't draw moves to the next model in `IMAGE_MODEL_RATIO_FALLBACKS` that can: GPT Image 2.5 Sunburst for 21:9, 3:2, 2:3 and other wide or in-between ratios, Nano Banana Pro for 4:5 / 5:4. Nano Banana Pro is no longer a default; it remains the last ratio fallback and the safety-block retry. Decided 2026-10-08 from a blind five-model comparison, quality first.

  The catalog's quick recommendations follow the same comparison: GPT Image 2 for typography and highest fidelity, GPT Image 2.5 Flare i2i for edits. GPT Image 2 is the featured image model in place of Nano Banana Pro.

  `@nodaro/prompts`: all 97 factory presets that ran on Nano Banana Pro moved, by role, after a preset re-test:

  - GPT Image 2 for boards, character sheets, portraits from a photo, product, scenes and the Cast & Consistency grids.
  - GPT Image 2.5 Sunburst where the preset is 2:3.
  - Nano Banana 2.1 for 4:5 presets and labelled illustrated sheets.
  - GPT Image 2.5 Flare (`-i2i` on Modify Image) for the Edits and Stylized Subject presets.

  `@nodaro/cli` and `@nodaro/sdk`: help text and examples name the new default.

- 4a2d2dc: LLM calls are priced on the lane they run on. `llmServesDirect(modelId, reasoningEffort, advancedMode)` is new: a call runs on the vendor's own API when Advanced mode is on, or when it carries a reasoning effort on a model whose effort only works there (`LlmModelDef.effortRequiresDirect` — the Claude family). `buildLlmCreditIdentifier` bills such a call one rung up on the new four-rung ladder `LLM_CREDIT_RUNGS` (`economy` / `standard` / `premium` / `premium-direct`), so a premium model served direct now bills `<feature>:premium-direct`; `llmCreditIdForRung` and `llmTierCreditIds` list the ids. `supportsAdvancedMode` now also covers models with a direct Anthropic lane (Claude), and `ADVANCED_MODE_UNAVAILABLE_REASON` says so. Every Claude model is KIE-first (`preferKie`), and `gemini-3.1-pro` is no longer direct-first. `CONTENT_RECIPE_IDEAS_CREDIT_IDS` gains the `:premium-direct` ids. The SDK's prompt-helper docs and the CLI's `--advanced` help say Advanced mode covers Gemini and Claude models.
- 4a2d2dc: Eight LLMs join the registry: Claude Sonnet 5.5, Claude Opus 5.5, GPT-6 Luna, GPT-6 Sol, GPT-6.1 Sol, Grok 4.7, Kimi K3 and DeepSeek V4.1 Flash. `LlmVendor` gains `deepseek` and `moonshot` (with their `LLM_VENDOR_ORDER` / `LLM_VENDOR_LABELS` entries), and `LlmModelDef` gains two optional capability flags: `supportsForcedToolChoice: false` (the model rejects a forced tool choice) and `conversationBoundThinking: true` (its thinking blocks are valid only in the unedited conversation that produced them). The `describe-to-picker` default moves from `claude-opus-5` to `claude-opus-5.5`, and the descriptions of Claude Opus 5, Claude Sonnet 5 and Grok 4.6 now read as previous-generation models.
- f24b666: `loneMediaUrlKind(value)` and `isLoneMediaLinkSource(nodeType)`: the one rule both engines use when a text-shaped wire reaches a social post — a value that is exactly one image or video link (a path ending in a file name the platforms post) carries the medium, not the caption.
- 8c938fa: Add Seedream 5 Flash, Bytedance's fast, low-cost Seedream 5, as a text-to-image id (`seedream-5-flash`, in `IMAGE_GEN_PROVIDERS`) and an image-to-image id (`seedream-5-flash-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images routes to the i2i id (`T2I_TO_I2I_VARIANT`). It takes up to 10 input images and a 5,000-character prompt, and offers the eight Seedream aspect ratios at 1K or 2K. Unlike the other Seedream 5 models its lever is resolution, not quality. The `MODEL_CATALOG` entries list a flat 10 credits per image at either size. The prompt wizard describes both ids.

### Patch Changes

- 09bd431: `buildConditionVariables` trims the surrounding whitespace of a variable's output, so a Generate Text answer that ends with a line break still equals the field a Filter List or Router condition compares it with.

## 3.25.0

### Minor Changes

- b9e7c8a: A video request with no `duration` is charged for the length the model renders by default, and one the model does not offer is charged for the nearest length it does. `MODEL_CATALOG` entries gain `defaultDuration`; `pricedOutputDurationSec` reads it (and snaps with the new `snapToNearestDuration`, the rule every runner uses), so the credit identifier, the reference-video reservations and every estimate share one funnel. `videoDefaultDurationSec` is new; `PRICING_DEFAULT_DURATION_SEC` is now a deprecated, derived view of the catalog. `pricedVideoSelection` returns the charged length for every length-priced model, so the wire carries what is priced. Seedance 2 / Fast / Mini now reserve 8 s (was 5 s) for an unset-duration reference-video run, and Grok i2v 6 s.
- cd26efd: `jsonOutputKind`, `jsonInputKind`, `jsonKindMismatch` and `jsonKindMismatchMessage`: what a JSON pip carries (`transcript` or `edl`), read from the render-node registry's `jsonKind` and a per-pip table for Edit Plan and Camera Switch. Transcribe's json is a Transcript. An EDL-shaped output wired into a Transcript input, or a Transcript output wired into an EDL input, is a mismatch, so the editor refuses that connection and the server drops it from MCP, API and Copilot workflow writes. Additive; no existing export changes.
- 23a9098: Add the `elevenlabs-v4-turbo` text-to-speech model: a new `TTS_PROVIDERS` member and catalog entry — the faster, cheaper ElevenLabs v4 at lower fidelity (v4 wins on quality; Turbo is the budget tier), with audio tags, stability and similarity (no speed, style or SSML), the same 46 languages as v4, up to 10,000 characters per request — priced at Turbo v2.5's credit rows (15 flat; 2 per started 100 characters where length pricing is on). `elevenlabs-v4` stays the default; the narration recommendation lists v4 Turbo after v3. The `SharedVoice.recommendedProvider` / `verifiedProviders` doc comments (`GET /v1/voices/library`) now state the five-member order — `elevenlabs-v4`, `elevenlabs-v3`, `elevenlabs-v4-turbo`, `elevenlabs-turbo`, `elevenlabs-multilingual` — and that the exact id `eleven_v4_turbo` counts toward `elevenlabs-v4-turbo` (documentation only: no type or export changed).
- d61bff7: Every node with a JSON output now declares its JSON kind (`transcript`, `edl` or `other`) in the json-kinds table, so the EDL/Transcript connection check covers it. Text to Dialogue's `json` is declared a Transcript. Adds `declaredJsonOutput`, `declaredJsonOutputRows` and the `JsonOutputDeclaration` type.
- a36adeb: Add Nano Banana 2.1 (`nano-banana-2-1`), Google's high-efficiency image model for generation and editing, and make it the default in place of Nano Banana 2. It is one id for text-to-image and image-to-image (`IMAGE_GEN_PROVIDERS` and `IMAGE_I2I_PROVIDERS`), takes up to 10 reference images and a 20,000-character prompt, and offers fifteen aspect ratios (`auto`, the standard set and the 4:1 / 1:4 / 8:1 / 1:8 banners) at 1K, 2K or 4K. The `MODEL_CATALOG` entry lists 10 / 20 / 30 credits for 1K / 2K / 4K (`nano-banana-2-1`, `nano-banana-2-1:2K`, `nano-banana-2-1:4K`).

  Nano Banana 2 stays available everywhere a model id is accepted. In the pipeline image pin, 2.1 replaces it: `PIPELINE_PINNABLE_IMAGE_MODELS` offers `nano-banana-2-1` and no longer `nano-banana-2`, and the pipeline config schema validates against the new `PIPELINE_ACCEPTED_IMAGE_MODELS` (the offered pins plus `PIPELINE_LEGACY_PINNED_IMAGE_MODELS`), so a pipeline already pinned to Nano Banana 2 keeps its pin.

  `@nodaro/prompts`: the Cast & Consistency factory presets (Character Reference Grid, Cast Mega Grid, Cast Scene) now use `nano-banana-2-1`, and the prompt wizard describes the new model.

- 1f21d46: `sceneRenderStateRegistry` tags the `ShotSpec` fields only a render or the user writes (`accepted_match_cut_break`, `has_dialogue`, `actual_audio_duration_sec`, `dialogue_no_cut_zone`, `cut_decision`), so a plan-only shot schema can be derived from `ShotSpecSchema` by rule. The tag is a custom Zod registry, so JSON schemas rendered from `ShotSpecSchema` are unchanged.
- 1766435: Add the vocabulary of the Read Inspiration and Read Competitor nodes, which output posts the way Social Search does:

  - `INSPIRATION_READ_NODE_TYPE`, `COMPETITOR_READ_NODE_TYPE`, `SOCIAL_POST_READER_NODE_TYPES` and `isSocialPostReaderNodeType`;
  - the period a node reads, `SOCIAL_READ_PERIODS` (`window`: the last N hours or days; `day`: one calendar day, `SOCIAL_READ_DAY_PATTERN`), with `SOCIAL_READ_WINDOW_HOURS_MAX` (720) and `SOCIAL_READ_WINDOW_DAYS_MAX` (365);
  - `SOCIAL_READ_LIMIT_MAX` (100) and `SOCIAL_READ_DEFAULT_LIMIT` (20) posts per run;
  - `COMPETITOR_READ_ROLES`: a brand's own posts (`own`), the posts about it (`about`), or both (`all`).

- 887bfdf: `RENDER_NODE_TYPES` gains `speaker-view` (video only; its `json` output is an EDL, mapped through by `clockMapFrom: "output-json"`), and `speakerViewCreditId` names its two credit ids (`speaker-view`, `speaker-view:proxy`). It joins `VIDEO_PRODUCER_TYPES` and the `edl` / `transcript` input lanes. Ids only; no price is set.
- cec354b: The Video URL node (`youtube-video`) is an app input: `INPUT_NODE_TYPES` and `INPUT_FIELD_MAP` carry it (`youtubeUrl`, `video-url`), so a published app, MCP `get_app_inputs` / `run_app`, the SDK's `apps.run` and a component input handle can take a video link. New: `videoLinkInputProblem` (the one rule for a link an app input accepts: a supported post link, or any other http(s) link the canvas node passes through), `isDirectVideoFileUrl` and `DIRECT_VIDEO_EXTENSIONS` (lifted from the server's URL validator), `MAX_VIDEO_LINK_INPUT_CHARS`, `VIDEO_LINK_DERIVED_FIELDS` and `dropStaleVideoLinkFields`. `mergeNodeInputOverrides` now drops what a Video URL node fetched for its previous link (the downloaded file and audio track, the title, the picture, the length) when an override points it at a new one. Additive. Also new: `isPrivateOrReservedIP` (moved from the server's fetch guard) and `isLocalOrPrivateHostname`, the literal-host rule (localhost, private and reserved addresses) the server's URL schema and the app runner's link card now share. Also new: `videoLinkRunNeeds` / `videoLinkNeedOf` (what a run must fetch for a Video URL node — the video, only its sound, or nothing — read by the editor, the app runner's card and the server), `VIDEO_LINK_AUDIO_CONSUMER_TYPES`, `AUTO_DOWNLOAD_MAX_SEC` and `YOUTUBE_MAX_HEIGHT`.

### Patch Changes

- 1f414c9: ElevenLabs Dialogue v4's total-character cap across lines rises from 5,000 to 10,000 (`getDialogueCapabilities("elevenlabs-dialogue-v4").maxChars`): a 10,000-character v4 dialogue was voiced whole in a live check on 2026-10-06, well inside the platform's time limit. v3 dialogue stays at 5,000. The SDK's `voices.textToDialogue()` JSDoc and `nodaro voice dialogue --help` state each model's own cap.

## 3.24.0

### Minor Changes

- 1d1d53e: Save to Collection resolves `{Node}` references typed into its title, text, link and duplicate key (#1890).

  - `@nodaro/shared`: `fitCollectionField(key, value)` holds a Save to Collection field to the record route's limit, and both engines apply it to a resolved value. A title, text or duplicate key is cut to whole characters; a link over the limit is not sent.
  - `@nodaro/prompts`: `computeNodeSendText("collection-write", …)` counts a typed field with its `{Node}` references resolved, the way the engines send it. A `{Feed || }` over a feed with nothing new is empty, so the node skips instead of failing with an empty record.

- c787bd7: `LEGACY_SOURCE_HANDLE_ALIASES` now maps the output id ten nodes used to declare onto the pip each one renders:

  - `video` → `video-out` on Add Captions, Loop Video, Merge Video & Audio, Resize Video and Trim Video;
  - `audio` → `audio-out` on Adjust Volume, Audio FX, Combine Audio and Mix Audio;
  - `asset` → `out` on Save to Storage.

  So an edge written with the old id still connects. `RENDERED_OUTPUT_HANDLES` is now empty, because every node definition declares the pips its node renders.

## 3.23.0

### Minor Changes

- 95bf99c: Add `renderPlanRowClipKeys`: the clip key of every iteration of a render's fan-out, row-aligned with its batch, under the same-run rule (`ranIds`: behind a pass-through node that did not run in the run, no row is keyed). Add `renderSentRowStamps` and `renderRunQuality`, so both engines stamp each batch row (a failed one too) with the quality and the clip it was sent for. `RunResultRowStamp` gains an optional `cancelled` (a row that never ran). `EXECUTION_DATA_KEYS` gains `__listResultStamps`, a render's row stamps on the node.
- 23c76ca: Each speech model's catalog `pricing` gains a second row, `<model>:per-100-chars`, with the per-started-100-characters credit price and the note `SPEECH_UNIT_PRICE_NOTE` (exported); the two notes that said `per 1K chars` for a flat per-request price are removed. Served by `GET /v1/models` and `list_models` only on an instance that prices speech by length — a client that sees the row quotes `speechCredits(characters, row)`, else the flat row.

  A `field` presentation item, and a `node` item for a Text node exposed whole, may carry `maxLength` — for a text input, the most characters the app user may enter. It is enforced when the app runs (400 `input_too_long`), served by `get_app_inputs`, and caps the price a speech node fed by that input is advertised at.

## 3.22.0

### Minor Changes

- 9cb2a0d: Add `styleCaptionPlan`, the one composition that turns a wired caption plan into the timed segments of an Add Captions request and checks them against the route's segment schema.
- 9cb2a0d: Add `parseCaptionPlan`, which checks a wired caption plan (object or JSON string) and names the first bad field.
- 9cb2a0d: The add-captions segment schema is now exported: `captionSegmentInputSchema`, `captionInputSchema`, `captionFontWeightSchema`, `nonBlankCaptionText`, `CAPTION_SEGMENT_SCHEMA_KEYS`, the `CaptionSegmentInput` type and `findSegmentOverlap`. They are the same definitions the Add Captions route has always validated against, moved so the route and both workflow engines read one copy. Additive.
- 3bec25f: Collections, the two workflow nodes (Save to Collection / Read Collection):

  - `@nodaro/shared`: `fanOutUrlItemIsText(nodeType, targetHandle)` — lanes where a fan-out item that looks like a link stays the item (Save to Collection's `in`); `isFanOutUrlItem` now treats JSON and sentences as text (only one bare address is a media link); `normalizeDedupeKey` keeps a link's path case (scheme and host fold); `ingestRecordFromJson` no longer takes a numeric `id` as the dedupe key; `collectionRecordHeadline` / `collectionRecordsDigest` tolerate a partial record; `COLLECTION_READ_WINDOW_HOURS_MAX`, `COLLECTION_READ_LIMIT_MAX`, `collectionReadSince` and the read window / order types; `lastOutcome` and `lastEvicted` join `EXECUTION_DATA_KEYS`.
  - `@nodaro/prompts`: `TEXT_REQUIRED_NODE_TYPES` includes `collection-write`, and `computeNodeSendText` answers for it (the item, else a typed title / text / link), so a feed with nothing new wired straight into Save to Collection skips it instead of failing the run.

- 9d492ee: Collections — where a workflow's records live. A collection is a named set of records (a title, a text, a link, media links, extra fields, provenance) that a workflow writes to and reads back; text and links only, never files. The same link saved twice is one record; past the plan's cap the oldest records are evicted after a write.

  - `@nodaro/shared`: `Collection`, `CollectionRecord`, `CollectionMedia`, `CollectionRecordSource`, the caps by tier (`COLLECTION_TIER_CAPS`, `collectionCapsForTier`), the wire shapes (`ListCollectionsResult` with `available` and `caps`, `ListCollectionRecordsResult`, `AddCollectionRecordInput` / `AddCollectionRecordResult` with `outcome: "inserted" | "duplicate" | "replayed"` and `evicted`), and the one rule every surface renders records with: `collectionRecordHeadline`, `collectionRecordsDigest(records, "headlines" | "full")`, `ingestRecordFromJson(item)` (any JSON item — a feed post, a search result, an article object — mapped to a record), `normalizeDedupeKey`, `normalizeCollectionMedia`, `normalizeCollectionFields`, `isCollectionUrl`.
  - `@nodaro/sdk`: `client.collections` — `list`, `get`, `create`, `update`, `delete`, `records`, `addRecord` (with an `idempotencyKey`), `deleteRecord`, `export` (CSV or JSON text).
  - `@nodaro/cli`: `nodaro collections list | create | show | update | delete | records | add | remove | export`.

- 023327b: Competitors over time. Scans are kept for a window that follows the plan (`CompetitorListResult.historyMonths` on the list; `client.competitors.listWithPlan()`), every platform tally carries the account's `followers`, `client.competitors.get(id, { scan })` opens a brand as of one scan, `history(id)` (`CompetitorHistory`) is the brand's scans oldest first with what each found and read per platform, and `compare(id, { from, to, vsFrom?, vsTo? })` (`CompetitorCompareResult`) answers one or two periods: posts by publish date, usual reach, followers and their change, what worked, the best posts. The CLI gains `competitors history <id>` and `competitors compare <id> --from --to [--vs-from --vs-to]`.
- 9cb2a0d: Add `INPUT_FIELD_EXTRA_KEYS` and `getInputFieldExtraKeys`: the extra API-settable keys of a node whose app card writes more than one field, and an `INPUT_FIELD_MAP` row for the UGC Creator node (`source`).
- 86df84c: Add the dialogue lane's capability lookups: `DIALOGUE_PROVIDERS`, `DEFAULT_DIALOGUE_PROVIDER`, `findDialogueCapabilities`, `dialogueProviderOf`, `getDialogueCapabilities`, `dialogueHasLever` and `dialogueStabilityAccepted`, and an optional `stabilitySteps` field on a speech model's capability sheet (the stability values the platform accepts when it offers steps instead of a 0–1 range). ElevenLabs Dialogue v3 declares the steps 0, 0.5 and 1 it has always accepted. Nothing changes for any request.
- 8777f7b: `pickHeldRow(rows, edge, iterating)` reads one value off a row-aligned list whose empty rows mean "nothing here" (an Edit Plan's clips as a review leaves them), for a wire that does not iterate it: a range or list selector that leaves one kept row reads that row, one that leaves none reads nothing, and an item pick on an empty row reads nothing. Both engines call it, so a wire never falls back to the list's first kept row when its selection does not hold it. Also `HeldRowPick`. `editPlanBasis` now hashes a plan object once and reuses the result. Additive.
- 1a11a27: Add `parseEditPlanMode(value)`: the strict sibling of `asEditPlanMode`. It returns the mode when the value is exactly a known Edit Plan mode and `undefined` otherwise, so a caller can refuse an unknown mode instead of planning it as `tighten`. `asEditPlanMode` is unchanged. Additive.
- 8777f7b: `editPlanResultPatch(plan, editedEdl)` is what a result writer writes when a plan lands on an Edit Plan node: the plan, and `editedEdl: undefined` only when the review was made on a different plan (its `basis` is not the landing plan's `editPlanBasis`). The same plan landing again keeps the review. Additive.
- 1a11a27: `EditPlanMode` gains `"trailer"`: one short teaser EDL built from a recording's strongest moments. `EDIT_PLAN_MODES` lists it, `asEditPlanMode` keeps it, and `buildEditPlanCreditId` builds its `edit-plan:trailer:<tier>:<bucket>m` id. `unwrapEditPlanOutput` returns a trailer plan as one `Edl`, like tighten. Additive.
- fd20c51: Add the `elevenlabs-dialogue-v4` dialogue model: a new `DIALOGUE_PROVIDERS` member and catalog entry with audio tags, stability (any value from 0 to 1) and similarity, up to 5,000 characters in total per request, v3's 46 languages, and the same flat credit price as `elevenlabs-dialogue`. `elevenlabs-dialogue` (v3) stays the default, and its price row no longer carries a per-length note — dialogue is charged flat per request.
- 94c1fbf: Runs that find nothing new end `completed` with `outcome: "nothing_new"` instead of failing. A text-requiring node (`llm-chat`, `generate-script`, `text-to-speech`, `generate-music`, `text-to-audio`, the legacy `ai-writer`) whose wired text came from a node that produced nothing in this run is skipped with `skipReason: "empty_input"` on its node state, and the nodes behind it are skipped with it.

  - `@nodaro/shared`: `NodeSkipReason`, `skipReason` on `NodeExecutionStateWire`, `ExecutionOutcome` + `executionOutcome(status, nodeStates)` + `countEmptyInputSkips(nodeStates)` (the one rule every surface derives the outcome with — never a stored column), `__runSkipReason` among the transient runtime keys.
  - `@nodaro/sdk`: `WorkflowExecution` / `WorkflowExecutionSummary` gain `outcome?: "succeeded" | "nothing_new"`; `nodeStates[id].skipReason`; `executionOutcome`, `countEmptyInputSkips`, `NodeSkipReason` and `ExecutionOutcome` re-exported.
  - `@nodaro/prompts`: `TEXT_REQUIRED_NODE_TYPES`, `computeNodeSendText(type, data, args)` and `computeAiWriterInput(data, args)` — what a text-requiring node would send, by its executor's own rule.

- 9cb2a0d: Add `FAN_OUT_ALL_OR_NOTHING_TYPES` (fan-out nodes that fail when any item fails) and the per-item notes helpers `fanOutItemMeta` and `clipNotesFrom`.
- 1d106aa: Character references on the video lanes. `@nodaro/shared`: the `VideoCharacterReference` type (portrait `imageUrl`, optional `bodyImageUrl`, `description`, optional `name`), a `characters` cap on `VIDEO_REF_LIMITS_BY_PROVIDER` (3 on `gemini-omni-video` and `gemini-omni-flash`), and the helpers that apply it: `videoCharacterRefCap`, `videoCharacterRefProviders`, `videoCharacterRefUnits` and `videoCharacterRefProblem` (provider support, the start- and end-frame limits, and the shared 7-unit input budget). `@nodaro/sdk`: `characterReferences` on `GenerateVideoParams` and `TextToVideoParams`, and the `VideoCharacterReference` type re-exported. Additive. Pinned voices: an optional `voice` on each character reference (`VideoCharacterVoice`: a `preset` from `GEMINI_OMNI_VOICE_PRESETS` / `GEMINI_OMNI_VOICE_PRESET_IDS` — the 30 Gemini voice ids with their gender / style / pitch labels, exported as data — plus an optional `description` and `exampleLine`), a `voices` cap on `VIDEO_REF_LIMITS_BY_PROVIDER`, and `videoCharacterVoiceCap` / `videoCharacterVoiceKey` / `videoCharacterDistinctVoices` / `videoCharacterVoiceProblem`. `@nodaro/sdk`: `VideoCharacterVoice` and `GeminiOmniVoicePresetId` re-exported.
- 835c6d3: New structural exports: `LEGACY_SOURCE_HANDLE_ALIASES` / `LEGACY_TARGET_HANDLE_ALIASES` with `canonicalSourceHandle` / `canonicalTargetHandle` (the legacy handle id → current id tables the editor rewires saved graphs with, now also applied by the server to every MCP-written workflow), `DYNAMIC_HANDLE_NODE_TYPES` (node types whose handles are created at run time) and `IMAGE_PRODUCER_TYPES` (the image-producing node types, beside the existing video/audio producer sets).
- 3b4e26c: `FAN_IN_TARGETS` now lists the list operators — Filter List, Deduplicate, Merge Lists, Sort List and Selector — on every handle (`"*"`). They read the whole list wired into them and are never run once per item: an "each" wire (a Split Text, a List, a node that ran per item) into one of them used to fan it out, and every iteration answered with the same first match.
- c91946b: Review fixes for the Telegram feed and Collections series:

  - `@nodaro/shared`: `planFeedEmission(posts, since, limit, pageMaxId?)` — when nothing readable lies above the position but the page rendered further (posts with neither text nor media), the position moves past them instead of re-reading the same page every tick; `COLLECTION_EVICT_MAX_PER_WRITE` (100) bounds how many records one write past the cap may evict.
  - `@nodaro/prompts`: the empty-input skip rule decides on a node's CORE text — prompt pre/post text alone is not something to send — and `generate-image` joins `TEXT_REQUIRED_NODE_TYPES`: when the text it was wired produced nothing this run, an empty prompt is skipped rather than drawn.

- 9cb2a0d: Add the pass-through rules for public video nodes: Combine Videos with one resolved video, Video Overlay with an empty layer plan and Add Captions with an empty caption plan output their input unchanged.
- 9cb2a0d: Add `findRestrictedPickerValue`: the server-side check that a submitted picker value is one the app's card allows, per field of a multi-dimension picker.
- 9c2120c: The preview stop rule: a run stops at a render set to Preview, and nothing downstream of it runs until Render final. `previewStops(nodes, edges, run?)` returns the Preview renders the run executes, the saved Previews it would hand on, and `gatedNodeIds` (the forward closure that never runs); `previewGatedNodeIds` and `holdsPreviewRender` are its two questions. `rendersAsPreview(node)`, `PREVIEW_RENDER_NODE_TYPES`, `withRunOverrides(nodes, overrides)` (the graph a run executes once its input overrides are merged, clearing `RUN_OVERRIDE_CLEARED_FIELDS`), the saved-output reader seam `SavedRenderStampReader` / `SAVED_RENDER_STAMPS` / `NO_SAVED_RENDER_STAMPS`, and the stable refusal codes `PREVIEW_REVIEW_REQUIRED` (a run nobody can review holds a Preview render) and `PREVIEW_RENDER_NESTED` (a sub-workflow or component holds one). The saved-preview half reads a teleport pair as the input resolvers do: per consumer wire. Additive.
- 989c285: Render final for agents. `workflows.renderFinal(id, { renderNodeId, continueFromExecutionId })` renders the final of an Apply EDL render whose run stopped at its preview: the render at Final for that run only, and every node after it (Camera Switch first, in multicam), continuing that execution. The server works out which nodes run, by the same rule as the editor's Render final button, so the caller sends only the render and the execution. `workflows.estimateRenderFinal(id, params)` quotes it first — the nodes it runs, the override it runs with, its estimated credits and whether the payer can cover them (`sufficient`, `available`) — without creating anything; a Render final its payer cannot cover throws `InsufficientCreditsError` before any execution exists. `@nodaro/shared` adds the stable refusal codes `RENDER_FINAL_NODE_NOT_FOUND`, `RENDER_FINAL_NOT_A_RENDER` and `RENDER_FINAL_CODES`. Additive.
- 829dc76: `RENDER_NODE_TYPES`: one registry of the render nodes (Apply EDL today), each with a descriptor — the medium its order asks for (`mediumOf`), its credit id (`creditId`, the existing `applyEdlCreditId` for Apply EDL), where its player maps the clock from (`clockMapFrom`), whether it lists in its owner's views only (`ownerOnlyListing`), whether an `each` wire reads its latest batch only (`latestBatch`) and what its `json` output carries (`jsonKind`). Helpers: `renderNodeOf`, `isRenderNodeType`, `rendersLatestBatch`, `rendersTranscriptJson`, `RENDER_NODE_TYPE_IDS`, `OWNER_ONLY_LISTING_RENDER_TYPES`. `PREVIEW_RENDER_NODE_TYPES` is now derived from it (same members). Additive; no behaviour change.
- c48a85e: A rendered cut's clock, and the two fingerprints a render is stamped with. `edlSegmentOutputStarts(edl)` (each segment's start on the output clock) and `outputMsToMasterMs(edl, outputMs)` (the inverse of `remapMsThroughEdl`: the master instant the output plays at a time, the incoming segment's inside a crossfade, `null` past the end). `RenderResultStamp` gains `planBasis` and `renderBasis` (16 lowercase hex digits; `renderResultStamp` drops anything else): `renderReadBasis(value)` fingerprints the plan value a render read (its top-level `meta` left out, so a hook edit does not change it), `renderSettingsBasis(settings, sources)` the render's own `output`, `crossfadeMs` and effective source URLs, and `renderPlanBasis(renderId, nodes, edges, planOutput, row, ranIds)` is the plan basis a render iteration stamps — only when every Camera Switch between the plan and the render ran in the render's run. `renderPlanValue(plan, row, hops?)` is the plan value an iteration reads (`renderClipKey` now derives from it). Additive.
- a451774: A render's saved output has one reader: `savedRenderOutput(data)` (the selected result, as the node's medium) and `savedRenderBatch(data)` / `savedRenderBatchUrls(data)` (the latest batch only, row-aligned, never the result history). Each item carries what its render stamped: `quality` (`"proxy"` is a Preview) and `clipKey`. Also `renderResultStamp(output)`, `edlSpanKey(edl)` (a plan clip's identity, `${min inMs}-${max outMs}`), `planClipKeyAt(plan, row)`, `renderPlanPath(renderId, nodes, edges)` / `renderPlanNodeId(...)` (the Edit Plan behind a render's `edl` input, through teleports and Camera Switch, with the wires whose selectors pick its clips), `renderClipKey(plan, row, hops?)`, `renderPlanClipKey(renderId, nodes, edges, planClips, row)` (the clip key a render iteration stamps — row k of the clips every selector on the way picks, or the one clip a wire that hands on one value picks: `item`, `item:N`, `all` leaving one clip, or an Edit Plan's Selected output, its first clip), and the `RenderGraphNode` / `RenderGraphEdge`, `RenderPlanHop` / `RenderPlanPath`, `RenderQuality`, `RenderMedium`, `RenderResultStamp`, `RunResultRowStamp` and `SavedRenderItem` types. Additive.
- 2047248: A run can continue from an earlier execution. `workflows.run(id, { nodeIds, continueFromExecutionId })` runs only `nodeIds`; every other node hands on what that execution produced (an Edit Plan's plan with the person's review applied), never the workflow's saved results. Render final after a run that stopped at its preview is one: `{ nodeIds: [renderId, ...tail], inputOverrides: { [renderId]: { quality: "final" } }, continueFromExecutionId }`. The execution must be the caller's own completed run of the same workflow and the same version of its graph. `@nodaro/shared` adds the stable refusal codes `CONTINUATION_SUBSET_REQUIRED`, `CONTINUATION_NOT_FOUND`, `CONTINUATION_WORKFLOW_MISMATCH`, `CONTINUATION_VERSION_MISMATCH`, `CONTINUATION_NOT_COMPLETED`, and `RUN_CONTINUATION_CODES`. Additive.
- 7603c20: Speaker tracks — the wire shape of a face-tracking result: where each speaker's face is, over time, per camera, on each camera's own clock (`masterMs = ms + offsetMs`).

  - `SpeakerTrackSet` — the full set with its boxes (fractions of the display-oriented frame, integer ms, inside the sampled spans), stored as a versioned JSON artifact; `SpeakerTrackSetDescriptor` — what the node outputs: the same set without boxes (`boxCount` per track) plus the artifact's `url`, `sha256` and `bytes`; `describeSpeakerTracks(set, artifact)` projects one to the other.
  - `normalizeSpeakerTracks` / `normalizeSpeakerTrackSetDescriptor` — coerce, never reject, never reinterpret (boxes cropped to the frame — an off-frame box dropped, never moved in — and sorted by time; spans merged; cuts sorted; no unit guessing; a foreign version or clock is kept for the validator to refuse).
  - `validateSpeakerTracks` / `validateSpeakerTrackSetDescriptor` — structural rules (sources resolve to the EDL's video sources, the source clock, boxes in-frame, at integer ms, strictly increasing and inside a sampled span, integer-ms spans, no track across a cut, unique ids), the speaker name-space check against the edit (`edlSpeakerSpace`: no tracked speaker in the edit's set is refused; one stray label is a warning; `attribution.rawSpeaker` also matches), and hard caps (`SPEAKER_TRACKS_MAX_BOXES_PER_SOURCE`, `SPEAKER_TRACKS_MAX_BYTES`, both overridable per call).

- 747151b: Length-based speech pricing, the shape of it: `speechPriceUnits(chars)` (every started 100 characters, at least `SPEECH_FLOOR_UNITS` = 8), `speechCredits(chars, perUnitCredits)`, `speechUnitCreditId(modelId)` (the model's `:per-100-chars` price-row id; the legacy `elevenlabs` alias prices as turbo), `SPEECH_PRICE_UNIT_CHARS` and `SPEECH_UNIT_CREDIT_SUFFIX`. The amount of a unit is the platform's price row, which these functions take as an argument. Additive; nothing changes for any request until a platform turns the pricing on.
- ff32a3f: A speech model's capability sheet now says whether it returns timings (`timestamps`), read through `ttsSupportsTimestamps` and `dialogueSupportsTimestamps`. All six ElevenLabs speech models do (measured 2026-10-06: each answers `/with-timestamps` at the same character cost as the plain call). A dialogue run carries a `transcript` on its job output; a text-to-speech run does when the request asks (`withTimestamps`).
- d81639f: Telegram Channel Feed emits structured posts. New exports: `TelegramChannelPost` / `TelegramChannelPostMedia` (id, channel, link, text, date, forwarded-from, every photo and video, the first picture, views — what the node's `json` handle carries and `get_workflow_json` saves on `generatedJson`), `telegramPostsFrom(value)` (a saved list read back, normalized), `telegramFeedDigest(posts)` (the `text` handle's join rule), `planFeedEmission(posts, since, limit)` (where the feed's position goes after a run: the newest N on a first run, the oldest N above the stored position and the highest post emitted otherwise), and the limits `TELEGRAM_FEED_LIMIT_MAX` (30), `TELEGRAM_FEED_PEEK_MAX` (20), `TELEGRAM_FEED_PAGE_SIZE`, `TELEGRAM_FEED_DEFAULT_LIMIT`.
- 7dd35ec: Speech models declare whether they condition on neighbouring text: `TtsCapabilities.stitching` and `ttsSupportsStitching(provider)`. ElevenLabs v4, Turbo v2.5 and Multilingual v2 do; v3 does not (it rejects the fields). The Text to Speech node's `previousText` and `nextText` fields join its mappable fields, so a wired text node can supply what is spoken before and after a clip.

  `TTS_NEIGHBOUR_TEXT_MAX_CHARS` (1,000) and `normalizeTtsNeighbourText` are exported too: the cap and the trim rule are already public (documented on the API), and the editor's run must apply the same rule the server does, so a request the editor sends is one the route accepts.

- 9cb2a0d: Add `ugcCallToRouteBody`: maps a tool call of the form `{ tool, args }` (MCP argument names) to the REST path and body of the public image or reading route it dispatches to. It adds no lever the call does not carry; its one addition is the previous step's image.
- 9cb2a0d: Caption plans, layer plans and pass-through for workflow video nodes; shared caption segment schema.

  - `parseCaptionPlan` and `styleCaptionPlan`: validate a timed caption plan and turn it into Add Captions segments.
  - `captionSegmentInputSchema`, `captionFontWeightSchema` and `findSegmentOverlap` now live here (one definition for the API and both workflow engines).
  - Video Overlay: `parseVideoOverlayLayerPlan`, plan layers in `assembleVideoOverlayRequest`, the `invalid_layer_plan` error.
  - `combineVideosPassThrough`, `videoOverlayPassThrough`, `captionPlanPassThrough`.
  - `FAN_OUT_ALL_OR_NOTHING_TYPES`, `fanOutItemMeta`, `clipNotesFrom`.
  - `findRestrictedPickerValue` (per-field picker restrictions), `INPUT_FIELD_EXTRA_KEYS`.
  - `UGC_NODE_TYPES`, `UGC_NODE_RUN_STATE_KEYS`, `UGC_OVERRIDABLE_FIELDS`, `stripUgcRunState`, `findUgcLockedFields`.
  - `ugcCallToRouteBody`.
  - A Video Overlay plan layer without an image fails with "Plan layer <n>: no image — set imageUrl on this layer in the plan." (handle layers keep their wording).

- 9cb2a0d: Add `UGC_NODE_TYPES`, `UGC_NODE_RUN_STATE_KEYS`, `UGC_OVERRIDABLE_FIELDS`, `stripUgcRunState` and `findUgcLockedFields`: which node-data keys of the UGC nodes are a run's state (removed from a published snapshot) and which a run request may override.
- 9cb2a0d: Video Overlay takes a layer plan: `assembleVideoOverlayRequest` accepts a wired `planLayers` (plan layers first, then the handle layers), `parseVideoOverlayLayerPlan` reads it, an unreadable plan is the new `invalid_layer_plan` error, `videoOverlayCompositionKey` includes the plan, and plan layers render under every handle layer.

### Patch Changes

- 1e1ef73: Complete the Brazilian Portuguese labels of the Camera Motion and Transition pickers. Fourteen camera motions that showed their English name (Dolly In, Zoom In, POV, Rack Focus and others) now have Portuguese labels, and transition names that mixed in English words use Portuguese film terms (for example "Corte descontínuo", "Clarão branco", "Metamorfose líquida", "Entrar no espelho" and "Dia → noite (acelerado)"). Catalog ids and English copy are unchanged.
- c48a85e: `renderPlanValue`, `renderClipKey`, `renderPlanClipKey` and `renderPlanBasis` follow a clip set with dropped clips (`""` or `null` at each). Behind Camera Switch a render's row k is the k-th KEPT clip of the switch's selection (the switch runs once per kept clip and hands on its batch in that order), no longer row k of the plan. A render that runs once names the one kept clip when only one is left, and a Selected wire from an Edit Plan names its first kept clip, as both engines read them.

## 3.21.0

### Minor Changes

- 3430225: Export `DEFAULT_TTS_PROVIDER` (`"elevenlabs-v4"`): the speech model a request runs on when it names none. ElevenLabs v4 is now the default text-to-speech model (v3 stays selectable): it carries the catalog's featured star and leads the "voice over / narration" recommendation, which now lists v4, v3 and Turbo.

### Patch Changes

- 01fa4ed: `SharedVoice.recommendedProvider` / `verifiedProviders` (from `GET /v1/voices/library`) now document the new recommendation order: a Voice Library entry verified for ElevenLabs v4 recommends `elevenlabs-v4` first, then `elevenlabs-v3`, `elevenlabs-turbo`, `elevenlabs-multilingual`. Only the base model id `eleven_v4` counts toward v4; its `eleven_v4_…` variants do not. Both fields only name models the deployment offers, and are absent when none of a voice's verified models is offered. Documentation only: no type or export changed.

## 3.20.0

### Minor Changes

- 3fb30e4: Competitors, platform by platform. `CompetitorCardsResult.brands` gives each tracked brand's latest scan per platform (`CompetitorBrandTally`: the scan id, its time and one `CompetitorPlatformTally` per platform — the brand's own posts and posts about it there, the searches that ran and the ones that failed, its usual reach with its unit, and the strongest lesson). `CompetitorDetail.platforms` gives the same for one brand, and `TrackedCompetitor.searchPlan` lists what its next scan searches (`CompetitorSearch`). All three are optional: a server older than them leaves them out. The SDK re-exports the new types.
- 605638c: An Edit Plan's review edit has one resolver. `resolveEditPlanOutput(plan, editedEdl)` applies a person's review to the plan (`{json, listResults?, status}`), and `editPlanSavedOutput(data)` is the saved-output read every edit-plan reader makes. A review edit (`EditedEdl`: `EditedEdlCut` for a Tighten plan, `EditedClipSet` for a clip set, holding `{keep, hook?}` decisions) is fingerprinted with `editPlanBasis(plan)`, an FNV-1a-64 hash of the plan's key-sorted JSON, so an edit made against another plan is ignored. A clip set's list stays on the plan's indices, with `""` at each dropped clip. `validateEditedEdl(editedEdl, plan)` checks an edit before it is saved. `editedEdl` joins `EXECUTION_DATA_KEYS`. Also `EDITED_EDL_VERSION`, `EditedClipDecision`, `EditPlanEditStatus`, `EditPlanSavedOutput` and `ResolvedEditPlanOutput`. Additive.
- 6e2cfac: Export `OWN_LIST_NODE_TYPES` and `ownsItsList(nodeType)`: the node types (Extract Field, JSON Process) whose saved list is the list their last run produced (`__listResults`), never an accumulated `generatedResults` history. The backend engine and the editor read a saved list of these nodes the same way.

## 3.19.0

### Minor Changes

- 1fe5f2d: `CaptionPlan` and `CaptionWordTiming`: an opening line with its end time and the timed words that follow it, with no styling — the input of `hookPlateCaptionSegments` in `@nodaro/prompts`.
- 1fe5f2d: Applying an Add Captions preset clears the caption look levers it does not set, so a previous preset's plate colour, weight or position never carries over. `presetApplyClearKeys` takes an optional node type; `PRESET_LEVER_GROUPS` lists the groups and `presetLeverClearKeys` returns one preset's lever clears.

## 3.18.0

### Minor Changes

- 8159691: Text to Audio (`elevenlabs-sfx`) is priced per second of audio requested. Export `textToAudioCreditId(provider, duration)` — the price row a request is charged from (`elevenlabs-sfx:<n>s`, whole seconds rounded up, 1–30; no duration → `:5s`) — with `textToAudioBilledSeconds`, `TEXT_TO_AUDIO_SFX_CREDIT_IDS` and `TEXT_TO_AUDIO_PRICING`. The `elevenlabs-sfx` model-catalog entry now lists per-second pricing rows.

## 3.17.1

### Patch Changes

- 5b63574: A LinkedIn account can be a person's profile (`linkedin.com/in/…`) as well as a company page: the `SocialSearchMode` and `SocialSearchRequest.query` docs say so, and `nodaro competitors add --linkedin` describes the field as a company page or person's profile. No types change.
- 4a6fd02: `EXECUTION_DATA_KEYS` gains `resultsRunEndedAt`: when the run whose results a node shows ended that node, recorded beside `resultsRunId`. It is bookkeeping, so presets, templates and run-only patches never treat it as configuration.

## 3.17.0

### Minor Changes

- 149b040: New: `applyEdlCreditId(quality)` names the credit row an Apply EDL render is priced on: `"apply-edl:proxy"` for a `proxy` render (the 720p preview, for a video and an audio output alike), `"apply-edl"` for a final render and for anything that is not exactly `"proxy"`. Both are per-minute rates; the job itself is always named `apply-edl`.
- c16e60f: Add the `elevenlabs-v4` text-to-speech model: a new `TTS_PROVIDERS` member and catalog entry with audio tags, stability and similarity (no speed, style or SSML), up to 10,000 characters per request, the same 46 languages as v3, and the same flat credit price as v3. `elevenlabs-v3` stays the default; its catalog description no longer calls it the latest.
- bb15653: Add `canonicalExposedFieldKey`, `canonicalizeOverrideKeys` and the closed `LEGACY_EXPOSED_FIELD_KEYS` table. A published app that lists a field under an older key (`similarity` on a Text to Speech node, whose data field is `similarityBoost`) keeps working: `mergeNodeInputOverrides` writes such an override onto the node's current field and drops the old key.
- 3977c5f: Add a `post` mode to the Instagram scrape vocabulary: `INSTAGRAM_SCRAPE_MODES` gains `"post"` (exactly the linked posts, whatever their age), `instagramPostLink` canonicalises an Instagram post link (`/p/`, `/reel/`, `/reels/`, `/tv/`, with or without scheme, subdomain, username segment or query string) or returns `null`, and `instagramRequestedCount` gives the posts a request asks for per source (one per link in post mode). `splitInstagramTargets` takes an optional `mode` (default `"profile"`, so existing calls behave as before); in post mode it keeps only post links, canonical and deduped by their case-sensitive shortcode. `instagramScrapeSources`, `instagramScrapeCreditIdFromNode` and `resolveInstagramScrapeCreditId` read the mode, so a post-mode request bills one post per link whatever its `count` says.
- 5742360: Add `STUDIO_PREVIZ_RUN_STATE_KEYS` (`pendingJobs`, `proSubmission` — a studio scene's 3D previsualization runs in flight and its 3D Render Pro submission). `stripStudioTransientSettings`, the public share read's strip, now removes them from every scene's `previsualization`, as the studio production codec's own non-owner projection does; finished renders and an unadopted result stay. `stripStudioDraftSettings` (the `view` read) is unchanged and keeps them, as the codec's read-only load does.
- b0e2106: New owner-only key lists for a linked (keyframe / sequence) studio production's owner state (studio ruling T87), one per level they live at: `STUDIO_TAKE_SEQUENCE_KEYS` (`sequenceEndpoints` — a linked clip take's keyframe endpoint pins, on a node's `data.generatedResults` rows), `STUDIO_SEQUENCE_UNIT_MANIFEST_KEYS` (`requestManifest` — a unit result's frozen request, on a unit video node's `data.sequenceUnitResults` rows), `STUDIO_KEYFRAME_NODE_TRANSIENT_KEYS` (`keyframePendingImages` — a keyframe's image runs in flight, on its image node's `data`), `STUDIO_SEQUENCE_PLANNING_KEYS` (`sequenceRecommendations` — the director's sequence recommendations, on `settings.studio`), `STUDIO_SEQUENCE_POLICY_KEYS` (`sequenceGenerationPolicies` — the owner's current generation preferences, on `settings.studio`; EMPTIED to `{}`, never dropped and never added, because the studio codec's reader requires the record on a production with takes), `STUDIO_SEQUENCE_UNIT_REVIEW_KEYS` (`continuationAcceptance` — a sequence take unit's continuation review, on `settings.studio.sequenceTakes[].units[]`), `STUDIO_KEYFRAME_REVIEW_KEYS` (`rejections` — a keyframe's review record, on `settings.studio.keyframes[]` and on a deleted keyframe in the bin), `STUDIO_KEYFRAME_TRANSIENT_KEYS` (`pendingImages` — a deleted keyframe's runs in flight, in the bin) and `STUDIO_KEYFRAME_ACCEPTANCE_PRIVATE_KEYS` (`waivedReason` — the owner's reason for waiving a keyframe's requirements, inside the `acceptance` record of a keyframe entry and of a deleted keyframe in the bin).

  `stripStudioTakeVoiceRecords` now also drops the pins, the unit results' frozen requests and the keyframe runs from every node; `stripStudioDraftSettings` (the `view` read) and `stripStudioTransientSettings` (the public share read) drop the recommendations, the unit reviews, the keyframe rejections and the acceptances' waiver reasons and empty the preferences; `stripStudioDraftWorkflow` and the recycle bin's deleted takes, keyframes and scenes get the same. The strips drop keys and never filter rows, so the rest of a take or a keyframe still goes out: what the studio codec's reader cannot do without (a take's `policy`, the one it was made with, and `compilation`; the unit result rows its takes select, with their pin, url and request hash; a keyframe plan's `id`, `label`, `revision`, `frame` and `requirements`, and the result its preview names) and what it can (a unit's other results, a keyframe's other history rows and the rest of its `acceptance` record).

- c37b114: Export `DEFAULT_TEXT_TO_AUDIO_PROVIDER` (`"elevenlabs-sfx"`) — the Text to Audio engine used when a request names none.
- 4c7b406: Add a per-model capability sheet for speech models: `ModelCatalogEntry.tts` (the `TtsCapabilities` and `TtsSettingLever` types) and the text-to-speech lookups `getTtsCapabilities`, `canonicalTtsProvider`, `ttsSupportsAudioTags`, `ttsSupportsSsmlBreaks`, `ttsHasLever` and `ttsLanguageCodes`, with the `TTS_PROVIDER_ALIASES` table (the legacy `elevenlabs` id runs as `elevenlabs-turbo`) and `TTS_FALLBACK_PROVIDER` they resolve through. `MAX_TTS_CHARS_BY_PROVIDER` now derives from the sheets (same keys and values; the keys follow catalog order) and `getMaxTtsChars` ignores inherited object member names; every cap it had is unchanged.

### Patch Changes

- f46f853: `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` now include `__runsInFlight`, the editor's mark on a node for a paid run still out (one token per run). Like the other transient run-state keys, `stripTransientRuntimeData` removes it, so it is never saved, never makes a workflow dirty, and never reaches a preset or a template.

## 3.16.0

### Minor Changes

- c8470d7: Two pricing helpers, so every surface that names a Video SFX or LTX 2.3 Pro Extend price reads the same rule. `videoSfxCreditId(seconds)` returns the `replicate-mmaudio:<n>s` price row for an input video's length (with `VIDEO_SFX_PRICING` naming the 300-second cap and the 8-second fallback). `ltxExtendDurationSec(value)` returns the seconds an LTX extend adds, a whole number from 1 to 20 that defaults to 6, and `LTX_EXTEND_PER_SECOND_CREDIT_ID` names its per-second price row.
- 6358451: `estimateLoopTrimAddonCredits` returns the Loop Trim add-on in the current credit unit: 10 credits per 5 seconds of output plus 10 per ~24 frames searched (`VIDEO_UTIL_PRICING.CREDIT_UNIT`), the same unit as Trim Video's smart loop cut. It returned the pre-redenomination figure, a tenth of that. New: `ltxRetakeDurationSec(value)` returns the seconds an LTX 2.3 Pro retake replaces (the window, at least 2), and `LTX_RETAKE_PER_SECOND_CREDIT_ID` names its per-second price row.

## 3.15.0

### Minor Changes

- 470cbe2: Add the camera-switch contract: `transcriptSpeakerLabels` (a transcript's speaker labels in order — none means camera-switch refuses before charging), `cameraSwitchCameras` (an EDL's camera sources, without the mic / wide / screen), `defaultSpeakerMap` (the speaker table pre-filled by order, keeping the person's choices; `""` = no camera of their own, sent as `""`), `cameraSwitchEdlProblem` (the route's `invalid_edl` refusal: one master-clock edit, never a clip set), `CAMERA_SWITCH_BOUNDS` + `clampCameraSwitchSetting` + `cleanSpeakerNames` (the route's accepted ranges), `cameraSwitchSettingsPayload` (what a Camera Switch node sends besides its inputs), `CAMERA_SWITCH_DEFAULTS` and `CAMERA_SWITCH_CREDIT_ID`. `NON_PROMPT_TEXT_LANES` routes camera-switch's `edl` and `transcript` inputs off the prompt.

  Add per-handle fan-out defaults: `FAN_OUT_EACH_HANDLES`, `defaultEdgeOutputMode(sourceType, sourceHandle)` (the outputMode an edge has when none is set — `FAN_OUT_EACH_TYPES` members on every handle, plus the listed handles of a per-handle node) and `listResultsServeHandle` (whether an edge from that handle reads the node's per-iteration results). Camera Switch's `edl` handle defaults to "each"; its `transcript` handle never reads the per-clip list.

- ba1ae16: Did it work? "I did this" on an action card, and how it went. `@nodaro/shared` adds the mark types (`CardAction`, `CardActionResult`, `CardOutcome`, `CardOutcomeState`, `CardSnapshot`, `CardVerdict`, `AdviceRecord`, `AdviceFamily`, `CompetitorActionsResult`, `MarkCardInput`, `UpdateCardActionInput`, `CARD_OUTCOME_STATES`, `ADVICE_FAMILIES`), `adviceFamilyOf` and `isMeasurableCard`, and `CompetitorCardsResult.record`. `@nodaro/sdk` adds `client.competitors.tried()`, `markDone(cardId, { postUrl })`, `linkPost(markId, url | null)`, `markSeen(markId)` and `unmark(markId)` (`/v1/competitors/actions*`), and re-exports the lesson and mark types. `@nodaro/cli` adds `nodaro competitors done`, `tried`, `link` and `undo`, and `cards` shows the id to mark a card done.
- d80feff: What works for a brand (stage 4 of the research rollout): `@nodaro/shared` adds the lesson types (`BrandLesson`, `BrandPlatformLessons`, `BrandLessons`, `CompetitorLessonsResult`, `BRAND_LESSON_KINDS`); `@nodaro/sdk` adds `client.competitors.lessons(id)` (`GET /v1/competitors/:id/lessons`); `@nodaro/cli` adds `nodaro competitors lessons <id>`.

  `socialSearchPostVideo` answers `{ kind: "none" }` for an image or a text post, which has no video to analyze.

- 95523c6: Competitor tracking (Nodaro Cloud): `@nodaro/shared` adds the tracked-brand, scan and action-card shapes, the card `kind` vocabulary and the scan price (`competitor-scan:<n>`, one Social Search page per search). `@nodaro/sdk` adds `client.competitors` (`list`, `get`, `create`, `update`, `delete`, `cards`, `discover`, `scan`) and re-exports the types. `@nodaro/cli` adds `nodaro competitors` (`list`, `add`, `discover`, `scan`, `cards`, `show`, `update`, `remove`).
- 5f14bf9: Two new Cloud nodes: Content Recipe (why a post worked, as a reusable recipe) and Content Ideas (recipes plus a brand in, post ideas out, one brief per idea).

  - Pricing vocabulary, so every surface quotes and bills the same id: `contentRecipeCreditId(llmModel?, reasoningEffort?)` and `contentIdeasCreditId(count, llmModel?, reasoningEffort?)`, with `CONTENT_RECIPE_IDEAS_CREDIT_IDS`. Content Ideas is charged per batch of up to five ideas: 1–5 ideas bill `content-ideas[:economy|:premium]`, 6–10 bill `content-ideas:10[:economy|:premium]`. `clampContentIdeasCount` (1–10, default 5) and the request limits (`CONTENT_RECIPE_SOURCE_MAX`, `CONTENT_IDEAS_MAX_RECIPE_INPUTS`, `CONTENT_IDEAS_BRAND_MAX`, `CONTENT_IDEAS_LANGUAGE_MAX`) are exported beside them.
  - `LlmFeature` gains `content-recipe` and `content-ideas` (both default to `gemini-3.6-flash`).
  - Fan-in is decided per edge: `FAN_IN_TARGETS` names the nodes that fold everything wired into them and on which handles (`reduce` on every handle, `content-ideas` on `recipes` only), read through `isFanInNodeType` and `isFanInEdge`. `FAN_OUT_EACH_TYPES` lists `content-ideas`: the node after it runs once per idea.
  - `videoLinkPageUrl(data)` returns the page link a Video URL node was given, never its downloaded file.
  - `EXECUTION_DATA_KEYS` lists `ideaBriefs` and `runWarnings`, the results these nodes write: never captured in a preset or a template export, and a run that writes them is not recorded in undo history.
  - `NODE_MAPPABLE_FIELDS` lists `focus` for `content-recipe` and `brand` / `language` for `content-ideas`.

- 17d734b: Add the multicam checks every edit-plan caller runs before dispatch: `applyAudioSyncOffsets(sources, result)` writes an audio-sync result's measured offsets onto a planner's `sources[].offsetMs`, re-based onto the master's clock (the `master-audio` source, else the first; a hand-set `offsetMs` wins); `resolveEditPlanSources(sources, { offsets, transcriptSourceId })` adds the master-offset and transcript-clock checks; `describeAudioSyncOffsetIssue` phrases each issue (a source not measured, a weak match under `AUDIO_SYNC_MIN_CONFIDENCE` = 0.5, an unmeasured master, a transcript made from a source off the master's clock); `editPlanTranscriptOrigin` traces a canvas transcript to the recording it was made from.
- 3134831: Generate Image takes the Aspect Ratio and Provider nodes through its `settings` input.

  - `SETTINGS_INPUT_CONSUMERS["generate-image"]` accepts `aspect-ratio` and `provider` (no duration on a still), and `NODE_MAPPABLE_FIELDS["generate-image"]` lists `aspectRatio` and `provider`. A wired Provider must name an image model, and it replaces the node's `providers` list with that one model, so a node set to several models runs once.
  - `fitAspectRatioToModel(modelId, ratio)` returns the ratio a model renders: the catalog's own spelling of a listed ratio, else the nearest listed one (log space). `normalizeVideoRequestParams` now uses it, so its answers are unchanged.
  - `withWiredSettings(node, nodes, edges)` returns a node as it runs (its Settings input applied), for callers that plan or price a run before resolving it.

- bac18b7: Generate Script reads its topic and settings the same way on every run.

  - `@nodaro/shared`: `readScriptSettings(data, refMap?)` returns the scene count, tone, target duration and style guide a Generate Script node sends. It coerces rather than rejects: a number given as text becomes a whole number clamped to the accepted range, text is trimmed and cut to its limit, and an unusable value is dropped so the default applies. The limits are exported as `SCRIPT_SCENE_COUNT_RANGE`, `SCRIPT_TARGET_DURATION_RANGE`, `SCRIPT_TONE_MAX_LENGTH` and `SCRIPT_STYLE_GUIDE_MAX_LENGTH`. `NODE_MAPPABLE_FIELDS["generate-script"]` now lists `tone`, `sceneCount` and `targetLength` beside `styleGuide`.
  - `@nodaro/prompts`: `computeScriptTopic(data, { override, wired, refMap })` returns a Generate Script node's topic: a list item, then the wired prompt, then the node's saved `prompt`, wrapped with its pre/post text.

- ec71996: Generate Video and Generate Video Pro take the Aspect Ratio, Duration and Provider nodes through one `settings` input.

  - `SETTINGS_INPUT_HANDLE` (`"settings"`) and `SETTINGS_INPUT_CONSUMERS` name the input and the settings each node takes; `settingsInputAccepts`, `settingsInputFields` and `settingsProviderModels` read them.
  - `settingsSourceForField` and `connectedSettingsSources` find the wired node for a field (the last edge of a kind wins); `resolveWiredSettings(nodeId, nodeType, data, nodes, edges)` returns the node's data as it runs, with each wired value written in and fitted to the model, plus a `problem` when a wired Provider names a model the node does not run. `applySettingsInput` is the fitting step alone, for callers that already resolved the field mappings.
  - `snapToModelDuration(model, seconds)` returns the nearest duration the catalog lists for a model (a tie goes to the shorter one).
  - `NODE_MAPPABLE_FIELDS` lists `aspectRatio`, `duration` and `provider` for both nodes, and the Provider node joins `PARAMETER_NODE_TYPES` (its model id is read from data; it produces no prompt hint).

- 086003b: Pipelines: `approveSubGate` could never clear Stage 6's `match_cut_break_pending`. The sub-gate routes only resolve Stage 7's gates, and that gate clears one break at a time.

  - `@nodaro/shared`: `ANIMATE_SUB_GATES` / `AnimateSubGateSchema` / `AnimateSubGate` are the sub-gates `POST /v1/pipelines/:id/sub-gates/:gate/{approve,reject}` resolves (`silent_cut_preview`, `dialogue_recheck`), and `MATCH_CUT_BREAK_GATE` names the one that clears per break. The routes answer the match-cut gate with a 400 `invalid_sub_gate` that names the helper route, instead of a 404 or 409.
  - `@nodaro/sdk`: `pipelines.acceptMatchCutBreak(id, sceneId, shotId)` accepts one break (`POST /v1/pipelines/:id/entities/:sceneId/helpers/accept_match_cut_break`) and returns how many are left. `approveSubGate` now takes an `AnimateSubGate`.
  - `@nodaro/sdk`: the entry point exports the types its resources re-export but it did not: `PipelineInput`, `PipelineStatus`, `PipelineMode`, `SubGateName`, `AnimateSubGate`, `ChatEnabledStage`, `ProposedChange` and `CommunityFullDetail`.

- 3e8a8dc: Generate Music runs, and is priced, on the model it actually has.

  - `DEFAULT_MUSIC_PROVIDER` (`"minimax"`) and `resolveMusicProvider(value)`: a node saved with a model it no longer offers (or the `"suno"` new nodes used to start on) runs the default model instead of failing validation.
  - `MUSIC_CREDIT_ID` (`"generate-music"`) is the id every music run reserves on; the estimates and the node's price read it (the model id `"minimax"` is the MiniMax video model's price).
  - `MUSIC_PROVIDER_LABELS` names each music model.

- 5b8496b: `OAUTH_SCOPES` and the `OAuthScope` type: every OAuth scope a Nodaro token can carry, the list the server validates against. The server and `@nodaro/sdk` both read it, so the SDK's scope type can no longer fall behind the server (it was missing `presets:read`, `workspaces:read` and `workspaces:write`).

  `RECAST_SEGMENT_PACKS` and the `RecastSegmentPack` type: the values the recast routes take for `segmentSec` (`"max"`, `"scenes-max"`, `"scenes"`), a name rather than seconds.

- df2f7b4: Saved posts, the inspiration wall: `@nodaro/shared` adds the `SavedPost` shape and the request and answer types of `/v1/saved-posts`. `@nodaro/sdk` adds `client.savedPosts` (`list`, `save`, `lookup`, `update`, `delete`) and re-exports the types. `@nodaro/cli` adds `nodaro saved-posts` (`list`, `save --file`, `update`, `delete`).
- 8905992: `SCRIPT_SCENE_COUNT_DEFAULT` (5) and `SCRIPT_TARGET_DURATION_DEFAULT` (60 seconds): what Generate Script uses when a request leaves the field out. The script generator and the MCP `generate_script` tool both read them, so the tool can say its defaults.
- 2a61d66: The Motion node joins the video nodes' Settings input as a prompt clause.

  - `@nodaro/shared`: `SETTINGS_HINT_SOURCES` (`["motion"]`) are settings a Settings input takes as a prompt clause rather than a field; `SETTINGS_SOURCE_TYPES` lists every setting. `isSettingsHintEdge(edge, consumerType, edges, typeOf)` tells a hint collector whether an edge brings the clause that applies (the last Motion wired), and `settingsSourceForType` finds the wired node of a kind. `SETTINGS_INPUT_CONSUMERS` for Generate Video and Generate Video Pro now include `motion`; a wired setting without a field has no `field`. `motion` leaves `HINT_EXEMPT_PARAMETER_TYPES` and joins `VIDEO_ONLY_PARAMETER_NODE_TYPES`.
  - `@nodaro/prompts`: `getParameterPromptHint` returns Motion's clause (`subtle` / `moderate` / `dynamic`; the bare term in compact mode).

- 08c60ee: Social Search: `socialSearchPostLink` reads the page link of the post a Social Search wire hands on (one post, or the first of a list), as Video Analysis reads it. The page price is 20 credits per page of up to 20 results (`SOCIAL_SEARCH_CREDITS_PER_PAGE`), so `social-search:1` / `:2` / `:3` cost 20 / 40 / 60.
- 3d9bae0: Social Search → Video Analysis: `socialSearchPostVideo` reads what a post wired into Video Analysis hands it — its own video file while the platform's signed link is valid (`signedLinkExpiresAt` reads the link's end), else its page link, or that the file's link has expired. `socialPostsLongestVideoSec` is the length the editor quotes for the posts a wire hands on.
- 10d0467: Social Search (Nodaro Cloud): `@nodaro/shared` adds the node's vocabulary, the `SocialPost` shape every platform's results share, the `SocialSearchParams` request, its credit ids and the rule for which posts a run passes on. `@nodaro/sdk` types `nodes.run("social-search", …)` and `nodes.runAndWait("social-search", …)` (resolving `SocialSearchJobOutput`) and re-exports the post and request types.
- 09b138b: Add `STUDIO_SHOT_DRAFT_KEYS` (`stillSlots`, `clipSlots` — a studio shot's empty media slots, the owner's unsubmitted drafts) and `stripStudioDraftSettings`, the settings strip for a reader who may look but not edit: it removes every shot's empty slots and in-flight run markers (`STUDIO_SHOT_TRANSIENT_KEYS`), and keeps the recycle bin without the owner's drafts in it (a deleted empty slot goes; a deleted take or scene loses its voice record and slots). `stripStudioTransientSettings` now drops the slots as well, so the public share read never carries them. The draft list is kept apart from `STUDIO_SHOT_TRANSIENT_KEYS` on purpose: the owner's own exports keep their slots.

  Add `STUDIO_TAKE_VOICE_KEYS` (`revoiceTo`, `voiceMode` — a finished take's voice record) and `stripStudioTakeVoiceRecords`, which removes them from every node's `data.generatedResults` rows, where no settings strip reaches. `stripStudioDraftWorkflow` applies both strips to a workflow row (`nodes` and `settings`) and is the one strip a `view` read uses.

- 7363396: Telegram Account Trigger: named outputs (`videoLink`, `postText`, `postLink`, and the message facts) through `telegramAccountTriggerOutputs` and `isTelegramAccountTriggerNamedHandle`, and `telegramAccountListeningSignature` for the settings only a trigger's owner sets. `resolveFieldMappings` hands a wired field's source handle to the reader (`FieldEdgeSource`), so a field reads the wire's own output. A trigger's last run values (`__triggerData`) are run state and never saved; an exported account trigger never carries its switch or its account.
- 420aaa2: A new Cloud node, Telegram Reply (`telegram-account-send`): sends the run's text back to its owner on Telegram, as their connected account (under the post that started the run, or to their Saved Messages) or from their own bot (a private message).

  - `TELEGRAM_ACCOUNT_SEND_NODE_TYPE`, and the node data vocabulary: `TELEGRAM_SEND_AS` (`account`, `bot`) and `TELEGRAM_SEND_DESTINATIONS` (`reply`, `saved`), read through `telegramSendAsOf` / `telegramSendDestinationOf` (anything else reads as `account` / `reply`).
  - `FAN_IN_TARGETS` lists `telegram-account-send` on its `in` handle: whatever is wired into the text arrives as one message per run.
  - A template export drops the node's `accountId` and `connectionId` (the exporter's account and bot), like the other owner-bound references.

- f801037: Video Analysis and AI Audit price a clip with a 3-second grace at each bucket edge: a video up to 1:03 is priced as up to a minute, up to 3:03 as up to three minutes, and so on. A part cut at 1:00 from a longer YouTube video downloads at about 1:03, because the cut lands on keyframes, and is now priced as the minute it was chosen as.

  - `VIDEO_ANALYSIS_BUCKET_GRACE_SEC` (3) is the grace, read by `pickVideoAnalysisBucket`, and through it by `buildVideoAnalysisCreditId` and `buildVideoAuditCreditId`.
  - `VIDEO_ANALYSIS_DURATION_TOLERANCE_SEC` is now 6, the grace plus 3 seconds of measurement drift. The worker's re-check (`bucket + tolerance`) therefore never refuses a clip the grace priced into a bucket, at its true length.

- 693baee: `VIDEO_CRITIC_RESERVED_CREDITS_PER_SHOT`: the credits a story-to-video pipeline reserves per shot for the Video Critic, by frame mode (20 / 30 / 40, a worst case; unused credits refund when the pipeline completes). The editor quotes them in the Generative Pipeline settings. A backend test fails when they differ from what the estimate reserves: the panel read ~2 / ~3 / ~4 after the credit re-denomination.
- d127205: The video-utility credit estimators (Trim Video, Loop Video, Combine Videos, Assemble Narrated Video) return their prices in the current credit unit: 10 credits per 5 seconds of output, per ~24 frames searched, per combine input beyond two, and per Assemble step. They returned the pre-redenomination figure, a tenth of the listed price. `VIDEO_UTIL_PRICING.CREDIT_UNIT` names the unit.
- 524c266: Transitions can declare their own options, and the wipe gains a Direction. A catalog row may now carry `options` (each `{ field, label, choices }`, `auto` first) and a `promptTemplate` with one `{<field>}` token per option; its `promptHint` is the template on every `auto` choice, so plain readers still see a finished sentence. The `wipe` row declares `WIPE_DIRECTION` (`wipeDirection`: `auto`, `left-to-right`, `right-to-left`, `top-to-bottom`, `bottom-to-top`, `top-left-to-bottom-right`, `top-right-to-bottom-left`). `composeTransitionHintFromConnections` takes the choices as `options.optionValues`, `renderTransitionBases` as a third argument, and `getTransitionPromptHint` as a second; a transition node's `wipeDirection` is read by `getParameterPromptHint`. New exports: `WIPE_DIRECTION`, `getTransitionOptions`, `TRANSITION_OPTION_FIELDS`, `readTransitionOptionValues` and the `TransitionOption` / `TransitionOptionChoice` / `TransitionOptionValues` types. The picker catalog publishes a row's options on that option as `params`, and the wire projection (`GET /v1/picker-catalogs/:nodeType`, the MCP `get_picker_catalog` tool) carries them at both detail levels — `@nodaro/shared`'s `ProjectedCatalogOption` and the SDK's `PickerOption` gain the optional `params`.

  **Prompt wording change (wipe):** the wipe's default description now reads "a clean straight edge sweeps across the frame" instead of "a clean diagonal line sweeps across the frame"; a chosen direction replaces that phrase (for example "a clean vertical edge sweeps across the frame from left to right").

  **Style (seven rows).** `debris-shower`, `garden-bloom`, `smoke-puff`, `sakura-petals`, `aurora-sweep`, `sand-storm` and `white-flash` each declare a **Style** — one `style` field shared by the styled rows, with each row's own looks as its choices. A styled row's `promptTemplate` is `{style}`: a choice's `phrase` is the row's whole description, so a style swaps the look rather than a phrase. `auto` is the row's DEFAULT look and is labelled with its name ("Full cover (default)"); every other id starts with its row's id (`debris-shower-light-sweep`), so a stored style never carries to another row, and a foreign or unknown id reads as the default. New exports: `TRANSITION_STYLE_FIELD`, `DEBRIS_SHOWER_STYLE`, `GARDEN_BLOOM_STYLE`, `SMOKE_PUFF_STYLE`, `SAKURA_PETALS_STYLE`, `AURORA_SWEEP_STYLE`, `SAND_STORM_STYLE`, `WHITE_FLASH_STYLE`. The looks (default first): debris-shower Full cover / Light sweep; garden-bloom Grow & part / Hedge doors; smoke-puff Engulf / Full cover; sakura-petals Swirling veil / Side sweep; aurora-sweep Sky glow / Veil; sand-storm Full cover / Light sweep; white-flash Flash / Overexposure. `white-flash`'s default look is a new description (a camera-flash pop to white that holds, then fades down to the second shot), so a white-flash pick with no style now renders it; its previous description is the Overexposure look. Each body is the text a tested take was generated from. On the canvas, a two-pick of two styled rows shows one Style control holding both rows' looks.

  **Prompt wording change (Style):** `debris-shower`'s default description is now its tested "Full cover" body (the old body stays available as the "Light sweep" style), and `white-flash`'s is its tested "Flash" body (the old body stays available as the "Overexposure" style). Every other styled row's default is its existing text — `aurora-sweep`'s is the body 1.26.1 already ships, and its pre-1.26.1 body returns as the "Veil" style — so picks with no style keep their words. No other row changes.

### Patch Changes

- 8dc01f1: Listed prices are now the prices a run is charged. `GET /v1/models` (`client.models.list()`), `GET /v1/nodes` (`client.nodes.list()` / `get()`) and the MCP `list_models` tool serve the same credits as the node's Run button, where they used to list the catalog's base price. The field docs say so: `PriceVariant.credits` is the catalog's list price, and the SDK's `pricing` and `creditCost` are the charged price.
- 10054f4: `EXECUTION_DATA_KEYS` and `TRANSIENT_RUNTIME_KEYS` list `jobConnectionLost`. The editor sets it on a node while it cannot reach the server to read that node's job. The job keeps running, and the flag clears on the next status check that gets through. Like `jobAwaitingReview`, it is run state: never saved with the workflow, captured in a preset, or recorded in undo history.
- 1197130: `EXECUTION_DATA_KEYS` gains `resultsRunId`: the id of the trigger-started run whose results a node shows. It is bookkeeping, so presets, templates and run-only patches never treat it as configuration.
- 20edcd9: `socialSearchPostVideo` reads a streaming playlist link (an HLS `.m3u8`, as some LinkedIn videos are) as no video file, so Video Analysis reads that post by its page instead of downloading a playlist.
- fa682e5: `speedRampCreditId(quality)` returns Adjust Speed's price id (`speed-ramp`, or `speed-ramp:smooth` for motion-compensated interpolation). The route, the workflow run and the editor price through it.
- 43ea304: VEO 3.1 Quality's 4K pricing row in the model catalog lists 1300 credits, above its flat 1080p price.
- 9377f6e: Video Analysis catalog: the live fast model (`gemini-3-flash-video-analysis`) is labelled "Video Analysis (Fast)" and the retired one (`gemini-3.6-flash-video-analysis`) "Video Analysis (Fast — legacy)". The two labels and descriptions were swapped, so `/v1/models` and `list_models` showed the legacy model as the fast tier.
- f801037: `VIDEO_LINK_TOLERANT_CONSUMER_TYPES` lists `content-recipe`. A Content Recipe cites a Video URL node's page link on its `link` input and never reads the file, so a run whose only reader of a link is a Content Recipe no longer has to download the video, or choose a part of a long one, first.

## 3.14.1

### Patch Changes

- ed74c76: Correct the Korean picker-catalog translations. Descriptions now read as short captions instead of full sentences, and mistranslated labels and descriptions are fixed, for example ages in the Person catalog, vehicle and weapon parts, hairstyle and voice terms, and lens and exposure terms. Literal calques are replaced with the terms Korean creators use, dolly is spelled 돌리 throughout, and entries that should keep a Latin proper name do. Catalog ids and English copy are unchanged.
- b06881d: Correct the Brazilian Portuguese picker-catalog translations. Labels now use sentence case. Mistranslated labels and descriptions are fixed, for example false friends, European Portuguese spellings, and film, lighting, music and fashion terms. Descriptions written against older English copy now match the current English. Picker tiles that still showed English now show Portuguese. Catalog ids and English copy are unchanged.

## 3.14.0

### Minor Changes

- 029f594: Picker options now come with their pictures. Every option that has a picture carries an absolute `imageUrl` in `GET /v1/picker-catalogs/:nodeType`, `GET /v1/catalogs` and the MCP `get_picker_catalog` tool: the photos of the Person, Styling, Held Prop, Material and Animal pickers and the art of the music and voice pickers, served by the installation itself on its public address, plus — on Nodaro Cloud only — a still of each look picker's rendered preview from the Nodaro CDN. An option without a picture has no `imageUrl`. Person and Styling also return `sections`: the topics their settings are grouped under, in order, each with its round picture. The directory (`GET /v1/picker-catalogs`) adds `imageCount` per picker.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageUrl`, `ProjectedCatalog.sections`, `ProjectedCatalogSection`.
  - `@nodaro/prompts`: the picture maps move here (`CHARACTER_ART_FILES`, `SOUND_ART`, `SOUND_ART_FILES`, `LOOK_PREVIEW_SETS`) with their path helpers, `STYLING_DIMENSION_SECTIONS`, and an `images` option on `projectPickerCatalog`, `projectAllCatalogs` and `summarizePickerCatalogs` (`imageCount` on `PickerCatalogSummary`).
  - `@nodaro/sdk`: `PickerOption.imageUrl`, `PickerCatalog.sections` (`PickerCatalogSection`), `PickerCatalogSummary.imageCount`; the same on the `catalogs` types. `client.catalogs.list()` now returns `CatalogsListResponse` — `{ curated, packs, version, data? }` — which is what the server has always sent: `data` is absent when the deployment registered no catalog packs.
  - `@nodaro/cli`: `nodaro pickers list` shows how many options of each picker have a picture.

## 3.13.0

### Minor Changes

- 02a08ae: Add `TELEGRAM_ACCOUNT_TRIGGER_NODE_TYPE` (`"telegram-account-trigger"`) to `PROJECTED_TRIGGER_NODE_TYPES`: a workflow saved with that node now has its trigger row projected like the schedule, webhook and bot-trigger nodes.
- e379928: Picker catalogs: add Bare Face makeup, At-Home Casual outfit, Bathroom and Car Interior settings, and Natural skin texture.
- 7872bd7: Video Overlay: `video-overlay` joins `VIDEO_PRODUCER_TYPES`, and a new wire-contract module ships its layer and request types, bounds, placement presets, `DEFAULT_VIDEO_OVERLAY_LAYER`, the write-boundary normaliser (`expandVideoOverlayPresets`, `clearWiredVideoOverlayImageUrls`, `normalizeVideoOverlayNodes`), the shared geometry (`resolveVideoOverlayGeometry`, `videoOverlayCanvas`), the engine assembly (`assembleVideoOverlayRequest`), the validator (`validateVideoOverlayRequest`, `formatVideoOverlayError`) and the result-freshness key both engines stamp on a run's result (`videoOverlaySlotSources`, `videoOverlayCompositionKey`, `VideoOverlayComposition`, and `VIDEO_OVERLAY_MAX_COMPOSITION_KEY_LENGTH`, the bound the REST route accepts the canvas key under).

### Patch Changes

- 161a68a: Correct the Japanese picker-catalog translations. Mistranslated labels and descriptions are fixed, for example ages in the Person catalog, furniture names, lens focal-length names, hair and body terms, and film and photography terms. Katakana false friends are replaced with the terms Japanese creators use, and descriptions written against older English copy are brought in line with the current English. Catalog ids and English copy are unchanged.

## 3.12.1

### Patch Changes

- e9fe83a: Correct the Hebrew picker-catalog translations: fix mistranslated labels and descriptions (for example tiger, leopard and cheetah, hips versus waist, assault rifle, compound bow, mirrorless camera), translate ordinary words that were left in English, and bring the Character Motion catalog to one grammatical form. Catalog ids and English copy are unchanged.

## 3.12.0

### Minor Changes

- e37fe27: `apply-edl` joins the producer/output classifiers: it is added to `DYNAMIC_PRODUCER_TYPES` (a node whose media output type is decided at runtime) and to the `VIDEO_OUTPUT_TYPES` set so `getOutputType` classifies its default handle as video (not the DYNAMIC→"data" fallback). Additive — existing members are unchanged; consumers that iterate these sets now see `apply-edl`.
- 81be5f2: Captions: named "look" presets + a typed SDK `media.addCaptions()`.

  `@nodaro/shared` gains `CAPTION_LOOK_IDS`, `CAPTION_LOOKS`, `DEFAULT_CAPTION_LOOK`, `KINETIC_ONLY_CAPTION_LEVER_KEYS`, `autoStrokeWidth`, `resolveCaptionLook`, and the types `CaptionLookId`, `CaptionLookLevers`, `KineticOnlyCaptionLeverKey`. A look is a bundle of visual levers (font, weight, colour, outline, spoken-word colour, casing) so a kinetic caption reads well from one field: `outline` (Montserrat 900, uppercase, white on a black outline sized `max(2, round(fontSize·0.1))`px, yellow spoken word — the TikTok/CapCut read) and `clean` (Inter, soft shadow, no casing/outline). `resolveCaptionLook(look, explicit, fontSize)` merges an explicit lever over the look; an UNSET look resolves to `outline`. Structural/config vocabulary only — no creative doctrine.

  `@nodaro/sdk`: new `client.media.addCaptions(input)` — burns captions into a video via `POST /v1/add-captions`, with the `look` preset, the explicit look levers, and per-segment captions. New exported types `AddCaptionsInput`, `CaptionLookInput`, `CaptionSegmentInput`, `CaptionEntry`.

- a3e000a: Captions: add `captionRoutesToRemotion()` and `resolveCaptionLevers()` (bare-subtitle-stays-plain rule, single-sourced across the render/segment/panel sites); narrow `KINETIC_ONLY_CAPTION_LEVER_KEYS` to `[highlightColor, animate]` so `subtitle` accepts the styling levers.

  A `null` lever is unset: `captionRoutesToRemotion()` treats a `null` styling
  lever exactly like an omitted one (stored node JSON carries nulls, and a null
  must not buy the Remotion renderer or its price), and
  `normalizeCaptionNumericLevers()` drops a null numeric lever instead of carrying
  it into the render plan.

- 65b4cdd: Captions: a words-per-line cap, and the pre-run checks for a transcript that
  carries no word timings.

  `CAPTION_MAX_WORDS_PER_LINE_MIN` / `CAPTION_MAX_WORDS_PER_LINE_MAX` (1-20) are
  the single source for the new `maxWordsPerLine` lever's bounds — the route Zod,
  the render plan, the MCP schema, the CLI and the canvas panel all read them
  here rather than repeating a pair of numbers. The lever caps how many words one
  caption LINE (or `tiktok-words` page) may hold, on TOP of the frame-width
  budget, sentence ends and pauses that already close a line; 1-2 gives the short,
  punchy read. It applies to `word-highlight`, `karaoke`, `bouncy`, `tiktok-words`
  and to a Remotion-rendered `subtitle`, and is inert on `word-pop`, which is
  always one word. It is a STYLING lever, not a kinetic-only one, so
  `captionRoutesToRemotion()` now counts it alongside `look` / `fontFamily` /
  `fontWeight` / `strokeColor` / `strokeWidth` / `uppercase` / `positionY`: a
  `subtitle` carrying it renders through Remotion, which is the only path that can
  group lines at all.

  `TRANSCRIBE_PROVIDERS` is `["elevenlabs-stt", "whisper",
"incredibly-fast-whisper"]` again — all three lanes are served, and the canvas
  picker had re-offered the two Replicate ones while this enum still hid them, so
  a single-node Run on Whisper 400'd where the same node in a workflow Run worked.
  Capabilities are unchanged and still answered by
  `TRANSCRIBE_PROVIDER_CAPABILITIES`: `whisper` returns NO per-word timings,
  `incredibly-fast-whisper` and `elevenlabs-stt` do. A wider enum is not a wider
  capability, and nothing should match on a provider name to decide.

  Two new helpers make the word-timing gap visible BEFORE a run instead of after a
  paid transcription:

  - `transcribeWordTimestampsRefusal(provider)` — the one refusal message for a
    lane that cannot return word timings, `null` for a lane that can. An absent
    provider resolves to the transcribe node's default (`elevenlabs-stt`), so the
    helper answers for node data as honestly as for a wire body.
  - `findWordlessTranscriptFeeds(nodes, edges)` — a GRAPH check: it finds every
    transcribe node sitting on a word-incapable lane whose `json` output reaches an
    add-captions `transcript` input, directly or through an apply-edl hop. Each hit
    names `{ transcribeNodeId, consumerNodeId, provider, message }`, so a canvas,
    an import or an agent-authored workflow can say which two nodes disagree
    before the run starts.

  Structural vocabulary only — no creative content, no behaviour change inside the
  package.

- 2263cf6: New `EDIT_PLAN_DEFAULT_CLIP_COUNT` (8), `EDIT_PLAN_MAX_CLIP_COUNT` (50) and `clampEditPlanClipCount(count)`: one source for how many clips an Edit Plan `clips` run returns by default and the most it may be asked for. `clampEditPlanClipCount` floors and clamps a positive number into `[1, 50]` and returns `undefined` for anything else, so a caller can pass a raw setting straight through. Additive — no existing export changes.
- a48b462: `edit-plan` (podcast editing) support in the shared contract. All additive —
  existing members are unchanged.

  `edl.ts` gains:

  - `unwrapEditPlanOutput(outputData)` — normalizes an edit-plan job's `output_data`
    into the value stored on the node's `data.generatedJson` (clips → bare `Edl[]`,
    chapters → `{version, chapters}`, tighten → the `Edl`).
  - `ChapterSet` type (the `chapters` mode output shape).
  - The credit-id STRUCTURE (values live app-side): `EDIT_PLAN_MODES`,
    `EDIT_PLAN_TIERS`, `EDIT_PLAN_BUCKET_MINUTES`, `EDIT_PLAN_MAX_MINUTES`,
    `EDIT_PLAN_BASE_CREDIT_ID`, `editPlanBucketMinutes`, `buildEditPlanCreditId`,
    `asEditPlanMode`, `asEditPlanTier`, and the `EditPlanMode` / `EditPlanTier`
    types — the same structural credit-id vocabulary as `buildVideoAnalysisCreditId`
    (no pricing values; those stay in the app + migration).

  `producer-types.ts`: `edit-plan` joins `FAN_OUT_EACH_TYPES` so a `clips` edge
  fans out one downstream execution per clip.

- dcaaa20: `edl.ts` gains `transcriptDurationSec(transcript)` — the latest `endMs` across a
  transcript's words AND segments, in seconds (the max over both, mirroring the
  plugin's own `transcriptDurationMs`). Additive; returns `undefined` for any
  shape it can't measure. It is the edit-plan reserve's duration fallback beneath
  the master-source ffprobe: a URL/reference-audio master exposes no length on its
  node data, so an orchestrated reserve that cannot probe the media buckets the
  credit hold on this transcript clock instead of the 180-minute ceiling.
- 2b32c90: Add the EDL (edit decision list) contract — the shared data shape the podcast-editing primitives compose on. New exports from `@nodaro/shared`: `Edl`, `EdlSource`, `EdlSegment`, `EdlLayout`, `EdlRegion`, `EdlClipSet`, `EdlDropped`, `Transcript`, `EDL_VERSION`, and the pure functions `edlDurationMs`, `validateEdl`, `validateEdlClipSet`, `remapMsThroughEdl`, `remapTranscriptThroughEdl`, `speakerTurns`, `normalizeEdl`, `normalizeTranscript`. Structural vocabulary only — no creative content. Times are integer milliseconds; a crossfade overlaps (compresses the timeline); the contract carries a clock, per-source offsets and a per-slot weight so the multicam and speaker-view work can extend it additively.
- f86ad38: EDL phase-2 structural contract (multicam + speaker view). New exports: the source-role registry `EDL_SOURCE_ROLES` / `EdlSourceRole` (`EdlSource.role` is now open — `EdlSourceRole | (string & {})` — so an EDL from a newer producer still type-checks); the speaker-view registries `EDL_TARGET_ASPECTS` / `EdlTargetAspect` (`Edl.meta.targetAspect` is now open the same way as `role` — `EdlTargetAspect | (string & {})`, an unknown aspect is a warning; `isEdlTargetAspect` narrows it), `SPEAKER_LAYOUTS` / `SpeakerLayoutSheet` / `SPEAKER_LAYOUT_IDS` / `getSpeakerLayout` / `speakerLayoutAllows` (slot-count range and the output aspects each layout is drawn for), `SPEAKER_SWITCHES` / `SpeakerSwitchSheet` / `SPEAKER_SWITCH_IDS` / `getSpeakerSwitch` / `speakerSwitchOverlaps` (`cut`, `pan`, `zoom`, plus an `xfade:<id>` switch derived from every combine-videos xfade transition; only the `xfade:*` family consumes output time), and `SPEAKER_EMPHASIS_STYLES` / `SpeakerEmphasisStyle` / `parseSpeakerEmphasisStyle` / `isKnownSpeakerEmphasisStyle` (atomic styles, joined with `+`); `speakerPresentationWarnings`; `mergeEdlSourceOffsets` (folds audio-sync offsets into an EDL as an anchored, idempotent SET on the master clock, reporting what it applied and ignored); and the D20 region resolver `resolveEdlSegmentSlots` with `EdlResolvedSlot`, `ResolveEdlSlotsOptions` and `EDL_FULL_FRAME`. `EdlValidation` gains a required `warnings` list: `validateEdl` / `validateEdlClipSet` now report registry judgements (an unknown role, layout, switch, emphasis style or target aspect, a slot count outside a layout's range, a layout not drawn for the target aspect, a `pan` between two different picture sources) as warnings that never flip `ok`, so an older validator never rejects a newer EDL. The edit-plan credit-id helpers and `unwrapEditPlanOutput` moved to their own module; they are still exported from the package root unchanged.
- a49c7c6: Fan-out pairs by row. New `fan-out-rows` helpers, all additive — existing
  members are unchanged — shared by the backend orchestrator and the in-browser
  executor so the two cannot disagree on how a list fan-out is planned:

  - `resolveListFanOut(candidates, nodeType)` — turns the list wires that reach a
    node into one fan-out (`ListFanOut`: the driving items, the row each came from,
    and the handle the driving list is wired to). The list holding the most values
    sets the rows; among lists with the same number of rows, the one that feeds the
    prompt drives, and a row runs when any of them has a value in it. Nothing
    depends on the order the wires were created in.
  - `planFanOut(fanOut, nodeType, nodeData)` — expands a fan-out into its
    iterations (wraps `expandItemsWithRepeat`) and pins every iteration to the row
    it reads, so Repeat xN keeps each copy on its own row (`FanOutPlan`).
  - `fanOutTextFeedsPrompt(nodeType, targetHandle)` / `NON_PROMPT_TEXT_LANES` —
    whether a text list wired to that handle of that node type is the node's
    prompt, or is routed to another text input (`negative`, `system-prompt`, …).
  - `liveRowColumn(rows, colIndex)`, `compactWithRows(aligned)` — row-aligned
    column extraction: an empty cell stays in its row.
  - `alignedFieldList(value, path)` — one entry per element of a root JSON array
    ("" where the element has no value), used by Extract Field's list output.
  - `isFanOutUrlItem(item)` — the single "is this list item a media URL" guess.
  - `EXECUTION_DATA_KEYS` gains `__alignedListResults` (the row-aligned twin of a
    node's list output — runtime state, never configuration).

- 6ad3d61: Instagram scraper node: shared vocabulary (`instagram-scrape.ts` — modes, tiered credit ids reusing the analysis multiples, featured text/image/video outputs, target splitter, `instagramScrapeCreditIdFromNode`), the shared scraper handle-typing branch now covers `instagram-scrape`, and `@nodaro/prompts` adds `POST_CONTENT_ANALYSIS_SYSTEM_PROMPT` (the organic-content twin of the ad-analyst prompt, same output shape) so scraper nodes can run a content-analyst pass.
- 1a89eff: LLM registry: add `reasoningOutputFloor` — the per-model output cap a reasoning call is floored to — with `REASONING_OUTPUT_FLOOR` (the default) and `reasoningOutputFloor(model)`. The Gemini 3 models now declare `thinkingDefaultOn`, floored at the cap every lane serving them accepts: 8192 for Gemini 3 Flash / 3.6 Flash / 3.7 Flash, 16384 for Gemini 3.8 Flash and Gemini 3.1 Pro.
- 368e95a: Meta Ads: node-side advertiser mode vocabulary — `META_ADS_NODE_MODES` / `metaAdsNodeMode`, the `MetaAdsAdvertiser` pick shape with `metaAdsAdvertisersFrom` / `isFacebookPageUrl`, and the two single-source helpers every engine and quote read: `metaAdsScrapeSources` (billable source count) and `metaAdsScrapeWireSources` (node data → the search / pages wire request).
- c79489e: Meta Ads: optional per-ad AI analysis vocabulary — the analysis tier helpers (`metaAdsAnalysisTier`, `metaAdsAnalysisTierFrom`, `metaAdsAnalysisCreditId`), the `AdCreativeAnalysis` shape with a defensive `adCreativeAnalysisFrom` reader, the `meta-ads-analysis` LLM feature, and one node→identifier helper `metaAdsScrapeCreditIdFromNode` so the card badge, run total, pre-run estimator and backend quote all price count × sources × analysis through the same builder. `buildMetaAdsScrapeCreditId` gains an `analysis` tier input; `META_ADS_SCRAPE_CREDIT_COSTS` now carries the analysis SKUs.
- a976e32: Meta Ads: advertiser mode can be driven by the `in` input — `metaAdsScrapeWireSources` emits `advertiserNames` (resolved to Page urls server-side) when advertiser mode has no picks but upstream text, `splitMetaAdsAdvertiserNames` parses one-name-per-line/comma input, and `resolveMetaAdsScrapeCreditId` counts those names as billable sources.
- 1126801: Meta Ads: creative-format vocabulary (`META_ADS_FORMATS`, `classifyCreativeFormat`), featured-ad output helpers (`featuredMetaAdOutputs`, `clampMetaAdsFeaturedIndex`), and the node's typed `text` / `image` / `video` output handles resolve as the canonical single-media producers in `resolveEffectiveSourceType`.
- 7f5159d: Add the Meta Ads scraper node vocabulary: `META_ADS_SCRAPE_*` constants (modes, periods, statuses, count/source ceilings, credit tiers), `splitMetaAdsPageUrls`, and the credit identifier builders `buildMetaAdsScrapeCreditId` / `resolveMetaAdsScrapeCreditId` shared by the backend guard, the reservation and the editor's credit badge.
- 9e25b67: New `PROJECTED_TRIGGER_NODE_TYPES` (with `SCHEDULE_TRIGGER_NODE_TYPE`, `WEBHOOK_TRIGGER_NODE_TYPE` and `isProjectedTriggerNodeType`): the node types a Nodaro server projects onto real trigger rows when a workflow is saved. Additive.
- 5b9f5ed: New `schedule-rules` module: the Schedule Trigger's rule model (`ScheduleRule` — every N minutes / hours / days / weeks / months, or a cron expression — with `ScheduleSpec` carrying the rules, an IANA timezone and a max-execution count), plus the functions both the editor and a Nodaro server evaluate it with: `normalizeScheduleRules`, `legacyScheduleToRules`, `scheduleMatchesAt`, `scheduleOccurrences` / `nextScheduleRuns` (preview), `isValidTimezone`, `localTimeIn`. Additive: `workflow_triggers.config.rules` is the trigger config wire contract, and the editor's preview must agree with the server's clock.
- 5c672cb: `telegram-trigger` is a projected trigger node type.

  `TELEGRAM_TRIGGER_NODE_TYPE` joins `SCHEDULE_TRIGGER_NODE_TYPE` and
  `WEBHOOK_TRIGGER_NODE_TYPE` in `PROJECTED_TRIGGER_NODE_TYPES`, so
  `isProjectedTriggerNodeType("telegram-trigger")` is now `true`. The set is the
  one vocabulary both sides read: the server projects these node types onto
  `workflow_triggers` rows when a workflow is saved, and the editor asks for that
  projection after its own saves. A Telegram Trigger placed in the editor used to
  be decorative — its Activate button wrote `isActive` onto node data and nothing
  registered the bot with Telegram — and adding the type here is what makes a
  saved graph the thing that arms it.

  The comment claiming `telegram-trigger` "registers its own row through the
  Telegram webhook" is gone; it was never true.

  Structural vocabulary only — no creative content, no behaviour change inside
  the package beyond the set's third member.

- 8e97188: Transcribe: a capability table for word timestamps.

  `@nodaro/shared` gains `TRANSCRIBE_LANES`, `TranscribeLane`, `TRANSCRIBE_PROVIDER_CAPABILITIES`, `transcribeProvidersWithWordTimestamps()`, `transcribeLaneSupportsWordTimestamps()`, `DEFAULT_TRANSCRIBE_PROVIDER`, and `DEFAULT_TRANSCRIBE_NODE_PROVIDER`. `TRANSCRIBE_LANES` is the superset of `TRANSCRIBE_PROVIDERS` covering every transcription lane the platform implements (including the two Replicate lanes hidden from the user-facing enum but still reachable through the route default and add-captions' internal auto-transcribe). The capability table records which lanes return per-word timings: `openai/whisper` does not (it has no `word_timestamps` input in any published version, so the key is silently dropped), while `incredibly-fast-whisper` and `elevenlabs-stt` do. Callers ask the table instead of matching on a provider name — `transcribeLaneSupportsWordTimestamps(lane)` answers it for an UNTRUSTED lane id (node data, an imported workflow, a wire body), returning `false` for anything it has never heard of rather than throwing.

  `DEFAULT_TRANSCRIBE_NODE_PROVIDER` is the lane a transcribe NODE with no `provider` resolves to (`elevenlabs-stt`), deliberately distinct from `DEFAULT_TRANSCRIBE_PROVIDER`, which is the `/v1/transcribe` route's legacy fallback for an absent `provider` (`whisper`) and is kept only so a pre-existing REST caller keeps billing the same id.

  Structural vocabulary only — no creative content, no pricing, no behaviour change inside the package.

- ccb8a93: New `buildFeedMaps` / `nodeFeedsAnything`: the one definition of "node A feeds node B" (a live edge, Group membership, a field mapping) that a Nodaro server's triggered-run scope and the editor's "is this trigger wired?" both read from. Additive.
- 74e4373: Seedance video EDIT contract for the Video to Video node. Seedance has no video-to-video endpoint — it edits a video handed to it as a _reference_ when the prompt reads as an edit instruction — so every surface dispatches that lane as a text-to-video request in edit shape, with the source clip as reference video 1.

  `@nodaro/shared` adds:

  - `SEEDANCE_VIDEO_EDIT_PROVIDERS` + `isSeedanceVideoEditProvider(provider)` — the models that behave this way (`seedance-2-5` today), and the type `SeedanceVideoEditProvider`.
  - `VIDEO_TO_VIDEO_NODE_PROVIDERS` + `VideoToVideoNodeProvider` — every model the Video to Video NODE offers, i.e. `VIDEO_TO_VIDEO_PROVIDERS` plus the edit providers. `VIDEO_TO_VIDEO_PROVIDERS` (the `/v1/video-to-video` route enum) is deliberately UNCHANGED: that endpoint cannot serve these models, so a client must keep validating route requests against it.
  - `SEEDANCE_VIDEO_EDIT_SHAPE` — the `{ aspectRatio: "adaptive", duration: -1 }` pair the edit request sends up front, so the output keeps the source clip's own ratio and length.
  - `seedanceVideoEditCreditId(provider, resolution?)` — the credit identifier that lane reserves under (the reference-video ladder at the model's longest clip, settled down to the delivered length). One builder, so a quote can never disagree with the reservation.

  `@nodaro/prompts` adds:

  - `SEEDANCE_VIDEO_EDIT_PREFIX` — the `edit {video:1} as follows:\n` instruction, written with the editor reference token so it resolves through the normal reference resolver.
  - `buildSeedanceVideoEditPrompt(prompt)` — frames a prompt as an edit of the source clip. Idempotent: a prompt that already opens with the instruction (either token spelling) is returned unchanged.

  All additive — no existing export changes shape or behaviour.

- d4b3145: Auto video duration. `VIDEO_DURATION_AUTO` (`-1`), `isAutoVideoDuration`, `supportsAutoVideoDuration` and `maxVideoDurationSec` are new exports, and `MODEL_CATALOG` entries gain an optional `autoDuration` capability (declared on the Seedance 2 family) — the model picks the clip length. `pricedOutputDurationSec` prices Auto at the model's longest clip, so `buildVideoCreditModelIdentifier(provider, -1, …)` returns the top duration tier instead of the cheapest one; `normalizeModelInput` / `validateModelInput` accept `-1` for a model that declares the capability. Additive — every existing duration behaves as before.
- 1c8b7de: Video URL node + social-video import: `@nodaro/shared` gains `video-link.ts` — the social-video host allowlist (`SOCIAL_VIDEO_HOSTS`, `YOUTUBE_HOSTS`, `INSTAGRAM_HOSTS`, `hostnameMatchesAllowlist`, `isSocialVideoUrl`, `detectVideoLinkPlatform`; exact-host matching, one list for the server's download gate and the editor), `hasUrlParserHazard` (a link carrying a backslash or a control character is one that URL parsers read differently, and is refused as a video link), the node's output rule (`resolveVideoLinkOutput`, `videoLinkDownloadedFile`, `videoLinkNeedsDownload` — a downloaded file is emitted only when it belongs to the node's current link) and `VIDEO_LINK_TOLERANT_CONSUMER_TYPES` (the node types that read a Video URL node without its file). `downloadPercent` / `downloadPhase` join `TRANSIENT_RUNTIME_KEYS`, so a download's progress ticks no longer dirty or reach a saved workflow. `@nodaro/sdk`: `media.downloadVideo()` accepts `requireAudio?: boolean` — a result with no audio stream fails by default; `false` accepts a clip that really has no sound. The route also answers `429 too_many_downloads` past 4 running downloads per account.

### Patch Changes

- f75ebfe: Captions: an unset `look` on the static `subtitle` style now resolves the `clean` preset (`DEFAULT_SUBTITLE_LOOK`) — a pinned sans — instead of no face at all, which rendered as the browser-default serif once a subtitle routed to Remotion.
- 00ac720: `EXECUTION_DATA_KEYS` gains `resultsClearedAt` — the time the editor's "Clear results" last emptied a node. It is runtime bookkeeping (kept out of presets, template exports and the copilot's view of a node like every other key in the set) and is NOT transient: it persists so the next load knows the node is empty on purpose and does not repaint the previous run onto it.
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

- 6a69e7d: New `mergeNodeInputOverrides(nodeType, data, overrides)`: the shallow merge of run-time input overrides over a node's saved data that every override lane should use. When the override swaps the node's primary media (its `INPUT_FIELD_MAP` field is a media url and the value changes) the saved `metadata` — facts measured from the old media, such as its length — is dropped unless the override supplies its own, so it can never describe a file that is no longer there. Additive; no existing export changes.

  `editPlanSourceDurationSec` now honours an optional `metadata.mediaUrl` stamp: a `metadata.durationSeconds` stamped with the media it was measured from is returned only while that url is still the node's media (`extractedAudioUrl` or `url`); on a mismatch it returns `undefined`. Unstamped lengths behave exactly as before.

- ccb8a93: `stripExportContent` drops a Schedule Trigger's `active` switch from a template export: an imported schedule always starts paused, whatever the exporter's was doing. The rules, timezone and max-execution count still travel.
- a436fab: `EXECUTION_DATA_KEYS` now lists the Webhook Output delivery receipt (`webhookSuccess`, `webhookStatusCode`, `webhookResponseBody`), so a reflected response body is stripped from template exports, skipped by undo, and never captured into a node preset. New `stripUnownedRefs(nodes)`: clears the references an importer cannot own — a Webhook Output's `credentialId` and a social publisher's `connectionId` — and is applied by `stripExportContent` and by asset-bundle exports alike.
- 8efa462: Serve `gpt-5.6-sol` over KIE's collapsed streaming wire (`kieCollapseStream`). KIE's non-streaming responses endpoint returned `500 server_error` for it on 2026-09-17, retiring the 2026-07-14 reading that the GPT-5.6 family is reliable non-stream; this is the same lane failure and the same remedy `gpt-6-astra` already carries.
- a610640: Add the two commands that make the transcribe → captions path runnable from a
  terminal:

  - `nodaro audio transcribe --audio <url>` — speech to text (`--provider`,
    `--language`, `--diarize`, `--tag-audio-events`, `--word-timestamps`). The
    flag shape follows the rest of the `audio` group, which takes its source as
    `--audio <url>`. `--word-timestamps` on a lane that cannot produce them is
    refused locally with the same verdict the route gives, and the message names
    only providers this command would itself accept.
  - `nodaro media add-captions <videoUrl>` — burn captions in (`--text`,
    `--captions-file`, `--style`, `--look`, `--position`, `--position-y`,
    `--font-size`, `--font-family`, `--font-weight`, `--color`,
    `--background-color`, `--stroke-color`, `--stroke-width`,
    `--highlight-color`, `--uppercase`, `--no-auto-transcribe`,
    `--transcribe-provider`, `--segments-file`). `--captions-file` takes a JSON
    array of word-timed entries — an `audio transcribe` job's `output_data.words`
    drops in verbatim — and `--segments-file` gives non-overlapping ranges their
    own treatment. Both file inputs are array-guarded with a friendly message
    naming the flag, like `edit plan --sources-file`.

  Each is a thin wrapper over the SDK (`client.audio.transcribe` /
  `client.media.addCaptions`) and honours the CLI's multi-profile auth, `--json`
  and `--watch` conventions. Every enum a flag validates against is read from
  `@nodaro/shared` (`ALL_CAPTION_STYLES`, `CAPTION_LOOK_IDS`,
  `SUPPORTED_FONT_NAMES`, `TRANSCRIBE_PROVIDERS`, `TRANSCRIBE_LANES`) rather than
  re-listed here, so a new style, look, face or lane needs no CLI edit. The two
  provider flags read DIFFERENT enums on purpose — `--provider` on transcribe the
  caller-facing `TRANSCRIBE_PROVIDERS`, add-captions' `--transcribe-provider` every
  `TRANSCRIBE_LANES` member — each matching what its own route's Zod accepts. The
  two sets hold the same three lanes today; they have diverged before, and reading
  them separately is what lets them diverge again with no CLI edit.

  The `@nodaro/shared` patch bump carries no source change: it exists only to lift
  the CLI's `@nodaro/shared` floor to a version that ships `TRANSCRIBE_LANES` and
  the capability helpers. The commands VALUE-import those symbols, so pairing this
  CLI with an older shared would make the validation read `undefined` at runtime —
  the bump rewrites the dependency range so a consumer can never resolve that
  stale sibling.

## 3.11.0

### Minor Changes

- e5a3719: Correct character motion catalog copy, add everyday and accessible movements, bind animal and object recipients, preserve literal reference names, and expose authored sequence diagnostics and discovery metadata. Existing motion IDs remain resolvable.
- d552b19: Transition and Character FX now read the nodes wired into them when their text is injected into a prompt, on every path — not just in the editor preview.

  Wire a Setting, Tone or Lighting picker into a Transition node's **Start state** / **End state** and the generated prompt now says what the shot starts from and ends at ("…, starting from warm golden morning light, ending at deep blue moonlit night"). Wire a Character, Face, Object or Location into a Character FX node's **Target** and the effect is written about that subject by name ("Aria Voss transforms into a werewolf…") instead of "the subject".

  This is the text the node's own injection preview and canvas card already showed. Until now the two executors dropped it, so a run disagreed with the preview; both now compose it, whether the picker feeds a consumer's cinematography handle directly or is placed by `{Label}`.

  **Existing workflows that wire those handles will produce different prompts** — that is the point of the change, and the new text is what the preview promised. A Transition or Character FX node with nothing wired into its own handles is byte-identical to before.

  `EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES` (exported from `@nodaro/shared`) gains `transition` and `character-fx`.

- 56249e3: `entitySlotSchema` gains an optional `owner: { slotId, relation }` — whose an object slot is (worn by, held by, driven by a cast person or creature), so a shirt described on the man and wired as its own slot is one shirt, not two.
- 14ef0be: Add the measured video output-canvas table and the start/end frame fit math: `VIDEO_OUTPUT_CANVAS` / `resolveOutputCanvas` (real pixel sizes per model, resolution and ratio, harvested from production renders), plus `computeFrameFitPlan`, `resolveFrameFitAspect` and `resolveFrameDelivery` with the `FrameFit` / `FrameDelivery` vocabularies.

## 3.10.0

### Minor Changes

- 3086f29: New **Character Motion** parameter picker (`character-motion`): what the subject does across a clip — entrances, turns, head and hand gestures, walks, runway, dance, expressions, camera interaction, stylized combat, athletics, falls, posture shifts, everyday actions, vehicles and animals, two-person moves, idle life, stage performance and uncanny movement. Up to three picks compose an ordered sequence joined with "then"; a wired `target` names the subject and a wired `partner` names the second person ("another person" when unwired); `position` and `pace` add timing. `@nodaro/prompts` exports the catalog, its timing scales and `composeCharacterMotionHintFromConnections`; `@nodaro/shared` adds the node type, its app-input field, its i18n catalog id, `VIDEO_ONLY_PARAMETER_NODE_TYPES` and `EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES`.
- 247326a: `groupByKindAndFamily` — the Image / Video / Audio envelope `GET /v1/models` and MCP `list_models` render, filing every model under its own kind before grouping by vendor family. An unfiltered call used to file every VEO, Seedance, Wan and ByteDance video model under the image section (the family's first model decided the whole vendor). `MODEL_KINDS` is exported alongside it, and the lone `ByteDance` family spelling is now `Bytedance` like the other 15 entries.
- 456aad9: `pricedOutputDurationSec(provider, requested)` — the output seconds a video request is priced at when the caller omits `duration`: the provider's own default render length from `PRICING_DEFAULT_DURATION_SEC`, else 5. `seedance-2-5` and `grok-imagine-video-1.5` join that map at 8 s (their KIE default), so an omitted duration is priced under their `:8s:` tier instead of the 5 s one, and a Seedance reference-video reservation counts 8 output seconds.
- 363a5a1: `ideogram-reframe` is retired: the provider stopped serving the model (every task failed upstream), so it leaves the model catalog, `IMAGE_I2I_PROVIDERS` / `MODELS_WITH_REFERENCE_IMAGE_SUPPORT` / `IDEOGRAM_PROVIDERS` / `SEED_SUPPORT` / `RENDERING_SPEED_SUPPORT`, and the prompt-wizard category descriptions. For an aspect-ratio change with AI fill use `nano-banana-edit` with the target `aspectRatio`.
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

- 946f71d: Marketplace template categories: `TEMPLATE_CATEGORIES` — the eight use cases a template is filed under (product-imagery, static-ads, user-generated-content, video-ads, brand-assets, automations, campaign-concepts, social-creatives) — with the previous values resolving to their new homes (`resolveTemplateCategory`, `normalizeTemplateCategory`).

### Patch Changes

- 40c4d3a: `buildCreditModelIdentifier` no longer emits an off-grid Flux 2 identifier. Flux 2 is the only family whose credit id interpolates `resolution` rather than matching it, and callers legitimately pass another model's value space — the multi-provider cost preview prices one node's data against every selected provider, and node data written straight into workflow JSON never ran the editor's provider-change fail-safe. A resolution such as `"2K"` used to build `flux-2-pro:2KMP:0ref`, which no pricing row carries. Any value off the megapixel grid now snaps to the model's default tier (the same `preferred` value `normalizeModelInput` uses, so the preview asks for exactly the id the route reserves), and an on-grid value is emitted in the grid's own spelling (`"2.0 MP"` → `:2MP:`). An absent resolution is unchanged.
- ae1a9e4: Add the separately priced Hebrew dubbing model to the model catalog.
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

- 4657aef: VEO 3.1 Quality no longer claims reference-to-video support.

  `MODEL_CATALOG["veo3"]` declared `features: [… "reference-image"]`, and
  `VIDEO_REF_LIMITS_BY_PROVIDER["veo3"]` gave it a 3-image cap. KIE serves
  reference-to-video on the Fast and Lite SKUs only, and says so in its own
  words on a rejected production job: _"Reference to video only supports the Veo
  Fast model and Veo Lite model."_ So every reference-carrying Quality run
  advertised a capability, sent `generationType: "REFERENCE_2_VIDEO"`, and came
  back 422 — after the credits were reserved.

  - **`@nodaro/shared`**: `veo3` drops the `reference-image` feature and its
    `VIDEO_REF_LIMITS_BY_PROVIDER` row (the drift guard binds the two 1:1, and
    the catalog is the single authority on _which_ models carry references).
    Everything derived from that flag follows on its own: `modelsWithFeature`,
    the `{image:N}` token gate, the server-side `connectedReferences` assembly,
    and `GVP_SUPPORTED_PROVIDERS` — so VEO 3.1 Quality also leaves the Generate
    Video Pro model list, whose stated bar is "takes a start still **and** can
    carry reference images". `veo3.1` (Fast) and `veo3_lite` (Lite) are
    unchanged and keep the 3-image cap.
  - **`@nodaro/prompts`**: the VEO prompt doctrine's "Frames & references"
    section now says reference ingredients are a Fast/Lite capability.

  Nothing else moves: Quality keeps every mode it actually has (t2v, i2v,
  first+last frame, native audio) at the same price.

- 834b7c5: Correct Z-Image's prompt-length cap to the 1000 characters its KIE schema states (it was listed as the 5000-char default, so a longer prompt was sent and refused upstream).

## 3.9.0

### Minor Changes

- a8e6d21: Suno V6 family (V6, V6 Wild, V6 Mini) — the new default generation.

  `SUNO_MODELS` is now V6-first: new exports `SUNO_ACTIVE_MODELS`
  (`V6` / `V6_WILD` / `V6_MINI`), `SUNO_LEGACY_MODELS` (the earlier
  generations, still offered and accepted everywhere), `DEFAULT_SUNO_MODEL`
  (`V6`), `SUNO_DURATION_MODELS`, `isLegacySunoModel`, `sunoModelHonoursDuration`
  and `SUNO_VERSION_CREDIT_KEYS`. Three catalog capability sheets — `suno-v6`,
  `suno-v6_wild`, `suno-v6_mini` — at 30 credits per generation, the same price
  as every earlier version.

  `duration` (custom mode) is honoured only by the V6 family; ask
  `sunoModelHonoursDuration(model)` rather than testing a version string.

  Every earlier version (`V5_5` and older) remains a first-class choice; only the
  default moves to V6.

  The built-in music presets (`@nodaro/prompts`) now default to Suno V6.

### Patch Changes

- 0114b68: Camera Motion picker: tested physical-geometry injections for 31 options.

  The `camera-motions` catalog's `promptHint` for 31 options is replaced with the
  studio-approved v2 injections — a description of what the camera physically
  does (travel and/or rotation, what stays constant, explicit parallax, the end
  state) instead of a cinematic label. Covered: orbit / arc / full orbit, pan and
  whip pan, tilt, zoom / crash zoom / match-cut zoom, the dolly speed ladder
  (creep / dolly / push / pull), breathing camera and push-pull, dolly zoom,
  truck, pedestal and crane. Injections are multi-sentence and end in a period.

  `joinHintFragments` (new export) joins hint fragments with a comma after a
  clause-style fragment and a space after one that already closes a sentence;
  `getParameterPromptHint`'s preText/postText wrap and the camera-motion
  start/end composer use it, so a sentence-style hint no longer produces `".,"`.
  Clause-style hints compose byte-identically.

  Terms and descriptions that contradicted the tested hints are aligned:
  `push-in` / `pull-out` are the fast end of the dolly ladder (term `fast
push-in` / `fast pull-out`), `orbit-left` / `orbit-right` are large partial
  orbits, `orbit-360`'s term no longer carries a degree count, and
  `match-cut-zoom` describes a two-shot match cut. `@nodaro/shared` locale
  sidecars for those five ids are updated in all 11 locales.

## 3.8.0

### Minor Changes

- 9d19c35: Add GPT Image 2.5 Flare and Sunburst (text-to-image and image-to-image).

  Four new model ids — `gpt-image-2-5-flare`, `gpt-image-2-5-flare-i2i`,
  `gpt-image-2-5-sunburst`, `gpt-image-2-5-sunburst-i2i` — with catalog capability
  sheets, pricing rows (15 / 25 / 40 credits at 1K / 2K / 4K), the t2i→i2i
  auto-route siblings, a 20000-char prompt ceiling and a 16-image reference cap.

  The image aspect-ratio vocabulary gains `27:16`, `16:27`, `9:8` and `8:9`, so
  `normalizeModelInput` now snaps to (rather than rejects) the widest GPT ratio
  set. Existing models are unaffected — the per-model gate is the catalog snap,
  not this vocabulary bound.

- 15c8b12: 3D Render Pro: one still per shot alongside the MP4.

  `Pro3DRenderJobOutput` gains an optional `shotStills` — `{ shotIndex, frame,
assetId, url }[]`, ordered by `shotIndex` — and `pro3DRenderShotStills(output)`
  is the tolerant reader every surface uses to get it in shot order.

  `shotIndex` is the 0-based position in the v2 composition's `shots` array and
  `frame` is that shot's own first frame in the composition's frame space, so a
  still can be lined up against the exported video without re-deriving shot
  boundaries. A v1 (single-shot) scene has exactly one still, index 0 at frame 0.

  The field is OPTIONAL and the reader schema is passthrough, so a result
  produced before shot stills existed still parses as a complete result; a
  consumer should read `output.shotStills ?? []`.

- 42d48e0: Scene3D: raise the dimension cap to 2560px and document the baked-rig boundary.

  `SCENE3D_LIMITS.maxDimensionPx` and `SCENE3D_V2_LIMITS.maxDimensionPx` go from 1920
  to **2560**, on both axes. The widening is additive — every previously valid plan
  stays valid — and it is backed by a measurement rather than a guess: on the
  `swangle` software path a production-representative render costs 65 ms/frame at
  1920×1080, 97 ms at 2560×1440 and 154 ms at the square 2560×2560 worst case. At
  the contract's 3600-frame ceiling that squares to ~9.2 minutes against the render
  worker's 25-minute budget, and peaks at 3.1 GB against a 32 GB container limit.

  2560 covers true 21:9 at 1097 and the DCI-adjacent widths that 1920 excluded.

  The module docstring now also states, next to the existing determinism rule, that
  camera and object RIGS — spline rails, follow-path and track-to constraints, and
  procedural noise — are deliberately absent from this contract. They are authored
  upstream and arrive baked (v1 as keyframes, v2 as one camera sample per frame).
  The format carries no constraint or noise vocabulary on purpose, because a rig
  evaluated in two different renderers cannot be guaranteed to agree frame for
  frame. The absence is a boundary, not an unfinished TODO.

- 36f8d20: Scene3D: price a render by its frame size.

  New `scene3d-render-pricing` module — `scene3DRenderTier`,
  `scene3DRenderTierCredits`, `renderVideoCreditId` and `pro3DRenderFrameUnit`,
  plus the `SCENE3D_RENDER_TIERS` vocabulary and its two constants.

  A render's work is per pixel per frame, and raising the frame cap from 1920 to
  2560 px made frames renderable that measure ~97 ms/frame (2560×1440) and
  ~154 ms/frame (2560×2560) against ~65 ms at 1920×1080. One flat price across
  that range is either an overcharge on the small frame everyone renders or a
  giveaway on the large one. So a `3d-scene` render now resolves to one of three
  tiers: **base** (longest side ≤ 1920 px, 1×), **large** (longer, up to 5.12
  megapixels, 1.5×) and **xlarge** (longer, above 5.12 megapixels, 2.5×) — the
  measured ratios rounded to halves, with the boundary at the midpoint of the two
  measured frames.

  Nothing gets more expensive: a frame whose longest side is at most 1920 px
  keeps the bare `render-video` identifier and its existing price, whatever its
  area, so every workflow that ran before the cap moved costs exactly what it
  did. The two new identifiers describe only frames that could not be rendered at
  all until it moved. Non-`3d-scene` renders are untouched.

  `pro3DRenderFrameUnit` names the per-frame unit a 3D Render Pro render stage
  reads, with the same tier suffix and the same base-keeps-its-spelling rule. The
  tier RATES are deployment configuration (`model_pricing` rows); this module
  carries only the shape of the price.

## 3.7.0

### Minor Changes

- ef73308: Export `OVERLAY_ANCHORS` / `OverlayAnchor` — the nine points an Image Overlay layer attaches to. One definition for the route's validation, the compositor, the canvas, the SDK and the CLI (it used to be spelled out separately in each).

## 3.6.0

### Minor Changes

- f7a157d: Add the clay-studio-v2 lighting preset for matching shadows in Scene3D v2 previews and exports. Existing lighting presets retain their appearance.

## 3.5.0

### Minor Changes

- 6cf8565: Allow Scene3D v2 anchors to bind to an owned GLB node using node-local coordinates. The shared reader validates ownership and resolves animated world positions while preserving existing entity-local anchors.
- 0fc9fee: Image Overlay layer kinds: the shared wire contract for text (bundled fonts, weight, size as % of the base, outline, background box), QR and shape layers (eleven flat shapes with one geometry shared by the editor and the server), plus image finishing effects (circle mask, feather, stroke, glow), and platform presets with safe areas and per-device zones (the YouTube banner's TV / desktop / all-devices viewports).

## 3.4.0

### Minor Changes

- a4b5102: Add immutable 3D input selectors for advanced scene generation and Pro prompt sources. Select existing GLBs by revision and artifact ID while the server resolves permissions and byte receipts. Basic generation refuses imported geometry instead of silently ignoring it.

## 3.3.0

### Minor Changes

- aace203: Expose the dependency capability and structured execution refusal for workflow nodes that require reviewed Studio inputs.

## 3.2.0

### Minor Changes

- ea23572: Add optional baked entity visibility to the Scene3D v2 wire contract. Omitted visibility preserves the existing visible default; manual visibility overlays take precedence.

## 3.1.0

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

## 3.0.0

### Major Changes

- 32493ee: Add the Scene3D v2 wire contract: a strict discriminated `Scene3DPlan = Scene3DPlanV1 | Scene3DPlanV2` keyed on `schemaVersion`, GLB-backed semantic entities with anchors and material-role bindings, opaque asset references with SHA-256 digests, explicit contiguous shots, a dense one-sample-per-frame camera sidecar with perspective-projection validation, deterministic overlays, provenance and a canonical revision content hash — plus admission and post-decode resource gates.

  V1 parsing is unchanged: same fields, same limits, same messages. `Scene3DPlan` is now the union, so a consumer that reads v1-specific fields must first narrow with `isScene3DPlanV1` / `isScene3DPlanV2`; `scene3DPlanSchema` remains a v1-only deprecated alias of `scene3DPlanV1Schema`.

## 2.27.0

### Minor Changes

- 2c1f0b2: Add the versioned Scene3D wire contract, deterministic edit operations, and typed SDK inputs/results for 3D scene generation, editing and composition rendering. Register scene authoring prompt fields for consistent canvas and workflow execution.

## 2.26.0

### Minor Changes

- c2a939e: Adds the transient-key list the public share read strips: `STUDIO_TRANSIENT_KEYS`, `STUDIO_SHOT_TRANSIENT_KEYS` and the pure `stripStudioTransientSettings`.

  The list has two readers — the public share read of a workflow, and the production writer's own bundle projection — and a second copy of it does not stay equal: it goes one key stale, and the stale side is the one that publishes. So it lives here, once.

## 2.25.0

### Minor Changes

- 04411f2: Remove the studio production wire and op types; the studio codec now lives in a private package.

  `studio-production-wire.ts` and `studio-production-ops.ts` typed the envelope and
  the write protocol of a route family that is no longer served from this repo.
  They shipped in 2.24.0 and nothing consumes them — the SDK never referenced
  either module, and no other client app's types were ever declared here.

## 2.24.0

### Minor Changes

- 15d2086: **@nodaro/shared**

  - LLM catalog gains `gemini-3.8-flash` (KIE `gemini-3-8-flash-openai` chat-completions + direct `gemini-3.8-flash`; economy tier; reasoning low|high on KIE, full minimal→high ladder in Advanced mode; enforced `response_format` json_schema; 16384 output cap — measured on the KIE lane rather than inherited from its 8192-capped 3.6/3.7 siblings). Image-only modality caps by decision: it stays out of the video-analysis picker until the 3.8-vs-3.7 analysis A/B concludes.
  - LLM catalog gains `gpt-6-astra` (KIE responses dialect on the OpenAI family path; premium tier; reasoning low|medium|high|xhigh, on by default with no reasoning param sent; enforced `text.format` json_schema; `temperature` silently ignored, so the registry does not offer it). Image-only inputs.
  - `gemini-3.7-flash` and `gpt-5.6-sol` descriptions lose their superlatives — those belong to the current top model of each family, and a stale one steers quality-critical work backwards in every picker.

- e846720: **@nodaro/shared** — the wire contract of `/v1/studio/productions`, as types.

  `StudioProductionView` is the one read shape every studio production route and
  every studio MCP tool returns: the production's identity and audience, its
  film look, cast, folders, cuts and bin, what is in flight, and its shots in
  timeline order. `detail: "summary"` carries counts and the active urls;
  `detail: "full"` adds every result with the context that regenerates it.
  `ResultKey` is how a result is ADDRESSED — its job id when it has one, its url
  otherwise, never a position, because two writers hold a production open by
  design and an index is stale the moment either inserts.

  The document's own sub-objects (`Cast`, `ScenePlan`, `LookSelectionMap`, …) are
  named JSON aliases rather than re-declared shapes: their definition lives in
  `@nodaro/studio-production` and re-declaring it here would be a second
  definition of the document, which is exactly the disagreement this contract
  exists to end.

  **@nodaro/studio-production** — `toProductionView` / `toProductionSummary`
  (a pure projection of `parseProduction`: no reconciling, no writes) and
  `resultKey` / `findResult`. A build-time pin holds the projection assignable to
  the shared contract, so the two cannot drift in silence.

### Patch Changes

- 055b122: **@nodaro/shared**

  - `VIDEO_ANALYSIS_BUCKET_CREDITS` and `VIDEO_AUDIT_BUCKET_CREDITS` regenerated for the analyser's 9_434-token system-prompt pin (cloud-plugins 0.221.7): 17 of 20 analysis rows and 6 of 8 audit rows tick up by 1–5 credits.

## 2.23.0

### Minor Changes

- 88a6e05: Two additive reference shapes for describing a subject the model has no picture of. `DescribedReference { name, description }` is a reference you can NAME and DESCRIBE but have no media for — an un-bound cast role, a character that exists only in the script; it carries no url, so it attaches nothing and claims no `@image_N` seat. `ConnectedReference.descriptionOverride` is the PER-USE identity description for a reference you DO have a picture for: it fills the assembled directive's description slot ahead of the entity's stored canonical description, while `description` keeps its own label semantics.

## 2.22.0

### Minor Changes

- 60eb55d: `videoProviderFoldsLoneEndFrame(provider)` — the models whose worker folds a lone last frame into the references (Seedance 2.x / MiniMax Hailuo 3 / Wan 3). Exported so a client can gate its own end-frame-only run the way `/v1/generate-video` does, instead of hand-mirroring the family list

## 2.21.1

### Patch Changes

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

- 1e0206c: `gpt-image-2-i2i` (the id a referenced gpt-image-2 request runs under) declares the same `safetyFilter` policy as `gpt-image-2`, so the one automatic retry and the nano-banana-pro fallback offer apply to reference-image requests — the case the policy exists for. A guard test now requires every `T2I_TO_I2I_VARIANT` pair to carry the same policy on both sides.

## 2.21.0

### Minor Changes

- 94d22ab: Three gaps a third-party consumer of the analysis contract ran into.

  `clipLookSchema` gains `styleId` — the Style catalog id the analyzer PICKED, beside the prose in `style` it corresponds to (`{ styleId: "pixar-3d", style: "3D stylized animation" }`). The analyzer has emitted it for months, but a `z.object` drops what it does not declare, so anything reading an analysis back through this schema lost the pick and fell back to re-interpreting a sentence. It is a free `string`, not an enum: the producer already validates against the catalog, and a second copy of the vocabulary here would drift — and would reject a catalog entry newer than the installed package, which is exactly the analysis a consumer most wants to read. `mergeClipLook` folds it like every other field.

  `AudioLayer` gains the `ambience` mode and a name-keyed `speaker`. Ambience and sfx are different layers of a real mix, recreated by different means — a continuous bed (room tone, distant traffic) versus a discrete hit (a door slam) — and folding them onto `sfx` handed anything recreating the mix a guess. `speaker` is the second way to say who is talking: the plain cast name, for a document that keys its cast by name rather than by a slot id of this analysis; `speakerSlot` is unchanged and a layer may carry both. `dropUnknownSpeakers` remains the SLOT channel's sanitizer — it now strips slot attribution from an `ambience` layer as it always did from `music`/`sfx`, and leaves the name alone, since a name has no id space to be unknown in. The mode vocabulary is exported as `VIDEO_ANALYSIS_AUDIO_MODES` so a consumer imports it instead of restating it.

  `VIDEO_AUDIO_CAPABILITY` finally declares the two Gemini Omni SKUs, `gemini-omni-video` and `gemini-omni-flash`, as `{ mode: "ambient", alwaysOn: true }`. They were unlisted, so `getVideoAudioCapability` reported them as silent while `MODEL_CATALOG` had described both as native audio since they landed — anything reading the map told authors those models make no sound. Settled from Google's own documentation: the model generates an audio track by default and the request schema carries no on/off lever (hence `alwaysOn`, no toggle field), while spoken dialogue is documented only for multi-turn extension via `previous_interaction_id`, a path our transport does not expose — so they are held to the same bar as the Wan 3.0 family and classified ambient rather than `native_speech`, with an upgrade reserved for a live probe. No dialogue routing changes: `videoModelCanSpeakDialogue` still answers `false` for both.

- bb58724: `MODEL_CATALOG` now carries `ltx-2.3-pro` and `ltx-2.3-fast` (modes, aspect ratios, resolutions, durations and the full pricing table). They were the last two `VIDEO_GEN_PROVIDERS` members outside the catalog, which meant `/v1/models`, MCP `list_models` and every catalog-driven normalizer skipped them and the frontend option menus were hand-spliced. A new totality test fails the build if another video provider is added without an entry.
- 14f930d: `ModelCatalogEntry` gains an optional `safetyFilter: { stochastic: true; fallback?: string }` flag for models whose provider safety filter is known to be non-deterministic — a benign prompt can trip it once and pass on an identical retry. `gpt-image-2` now declares it with `fallback: "nano-banana-pro"`.

  New `safetyRetryPolicy(modelId)` reads the flag and returns `{ maxAttempts: 2, fallback }` for a flagged model (fallback omitted unless it resolves to a real catalog entry) and `{ maxAttempts: 1 }` for everything else, including unknown ids. A catalog-wide guard test requires every declared `fallback` to point at an entry that actually covers the flagged model: it must produce an image, support every mode the flagged model supports, and accept a reference image.

- bb58724: `resolveTopazUpscale()` collapses the Topaz image-upscale node's two levers onto the one parameter KIE accepts (`upscale_factor` ∈ 1/2/4) and returns the credit tier that matches what is actually sent. The legacy `targetResolution` (2K/4K/8K) is accepted and mapped forward (8K → the 4x tier, with an adjustment; an invalid factor falls through to a legacy tier rather than freezing the default first). A valid `upscaleFactor` overriding a disagreeing stored `targetResolution` is disclosed via an informational adjustment rather than dropped silently. Consumers must pass the returned `creditTier` — not the raw request value — into `buildCreditModelIdentifier`.

  The `topaz-image-upscale` `MODEL_CATALOG` entry follows: it no longer declares `resolutions` (the 2K/4K/8K menu had no provider parameter behind it) and its `pricing[]` drops the `:8K` row, which nothing can reserve any more. The `:8K` price key stays in the platform's static/DB pricing so historical usage still resolves. `MODEL_RECOMMENDATIONS` stops advertising an 8K Topaz tier.

- 7810119: Add `classifyRefToken`, `unresolvedRefTokens` and `REF_TOKEN_NAMESPACE_PREFIXES`: the shared `{Label}` token classifier the execution engine uses to refuse dispatching a prompt that still carries an unresolvable reference.

  The namespace exclusion set widens from `image:` to `image:` / `video:` / `audio:` / `slot:` / `ref:` (matched case-insensitively, as the resolvers themselves match), so reference-handle (`{video:1}`, `{audio:1}`), id-addressed reference (`{ref:hero}`) and recast (`{slot:x}`) tokens are no longer classified as missing node refs. This also changes the editor: such tokens stop rendering as missing-reference warnings and stop suppressing auto-injection of a connected node.

  Runtime behaviour the backend engine builds on this classifier: a `{Label}` naming a node that EXISTS in the workflow but produced nothing now resolves to empty text (or to its `|| fallback`) instead of shipping the literal token to the provider. That includes a `{Label}` naming a node that is not connected to the consumer — it resolves to empty text rather than refusing or shipping the literal, so an unconnected reference produces no visible signal. Only a `{Label}` naming no node at all refuses.

- bb58724: `VIDEO_REF_VIDEO_DURATION_LIMITS` + `checkRefVideoDurations(provider, durationsSec)` — per-provider reference-video duration bounds, alongside the existing reference-COUNT caps in `VIDEO_REF_LIMITS_BY_PROVIDER`. Both video routes already ffprobe reference videos to price a run; the durations are now checked against the provider's limits so an out-of-bounds clip is a 400 before the job exists instead of a post-payment provider reject ("Each reference video must be between 2 and 30 seconds"). Data-driven like the reference-audio cap: only providers with a verified documented limit are listed, so an unknown provider is never false-rejected, and a failed probe (a non-finite or non-positive duration) is ignored rather than turned into a user-facing rejection. Two providers are declared: `seedance-2-5` (2–30s per clip, ≤30s total) and `minimax-h3` (2–15s per clip, ≤15s total — the bound behind "video duration 52838 ms, expected [2000, 15000] ms").
- bb58724: Two new video-lane helpers that make the tier we RESERVE the tier we SEND.

  `normalizeVideoRequestParams(modelId, { aspectRatio, resolution })` — the video
  lane's limited catalog snap. Unlike `normalizeModelInput` it never drops a lever
  (on the video lane `resolution` is a pricing input, and dropping it would
  under-reserve), it passes `Auto` / `adaptive` through for the provider adapter to
  resolve, and it snaps to the NEAREST supported option rather than the first — so
  the route, the orchestrator, the provider adapters and the MCP normalizer all
  give one answer. Case is canonicalised to the catalog's spelling, which the
  credit identifiers key on.

  `pricedVideoSelection({ provider, resolution, duration })` — what the credit
  identifier actually PRICES for a request: the resolution band it assumes when
  the request omits one (only where the platform declares that band as the
  provider's own default), and the seeded LTX duration tier it snaps onto. Callers
  carry those to the wire so a reservation can never be made at one resolution and
  rendered at another.

  Both are pure, so every credit-identifier site and the payload build can call
  them and cannot disagree.

  `ModelCatalogEntry.unlistedResolutionRendersAs` lets a model declare that it
  COLLAPSES an unrecognised resolution to a fixed default (MiniMax H3 → 2K, Wan
  3.0 → 720p) rather than honouring the nearest band. For those models the nearest
  band is wrong in the expensive direction — snapping a stale "720p" to H3's cheap
  768P would send a value the provider ignores and bill the cheap tier against a 2K
  render. A guard test pins each declaration to what the provider's own normalizer
  returns.

### Patch Changes

- 14f930d: `EXECUTION_DATA_KEYS` now includes `errorHint` — the structured safety-block
  detail a node carries alongside `errorMessage` on a failed run (editor-side
  `JobErrorHint`). Keeps it in the runtime/result key set: excluded from node
  presets, exempt from undo capture like every other execution-state field, but
  (unlike `TRANSIENT_RUNTIME_KEYS`) persisted across reload the same as
  `errorMessage`.

## 2.20.0

### Minor Changes

- 1e9e962: `stripDerivedAnalysisFields(json)` — a video analysis with its server-derived fields removed (top-level `warnings` / `variationFolds`; per-scene `visualResolved` / `slotRefs` / `oversized`; `refImageUrl` kept): the compact form an LLM is handed when the analysis is the brief. One strip list for the async structured-draft worker (`POST /v1/llm/structured/jobs` with `videoUrl`) and the Nodaro Studio job-id loader.
- 158b2e6: Organizations: usage reports (rollout-gated). `client.organizations.usage(orgId, query)` and `client.workspaces.usage(workspaceId, query)` return credits by workspace, member, model or day for an inclusive date range (`from`/`to`, IANA `tz`), with in-flight vs settled credits split out and the platform-absorbed overrun listed separately; `usageRows` pages the underlying runs; `usageCsv` returns the same report as CSV. The CLI gains `nodaro org usage` and `nodaro workspace usage` (`--csv`). `@nodaro/shared` adds the `UsageReport`, `UsageReportRow`, `UsageVarianceRow`, `UsageLogEntry`, `UsageQuery` wire types, the `USAGE_GROUP_BYS` list and the `audit_unavailable` error code.
- c6be4ac: `sunoCreditType(model, operation)`, `SUNO_VERSION_PRICED_OPERATIONS`, and `SUNO_SELECT_OPERATIONS` are now public. This is the single implementation of the Suno credit-key contract: `/v1/suno/generate|cover|extend` are priced by model version (`V5_5` → `suno-v5_5`, `V5` → `suno-v5`), and every other Suno operation charges a flat per-operation key regardless of version. `SUNO_SELECT_OPERATIONS` is the readonly tuple of the seven Suno operations that appear behind a select/dropdown UI (model pickers, node badges, the credit estimator), so those call sites can iterate or count the full set without redeclaring it and drifting from this one. Previously a private backend helper, `sunoCreditType` is exported because the editor's model dropdowns, node badges and workflow-credit estimator all have to quote the key the route actually charges — quoting a bare Suno version instead made every Suno model dropdown ask for an unpriced identifier and render no price at all.
- 4c5dedb: New `SUNO_HARD_CEILING` (30000) — the absolute Zod bound for Suno text fields on the `/v1/suno/*` routes. The per-version caps (`getMaxSunoPromptChars` / `getMaxSunoStyleChars`) still decide what reaches the provider; the routes clamp to them. Previously the routes bounded these fields at `SUNO_TEXT_MAX` (5000), so a programmatically-set prompt was hard-rejected with a 400 before the clamp could trim it. Deliberately separate from `PROMPT_HARD_CEILING`, which is an image/video budget with its own drift guard.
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

## 2.19.0

### Minor Changes

- d693fbe: Three new KIE video models in the catalog: **Wan 3.0** (`wan-3`), **Wan 3.0 Prime** (`wan-3-prime` — the high-speed variant, faster turnaround at a higher per-second price, not a higher-quality tier) and **Gemini Omni Flash** (`gemini-omni-flash` — the cheaper, faster sibling of `gemini-omni-video` on an identical request shape).

  `@nodaro/shared`:

  - Catalog entries for all three, each joining `IMAGE_TO_VIDEO_PROVIDERS` and `TEXT_TO_VIDEO_PROVIDERS` (one id per SKU serves both modes — no `VIDEO_MODE_ALIASES` twin, no `VIDEO_PROVIDERS_REQUIRING_IMAGE` gate). All three derive into `GVP_SUPPORTED_PROVIDERS`; Wan 3.0 also derives into `GVP_END_FRAME_PROVIDERS` via its `end-frame` feature, and none of them joins `GVP_EXTEND_PROVIDERS` (`video-reference` is deliberately not declared — the provider's `input + output ≤ 30 s` ceiling cannot be expressed in the engine's segment bounds).
  - Wan 3.0: 2–30 s in whole seconds, `480p` / `720p` / `1080p`, aspect `adaptive` (default) / `16:9` / `4:3` / `1:1` / `3:4` / `9:16` (no `21:9`), reference limits 10 images / 5 videos / 5 audio (each clip 1–15 s, ≤ 15 s combined per type). Its reference arrays are **mutually exclusive** with the first/last frame parameters on the provider's wire, so a wired start/last frame folds into the reference pool — appended after the caller's own images and bound in the prompt — exactly as on Seedance 2 and Hailuo 3; the pair is never sent together.
  - New exports: `WAN_3_PROVIDERS` / `isWan3Provider()` and `GEMINI_OMNI_PROVIDERS` / `isGeminiOmniProvider()` — exact-membership family predicates that replace the literal id comparisons deciding V2V routing, the reference quota, the mode swap and the resolution/aspect panels, so a new SKU inherits the behaviour instead of silently diverging. Plus `WAN_3_DEFAULT_RESOLUTION` and `normalizeWan3Resolution()`, the single place the provider's uppercase wire spelling is produced (everything internal stays lowercase).
  - New exports `uiAspectRatioFill` / `uiResolutionFill` / `uiDurationFill` — the catalog-derived UI defaults for the unified video nodes, previously private to the backend DAG payload builder. Wan 3.0 is the first provider whose declared default (720p, 5s) is not index 0 of its ascending catalog ladders, so the run strip, the config-panel fail-safe and the enqueued payload all read the one helper instead of `resolutions[0]` / `durations[0]` and cannot drift apart.
  - `VideoAudioCapability.field` widens to `"generateAudio" | "sound" | "audio"` and `applyVideoAudioToggle` gains the matching branch, so Wan 3.0's own boolean audio lever (ambient track, on by default) is written to the right key. Wan 3.0 is classified `ambient`, not `audio_driven`.
  - Credit identifiers: Wan 3.0 bills per second on a duration × resolution composite `<id>:<N>s:<resolution>`, and an omitted or unsupported resolution now collapses to the model's declared default tier rather than the first tier in the list, so the composite that is billed always matches the tier that renders. Gemini Omni Flash uses the sibling's shape — `gemini-omni-flash:<duration>`, `:4k:<duration>` and the flat `:vref` / `:4k:vref` video-edit rows — with an omitted duration falling back to the 8 s tier.

  `@nodaro/prompts`:

  - A new `WAN_3_DOCTRINE` entry, kept separate from the Wan 2.x doctrine on purpose: Wan 2.x teaches `Image 1` with a space, while Wan 3.0 binds references as `Image1` / `Video1` / `Audio1` without one. Content is provider-stated fact only (token format, the 10 / 5 / 5 caps and their duration windows, the wire-level frames-vs-references exclusivity, the 20,000-character prompt limit).
  - `GEMINI_OMNI_DOCTRINE` now covers both SKUs, and the Gemini Omni i2v input resolver reads its quota per provider instead of assuming the Pro id.

### Patch Changes

- e11c818: Close analyzer-reported picker-catalog gaps: add a Central Asia regional-aesthetic group (person), workwear-overalls / chapan / caftan outfits (styling), a held work-gloves prop, an early-color-photo (autochrome) style, and an open-air-market setting. Enable layered headwear (single-select → up to 2, e.g. a sun hat over a turban). Each new entry ships full label + description translations across all 11 non-English locale sidecars.

## 2.18.0

### Minor Changes

- 1c2c224: Sectioned prompt shape — the LOOK clauses leave the prompt body for a trailing `[style]` block, on both surfaces. An assembled prompt is now `<body>\n\n[style]:\n<film line>\n<scene line>`: the body carries the user's prose, the subject fold, the whole MOTION direction family and the structured fragment last; the section carries every look clause, film line first. Folded inline, a broad direction buried the shot — a dozen grade/lighting/era sentences in the same register as the action, with nothing telling the model which was which. The section says it structurally instead.

  `prompt-style-section.ts` owns the grammar and exports it whole, so a client preview renders the same bytes the server does: `STYLE_SECTION_HEADER` (exactly `[style]:`, lowercase, never indented — the video reference resolver collapses 2+ horizontal spaces unanchored), `partitionStyleClauses` / `styleSlotFor` / `asBodyClauses` for the body-vs-look split, `styleSectionFromClauses` and `renderStyleSection(direction, { surface, mode })` for the block, `composeSectionedPrompt` for the whole prompt, and `sectionedClauseCosts` for the shed budget. The film/scene grouping is a `styleGroup: "film"` column on `DIRECTION_FIELDS` (`cameraFormat`, `colorLook`, `style`, `era`, `cameraFormatId`, derived as `FILM_STYLE_KEYS`) — one definition, and the line order falls out of table order. `renderDirectionHintClauses` is `renderDirectionHints` with the row attached; the plain renderer is now its `.text` projection.

  The body/section boundary IS the registry's `family` column, the same column the video verbosity policy splits on: camera motion is part of the shot prose, not the look, so the whole motion family stays inline. Coupling the two is deliberate — a row cannot be shot prose for one and look for the other.

  ZERO look clauses (none selected, all shed, or all deduped away) emits no header and no extra newline, so the verbatim-and-untrimmed no-op is byte-identical: zero hints AND zero section returns the caller's prompt unchanged, `undefined` included, which is what the routes' `composed !== prompt` guard reads. When the section IS present the prompt is trimmed even if the body gained nothing, and a blank body drops the gap with it rather than opening on a newline.

  Shedding is unchanged in ORDER — one flat list, tail-first, look clauses before subject — but list position is no longer string position, so `keepableDirectionHints` takes an optional exact per-clause cost array. A flat "clause + separator" charge under-prices the clause that holds the 11-byte header and over-sheds past it; both composers now pass composed-length deltas, computed once and only on the overflow path.

  `buildImagePrompt`'s hybrid line-initial capitalizer stops at the header, which would otherwise rewrite it to `[Style]:` and capitalize every catalog clause under it.

  THE SECTION HAS NO TERMINATOR, so every assembler downstream of the composer is section-aware or its text reads as one more look clause. Scene content is SPLICED into the body ahead of the section — `insertBeforeStyleSection` (with `splitStyleSection` and `endsInsideStyleSection` alongside it) is what the hybrid image path, the video reference resolver and the legacy character-description wrapper now use for their trailing role phrases, element directives and descriptions. The splice is length-preserving, so the shed arithmetic is untouched, and the look tail stays last. The self-labeling control lines stay at the end instead and close the header's scope with a blank line: `Style:` / `Avoid:` on the image side, and `@nodaro/shared`'s `applyVideoNegativePrompt` on the video side, through its new `videoNegativeSuffix(negativePrompt, base?)` — omit `base` for the widest form, which is what a caller reserving room before the prompt exists (the backend's `effectiveVideoPromptCeiling`) must budget. A prompt with no section keeps its exact previous bytes on every one of those paths.

## 2.17.0

### Minor Changes

- 9193ea3: Animal prompt phrasing gets one owner: new `getAnimalPromptHint(id)` / `getAnimalTerm(id)` in `@nodaro/shared`, next to the `ANIMALS` catalog they read. "featuring a {label}, {description}" had two independent copies — the picker-catalog funnel's synthesized `promptHint` and `getParameterPromptHint`'s `animal` case — and both now call the getters instead of re-authoring the sentence. Output is byte-identical; the getters return `""` on an unknown, empty or absent id, exactly like every `get*PromptHint` in `@nodaro/prompts`.

  They live in `@nodaro/shared` rather than `@nodaro/prompts` because the incoming `subject` prompt channel needs a third caller, and a getter under `packages/prompts/src` that read the raw `ANIMALS` array would be a new offender against the catalog-funnel ratchet. `getAnimalTerm` therefore carries a local copy of `deriveTerm`'s mechanical label derivation (`@nodaro/prompts` depends on `@nodaro/shared`, never the reverse), pinned entry-by-entry against the original by a new parity test.

- 3979aa4: Workflow export/import now carries the `@`-chips' entities. `collectAssetIds` harvests the entity ids bound in `ConnectedReference` chips (`generatedResults[].references[]`, `beats[].references[]`, anywhere else a `references` array sits in node data — and in the workflow's freeform `settings`, where an app can keep its own index of the same work), not only the four entity-node `*DbId` fields — so a graph that binds its entities through chips alone exports its characters, objects, creatures and locations instead of none of them, and imports with every chip, in the graph and in `settings` alike, re-pointed at the rows created under the importer.

  `WorkflowImportReport` gains two optional fields: `assetIdMap` (bundled entity id → the row created for it, for chips a client holds outside the graph; present whenever the bundle carried `assets`, `{}` when nothing was created) and `assetsSkipped` (`{ kind, id, name, reason }[]` — entities storage quota left uncreated; the workflow still lands). A bundled entity's images are now copied into the importer's own storage even when they already sit on the same instance, because they are the exporter's bytes; the export's `portability.unreachableMedia` covers them too. The per-import copy cap applies per HALF — the graph's media and the bundled entities' each get the full budget, so neither can starve the other.

- a6bc7bd: Dubbing full surface: video in -> dubbed VIDEO out (+ the dubbed audio track), `sourceUrl` for public links ElevenLabs fetches itself, start/end dub windows, `numSpeakers` 0=auto, resolution/profanity/accent/watermark options, and per-minute pricing of the dubbed span (max 30 minutes). `voices.dub()` accepts the new source object and options; dubbing joins the shared dual-mode producer set.
- 7abf3ed: Creature and object `@-mention` grammar.

  `wired-creature` and `wired-object` references gain the same name-addressed
  mention grammar the named-image reference already had —
  `@<name-slug>:<index>[:<role>][~lock|~nolock]` — through a new
  `entity-mention-slug` surface: `entityMentionSlug`, `parseEntityMentionToken`,
  `findEntityMentionTokens`, `entityMentionSlugForRef`, `knownEntitySlugsFromRefs`
  and the `EntityMentionTokenInfo` type.

  The grammar itself — slug shape, parser, finder and both collision guards (the
  4-part trailing reject that stops a character token being mis-claimed, and the
  slash guard that stops a location bucket token being spliced as a truncated
  prefix) — is factored into one internal core shared with the named-image
  grammar, so those guards exist in exactly one place. Every existing
  image-mention export keeps its signature and behavior.

## 2.16.0

### Minor Changes

- a136e52: ElevenLabs v3 dialogue goes direct: the v3 TTS per-request cap rises to 5,000 characters (dialogue: 5,000 total across lines, at most 10 unique voices), the model catalog gains a dedicated `dialogue` mode, the SDK gains `voices.textToDialogue()` (multi-speaker script -> one audio file; any voice including clones, `[audio tags]`, seed + text normalization), and the CLI gains `nodaro voice dialogue --line "Voice: text"`.
- e40d384: feat(prompts,shared): named-image mentions — `@<name-slug>:<index>[:<role>]`

  A wired image (`wired-image` / `manual` reference) can now be addressed inline by
  the slug of its name — an upload node's label on the canvas, or the name a thin
  client puts on the reference — the same way characters and locations already are.
  `@town:3` renders the reference's binding at the position it was typed
  (`reference image C`); `@town:3:background` renders the role phrase
  (`the background from reference image C`). Model-facing rendering is unchanged:
  lettered bindings on the image path.

  - `@nodaro/shared` gains `imageMentionSlug`, `parseImageMentionToken`,
    `findImageMentionTokens`, `knownImageSlugsFromRefs`, `imageMentionSlugForRef`
    and the `ImageMentionTokenInfo` type. This is a DELIBERATE give-away to the public
    tier: the SDK and every thin client must share one grammar with the resolver,
    so the parser lives in `shared` while all prompt-assembly logic stays in
    `@nodaro/prompts`. Grammar is 2–3 segments (no variants, no buckets, no usage
    modes) plus the additive `~lock` / `~nolock` sentinel; a 4-part token is never
    claimed, so an unresolved character mention (`@kira:1:smile:face`) can never be
    mis-captured as a 3-part image mention with `:face` left dangling. The same
    guard covers the location grammar's `/` separator: `@lib:1:weather/rain` is
    never claimed as the truncated `@lib:1:weather`, while `@town:1/@barn:2` still
    resolves both. No new `ConnectedReference` field — the slug derives from
    `defaultName`, so nothing changes on the wire and the reference schema is
    untouched.
  - `toConnectedReference` gains `kind: "image"`, the SDK interface point for a
    thin client binding an uploaded image.
  - `buildImagePrompt` resolves image mentions as Phase-0 pass 3, after characters
    and locations. Pass order is precedence: a name shared with a character
    resolves as the character. Duplicate image slugs bind first-wins, matching
    `buildTileIdForUrl` — every unrenamed upload node shares its default label, so
    ties are the common case rather than an edge.
  - HYBRID only. Under the legacy reference format an `@name:N` token stays literal
    text and the reference attaches exactly as before, so
    `IMAGE_REFERENCE_FORMAT=legacy` reverts the feature entirely.

  No prompt text changed for any prompt that carries no `@<image-name>` mention:
  the Phase-0 arm is gated on TOKEN presence rather than slug presence, so an
  unmentioned graph never enters the mention path and its prompt and
  `referenceImageUrls` are byte-identical. Prompts that DO carry a mention
  intentionally re-seat that reference's letter — its URL moves from the trailing
  auto-attach block into the mention block, which re-letters everything after it.
  That is the point of the feature, not a regression.

  A capped-out reference degrades silently: `imageReferenceLimit(provider)`
  truncates `connectedReferences` before Phase 0, so a mention whose reference was
  capped out falls through as literal text — matching how a capped character
  mention behaves today.

## 2.15.0

### Minor Changes

- 1899a97: video-analysis: a scene may carry a free-text `transition` (the edit into the next scene in the analyser's own words, ≤ 120 chars); the closed `transitionOut` vocabulary becomes legacy — still parsed, never emitted again.

## 2.14.0

### Minor Changes

- 7ca2869: feat(video): `{ref:<id>}` / `{ref:<id>:<label>}` — address a video reference by its own id.

  A caller that passes `connectedReferences` to the video routes can now name a reference in the `prompt` by the `id` it gave that entry, and the platform substitutes the `@image_N` seat after it has numbered the references. Until now a client that wanted the binding inline had to compute `N` itself — a client-side mirror of the platform's numbering walk (flat refs → mentioned characters → unmentioned wired characters → the rest, bounded by the provider's image cap) that silently misbound pictures the moment the walk changed.

  - `resolveVideoReferenceCore` records each reference's seat as it numbers (`id → @image_N`) and resolves `{ref:<id>}` tokens against that map — before the `referenceOrder` reorder, so the binding follows the reference to its final seat. `{image:N}` / `{video:N}` / `{audio:N}` are unchanged: still resolved after the reorder, still keeping the author's literal `N`.
  - Ids are opaque and may contain `:` and `/`; they are matched by identity against the known ids, never parsed by character class. The optional `:<label>` uses the same label class as `{image:N:label}` and renders `the <label> from @image_N`.
  - A token never ships raw: an unknown id, a reference the walk skipped, one the provider cap dropped, or a provider without image-reference support degrades to the label, else the reference's display name, else nothing. New core input `refNamesById` lets a caller supply names for references it capped out before the walk; new exported `resolveRefIdTokens` is the standalone resolver.
  - `VideoExtraRef.id` (prompts) and `ExtraRefInput.id` (shared) carry the row id through to the slot map. Additive: extras without an id number exactly as before.
  - No output changes for prompts that carry no `{ref:` token.

### Patch Changes

- 9915a46: video-analysis / video-audit pricing regenerated for the transition vocabulary v2 doctrine (system-prompt pin 8_706 → 9_082, cloud-plugins 0.212.0): 15 of 20 analysis rows and 6 of 8 audit rows tick up by 1–5 credits, and this round the legacy `gemini-3-flash` family moves too; bare-id ceilings follow (`video-analysis` 2071 → 2076). Migration 357 writes the same numbers.

## 2.13.0

### Minor Changes

- 9963ec5: Prompt pre & post text: `promptPrefix` / `promptSuffix` node-data fields on every AI prompt node (`PromptAffixFields`, `applyPromptAffixes`, `nodeSupportsPromptAffixes`); `apps.run(slug, inputs, { inputOverrides })`; `nodaro apps run --override nodeId.field=value`.
- b08b3dc: video-analysis: transition vocabulary v2 — `VIDEO_ANALYSIS_TRANSITIONS` gains `zoom`, `slide`, `white-flash`, `digital-glitch`, `morph`, `match`, `jump` (twelve values); an ABSENT `transitionOut` now means nothing asserted (the video model decides) and `cut` is an explicit assertion, never a default.

### Patch Changes

- db47f72: fix(composition-effects): add a neutral `none` default and de-duplicate `3x3-grid-collage`.

  - The `composition-effects` picker defaulted to `bursting-through-frame`, a heavy 3D paper-tear, so every unconfigured node injected a dramatic subject transform the user never asked for. The catalog now leads with a neutral `none` entry (empty `promptHint`) and defaults to it — the same no-op-entry convention `transitions` and `character-fx` use for their `auto` default, which keeps the advertised `defaultValue` a real member of the option list every consumer enumerates. Changed in both `@nodaro/prompts` sources that carry it (`PICKER_CATALOGS` and `ALL_PICKER_WIRING`), and localized in all 11 locales (`@nodaro/shared`).
  - `3x3-grid-collage` existed under the same id in both `framing/composition` and `composition-effects`. It is removed from the composition-effects catalog (`@nodaro/prompts`) and all 11 i18n locales (`@nodaro/shared`); the `framing` entry stays as the canonical one.

- 68d0464: Factory presets whose text is a complete instruction (Reference Sheet boards, Character Reference Grid, Label Elements / Apply Named Edit, Face Privacy, Portrait Transformations, Stylized Subject & Edits, SwitchX operations, Restyle Looks) now ship it as `promptPrefix` / `promptSuffix` instead of `prompt`, so applying them keeps your prompt. `presetApplyClearKeys` (shared): a preset that ships prompt content clears stale pre/post text on apply.

## 2.12.2

### Patch Changes

- ded5ac2: video-analysis / video-audit pricing regenerated for the recast shot-craft Stage-1 doctrine (system-prompt pin 8_203 → 8_482): 21 of 28 analysis rows and 6 of 8 audit rows tick up by 1–4 credits; bare-id ceilings follow (`video-analysis` 2064 → 2068). Migration 355 writes the same numbers.
- 8802a1e: video-analysis / video-audit pricing regenerated for the recast shot-craft Stage 1.3 doctrine (system-prompt pin 8_482 → 8_706, cloud-plugins 0.209.0): 12 of 20 analysis rows and 6 of 8 audit rows tick up by 1–3 credits, and the legacy `gemini-3-flash` family is unchanged; bare-id ceilings follow (`video-analysis` 2068 → 2071). Migration 356 writes the same numbers.

## 2.12.1

### Patch Changes

- c089b33: fix(framing): drop the "holster visible" wardrobe clause from the `cowboy-shot` prompt hint (Shot Size must describe the frame only), and remove the `head-to-knees` entry — a duplicate crop of `medium-wide-shot` with no way for a user to tell them apart. `head-to-knees` is dropped from the framing catalog (`@nodaro/prompts`) and all 11 i18n locales (`@nodaro/shared`); `medium-wide-shot` stays as the canonical term.

## 2.12.0

### Minor Changes

- 47200ef: video-analysis: `onScreenTextKind` on scenes, clip-level `transitionIn`, and the `VIDEO_ANALYSIS_TEXT_KINDS` / `VIDEO_ANALYSIS_CLIP_TRANSITIONS_IN` vocabularies (keys only — no existing enum widened).

## 2.11.0

### Minor Changes

- 18766f4: Person-pack curation is now enforced in the app UI, not only in `/v1/catalogs`.

  `@nodaro/prompts`: `getRegisteredPeople()` — read directly by the picker-ui person grids — becomes the composed funnel, folding the same `CatalogPack` registry `composePickerCatalogs` folds (deny/replace/extend on `catalogId:"person"`, in registration order). A deny/replace pack now hides base person entries in the picker grids, not just in the catalogs projection. A guard test pins the grid's person id-set equal to the composed catalog's forever.

  `@nodaro/shared`: two generic, content-free registration slots that `@nodaro/prompts` populates at pack-registration time (shared never imports prompts):

  - `setRegisteredPersonPackFields([...])` so `getParameterValue(data, "person")` resolves a pack dimension in the `{PersonLabel}` field-mapping fallback.
  - `registerCatalogSidecars(catalog, sidecars)` / `resetCatalogSidecars()` so a pack's localized sidecars resolve through `resolveLabel`/`resolveDescription`/`entryMatchesQuery` in the app UI.

  All three are inert on mainline (empty registries = byte-identical behavior). No deployment-specific content enters either package.

- ca8594e: Catalog replacement/extend pack seam. `@nodaro/prompts` gains a vendored catalog-pack registry (`registerCatalogPack` with `replace`/`extend`/`deny` modes) composed at the picker-catalog root — `getRegisteredPickerCatalogs()` is the single funnel every enumerating consumer reads (funnel getters, `projectAllCatalogs`, completeness). The base `PICKER_CATALOGS` is frozen and never mutated in place; curation is additive-by-registration. Also adds pack sidecar-coverage reporting (`computePackSidecarCoverage`) and a single-dim promptHint fallback so pack-added ids resolve.

  `@nodaro/shared` gains exactly one thing: the tag-free `ProjectedCatalog` / `ProjectedCatalogOption` / `ProjectedCatalogDimension` wire shape for `GET /v1/catalogs`. No tags, no policy field — the deferred `CatalogPolicy` never crosses the Apache boundary.

- 5947e21: Add `ENTITY_NODE_KINDS` and the entity-node field vocabulary — `ENTITY_DB_ID_FIELD`, `ENTITY_NAME_FIELD`, `ENTITY_TABLE`, `ENTITY_BUCKET_FIELDS`, `ENTITY_SCALAR_FIELDS`, `ENTITY_KIND_SCALAR_FIELDS`, `entityScalarFields()` and `entityHydrationColumns()`.

  Which columns of a saved character / object / creature / location land on its canvas node, per kind. Four surfaces copy an entity row onto a node — the browser's load-time hydrator, its library picker, the server's run-time hydration, and the `@` mention picker — and they were four hand-written lists that drifted exactly as you would expect. This is the field NAMES only; merge behaviour stays with each caller, because a browser node and a server row disagree about nulls.

  Public because the run contract needs it: an entity node's shape is part of what a workflow JSON means, so anything authoring one through the API has to know which fields carry the entity's media.

- 1096ad2: Compact professional `term` on every picker-catalog entry.

  `@nodaro/prompts`: each catalog entry can now carry a short `term` beside its long `promptHint` — the two-to-four word phrase a professional would actually write in a prompt ("whip pan left", "hard cut", "medium close-up"). `label` stays what users see, `promptHint` is what models read in verbose hint mode, `term` is what they read in compact hint mode. New `term.ts` (`deriveTerm` / `isSuspiciousDerivedTerm` / `resolveTerm` / `TERM_MAX_CHARS`) plus a `get<Name>Term(id)` getter alongside every `get<Name>PromptHint(id)`, and roughly 1,370 explicit terms authored where the lowercased label is not the trade term. A guard test walks every registered catalog and fails for a suspicious label with no authored term, for a term over the length or word cap, and for two ids in one catalog that would inject the same fragment — so the convention is enforced rather than documented. `PickerOption.term` is always present and already resolved (`""` for a no-op "auto"/"none" entry that injects nothing) — including on options added by a catalog pack, which are resolved at composition so a pack built against an older `@nodaro/prompts` still injects in compact mode. Consumers render `label` and inject `term`, never deriving one from the other.

  Where a catalog's grammar carries its meaning, the term keeps that grammar rather than leaving a consumer to re-add it: Material terms read `"made of polished gold"` (not `"polished gold"`, which would only name a material present in the scene) and Held Prop terms keep the held-in-hand verb (`"cradling a cat"`). Mood terms name the subject's expression, matching the register of their hints.

  Selecting a register: `PickerHintMode` (`"full" | "compact"`) is exported from `term.ts`, the `build*Hints` family (`buildFramingHints`, `buildPersonHints`, `buildStylingHints`, `buildLightingHints`, …) takes an optional trailing `mode: PickerHintMode = "full"` so existing calls are unchanged, and `getParameterPromptHint` reads `data.hintMode` off the node — absent or unrecognized means `"full"`. A compact Camera Motion / Transition node propagates the mode into the pickers wired to its `startState` / `endState` handles; a wired picker that declares its own `hintMode` wins over what it inherits.

  Pack authors are NOT required to supply it: `registerCatalogPack` accepts term-less options/dimensions/catalogs (`PickerOptionInput` / `PickerDimensionInput` / `PickerCatalogInput`) and resolves `term` at composition, so an existing vendored pack keeps compiling.

  `@nodaro/shared`: `ProjectedCatalogOption` gains `term?: string` — the `GET /v1/catalogs` wire shape carries it at **both** detail levels, so a thin client rendering its own pickers gets the injectable term without a second `detail=full` fetch. The four object-entity catalogs (animals / vehicles / weapons / furniture) gain the same optional `term?` field, authored only where the label is a UI compound ("Airship / Dirigible" → `airship`, "Plasma Sword / Lightsaber" → `plasma sword`); everywhere else the label _is_ the professional term and `@nodaro/prompts` derives it the same way it derives every other catalog's (lowercased, parentheticals stripped).

  `@nodaro/sdk`: `PickerOption` and `ProjectedCatalogOption` mirror the new field, so `client.pickerCatalogs.get()` and `client.catalogs.list()` are typed for it at both detail levels.

  `@nodaro/cli`: `nodaro catalog` snapshots now record an entry's `term`, and `diff-upstream`'s three-way merge counts a term-only upstream edit as a real content change — previously an upstream entry whose only edit was its `term` never reached a vendored pack's merge plan. That behaviour change is what makes this a minor rather than a patch. `nodaro pickers get` also documents `term` on its default (compact) detail level.

### Patch Changes

- 83c38a7: `@nodaro/shared`: `VIDEO_PRODUCER_TYPES` gains `gif-to-video` so the new GIF→MP4 node's output is accepted as a video by every downstream consumer (canvas validators + backend asset-typing read this one set).

## 2.10.0

### Minor Changes

- 8c4110e: The language registry drops the `flag` emoji field. Flags are countries, languages are not: the mapping is many-to-many and politically loaded — Arabic is spoken across ~25 countries (which flag?), English carries the UK-vs-US problem, and pinning Hebrew to a national flag beside Arabic reads as a statement rather than a convenience. Flag emoji also render inconsistently across platforms and mean nothing to a screen reader.

  Each language is now identified by its endonym (native name) plus its English name — unambiguous, self-identifying (a Hebrew reader finds עברית without reading English), and neutral. `LanguageDefinition.flag` and the per-entry values are removed; the language switcher and editor locale picker no longer render a flag.

- 0134594: Organizations: a ninth preset setting, `policy_survives_suspension`.

  It answers whether an organization's content rules still bind its members
  while the organization is SUSPENDED. Default `false` in both kind presets,
  which is the existing behaviour — a stopped organization stops binding, and
  its members work independently until it resumes.

  An organization whose reason for restricting its members is contractual —
  work made here belongs to the institution — turns it on, because an unpaid
  invoice does not void a contract. Today it governs exactly one rule
  (`personal_space_enabled`); every other preset key governs behaviour inside a
  workspace, which a suspended organization grants no context for anyway.

- cdef4ed: Organizations reach the SDK.

  `@nodaro/shared` gains the RESPONSE half of the organization wire contract — `OrganizationView`, `OrgMemberView`, `WorkspaceView`, `WorkspaceMemberView`, `InvitationView`, `InvitationDelivery`, `InvitationPreview`, `JoinCodeView`, `OrgAuditEntry`, `OrgPage<T>`, and the `OrganizationSummary` / `WorkspaceSummary` / `MeOrganizations` shapes `GET /v1/me` carries. Contract only: no resolution logic, no access rules, no vocabulary.

  `@nodaro/sdk` gains `client.organizations` and `client.workspaces` covering organizations, members, workspaces, invitations, join codes and the audit log, plus `createClient({ workspaceId })` and `client.withWorkspace(id)` — which returns a NEW client rather than mutating a shared one, so two concurrent operations cannot race over which workspace they are in. `client.me()` is now typed to carry the organizations block, keeping its three states distinct: the fields absent (this instance has no organizations), present and empty (you belong to none), and `organizationsUnavailable` (the lookup failed — keep the selection you had).

  The workspace header decides SCOPE, never ACCESS: it selects which workspace a list reads from and where a create lands, and cannot widen access or move a charge.

- 62bb3dd: Add `SUNO_TRACK_SOURCE_TYPES` — the node types whose output carries Suno chaining ids (`sunoTrackId` / `sunoTaskId`), shared by the canvas resolver, the orchestrator resolver and the editor's "Inherited" hint.
- f14fa42: Add `workflow-copilot` to the `LlmFeature` union and its default model, so the in-app Workflow Copilot's turns resolve a model and a credit identifier the same way every other LLM feature does.

## 2.9.0

### Minor Changes

- c7fde04: Organizations wire contract: role / kind / status enums, settings request schemas, error codes.
- b49a7ff: Slideshow: `client.media.slideshow({ imageUrls, audioUrl?, imageDurations?, ... })` and `nodaro media slideshow` — 2–100 images + one optional audio track → MP4 via `POST /v1/slideshow`, locally rendered (FFmpeg), zero credits. Audio-anchored timing (equal split / pinned rows with disclosed proportional scaling); silent output without audio. Shared adds `PICKER_TO_COMBINE_TRANSITION` + `resolveSlideshowTransition` (transition-picker → xfade vocabulary mapping).
- 3488681: The surround fill-prompt builder moves out of this package. `SURROUND_DIRECTIONS`, the carried-fraction defaults, `isTiltDirection`, and `defaultCarriedFraction` are unchanged; `buildSurroundFillPrompt` is no longer exported (it was never part of the SDK surface).
- 9df6f33: Workflow bundles now carry a `portability` note when they reference media another instance cannot fetch (a private host's own storage), and `workflows.import()` returns an `importReport` describing which media was copied onto the importing instance, which was unreachable, and which was skipped.

### Patch Changes

- ff52285: Comment tidy-up in the featured-entity catalog and style presets.
- d964b4d: grok-2 reference-image support: attaching a reference auto-routes to the new `grok-2-i2i` chain (segment-map mints a task id from the reference URL, image-edit consumes it) — `T2I_TO_I2I_VARIANT`, `MODELS_WITH_REFERENCE_IMAGE_SUPPORT`, `REF_IMAGE_MAX_LIMITS` (single reference), and a `grok-2-i2i` catalog entry.
- d1ad395: Organizations wire contract: add the error codes the organization, workspace, membership, invitation and join-code endpoints return (`terms_required`, `not_org_member`, `already_a_member`, `owner_cannot_leave`, `has_active_workspaces`, `invitation_not_found`, `invitation_accepted`, `bulk_invite_cap_exceeded`).
- 4282945: Add the workspace request-header constant (`WORKSPACE_HEADER`, plus its lower-case form for server-side header lookups) to the organizations wire contract.
- 776e7f5: Comment tidy-up in credit constants and estimators.
- 6b8cfab: Suno's non-custom prompt cap is 3000, not 500. `getMaxSunoPromptChars(model, false)` returned 500 — six times under the provider's documented limit — and the suno route truncates rather than rejects, so a 950-character score brief reached Suno cut to exactly 500 characters mid-word, with nothing in the job record to show it.
- 823b629: Comment tidy-up in the video-analysis pricing table.

## 2.8.0

### Minor Changes

- 5fa889d: **@nodaro/shared**

  - LLM catalog gains `gemini-3.7-flash` (KIE `gemini-3-7-flash-openai` chat-completions + direct `gemini-3.7-flash`; economy tier; reasoning low|high on KIE, full ladder direct; 8192 output cap at the KIE-safe intersection). Not yet offered as a video-analysis picker tier — registered for internal model routing (the smart-family A/B lever).

- 6a06b17: Add the `grok-4.6` LLM (KIE responses dialect on the grok family path, vendor `xai`, standard tier, vision + structured output + reasoning efforts low–xhigh, live-verified 2026-08-18) and the vendor-grouping helpers every LLM model menu now renders from: `LLM_VENDOR_ORDER`, `LLM_VENDOR_LABELS`, `groupLlmModelsByVendor`, `orderedLlmModels`, plus the `LlmVendor`/`LlmModelGroup` types.

### Patch Changes

- db9274a: gemini-3.7-flash: explicit image-only modality caps. Video/audio are deliberately withheld (full caps would auto-enroll the model in `VIDEO_ANALYSIS_LLM_MODELS` and force a video-analysis tier/pricing decision that is deferred while the smart-family A/B routes it internally), so the Generate Text reference gate now reads a stated capability instead of the unknown-model fallback. Guarded by a registry test.

## 2.7.0

### Minor Changes

- 01a9716: **@nodaro/shared**

  - Video analysis scenes gain two optional CHRONICLE TIME fields (window and merged layers alike, both enum-validated and congruence-safe for the window decode grammar): `timeOfDay` (`dawn|day|dusk|night|ambiguous`) and `storyJump` (`continuous|same-day|another-day|years-later|unclear`) — the story clock as data, so continuity/variations/keyframes consumers can judge "same look or different" by narrative time first, location second. New exports `VIDEO_ANALYSIS_TIMES_OF_DAY`, `VIDEO_ANALYSIS_STORY_JUMPS`. Absent on every pre-2.6.0 analysis by design.
  - New `inferMusicVideo(analysis)` — deterministic, throw-proof music-video inference over an analysis' scenes (≥4 scenes, ≥80% carrying a music layer, at least one non-negated sung-vocal evidence). Shared because the recast server's `music.mode` derivation and the client's prep pricing + generate-time mode guard must agree byte-for-byte; callers use `flag === true || inferMusicVideo(analysis)`.

- 034ac61: **@nodaro/shared**

  - New Grok Imagine Image 2.0 model ids in `MODEL_CATALOG` and the provider enums: `grok-2` (t2i, in `IMAGE_GEN_PROVIDERS`), `grok-2-edit` and `grok-2-segment` (in `IMAGE_EDIT_PROVIDERS`). The edit and segment ops reference a prior grok-2 generation's KIE task id (the generation job's `kieTaskId` output) instead of an image URL; `grok-2-edit` optionally takes 1-based segment `maskIndexes` for region-targeted edits, and `grok-2-segment` is free.
  - New export `TASK_CHAINED_EDIT_PROVIDERS` — the set of edit providers that take a prior Grok task id instead of an image URL (`grok-upscale`, `grok-2-edit`, `grok-2-segment`); single source of truth for the route/worker/MCP taskId-vs-imageUrl branching.

  **@nodaro/prompts**

  - Prompt-wizard image capabilities gain a `grok-2` entry.

## 2.6.0

### Minor Changes

- 8221886: **@nodaro/shared**

  - `resolveEffectiveSourceType` now also remaps aggregate lane handles: a wire leaving `collect` / `group` on `out-image` / `out-video` / `out-audio` / `out-text` resolves to the plain producer of that lane's type (`upload-image` / `upload-video` / `upload-audio` / `list`), so lane pips connect to typed inputs exactly like the equivalent upload node. New export `AGGREGATE_LANE_SOURCE_TYPES`.
  - New `computeAggregateLanes(nodeId, wiredTypes, buckets, edges)` in the group-aggregation module — the lane set an aggregate node exposes (wired-input types ∪ bucket contents ∪ lanes referenced by outgoing edges).
  - Reduce strategy registry ("Choose Best"): labels/descriptions rewritten in plain language (`AI picks the best`, `Join into one text`, `First that has content`, `Count them`, `Most common answer`, `Merge JSON objects`); the `pick-best-llm` config schema gains optional `llmModel` (the judge model id from the LLM registry).
  - New `LlmFeature` `"pick-best-llm"` with an entry in `LLM_FEATURE_DEFAULTS`. Its credit identifiers tier by the judge model like every other LLM feature (`reduce:pick-best-llm[:economy|:premium]`).

  **@nodaro/sdk**

  - `client.reduce` docs: `pick-best-llm` accepts `strategyConfig.llmModel` (judge model; omitted = default; its tier sets the credit price).

- d36034c: **@nodaro/shared**

  - Seedance 2.5 (`seedance-2-5`) gains the **1080p** resolution tier (KIE "Seedance 2.5 now supports 1080P", probe-verified 2026-08-17 — 4k/2k/1440p are still rejected). `MODEL_CATALOG` `resolutions` is now `["480p", "720p", "1080p"]`, catalog pricing rows carry the 8s/30s 1080p anchors (2280/8550 no-ref, 1370 with-ref at 8s), and the `QUALITY_MAP` `high` rung maps to `1080p` (was `720p`). Everything derived from the catalog — credit identifier clamping, `/v1/nodes` `providerResolutions`, GVP/EVP tier clamps, resolution dropdowns — picks the new tier up automatically.

  **@nodaro/prompts**

  - Seedance 2.5 doctrine and wizard capability strings updated for the 1080p tier (routing advice now sends only 4K jobs to `seedance-2`).

### Patch Changes

- 3792fbb: **@nodaro/shared**

  - Reduce strategy registry: `ReduceStrategy` gains an optional `usesLlm` flag, set on `pick-best-llm` (the AI judge). Anything that treats "an LLM strategy" specially — such as a self-hosted install forwarding the judge to its nodaro.ai connection — reads this flag instead of matching on the strategy id, so a future LLM strategy is covered by declaring it.

## 2.5.0

### Minor Changes

- 5a48d4c: Add `flux-fill` (BFL FLUX Fill Pro via Replicate) to the image-to-image provider catalog and to `I2I_MASK_SUPPORT` — a second mask-capable inpainting provider alongside `ideogram-edit`. White = edit area, matching the painter / generate-mask polarity.

### Patch Changes

- 32664fe: Complete the `flux-fill` rollout: the provider is now actually listed in `IMAGE_I2I_PROVIDERS` (the paint-mask release declared it but the enum entry was missing, so route validation rejected the model and frontend type-check failed).

## 2.4.0

### Minor Changes

- bbea01b: New `effective-tier` module: `resolveStoredTier`, `resolveEffectiveTier` (a stored-free profile with net lifetime top-up credits derives the `payg` tier), `isPaygRetentionActive` + `PAYG_RETENTION_DAYS`. Pipeline tier maps gain `payg` keys.

## 2.3.0

### Minor Changes

- ee43530: Add `normalizeModelInput` / `normalizeNodeModelParams` — the correcting twin of the existing `validateModelInput`.

  Validation is the right answer when a caller is composing a single request and can retry, which is why the MCP verb tools use it. It is the wrong answer at a persistence or execution boundary: rejecting there turns a fixable parameter into a failed workflow run, and an aborted run takes every already-generated, already-billed sibling node down with it.

  `normalizeModelInput(modelId, input)` coerces `aspectRatio` / `resolution` / `quality` / `duration` into a combination the model actually accepts and reports every correction in an `adjustments` array so callers can disclose what changed instead of silently substituting. The rules mirror the editor's provider-change snap: a lever the model doesn't expose is dropped, an out-of-range value snaps to the model's default (`defaultResolutionFor`, also newly exported) or its first valid option, and model-specific cross-field constraints are applied last. Equivalent spellings of the same setting canonicalize rather than snap — Flux 2 stores a bare megapixel count (`"1"`) against the catalog's display form (`"1 MP"`), and treating that as invalid would move a correctly-configured node to a different pricing tier.

  `normalizeNodeModelParams(nodes)` applies the same rules across a React Flow graph, immutably: untouched nodes come back by reference so a delta/CAS save sees no spurious change. Multi-provider nodes are skipped deliberately — the valid set there is an intersection with no single defensible replacement.

  Both derive entirely from `MODEL_CATALOG`, so declaring `aspectRatios` / `resolutions` / `qualities` honestly on a new model entry is all that is needed for it to be covered. A catalog-wide invariant test pins that normalizer output always satisfies `validateModelInput`.

## 2.2.1

### Patch Changes

- 34b3b31: Rename the minimax-h3 display label from "Hailuo 3 (H3)" to "minimax-h3" (label-only; id unchanged).

## 2.2.0

### Minor Changes

- fae3b40: New `GVP_ANCHOR_CHOICES` + `resolveGvpAnchorWire` (with the `GvpAnchorChoice` / `GvpAnchorWireMode` types) — the Generate Video Pro keyframes anchor lever. Translates the node's product vocabulary (`auto` / `start-end` / `start-only` / `reference`) into the engine's chain mode (`upfront` / `progressive` / `none`), with `auto` and any unknown value resolving to `undefined` so the field stays off the wire and the engine default stays in charge. One resolver shared by every send path, so callers cannot disagree about which mode a run requested.
- 3a71fc5: GVP_SUPPORTED_PROVIDERS gains `minimax-h3` — the Generate Video Pro engine's first non-Seedance SKU (full transport analog: shared Seedance-2 input resolver, 9/3/3 reference caps, per-second 4–15s durations, native audio, fixed 2K output).
- 89ea2c0: Generate Video Pro provider selection is now DERIVED from catalog capability instead of a hand-kept list: `GVP_SUPPORTED_PROVIDERS` is every catalogued video model that does `i2v`, carries the `reference-image` feature, declares segment durations, and has a working dispatch path — 10 SKUs, up from 3.

  New exports:

  - `GVP_EXTEND_PROVIDERS` / `supportsExtendRender()` — the subset whose transport supports the `extend` render method (a continuation tail sent as a reference video), derived from a new `"video-reference"` catalog feature. Resolves to exactly the family the previous hardcoded gate admitted, so the swap is behaviour-neutral.
  - `GVP_END_FRAME_PROVIDERS` / `supportsEndAnchor()` — derived from the `"end-frame"` feature; the keyframes engine's end-anchor gate, replacing a provider-family name check that omitted `minimax-h3`.
  - `segmentDurationsFor()`, `minSegmentSecFor()`, `maxSegmentSecFor()`, `hasContiguousSegmentDurations()`, `maxSegmentsFor()` — catalog readers for per-provider segment bounds, replacing the hardcoded `{minSeg: 4, maxSeg: 15}` that was only ever correct for the Seedance 2 family.
  - `VIDEO_PROVIDERS_WITHOUT_DISPATCH` — catalogued, priced models with no working dispatch path (`kling-3-omni`). Capability alone is not sufficient to offer a model; this keeps a model that passes every capability check from being advertised when it would fail at the router.
  - `GVP_DEFAULT_PROVIDER` — the SKU stale selections snap back to.

  `MODEL_CATALOG` gains the `"video-reference"` feature on the Seedance 2 family and `minimax-h3`.

- e264214: A wired location reference now defaults to the role `location`, not `background`.

  `DEFAULT_LABEL_BY_SOURCE["wired-location"]` was `"background"`, which `roleToPhrase` renders as `"the background from reference image B"`. Image models read that phrasing as _paste this behind the subject_, so a character + location pair came back as a composite rather than a photograph — an indoor-lit subject over the location, with no shared light and no ground contact.

  Measured on gpt-image-2 (2K, 16:9, one character + one location, 4 draws per arm, only the role word varying): with `background` all four draws were cut-outs — no cast shadow at the subject's feet and the action the prompt asked for ignored. With `location` the subject rendered inside the scene, full-length, with ground contact, a cast shadow, and one sun lighting subject and location alike.

  `"location"` is added to `REFERENCE_ROLE_PRESETS["wired-location"]` (second, mirroring `wired-character`'s `ref-only`/`person` order). `"background"` remains a curated pick for the genuine backdrop case — it is simply no longer what every location silently gets.

  Existing references are unaffected: `resolveDefaultRole` prefers an explicitly stored role, so only new or defaulted references change. `normalizeRoleSlug` is data-driven from the preset list, so the new role needs no extra wiring.

- d086c0f: MiniMax Hailuo 3 (`minimax-h3`) gains KIE's new resolution lever: `768P | 2K` (default 2K) on all three endpoints (text/image/reference-to-video).

  `@nodaro/shared`: the catalog entry declares `resolutions: ["2K", "768P"]` (first entry = UI default; uppercase = the exact KIE wire enum) and its `VIDEO_VARIABLE_PRICING` axis becomes `duration+resolution`. New exports: `MINIMAX_H3_DEFAULT_RESOLUTION` and `normalizeMinimaxH3Resolution` — the single collapse rule shared by billing and provider forwarding (only a case-insensitive `768p` selects the cheaper tier; anything else renders AND bills as 2K, matching KIE's omitted-param behavior). `buildVideoCreditModelIdentifier` appends `:768p` for a verified 768P selection; bare duration composites stay the 2K rate, byte-identical to the pre-lever identifiers, so existing workflows and admin price overrides keep their ids. KIE rates: 36.5 cr/s @2K (unchanged), 22.5 cr/s @768P; reference-video input seconds bill at the selected tier's rate.

  `@nodaro/prompts`: doctrine tip and prompt-wizard capability lines updated from "fixed 2K" to the two-tier output.

- 7162e62: Add MiniMax Hailuo 3 (`minimax-h3`) — a Seedance-2-class multimodal video model.

  `@nodaro/shared`: `minimax-h3` joins the model catalog and every video provider registry (t2v + i2v arrays, reference limits 9 images / 3 videos / 3 audio, always-on `audio_driven` capability, adaptive default aspect, per-second duration tiers 4–15s, the reference-audio lip-sync surface, and the 7000-char prompt cap). New exports: `MINIMAX_H3_PROVIDERS`, `isMinimaxH3Provider`, and `PRICING_DEFAULT_DURATION_SEC` (prices a duration-less request at the model's own default duration — 6s for minimax-h3 — instead of the global 5s fallback, which `buildVideoCreditModelIdentifier` now consults). The model has a FIXED 2K output: no `resolutions` entry, and its credit identifier is duration-only (`minimax-h3:8s`) with no resolution or `-ref` dimension.

  `@nodaro/prompts`: new provider prompt doctrine for `minimax-h3` (modes, ordinal reference conventions, always-on audio, per-second pricing guidance) and prompt-wizard capability lines for text-to-video and image-to-video. The existing `resolveSeedance2Inputs` resolver is reused by the new provider unchanged — same caps, same frames-fold-into-references semantics.

- 49f1aa4: Add `seedance-2-5` (Seedance 2.5) as a video model alongside the Seedance 2.0 family — text-to-video, image-to-video, first+last frame, multimodal references, and the reference-audio lip-sync surface.

  It joins `SEEDANCE_2_PROVIDERS`, so it inherits the family's capability gating (adaptive aspect, the shared input resolver, per-second `resolution × video-ref` pricing) and derives into `GVP_SUPPORTED_PROVIDERS` / `GVP_EXTEND_PROVIDERS` / `GVP_END_FRAME_PROVIDERS` and the Edit Video Pro subset automatically.

  Where 2.5 differs from the 2.0 SKUs, the difference is carried by per-provider data rather than by branching on the family set:

  - **4–30s** in a single generation (2.0 caps at 15s), with one seeded price tier per second so no duration rounds up to a coarser rung.
  - **480p / 720p only** — no 1080p or 4K tier.
  - Reference caps of **30 images / 10 videos / 10 audio** (`SEEDANCE_2_5_REF_LIMITS`) vs the family's 9/3/3, and reference audio up to 30s per clip.
  - Prompt limit of 30000 chars, which raises `PROMPT_HARD_CEILING` from 20000 to 30000 so the route can't reject a prompt the model accepts.

  The resolution ceiling and duration ceiling were established by a live capability probe against KIE, not from the published schema: `1080p`/`4k`/`2k` are rejected identically to a nonsense value, and 31s+ is rejected, so ByteDance's native 4K and 180s ultra-long modes are not reachable through the KIE proxy.

  Two new mechanisms ship with it, both additive:

  - `PRICING_DEFAULT_RESOLUTION` — the resolution twin of `PRICING_DEFAULT_DURATION_SEC`. When a request omits `resolution`, the credit identifier now prices the model's real provider-side default instead of falling back to the cheapest tier. Only `seedance-2-5` is registered, so no existing model is repriced.
  - `FRAME_MODE_ADAPTIVE_ONLY_ASPECT` — models that accept only `adaptive` aspect once a start frame is wired. Seedance 2.5 hard-rejects any explicit ratio in frame mode (undocumented; probe-verified), so the payload builder coerces it. Lossless: with a start frame, `adaptive` is that frame's own aspect.

- 0cd2a29: Suno V5_5 custom duration + replace-section field additions.

  `@nodaro/prompts`: `AssembleSunoResult` gains an optional `duration` (seconds), passed through verbatim from `data.duration` — the provider client is the single send-gate (KIE honors it only when `customMode` is true and the model is `V5_5`), so the assembler stays a faithful field carrier for the FE run, the orchestrator, and the editor preview alike.

  `@nodaro/shared`: `NODE_MAPPABLE_FIELDS["suno-replace-section"]` gains `fullLyrics` (the complete post-edit lyric sheet the current KIE spec lists as required) and `negativeTags`, so both fields can be wired from upstream text producers.

- 5d66f2a: Add `video-audit` pricing for the new AI Audit node: `VIDEO_AUDIT_BUCKET_CREDITS` (both credit families — `video-audit` and `video-audit:auto`), the `buildVideoAuditCreditId` / `videoAuditCreditsForBucket` / `bucketSecondsFromAuditCreditId` helpers, and model-catalog rows (`AI Audit` / `AI Audit (with analysis run)`).
- 18d9cde: video-analysis bucket reprice — hybrid smart plan + measured judge/refine terms

  Every `VIDEO_ANALYSIS_BUCKET_CREDITS` row rises. `smart` is now a multi-roll plan that always refines its merged result (`selectionMode` no longer applies to it), and every multi-roll tier now carries its own explicit judge/refine terms instead of an implicit share of a single-pass budget. The economy tiers rise too (`fast` 33 -> 185 credits @180s).

- c19c3ad: Video-analysis mixed family reprice: `mixed`/`mixed-fast` now run the cross-scene continuity review (previously smart-only) and the bucket table rises a flat +40 credits per bucket (268/289/724/1169 @60/180/360/600s).

### Patch Changes

- 270545c: `isOversizedScene` no longer flags a scene that sits exactly on the 8s cap.

  Scene length is derived by subtracting two decimal timecodes, which does not land on the cap exactly — a real job produced a `12.67 → 20.67` scene whose computed length is `8.000000000000002`, so an in-spec scene was marked `oversized: true` and carried that defect marker into every downstream consumer (the merge layer sets it at `pipeline/merge.ts`, and the recast planner reads it).

  The comparison now allows a 1µs tolerance. That is orders of magnitude below any boundary precision the analyzer can resolve, so it cannot mask a genuinely oversized scene — the smallest real overshoot is still ~10000x larger than the tolerance.

## 2.1.1

### Patch Changes

- bff87d1: Correct the advertised Flux 2 Klein and Pro default-resolution prices in the model catalog.

  The catalog listed the bare `flux-2-klein` / `flux-2-pro` identifiers at prices that disagreed with the per-megapixel grid entries for the very same resolution sitting on the adjacent line — the bare default said one thing, `flux-2-klein:1MP:0ref` said another. The grid values are the ones that bill, and the seeded pricing rows agree with them, so the bare defaults were the outlier: they were rounded up at the old coarse credit scale and then carried along by the x10 re-denomination, which amplified the rounding error.

  Both now read the same value as their own grid entry, so the catalog no longer advertises a price no request can produce.

## 2.1.0

### Minor Changes

- 301eb50: Video-analysis pricing schedule re-derived. The `smart` tier's video sampling was re-based after a measurement campaign found equal analysis quality with more consistent casting at a much lower sampling cost — its per-bucket prices drop 27–47%. The remaining tiers move +3–6% from a re-measurement of fixed analysis overhead. Scene results now always carry a camera `angle`.

## 2.0.3

### Patch Changes

- b30ff85: Re-denominate the credit tables the ×10 migration missed

  `SCRAPER_CREDIT_COSTS` was left at the old credit base — every scraper SKU published a tenth of the real price. Values now come from `model_pricing`, and a backend guard (`shared-credit-table-sync.test.ts`) pins them equal to `STATIC_CREDIT_COSTS` so "must stay in sync" is a mechanism rather than a comment.

  `TIER_MAX_PIPELINE_COST_CREDITS` was likewise left behind. Because those caps are a share of the tier's grant and the grants moved ×10, the caps had silently tightened tenfold — a basic-tier pipeline would abort at 300 credits out of a 4,500-credit grant. The guard now pins the ratio, not the number.

- ca3ed3b: Stop restating credit prices in `MODEL_RECOMMENDATIONS` notes

  Two recommendation notes quoted a price ("Z-Image is the cheapest at 1 credit", "1 credit, no prompt needed") that the generated table directly beneath them already gives — so they were a second copy, and they rotted: both still said 1 credit after the values became 2 and 3. The notes now name the ranking, not the number.

## 2.0.2

### Patch Changes

- ffc89fe: Re-derive the video-analysis SENTINEL credit rows (`mixed:*`, `smart:*`)

  The credit re-denomination re-derived the 12 per-model buckets from the pricing formula but left the 8 sentinel buckets as a mechanical ×10, on the reasoning that sentinels sit outside the plugin's cross-check loop. Being outside the loop makes a row unguarded, not exempt — the same formula computes the sentinels, and a formula that rounds up to a whole credit does not commute with scaling.

  These rows were over-charging by 0.1%–5.8%:

  | id           | was  | now  |
  | ------------ | ---- | ---- |
  | `mixed:60s`  | 110  | 104  |
  | `mixed:180s` | 150  | 142  |
  | `mixed:360s` | 380  | 372  |
  | `mixed:600s` | 630  | 621  |
  | `smart:60s`  | 460  | 454  |
  | `smart:180s` | 980  | 975  |
  | `smart:360s` | 2110 | 2105 |
  | `smart:600s` | 3500 | 3496 |

  The bare `video-analysis` id (the unknown-model/unknown-duration ceiling) follows the table max: 3500 → 3496. `MODEL_CATALOG` and the published docs table are updated to match, and the plugin's cross-check now spans sentinels as well as models so this class of drift fails CI instead of shipping.

## 2.0.1

### Patch Changes

- 71c2984: fix: `VIDEO_ANALYSIS_BUCKET_CREDITS` re-derived at the current credit base rather than scaled.

  The generating formula ceils USD into credits, so a finer base rounds less — the 60s `gemini-3-flash` bucket is 23, where a mechanical ×10 of the previous 3 would have given 30. Every formula-covered bucket moves the same way. Values now come from the generator itself, which a CI cross-check pins.

## 2.0.0

### Major Changes

- fec478a: **BREAKING: `CREDIT_BASE_USD` changes from `0.02` to `0.002`.**

  One credit is now worth a tenth of its previous dollar value, so every credit quantity in the platform is ten times larger for the same dollar value. Balances, grants and historical records were migrated ×10 in the same release; nothing changed in what anything costs in dollars.

  Anything that converts between credits and USD — or that hardcodes an assumption about a credit's worth — must be re-checked. Use `usdToCredits()` / `creditsToUsd()` rather than dividing by the constant yourself; they carry a rounding guard and will keep working across any future change.

  The motivation was rounding: at the old credit size, `ceil()` charged a 1-credit minimum even for very small work items. The finer unit makes small jobs round much closer to their computed cost.

### Minor Changes

- c6487c9: feat: `usdToCredits(usd)` / `creditsToUsd(credits)` — the single place credit⇄USD arithmetic is written, derived from the existing `CREDIT_BASE_USD`.

  Additive only; `CREDIT_BASE_USD` itself is unchanged at `$0.02`, so no consumer behaviour moves. Both helpers carry a milli-credit intermediate rounding guard: a bare `Math.ceil(usd / base)` over-charges a full credit whenever IEEE-754 division lands just above an integer (`0.14 / 0.02 = 7.000000000000001`).

  Prefer these over dividing by the constant yourself — the conversion then stays correct and defined in one place.

## 1.24.1

### Patch Changes

- 393016e: Video analysis: the `smart` tier now runs a continuity review over the finished shot list

  Every analyzer pass reads one window and describes each shot in isolation, which it does well. Nothing in the pipeline has ever compared shot 4 with shot 11 — so a shot list could be locally correct and globally impossible. That is the failure class behind the reports of characters stepping onto an airless surface without helmets and wearing them in the next shot, props appearing from nowhere, a character asleep then awake then asleep, and dialogue attributed to whichever character was named most recently.

  `smart` now adds one reasoning pass over the finished list that emits targeted corrections — scene, field, new value, reason — rather than rewriting it. Corrections are constrained: only descriptive fields can change (never timings, never the scene count), a speaker reassignment must name a character that scene already references, and a rewritten shot description must keep every character reference it had. Every correction, applied or refused, is recorded in the result's `warnings`, so the output is never silently different from what the analyzer produced.

  It also consumes the cast-reference refusals added alongside it: when the vision pass looked at a character's own shots and saw somebody who does not match their description, the review is told so.

  `smart` rises by 4 credits per duration bucket (**46 / 98 / 211 / 350**). **No other tier changes.** The pass costs the same regardless of tier or video length, and on the economy tiers that flat cost exceeds the entire analysis it would check — charging for it there would have more than doubled them and defeated the reason they exist. It belongs on the tier chosen when the shot list will drive regeneration, where an impossible shot becomes an expensive wrong render rather than a note in a transcript.

  Failure posture is enrichment: any failure leaves the analysis exactly as the analyzer produced it.

## 1.24.0

### Minor Changes

- 320ea3c: Video analysis: a frame-sampling-rate lever, and cast diagnostics that reach the caller

  **Sampling rate is now expressible.** A video content block carries an optional
  `fps`, forwarded into the direct Google lane's per-part video metadata. Gemini
  samples at 1 frame per second by default and this is the only way to ask for
  more. Validated against Google's documented `(0, 24]` range before the clip is
  uploaded, rather than after. The proxied lane cannot represent a sampling rate at
  all, so it now throws on such a block instead of quietly analysing at the default
  — a silent downgrade there is indistinguishable from success.

  The rate stays at 1 for analysis, deliberately. Measured across three runs per
  rate on a reference clip: raising it produced more scenes but read fine on-screen
  detail _worse_, garbling the name tags on two characters' uniforms at 3 fps and
  swapping the two characters outright at 6 fps, where every run at 1 fps agreed.
  Scene count going up while scene accuracy went down is why the lever ships as a
  documented knob rather than a raised default. Source resolution and bitrate turn
  out not to affect the token bill at all — a 13× pixel-count range produced
  identical counts — so downscaling before analysis is worth doing for upload
  latency, never for cost.

  **Cast reference refusals are no longer discarded.** `EntitySlot` gains
  `refRejectedReason`, present only when the analyzer's vision pass actively
  refused every candidate reference frame. The case that matters reads like "the
  shots bound to this slot show someone else — cast as X, but on screen: Y": the
  analyzer telling you a character's description and their own footage disagree.
  That finding previously existed only inside a worker log line, indistinguishable
  from five benign reasons a slot has no reference, even though it is the strongest
  available signal that a character has been misidentified — and a wrong identity
  propagates into every regenerated shot.

  **Analysis results can carry diagnostics.** `VideoAnalysisResult` gains an
  optional `warnings` array. There was previously no channel for these at all: the
  merge layer has always produced warnings and the cast pass has always had
  findings, and all of them died in worker logs the caller cannot see. A run that
  dropped a duplicated line, folded a cast look, or concluded a character is not
  who their description names looked identical to a clean one.

  All three fields are additive and optional; existing producers and consumers are
  unaffected.

- 320ea3c: Video analysis: new `smart` tier, and the existing tiers get much cheaper

  The analysis tiers now split across two serving transports, which turns a single
  quality/price compromise into an actual choice.

  **The existing tiers move to the cheaper transport and the cheaper model
  generation.** That transport bills 3–4× less per token and additionally performs no
  deep reasoning, so its passes emit roughly a quarter of the output tokens — the two
  together drop these tiers by 10–18×. They are also less accurate, which is the
  trade being made deliberately: several cheap passes with a grader picking between
  them, rather than one expensive good one. Because roughly a third of calls on that
  transport come back unusable, the multi-pass structure is what makes them reliable
  rather than an extravagance.

  **`smart` is new** — a single pass on the native transport with reasoning and frame
  sampling turned all the way up. It is the only tier whose accuracy was measured
  against a hand-counted edit list, and the only one that does not depend on voting
  to be usable. On a reference clip with 18 real shots it reported 16–17 scenes with
  **every** scene start landing on a real cut, with no boundary list supplied, and
  identified the cast by appearance in every run. Validated across three clips
  totalling 138 seconds, two of them at roughly one cut per second.

  | tier                   | ≤60s | ≤180s | ≤360s | ≤600s |
  | ---------------------- | ---- | ----- | ----- | ----- |
  | `fast`                 | 3    | 4     | 9     | 14    |
  | `pro`                  | 9    | 12    | 30    | 49    |
  | `mixed` / `mixed-fast` | 11   | 15    | 38    | 63    |
  | `smart`                | 42   | 94    | 207   | 346   |

  **The measured shot-boundary detector is no longer used by any tier.** It was
  over-reporting by 60% on real footage — 29 shots against a hand-counted 18 —
  because it read periodic motion as edits: the clip is two figures bounding across a
  surface at about one stride per 0.8 s and every footfall registered as a cut. Its
  boundaries had a spacing coefficient of variation of 0.06 against 0.85 for the real
  edits, a metronome rather than an edit list. That was not cosmetic: told 29 shots
  existed when 18 did, a pass exhausted its whole output budget describing shots that
  are not there, returned unparseable output, and cost roughly four times normal
  before retrying. Removing it is a quality fix for every tier.

  **Cast identity now comes from appearance, never from on-screen text.** Reading
  name badges off uniforms was the source of a field defect where a character shipped
  under a misread name. Across ten configurations exactly one read both badges
  correctly; describing the same people by appearance was correct in all ten.

  Also: `EntitySlot.refRejectedReason` and `VideoAnalysisResult.warnings` are new and
  optional. The vision pass that picks a cast reference frame can refuse every
  candidate because the people on screen do not match the casting description — the
  strongest available signal that a character has been misidentified, which
  previously existed only inside a worker log.

## 1.23.0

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

- 56d91a3: Reprice video-analysis. New per-bucket credits (≤60s · ≤180s · ≤360s · ≤600s):

  - `gemini-3-flash` — 21·24·68·112
  - `gemini-3.6-flash` (`fast`) — 54·63·175·291
  - `gemini-3.1-pro` (`pro`) — 84·96·269·448
  - `mixed` / `mixed-fast` — 137·158·443·739

## 1.22.0

### Minor Changes

- 8c2bb72: LLM model registry can now declare a direct Google Gemini serving lane.

  `LlmModelDef` gains two optional fields, so which upstream serves a Gemini
  model is registry data rather than a decision baked into the client:

  - `directGeminiModel` — the model's id on Google's own API. Stated, never
    derived: Google carries `-preview` suffixes on unreleased models, so the id
    routinely differs from both `id` and `kieSlugOrModel` (`gemini-3.1-pro` →
    `gemini-3.1-pro-preview`).
  - `preferDirect` — try the direct lane first, with KIE as the fallback. Absent
    (while `directGeminiModel` is set) means KIE first and direct only on
    failure. Mutually exclusive with `preferKie`.

  Lane choice is a cost decision, not just a routing one: the two lanes bill the
  same model at materially different unit rates. `gemini-3.1-pro` is declared
  direct-first (premium tier, lowest call volume); `gemini-3-flash` and
  `gemini-3.6-flash` stay KIE-first with direct as a reliability backstop,
  because `gemini-3.6-flash` backs five feature defaults plus the
  video-analysis fast tier and so carries the highest volume.

  `getLlmModel` also resolves a model by its direct Google id, so cost and usage
  reconciliation can look models up by whichever id appeared on the wire.

  Both fields are optional and unset on every non-Google model, so existing
  consumers are unaffected.

- 96b3c84: Video-analysis captures camera angle, time manipulation, on-screen text, and the clip-level look.

  Four gaps in the scene contract, all of them things a recreation needs and could
  not read:

  - **`angle`** (per scene, optional enum) — the camera VIEWPOINT axis, which
    nothing carried. Vertical placement and roll (`eye-level`, `low`, `high`,
    `overhead`, `worms-eye`, `dutch`) plus the relational viewpoints
    (`over-the-shoulder`, `pov`, `profile`, `from-behind`). Two failures it fixes:
    a true angle had nowhere to live and was improvised into the MOVEMENT field
    (`"camera": "low angle static"` shipped on a real job, hiding the angle from
    anything reading `camera`); and the relational viewpoints were conventions
    inside the `shotType` SIZE list, competing for one slot, so an
    over-the-shoulder _medium_ had to discard one of the two. Now both are
    statable: `shotType: "Medium"` + `angle: "over-the-shoulder"`. A closed enum
    precisely because improvisation is the failure being fixed; absent means
    eye-level. `VIDEO_ANALYSIS_FACELESS_ANGLES` marks the viewpoints where no face
    is visible, which auto-cast reads before choosing an identity reference.

  - **`speed`** (per scene, optional enum) — `slow-motion` / `ramp-in` /
    `ramp-out` / `timelapse` / `freeze` / `reverse`. Previously unrepresentable
    anywhere, so a recreation rendered every shot at normal speed regardless of what
    the footage did. There is deliberately no `normal` member: absence is normal, so
    the field costs nothing on the majority of shots.

  - **`onScreenText`** (per scene, optional) — titles, captions, lower-thirds and
    subtitles burned into the picture, verbatim. Doctrine already asked for these
    inside `visual` prose, but a recreation needs to know discretely whether to
    render text, and `translateOnScreenTextToEnglish` had no structured field to
    land in.

  - **`look`** (clip-level, optional) — `style`, `grade`, `format`, `lens`,
    `lighting`, `genre`, `influence`. These belong to the whole piece, and as prose-per-scene a 40-scene
    analysis re-decided the grade forty independent times with nothing holding the
    answers consistent. Stated once, applied everywhere — the drift problem entity
    slots already solve for people. A sibling of `meta` rather than a member,
    because `meta` is measured fact and this is the model's reading of the
    photography. `mergeClipLook` folds each window's reading field-by-field.

    `look.influence` closes the one gap an audit against the product's own Look /
    Camera pickers turned up: everything else there already had a home (setting →
    location slots, color-look → grade, lens/camera-format → lens/format,
    camera-motion → camera, transition → transitionOut, mood → mandated in
    `visual`), but the Photographer / Artist picker — whose catalog ships
    `in the style of …` prompt hints — had no analysis counterpart. It is the
    highest-leverage field of the set, since a couple of words carry an aesthetic
    that would take a paragraph of grade and lighting prose to approximate.

    `look.style` is the rendering MEDIUM — live-action / anime / claymation / 3D /
    oil painting. The Style picker's own catalog defines this axis and states its
    independence from lighting, colour-look, atmosphere and lens, and it is the
    most consequential field of the object: two shots with identical grade, lens,
    lighting and framing look nothing alike when one is live action and the other
    a painting, and no correct grade rescues a recreation rendered in the wrong
    medium. It was the last clip-level axis with no home.

  - **`effects`** (per scene, optional enum array) — `blur`, `pixelate`, `glitch`,
    `grain`, `vignette`, `flash`, `distortion`, `double-exposure`. An array because
    a shot can be grainy AND vignetted. Scoped deliberately to things done to the
    IMAGE and NOT to compositing that asserts what is in the shot
    (picture-in-picture, split screen): a real job invented
    `{slot:creator} overlay talking to camera` across nine scenes for a man who is
    never seen, so a field for "there is an inset of a person here" would hand that
    fabrication a legitimate home. An effect is verifiable in the pixels; a claim
    about who is inset is not.

  - **`transitionOut` gains `dissolve`.** A cross-fade between two images and a fade
    through black look nothing alike, and collapsing both onto `fade` made a
    recreation render the wrong edit. Additive — every previously valid value still
    validates.

  All of these are optional and additive: an older producer still validates, and a
  consumer that ignores them is unaffected. Credit prices are unchanged.

- 8583134: Video-analysis credit schedule re-derived for the direct provider lane.

  The node is now pinned to the model provider's own API with no fallback, which
  is what lets it send real media rather than a link. Its credit schedule is
  re-derived for that lane with the same structural formula.

  Per-bucket credits (≤60s · ≤180s · ≤360s · ≤600s):

  - `fast` — 5·6·15·25 → 14·19·49·81
  - `pro` — 6·8·20·33 → 21·27·72·120
  - `mixed` / `mixed-fast` — 10·13·35·57 → 34·46·120·200

  Consumers read this table for cost previews and credit reservation, so
  displayed and charged costs both rise. On cloud the charged price comes from
  the `model_pricing` table, which migration 276 updates to match.

  Also adds a guard test cross-checking the model catalog's hand-copied pricing
  rows against this table — they could previously drift silently, and the catalog
  is what a user sees before running anything.

## 1.21.0

### Minor Changes

- 09edb96: Video-analysis speech layers can name the on-screen speaker.

  `AudioLayer` gains an optional `speakerSlot` — the `slotId` of the character
  saying the words. `voice` already carried a casting note ("male, proud
  triumphant shouting") but nothing said whose voice it was, so a recreation had to
  guess. Usually one person speaks per scene and the guess is right, which is
  exactly why the scenes with two speakers across one cut failed silently.

  Additive and optional: consumers that ignore it are unaffected, and it is absent
  whenever the analyzer cannot attribute a line — including two cases where it is
  deliberately never set. An unseen narrator is never a slot (a slot is something
  you see), so its casting stays in `voice`; a visible one-off speaker has no slot
  to reference.

  Two sanitizers ship with it, mirroring the existing binding pair:
  `rewriteSpeakerSlots` follows attribution through cross-window slot unification
  (the counterpart to `rewriteSceneBindings`), and `dropUnknownSpeakers` strips
  attribution naming a slot that no longer exists or riding a `music`/`sfx` layer
  (the counterpart to `dropUnknownBindings`). Attribution deliberately does NOT
  count as a slot reference for the orphan sweep — a slot reachable only as a
  speaker is a voice with no body, the phantom-narrator defect that sweep exists to
  kill.

## 1.20.0

### Minor Changes

- 1576569: Video-analysis credit schedule now reflects the real best-of-N roll plan.

  `VIDEO_ANALYSIS_BUCKET_CREDITS` was generated from a formula that modelled ONE
  provider call per window, while the engine has run several independent passes per
  window for many releases and kept the best. Every pass beyond the first was
  therefore missing from the published prices, and the `mixed` rows had no formula
  behind them at all. The generator now prices the same roll plan the engine
  dispatches, so the table is derived end-to-end and a plan change moves the price
  with it.

  Per-bucket credits (≤60s · ≤180s · ≤360s · ≤600s):

  - `gemini-3-flash` — 1·1·2·3 → 2·3·6·9
  - `gemini-3.6-flash` — 2·2·5·9 → 5·6·15·25
  - `gemini-3.1-pro` — 2·3·7·11 → 6·8·20·33
  - `mixed` / `mixed-fast` — 3·4·9·14 → 10·13·35·57

  No pricing constants changed; the difference is compute that was always being
  spent. Consumers read this table for cost previews and credit reservation, so
  displayed and charged costs both rise accordingly.

## 1.19.0

### Minor Changes

- 9e92137: New `smart-cut-windows` module: `clampSmartCutWindow()` plus the `SMART_CUT_WINDOW_MIN` / `_MAX` / `_DEFAULT` bounds for generate-video-pro's best-pair search windows. The canvas Run path and the workflow orchestrator are two independent senders into the same engine route, so both narrow the node's `smartCutFramesPrev` / `smartCutFramesNext` through this one function — a stale or hand-edited node value degrades to a legal request instead of failing a multi-segment run at finalize time, and the two paths cannot drift apart.
- 4938964: LLM registry: new `thinkingDefaultOn` capability flag on `LlmModelDef`, set on `claude-opus-5`. It marks a model that reasons even when NO `thinking` parameter is sent, so its reasoning tokens share the `max_tokens` budget on **every** call rather than only effort-bearing ones (Claude Opus 5 flipped this vendor default; Opus 4.8/4.7 and Sonnet 5 still mean "no thinking" when the param is omitted). Consumers floor their output cap on the flag instead of on the requested effort level, which is what keeps Effort=Auto calls from truncating. Also: `claude-opus-4.7`'s description no longer claims "Highest quality, complex tasks" — that superlative rendered in every model picker and steered quality-critical work to the oldest of three Opus entries.

## 1.18.0

### Minor Changes

- 66630ab: LLM registry: add **Claude Opus 5** (`claude-opus-5`, KIE messages endpoint, premium tier, full reasoning ladder `low`–`max`, temperature-less, preferKie with direct-Anthropic fallback). It joins every registry-derived surface automatically (model pickers, route Zod enums, `STRUCTURED_VISION_MODELS`, modality caps). Behind-the-scenes older-Opus defaults move to it: `LLM_FEATURE_DEFAULTS["describe-to-picker"]` is now `claude-opus-5` (was `claude-opus-4.7`), and `PIPELINE_PINNABLE_SCRIPT_LLMS` gains `claude-opus-5` as a pinnable film-pipeline script model.

## 1.17.0

### Minor Changes

- d75e8dd: Add optional `videoName` to `NodaroLoadVideoPayload` — display/file name for the primary clip in the FreeCut `NODARO_LOAD_VIDEO` load payload (e.g. "Shot 1.mp4"). Absent keeps the current URL-derived naming, so existing senders are unaffected. Lets Studio's whole-production "Edit in FreeCut" name the primary clip the same way `additionalFiles` entries already carry names for clips 2..N.

### Patch Changes

- 7b7101a: Default the qa-check feature to Gemini 3.6 Flash (`LLM_FEATURE_DEFAULTS["qa-check"]`), replacing Claude Sonnet 4.6. Explicit `llmModel` selections are unaffected; the default now bills the economy tier id `qa-check:economy` (still 1 credit).

## 1.16.0

### Minor Changes

- ee8061e: LLM registry: add **Gemini 3.6 Flash** (`gemini-3.6-flash`, KIE OpenAI-compat endpoint `gemini-3-6-flash-openai`, economy tier, image+video+audio, `low`/`high` reasoning levels) and **Claude Fable 5** (`claude-fable-5`, KIE messages endpoint, premium tier, full reasoning ladder, temperature-less). Feature defaults for `llm-chat`, `prompt-helper`, `generate-script`, and `translate` move to `gemini-3.6-flash`. Video-analysis `fast` tier is now backed by `gemini-3.6-flash` (bucket credits 2/2/5/9); `gemini-3-flash` becomes an explicit legacy model (`VIDEO_ANALYSIS_LEGACY_MODELS`, new export) so stored raw-model configs keep resolving and pricing unchanged.

## 1.15.0

### Minor Changes

- 936b9d4: video-analysis: `variationFolds` on `videoAnalysisResultSchema` — the analyzer's cap-fold record (`{slotId, variationId, label}[]`, optional). Folds were already persisted on the raw analysis (outside the schema); adding the field makes them survive strip-mode parses, so validated views (the recast client's blueprint) can render the "folded into default look" note the cast-variations spec (§6) requires as the user's pre-pay defense.

## 1.14.0

### Minor Changes

- 606997d: New `GVP_SUPPORTED_PROVIDERS` + `isGvpSupportedProvider` — the Generate/Edit Video Pro support subset (`seedance-2`, `seedance-2-fast`). Deliberately distinct from the `SEEDANCE_2_PROVIDERS` capability family (mini keeps its capability gating everywhere else); the pro nodes' selection UIs, node definitions, and generated skill docs all derive from this list.
- 0dedf9b: video-analysis: per-slot appearance variations + scene bindings (cast-variations spec stage 1) — `slotVariationSchema` (non-default looks only, reserved `"default"` rejected, `refImageUrl` carried from day one), `entitySlotSchema.variations` capped at `VIDEO_ANALYSIS_MAX_VARIATIONS`, `windowSceneBase.slotVariations` (out-of-band scene→look bindings inherited by both the window layer and `analyzedSceneSchema`), the closed variation slug vocabulary (`VIDEO_ANALYSIS_VARIATION_SLUGS`), and the merge-side binding helpers `rewriteSceneBindings` / `dropUnknownBindings`.
- 774a2d1: Video-analysis entity slots gain an optional `refImageUrl` — a hosted reference frame from the analyzed footage where the entity is clearly visible. Producers may omit it; consumers use it as an identity reference when recreating the video.

### Patch Changes

- 2f32c1b: Add `publish-social` to `SOCIAL_POST_NODE_TYPES` — the unified Publish-to-Social node's type, so shared-set-driven routing (carousel accumulation, caption, refMap gate) covers it in both the frontend DAG executor and the backend orchestrator.

## 1.13.1

### Patch Changes

- c7d3d25: Seven new styling catalog items closing out the first `/admin/picker-gaps` report batch: `outfit-sundress` (halter sundress / patterned maxi), `outfit-soccer-jersey` (national-team jersey with crest), `outfit-pharaoh` (ancient-Egyptian regalia — usekh collar, pectoral, shendyt kilt), `headwear-nemes` (striped pharaonic nemes with uraeus), `face-paint-flag` (national flag on cheeks, sports-fan), and `state-halter-neck` / `state-plunging-neck` (wardrobe-state neckline coverage). `@nodaro/shared` carries the matching label+description translations for all 11 locales. Items only — analyzer legends, prompt hints, and picker UIs derive from the catalog with no structural change.

## 1.13.0

### Minor Changes

- 02cc802: `getParameterPromptHint` gains a `style-guide` case (returns the node's `text`), so `{Style Guide}` refs resolve at execution time and prompt-handle wires inject the style text instead of leaving literal `{Style Guide}` in the outgoing prompt. New `HINT_EXEMPT_PARAMETER_TYPES` export in `@nodaro/shared` — the canonical set of parameter types that intentionally produce no prompt hint (`motion`, `scene-count`, `duration`, `aspect-ratio`); consumers that treat parameter nodes as text producers (e.g. `{Label}` auto-fill sets) should derive from `PARAMETER_NODE_TYPES` minus this set.

### Patch Changes

- dca72ad: `getLlmModel` now resolves dash-form model aliases (e.g. `claude-sonnet-4-6`) to their canonical dot-form ids (`claude-sonnet-4.6`), and accepts provider slugs as historical aliases. Fixes runtime `Unknown LLM model` for callers holding dash-form ids from wire contracts (`PIPELINE_PINNABLE_SCRIPT_LLMS`, persisted pipeline configs, plugin model pins).

## 1.12.0

### Minor Changes

- bc58993: Video-analysis mixed tiers: `VIDEO_ANALYSIS_MIXED_TIERS` (`mixed`, `mixed-fast` — advanced multi-engine analysis tiers), 4-tier `VIDEO_ANALYSIS_TIER_ORDER` + widened `VideoAnalysisTier` union (model-backed keys now `VideoAnalysisModelTier`), `isVideoAnalysisMixedTier`, sentinel-aware `resolveVideoAnalysisModel`, `videoAnalysisCreditSegment` (both mixed tiers price under one `video-analysis:mixed:*` family), mixed pricing ladder rows in `VIDEO_ANALYSIS_BUCKET_CREDITS` (3/4/9/14), and a `Video Analysis (Mixed)` model-catalog entry.

### Patch Changes

- 366e9ae: Video-analysis tier label wording: `Mixed` / `Mixed (consistent)`; catalog description and doc-comment cleanups for the mixed analysis tiers.

## 1.11.0

### Minor Changes

- 9993861: Kling native dialogue: `VIDEO_AUDIO_CAPABILITY` upgrades `kling` (2.6) and `kling-3.0` from `ambient` to `native_speech` (probe-verified on the KIE path: scripted quoted dialogue is spoken verbatim with lip sync behind the `sound` toggle) and adds a `kling-3-omni` entry (`native_speech`, `generateAudio` lever). New optional `VideoAudioCapability.defaultOn` flag mirrors each model's own audio default; `buildVideoCreditModelIdentifier` now falls back to it when `sound` is omitted, so intent-less kling-3.0 requests bill the `:audio` tier their generation actually produces (pass `sound: false` for the silent tier). `@nodaro/prompts` gains a Kling 2.6/3.0/Omni audio-prompting doctrine (dialogue labeling, voice/tone control, Audio block, element refs, limits).

## 1.10.0

### Minor Changes

- 1686b80: New `LLM_TEXT_INPUT_MAX` (100,000) — the input ceiling for LLM text-generation nodes (Generate Text / llm-chat, AI Writer, Generate Script). Their `systemPrompt` / `userInput` / `prompt` fields were capped at a flat 10,000 chars, which falsely blocked pasting a long document to summarize or rewrite; LLM contexts are far larger (Claude 200K / GPT 128K+ / Gemini 1M tokens), so the routes now accept up to 100K input chars (output stays bounded by each route's `maxTokens`).
- f23dd98: New `structuredOutputMode: "responses-json-schema"` — KIE's `codex/v1/responses` endpoint natively enforces `text.format` JSON schemas (live-verified 2026-07-14, text and vision inputs). Applied to `gpt-5.4`, `gpt-5.5`, and the GPT-5.6 family (`gpt-5.6-luna` / `gpt-5.6-terra` / `gpt-5.6-sol`), which therefore now appear in `STRUCTURED_VISION_MODELS` (guaranteed-structured vision models, e.g. the describe-to-picker model gate).
- c971db1: Video-analysis robustness: quality tiers + layered audio.

  - **Quality tiers** — new `VIDEO_ANALYSIS_TIERS` (`fast`/`pro`), `resolveVideoAnalysisModel`, `VIDEO_ANALYSIS_TIER_LABELS/ORDER`, and `DEFAULT_VIDEO_ANALYSIS_*` (default `pro`). Users select a tier; the underlying model is never surfaced. `resolveVideoAnalysisModel` accepts a tier or a raw model id (back-compat) and falls back to the default.
  - **Layered audio (breaking shape change to `WindowAnalysis`/`VideoAnalysisResult`)** — a scene's `audio` is now an ARRAY of concurrent layers (`AudioLayer[]`) instead of a single `{mode,content,voice}` object, so simultaneous music + speech + sfx are all captured; an empty array means silence and the `silence` mode is removed. All in-repo consumers are updated; external consumers of `VideoAnalysisResult.audio` must read it as an array.

### Patch Changes

- 44cc24d: Seedance 2 continuation references are now 2 seconds — KIE rejects r2v reference videos shorter than 1.8s for the seedance-2 family ("video duration … must be greater than or equal to 1.8 … in r2v"), which made every 1-second continuation tail fail deterministically.

  - New exports: `SEEDANCE_2_CONTINUATION_REF_SEC` (2 — the reference length every Seedance-2 chaining feature cuts and bills) and `SEEDANCE_2_R2V_MIN_REF_VIDEO_SEC` (1.8 — the verified provider floor).
  - `SEEDANCE_2_EXTEND_STITCH.referenceTailSeconds` is now `SEEDANCE_2_CONTINUATION_REF_SEC` (was 1).

## 1.9.0

### Minor Changes

- 774aa2d: Add reasoning-effort control and 6 new KIE LLM models (gpt-5.6-luna/terra/sol, gpt-5.5, claude-sonnet-5, claude-opus-4.8) end-to-end.

  - `@nodaro/shared`: new `LLM_REASONING_EFFORTS` (`none`/`low`/`medium`/`high`/`xhigh`/`max`) + `LlmReasoningEffort` type, `EFFORT_TIER_BUMP` set, and `effectiveReasoningEffort()` helper (clamps a requested effort down to the highest level the target model actually supports). `LLM_MODELS` gains 6 new entries plus per-model `reasoningEfforts`, `supportsTemperature`, and `preferKie` capability fields. `buildLlmCreditIdentifier()` / `resolveLlmCreditId()` take an optional `reasoningEffort` third argument — `xhigh`/`max` (after clamping) bill one credit tier up (economy→standard, standard→premium, premium stays premium); `high` is the Claude-family server default and never bumps.
  - `@nodaro/sdk`: prompt-helper wizard resources' `CommonInput` gains an optional `reasoningEffort` field, forwarded automatically by the existing request-builder spread.
  - `@nodaro/cli`: `nodaro prompt` wizard subcommands gain a `--reasoning-effort <level>` flag (model-dependent; accepts `none|low|medium|high|xhigh|max`).

  `grok-4.5` was evaluated but deferred — its KIE chat endpoint is not yet live, so no registry entry, rate row, or docs were added for it in this release.

## 1.8.0

### Minor Changes

- 39bdbd7: Add `edit-video-pro` to `VIDEO_PRODUCER_TYPES` — the new replace-span node outputs video, so canvas validators and backend asset-typing accept its output anywhere a video is accepted.
- da6af59: `SEEDANCE_2_EXTEND_STITCH` gains `referenceTailSeconds` (1) — the extend-video worker now passes only the source's last second as the `@video_1` reference (with the source's last frame as the i2v first-frame anchor), and the existing `trimTailFrames`/`trimHeadFrames` are documented as the smart-cut fallback trims.

## 1.7.0

### Minor Changes

- aac8660: HappyHorse 1.1: the `happyhorse` / `happyhorse-i2v` / `happyhorse-ref2v` ids now target KIE's `happyhorse-1-1/*` endpoints (1.0 was delisted; identical parameter surface, so existing workflows keep working). Catalog gains the model's full 9-ratio aspect set (adds `4:5`, `5:4`, `21:9`, `9:21` for T2V/Ref2V) and per-second pricing tiers (`<id>:<N>s:<720p|1080p>`, N = 3–15) in `DURATION_PRICED_PROVIDERS` / `VIDEO_DURATION_TIERS` / `RESOLUTION_DURATION_PRICING`. Prompt-wizard capability blurbs updated accordingly.

## 1.6.0

### Minor Changes

- 4e9f1b2: Add `boards` to `CHARACTER_ATTACH_COLUMNS` (worker auto-attach of identity boards), the `CHARACTER_PICKER_DISPLAY_ORDER` display constant + `characterBucketDisplayRank` / `sortCharacterEntriesForDisplay` helpers (boards-first picker menus), and an optional display-only `bucket` field on `ConnectedReference`.
- 254e7ef: Add a **ref-only** reference role that injects only the bare reference pointer — `reference image A` on image nodes, `@image_1` / `@video_1` / `@audio_1` on video nodes — with no `the {label} from …` phrase.

  - `roleToPhrase("ref-only", binding)` returns the bare binding; `ref-only` is now the first curated preset for `wired-character` / `wired-location`.
  - Plain image / video / audio references now **default** to ref-only (`DEFAULT_LABEL_BY_SOURCE` manual/wired-image → empty label). Character / location / object / animal asset defaults are unchanged.
  - Video/audio label-less body tokens resolve to the bare `@kind_N` (was `the subject in @kind_N`).

- 7ea3412: Variant + Role Separation for mention tokens: a non-mode 4th segment now parses as a per-mention **role** coexisting with the variant — `@kira:1:walking:clothes` attaches the walking image and injects "the clothes from …" (image and video resolvers; `@lib:1:weather/rain:lighting` for locations). Any role works, curated, custom, or `ref-only`. Every pre-existing token shape parses byte-identically; `CharacterMentionTokenInfo` gains an optional `role` field (mirroring the location parser's).
- da90853: Migrate to zod 4 (4.4.x). No API changes — schema exports and their parse
  behavior are unchanged. `@nodaro/shared` now declares `zod: ^4.4.0`;
  `@nodaro/prompts`'s bundled zod moves 3.25 → 4.4 and its schema-builder
  types use zod-4 generics (`z.ZodType<Output, Input>`).

### Patch Changes

- 269d1b6: Fix reference chips when an entity node feeds one generate node via both its identity handle and its plain `image` handle. New `sourceRefKey()` scopes an entity's image-handle ref to `${nodeId}::image` so the identity ref and the plain-image ref no longer collide on the node-id-keyed assembly maps (which previously dropped one non-deterministically — a literal `@name:N` token + lost character, or the image missing from the picker).

## 1.5.0

### Minor Changes

- 910fd2d: Relocate provider-rate derivation internals out of the published package (they now live server-side). Wire enums, ids, and credit-price tables are unchanged; if you imported the removed derivation helpers, fetch display costs from the API instead.

## 1.4.1

### Patch Changes

- 8661d4a: Registry restore after the license-split wipe: all pre-split packages were removed from npm (their Apache grants covered prompt craft that now lives in FSL-licensed `@nodaro/prompts`). npm permanently burns unpublished version numbers, so every package takes a patch bump. No code changes.

## 1.4.0

### Minor Changes

- cd33c25: License split: creative/prompt modules (person + picker catalogs with hints, identity-lock, entity prompt builders, brand presets, prompt/reference assembly) moved from Apache-licensed `@nodaro/shared` into the new **`@nodaro/prompts`** package (FSL-1.1-Apache-2.0 — free for any non-competing use, Apache after two years per version). `@nodaro/shared` keeps the structural public contract (types, wire enums, model catalog, new `entity-asset-types` vocabulary, hint-graph types). `@nodaro/sdk` now depends on `@nodaro/prompts` and keeps its full API — `buildPersonHints`, `buildPersonSeedPrompt`, and the `PEOPLE` catalog re-exports are unchanged for consumers. Shipped as minors while the packages have no external consumers (registry copies of prior versions are being replaced).

## 1.3.0

### Minor Changes

- 3879557: Add optional `logo.image` and `logo.imageBackdrop` fields to `BrandLogo`, letting a brand supply an uploaded logo image (an https URL on the Nodaro CDN) that renders in shot-sequence brand lockups, with an optional hex backdrop panel. Backward-compatible: text-only logos are unchanged.

## 1.2.1

### Patch Changes

- 37f1805: No functional changes. Republish so the npm provenance attestations reference the repository's current (post-history-rewrite) source commits — earlier versions' attested commit links point at rewritten-away SHAs.

## 1.2.0

### Minor Changes

- 6bcdb96: Add the platform's single-source video default: `DEFAULT_VIDEO_PROVIDER` (`seedance-2-fast`), `DEFAULT_VIDEO_DURATION_SEC` (4), and `applyDefaultVideoSelection()` — used by the generate-video/text-to-video routes, the DAG payload builder, and the KIE provider fallback. Previously the route default (`minimax`) and the DAG default (`kling`) disagreed; a nothing-specified request now resolves to `seedance-2-fast:4s:480p` (16 credits), guarded by tests in shared + billing.

## 1.1.0

### Minor Changes

- ca65d28: Add typed support for the new `assemble-narrated-video` node: `AssembleNarratedVideoParams` with typed `client.nodes.run`/`runAndWait` overloads in `@nodaro/sdk`, and the `assembleNarratedVideoCredits` credit estimator (`3 + ceil(blocks/6)`) exported from `@nodaro/shared`.
- c42a82f: Centralize community listing types in `@nodaro/shared` (single source of truth, re-exported by `@nodaro/sdk`), and add a `community` command group to `@nodaro/cli` (`browse`, `get`, `favorites`, `clone`, `favorite`, `report`) mirroring the SDK resource. Publishing remains admin/editor-only and is intentionally not exposed.
- 5585889: Admins can now share/unshare community listings via the SDK + CLI. `@nodaro/sdk`: `community.publish()`, `community.unpublish()`, `community.sharedListing()`. `@nodaro/cli`: `community publish/unpublish/shared-status`. (All require an admin token; publishing requires owning the source entity and, for characters, a likeness attestation.)
- 4260c1e: Add `resolveEffectiveSourceType` and `ENTITY_IMAGE_HANDLE_TYPES` — the single source of truth for treating an entity node's `image` source handle as a plain image producer (vs. its identity `*Ref` handle).
- 64d6d81: Add `imageReferenceLimit(provider)` — a per-image-model reference-image cap reader (the scalar image analogue of the video side's `videoReferenceLimits`). Returns `0` when a model accepts no reference images (so `> 0` doubles as a supports-references gate), else the per-model cap from `REF_IMAGE_MAX_LIMITS` (fallback `DEFAULT_REF_IMAGE_MAX`).

  The reader resolves text-to-image ids through their auto-routed i2i sibling (`T2I_TO_I2I_VARIANT`), matching the generate-image route's `resolveEffectiveProvider`, so the advertised count reflects what a user actually gets: `gpt-image-2` → 16, `seedream-5-lite` → 16, `grok`/`qwen` → 1, `nano-banana-pro`/`flux-2-max` → 8, `wan-2.7` → 9. Values mirror the existing product cap (`REF_IMAGE_MAX_LIMITS`), which is intentionally tighter than some raw provider schemas (e.g. `flux-2-pro` = 4) — no caps were changed. Lets the Studio Framing picker surface a real per-model "References" count instead of support-only.

- ddeb67a: Initial public release.

  - `@nodaro/shared` — types, model registries, prompt helpers, presentation utils, edge/range logic, identity-lock helpers shared across the Nodaro stack.
  - `@nodaro/sdk` — typed REST client for the Nodaro API. Three auth modes (StaticTokenAuth, supabaseAuth, CallbackAuth), 7 resources (workflows, projects, jobs, executions, nodes, developerApps, oauth), typed error hierarchy.

- acd2564: Add a facial-geometry layer to the structured Person catalog in `@nodaro/shared` and surface it through `@nodaro/sdk`.

  `@nodaro/shared`: new `PersonValue` fields + `PEOPLE` catalog options for a facial-geometry / feature-ratio control layer under the Face section — `cheekbones`, `facialFullness`, `eyelidType`, `canthalTilt`, `eyeSpacing`, `eyeSetBrow`, `noseTip`, and the split `lipFullness` + `lipShape` (the old combined `lips` is kept as a deprecated alias that still resolves). Each option contributes a precise prompt fragment via `buildPersonHints`; neutral options inject nothing. New export `migratePersonValue(value)` relocates legacy `eyeShape` / `lips` values onto the new fields. Backward compatible — option ids are stable, so existing data emits identical prompts.

  `@nodaro/sdk`: re-export `PersonValue`, `PEOPLE`, `PERSON_DIMENSION_ORDER`, `PERSON_DIMENSION_LABELS`, and `buildPersonHints`, plus a new `buildPersonSeedPrompt(value)` helper that collapses a `PersonValue` into the comma-joined seed-prompt fragment for `characters.generate({ seedPrompt })`.

- 7a38259: Add the brand-token authoring layer: `BrandTokens`/`BrandPalette`/`BrandFonts`/`BrandLogo` types, the 8-preset `BRAND_PRESETS` library (`BRAND_PRESET_IDS`, `BRAND_PRESET_META`), and `resolveBrandInput()`. Powers the video-director "brand layer" — motion-graphics videos render on-brand (palette + heading/body fonts) via an optional `brandTokens` on the shot-sequence brief/plan, with an LLM auto-select + `list_brand_presets` MCP tool.
- b3f214b: Add brand typography ramp tokens: `BrandCasing`, `BrandTypeSpec` ({weight, casing, tracking}), and `BrandFonts.headingType`/`bodyType`. The 8 brand presets now declare heading/body weight (and uppercase/tracking where intentional), completing the video-director brand layer's typography.
- fbcd7c8: Add picker-catalog discovery: `client.pickerCatalogs` (`list`/`get`) over the new public `/v1/picker-catalogs` endpoints, plus `summarizePickerCatalogs`/`projectPickerCatalog` helpers in `@nodaro/shared`.

### Patch Changes

- e0aec7e: Correct the license statement in the `@nodaro/shared` and `@nodaro/sdk` READMEs (the packages are Apache-2.0, not the repository-root Sustainable Use License) and add `repository`/`homepage`/`bugs` metadata to all three published package.json files so npm links back to the source monorepo.

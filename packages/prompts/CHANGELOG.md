# @nodaro/prompts

## 1.69.0

### Minor Changes

- dfb6b5f: What a Kling 3 Omni run is sent. `VIDEO_AUDIO_CAPABILITY["kling-3-omni"].field` is `audio` (was `generateAudio`; the request fields that set it stay as they are). Its negative prompt is worded into the prompt, as `Avoid: …`: `NATIVE_NEGATIVE_VIDEO_PROVIDERS` no longer lists it, so `applyVideoNegativePrompt` folds it in. Its prompt takes up to 3072 characters (`MAX_VIDEO_PROMPT_CHARS_BY_PROVIDER`, 8000 before). The catalog says that it takes no seed (`noSeed`). A run that sends frames together with reference images keeps the 8000 characters and a negative prompt of its own: `getMaxVideoPromptChars`, `applyVideoNegativePrompt` and the new `takesNativeVideoNegative` take a last argument, `framesWithReferences`, that says so, and `FRAMES_WITH_REFERENCES_APART_PROVIDERS` lists the models it counts for. In `@nodaro/prompts`, the run that `effectiveVideoPromptCeiling` and `videoPromptCeilingFor` take as their third argument has the same `framesWithReferences`, and they answer the ceiling of such a run.
- ab934d5: Readings of the wires that carry a list, for a client that plans or prices a run as Nodaro does. `resolveListFanOut` and `planFanOut` name the wires whose lists make the runs (`wireIds`, the driving one last) when their candidates carry a `wireId`. Combine Text, Split Text and Extract Field are in `FAN_IN_TARGETS`: they take the list wired into them in one run. `fanOutTextFeedsPrompt` is false for a field's own input and for Audio Style. `resolveIndex` reads a number as well as text, `buildConditionVariables` hands its reader the wire, and `resolveFieldMappings` reads the output that a mapping names (`sourceHandle`). `collectAncestorRefs` takes time that grows with the graph, however long a chain of texts it goes behind. New: `wiredSettingsOf`, `withWiredSettings` for every node of a graph. In `@nodaro/prompts`, `composeSoundHintFromConnections` and `assembleSunoInput` take the words that wires on Audio Style bring.

### Patch Changes

- 4ac6df9: Gemini Omni Flash costs what Gemini Omni Video costs for the same clip. A new clip is priced by its length at its resolution, so 1080p has rows of its own: `buildVideoCreditModelIdentifier` returns `gemini-omni-flash:1080p:<4|6|8|10>` for it, where it returned the 720p id. A video edit is priced by the seconds of the clip it edits: `geminiOmniBillsSourceClip` is true and `geminiOmniEditCreditId` returns `gemini-omni-flash[:1080p|:4k]:vref:<1-10>s` for this model too. The ids without a length stay, as the price of a run whose length nobody states. The Gemini Omni prompt guide says that both models cost the same and that 4K costs over twice the credits on both.
- dfb6b5f: The Kling prompt guide words the sound default once for Kling 3.0 and Kling 3 Omni: both make sound unless it is switched off.
- 82e9206: What a mention leaves out of its location (its other variants and its reference photos) no longer takes places of a model's image limit, so the images listed after the location are attached too.
- 2bdc787: A prompt that mentions a location by its name (`@old-library:1`) is given the location's main image. Where reference photos of the location were listed beside it, the last of them was attached instead.
- Updated dependencies [d6ddc8f]
- Updated dependencies [8951cd4]
- Updated dependencies [4ac6df9]
- Updated dependencies [dfb6b5f]
- Updated dependencies [dfb6b5f]
- Updated dependencies [57bf987]
- Updated dependencies [ab934d5]
- Updated dependencies [f861a18]
- Updated dependencies [9ee6c41]
  - @nodaro/shared@3.99.0

## 1.68.0

### Minor Changes

- 7ec8565: Ideogram 4.6 Dev joins the catalog as a text-to-image id (`ideogram-4-6-dev`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`ideogram-4-6-dev-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with images runs on the edit id (`T2I_TO_I2I_VARIANT`). It is a new Ideogram model beside Ideogram V3, Ideogram Edit and Ideogram Remix, which stay as they are. It renders at `1K`, `2K` (the default) or `4K` in nine aspect ratios, each one fixed pixel size (`IDEOGRAM_4_6_DEV_OUTPUT_SIZES`, also the entries' `outputSizes`; `ideogram46DevOutputSize` reads it). The edit adds `auto`, listed last: the result is the source image's own size, the one setting that keeps what was not asked to change. An edit takes the image it edits and up to 4 references (5 in all), and both ids take a seed.

  It is priced by the size of the picture alone, the same on both ids, 1K and 2K at one price and 4K above it, with no charge per input image: `ideogram46DevCreditId` builds `ideogram-4-6-dev:<size>` and, whenever an image is sent, `ideogram-4-6-dev-i2i:<size>`. An edit on `auto` is priced by its source image (the catalog entry's new `autoRendersSourceSize`): above 2048 x 2048 pixels at 4K, otherwise at the size asked (2K when 4K was asked), and at 4K while the image's size is not known. `resolveNormalizedImageGen` applies it; `normalizeModelInput` does only when its context carries the new `pricesRun`, so a stored node's size is never rewritten. `sourceImageSizeNeeded` now asks for the size on such a run. New: the `IDEOGRAM_4_6_DEV_*` constants, `isIdeogram46Dev`, `isIdeogram46DevI2i`, `ideogram46DevResolution`, `ideogram46DevRatio`, `ideogram46DevIsLarge`, `ideogram46DevPricedLarge`, `autoRendersSourceSize`, `autoSourcePricedResolution`, `estimatedAutoSourceResolution` (the size an estimate prices such a node at) and `autoSizeSettledCreditId` (the row a run held at 4K settles on once its picture is known to be at or below the line); `priceReadsInputImages` is true for both ids. The prompt wizard describes both new ids. `imageGenAutoAspectNeedsSourceImage` is also true for such a run, so a Generate Image run reads its picture. Also new: `firstSentImageSize` (the size of the first picture a node's run sends, when the graph makes that picture certain; a node type on `SizedGraphNode`) and `autoSourcePricingOfNode` (which nodes' runs price an edit on `auto` by its picture). A picture is placed against the line with each side rounded up to a multiple of 32 (`IDEOGRAM_4_6_DEV_SIDE_MULTIPLE`, the rule's `sideMultiple`). `firstSentImageSize` takes the ids of the nodes a run makes again, and answers nothing for a wired node among them: its picture is not made yet.

- 7ec8565: The prompt wizard's description of Kling 4.5 Preview (`PROVIDER_CAPABILITIES`) says it takes up to 9 reference images.

  `effectiveVideoPromptCeiling` and `videoPromptCeilingFor` take an optional third argument, the run (`{ referenceImages }`): for a model whose run with reference pictures takes a shorter prompt, the ceiling is that run's limit less the sentence that names a wired frame (`FRAME_SENTENCE_JOIN`). Without it they answer as before.

### Patch Changes

- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
- Updated dependencies [7ec8565]
  - @nodaro/shared@3.97.0

## 1.67.1

### Patch Changes

- 3e7ff0b: The Gemini Omni prompt guide and the model notes call Gemini Omni Flash the faster model, no longer the cheaper one, and the guide says that 4K costs over twice the credits of 720p or 1080p on Gemini Omni Video.
- 29889ea: The Kling prompt guide says that sound raises the price on Kling 3 Omni too, and that Kling 3 Omni makes sound unless it is switched off.
- 4e31150: A prompt is put together in time that grows with its length, however many characters, places and pictures it mentions. The text it gives is the same.
- Updated dependencies [9461ab0]
- Updated dependencies [cc7ff93]
- Updated dependencies [7d5568c]
- Updated dependencies [61cf58f]
- Updated dependencies [cf7b08c]
- Updated dependencies [e8cd0b6]
- Updated dependencies [29889ea]
- Updated dependencies [1ef7170]
- Updated dependencies [631bd49]
- Updated dependencies [e8cd0b6]
- Updated dependencies [e8cd0b6]
- Updated dependencies [e8cd0b6]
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

## 1.67.0

### Minor Changes

- cb14fa8: Add Muse Video 2.0 (`muse-video-2`) to the model catalog: 720p video with sound, 4-30 seconds or an automatic length, up to 20 reference images, 5 reference videos and 5 audio clips named `@Image1` / `@Video1` / `@Audio1`, and a start frame that guides the clip as a reference image. Its prompt guidance and reference wording join `@nodaro/prompts`.
- 69c4b5c: Add three models served only by a route (`routeOnly`) to the model catalog: Seedance 2.6 (`seedance-2-6`: 4-30 seconds at 720p, 1080p or 4K, text, frames or up to 30 / 10 / 10 references), Seedance 2.6 Flash (`seedance-2-6-flash`: 720p or 1080p, up to 10 / 5 / 5 references, plus an edit of one clip and Extend Video as `seedance-2-6-flash-extend`) and Muse Image 2 (`muse-image-2`, with its edit `muse-image-2-i2i`: 1K or 2K in eleven ratios, up to 10 reference images). A reference-video run of either Seedance 2.6 model is billed on at least 5/3 of its output seconds (`REF_VIDEO_MIN_BILLED_OUTPUT`, `refVideoMinBilledSec`). Seedance 2.6 Flash Extend is priced per exact second: its rate rows are the price of 2,000 seconds (`seedance-2-6-flash-extend:<resolution>:per-2000s`, whole-run ids `…:per-2000s:<billed seconds ÷ 2000>u`), and the seconds a provider's extend row prices are `seedanceExtendRateSeconds(provider)` (`SEEDANCE_EXTEND_RATE_SECONDS_BY_PROVIDER`; two on every other provider). `VIDEO_REF_LIMITS_BY_PROVIDER` rows gain `audioNeedsVisual` (set on both Seedance 2.6 models): reference audio, or a voiced run's dialogue track, needs a frame, a reference image or a reference video beside it. A reference-video run of either that does not declare an edit renders its requested length (`refVideoRunRendersRequestedLength` answers true for them), so it is held and priced on that length, not its longest clip's. Catalog entries gain `pictureOnlyAspectRatios` (set on both Seedance 2.6 models: `{ adaptive: "16:9" }`): a ratio a model renders in the shape of a picture the run sends (a start or end frame, or a reference image), with the ratio a run that sends none is made at. `pictureOnlyAspectRatioAt(provider, ratio, pictured)` and `videoRunSendsPicture({ frame, referenceImages })` read it, and `videoAspectRatioThatRenders`, `normalizeModelInput` (context `pictured`) and `normalizeVideoRequestParams` (input `pictured`) apply it when told the run sends no picture; a caller that does not say keeps the ratio. Muse Image 2's edit joins `IMAGE_EDIT_PROVIDERS` (Edit Image, `POST /v1/edit-image`). Seedance 2.6 Flash is open on free credits; Seedance 2.6 is not. Their prompt guidance and wizard rows join `@nodaro/prompts`.

### Patch Changes

- 424c4cf: The prompt wizard's HappyWan Prime and HappyWan Prime Extend descriptions mention 4K (HDR and the UHD / DCI frames at 4K; Extend at 4K on a 4K source).
- 819f094: Muse Video 2.0 Extend is offered again (decided 2026-12-20). Its answer can be the new seconds alone or the clip it was sent followed by the new seconds; the platform reads which from the answer's opening frames and joins only the new seconds onto the whole source, so nothing plays twice and none of the source is replaced. `@nodaro/shared/models` adds `isModelWithdrawn`, `modelWithdrawnMessage` and `WITHDRAWN_MODEL_IDS`: a model listed there is offered nowhere and refused before anything is held. None is listed today. The Muse Video 2.0 prompt guidance in `@nodaro/prompts` tells a writer to describe only what happens next.
- 59df39f: Muse Video 2.0 joins Extend Video as `muse-video-2-extend`: a 4–30 s continuation (default 10 s) of any video's last 10 seconds at 720p, always with sound, charged per second added at the generation's own per-second price (the seconds sent are not charged). It follows the prompt: describing a new subject or place can start a new shot. New in `@nodaro/shared`: the `MODEL_CATALOG` entry, `MUSE_VIDEO_2_EXTEND_PROVIDER` and `isMuseVideo2ExtendProvider` (`/models`), and `MUSE_EXTEND_BILLS_SOURCE_SECONDS` and `MUSE_EXTEND_MIN_SOURCE_SEC` (`/credits`); the id is in `EXTEND_VIDEO_PROVIDERS` and `TAIL_EXTEND_PROVIDERS`, and `tailExtendCreditId` prices it as `muse-video-2-extend:720p:per-2s:<units>u`, units = seconds added ÷ 2. `@nodaro/prompts`: its prompt-wizard description and a Continuing-a-clip section in Muse Video 2.0's prompt doctrine.
- a9db0eb: The prompt wizard's Seedream 5.5 description lists its 3K size.
- Updated dependencies [5e6b342]
- Updated dependencies [7905eee]
- Updated dependencies [59df39f]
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
  - @nodaro/shared@3.93.0

## 1.66.0

### Minor Changes

- d1de349: Add Kling 4.5 Preview video generation and draft finalization to the model catalog, prompt choices and client.
- a793bdf: A deployment's own picker picture may carry a short clip. On a deployment that shows its own pictures (`catalogs.images: "own"`), a picker option it gave a clip for carries `imageClipUrl` on the REST replies (`GET /v1/catalogs`, `GET /v1/picker-catalogs/{nodeType}`): an absolute https address of the clip (`.mp4`, `.webm`, `.mov` or `.m4v`) on its media host, to play over `imageUrl` (looping, muted, only while on screen, with the picture shown until the clip plays and whenever it cannot). The MCP tool leaves it out, as it leaves out `imageLargeUrl`. Every other option, and every option on any other deployment, is exactly as before.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageClipUrl`.
  - `@nodaro/prompts`: `PickerOwnPicture.clipUrl` (`@nodaro/prompts/picker-art`), carried as `PickerOptionImage.clipUrl` when a srcset is asked for (`srcSet: true`, like `largeUrl`) and projected as `imageClipUrl`.
  - `@nodaro/sdk`: `ProjectedCatalogOption.imageClipUrl` (`client.catalogs.list()`) and `PickerOption.imageClipUrl` (`client.pickerCatalogs.get()`).

- eb323bd: Add PixVerse V7 video generation with text, first-frame and multimodal Fusion inputs.
- 3b1e03c: Support optional Max Mode for Suno music requests and resolve the corresponding credit identifiers.
- 2e71df6: Support one MIDI reference in compatible Simple Mode music requests and workflow fields.

### Patch Changes

- cb9b3ec: Add Suno V6.1 and V6.1 Wild music models and prompt guidance. Calls without a model still use V6 for music.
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

## 1.65.1

### Patch Changes

- 08339ad: `veo3.1` (VEO 3.1 Fast) and `veo3` (VEO 3.1 Quality) are retired: the provider stopped serving both on 2026-12-09 and serves VEO 3.1 Lite only. They leave the model catalog, `IMAGE_TO_VIDEO_PROVIDERS` / `TEXT_TO_VIDEO_PROVIDERS`, `VEO_PROVIDERS`, `VEO_RESOLUTION_TIERED_PROVIDERS`, `PIPELINE_PINNABLE_VIDEO_MODELS`, the reference, audio, film-cost, output-canvas, quality-map and directive tables, and the model recommendations. `RETIRED_VIDEO_PROVIDERS` maps both to `veo3_lite`, so a saved node, an app run or an API call that names either runs, and is priced, as VEO 3.1 Lite (same lengths, ratios, sizes, end frame and audio). The Scene Director's `VIDEO_MODEL_CAPS` entry moves from `veo3.1` to `veo3_lite`, and the new `videoModelCapsOf(model)` reads a scene's stored model through the retired-id map. `estimateFilmCredits` and `mapShotIntentToProviderDirectives` read a retired id as the model it runs as. In `@nodaro/prompts`, the factory Generate Video presets that named `veo3.1` now name `veo3_lite`, and the VEO doctrine and prompt-wizard descriptions cover Lite only. The new `runningAllowedValues(field, values)` reads a published app's allowed values on a `provider` field the same way, and `isVeoProvider` reads a retired VEO id as VEO. The Scene Director's `veo3_lite` entry offers no `video_continuation`. The catalog's `veo-extend` (VEO Extend) is marked `docsHidden`: the provider retired both of its tiers, so it leaves the docs and the agent tools' model lists. Code that names the literal `"veo3"` or `"veo3.1"` as a member of those lists' types no longer compiles: pass it through `canonicalVideoProvider` or use `veo3_lite`.
- Updated dependencies [a12b34e]
- Updated dependencies [e999dbf]
- Updated dependencies [32205f5]
- Updated dependencies [08339ad]
- Updated dependencies [ed246eb]
  - @nodaro/shared@3.87.0

## 1.65.0

### Minor Changes

- ca15dab: Every motion dimension in a video prompt now renders `term (hint)`, like transitions already do. The direction registry's `cameraMotion`, `actionFx`, `temporalSpeed` / `temporalFreeze` / `temporalDirection` / `temporalShutter` and `loopSubject` rows are wired to new per-catalog video adapters (`renderCameraMotionVideoHints`, `buildActionFxVideoHints`, `renderTemporalVideoHints`, `renderLoopSubjectVideoHints`) that ignore the hint mode, so `VIDEO_HINT_MODE_DEFAULT.motion` and a `hintMode` override no longer change a motion row (only the look family is mode-sensitive). In side-by-side video tests the bare term was misread or ignored (`truck left` rendered a vehicle, `crane up` a sinking camera, `avalanche` and `bullet time` nothing recognisable) and the term with its hint rendered the move or effect. Image prompts are unchanged.

  - **Camera Motion `videoHint`.** A new optional `CameraMotion.videoHint` holds a concise (at most `CAMERA_MOTION_VIDEO_HINT_MAX_CHARS` = 300) model-facing hint, authored for the 42 moves whose `promptHint` is a 309–1616-character paragraph; it keeps the direction of travel, fixed focal length, parallax and the "no zoom"-style negatives. `getCameraMotionVideoHint(id)` returns it, else `promptHint`. `promptHint` is unchanged. No rendered camera fragment exceeds ~350 characters (guard-tested). A catalog pack that rewrites a camera row's `promptHint` owns its words on video too: the authored `videoHint` applies only to the stock paragraph.
  - **Shared helper.** `renderTermWithHint(term, hint, extra?)` / `hintBodyForTerm` (new `term-with-hint.ts`, `@nodaro/prompts/pickers`) own the leading-label strip and restated-term dedupe that transitions introduced (now also hyphen-insensitive); `renderTransitionBases` uses it, with byte-identical output.
  - **Lane-aware subject on video.** New `subjectVideoHintModeFor({ hasStartFrame })` (`@nodaro/prompts/prompt-builder`): compact with a start frame (identity comes from the image), full without one (text-to-video, references only). Pass it as `composeVideoPromptText`'s `subjectHintMode`; the default when omitted is unchanged (compact).
  - **Canvas pickers on a video consumer.** `getParameterPromptHint(node, ctx, { surface: "video" })` renders a COMPACT Camera Motion, Action FX, Temporal or Loop Subject picker node exactly as the direction registry's video rows do (`term (hint)`; Camera Motion keeps its wired start/end clauses after the fragment), so a compact wired picker and a stored `direction.<field>` word a pick identically. A `full` picker sends its full text on video exactly as before. A picker nested in a composer's start/end state keeps its own text. New `composeCameraMotionVideoHintFromConnections`, `buildTemporalVideoHints` and `VIDEO_TERM_WITH_HINT_PICKER_TYPES` (the four picker types this applies to) back it. Without the option, or with `surface: "image"`, every picker reads exactly as before.

- ca15dab: A video prompt over its model's limit now shortens before it drops anything, drops by kind, and puts back what fits again:

  1. **Shorter forms, by best fit, step by step.** Every look clause first, stored or wired, takes its compact form (`cinematic`, `rembrandt lighting`). Then every scene and framing clause, stored or wired (`close-up`). Then every motion clause's first step down is weighed together: a stored Camera Motion, Action FX, Temporal or Loop Subject clause's bare term, a wired motion picker's next form (a `full` one's compact `term (hint)`, a `compact` one's bare term), and a wired Transition's compact form. After that, a `full` wired motion picker goes to its bare term. Within each step the fold searches every combination and keeps the longest text that fits; a tie goes to fewer swaps, then to the clauses later in the text as it reads (the body, then the `[style]` film line, then its scene line).
  2. **The subject** folds in its short form.
  3. **Drops by kind.** Every look clause goes first, stored or wired, from the end of the text. Scene picks (time of day, atmosphere, era, setting, backdrop, and the older `lightingId` when its id is a time of day), framing (shot size, angle, coverage, composition, vantage, pose, lens) and motion then go as one rank: the fewest picks that make the prompt fit, and among sets as large a fixed order, first to go to last: scene picks, framing, effects (Loop Subject, Transition, Temporal, Action FX), the camera move last. Within a kind the clause later in the text goes first. Length never decides. The subject goes last of all.
  4. **Put back.** Every dropped clause that fits again is put back, in the reverse of the drop order. Then every shortened clause's fuller form that fits again, the most important first (the subject, the camera move, effects, framing, scene picks, looks), each from the start of the text.

  The search bound is `MAX_BEST_FIT_CANDIDATES` (8):

  - **Step 1** searches every combination of up to eight shorter forms in a step. Above eight, it takes them one at a time, which can keep less text.
  - **Step 3** tries every set of one pick, then two, and so on, in the fixed order, within 255 measurements. That is always exact with eight picks or fewer, and exact above that while the fewest drops that fit are few. Past that, the picks go one at a time in the fixed order until the prompt fits.

  Never shortened or dropped:

  - the prose;
  - the node's own Motion setting;
  - a character's elements;
  - the identity clause;
  - the structured fragment;
  - the user's own words inside a wired picker. These are a picker's pre/post text, and what is wired into a Camera Motion's or Transition's start and end state that is not a grouped picker's catalog text: a Text Prompt, a Tone or a picker with no drop group whole, and a nested picker's own pre/post text. They keep their form in every shorter form, and stay, in reading order, when the picker is dropped.

  Under the limit nothing changes.

  This also changes what an over-limit video prompt loses on the routes. Every stored look, scene and framing pick now takes its compact form before anything is dropped, and a scene, framing or motion pick is kept until every look clause has gone; before, a motion pick was dropped first. Time of day, atmosphere and era now drop with the scene picks instead of with the looks.

  New exports:

  - `foldVideoPrompt`: the whole canvas and editor video fold, wired hints included.
  - `VideoPromptHint`, which carries `shorter` (its shorter forms, longest first), `group` and `remains`.
  - `wiredPickerHint`: builds the fold entry for a wired picker on both engines.
  - `videoDropGroupForPicker(type, data?)`: a picker's drop group, derived from its catalog's value fields; for a catalog whose fields span groups (Lighting), the most important group among the fields the pick sets.
  - `getParameterCustomText`.
  - `VIDEO_TERM_WITH_HINT_PICKER_TYPES`: the picker types whose compact pick reads `term (hint)` on a video consumer.
  - `DirectionDropGroup` (`look`, `scene`, `framing`, `effect`, `camera`), the direction registry's `dropGroup` column, `directionDropGroup(key)`, `directionDropGroupFor(key, direction)` (per id on a whole-catalog row whose ids span groups, `lightingId`), `DIRECTION_DROP_ORDER` and `directionDropImportance(group)`.
  - `compactableDirectionKeys` and the `compactRows` render option (a look, scene or framing row in its compact form).
  - `MAX_BEST_FIT_CANDIDATES`.
  - `bareDirectionKeys`, the `bareRows` render option, and the `bareMotionTerms` option of `getParameterPromptHint`.
  - `effectiveVideoPromptCeiling`, moved here from the server so the server and the editor read one ceiling.
  - `videoPromptCeilingFor`: the same ceiling for a provider and negative prompt read from node data (no provider, no limit).

### Patch Changes

- Updated dependencies [e59049f]
  - @nodaro/shared@3.86.0

## 1.64.0

### Minor Changes

- 0dfee2b: HappyWan's prompt doctrine covers editing a clip (one 2–45 s clip, kept in its own shape at a length the model picks, with image and audio references cited beside it; extending is not offered), and the prompt wizard lists HappyWan and HappyWan Prime as Video to Video edit models.
- feb592c: Prompt guidance for HappyWan and HappyWan Prime (`happywan`, `happywan-prime`): a provider doctrine (modes, reference tokens, limits, length and audio) and prompt-wizard capability entries.

### Patch Changes

- 072ec41: Prompt-wizard capability entries for Extend Video on HappyWan and HappyWan Prime (`happywan-extend`, `happywan-prime-extend`), and the HappyWan doctrine now points at Extend Video for continuing a clip.
- 072ec41: The prompt wizard describes Nano Banana 3 (`nano-banana-3`).
- Updated dependencies [0dfee2b]
- Updated dependencies [072ec41]
- Updated dependencies [072ec41]
- Updated dependencies [feb592c]
- Updated dependencies [072ec41]
- Updated dependencies [072ec41]
- Updated dependencies [51cb332]
  - @nodaro/shared@3.84.0

## 1.63.2

### Patch Changes

- 730aa81: Video Remake, Full Quality and trends: doc comments and the `nodaro trends run --example` help now state only the contract — the fields, values, refusals, prices and outcomes a caller sees. No type, export or value changed.
- Updated dependencies [062f986]
- Updated dependencies [295fe1d]
- Updated dependencies [730aa81]
  - @nodaro/shared@3.80.0

## 1.63.1

### Patch Changes

- 309516a: MAGI-2 (`magi-2`) changes how it is offered:

  - It takes no seed: its catalog entry sets `noSeed`, so `modelTakesSeed("magi-2")` is false. A seed a request still carries is ignored, never refused.
  - It is no longer offered in Generate Video Pro. The new catalog field `gvpExcluded` (a reason) leaves a model that meets the pro engine's bar out of `GVP_SUPPORTED_PROVIDERS`; MAGI-2 sets it because its runs may take no exact start frame, and Generate Video Pro chains its segments on exact frames. Its `modes` and `features` are unchanged, and it stays in Generate Video.
  - Its catalog prices are 40 credits a second of output video at 1080p (4 s 160, 5 s 200, 10 s 400, 15 s 600, 30 s 1200; the bare id is the 5 s price).
  - Its description and prompt tips say that a wired first (and last) frame guides the clip and is not guaranteed to be its exact first frame, and that there is no seed.

- 22f4985: MAGI-2 (`magi-2`) is priced per second of output video: 40 credits a second at 1080p (4 s 160, 5 s 200, 10 s 400, 15 s 600, 30 s 1200; the bare id is the 5 s price). Reference images, videos and audio do not change the price, on the default route or the alternate one. Its catalog description and its prompt doctrine say so.
- Updated dependencies [309516a]
- Updated dependencies [22f4985]
  - @nodaro/shared@3.79.0

## 1.63.0

### Minor Changes

- 4293f38: New Generate Image preset, Character Pack for Video: six clean face and full body views from a face photo and an optional full body photo, on an even grid that splits into separate references. Factory presets can now say which photos they work from (`references`) and which grid of views they make (`sheet`).

## 1.62.2

### Patch Changes

- 833fcda: A prompting doctrine and wizard capability lines for MAGI-2 (`magi-2`), written from the provider's contract: describe the subjects, action, camera and sound; dialogue in quotes is spoken; say how each reference is used.
- Updated dependencies [833fcda]
  - @nodaro/shared@3.77.0

## 1.62.1

### Patch Changes

- 5baf435: Seedance 2.5's prompt doctrine and wizard notes say it renders native 4K (the priciest and slowest tier), where they said it had no 4K tier.
- Updated dependencies [5baf435]
  - @nodaro/shared@3.76.0

## 1.62.0

### Minor Changes

- 19de7be: Generate 3D Scene now takes its brief through the shared prompt precedence: `NODE_PROMPT_CANDIDATE_FIELDS` lists its `scenePrompt` field, so a prompt wired into the node is appended after the typed brief (or placed by `{Label}`), and the new `promptPlacementField(nodeType)` names the typed field a node's `{Label}` placements are read from.

### Patch Changes

- Updated dependencies [82b764f]
- Updated dependencies [0590952]
- Updated dependencies [03126fc]
  - @nodaro/shared@3.75.0

## 1.61.0

### Minor Changes

- 5825df3: Kling Image 4.0 joins the catalog: `kling-image-4` (text to image) and `kling-image-4-i2i` (with input images, run by itself when images are added). Sizes `2K`, `4K` and `8K` (`defaultResolution` 2K, no 1K), eight ratios plus `auto`, up to 10 input items. It is priced by size, by each input item (a reference image or a named subject) and, for a set, by each image.

  `8K` joins `IMAGE_RESOLUTION_VALUES` and `IMAGE_K_RESOLUTION_VALUES`; on any other model `normalizeModelInput` moves it to a size that model lists. A catalog entry may declare `imageSet: { min, max }`: the model returns a coherent set of images from one task. `normalizeModelInput` takes and returns `imageSetCount`, keeping it only on such a model (and never on a masked edit), with an adjustment when it is dropped or moved (`MODEL_INPUT_ADJUSTMENT_FIELDS` gains `imageSetCount`). `buildCreditModelIdentifier` takes an optional eighth argument, the set's image count, and `resolveNormalizedImageGen` an `imageSetCount` option (returned when kept). New: the `KLING_IMAGE_4_*` constants, `isKlingImage4`, `isKlingImage4I2i`, `klingImage4CreditId`, `klingImage4Resolution`, `klingImage4SetCount` and `imageSetCountInputOf`.

  `klingImage4ItemsFromSubjects` and `klingImage4EstimatedItems` count a Kling Image 4.0 run's input items (a character's views grouped into one subject of at most 4, each image once); `pricedEstimatedImages` takes an optional graph (`ImageInputGraph`) to count them for an estimate.

### Patch Changes

- Updated dependencies [5825df3]
- Updated dependencies [6f4e40e]
- Updated dependencies [0f58c36]
- Updated dependencies [61d1f1f]
- Updated dependencies [61d1f1f]
- Updated dependencies [01b15d3]
- Updated dependencies [3ca2cde]
  - @nodaro/shared@3.74.0

## 1.60.1

### Patch Changes

- 44bf5f0: Image presets: 38 Generate Image factory presets no longer invent text and facts, and their effects show more clearly. The reference boards drop their metadata blocks (names, ages, heights, specs) for a larger hero image and write nothing that is not visible in the photo; the vehicle board never writes a manufacturer or model name, and the mascot and pet boards never name the subject. The photo-edit tiles no longer print their own template name as a headline, and Old Family Photo Restoration restores without colorizing. Caricature, anime and claymation push their look further, Four Seasons and Times of Day give each panel its own outdoor scene, Decade Timeline shows a clearly different age per decade, and Phone Camera Look and Undo Beauty Filter make a visible change. The edits shared with Modify Image change there too.
- baacb23: LTX 2.5 Fast and Pro (`ltx-2.5-fast`, `ltx-2.5-pro`): a prompting doctrine from the provider's contract (sound described in the prompt, quoted text spoken as dialogue, "Shot 1 / Shot 2" for several shots, no negative prompt or camera setting) and prompt-wizard capability lines for text-to-video and image-to-video.
- Updated dependencies [b7f2997]
- Updated dependencies [b681717]
- Updated dependencies [e692c85]
- Updated dependencies [0fea0d0]
- Updated dependencies [f4f9f3b]
- Updated dependencies [baacb23]
- Updated dependencies [6b5c7ca]
- Updated dependencies [8c4259a]
- Updated dependencies [d1b773e]
- Updated dependencies [2143bb3]
- Updated dependencies [7ec10b6]
- Updated dependencies [b7f2997]
  - @nodaro/shared@3.73.0

## 1.60.0

### Minor Changes

- 0602c24: The default Video to Video model is now Seedance 2.5 Edit (`seedance-2-5`), which edits the clip by instruction and keeps its length and aspect ratio. A `POST /v1/video-to-video` request, an MCP `modify_video` call, an SDK `nodes.run("video-to-video", …)` call or a Video to Video node that names no model runs it, including a node saved earlier with no model: it needs a prompt (the edit instruction) and a 4–30 second clip, renders at 480p unless a resolution is given, and is priced as a Seedance 2.5 edit. Wan 2.6 (`wan`) and Wan 2.6 Flash (`wan-flash`) stay selectable and unchanged; they make a new clip featuring the input video's subject and are no longer a default.

  `@nodaro/shared/models`: `DEFAULT_VIDEO_TO_VIDEO_PROVIDER` is `"seedance-2-5"`; new `videoToVideoProviderOf(named)` (the model a request or node runs on: the one it names, else the default) and `QUEUED_VIDEO_TO_VIDEO_JOB_PROVIDER` (`"wan"`: the model of a `video-to-video` job queued earlier with no provider).

  `@nodaro/prompts`: the six Video to Video look presets (Anime, Claymation, Cyberpunk Neon, Oil Painting, 3D Animated, Watercolor) run on `seedance-2-5`, and the node's preset group "Restyle Looks" is renamed "Looks"; the Wan prompt guidance points an edit at an edit model and a restyle at Video Remake.

  `@nodaro/sdk`: `VideoToVideoParams.provider` documents the new default. To restyle a clip (keep its motion, camera and timing, change the art style) use `client.videoRemake.run({ …, direction: { style } })`.

### Patch Changes

- Updated dependencies [a859468]
- Updated dependencies [0602c24]
- Updated dependencies [ff7a56e]
  - @nodaro/shared@3.72.0

## 1.59.1

### Patch Changes

- e42ff95: Wan 2.6 video-to-video (`wan`, `wan-flash`) is described as what it does: it makes a new clip featuring the subject of the input video, in the scene the prompt describes, and does not edit or restyle the clip. The two catalog descriptions, the prompt wizard's capability line for `wan` and the Wan prompt doctrine say so; `wan`'s `useCases` lists `reference` in place of `restyle`. Wording only: no model, default or parameter changes.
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

## 1.59.0

### Minor Changes

- c237040: Prompt-wizard capability line for the new Extend Video provider `gemini-omni-flash-1-2-extend` (Gemini Omni Flash 1.2: 3–10 s added at 360p–4K to a 16:9 or 9:16 video).
- dfc544b: Prompt-wizard capability line for the new Extend Video provider `seedance-2-5-flash-extend` (Seedance 2.5 Flash: 4–30 s added at 480p / 720p).
- 4dfc210: Seedance 2.5 Flash (`seedance-2-5-flash`) joins the Seedance 2 prompt doctrine, with a tip and a doctrine line on what sets it apart from Seedance 2.5 (480p / 720p only, 10 / 5 / 5 references, reference audio up to 30 s together (converted to MP3 when it is not WAV or MP3), a prompt with reference audio alone, no draft). Prompt-wizard capability lines for text-to-video and image-to-video.

### Patch Changes

- Updated dependencies [d8585f8]
- Updated dependencies [977e316]
- Updated dependencies [c237040]
- Updated dependencies [81d852e]
- Updated dependencies [cb7abbe]
- Updated dependencies [dfc544b]
- Updated dependencies [4dfc210]
  - @nodaro/shared@3.69.0

## 1.58.1

### Patch Changes

- ba63f74: Docs: `PickerOwnPicture.url` and `largeUrl` are used as given, so a caller may pass a deployment's picture as a path on its own site (`/brand/…`) for a reader on that site, as well as an absolute URL. No behaviour change.
- Updated dependencies [edc1b7d]
- Updated dependencies [da4cd42]
- Updated dependencies [da4cd42]
- Updated dependencies [da4cd42]
- Updated dependencies [ba63f74]
  - @nodaro/shared@3.68.0

## 1.58.0

### Minor Changes

- 1df1b24: `assembleImageInput` and `buildImagePrompt` take `runKind` (`"request"` or `"workflow"`, the default). On a request, a model with a request image limit of its own (Seedream 5.5, GPT Image 2.6 Flare and Sunburst, MiniMax H3 Image, FLUX 3 Klein) has none of its structured references (`connectedReferences`: prompt-mention images, a node's attached images) trimmed, so a caller that counts `referenceImageUrls` refuses the request at the number it names: 12 Seedream 5.5 mentions come back as 12, not 10. A workflow run keeps the trim on every model except FLUX 3 Klein, as before, and every other model is trimmed to its reference limit on both.

### Patch Changes

- 2dab02e: `assembleImageInput` / `buildImagePrompt` no longer trim the structured references (`connectedReferences`: prompt-mention images, a node's attached images) of a model that refuses images over its limit (`refusesImagesOverLimit` in `@nodaro/shared`: FLUX 3 Klein). Every reference the run attaches is in `referenceImageUrls`, so a caller that counts them refuses the run at the number it would really send: 11 FLUX 3 Klein mentions are refused at 11, instead of running as 10 with the 11th mention left in the prompt as plain text. A character's unmentioned looks still attach nothing. Every other model keeps its trim to its reference limit.
- Updated dependencies [dbd380c]
- Updated dependencies [2dab02e]
- Updated dependencies [1df1b24]
- Updated dependencies [b77923a]
  - @nodaro/shared@3.66.0

## 1.57.0

### Minor Changes

- 564ee46: `sentDialogueLines(lines, sheet)` and `sentDialogueChars(lines, sheet)` (from `@nodaro/prompts/prompt-fields`): a dialogue script as it is sent and billed — each line by `sentSpeechText` (on an angle-tag model its tags rewritten first), within what the lines before it left of the model's total cap; the line the cap falls in is cut and every line after it is sent empty. On a model that sends its tags as written the count is the lines' sum, at most the cap, as before. `dialogueTextBeforeCap(lines, sheet)` is the length a lane that refuses an over-cap script measures. A cut that leaves a lone `<` at the end of a text now drops it, as it drops any other broken tag.
- 564ee46: `toAngleTags(text, tags)` and `speakableText(text, sheet)` (from `@nodaro/prompts/prompt-fields`, beside `stripAudioTags`): the text a speech model is sent. On a model whose tone tags are `<angle>` tags from a closed list (Gemini 3.8), a `[square]` tag becomes the model's own tag where it names one (`[laughs]` → `<laugh>`, `[pause]` → `<short pause>`), an angle tag the model performs stays, and every other tag is taken out; a model that performs `[square]` tags gets the text as written, one that performs none gets it stripped. A word in angle brackets that is not one of the model's tags keeps the word and loses the brackets. `sentSpeechText(text, sheet)` is the text a model is sent and billed for — on an angle-tag model its tags rewritten first and the model's cap applied after (a cut inside a tag drops the broken tag), on any other model cut first as before; `speechTextBeforeCap` is the length a lane that refuses over-cap text measures, and `angleTagGrowth(tags)` the most a text can grow when its tags are rewritten. Known HTML / formatting tags on an angle-tag model (`<br>`, `<p>`, `<b>`, `<i>`, `<strong>`, `<em>`, `<u>`, `<span>`, `<div>`, closing or with attributes) are taken out with their text kept, `<br>` and `<p>` / `</p>` read as a space; a cut that leaves a bare `<` at the end drops it.

### Patch Changes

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
  - @nodaro/shared@3.65.0

## 1.56.0

### Minor Changes

- e29fbbb: FLUX 3 Klein joins the catalog as a text-to-image id (`flux-3-klein`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`flux-3-klein-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images runs on the edit id (`T2I_TO_I2I_VARIANT`). It is the light model of FLUX 3 from Black Forest Labs, a different model from FLUX 2 Klein. It renders at `1K` (the default), `2K` or `4K` in nine aspect ratios, and the edit adds `auto`, listed last; both entries declare `strictAspectRatios`. It writes `png` (the default) or `jpeg` (`outputFormats`). An edit takes 1 to 10 images, a base image included, and it takes a seed. It is priced by size alone, the same on both ids, with no charge per reference image: `flux3KleinCreditId` builds `flux-3-klein:<size>` and, whenever an image is sent, `flux-3-klein-i2i:<size>`. New: the `FLUX_3_KLEIN_*` constants, `isFlux3Klein`, `isFlux3KleinI2i` and `flux3KleinResolution`, and `priceReadsInputImages`, true for a model whose price id reads the images a run sends (the models priced per input image, and FLUX 3 Klein): `pricedSentImages` now counts a base image for it too. The prompt wizard describes both new ids.

  `assembleImageInput` takes `reservedImageSeats`: seats of the model's reference limit another image of the run takes (a base image FLUX 3 Klein counts against its limit). A moodboard's style references fill only the seats left; 0, the default, changes nothing.

### Patch Changes

- 68f8354: Grok Extend (`grok-extend`): the prompt wizard's Extend Video capabilities list it.
- a4d8274: Kling 4 Extend (`kling-4-extend`): the prompt wizard's Extend Video capabilities list it.
- 725cad1: PixVerse V6 Extend (`pixverse-v6-extend`): the prompt wizard's Extend Video capabilities list it.
- Updated dependencies [b46bdac]
- Updated dependencies [68f8354]
- Updated dependencies [a4d8274]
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

## 1.55.0

### Minor Changes

- 9b7d47a: `PickerImageOptions.own` (`@nodaro/prompts/picker-art`): a deployment's own picker pictures, in place of the platform's. When set, the catalog projections picture an option by what it returns for that option (`PickerOwnPicture`: `url`, and an optional `largeUrl`) and by nothing else, so an option it has nothing for has no picture and no Person / Styling topic has one. The enlarged picture rides as `imageLargeUrl` (and `PickerOptionImage.largeUrl`) when `srcSet` is asked for. Without `own`, every projection is unchanged.
- 958abf7: `FACTORY_PRESET_PREVIEW_SIZES` and `factoryPresetPreviewSize(id)`: each committed tile picture's real width and height, recorded by `tools/preset-previews/build.mts` beside the file maps.

### Patch Changes

- 2f72f88: PixVerse V6 Max (`pixverse-v6-max`): prompt-wizard capability lines for text-to-video and image-to-video.
- Updated dependencies [d789b04]
- Updated dependencies [a809415]
- Updated dependencies [d8d8088]
- Updated dependencies [3d9832f]
- Updated dependencies [12870e5]
- Updated dependencies [daf4108]
- Updated dependencies [61e4620]
- Updated dependencies [65da2da]
- Updated dependencies [9b7d47a]
- Updated dependencies [2f72f88]
- Updated dependencies [cee0b5a]
- Updated dependencies [ab47f4c]
- Updated dependencies [2a6d905]
  - @nodaro/shared@3.63.0

## 1.54.0

### Minor Changes

- b2f971c: Kling 4.0 Flash (`kling-4-flash`): a new `KLING_4_FLASH_DOCTRINE` entry — which endpoint a run takes (a start frame alone is the exact opening frame; anything else is a reference run), how materials are named in the prompt (`@image_1`, `@video_1`, a character's `@Name`, `@first_frame`), that voice clip N becomes the voice of character N when that character has 2–4 images, and is dropped otherwise (never `@audio_N`), and its limits (10 images, 5 videos 2–20 s together, 7 characters, 15 in all; 3–20 s, 720p, no end frame). Prompt-wizard capability lines for both modes.
- 5895212: `presetShelf(group)`, `presetShelfRank(group)` and `PRESET_SHELF_ORDER`: the shelf a picker files each image-preset group under (`video`, `marketing`, `photos`, `creative`, `life`, `pro`, or `more` for a group no shelf names yet), one mapping for every picker.
- 2695c5f: Seedream 5.5 joins the catalog: `seedream-5-5` (text to image) and `seedream-5-5-i2i` (image to image, up to 10 input images, run by itself when images are added). Sizes `1K`, `1.5K` and `2K` (`defaultResolution` 2K), a `background` of `auto`, `opaque` or `transparent`, and `png` or `jpeg` (`outputFormats`). It is priced by size and, on an edit, by each input image.

  `1.5K` joins `IMAGE_RESOLUTION_VALUES` (and the new `IMAGE_K_RESOLUTION_VALUES`); on any other model `normalizeModelInput` moves it to a size that model lists. New: `isPricedPerInputImage`, `isPricedPerInputImageEdit`, `pricedSentImages` and `pricedEstimatedImages`, which count the input images of every model priced per input image (GPT Image 2.6 Flare and Sunburst, Seedream 5.5) the same way; the `SEEDREAM_5_5_*` constants; and `MIN_IMAGE_PROMPT_CHARS_BY_PROVIDER` / `getMinImagePromptChars`, the shortest prompt a model takes (5 characters on Seedream 5.5).

  A catalog entry may declare `strictAspectRatios: true`: its provider refuses an aspect ratio the model does not list (read from the provider's schema, not inferred from the list). Only Seedream 5.5's two ids declare it.

- f6016d7: `resolveVideoReferenceCore` takes `assetsTakeNoSeat`, for a video model whose image references are its frames (Grok Imagine Video 1.5, Kling 4.0 Keyframes): no wired character or extra attaches a URL or is numbered as an `@image_N`. A wired character gives its name and description in both reference formats, a mention of it or a `{ref:<id>}` naming it reads as its name, and an extra that is not a character adds nothing. Without the option every output is unchanged.

### Patch Changes

- cfb554e: Extend Video runs Seedance as two providers, one per model: `seedance-2-5-extend` (Seedance 2.5, 4–30 s added) and `seedance-2-0-extend` (Seedance 2.0, 4–15 s added). Both are in `EXTEND_VIDEO_PROVIDERS` and in `MODEL_CATALOG` with their own durations, resolutions and price rows. The earlier single id `seedance-2-extend` is retired (`RETIRED_VIDEO_PROVIDERS`): `canonicalVideoProvider` maps it to `seedance-2-5-extend`, so a saved or sent `seedance-2-extend` keeps working and runs, and is priced, as Seedance 2.5. Code that names the literal `"seedance-2-extend"` as an `ExtendVideoProvider` no longer compiles: pass it through `canonicalVideoProvider` or use `seedance-2-5-extend`.

  New in `@nodaro/shared/models`: `SeedanceExtendProvider` and `isSeedanceExtendProvider`. New in `@nodaro/shared/credits`: `seedanceExtendCreditId(provider, duration?, resolution?)`, the credit identifier a Seedance extend is priced at — one row per second added and resolution for each model (`seedance-2-5-extend:<N>s:<res>`, `seedance-2-0-extend:<N>s:<res>`) — and `seedanceExtendResolution(provider, resolution?)`, the resolution that row is priced at and the run renders at (the requested one when the model offers it, else 720p). `buildVideoCreditModelIdentifier` prices both Seedance extend providers, and the retired id, through it, so it never returns a bare, unpriced extend id. Seedance 2.0 Extend is no longer priced on the `seedance-2-extend:<tier>:<res>` length tiers. `DURATION_PRICED_PROVIDERS` and `RESOLUTION_DURATION_PRICING` no longer list `seedance-2-extend` (no price is read through those keys); `VIDEO_DURATION_TIERS["seedance-2-extend"]` stays, unread, beside the earlier rows it describes.

  `@nodaro/prompts`: the prompt wizard's Extend Video capabilities list both Seedance providers.

- f8d0ecb: Grok Imagine Video 1.5 doctrine: at 1080p the model takes the start frame alone, and a run with an end frame, a loop or in-between frames is refused before any credits are held, so frames run at 720p.
- f6016d7: Grok Imagine Video 1.5 doctrine and prompt-wizard lines: the start frame is the exact first frame, an end frame the exact last frame, the same image as both a seamless loop, and up to 4 Image References become in-between frames spread evenly over the clip at whole seconds; 1080p alongside 480p and 720p. The earlier "up to 7 input images" line is gone.
- ca800e2: MiniMax H3 Image joins the catalog as a text-to-image id (`minimax-h3-image`, in `IMAGE_GEN_PROVIDERS`) and an edit id (`minimax-h3-image-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images runs on the edit id (`T2I_TO_I2I_VARIANT`). It renders at 1K, 2K (the default) or 4K in ten aspect ratios or `auto`, writes PNG or JPEG, takes a seed, and an edit takes 1 to 16 reference images. It is priced by size, the same at 1K and 2K, and an edit also by each reference image: `minimaxH3ImageCreditId` builds `minimax-h3-image:<size>` and `minimax-h3-image-i2i:<size>:<N>ref`.

  `isPricedPerInputImage`, `pricedSentImages` and `pricedEstimatedImages` count the input images a run sends for every model priced per input image (GPT Image 2.6 Flare and Sunburst, MiniMax H3 Image). `gptImage26SentImages` and `gptImage26EstimatedImages` are deprecated in their favour; their results are unchanged. The prompt wizard describes both new ids.

- Updated dependencies [ef1c692]
- Updated dependencies [cfb554e]
- Updated dependencies [f8d0ecb]
- Updated dependencies [f6016d7]
- Updated dependencies [b2f971c]
- Updated dependencies [6a112ad]
- Updated dependencies [ca800e2]
- Updated dependencies [f29d508]
- Updated dependencies [d91ddea]
- Updated dependencies [ea0018f]
- Updated dependencies [8ef5c9f]
- Updated dependencies [2695c5f]
- Updated dependencies [593e33c]
- Updated dependencies [6ffb265]
- Updated dependencies [3fb15c1]
  - @nodaro/shared@3.62.0

## 1.53.2

### Patch Changes

- c32360a: `RESTYLE_PREVIEWS` has an approved clip for the `low-poly` style: a four-person street dance crew in a night car park wiping into faceted low-poly figures, its still at 7 s, where the crew fills the frame.
- Updated dependencies [6206af5]
- Updated dependencies [ec3c7fd]
- Updated dependencies [712a587]
  - @nodaro/shared@3.60.0

## 1.53.1

### Patch Changes

- 2574d82: `RESTYLE_PREVIEWS` has an approved clip for the `toy-figure-3d` style: a street walk in an orange puffer jacket wiping into glossy vinyl toy figures, its still at 7 s, where he lowers his sunglasses.
- Updated dependencies [9e0addc]
- Updated dependencies [51ed9d5]
- Updated dependencies [042d555]
- Updated dependencies [0397100]
  - @nodaro/shared@3.59.0

## 1.53.0

### Minor Changes

- 90fcdde: Gemini Omni Flash 1.2 names its images in plain words. `VideoReferenceSyntax` and the catalog's `referenceSyntax` gain `"image N"`, declared on `gemini-omni-flash-1-2`. When its frames share the image list with reference images, the prompt now reads "image 3 is the opening (first) frame of the video. image 1 and image 2 are references for the subject; they are not frames.", the form KIE's own example uses, instead of the `@image_N` sentences. In that mode the frame guides the clip, usually as its subject, and is not an exact opening frame in either wording; only a start frame (and end frame) wired without references is sent as an exact frame.

  `@nodaro/prompts`: `imageBindingFor` accepts `"image N"`, and the `ImageBinding` it returns also carries `frames(first, last)` and `identities(first, last)`, so `placeFramesAfterReferences` writes every sentence in the provider's own syntax. New type `ImageReferenceSyntax`.

### Patch Changes

- Updated dependencies [4caf2ed]
- Updated dependencies [5557a2f]
- Updated dependencies [5557a2f]
- Updated dependencies [90fcdde]
  - @nodaro/shared@3.58.0

## 1.52.0

### Minor Changes

- 6c9df11: Add Gemini Omni Flash 1.2 (`gemini-omni-flash-1-2`): 3-15 second video with native sound from 360p to 4K, from text, reference images, exact first and last frames, or a video edit, priced per second.

### Patch Changes

- Updated dependencies [6c9df11]
- Updated dependencies [838ae6d]
  - @nodaro/shared@3.57.0

## 1.51.0

### Minor Changes

- 45f1902: GPT Image 2.6 joins the catalog: `gpt-image-2-6-flare`, `gpt-image-2-6-sunburst` and `gpt-image-2-6-economy`, each with an `-i2i` sibling. Flare and Sunburst take an `auto`, `low`, `medium`, `high`, `xhigh` or `max` quality at 1K, 2K or 4K, and an edit is priced by how many images it is given. Economy is a flat price at 1K.

  Adds the `background` lever (`IMAGE_BACKGROUND_VALUES`, `ImageBackground`) on GPT Image 2, 2.5 and 2.6: `backgrounds` and `transparentResolution` on catalog entries, `background` through `normalizeModelInput` and `resolveNormalizedImageGen`, and `backgroundOptionsByKind`. `"low"` joins `IMAGE_QUALITY_VALUES`.

### Patch Changes

- fa16b02: Model descriptions no longer state a fixed filter setting ("safety_tolerance=5", "no safety filter"): a deployment can now change it per model.
- 7dc454f: The `pop-art` style's video wording now leads with a pop-art print (bold primary colours, large visible Ben-Day dots) instead of a plain cel-shaded comic, and `RESTYLE_PREVIEWS` has an approved clip for it, its still at 7 s, where the players celebrate.
- Updated dependencies [fa16b02]
- Updated dependencies [f4678cb]
- Updated dependencies [331ba80]
- Updated dependencies [3ba7c05]
- Updated dependencies [45f1902]
- Updated dependencies [18dd86c]
- Updated dependencies [52a1a24]
- Updated dependencies [a27499d]
- Updated dependencies [ac55661]
- Updated dependencies [db740ae]
- Updated dependencies [a82e34b]
- Updated dependencies [3c2e500]
  - @nodaro/shared@3.56.0

## 1.50.1

### Patch Changes

- 878e2b4: `RESTYLE_PREVIEWS` has an approved clip for the `cyberpunk` style, its still at 7 s, where the styled grin is in frame.
- a683c9d: `RESTYLE_PREVIEWS` has an approved clip for the `oil-painting` style, its still at the default 1 s.
- Updated dependencies [7bcf459]
- Updated dependencies [e2bd3c7]
- Updated dependencies [2783ed0]
- Updated dependencies [03168b3]
  - @nodaro/shared@3.55.0

## 1.50.0

### Minor Changes

- 1877e5b: `RESTYLE_PREVIEWS` (`@nodaro/prompts/picker-art`): for an art style in the `style` catalog, a short clip of real footage wiping into that style, for a picker that restyles a video. An entry exists only for an approved clip, and can name the moment its still is cut from. `restylePreviewStillUrl` gives that still, and `lookPreviewStillUrl` takes an optional time for a clip (default 1 s, so every existing still is the same URL). `LOOK_PREVIEW_SETS.style` and the public catalogs do not change.

### Patch Changes

- a1160d5: The 3D animated film style's display name is now "3D Animated Film", and the factory presets that used the old wording have neutral names and descriptions. The style's id, its prompt hints and its term are unchanged, so prompts stay byte-identical. A style can carry an optional `promptLabel`: the name the analyzers' list reads where it differs from `label`.
- Updated dependencies [acf8184]
- Updated dependencies [a1160d5]
  - @nodaro/shared@3.54.1

## 1.49.0

### Minor Changes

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

## 1.48.0

### Minor Changes

- f06e903: Styles: a video-only wording per style. Each of the 49 styles now carries a `videoPromptHint`: the medium first, then its concrete techniques after a colon (Anime: "2D Japanese anime, hand-drawn cel animation: clean thin ink line art, …"). `getStyleVideoPromptHint(id)` returns it, falls back to `promptHint` for a style that has none, and returns `""` for an unknown id. Every video surface reads it, so a video prompt with a style now carries different text, for all 49 styles: the direction fold on video (`renderDirectionHints(…, { surface: "video" })`, `composeVideoPromptText`) and a Style node folded into a video consumer (`getParameterPromptHint(node, ctx, { surface: "video" })`, a new optional third argument). Images keep `promptHint`, byte for byte. Catalog packs: a pack may give a style its own `videoPromptHint`, but only prompts the platform composes on the server read it. The catalog's wire answer (`projectPickerCatalog`, `detail=full` included) does not carry video wordings, so a prompt the editor composes in the browser reads the stock video wording, or the pack's rewritten `promptHint` when the pack rewrote it. A pack that rewrites a style's `promptHint` without a video wording of its own drops the stock video wording everywhere, so video follows the rewrite.

### Patch Changes

- Updated dependencies [b1e6343]
  - @nodaro/shared@3.52.1

## 1.47.0

### Minor Changes

- d8aaf38: New "Remove People" factory preset for generate-image in the Face Privacy group: connect a photo and it removes every person while keeping the background exactly the same (GPT Image 2.5 Flare, auto aspect ratio, 2K).

### Patch Changes

- Updated dependencies [15f1456]
  - @nodaro/shared@3.48.0

## 1.46.0

### Minor Changes

- ad5e6c5: `buildCreaturePrompt` takes optional `subjectHints` — already-rendered clauses of a request's `subject` catalog ids (`renderSubjectHints`, image surface) — and places them after the prose, before the style line, each once. Absent or empty, the prompt is byte-identical.
- 54c3869: Create Image factory catalog: the 152 Studio presets (Reference Sheet, Characters, Edits, Photography & Cinematic and the other 16 pro groups) now carry an example picture. `GET /v1/node-presets/factory?nodeType=generate-image` answers `previewUrl` and `previewSrcSet` for every one of them, as it already did for the 316 content tiles and use cases. 468 tiles with pictures.

### Patch Changes

- Updated dependencies [f4e983e]
- Updated dependencies [ae4a043]
  - @nodaro/shared@3.47.0

## 1.45.0

### Minor Changes

- 79d9aca: Create Image tiles: every from-words preset now says what an attached picture is for. The 45 text tiles: it is the backdrop, the lettering sits over it in its light and colours. The other tiles and the use cases that work from words: a person in it is the person shown, a product in it is the product, a scene is the backdrop, in its light and colours. Before, a preset mentioned with an `@` picture gave the model `Image 1 (…)` with no role, and the picture was ignored. Tiles that already work from a photo are unchanged.

## 1.44.0

### Minor Changes

- ba1c2c3: Factory preset pictures come in two sizes: the tile picture (512px wide, `previewUrl`) and a full-screen one (1024px wide). `GET /v1/node-presets/factory` entries carry `previewSrcSet` — both with their widths, ready for an `<img srcset>` — when the preset has both files; `FactoryPresetEntry.previewSrcSet` in the SDK. `@nodaro/prompts/presets` exports the large file map (`FACTORY_PRESET_PREVIEW_LARGE_FILES`), `factoryPresetPreviewSrcSet` and the two widths.

## 1.43.0

### Minor Changes

- ecd39bd: Photographer / Artist catalog: a new **Film Director** category (22 entries: Wes Anderson, Wong Kar-wai, Christopher Nolan, Denis Villeneuve, Stanley Kubrick, David Fincher, Hayao Miyazaki, Sofia Coppola, …) and eight more cinematographers (Hoyte van Hoytema, Gordon Willis, Bradford Young, Robert Richardson, Janusz Kaminski, Vittorio Storaro, Linus Sandgren, Darius Khondji), each with a prompt hint and a compact term. Rendered example pictures for every Photographer / Artist, Photo Genre and Aesthetic option (one shared scene per catalog, so options compare side by side) and for the Style option "Early Color Photo", served on Cloud through `imageUrl` like the other look previews.
- de7d07b: Generate Image factory catalog: 307 ready-to-use tiles in thirteen user-facing groups — 187 content tiles (YouTube, Shorts · TikTok, Social & Ads, Business, Life & Events, Layout, Text) and 120 use cases (Business & Marketing, Personal Photos, Products & Fashion, Content & Creative, Home & Spaces, Family & Events), 58 of them edits of the person's own photo (`minReferences: 1`) — each with an example picture and its on-image headline as a `{TEXT || …}` slot. Two new optional fields on `FactoryPreset`: `section` (a sub-heading inside the group, such as a YouTube topic) and `platforms` (where the result is meant to be posted, most fitting first); `GET /v1/node-presets/factory` serves both.
- edcd8d5: Create Image tiles, art direction v3: twelve YouTube thumbnails rewritten and re-rendered with photographic depth and layered type (Burning Question, Shocked Reaction, Before / After, Interview Two-Up, Beauty & Makeup, Creator Milestone, Challenge Timer, Tier List, Science Explainer, Gaming Rush, AI Tool Reveal, Coding Tutorial), eight new thumbnails (Swiss Collage, Editorial Type and Two Words in Fog under a new "Editorial & Design" topic; Vlog Bright, Node Diagram, Screen Portals, Copy This Arrow, Playful Cast under their topics), and a 9:16 "Visionary Magazine Cover" under Business › Covers & print with masthead, kicker and cover-story slots. 316 tiles with pictures.

### Patch Changes

- Updated dependencies [5d62976]
  - @nodaro/shared@3.45.0

## 1.42.1

### Patch Changes

- 2c92a8c: `seedance` (Seedance 1.5 Pro) is retired: the provider stopped serving the model on 2026-10-25. It leaves the model catalog, `IMAGE_TO_VIDEO_PROVIDERS` / `TEXT_TO_VIDEO_PROVIDERS` / `VIDEO_GEN_PROVIDERS`, `OBJECT_MOTION_PROVIDERS` (where `seedance-2-mini` takes its place), the duration and audio tables, `PIPELINE_PINNABLE_VIDEO_MODELS` and the prompt-wizard descriptions. New `RETIRED_VIDEO_PROVIDERS` + `canonicalVideoProvider()` map a retired id to the model it now runs as (`seedance` → `seedance-2-mini`), and `resolveVideoProviderForMode` applies it, so a saved or sent `seedance` keeps working. The CLI's `objects motion --provider` offers `seedance-2-mini` instead of `seedance`. Code that names the literal `"seedance"` as one of those lists' member types (`ObjectMotionProvider`, `TextToVideoProvider`, `VideoGenProvider`, `PipelinePinnableVideoModel`) no longer compiles: pass it through `canonicalVideoProvider` or use `seedance-2-mini`.
- Updated dependencies [2c92a8c]
- Updated dependencies [14402d5]
- Updated dependencies [1999c19]
  - @nodaro/shared@3.42.0

## 1.42.0

### Minor Changes

- dc55645: Music and voice pickers get photographic pictures: `SOUND_RENDER_SETS` holds a render for every option of Music Genre, Music Mood, Instrumentation, Voice Character and Voice Delivery, and with `lookPreviews: true` (Nodaro Cloud) `pickerOptionImageUrl` returns it in place of the 3D emoji or flag. New `pickerOptionImage(...)` returns `{ url, srcSet? }`: with `srcSet: true` in the picture options, every CDN render gets a `srcSet` over `RENDER_WIDTH_LADDER`, which the catalog projections carry as `imageSrcSet`. Every render URL (these and `LOOK_PREVIEW_SETS`) now points at `cdn.nodaro.ai/picker-renders/`, a key no account owns, so no user deletion or cleanup can remove a picker picture.

### Patch Changes

- Updated dependencies [914e157]
- Updated dependencies [a76b30a]
- Updated dependencies [dc55645]
  - @nodaro/shared@3.41.0

## 1.41.0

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

### Patch Changes

- Updated dependencies [b9864da]
  - @nodaro/shared@3.40.0

## 1.40.0

### Minor Changes

- aa97e61: One frame-slot convention for every video model whose frames share its reference-image list: the caller's own reference images come first, in order, so an image token N always means their Nth reference; a wired start (and end) frame is appended after them and bound in the prompt as the opening (closing) frame in the provider's own syntax; at the image cap the frames are kept and trailing caller references are dropped.

  `@nodaro/shared`:

  - New exports `videoProviderAppendsFrames()` (the model puts its frames after the caller's references in one image list), `videoProviderRefModeFrameSeats()` (how many image seats a reference run's frames take: the start frame, plus the end frame where the model takes one) and `videoProviderReferenceSyntax()` / `VideoReferenceSyntax` (`"@image_N"` | `"@image(n)"` | `"[Image N]"`), plus `VIDEO_PROVIDERS_WITH_SEPARATE_FRAME_CHANNEL`. A client that budgets or cites references by ordinal (the cloud plugins) can derive from these instead of a hand-kept list.
  - New optional catalog field `referenceSyntax`, declared on Grok Imagine 1 (`@image(n)`) and HappyHorse Ref2V (`[Image N]`).

  `@nodaro/prompts`:

  - New `placeFramesAfterReferences()` — the one implementation of the convention, used by the Seedance 2 resolver (byte-identical output) and by the Gemini Omni, VEO and Grok / HappyHorse assemblies.
  - New `imageBindingFor(syntax)`; `identityRefsSentence()` takes an optional ordinal renderer.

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

- b60db72: The built-in ("factory") preset catalog is readable without a token: `GET /v1/node-presets/factory` is now a public route, so `client.presets.listFactory(nodeType)` works on a tokenless client (`createClient({ baseUrl, auth: { getToken: async () => null } })`) — a client app can show the catalog (names, example pictures via `previewUrl`, how many photos a preset needs via `minReferences` / `needsImage`) to visitors who are not signed in and ask for a login only when they generate. The response is cached for 5 minutes like the model catalog, and an invalid or expired token sent with the request is ignored (an OAuth app needs no scope for it). `@nodaro/prompts`: `getFactoryPresets()` and `presetMinReferences()` answer an empty catalog / zero for a node type that is not a catalog key even when it names an `Object.prototype` member (`constructor`, `toString`), instead of throwing. Your own presets, favorites and folders still need auth exactly as before. Nothing to change in an existing app. CLI: `nodaro presets list --factory --node-type <type>` no longer needs a saved profile (`--base-url <url>` asks another instance; without `--factory`, `presets list` still needs one).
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

## 1.39.0

### Minor Changes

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
  - @nodaro/shared@3.33.0

## 1.38.0

### Minor Changes

- 8b88e2e: Subpath entry points: `@nodaro/prompts/<entry>` for `assembly`, `catalog-packs`, `doctrine`, `person`, `picker-art`, `picker-catalogs`, `pickers`, `presets`, `prompt-builder` and `prompt-fields` (ESM, CJS and types for each). Importing a subpath loads only that domain's modules instead of the whole package. Additive: the root `@nodaro/prompts` still exports every name it did, and is the union of the subpaths. Every subpath that resolves catalog entries installs the composed-catalog resolver itself, so catalog packs apply whichever subpath you load. The build is now split into shared chunks, so a value imported from a subpath and from the root is the same instance.

  CJS only: because the CommonJS build is now split into chunks, its exports are defined as getters (enumerable, read-only) instead of writable data properties. Code that assigns to a `require()`d export or spies on it in place (for example `jest.spyOn` on the module object) must mock the module instead; ESM consumers are unaffected.

### Patch Changes

- fbd36eb: Generate Script presets no longer set `structure`, a field the script never reads. The two eight-step presets (Explainer, Story Beats) now state their eight steps in `styleGuide`, which reaches the script.
- 8f6f970: `buildImagePrompt`: an empty `connectedReferences` list with ancestor images takes the flat path, so a photo that reaches the node only through a passthrough node is sent and its `{image:N}` binds, instead of being dropped and rendering as its label. Every other input assembles as before.
- 9ec9451: `buildImagePrompt`: with no connected references (an empty `connectedReferences` list, or only `describedReferences` beside flat `referenceImageUrls`), `{image:N}` now counts the flat URLs, as it does without a connected list. Before, the photo was sent at slot 1 while `{image:1:person}` rendered as `person`. With any connected reference present, `{image:N}` keeps counting the connected entries.
- 04d3831: UGC Product Closer wording: the product is held turned to the viewer as it is in its photo, and after the last word it is tilted slowly toward the viewer before it is lowered.
- Updated dependencies [877d84f]
- Updated dependencies [80ac0c8]
- Updated dependencies [8b88e2e]
- Updated dependencies [6aad69d]
- Updated dependencies [7df1ca0]
- Updated dependencies [38373ca]
- Updated dependencies [85af0b7]
- Updated dependencies [0cbb622]
- Updated dependencies [7a150e4]
- Updated dependencies [5ae85ef]
- Updated dependencies [a5e47fa]
- Updated dependencies [f997550]
- Updated dependencies [6f27570]
- Updated dependencies [8db580c]
  - @nodaro/shared@3.32.0

## 1.37.1

### Patch Changes

- 90e11f7: The UGC product-closer and acts-on-phone presets have the person glance at the product or phone before picking it up.

## 1.37.0

### Minor Changes

- 5d20591: New factory presets for talking-to-camera videos.

  - Generate Video: a UGC & Creator folder — UGC Talking Head, UGC Product Closer, Handheld Unboxing, Get Ready With Me, Street-Style Q&A, Reaction Shot, Acts on Phone, Screen Hidden — on Seedance 2.5 at 9:16 and 720p with native audio, 8 seconds long (5 for Street-Style Q&A and Reaction Shot).
  - Generate Text - Any LLM: UGC Monologue Writer — a talking-to-camera script as JSON (hook, beats, closer), set to Claude Opus 5.5 at high effort.
  - Video to Video: Phone Footage Look, an everyday handheld look for b-roll that keeps the clip's own sound and length.
  - Generate Script: the UGC Ad style guide now opens on a claim the viewer can check, keeps the brand and the numbers exact, and takes its figures and proof only from your topic; the preset is set to Claude Opus 5.5 at high effort.

- 5d20591: UGC Monologue Writer: craft for Hebrew scripts — spoken Israeli Hebrew, gender agreement, plural address, digits for numbers and prices, the brand kept as given, and the same 8-word opening line.

## 1.36.0

### Minor Changes

- 8e9b058: New factory presets for everyday, unretouched images.

  - Generate Image: a Realism & Authentic folder — Unretouched Portrait, Phone Selfie, Candid Phone Snapshot, Mirror Selfie, Creator at Home · Waist-Up, Webcam / Video-Call Frame, Macro Skin Study, Product in Hand — and a Skin Detail Sheet reference board.
  - Generate Image and Modify Image: four Edits — Add Skin Realism, Natural Photo Finish, Phone Camera Look, Undo Beauty Filter.
  - Image to Text: Realism Audit.
  - The wording they share is exported for reuse: `REALISM_SKIN`, `REALISM_FINISH`, `REALISM_PASS_INSTRUCTION`, `realismViewpoint(person)`, `realismEmptyHands(person)`, `NEUTRAL_PERSON` and the `PersonWords` type.

### Patch Changes

- 710f392: `minimax-h3` copy now names the model "MiniMax H3" (was "MiniMax Hailuo 3"): the `MODEL_CATALOG` description in `@nodaro/shared`, and the `PROVIDER_CAPABILITIES` descriptions and provider doctrine heading in `@nodaro/prompts`. Ids, pricing and capabilities are unchanged.

  Korean picker labels for the Hasselblad Medium Format, Leica M Rangefinder and Daguerreotype camera formats (`camera-format.ko`).

- Updated dependencies [ea4b6ca]
- Updated dependencies [51afaf9]
- Updated dependencies [174047e]
- Updated dependencies [63e91d0]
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

## 1.35.0

### Minor Changes

- b4dce5a: Image models are now chosen by role, from one table: `IMAGE_MODEL_ROLE_DEFAULTS` (characters, general text-to-image and video anchors on `gpt-image-2`; edits on `gpt-image-2-5-flare-i2i`) and `defaultImageModel(role, aspectRatio)`. A ratio the role's model can't draw moves to the next model in `IMAGE_MODEL_RATIO_FALLBACKS` that can: GPT Image 2.5 Sunburst for 21:9, 3:2, 2:3 and other wide or in-between ratios, Nano Banana Pro for 4:5 / 5:4. Nano Banana Pro is no longer a default; it remains the last ratio fallback and the safety-block retry. Decided 2026-10-08 from a blind five-model comparison, quality first.

  The catalog's quick recommendations follow the same comparison: GPT Image 2 for typography and highest fidelity, GPT Image 2.5 Flare i2i for edits. GPT Image 2 is the featured image model in place of Nano Banana Pro.

  `@nodaro/prompts`: all 97 factory presets that ran on Nano Banana Pro moved, by role, after a preset re-test:

  - GPT Image 2 for boards, character sheets, portraits from a photo, product, scenes and the Cast & Consistency grids.
  - GPT Image 2.5 Sunburst where the preset is 2:3.
  - Nano Banana 2.1 for 4:5 presets and labelled illustrated sheets.
  - GPT Image 2.5 Flare (`-i2i` on Modify Image) for the Edits and Stylized Subject presets.

  `@nodaro/cli` and `@nodaro/sdk`: help text and examples name the new default.

### Patch Changes

- 28960d7: Image prompts: an `{image:N}` reference token with no image at its position now falls back to its label (`{image:1:person}` → `person`) and a bare `{image:N}` is dropped, instead of reaching the model as raw text — the rule video prompts already follow, through the same shared helper. Every token that binds renders exactly as before.
- 8c938fa: Add Seedream 5 Flash, Bytedance's fast, low-cost Seedream 5, as a text-to-image id (`seedream-5-flash`, in `IMAGE_GEN_PROVIDERS`) and an image-to-image id (`seedream-5-flash-i2i`, in `IMAGE_I2I_PROVIDERS`); a text-to-image request with reference images routes to the i2i id (`T2I_TO_I2I_VARIANT`). It takes up to 10 input images and a 5,000-character prompt, and offers the eight Seedream aspect ratios at 1K or 2K. Unlike the other Seedream 5 models its lever is resolution, not quality. The `MODEL_CATALOG` entries list a flat 10 credits per image at either size. The prompt wizard describes both ids.
- Updated dependencies [09bd431]
- Updated dependencies [b4dce5a]
- Updated dependencies [4a2d2dc]
- Updated dependencies [4a2d2dc]
- Updated dependencies [f24b666]
- Updated dependencies [8c938fa]
  - @nodaro/shared@3.26.0

## 1.34.0

### Minor Changes

- a36adeb: Add Nano Banana 2.1 (`nano-banana-2-1`), Google's high-efficiency image model for generation and editing, and make it the default in place of Nano Banana 2. It is one id for text-to-image and image-to-image (`IMAGE_GEN_PROVIDERS` and `IMAGE_I2I_PROVIDERS`), takes up to 10 reference images and a 20,000-character prompt, and offers fifteen aspect ratios (`auto`, the standard set and the 4:1 / 1:4 / 8:1 / 1:8 banners) at 1K, 2K or 4K. The `MODEL_CATALOG` entry lists 10 / 20 / 30 credits for 1K / 2K / 4K (`nano-banana-2-1`, `nano-banana-2-1:2K`, `nano-banana-2-1:4K`).

  Nano Banana 2 stays available everywhere a model id is accepted. In the pipeline image pin, 2.1 replaces it: `PIPELINE_PINNABLE_IMAGE_MODELS` offers `nano-banana-2-1` and no longer `nano-banana-2`, and the pipeline config schema validates against the new `PIPELINE_ACCEPTED_IMAGE_MODELS` (the offered pins plus `PIPELINE_LEGACY_PINNED_IMAGE_MODELS`), so a pipeline already pinned to Nano Banana 2 keeps its pin.

  `@nodaro/prompts`: the Cast & Consistency factory presets (Character Reference Grid, Cast Mega Grid, Cast Scene) now use `nano-banana-2-1`, and the prompt wizard describes the new model.

### Patch Changes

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

## 1.33.0

### Minor Changes

- 1d1d53e: Save to Collection resolves `{Node}` references typed into its title, text, link and duplicate key (#1890).

  - `@nodaro/shared`: `fitCollectionField(key, value)` holds a Save to Collection field to the record route's limit, and both engines apply it to a resolved value. A title, text or duplicate key is cut to whole characters; a link over the limit is not sent.
  - `@nodaro/prompts`: `computeNodeSendText("collection-write", …)` counts a typed field with its `{Node}` references resolved, the way the engines send it. A `{Feed || }` over a feed with nothing new is empty, so the node skips instead of failing with an empty record.

### Patch Changes

- Updated dependencies [1d1d53e]
- Updated dependencies [c787bd7]
  - @nodaro/shared@3.24.0

## 1.32.0

### Minor Changes

- 23c76ca: `stripAudioTags(text)` — removes inline `[audio tags]` from speech text, for a model that does not perform them. Moved here from the backend so a client's speech estimate counts exactly the characters the server sends.
- 9a8dfa9: `WIRED_OUTPUT_NODE_TYPES`: the output nodes that send exactly what is wired into them (Webhook Output and the social post nodes). The orchestrator skips one with `skipReason: "empty_input"` when every wire into it carried nothing in this run, instead of posting an empty payload or failing the run.

### Patch Changes

- Updated dependencies [95bf99c]
- Updated dependencies [23c76ca]
  - @nodaro/shared@3.23.0

## 1.31.0

### Minor Changes

- 3bec25f: Collections, the two workflow nodes (Save to Collection / Read Collection):

  - `@nodaro/shared`: `fanOutUrlItemIsText(nodeType, targetHandle)` — lanes where a fan-out item that looks like a link stays the item (Save to Collection's `in`); `isFanOutUrlItem` now treats JSON and sentences as text (only one bare address is a media link); `normalizeDedupeKey` keeps a link's path case (scheme and host fold); `ingestRecordFromJson` no longer takes a numeric `id` as the dedupe key; `collectionRecordHeadline` / `collectionRecordsDigest` tolerate a partial record; `COLLECTION_READ_WINDOW_HOURS_MAX`, `COLLECTION_READ_LIMIT_MAX`, `collectionReadSince` and the read window / order types; `lastOutcome` and `lastEvicted` join `EXECUTION_DATA_KEYS`.
  - `@nodaro/prompts`: `TEXT_REQUIRED_NODE_TYPES` includes `collection-write`, and `computeNodeSendText` answers for it (the item, else a typed title / text / link), so a feed with nothing new wired straight into Save to Collection skips it instead of failing the run.

- 94c1fbf: Runs that find nothing new end `completed` with `outcome: "nothing_new"` instead of failing. A text-requiring node (`llm-chat`, `generate-script`, `text-to-speech`, `generate-music`, `text-to-audio`, the legacy `ai-writer`) whose wired text came from a node that produced nothing in this run is skipped with `skipReason: "empty_input"` on its node state, and the nodes behind it are skipped with it.

  - `@nodaro/shared`: `NodeSkipReason`, `skipReason` on `NodeExecutionStateWire`, `ExecutionOutcome` + `executionOutcome(status, nodeStates)` + `countEmptyInputSkips(nodeStates)` (the one rule every surface derives the outcome with — never a stored column), `__runSkipReason` among the transient runtime keys.
  - `@nodaro/sdk`: `WorkflowExecution` / `WorkflowExecutionSummary` gain `outcome?: "succeeded" | "nothing_new"`; `nodeStates[id].skipReason`; `executionOutcome`, `countEmptyInputSkips`, `NodeSkipReason` and `ExecutionOutcome` re-exported.
  - `@nodaro/prompts`: `TEXT_REQUIRED_NODE_TYPES`, `computeNodeSendText(type, data, args)` and `computeAiWriterInput(data, args)` — what a text-requiring node would send, by its executor's own rule.

- c91946b: Review fixes for the Telegram feed and Collections series:

  - `@nodaro/shared`: `planFeedEmission(posts, since, limit, pageMaxId?)` — when nothing readable lies above the position but the page rendered further (posts with neither text nor media), the position moves past them instead of re-reading the same page every tick; `COLLECTION_EVICT_MAX_PER_WRITE` (100) bounds how many records one write past the cap may evict.
  - `@nodaro/prompts`: the empty-input skip rule decides on a node's CORE text — prompt pre/post text alone is not something to send — and `generate-image` joins `TEXT_REQUIRED_NODE_TYPES`: when the text it was wired produced nothing this run, an empty prompt is skipped rather than drawn.

### Patch Changes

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

## 1.30.0

### Minor Changes

- 1fe5f2d: New factory presets for creator-style videos.

  - Voice Design: Casual Creator (female) and Casual Creator (male).
  - Text to Audio: three loopable room tones — Living Room Tone, Kitchen Hum, Café Murmur.
  - Image to Text: Site Screenshot Summary — section, headings, figures and brand from a web-page screenshot.
  - Prompt: Hook Generator — ten opening lines for a talking-to-camera video.
  - Add Captions: Hook Plate and Body Captions, and `hookPlateCaptionSegments(plan, options)`, which turns a `CaptionPlan` (the opening line, its end time and the timed words) into the `segments` of one add-captions request styled by the two presets; `options.bodyLevers` restyles the body. Exported with it: `CAPTION_LEVERS_BY_LANGUAGE`, `CAPTION_SEGMENT_LEVER_KEYS`, `HOOK_PLATE_PRESET_ID` and `BODY_CAPTIONS_PRESET_ID`.

### Patch Changes

- Updated dependencies [1fe5f2d]
- Updated dependencies [1fe5f2d]
  - @nodaro/shared@3.19.0

## 1.29.0

### Minor Changes

- b467c67: A duration of Short on `seamless-match` and `jump-match` blends the cut. On those two transitions, `duration: "short"` now replaces the anti-blend sentence inside the transition's parentheses ("an abrupt single-frame hard cut, no dissolve, crossfade or superimposition; the two images never blend") with "instead of a hard cut, the two shots blend into each other over about 1 second" ("about 1 second" is the `short` row's own term). The rest of the clause is the hard cut's: Position still applies (`full` is still dropped), and there is no duration or intensity clause. Picked together, the two rows blend the same way, with the sentence once, in the first pick's parentheses.

  **Prompt wording change:** Saved seamless-match or jump-match picks with Short blend from their next generation.

  **When each path blends:** wherever the composer runs on 1.29.0, from that moment. On Nodaro, the platform deploy brings it to the canvas, to server-side workflow runs and to the Studio generations the server folds (the Studio production routes, including the MCP `generate_studio_clip` tool). The Studio editor's own generations follow with the Studio release that adopts 1.29.0. Until that release, the editor strips a take's way-out clause by re-rendering the clauses it knows, so when a take of a scene without shots carries a blended way-out clause written on the server, selecting it in the editor leaves that clause in the prompt, and the editor's next generation adds a hard-cut clause after it.

  Everything else renders as before: the two rows at Auto, Instant, Medium and Long; `none`, `snap-to-black`, `match-cut`, `smash-cut`, `jump-cut` and `action-relay` at every duration; every transition that is not a cut; a cut picked with a non-cut, or with a cut that does not blend; and the `direction.transition` fold (`renderTransitionBases`), which has no duration.

  New: `Transition.blendable` (set on `seamless-match` and `jump-match`), `TransitionTimingOption.blendsCut` (set on the `short` duration), `isBlendableTransition(id | ids)` and `blendedCutClause(duration)`. The picker catalog (`getPickerCatalog("transition")`) marks the two rows `blendable: true` and the `short` duration row `blendsCut: true`, beside `instant`. Like `instant`, the flags are on this catalog only, not on the wire projection (`GET /v1/picker-catalogs/transition`, the MCP `get_picker_catalog` tool).

### Patch Changes

- Updated dependencies [149b040]
- Updated dependencies [c16e60f]
- Updated dependencies [bb15653]
- Updated dependencies [3977c5f]
- Updated dependencies [f46f853]
- Updated dependencies [5742360]
- Updated dependencies [b0e2106]
- Updated dependencies [c37b114]
- Updated dependencies [4c7b406]
  - @nodaro/shared@3.17.0

## 1.28.0

### Minor Changes

- bac18b7: Generate Script reads its topic and settings the same way on every run.

  - `@nodaro/shared`: `readScriptSettings(data, refMap?)` returns the scene count, tone, target duration and style guide a Generate Script node sends. It coerces rather than rejects: a number given as text becomes a whole number clamped to the accepted range, text is trimmed and cut to its limit, and an unusable value is dropped so the default applies. The limits are exported as `SCRIPT_SCENE_COUNT_RANGE`, `SCRIPT_TARGET_DURATION_RANGE`, `SCRIPT_TONE_MAX_LENGTH` and `SCRIPT_STYLE_GUIDE_MAX_LENGTH`. `NODE_MAPPABLE_FIELDS["generate-script"]` now lists `tone`, `sceneCount` and `targetLength` beside `styleGuide`.
  - `@nodaro/prompts`: `computeScriptTopic(data, { override, wired, refMap })` returns a Generate Script node's topic: a list item, then the wired prompt, then the node's saved `prompt`, wrapped with its pre/post text.

- 5e636b4: Prompt joins no longer double a closing period. A prompt typed with a final period used to come out as "no watermark.. butterfly portrait lighting" once a picker hint was appended.

  - New `joinSentences(pieces)`: joins with ". ", or a single space when the piece before already ends a sentence (Latin or CJK full stop, question or exclamation mark, ellipsis). Blank pieces are dropped.
  - New `appendPromptHints(prompt, hints)`: appends wired picker hints the way both engines fold them. The hints join as clauses, then follow the prompt as a new sentence.
  - `joinPromptHints`, the style-section lines, `composeNegative` and `resolvePrompt`'s `appendWired` join now go through `joinSentences`. Output only changes where a piece already ended a sentence.

- 2a61d66: The Motion node joins the video nodes' Settings input as a prompt clause.

  - `@nodaro/shared`: `SETTINGS_HINT_SOURCES` (`["motion"]`) are settings a Settings input takes as a prompt clause rather than a field; `SETTINGS_SOURCE_TYPES` lists every setting. `isSettingsHintEdge(edge, consumerType, edges, typeOf)` tells a hint collector whether an edge brings the clause that applies (the last Motion wired), and `settingsSourceForType` finds the wired node of a kind. `SETTINGS_INPUT_CONSUMERS` for Generate Video and Generate Video Pro now include `motion`; a wired setting without a field has no `field`. `motion` leaves `HINT_EXEMPT_PARAMETER_TYPES` and joins `VIDEO_ONLY_PARAMETER_NODE_TYPES`.
  - `@nodaro/prompts`: `getParameterPromptHint` returns Motion's clause (`subtle` / `moderate` / `dynamic`; the bare term in compact mode).

- 778de30: `ownMotionHint(nodeType, data)` and `DEFAULT_OWN_MOTION`: the clause a video node's own Motion setting adds to its prompt ("dynamic motion"). Legacy Image to Video and Generate Video carry the setting, and Generate Video carries it in both modes; legacy Text to Video has none. An enabled setting with no step stored runs as `moderate`, the step the panel shows. The editor run, the prompt preview and the orchestrator all read this one rule. The editor used to skip it on Generate Video without a start frame, while workflow runs always applied it.
- 524c266: Transitions can declare their own options, and the wipe gains a Direction. A catalog row may now carry `options` (each `{ field, label, choices }`, `auto` first) and a `promptTemplate` with one `{<field>}` token per option; its `promptHint` is the template on every `auto` choice, so plain readers still see a finished sentence. The `wipe` row declares `WIPE_DIRECTION` (`wipeDirection`: `auto`, `left-to-right`, `right-to-left`, `top-to-bottom`, `bottom-to-top`, `top-left-to-bottom-right`, `top-right-to-bottom-left`). `composeTransitionHintFromConnections` takes the choices as `options.optionValues`, `renderTransitionBases` as a third argument, and `getTransitionPromptHint` as a second; a transition node's `wipeDirection` is read by `getParameterPromptHint`. New exports: `WIPE_DIRECTION`, `getTransitionOptions`, `TRANSITION_OPTION_FIELDS`, `readTransitionOptionValues` and the `TransitionOption` / `TransitionOptionChoice` / `TransitionOptionValues` types. The picker catalog publishes a row's options on that option as `params`, and the wire projection (`GET /v1/picker-catalogs/:nodeType`, the MCP `get_picker_catalog` tool) carries them at both detail levels — `@nodaro/shared`'s `ProjectedCatalogOption` and the SDK's `PickerOption` gain the optional `params`.

  **Prompt wording change (wipe):** the wipe's default description now reads "a clean straight edge sweeps across the frame" instead of "a clean diagonal line sweeps across the frame"; a chosen direction replaces that phrase (for example "a clean vertical edge sweeps across the frame from left to right").

  **Style (seven rows).** `debris-shower`, `garden-bloom`, `smoke-puff`, `sakura-petals`, `aurora-sweep`, `sand-storm` and `white-flash` each declare a **Style** — one `style` field shared by the styled rows, with each row's own looks as its choices. A styled row's `promptTemplate` is `{style}`: a choice's `phrase` is the row's whole description, so a style swaps the look rather than a phrase. `auto` is the row's DEFAULT look and is labelled with its name ("Full cover (default)"); every other id starts with its row's id (`debris-shower-light-sweep`), so a stored style never carries to another row, and a foreign or unknown id reads as the default. New exports: `TRANSITION_STYLE_FIELD`, `DEBRIS_SHOWER_STYLE`, `GARDEN_BLOOM_STYLE`, `SMOKE_PUFF_STYLE`, `SAKURA_PETALS_STYLE`, `AURORA_SWEEP_STYLE`, `SAND_STORM_STYLE`, `WHITE_FLASH_STYLE`. The looks (default first): debris-shower Full cover / Light sweep; garden-bloom Grow & part / Hedge doors; smoke-puff Engulf / Full cover; sakura-petals Swirling veil / Side sweep; aurora-sweep Sky glow / Veil; sand-storm Full cover / Light sweep; white-flash Flash / Overexposure. `white-flash`'s default look is a new description (a camera-flash pop to white that holds, then fades down to the second shot), so a white-flash pick with no style now renders it; its previous description is the Overexposure look. Each body is the text a tested take was generated from. On the canvas, a two-pick of two styled rows shows one Style control holding both rows' looks.

  **Prompt wording change (Style):** `debris-shower`'s default description is now its tested "Full cover" body (the old body stays available as the "Light sweep" style), and `white-flash`'s is its tested "Flash" body (the old body stays available as the "Overexposure" style). Every other styled row's default is its existing text — `aurora-sweep`'s is the body 1.26.1 already ships, and its pre-1.26.1 body returns as the "Veil" style — so picks with no style keep their words. No other row changes.

### Patch Changes

- d1c208e: Person picker: two ethnicity picks now read as one heritage phrase built from each entry's prompt text ("of mixed Slavic Eastern European and Mediterranean heritage"). They used to use the picker's short display labels, which put abbreviations such as "Mediter.", "Pacific Isl." or a bare "East" into the prompt.
- 028f3ef: Transition `double-exposure` gets a new description: the first subject becomes a crisp silhouette filled solid with the second shot while the rest of the first shot stays untouched around it, the silhouette holds for a clear beat with both pictures seen at once, then the first shot around it gives way to the second shot, and the shot ends on the second shot alone. The camera holds still. No other row changes.
- 00ff1cf: Transition `roll-transition` gets a new description. The picture makes one smooth, fast, blurred turn around its centre, the camera turning only around its lens axis; the second shot takes over during the turn, and the roll slows and stops with it level and upright. It turns one way only and stops once, with no swing back. No other row changes.
- 8d61db1: Transitions `channel-flip`, `display-wipe` and `color-invert` get new descriptions. Channel flip: the whole picture breaks into a brief burst of black-and-white static that tears the image, then the second shot snaps in, steady, like the next channel. Display wipe: the picture itself shrinks on a black field to a bright line and a dot, as if its power were cut, then a line snaps open into a rectangle of the second shot that grows until it fills the frame. Color invert flash: the colours of the whole picture turn to their photographic negative for a single beat, and when they snap back the second shot is in place. In all three the camera holds still. No other row changes.
- 8096ebe: Three cut transitions get new descriptions. `snap-to-black`: the first shot cuts straight to full black on a single frame, the frame stays black for a single beat, and the second shot cuts in at full brightness on a single frame. `jump-match`: the subject launches into a jump and the picture cuts to the new place at the height of the leap, the camera following the arc at the same speed and the subject at the same place in the frame, then the jump carries on and the subject lands in the new place. `match-cut`: the last picture of the first shot and the first picture of the second share one shape at the same place and size in the frame, and on the next frame everything around the shape has changed while the shape stays put, with no flash frame or zoom between them. Each still ends with the same anti-blend sentence. The other cut rows (`none`, `smash-cut`, `jump-cut`, `seamless-match`, `action-relay`) keep their text, and no label, picker description or lever wording changes.
- 5f0cbab: Two time transitions get new descriptions. `seasonal-shift`: the same view races through the seasons in fast motion, from the season of the first shot to the season of the second, with the camera and framing unchanged; the change flows across the whole picture and the shot ends still on the second shot's season. `flashback`: a soft warm wash and a faint ripple carry the picture from the present moment into an earlier moment of the same subject, which comes into focus like a memory, with the subject at the same place in the frame; the shot ends on the remembered moment with the ripple gone. Both rows keep their heading, which the renderer strips. `weather-shift` keeps its text, and no other row, label, picker description or lever wording changes.
- 255d9e0: Transitions `hologram-flicker`, `datamosh` and `jump-cut` get new descriptions. Hologram flicker: the first shot breaks into thin lines of cyan light that flicker out from the top down to black, then a bright scan line sweeps down and draws the second shot in flickering cyan lines that steady into natural colour. Datamosh: the first shot's pixels tear loose in square compression blocks and smear sideways, and the blocks pile up into the shapes of the second shot, still in the first shot's colours, until the true colours snap in block by block. Jump cut keeps its description and adds one sentence: no leap, run, lunge or motion blur between the two positions; the subject is in the old place on one frame and already in the new place on the next. In all three the camera holds still. No other row changes.
- 8d1e320: Transition `zoom-into-mirror` gets a new description. The camera pushes straight at a mirror in the frame; as the lens meets the glass the mirror's surface turns liquid and rings ripple out across the picture, and the camera keeps moving forward through the rippling surface into the second shot. The mirror keeps its own reflection until the lens touches the glass, and the shot ends in the second shot, still, with no ripples left. No other row changes.
- 3bae2cb: Transition `fast-forward-day-night` gets a new description. The view stays the same with the framing locked while hours pass in seconds: light and shadows sweep across the scene, daylight warms to dusk and fades to night, lights come on, until the picture matches the end frame. `fast-forward-night-day` keeps its text. No other row changes.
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
- Updated dependencies [43ea304]
- Updated dependencies [f801037]
- Updated dependencies [9377f6e]
- Updated dependencies [693baee]
- Updated dependencies [f801037]
- Updated dependencies [d127205]
- Updated dependencies [524c266]
  - @nodaro/shared@3.15.0

## 1.27.1

### Patch Changes

- 18e57da: Sharper character picker photos. Every Person and Styling picture that was narrower than 250px is now twice its size (upscaled). A caption baked into the picture is cropped away, and the original transparency (rounded corners, soft edges) is kept. They stay sharp on picker cards and when enlarged.
- Updated dependencies [ed74c76]
- Updated dependencies [b06881d]
  - @nodaro/shared@3.14.1

## 1.27.0

### Minor Changes

- 029f594: Picker options now come with their pictures. Every option that has a picture carries an absolute `imageUrl` in `GET /v1/picker-catalogs/:nodeType`, `GET /v1/catalogs` and the MCP `get_picker_catalog` tool: the photos of the Person, Styling, Held Prop, Material and Animal pickers and the art of the music and voice pickers, served by the installation itself on its public address, plus — on Nodaro Cloud only — a still of each look picker's rendered preview from the Nodaro CDN. An option without a picture has no `imageUrl`. Person and Styling also return `sections`: the topics their settings are grouped under, in order, each with its round picture. The directory (`GET /v1/picker-catalogs`) adds `imageCount` per picker.

  - `@nodaro/shared`: `ProjectedCatalogOption.imageUrl`, `ProjectedCatalog.sections`, `ProjectedCatalogSection`.
  - `@nodaro/prompts`: the picture maps move here (`CHARACTER_ART_FILES`, `SOUND_ART`, `SOUND_ART_FILES`, `LOOK_PREVIEW_SETS`) with their path helpers, `STYLING_DIMENSION_SECTIONS`, and an `images` option on `projectPickerCatalog`, `projectAllCatalogs` and `summarizePickerCatalogs` (`imageCount` on `PickerCatalogSummary`).
  - `@nodaro/sdk`: `PickerOption.imageUrl`, `PickerCatalog.sections` (`PickerCatalogSection`), `PickerCatalogSummary.imageCount`; the same on the `catalogs` types. `client.catalogs.list()` now returns `CatalogsListResponse` — `{ curated, packs, version, data? }` — which is what the server has always sent: `data` is absent when the deployment registered no catalog packs.
  - `@nodaro/cli`: `nodaro pickers list` shows how many options of each picker have a picture.

### Patch Changes

- fe35884: Transitions `sun-glare`, `lens-crack` and `lightning-flash` get new descriptions. The glare floods the lens from one corner until the picture washes out, then clears to the second shot; the crack spreads into a web of fracture lines on the lens while everything behind it stays whole; the lightning bolt's flash turns the whole picture white and the second shot appears as the white fades. The camera and framing stay put in all three. No other row changes.
- 6bfd179: Transitions `building-explosion` and `vehicle-explosion` get new descriptions. The largest structure in the frame (or a vehicle in it) explodes, and its dust (or flame, then smoke) fills the whole picture while the camera and framing stay put; the second shot appears only as it clears. No other row changes.
- 9f90e8c: Transitions `zoom-into-book`, `pull-out-reveal`, `zoom-into-mouth`, `walk-through-door` and `mask-transition` get new descriptions. Each names one steady camera path (no turning, tilting or rolling), says where the shot ends (inside or in the second shot, fully resolved, with nothing of the portal left) and pins the mechanism: the camera heads for the book's page from the start; the whole first shot shrinks into a framed picture inside the second; the mouth's interior stays a plain darkness; the change of place happens at the doorway itself; a dark foreground shape passes close to the lens and is gone once the second shot appears. No other row changes.
- 79609a9: Transition `shockwave` gets a new description: a flash at the centre of the frame bursts into a sharp, bright ring that races past every edge in a moment, trailing motion blur and warping the picture as it goes, with the second shot only inside the ring and the first only outside it. The camera and framing stay put. No other row changes.
- Updated dependencies [029f594]
  - @nodaro/shared@3.14.0

## 1.26.1

### Patch Changes

- 545293b: Transitions `sand-storm`, `paint-splash`, `aurora-sweep` and `vortex-swirl` get new descriptions. The three element rows cover the whole picture from the front with the material (sand, paint, aurora light) while the camera and framing stay put, then clear to reveal the second shot, ending with none of the material left. In `vortex-swirl` only the first subject twists into a narrow column at its place in the frame, and the column unwinds into the second subject while the frame stays level. No other row changes.

## 1.26.0

### Minor Changes

- e379928: Picker catalogs: add Bare Face makeup, At-Home Casual outfit, Bathroom and Car Interior settings, and Natural skin texture.

### Patch Changes

- 0e7624c: Transitions `dissolve-to-mist`, `water-splash`, `pixelate-reform` and `polygon-shatter` get new descriptions: the first subject itself becomes the material (mist, water, square blocks, flat-shaded chunks) at its place in the frame, the camera and framing stay put, and the material reforms into the second subject at the same place as the second shot appears behind it. The old bodies let the effect happen around the subject or turned the change of setting into a crossfade. No other row changes.
- Updated dependencies [161a68a]
- Updated dependencies [02a08ae]
- Updated dependencies [e379928]
- Updated dependencies [7872bd7]
  - @nodaro/shared@3.13.0

## 1.25.1

### Patch Changes

- 9858cb8: Transition `rewind` gets a new description: reverse motion: the actions just seen are undone exactly as they happened, in reverse order and at the same pace, the subject retracing each step to where it began, ending on the end frame. The old text's water, debris and VHS imagery leaked into takes as invented props. It stays a timed transition (not a cut).
- Updated dependencies [e9fe83a]
  - @nodaro/shared@3.12.1

## 1.25.0

### Minor Changes

- 6caa3f2: Camera Motion picker: every option now sends its lab-approved wording.

  The remaining 19 `camera-motions` options take the injections approved in the
  Camera Motion Lab — each tested on Seedance 2.5 from a base frame built for its
  family: static, handheld, steadicam, handheld vlog, gentle drift, parallax,
  dutch angle, full 360 spin, Ronin glide, serpentine track, POV walk, aerial,
  helicopter, fly over, POV, rack focus, screen tap, phone flip and over the
  shoulder. The texture moves (handheld, steadicam, vlog, drift) carry an
  explicit hold-position clause, the transitions describe only what the frame
  does, and POV holds a walking pace. All 64 buildable options now send approved
  wording; `auto`, `boom-up` and `boom-down` are unchanged (never built).

  The compact terms of `screen-tap` and `phone-flip` no longer name a physical
  trigger ("finger-tap", "phone"): the model drew one into the scene.

- e3bd84c: Transition wording round 2.

  - `aging` and `zoom-into-mouth` have new descriptions. Aging now reads `the subject visibly ages forward - fine lines deepen into wrinkles, hair greys to silver, posture settles - while the framing stays unchanged`; zoom into mouth no longer mentions the throat (`… and the camera passes through into the new scene …`).
  - A cut (every picked transition `instant`) with position `full` no longer adds "the transition spans the entire clip" — a single-frame cut spans nothing. `start` / `middle` / `end` on a cut, and every position on a non-cut, are unchanged.
  - `composeTransitionHintFromConnections` takes an optional sixth argument, `{ scope: "shot" }`, for a hint folded into one shot's time window of a multi-shot prompt: the position clause then says "of this shot" instead of "of the clip" (`the transition occurs in the middle of this shot`). Without it the wording is unchanged. New exported types `TransitionHintScope` and `TransitionHintOptions`.

### Patch Changes

- ae2594b: Transition `freeze-frame-jump` gets a new description: all motion stops mid-action and the picture holds still for a beat; only then does it jump to the same view hours or days later, everything in new positions, and motion resumes. It stays a timed transition (not a cut), so its duration and intensity levers are unchanged.
- 91bf43d: Transition timing wording.

  - Intensity `natural` on a transition now reads `with natural timing` (was `with natural unhurried timing`). Character FX keeps its own `with natural unhurried timing`. A cut still drops the intensity clause.
  - With `{ scope: "shot" }`, position `full` on a transition that is not a cut reads `the transition spans this entire shot` instead of `the transition spans the entire clip`. Without the option the wording is unchanged, and a cut with `full` still adds no position clause.

## 1.24.0

### Minor Changes

- d0b5ee5: Transitions in a video prompt now carry their full description. Every picked transition renders as `<term> (<hint body>)` — e.g. `whip pan (the camera whips sideways at high speed, …)` — in both hint modes and on both paths: `composeTransitionHintFromConnections` (the canvas Transition node, Studio's transition clauses) and the direction registry's `transition` fold used by `composeVideoPromptText` (via the new exported `renderTransitionBases`). The term alone was not enough for video models to perform the transition. A leading `"<label>:"` heading in the hint is dropped so the term is not said twice, and a comma-separated item that only restates the term is removed (`none` no longer says "hard cut" three times). Position, duration and intensity still follow the parentheses.

  Cuts now read as true hard cuts. When every picked transition is instant (`none`, `snap-to-black`, `match-cut`, `smash-cut`, `seamless-match`, `jump-cut`, `jump-match`, `action-relay`), the first parentheses end with the new `INSTANT_CUT_CLAUSE` ("an abrupt single-frame hard cut, no dissolve, crossfade or superimposition; the two images never blend"), once. The intensity clause is now dropped for an all-instant pick, like duration: it describes a transition's timing, and "with natural unhurried timing" on a match cut made video models render a dissolve. A mixed pick (a cut plus a non-cut) gets no anti-blend clause and keeps its levers.

## 1.23.0

### Minor Changes

- 0ea567d: Transitions: instant (cut) rows take no duration.

  `Transition` gains an optional `instant?: boolean`, set on the eight rows whose mechanism is a cut — `none` (hard cut), `snap-to-black`, `match-cut`, `smash-cut`, `seamless-match` (invisible cut), `jump-cut`, `jump-match` (match cut on a jump) and `action-relay` (match cut on action). New export `isInstantTransition(id | ids)` — true when the id (or, for a multi-pick, EVERY picked id) is instant; unknown / `auto` / empty are false.

  `composeTransitionHintFromConnections` now drops the duration clause ("lasting approximately 1 second", including `instant`'s "occurring instantaneously") when every picked transition is instant: a duration on a cut made video models render a dissolve. Position and intensity clauses still apply. A mixed pick (a cut plus a non-cut) keeps its duration. Consumers (the canvas transition picker, Studio) can read `isInstantTransition` to hide the duration lever for these rows.

  `PickerOption` gains `instant?: true`, carried on the transition picker catalog's cut rows (`getPickerCatalog("transition").options`), so a client that reads only the wire catalog (`/v1/picker-catalogs/transition`) can hide the Duration lever for cuts. The field is absent on every other row and catalog; a row a catalog pack adds carries it only when the pack's own option does.

## 1.22.0

### Minor Changes

- a48b462: `edit-plan` (podcast editing) registers in `NODE_PROMPT_FIELDS` with its
  `instructions` field as the affix-capable prompt, so `promptPrefix` /
  `promptSuffix` wrap the editing instructions across every prompt surface.
  Additive.
- d4b3145: New Generate Video factory preset `generate-video/edit-video` (group "Video Editing"): Seedance 2.5 with Aspect ratio `adaptive` and Auto duration (`-1`) — the shape the provider requires to edit a wired reference clip — shipping only pre & post text (`edit {video:1} as follows:` + a keep-everything-else-unchanged tail), so the user's own sentence is the whole prompt.
- 6ad3d61: Instagram scraper node: shared vocabulary (`instagram-scrape.ts` — modes, tiered credit ids reusing the analysis multiples, featured text/image/video outputs, target splitter, `instagramScrapeCreditIdFromNode`), the shared scraper handle-typing branch now covers `instagram-scrape`, and `@nodaro/prompts` adds `POST_CONTENT_ANALYSIS_SYSTEM_PROMPT` (the organic-content twin of the ad-analyst prompt, same output shape) so scraper nodes can run a content-analyst pass.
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

### Patch Changes

- d1c71f3: Apply catalog exclusions to auxiliary dimensions and keep curated defaults within the offered choices.
- Updated dependencies [e37fe27]
- Updated dependencies [81be5f2]
- Updated dependencies [a3e000a]
- Updated dependencies [65b4cdd]
- Updated dependencies [f75ebfe]
- Updated dependencies [00ac720]
- Updated dependencies [2263cf6]
- Updated dependencies [a48b462]
- Updated dependencies [dcaaa20]
- Updated dependencies [a7774fc]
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

## 1.21.0

### Minor Changes

- e5a3719: Correct character motion catalog copy, add everyday and accessible movements, bind animal and object recipients, preserve literal reference names, and expose authored sequence diagnostics and discovery metadata. Existing motion IDs remain resolvable.

### Patch Changes

- ed142b9: Character Motion: an unwired Partner is one person, not several. `composeCharacterMotionHintFromConnections` used to substitute the fallback at every occurrence, so a hint that names the partner up to five times read as several different referents ("dips another person backward, one arm supporting another person's back as another person arches the spine"). The fallback is now introduced once per TARGET and referred back to afterwards ("that same person"), across all three picks of that target's sequence and in compact mode alike; possessives follow ("that same person's back"). Multiple targets keep performing a separate copy of the sequence, so each copy introduces its own partner — sharing one across the "; separately, " clauses would have described two performers bridal-carrying the same person at once. Animal and object `counterpart` recipients get the same treatment, per referent, so two picks naming different animals keep their own introductions; a definite recipient noun ("the held object", "the ducks") repeats verbatim because it already names one referent. A wired Partner name is unchanged — every occurrence is still the name, byte for byte.

  Five moves whose own text ends with the subject out of view — `dragged-out-of-frame`, `dash-across-frame`, `walk-off-waving`, `walk-past-camera`, `lean-into-frame` — now declare `endVisibility: "out-of-frame"`, so the advisory sequence diagnostic can warn when another move follows them. `shuffle-cutting-shapes` shows "dances the Melbourne shuffle" as its short term instead of "shuffles and cuts shapes", and `scratch-at-door` presses the fingertips rather than flat palms to the door so the fingernails can rake it.

- Updated dependencies [e5a3719]
- Updated dependencies [d552b19]
- Updated dependencies [56249e3]
- Updated dependencies [14ef0be]
  - @nodaro/shared@3.11.0

## 1.20.0

### Minor Changes

- 3086f29: New **Character Motion** parameter picker (`character-motion`): what the subject does across a clip — entrances, turns, head and hand gestures, walks, runway, dance, expressions, camera interaction, stylized combat, athletics, falls, posture shifts, everyday actions, vehicles and animals, two-person moves, idle life, stage performance and uncanny movement. Up to three picks compose an ordered sequence joined with "then"; a wired `target` names the subject and a wired `partner` names the second person ("another person" when unwired); `position` and `pace` add timing. `@nodaro/prompts` exports the catalog, its timing scales and `composeCharacterMotionHintFromConnections`; `@nodaro/shared` adds the node type, its app-input field, its i18n catalog id, `VIDEO_ONLY_PARAMETER_NODE_TYPES` and `EXECUTION_GRAPH_COMPOSED_PARAMETER_TYPES`.

### Patch Changes

- 363a5a1: `ideogram-reframe` is retired: the provider stopped serving the model (every task failed upstream), so it leaves the model catalog, `IMAGE_I2I_PROVIDERS` / `MODELS_WITH_REFERENCE_IMAGE_SUPPORT` / `IDEOGRAM_PROVIDERS` / `SEED_SUPPORT` / `RENDERING_SPEED_SUPPORT`, and the prompt-wizard category descriptions. For an aspect-ratio change with AI fill use `nano-banana-edit` with the target `aspectRatio`.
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

## 1.19.0

### Minor Changes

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

### Patch Changes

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

- Updated dependencies [0114b68]
- Updated dependencies [a8e6d21]
  - @nodaro/shared@3.9.0

## 1.18.0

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

- e1280b7: Scene3D layout-reference doctrine: `SCENE3D_LAYOUT_REFERENCE_SCOPING_LINE`, `buildScene3DLayoutScopingLine`, `renderScene3DLayoutScopingLine` and `hasScene3DLayoutScopingLine` — the scoping caption a Scene3D clay render needs when it is attached to a video model as a reference (what it is FOR: positions, occlusion, framing, camera angle and motion, cuts, timing; what to IGNORE: the grey clay look, placeholder colours, materials, lighting, empty background), built as a rail caption for `referenceVideoCaptions[N]`. Plus `buildScene3DUnreferencedFiguresWarning` (`scene3d_unreferenced_figures`): every figure that must look real needs its own character reference, or it inherits the clay look.
- 7caeaec: Scene3D layout-scoping doctrine gains its APPLICATION, not just its wording: `scene3DLayoutVideoCaptions` (the rail-caption array for a set of located clay references, index-aligned with the reference video list) and `appendScene3DStillScopingLines` (the rendered line for an image seat, which has no caption seat), plus the `Scene3DLayoutReferenceSeat` shape they read.

  Both were previously private to the orchestrator, which meant the canvas could only re-implement them — and a rule re-implemented is a rule that drifts. Locating a clay reference is still per-engine (the graphs differ); saying what to do about one now happens in exactly one place, so a caption cannot mean one thing on a workflow run and another on the same node's Run button.

### Patch Changes

- Updated dependencies [9d19c35]
- Updated dependencies [15c8b12]
- Updated dependencies [42d48e0]
- Updated dependencies [36f8d20]
  - @nodaro/shared@3.8.0

## 1.17.2

### Patch Changes

- Updated dependencies [32493ee]
  - @nodaro/shared@3.0.0

## 1.17.1

### Patch Changes

- 2c1f0b2: Add the versioned Scene3D wire contract, deterministic edit operations, and typed SDK inputs/results for 3D scene generation, editing and composition rendering. Register scene authoring prompt fields for consistent canvas and workflow execution.
- Updated dependencies [2c1f0b2]
  - @nodaro/shared@2.27.0

## 1.17.0

### Minor Changes

- 88a6e05: `described-references.ts` — the one place either lane phrases what a reference IS. `renderDescribedReferenceLines` renders a `DescribedReference` as `<Name> — <description>.`, `renderReferenceCaptionLines` renders video/audio rail captions as `@video_N: <caption>.`, and `appendReferenceLines` joins either onto an assembled prompt the way the active reference format joins its own trailing directives. Both lanes honour `ConnectedReference.descriptionOverride` as the reference's identity description for this run — filling the slot a legacy bullet (and the hybrid extras clause) already has, and adding one binding-subject line where a hybrid role phrase has none. `buildImagePrompt` and `resolveVideoReferenceCore` take described references on their own, so a prompt whose cast has no entities yet still assembles. Absent → byte-identical output.

### Patch Changes

- Updated dependencies [88a6e05]
  - @nodaro/shared@2.23.0

## 1.16.0

### Minor Changes

- b47bd25: Adult output CHANGES in this release — supersedes the "Adult output is unchanged" note from the minor-age floor changeset, which ships in the same version.

  Sixteen picker-catalog hints are reworded to describe the garment or the look rather than exposed skin (person: `bust-very-full`, `silhouette-hourglass`, `waist-defined`, `lip-state-glossy`, `lip-state-parted`, `lip-state-bitten`, `texture-glistening`, `texture-shower-fresh-wet`, `texture-dewy`, `texture-baby-soft`, `eye-state-staring-camera`, `feature-bare-shoulders`, `feature-midriff-visible`; styling: `state-fitted`, `state-wet`; pose: `biting-lip`), plus the hard-coded midriff+navel fold clause. Both `promptHint` and `term` change on every reworded entry. Two entries the replay harness could not validate (`eye-state-half-lidded`, `feature-collarbone-visible`) keep their current wording. A cross-catalog de-stack now emits at most one "cropped" clause per subject.

  The minor-age floor did not narrow: `RETIRED_ADULT_ONLY_HINT_STRINGS` keeps every pre-rephrase string in the strip set, so a client still on an older `@nodaro/prompts` (client-assembled seed prompts) is stripped exactly as before, and the new wording is a live needle too. Thin clients should bump to this release and re-validate any prompt snapshots.

### Patch Changes

- 7ba3b9e: Reword the two `person` picker hints the original W1-b rephrase (2026-09-01 app-reports triage) left byte-identical — `eye-state-half-lidded` and `feature-collarbone-visible` — because the replay harness could not confirm their approved rewording rendered on the model (0/10 and 0/22). A follow-up staging replay found wordings that DO render, approved 2026-09-03: `eye-state-half-lidded` now reads `"with drowsy, partly closed eyes, the lids sitting low over the iris"`, and `feature-collarbone-visible` now reads `"with an open neckline that leaves the collarbones uncovered"`. `label`, `description`, `term` and `adultOnly` are unchanged on both entries.

  The minor-age floor did not narrow: both entries' pre-rework `promptHint` strings were already in `RETIRED_ADULT_ONLY_HINT_STRINGS` (added alongside the rest of W1-b's flagged hints as "harmless double coverage" at the time), so a client still on an older `@nodaro/prompts` is stripped exactly as before, and the new wording is a live needle too via the same `adultOnly` derivation.

- 5955108: Fix `texture-shower-fresh-wet`'s `promptHint` to carry the `"with "` lead-in every other independent-dimension skin-texture hint uses (`"with fresh, water-dappled skin as if just out of the shower"`), so it no longer joins mid-fragment as "…sheen on the skin, fresh, water-dappled skin…". `term` and `label` are unchanged.
- Updated dependencies [94d22ab]
- Updated dependencies [bb58724]
- Updated dependencies [14f930d]
- Updated dependencies [14f930d]
- Updated dependencies [bb58724]
- Updated dependencies [7810119]
- Updated dependencies [bb58724]
- Updated dependencies [bb58724]
  - @nodaro/shared@2.21.0

## 1.15.0

### Minor Changes

- 5a67501: Minor-age floor (Layer 1): catalog entries across the person, styling, mood, pose, and photo-genre families carry an `adultOnly` flag (survives pack projection). `isMinorAge()` is an adult allow-list — custom age under 20, teen buckets, and minor-implying types are minors by default, so a new age id starts inside the floor. The person and styling fragment collectors drop `adultOnly` entries for a minor subject at the point each hint is resolved. `getAdultOnlyIds()` exposes the flagged id set (drives the picker-ui hide+clear); `getAdultOnlyHintStrings()` exposes the flagged prompt-hint strings (drives the backend prompt policy that strips them from free text). `applyMinorAgeFloorToPickerValues()` is a picker-value post-filter for analyzer/import paths.

  Adds two exports for the free-text case, where a client sends an already-assembled prompt and no structured picker value survives: `getMinorAgeHintStrings()` (the prompt hints of every minor age entry and every minor-implying type, read through the pack-composed catalog funnel) and `containsMinorAgeHint(text)` (those hints word-bounded, plus a numeric age below 20 in any shape `buildAgeFragment` emits, plus "in their teens"). Deliberately never a bare-word check — a prompt that merely mentions a child is not a minor-subject prompt.

  `containsMinorAgeHint(text)` also reads the colloquial spellings a human or an LLM writes rather than the ones `buildAgeFragment` emits — `aged 12`, `age 12`, `at the age of 12`, `12yo`, `12 y.o.`, `12 y/o`, `12 yr old`, `12-yr-old`, `12yrs old`, `12 years of age` — all on the same `< 20` cut.

  Adds `buildNeedleAlternationSource(needles)`: the word-bounded needle matcher both layers of the floor build from, with each phrase's tokens joined by `[\s-]+` so a catalog phrase is matched however the carrying text spaced or hyphenated it (still requiring at least one separator, so it never widens into a substring rule). `ADULT_SWEPT_CATALOG_IDS` and `FLOORED_PICKER_KEYS` are exported, the latter derived from the former so the picker-value strip list can never be a subset of the flag sweep.

  Adult output is unchanged.

### Patch Changes

- Updated dependencies [1e9e962]
- Updated dependencies [158b2e6]
- Updated dependencies [c6be4ac]
- Updated dependencies [4c5dedb]
- Updated dependencies [703d5ae]
  - @nodaro/shared@2.20.0

## 1.14.0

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

- ed4a723: `buildMultiPickerAnalyzerSpec` now returns `otherPickersLegend` — a compact, id-free list of the pickers NOT wired into the spec (names + dimension labels). The image analyzer (`describe-to-picker`) feeds it to the LLM so a gap can be attributed to the picker it truly belongs to (e.g. an era or setting attribute) instead of being forced into a wired picker's catalog, which was polluting the person/styling gap feedback.
- e11c818: Close analyzer-reported picker-catalog gaps: add a Central Asia regional-aesthetic group (person), workwear-overalls / chapan / caftan outfits (styling), a held work-gloves prop, an early-color-photo (autochrome) style, and an open-air-market setting. Enable layered headwear (single-select → up to 2, e.g. a sun hat over a turban). Each new entry ships full label + description translations across all 11 non-English locale sidecars.
- Updated dependencies [e11c818]
- Updated dependencies [d693fbe]
  - @nodaro/shared@2.19.0

## 1.13.0

### Minor Changes

- 1c2c224: Sectioned prompt shape — the LOOK clauses leave the prompt body for a trailing `[style]` block, on both surfaces. An assembled prompt is now `<body>\n\n[style]:\n<film line>\n<scene line>`: the body carries the user's prose, the subject fold, the whole MOTION direction family and the structured fragment last; the section carries every look clause, film line first. Folded inline, a broad direction buried the shot — a dozen grade/lighting/era sentences in the same register as the action, with nothing telling the model which was which. The section says it structurally instead.

  `prompt-style-section.ts` owns the grammar and exports it whole, so a client preview renders the same bytes the server does: `STYLE_SECTION_HEADER` (exactly `[style]:`, lowercase, never indented — the video reference resolver collapses 2+ horizontal spaces unanchored), `partitionStyleClauses` / `styleSlotFor` / `asBodyClauses` for the body-vs-look split, `styleSectionFromClauses` and `renderStyleSection(direction, { surface, mode })` for the block, `composeSectionedPrompt` for the whole prompt, and `sectionedClauseCosts` for the shed budget. The film/scene grouping is a `styleGroup: "film"` column on `DIRECTION_FIELDS` (`cameraFormat`, `colorLook`, `style`, `era`, `cameraFormatId`, derived as `FILM_STYLE_KEYS`) — one definition, and the line order falls out of table order. `renderDirectionHintClauses` is `renderDirectionHints` with the row attached; the plain renderer is now its `.text` projection.

  The body/section boundary IS the registry's `family` column, the same column the video verbosity policy splits on: camera motion is part of the shot prose, not the look, so the whole motion family stays inline. Coupling the two is deliberate — a row cannot be shot prose for one and look for the other.

  ZERO look clauses (none selected, all shed, or all deduped away) emits no header and no extra newline, so the verbatim-and-untrimmed no-op is byte-identical: zero hints AND zero section returns the caller's prompt unchanged, `undefined` included, which is what the routes' `composed !== prompt` guard reads. When the section IS present the prompt is trimmed even if the body gained nothing, and a blank body drops the gap with it rather than opening on a newline.

  Shedding is unchanged in ORDER — one flat list, tail-first, look clauses before subject — but list position is no longer string position, so `keepableDirectionHints` takes an optional exact per-clause cost array. A flat "clause + separator" charge under-prices the clause that holds the 11-byte header and over-sheds past it; both composers now pass composed-length deltas, computed once and only on the overflow path.

  `buildImagePrompt`'s hybrid line-initial capitalizer stops at the header, which would otherwise rewrite it to `[Style]:` and capitalize every catalog clause under it.

  THE SECTION HAS NO TERMINATOR, so every assembler downstream of the composer is section-aware or its text reads as one more look clause. Scene content is SPLICED into the body ahead of the section — `insertBeforeStyleSection` (with `splitStyleSection` and `endsInsideStyleSection` alongside it) is what the hybrid image path, the video reference resolver and the legacy character-description wrapper now use for their trailing role phrases, element directives and descriptions. The splice is length-preserving, so the shed arithmetic is untouched, and the look tail stays last. The self-labeling control lines stay at the end instead and close the header's scope with a blank line: `Style:` / `Avoid:` on the image side, and `@nodaro/shared`'s `applyVideoNegativePrompt` on the video side, through its new `videoNegativeSuffix(negativePrompt, base?)` — omit `base` for the widest form, which is what a caller reserving room before the prompt exists (the backend's `effectiveVideoPromptCeiling`) must budget. A prompt with no section keeps its exact previous bytes on every one of those paths.

### Patch Changes

- Updated dependencies [1c2c224]
  - @nodaro/shared@2.18.0

## 1.12.0

### Minor Changes

- d1b83cd: Resolve creature and object `@-mentions` inline, and suppress their trailing
  canonical fallback.

  `buildImagePrompt`'s hybrid Phase 0 gains a wired-entity pass that runs after
  the character, location and image passes — precedence `character → location →
image → creature → object`, enforced by pass order plus a creature-first slug
  map, so a name claimed by an earlier kind never reaches a later one.

  A mentioned `wired-creature` / `wired-object` renders its role phrase INLINE at
  the typed position ("the creature from reference image D"), takes its role from
  the token's 3rd segment → the node's `defaultRole` → the source default, honors
  the `~lock` / `~nolock` sentinels, and carries its identity-lock line and
  `elementInjection` exactly once. The bound URLs are fed to
  `renderObjectCreatureCanonicalHybrid`'s covered set, so the reference no longer
  renders a second time as a dangling trailing line after the style hints — the
  double-render this leg exists to remove.

  The pass is gated on token presence, so every mention-free prompt keeps its
  exact branch and byte output, and the legacy reference format is untouched
  (an `@name:N` token stays literal text and the entity attaches as it does today).

  Like the character, location and named-image resolvers, the entity pass splices
  through `spliceMentionPhrase`, so an entity chip's own trailing space cannot
  leave a doubled space at the seam where the model is being told what the
  reference is.

- fc51a97: Truncation ordering: over a provider's image-prompt cap, `assembleImageInput` now sheds its own direction-folded hint clauses — from the END of the fold order — instead of letting `buildImagePrompt`'s order-blind tail clamp decide. Reference directives and the role phrases that bind them, `@`-mention-resolved text, the user's prose, the `structured` fragment and the appended `Style:`/`Avoid:` lines all outrank a hint and now survive a maximal `direction` on a low-cap model (seedream = 3000 chars); the tail clamp remains the last resort for a body that overflows with zero hints left. Under-cap assemblies are byte-identical — the first pass folds every hint, so shedding only ever runs on an over-cap prompt, and a caller with no `direction`/`structured` still takes the exact no-op path. New export `buildImagePromptWithOverflow` returns `buildImagePrompt`'s byte-identical result plus `overflowChars`, the number of characters the cap forced off the tail.
- 2f48344: **A location mention is a PLACE, not a backdrop.** `locationModeToRole`'s `identical` branch — which is `DEFAULT_LOCATION_USAGE_MODE`, i.e. what a bare `@old-library:1` and every un-roled location mention resolve to — still hardcoded the role `"background"`. That is the exact word `DEFAULT_LABEL_BY_SOURCE["wired-location"]` stopped emitting on 2026-08-05: `roleToPhrase` renders it as `"the background from reference image B"`, and image models read that as _paste this behind the subject_. Measured on gpt-image-2 (one character + one location, 4 draws per arm, only the role word varying), every `background` draw came back a cut-out composite — an indoor-lit subject over the location, no cast shadow, no ground contact, the asked-for action ignored; with `location` the subject rendered inside the scene under one sun. The source default was fixed then, this branch was missed.

  **This changes live prompt bytes**: an identical-mode / un-roled location mention now assembles `"the location from reference image B"` where it previously assembled `"the background from reference image B"`. Both defaults now read from `defaultRoleForSource("wired-location")`, so they cannot drift apart again. Nothing else moves — `"background"` remains a curated pick in `REFERENCE_ROLE_PRESETS["wired-location"]`, an explicit `@old-library:1:background` token renders the backdrop wording unchanged, the `style` / `layout` modes are untouched, and the legacy reference format (which never emitted role phrases) is byte-identical.

  Legacy keeps its own background/setting wording ON PURPOSE, in **both** places it appears: `locationModeDirective`'s `identical` branch (`use as the background/setting — match the location exactly.`) and the unmentioned-ref path, where `buildNonCharacterDirectives` labels every `wired-location` ref `"location"` and `"location"` is a member of `BACKGROUND_LABELS`, so `buildIdentityDirective` emits `— use as the background/setting.` Legacy is the documented revert lever (`backendHybridRoles()` → false on `IMAGE_REFERENCE_FORMAT=legacy` or `NODE_ENV=test`; hybrid is the production default), so its job is to restore the previous bytes exactly — rewording it would defeat the lever. The measured harm was also narrower than the word: it was the ROLE NOUN standing alone in `"the background from reference image B"`, not a full-sentence directive that names the location in the same breath.

  **Location references now honor `ConnectedReference.defaultRole`.** The field is on the wire schema for every source, and the character and named-image mention paths have always read it (`resolveDefaultRole`) — but the location mention resolver and the location canonical-fallback renderer read only the usage mode, so a caller's ref-level role was silently dropped. It is the ONLY channel a location has for a custom default role: a location mention's 3rd segment is a bucket/variant _or_ a role, so a caller cannot pin a per-mention role and keep the canonical image. A new `resolveLocationRole` is the single source of truth for the chain — per-mention token role → per-mention token mode **when it is role-bearing** → the ref's `defaultRole` (slug-normalized, so `empty-background` still hits its special phrase) → its `defaultUsageMode` → the source default — and BOTH location paths run it, so the same wired location can no longer phrase itself one way mentioned and another way unmentioned. An explicit token role or a role-bearing token mode (`style` / `layout`) still wins; the directive-only modes fall through, because `identical` IS `DEFAULT_LOCATION_USAGE_MODE` (the un-roled state) and `none` says nothing about what the reference is — and since the location pill's `renderText` emits a mode segment whenever the attr is set, an ungated mode step would have let a round-tripped `@old-library:1:identical` suppress the ref-level role on the majority of real tokens. That is the rule the character chain already applies to its own directive-only segments, run through the same `REFERENCE_ROLE_PRESETS` membership test (`roleBearingLocationMode`), so no hardcoded mode list can drift. A reference with no `defaultRole` assembles byte-identically to the previous derivation, `:identical` and `:none` included (pinned). Hybrid only — the legacy reference format renders location mentions as display names under mode-keyed directive bullets and has no role-phrase vocabulary at all, so there is no seam for a role to land in (pinned by a byte-identical legacy guard, matching how the character `defaultRole` work treated legacy).

  **No more doubled space at a resolved mention.** An editor serializes a mention chip as its token plus its own trailing space and the prose after the chip carries the space the author typed, so `@panda:1  and @panda2:2 …` assembled to `"the person from reference image A  and reference image C …"` — the doubled space landing exactly where the model is told what the reference is. The video core never showed it because every return of `resolveVideoReferenceCore` runs `resolveReferenceTokens`, whose `[^\S\r\n]{2,}` collapse tidies the gap; the image path had no such tidy. Every hybrid image mention splice now goes through one primitive that collapses the horizontal whitespace on either side of the seam: the three `@`-mention resolvers (character, location, named image) **and** the `{image:N:label}` positional-pill expansion — `buildRefPillNodes` appends its own trailing space to every pill it builds, the positional `imageRef` node included, so `a man wearing {image:1:hat}  in the park` is the ordinary shape and expanded to `"…the hat from reference image A  in the park"` on exactly the same seam. Scoped to the seam on purpose: a run the author double-spaced elsewhere in their prose is left alone, newlines and `\n\n` block separators are never touched (the class is `[^\S\r\n]`, not `\s`), line-initial indentation is structure rather than a seam so the leading collapse is anchored behind prose on the same line (`(?<=\S)`) and a mention that opens an indented line keeps its indent verbatim, and an already-single-spaced prompt is byte-identical. The legacy resolvers are untouched — the legacy character resolver is shared verbatim with the video path.

- c3fa6a4: New `subject` prompt channel — the platform-owned counterpart of `direction` for WHO is in the shot. `subject-registry.ts` carries the ordered table (`SUBJECT_FIELDS`), the derived wire vocabulary (`SUBJECT_KEYS` — every Person and Styling field, `customAge`, and the `heldProp` / `material` / `animal` props), the exported fold order (`SUBJECT_FOLD_KEYS`), the bounds (`SUBJECT_ID_MAX_CHARS` / `SUBJECT_ARRAY_CEILING`, defined AS the direction constants so one literal governs both channels), and the renderer `renderSubjectHints(subject, { surface, mode })` — exported so a client's "will inject into prompt" preview renders the exact server output instead of re-implementing the fold. Verbosity is a threaded parameter: `SUBJECT_IMAGE_HINT_MODE_DEFAULT` = full clauses, `SUBJECT_VIDEO_HINT_MODE_DEFAULT` = compact terms.

  The wire is a FLAT bag of the platform's own field names, and the flatness is load-bearing: the styling builder reads the Person field `lipState` to suppress its `makeup-bold-lips` twin, a dedupe that only fires when both catalogs fold off ONE shared value map. The Person and Styling rows are therefore `kind: "group"` — they receive the whole normalized bag and return ONE comma-joined clause each (their builders emit fragments, which would read as "a woman. in her 30s. East Asian." through the `". "` prompt-hint join). `preText` / `postText` are deliberately off the wire in v1: both catalogs declare them, so a shared bag would emit the same prose twice.

  `normalizeSubjectFields` is what makes the channel safe to accept: the builders do NOT cap (only `buildMaterialHints` does, structurally), so it enforces the per-dimension pick limits pack-aware, drops unknown keys, collapses a single-pick dimension's one-element array to the bare string the builder actually reads, and clamps `customAge` to a whole 0..120. Unknown IDS stay inert (every getter resolves a miss to `""`), never a rejection.

  Both doors are wired. On the WIRE, `subject` joins the bodies of `/v1/generate-image`, `/v1/generate-video` and `/v1/text-to-video` (one shared `subjectSchema`; `/v1/extend-video` is excluded for the same reason `direction` is). It is a bounded `z.record` rather than direction's derived `z.object` because Person is pack-aware and a fixed key set would silently drop every deployment-registered pack dimension; it normalizes at the door, so what lands in `jobs.input_data` is the platform's own vocabulary and equals what folds. On the CANVAS, `readSubjectFields` is the persisted-node reader — derived from the registered key set, drop-never-throw, `undefined` never `{}`, bounds shared with the wire by constant — and is read at every site that already reads `readDirectionFields`.

  The fold itself: `assembleImageInput` gains a `subject` lever and `composeVideoPromptText` takes one through its options bag, both landing the subject clauses AHEAD of the direction clauses (the subject is the noun phrase the cinematography modifies). Subject clauses are shed candidates of the same class as direction clauses, on BOTH cap-aware surfaces: `assembleImageInput` and `composeVideoPromptText` each fold ONE combined list — subject first, direction second — and shed it tail-first through the one shared `keepableDirectionHints` arithmetic, so the whole direction fold leaves before the first subject clause and neither channel is ever shed ahead of the prose, the bound references (or the framing text the video resolver adds) or the `structured` fragment. Exempting the subject fold would not have saved it: a fully specified person is the largest single fold on either surface, so the overflow would simply have landed in the provider's order-blind tail clamp. The video routes therefore pass their ceiling and framing on a `subject`-only request too — the fold gate and the truncation warning are either channel, not `direction` alone. With no `subject` — every caller today — the assembled prompt is byte-identical, and the exact no-op contract (no lever at all returns the user's prompt verbatim and untrimmed) is unchanged.

- d10d8b8: Truncation ordering, video half: `composeVideoPromptText` accepts an opt-in `opts.cap` (plus `opts.frame`) and, over that ceiling, sheds its own direction-folded hint clauses from the END of the fold order instead of letting the provider's order-blind tail clamp decide. The user's prose, the `structured` fragment and every byte the reference resolver adds — the `Use these characters:` block, the hybrid lock lines and the trailing canonical role phrases — all outrank a hint and now survive a broad `direction` on a low-cap model (kling = 1000 chars). Because the fold runs BEFORE the resolver but the resolver is what appends the binding text, the shed is decided on the FRAMED length: `frame` is the caller's reference assembly, so its additions sit inside the budget while staying un-sheddable. `cap` is a number rather than a provider id so the `/v1/generate-video` and `/v1/text-to-video` routes can pass their `effectiveVideoPromptCeiling` — the model cap minus the room the clamp reserves for a non-native `"\nAvoid: …"` suffix — without this package growing a second copy of that reservation. Opt-in throughout: a caller that passes no `cap` (the canvas executors and the workflow orchestrator included) is byte-identical, as is any capped call whose prompt already fits. New export `keepableDirectionHints`, the tail-first shed arithmetic now shared with `assembleImageInput` so the two surfaces cannot drift in which clause goes first.

### Patch Changes

- 9193ea3: Animal prompt phrasing gets one owner: new `getAnimalPromptHint(id)` / `getAnimalTerm(id)` in `@nodaro/shared`, next to the `ANIMALS` catalog they read. "featuring a {label}, {description}" had two independent copies — the picker-catalog funnel's synthesized `promptHint` and `getParameterPromptHint`'s `animal` case — and both now call the getters instead of re-authoring the sentence. Output is byte-identical; the getters return `""` on an unknown, empty or absent id, exactly like every `get*PromptHint` in `@nodaro/prompts`.

  They live in `@nodaro/shared` rather than `@nodaro/prompts` because the incoming `subject` prompt channel needs a third caller, and a getter under `packages/prompts/src` that read the raw `ANIMALS` array would be a new offender against the catalog-funnel ratchet. `getAnimalTerm` therefore carries a local copy of `deriveTerm`'s mechanical label derivation (`@nodaro/prompts` depends on `@nodaro/shared`, never the reverse), pinned entry-by-entry against the original by a new parity test.

- Updated dependencies [9193ea3]
- Updated dependencies [3979aa4]
- Updated dependencies [a6bc7bd]
- Updated dependencies [7abf3ed]
  - @nodaro/shared@2.17.0

## 1.11.0

### Minor Changes

- d746992: feat(assemble-image-input): the canvas executors honor a node's stored `direction` / `structured`.

  `readDirectionFields` / `readStructuredFields` are new public exports: narrow,
  throw-free readers that turn untrusted persisted node data into the typed levers
  `assembleImageInput` already accepts. `readDirectionFields` iterates the
  direction registry, so a dimension added there is honored by construction, and
  it accepts `string | string[]` on every key, bounded by the SAME two constants
  the wire schema enforces — `DIRECTION_ID_MAX_CHARS` (also a new export) and
  `DIRECTION_ARRAY_CEILING`, imported rather than re-typed per door, so a body the
  route accepts and the same node re-run from the canvas cannot start disagreeing
  about which strings are ids. Bounding cardinality is load-bearing, not hygiene:
  node data is validated only as `z.record(z.string(), z.unknown())` on write, and
  `renderDirectionHints` de-dupes with an `includes` scan, so an unbounded stored
  array would put quadratic work in front of the per-dimension slice — for the
  orchestrator, on every payload build. `renderDirectionHints` now also stops
  scanning a key once `maxPicks` unique ids are in hand (same output, linear
  cost). `readStructuredFields` validates field by field, which is what keeps junk
  from rendering verbatim into the recorded prompt. The frontend single-node executor, the orchestrator's
  `generate-image` payload builder, and the config-panel final-prompt preview all
  read through them, so a graph that carries picker IDS (rather than baked hint
  text) folds identically on every path and stays editable on the canvas.

  No prompt text changed for a node that carries no `direction` / `structured`
  key — which is every workflow authored before this release: `composePromptText`
  still returns such a prompt verbatim and untrimmed, and the platform-caller
  parity fixtures are unchanged. A node that DOES carry them is trimmed and
  `". "`-joined, additively with the hints from any wired Framing/Lighting/Style
  picker node, and is not gated by the node's Inject Look switch (that switch
  documents wired handles; stored direction is node-local look data like `style`).

- 988ba38: feat(prompts): the direction registry — one ordered table for every cinematic dimension the `direction` channel carries.

  `assembleImageInput` accepted exactly five cinematic ids — `framingId`, `framingAngleId`, `lightingId`, `lensId`, `cameraFormatId` — folded by five hardcoded `get*PromptHint` calls. Every other dimension a client offers (style, mood, aesthetic, the five lighting categories, the three exposure categories, photographer, atmosphere, post-process, setting, era, backdrop, …) had nowhere to ride, so each client baked those clauses into the prompt TEXT itself. A production copied between clients therefore froze whatever wording was current the day it was written, and the platform could not improve a hint for anyone who had already generated. `DIRECTION_FIELDS` is the replacement: a 42-row table where the wire carries ids and the platform renders the clauses.

  - **The wire vocabulary is the platform's own field names** — `shotSize`, `lightingStyle`, `isoValue`, `style`, `mood`, `cameraMotion`, the names `SINGLE_PICKER_WIRING[].valueField` and the four `*_FIELD_BY_CATEGORY` maps already use. A Studio-emitted graph and a hand-built canvas node speak ONE vocabulary for one catalog.
  - **`DIRECTION_KEYS` exports the canonical fold order**, so a client's "will inject into prompt" preview can render the exact server output instead of re-implementing the fold and drifting from it.
  - **Multi-pick is honored per dimension** (`maxPicks`), and the three BLEND catalogs go through their own builders: two moods become the single `buildMoodHints` clause, not two paragraphs — likewise `buildAestheticHints` and `buildPhotographerHints`.
  - **`renderDirectionHints(direction, { surface, mode })` is the one renderer.** It iterates the TABLE, never the caller's object, so unknown wire keys are ignored, off-surface dimensions are inert, and unknown ids are silently skipped (every `get*PromptHint` returns `""` on a miss) rather than rejected. `joinPromptHints` is extracted beside it so the image and video composers share one measured join.
  - **De-dupe by exact clause, first occurrence wins.** This is what lets the five legacy WHOLE-catalog keys coexist with their canonical counterparts without an alias table: `framingId` + `shotSize` carrying the same id emits one clause, while `lightingId: "dawn"` beside `lightingStyle: "rembrandt"` correctly emits both — they are different ids in the same catalog, and an alias table would have wrongly suppressed one.
  - **`/v1/generate-image`'s `direction` schema is now derived from the table** (`backend/src/lib/direction-schema.ts`), deliberately tolerant: non-strict (an unknown key is stripped, never a 400), `string | string[]` to a flat ceiling with the per-dimension cap applied at render, and no `.min(1)` — the previous schema accepted the empty string. Two bounds are deliberately NOT tolerant, and both are a new 400 relative to the previous unbounded `z.string().optional()` ids: more than 8 entries in one key's array, and an id longer than 100 characters (previously parsed fine, rendered no clause, and returned 200). The asymmetry with `.min(1)` is the point — an empty string is realistic legacy input a client actually stores, a 101-character "catalog id" is not an id, and the channel lands verbatim in `jobs.input_data`.
  - **`DirectionFields` widens from `string` to `string | readonly string[]`** on every key. Safe, and the reason for a minor rather than a patch: the only reader was `composePromptText` itself.

  Clause text is unchanged for every key, AND the five pre-existing keys keep their exact fold order (the legacy block is placed LAST in the table), so every existing caller whose input the schema still accepts (see the two new bounds above) is byte-identical — with one degenerate exception: a caller that sent the SAME id on two keys of one catalog (e.g. `framingId` and `framingAngleId` both `"wide-shot"`) emitted that clause twice and now emits it once. New keys are inert until a client sends them.

  Two things to know before adopting: a client that renders mood / aesthetic / photographer by flat-mapping per id will see ONE blended clause where it used to see several (that is the platform doctrine, now applied server-side); and `get*PromptHint` reads the frozen base arrays, so ids added by a deployment-registered catalog pack resolve to `""` and contribute no clause — identical to the behavior of the five keys that shipped before this table, not a new limitation.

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

- df7adc4: feat(video): the video routes gain a structured `direction` channel — picker ids on the wire, hint text rendered server-side.

  `/v1/generate-video` had no structured direction channel at all, so every client that offered a look or a motion baked the catalog hint TEXT into the prompt itself. Three consequences, all of them permanent for the user: a scene copied between clients froze whatever wording was current the day it was written; a re-generate re-baked the same clauses on top of the already-baked ones; and the platform could never improve a hint for anyone who had already generated. `composeVideoPromptText` moves the fold to where the model call is.

  - **New `composeVideoPromptText(userPrompt, direction, structured?, opts?)`** (`assemble-video-input.ts`) — the video twin of the image side's `composePromptText`. It folds catalog ids into the prompt BODY through the shared `renderDirectionHints` on `surface: "video"`, so the two surfaces cannot drift; the dimension table, the fold order and the dedupe stay in the direction registry.
  - **The verbosity policy moves server-side.** `VIDEO_HINT_MODE_DEFAULT = { look: "full", motion: "compact" }` — motion dimensions inject their short professional term (`"cross-dissolve"`), look dimensions their full clause. It is a threaded parameter with a pure default, overridable per call via `opts.hintMode`, never deployment state.
  - **`/v1/generate-video` and `/v1/text-to-video` accept `direction`**, the same registry-derived schema `/v1/generate-image` already uses — 35 dimensions on the video surface, `cameraMotion` first. Surface is a rendering concern, not a validation one: a stills-only key (`aperture`, `photographer`, …) is accepted here and simply contributes no clause, so one client-side look map serves both surfaces unchanged.
  - **`/v1/extend-video` deliberately gets no channel** — its prompt continues an existing clip, where re-stating the look is the wrong lever.
  - **The fold runs before reference assembly.** `resolveVideoReferenceCore` frames the body — the legacy format prepends its `Use these characters:` block, hybrid appends the canonical role phrases — so folding afterwards would strand the scene description past the identity directives. Both framings are pinned by test.
  - **`jobs.input_data` keeps the source and the render apart**: `prompt` is what the model received, `userPrompt` is what the caller submitted (the empty string on a direction-only run with no prompt), and `direction` is the submitted ids verbatim.
  - **A composed prompt over the provider's ceiling now logs a warning.** The provider clamp cuts the TAIL and video ceilings are tight (kling: 1000 characters); the truncation was always there and is no longer silent. The threshold is the EFFECTIVE ceiling, not the raw model cap: for a provider without a native negative param the clamp folds the negative in as a `"\nAvoid: …"` suffix and reserves its room first, so the base prompt is cut at `cap - suffix`. Budget-aware verbosity degradation is a deliberate follow-up, not part of this change.
  - **New total guard `direction-hint-token-safety.test.ts`** proves no registered catalog's `promptHint`, `term` or `label` contains `{image:N}` / `{video:N}` / `{audio:N}`, `{ref:` or an `@slug:N` mention (case-insensitively, matching the `i`-flagged passes; `label` is in scope because the multi-pick blend renderers weave labels verbatim into the clause). Those three patterns are INPUT grammar the reference passes rewrite — ruling them out is what makes folding ahead of the reference resolver legal, and it closes the one path from this text-only fold to the assembled reference count that MiniMax-H3 credit prediction reserves against, so pricing is provably untouched. The guard also rejects the resolver's OUTPUT binding form `@image_N` for hygiene; nothing re-parses that shape, so it carries no pricing weight either way.

  No prompt text changed for any caller that sends no `direction`: with no direction and no structured fields the composer returns the caller's prompt verbatim and untrimmed, `undefined` included, so both routes are byte-identical on the flat path.

  One tolerance boundary worth stating plainly, because the schema's tolerance is otherwise total: unknown KEYS inside a `direction` object are stripped and unknown IDS are skipped, never 400'd — but a non-object `direction` VALUE (`"left"`, `0`, `true`, `null`, `[]`) is now a `validation_error` on both video routes, where before it was an unknown body key and was silently dropped. No caller in the platform, the SDK, the MCP verbs or studio sends `direction` on a video route at all, and `/v1/generate-image` set the identical precedent when its channel shipped.

  One thing to know before adopting: a client MOVING an existing client-side fold onto this channel will see its wording change. The platform joins clauses with `". "` in the registry's canonical dimension order, blends mood / aesthetic into one clause rather than flat-mapping per id, and renders motion compact — where a client typically joined its own way in its own order. That is the point of the change. Import `renderDirectionHints` + `joinPromptHints` for a "will inject into prompt" preview that renders exactly what the server will.

### Patch Changes

- Updated dependencies [a136e52]
- Updated dependencies [e40d384]
  - @nodaro/shared@2.16.0

## 1.10.0

### Minor Changes

- b07cb56: feat(character-fx): expose the character-fx node's position / duration / intensity as catalog dimensions.

  The character-fx node has always had three timing parameters beside its 57-effect picker, and the platform has always owned their wording — `POSITION_CLAUSES` / `DURATION_CLAUSES` / `INTENSITY_CLAUSES` were composed into the hint at runtime. What was missing is that no consumer could _enumerate_ them, so an id-only client (Studio, the SDK, MCP) had no way to offer the controls without inventing prompt text of its own. The transition node's identical gap was closed in the previous minor; character-fx was the last node with these three fields that a catalog consumer could not see.

  - New exports `CHARACTER_FX_POSITIONS`, `CHARACTER_FX_DURATIONS`, `CHARACTER_FX_INTENSITIES` — graded scales in the same shape as every other catalog (id, label, description, `promptHint`, `term`), each led by a no-op `auto` whose hint is empty.
  - The three clause tables AND the `CharacterFxPosition` / `CharacterFxDuration` / `CharacterFxIntensity` unions are now DERIVED from those arrays, so the clause the composer injects, the option list the API serves, and the type a consumer writes against all come from one place. The unions resolve to exactly the same members as before — no consumer change — but a step can no longer exist in one of the three and not the others.
  - The `character-fx` catalog carries them as `dimensions` (the same additive shape `transition` already uses), so `GET /v1/catalogs`, `GET /v1/picker-catalogs/character-fx`, the MCP `get_picker_catalog` tool and `client.pickerCatalogs.get("character-fx")` all return the three option lists at both detail levels. A consumer reading only `options` is unaffected.
  - These are the character-fx scales, not the transition ones: the ids match, but the wording is deliberately different (an effect _manifests_ and _persists_; a transition _occurs_ and _spans_). Read each node's own rows.

  No prompt text changed: every hint is byte-identical to the clause that was already being injected.

- 7ca2869: feat(video): `{ref:<id>}` / `{ref:<id>:<label>}` — address a video reference by its own id.

  A caller that passes `connectedReferences` to the video routes can now name a reference in the `prompt` by the `id` it gave that entry, and the platform substitutes the `@image_N` seat after it has numbered the references. Until now a client that wanted the binding inline had to compute `N` itself — a client-side mirror of the platform's numbering walk (flat refs → mentioned characters → unmentioned wired characters → the rest, bounded by the provider's image cap) that silently misbound pictures the moment the walk changed.

  - `resolveVideoReferenceCore` records each reference's seat as it numbers (`id → @image_N`) and resolves `{ref:<id>}` tokens against that map — before the `referenceOrder` reorder, so the binding follows the reference to its final seat. `{image:N}` / `{video:N}` / `{audio:N}` are unchanged: still resolved after the reorder, still keeping the author's literal `N`.
  - Ids are opaque and may contain `:` and `/`; they are matched by identity against the known ids, never parsed by character class. The optional `:<label>` uses the same label class as `{image:N:label}` and renders `the <label> from @image_N`.
  - A token never ships raw: an unknown id, a reference the walk skipped, one the provider cap dropped, or a provider without image-reference support degrades to the label, else the reference's display name, else nothing. New core input `refNamesById` lets a caller supply names for references it capped out before the walk; new exported `resolveRefIdTokens` is the standalone resolver.
  - `VideoExtraRef.id` (prompts) and `ExtraRefInput.id` (shared) carry the row id through to the slot map. Additive: extras without an id number exactly as before.
  - No output changes for prompts that carry no `{ref:` token.

### Patch Changes

- Updated dependencies [9915a46]
- Updated dependencies [7ca2869]
  - @nodaro/shared@2.14.0

## 1.9.0

### Minor Changes

- 68d0464: Factory presets whose text is a complete instruction (Reference Sheet boards, Character Reference Grid, Label Elements / Apply Named Edit, Face Privacy, Portrait Transformations, Stylized Subject & Edits, SwitchX operations, Restyle Looks) now ship it as `promptPrefix` / `promptSuffix` instead of `prompt`, so applying them keeps your prompt. `presetApplyClearKeys` (shared): a preset that ships prompt content clears stale pre/post text on apply.
- 9963ec5: Prompt pre & post text: `promptPrefix` / `promptSuffix` node-data fields on every AI prompt node (`PromptAffixFields`, `applyPromptAffixes`, `nodeSupportsPromptAffixes`); `apps.run(slug, inputs, { inputOverrides })`; `nodaro apps run --override nodeId.field=value`.
- a305fd5: feat(transitions): expose the transition node's position / duration / intensity as catalog dimensions.

  The transition node has always had three timing parameters beside its 82-entry picker, and the platform has always owned their wording — `POSITION_CLAUSES` / `DURATION_CLAUSES` / `INTENSITY_CLAUSES` were composed into the hint at runtime. What was missing is that no consumer could _enumerate_ them, so an id-only client (Studio, the SDK, MCP) had no way to offer the controls without inventing prompt text of its own.

  - New exports `TRANSITION_POSITIONS`, `TRANSITION_DURATIONS`, `TRANSITION_INTENSITIES` — graded scales in the same shape as every other catalog (id, label, description, `promptHint`), each led by a no-op `auto` whose hint is empty.
  - The three clause tables AND the `TransitionPosition` / `TransitionDuration` / `TransitionIntensity` unions are now DERIVED from those arrays, so the clause the composer injects, the option list the API serves, and the type a consumer writes against all come from one place. The unions resolve to exactly the same members as before — no consumer change — but a step can no longer exist in one of the three and not the others.
  - The `transition` catalog carries them as `dimensions`, and `projectPickerCatalog` now keeps `dimensions` on a single-dim catalog instead of dropping them — additive, so a consumer reading only `options` is unaffected. The catalog-summary `optionCount` counts both, and the CLI's `catalog-snapshot` includes them so `diff-upstream` can see them change.
  - The editor's transition panel now renders these dropdowns from the catalogs instead of a hand-written copy that had already drifted (it showed `Short (~1s)` where the catalog said `Short`). The precision moved into the catalog labels, so the editor and an id-only client show the same text.

  No prompt text changed: every hint is byte-identical to the clause that was already being injected, which the parameter-hint golden fixture verifies.

### Patch Changes

- db47f72: fix(composition-effects): add a neutral `none` default and de-duplicate `3x3-grid-collage`.

  - The `composition-effects` picker defaulted to `bursting-through-frame`, a heavy 3D paper-tear, so every unconfigured node injected a dramatic subject transform the user never asked for. The catalog now leads with a neutral `none` entry (empty `promptHint`) and defaults to it — the same no-op-entry convention `transitions` and `character-fx` use for their `auto` default, which keeps the advertised `defaultValue` a real member of the option list every consumer enumerates. Changed in both `@nodaro/prompts` sources that carry it (`PICKER_CATALOGS` and `ALL_PICKER_WIRING`), and localized in all 11 locales (`@nodaro/shared`).
  - `3x3-grid-collage` existed under the same id in both `framing/composition` and `composition-effects`. It is removed from the composition-effects catalog (`@nodaro/prompts`) and all 11 i18n locales (`@nodaro/shared`); the `framing` entry stays as the canonical one.

- Updated dependencies [db47f72]
- Updated dependencies [68d0464]
- Updated dependencies [9963ec5]
- Updated dependencies [b08b3dc]
  - @nodaro/shared@2.13.0

## 1.8.1

### Patch Changes

- f0d39b9: fix(catalogs): stop four prompt hints from injecting content outside their own dimension (same class as the earlier cowboy-shot holster).

  - `framing/composition/magazine-spread`: drop the fabricated typography ("bold display typography… headline and pull quotes integrated with the photograph") — a composition picker arranges the frame, it shouldn't invent headlines and quotes in a language the user never chose. The two-page layout + gutter remain.
  - `framing/composition/cutaway-cross-section`: reworded from a building-specific hint ("the building's near wall peeled away… the subject inhabiting one of the rooms") to a generic cross-section, so it no longer conjures a building for portrait/desert/space shots.
  - `lens/macro` vs `framing/shot-size/macro` were the same instruction twice. `lens/macro` now describes the OPTICS only (close focus, life-size magnification, shallow DOF); `framing/macro` keeps the magnification/framing. Picking both no longer duplicates.
  - `lens/anamorphic`: dropped the "cinematic widescreen feel" format claim (overlaps `camera-film/anamorphic-scope`'s 2.39:1); the lens hint now describes optics only (oval bokeh, horizontal flares).

- c089b33: fix(framing): drop the "holster visible" wardrobe clause from the `cowboy-shot` prompt hint (Shot Size must describe the frame only), and remove the `head-to-knees` entry — a duplicate crop of `medium-wide-shot` with no way for a user to tell them apart. `head-to-knees` is dropped from the framing catalog (`@nodaro/prompts`) and all 11 i18n locales (`@nodaro/shared`); `medium-wide-shot` stays as the canonical term.
- 5f67ce2: Published manifest now declares `@nodaro/shared` as a real semver range (`^2.11.0`) instead of the workspace wildcard `*`. With `*`, a consumer's lockfile kept whatever older `@nodaro/shared` it already had and `@nodaro/prompts` 1.8.0 failed at import time (`does not provide an export named registerCatalogSidecars`); npm now resolves the matching `@nodaro/shared` automatically. A repo guard (`tools/check-published-manifests.mjs`) runs in CI and in the pre-publish gate so no published package can regress to a wildcard.
- Updated dependencies [c089b33]
  - @nodaro/shared@2.12.1

## 1.8.0

### Minor Changes

- 18766f4: Person-pack curation is now enforced in the app UI, not only in `/v1/catalogs`.

  `@nodaro/prompts`: `getRegisteredPeople()` — read directly by the picker-ui person grids — becomes the composed funnel, folding the same `CatalogPack` registry `composePickerCatalogs` folds (deny/replace/extend on `catalogId:"person"`, in registration order). A deny/replace pack now hides base person entries in the picker grids, not just in the catalogs projection. A guard test pins the grid's person id-set equal to the composed catalog's forever.

  `@nodaro/shared`: two generic, content-free registration slots that `@nodaro/prompts` populates at pack-registration time (shared never imports prompts):

  - `setRegisteredPersonPackFields([...])` so `getParameterValue(data, "person")` resolves a pack dimension in the `{PersonLabel}` field-mapping fallback.
  - `registerCatalogSidecars(catalog, sidecars)` / `resetCatalogSidecars()` so a pack's localized sidecars resolve through `resolveLabel`/`resolveDescription`/`entryMatchesQuery` in the app UI.

  All three are inert on mainline (empty registries = byte-identical behavior). No deployment-specific content enters either package.

- ca8594e: Catalog replacement/extend pack seam. `@nodaro/prompts` gains a vendored catalog-pack registry (`registerCatalogPack` with `replace`/`extend`/`deny` modes) composed at the picker-catalog root — `getRegisteredPickerCatalogs()` is the single funnel every enumerating consumer reads (funnel getters, `projectAllCatalogs`, completeness). The base `PICKER_CATALOGS` is frozen and never mutated in place; curation is additive-by-registration. Also adds pack sidecar-coverage reporting (`computePackSidecarCoverage`) and a single-dim promptHint fallback so pack-added ids resolve.

  `@nodaro/shared` gains exactly one thing: the tag-free `ProjectedCatalog` / `ProjectedCatalogOption` / `ProjectedCatalogDimension` wire shape for `GET /v1/catalogs`. No tags, no policy field — the deferred `CatalogPolicy` never crosses the Apache boundary.

- 1096ad2: Compact professional `term` on every picker-catalog entry.

  `@nodaro/prompts`: each catalog entry can now carry a short `term` beside its long `promptHint` — the two-to-four word phrase a professional would actually write in a prompt ("whip pan left", "hard cut", "medium close-up"). `label` stays what users see, `promptHint` is what models read in verbose hint mode, `term` is what they read in compact hint mode. New `term.ts` (`deriveTerm` / `isSuspiciousDerivedTerm` / `resolveTerm` / `TERM_MAX_CHARS`) plus a `get<Name>Term(id)` getter alongside every `get<Name>PromptHint(id)`, and roughly 1,370 explicit terms authored where the lowercased label is not the trade term. A guard test walks every registered catalog and fails for a suspicious label with no authored term, for a term over the length or word cap, and for two ids in one catalog that would inject the same fragment — so the convention is enforced rather than documented. `PickerOption.term` is always present and already resolved (`""` for a no-op "auto"/"none" entry that injects nothing) — including on options added by a catalog pack, which are resolved at composition so a pack built against an older `@nodaro/prompts` still injects in compact mode. Consumers render `label` and inject `term`, never deriving one from the other.

  Where a catalog's grammar carries its meaning, the term keeps that grammar rather than leaving a consumer to re-add it: Material terms read `"made of polished gold"` (not `"polished gold"`, which would only name a material present in the scene) and Held Prop terms keep the held-in-hand verb (`"cradling a cat"`). Mood terms name the subject's expression, matching the register of their hints.

  Selecting a register: `PickerHintMode` (`"full" | "compact"`) is exported from `term.ts`, the `build*Hints` family (`buildFramingHints`, `buildPersonHints`, `buildStylingHints`, `buildLightingHints`, …) takes an optional trailing `mode: PickerHintMode = "full"` so existing calls are unchanged, and `getParameterPromptHint` reads `data.hintMode` off the node — absent or unrecognized means `"full"`. A compact Camera Motion / Transition node propagates the mode into the pickers wired to its `startState` / `endState` handles; a wired picker that declares its own `hintMode` wins over what it inherits.

  Pack authors are NOT required to supply it: `registerCatalogPack` accepts term-less options/dimensions/catalogs (`PickerOptionInput` / `PickerDimensionInput` / `PickerCatalogInput`) and resolves `term` at composition, so an existing vendored pack keeps compiling.

  `@nodaro/shared`: `ProjectedCatalogOption` gains `term?: string` — the `GET /v1/catalogs` wire shape carries it at **both** detail levels, so a thin client rendering its own pickers gets the injectable term without a second `detail=full` fetch. The four object-entity catalogs (animals / vehicles / weapons / furniture) gain the same optional `term?` field, authored only where the label is a UI compound ("Airship / Dirigible" → `airship`, "Plasma Sword / Lightsaber" → `plasma sword`); everywhere else the label _is_ the professional term and `@nodaro/prompts` derives it the same way it derives every other catalog's (lowercased, parentheticals stripped).

  `@nodaro/sdk`: `PickerOption` and `ProjectedCatalogOption` mirror the new field, so `client.pickerCatalogs.get()` and `client.catalogs.list()` are typed for it at both detail levels.

  `@nodaro/cli`: `nodaro catalog` snapshots now record an entry's `term`, and `diff-upstream`'s three-way merge counts a term-only upstream edit as a real content change — previously an upstream entry whose only edit was its `term` never reached a vendored pack's merge plan. That behaviour change is what makes this a minor rather than a patch. `nodaro pickers get` also documents `term` on its default (compact) detail level.

### Patch Changes

- d7c78e5: `DEFAULT_IDENTITY_LOCK` changes from `"soft"` to `"off"` — characters now default to no identity lock (users opt in to soft/strict for facial-likeness preservation).

  This is the single source of truth the app reads for every unset identity-lock fallback (canvas node, config panel, Character Studio display; backend create defaults and asset generation), so a Character node/entity with no explicit `identityLock` now emits no lock line. Consumers that pass an explicit `"off"/"soft"/"strict"` are unaffected.

- 584d953: New `IMAGE_REFERENCE_PROMPT_DOCTRINE` — the `{image:N:label}` reference-token idiom for image generation (token grammar, connection-order numbering, composition patterns), rendered into the generate-image node skill by gen-skills the same way the per-provider video doctrines are.
- d0b73c6: getRegisteredPeople() returns the base PEOPLE reference itself when no person packs are registered (mainline identity on the empty path, matching the sibling getters), instead of an unconditional copy.
- 1aacfca: Add a content-free contract guard test: the package source must not read
  `process.env`. Deployment-gated prompt content (fixed clauses, forced vocal
  gender) belongs in a deployment's registered `PromptPolicy`, never in this
  published package.
- 646062e: The provider image-reference cap now slices connected references by attach priority (canonicals, manual and extra refs before unmentioned variants) instead of raw list order, so a variant-rich character can no longer evict a character wired after it.
- Updated dependencies [18766f4]
- Updated dependencies [ca8594e]
- Updated dependencies [5947e21]
- Updated dependencies [83c38a7]
- Updated dependencies [1096ad2]
  - @nodaro/shared@2.11.0

## 1.7.3

### Patch Changes

- 1606089: Editorial cleanup of a doctrine section header.
- ff52285: Comment tidy-up in the featured-entity catalog and style presets.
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
  - @nodaro/shared@2.9.0

## 1.7.2

### Patch Changes

- 034ac61: **@nodaro/shared**

  - New Grok Imagine Image 2.0 model ids in `MODEL_CATALOG` and the provider enums: `grok-2` (t2i, in `IMAGE_GEN_PROVIDERS`), `grok-2-edit` and `grok-2-segment` (in `IMAGE_EDIT_PROVIDERS`). The edit and segment ops reference a prior grok-2 generation's KIE task id (the generation job's `kieTaskId` output) instead of an image URL; `grok-2-edit` optionally takes 1-based segment `maskIndexes` for region-targeted edits, and `grok-2-segment` is free.
  - New export `TASK_CHAINED_EDIT_PROVIDERS` — the set of edit providers that take a prior Grok task id instead of an image URL (`grok-upscale`, `grok-2-edit`, `grok-2-segment`); single source of truth for the route/worker/MCP taskId-vs-imageUrl branching.

  **@nodaro/prompts**

  - Prompt-wizard image capabilities gain a `grok-2` entry.

- Updated dependencies [01a9716]
- Updated dependencies [034ac61]
  - @nodaro/shared@2.7.0

## 1.7.1

### Patch Changes

- d36034c: **@nodaro/shared**

  - Seedance 2.5 (`seedance-2-5`) gains the **1080p** resolution tier (KIE "Seedance 2.5 now supports 1080P", probe-verified 2026-08-17 — 4k/2k/1440p are still rejected). `MODEL_CATALOG` `resolutions` is now `["480p", "720p", "1080p"]`, catalog pricing rows carry the 8s/30s 1080p anchors (2280/8550 no-ref, 1370 with-ref at 8s), and the `QUALITY_MAP` `high` rung maps to `1080p` (was `720p`). Everything derived from the catalog — credit identifier clamping, `/v1/nodes` `providerResolutions`, GVP/EVP tier clamps, resolution dropdowns — picks the new tier up automatically.

  **@nodaro/prompts**

  - Seedance 2.5 doctrine and wizard capability strings updated for the 1080p tier (routing advice now sends only 4K jobs to `seedance-2`).

- Updated dependencies [8221886]
- Updated dependencies [3792fbb]
- Updated dependencies [d36034c]
  - @nodaro/shared@2.6.0

## 1.7.0

### Minor Changes

- 8c09cd5: Provider prompt doctrine covers the full video roster: six new sourced+dated
  family entries — VEO 3.1 (Google's official five-part formula, dialogue/SFX
  syntax, timestamp multi-shot), Gemini Omni, Grok Imagine (incl. video-1.5),
  Wan 2.x (Alibaba's official formulas + anti-patterns), HappyHorse 1.1, and
  Runway-via-KIE. Kling doctrine now also covers the silent kling-turbo /
  kling-master tiers (with a variant note). The Seedance doctrine gains the
  auto-path six-step formula (subject→action→environment→camera→style→
  constraints, 60-100 words, camera/subject motion separation) and the
  magenta-line camera-path method for the manual pro path. bytedance-lite/pro
  and hailuo-2.3 stay deliberately uncovered (different engines — mapping the
  family doctrine would overclaim; pinned by test).
- 2554aea: Add `picker-wiring.ts` — the parameter-picker wiring vocabulary as data:
  `SINGLE_PICKER_WIRING` / `MULTI_PICKER_WIRING` / `getPickerWiring` with each
  picker node type's value field(s), default, catalog id, entries, grouping, and
  per-field option lists (`fieldOptions`) for multi-dim pickers. Extracted from
  the app's parameter-picker registry so the app's community fallback, the
  first-party rich picker package, and Nodaro Cine all share one definition.
  Renderers are deliberately excluded — this is vocabulary, not presentation.
- a066015: Extend `PICKER_ANALYZER_REGISTRY` from 5 to all 38 picker catalogs — 25 new
  flat descriptors (setting, atmosphere, style, mood, color-look, photographer,
  aesthetic, era, photo-genre, backdrop, render-quality, composition-effects,
  post-process-effects, action-fx, loop-subject, transition, character-fx, pose,
  material, held-prop, camera-motion, animal, vehicle, weapon, furniture) and 8
  new discriminated ones (lighting, temporal, exposure-settings, music-genre,
  music-mood, instrumentation, voice-character, voice-delivery; the sound/voice
  pickers synthesize entries across their per-field catalogs with an explicit
  dimension tag). Adds `PICKER_ANALYZER_FAMILIES` — the 6-family partition
  (scene/look/camera/character/elements/audio) the text-to-picker route uses to
  batch analysis calls (a single all-38 legend measures ~53k tokens).

### Patch Changes

- Updated dependencies [34b3b31]
  - @nodaro/shared@2.2.1

## 1.6.0

### Minor Changes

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

### Patch Changes

- d086c0f: MiniMax Hailuo 3 (`minimax-h3`) gains KIE's new resolution lever: `768P | 2K` (default 2K) on all three endpoints (text/image/reference-to-video).

  `@nodaro/shared`: the catalog entry declares `resolutions: ["2K", "768P"]` (first entry = UI default; uppercase = the exact KIE wire enum) and its `VIDEO_VARIABLE_PRICING` axis becomes `duration+resolution`. New exports: `MINIMAX_H3_DEFAULT_RESOLUTION` and `normalizeMinimaxH3Resolution` — the single collapse rule shared by billing and provider forwarding (only a case-insensitive `768p` selects the cheaper tier; anything else renders AND bills as 2K, matching KIE's omitted-param behavior). `buildVideoCreditModelIdentifier` appends `:768p` for a verified 768P selection; bare duration composites stay the 2K rate, byte-identical to the pre-lever identifiers, so existing workflows and admin price overrides keep their ids. KIE rates: 36.5 cr/s @2K (unchanged), 22.5 cr/s @768P; reference-video input seconds bill at the selected tier's rate.

  `@nodaro/prompts`: doctrine tip and prompt-wizard capability lines updated from "fixed 2K" to the two-tier output.

- Updated dependencies [fae3b40]
- Updated dependencies [3a71fc5]
- Updated dependencies [89ea2c0]
- Updated dependencies [e264214]
- Updated dependencies [d086c0f]
- Updated dependencies [7162e62]
- Updated dependencies [49f1aa4]
- Updated dependencies [0cd2a29]
- Updated dependencies [5d66f2a]
- Updated dependencies [18d9cde]
- Updated dependencies [c19c3ad]
- Updated dependencies [270545c]
  - @nodaro/shared@2.2.0

## 1.5.0

### Minor Changes

- 72858e1: New "Face Privacy" factory-preset group for generate-image (gpt-image-2, auto aspect): Faceless · 3D Blank Head, Remove Faces, and Transparent Faces — one-click `{image:1}` edits that anonymize people while keeping the rest of the photo untouched.

### Patch Changes

- Updated dependencies [ee8061e]
  - @nodaro/shared@1.16.0

## 1.4.0

### Minor Changes

- 89bee09: `resolveSeedance2Inputs` accepts an optional `prompt` and suppresses the trailing "Use @image_N as the opening (first) frame" sentence when the prompt already binds a first frame itself (new `promptBindsFirstFrame` export). Field finding: the first-frame directive only reliably steers Seedance when adjacent to the extend colon; a duplicate sentence at the end dilutes it. The frame image still rides the reference list.

### Patch Changes

- Updated dependencies [606997d]
- Updated dependencies [2f32c1b]
- Updated dependencies [0dedf9b]
- Updated dependencies [774a2d1]
  - @nodaro/shared@1.14.0

## 1.3.1

### Patch Changes

- 2087527: Content-rejection hardening from the first app_reports batch: the `feature-midriff-visible` / `feature-navel-visible` prompt hints move to garment language (no "bare stomach" anatomy emphasis), `buildPersonHints` folds the pair into ONE neutral clause when both are picked, and `buildStylingHints` skips `makeup-bold-lips` when the shared value map already carries the person catalog's `lip-state-bold-red` (single-map consumers were doubling the lipstick clause). SDK: `GenerateCharacterInput` and `GenerateAssetInput` gain optional `origin` — client-app attribution for the platform's diagnostic reports.

## 1.3.0

### Minor Changes

- c7d3d25: Seven new styling catalog items closing out the first `/admin/picker-gaps` report batch: `outfit-sundress` (halter sundress / patterned maxi), `outfit-soccer-jersey` (national-team jersey with crest), `outfit-pharaoh` (ancient-Egyptian regalia — usekh collar, pectoral, shendyt kilt), `headwear-nemes` (striped pharaonic nemes with uraeus), `face-paint-flag` (national flag on cheeks, sports-fan), and `state-halter-neck` / `state-plunging-neck` (wardrobe-state neckline coverage). `@nodaro/shared` carries the matching label+description translations for all 11 locales. Items only — analyzer legends, prompt hints, and picker UIs derive from the catalog with no structural change.

### Patch Changes

- Updated dependencies [c7d3d25]
  - @nodaro/shared@1.13.1

## 1.2.1

### Patch Changes

- 02cc802: `getParameterPromptHint` gains a `style-guide` case (returns the node's `text`), so `{Style Guide}` refs resolve at execution time and prompt-handle wires inject the style text instead of leaving literal `{Style Guide}` in the outgoing prompt. New `HINT_EXEMPT_PARAMETER_TYPES` export in `@nodaro/shared` — the canonical set of parameter types that intentionally produce no prompt hint (`motion`, `scene-count`, `duration`, `aspect-ratio`); consumers that treat parameter nodes as text producers (e.g. `{Label}` auto-fill sets) should derive from `PARAMETER_NODE_TYPES` minus this set.
- Updated dependencies [dca72ad]
- Updated dependencies [02cc802]
  - @nodaro/shared@1.13.0

## 1.2.0

### Minor Changes

- 9993861: Kling native dialogue: `VIDEO_AUDIO_CAPABILITY` upgrades `kling` (2.6) and `kling-3.0` from `ambient` to `native_speech` (probe-verified on the KIE path: scripted quoted dialogue is spoken verbatim with lip sync behind the `sound` toggle) and adds a `kling-3-omni` entry (`native_speech`, `generateAudio` lever). New optional `VideoAudioCapability.defaultOn` flag mirrors each model's own audio default; `buildVideoCreditModelIdentifier` now falls back to it when `sound` is omitted, so intent-less kling-3.0 requests bill the `:audio` tier their generation actually produces (pass `sound: false` for the silent tier). `@nodaro/prompts` gains a Kling 2.6/3.0/Omni audio-prompting doctrine (dialogue labeling, voice/tone control, Audio block, element refs, limits).

### Patch Changes

- Updated dependencies [9993861]
  - @nodaro/shared@1.11.0

## 1.1.1

### Patch Changes

- aac8660: HappyHorse 1.1: the `happyhorse` / `happyhorse-i2v` / `happyhorse-ref2v` ids now target KIE's `happyhorse-1-1/*` endpoints (1.0 was delisted; identical parameter surface, so existing workflows keep working). Catalog gains the model's full 9-ratio aspect set (adds `4:5`, `5:4`, `21:9`, `9:21` for T2V/Ref2V) and per-second pricing tiers (`<id>:<N>s:<720p|1080p>`, N = 3–15) in `DURATION_PRICED_PROVIDERS` / `VIDEO_DURATION_TIERS` / `RESOLUTION_DURATION_PRICING`. Prompt-wizard capability blurbs updated accordingly.
- Updated dependencies [aac8660]
  - @nodaro/shared@1.7.0

## 1.1.0

### Minor Changes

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

- Updated dependencies [4e9f1b2]
- Updated dependencies [254e7ef]
- Updated dependencies [269d1b6]
- Updated dependencies [7ea3412]
- Updated dependencies [da90853]
  - @nodaro/shared@1.6.0

## 1.0.1

### Patch Changes

- 8661d4a: Registry restore after the license-split wipe: all pre-split packages were removed from npm (their Apache grants covered prompt craft that now lives in FSL-licensed `@nodaro/prompts`). npm permanently burns unpublished version numbers, so every package takes a patch bump. No code changes.
- Updated dependencies [8661d4a]
  - @nodaro/shared@1.4.1

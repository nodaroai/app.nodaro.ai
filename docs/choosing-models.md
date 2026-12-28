# Choosing Models

> Which model should you use? Nodaro exposes 100+ generation models across image, video, audio, and text. This guide groups them by **what you're making** and **how much you want to spend**, so you don't have to read every node page to pick.

Every table on this page is **generated from Nodaro's model catalog** — it never drifts from what the editor actually offers. The same data drives the MCP `list_models` tool, so an AI assistant connected to Nodaro picks from this exact set.

## How credits and tiers work

- **Prices are in credits.** Per-generation cost depends on the model, resolution, duration, and quality. The number in each table is the **default variant** (the bare model with no resolution/quality upgrade); higher settings cost more.
- The tables show the **price a run is charged** on Nodaro Cloud — the figure on the node's Run button, and what `GET /v1/models` and the MCP `list_models` tool return. A self-hosted Cloud-edition install charges at its own pricing settings.
- The exception is a **model a deployment runs on another provider it operates** ([Video route](./features/video-route.md)). The table states the price Nodaro Cloud charges for Seedance 2, Seedance 2 Fast and Seedance 2 Mini, and the default provider's price of every other such model, while the Run button, `GET /v1/models`, `list_models` and `/v1/quote` give the live one, which can then be lower or higher.
- The **Tier** column is a quick budget signal, **relative within each modality**: each tier holds about a third of that modality's models, by default price (models at the same price share a tier).
  - **Everyday** — cheap and fast; the right default for drafts, iteration, and most work.
  - **Standard** — a step up in quality for a moderate cost.
  - **Premium** — top quality, highest cost; reach for these on hero shots and final renders.
  - **—** — a model offered under Nodaro's own label (Nodaro Image Upscale, Nodaro Video Upscale) is not ranked, and its price does not move any other model's tier. Its row's description says what its credit figure buys.
- A **Premium image still costs far less than a Premium video** — don't compare tiers across modalities. Use the credit number for that.
- **⭐ marks the best-in-tier pick** for that family — a safe default when you're unsure.

**Mode codes** in the tables: `t2i` text→image · `i2i` image→image · `edit` targeted edit · `upscale` / `remove-bg` · `t2v` text→video · `i2v` image→video · `v2v` video edit (changes the clip you give it) · `extend` · `motion-transfer` · `lip-sync` · `video-upscale` · `tts` text→speech · `music` · `sfx` · `stt` speech→text · `voice-design` / `voice-changer` · `isolation` · `dubbing` · `forced-alignment`.

## Quick picks by task

Don't know where to start? Find your goal here, then jump to the model in the tables below.

<!-- AUTO-GEN:START model-recommendations -->
| I want… | Models | Notes |
| --- | --- | --- |
| best for typography / logos / text-heavy | GPT Image 2, GPT Image 2.6 Flare | GPT Image 2 for exact copy, labels and non-Latin text; GPT Image 2.6 Flare for posters and layouts, and faster. |
| cheapest realistic image | Z-Image, Qwen, Imagen 4 Fast | Z-Image is the cheapest. Qwen / Imagen4 Fast for slightly higher quality. |
| highest fidelity image | GPT Image 2, GPT Image 2.6 Sunburst, Imagen 4 Ultra | GPT Image 2 for characters and identity; GPT Image 2.6 Sunburst for wide or in-between ratios GPT Image 2 can't draw. |
| image edit / restyle | GPT Image 2.6 Flare (I2I), GPT Image 2 (I2I), Seedream 5 Pro (I2I) | GPT Image 2.6 Flare changes what you ask and keeps the rest; GPT Image 2 i2i for identity-critical edits; Seedream 5 Pro for instruction-based edits. |
| highest-resolution image | Topaz Image Upscale, GPT Image 2, GPT Image 2.6 Sunburst | Generate at the model's top tier, then Topaz upscale 4x (Topaz's only lever is the 1x/2x/4x factor). |
| upscale an image with text, labels or logos | Nodaro Image Upscale | Keeps lettering exactly as written. 1x enhances at the same size; up to 8x. Priced by the output's size, so a small picture costs little. |
| background removal / cutout | Recraft Remove BG | Cheap, no prompt needed. |
| best cinematic video | Kling 3.0, Seedance 2 | Kling 3.0 for music-synced motion; Seedance 2 for reference-driven consistency. |
| cheap batch video clips | VEO 3.1 Lite, Wan 2.2 Turbo, Bytedance Lite I2V | VEO 3.1 Lite is the best price/quality balance with native audio. |
| video with start + end frame | VEO 3.1 Lite, Kling 2.5 Turbo Pro, Hailuo 02 I2V Pro, Hailuo 02 Standard, Seedance 2 | All listed support an end frame; VEO uses imageUrls[start, end]. |
| music / song generation | Suno V6.1, Suno V6.1 Wild, Suno V6, Suno V6 Wild, Suno V6 Mini, Suno v5.5 | New music nodes start on V6.1 for clearer vocals. Pick V6.1 Wild or V6 Wild for bolder, less predictable results; V6 Mini when speed matters; v5.5 / v5 / v4 keep their own character. Same price. |
| voice over / narration | ElevenLabs v4, ElevenLabs v3, ElevenLabs v4 Turbo, ElevenLabs Turbo v2.5 | v4 is the default: [audio tags] for emotion and up to 10,000 characters per request. v3 is the previous expressive model, still selectable. v4 Turbo keeps v4's tags at Turbo's credit price; Turbo v2.5 is the cheapest for plain narration without tags. |
| low-cost narration with a named voice | Gemini 3.8 Flash-Lite TTS, Gemini 3.8 Flash TTS, Gemini 3.1 Flash TTS, Gemini 2.5 Pro TTS | Google's Gemini voices cost far less per character than ElevenLabs. Each speaks only its own named voices (no clones or library voices) and no language is set: the text decides. 3.8 Flash-Lite is the cheapest; 3.8 Flash is the larger 3.8 model; both take their own tone tags (laugh, sigh, short pause…) and a free-text style. 3.1 Flash and 2.5 Pro take [audio tags] and a style, pace, accent and audio profile. |
| lip-sync a portrait to audio | Kling Avatar Pro, Kling Avatar Standard, InfiniTalk | Pro for best mouth shape; InfiniTalk for resolution control. |
| transcription / captions | ElevenLabs STT, Incredibly Fast Whisper, Whisper, Nemotron 3.5 Transcribe | Captions need WORD timestamps: ElevenLabs STT (always), Incredibly Fast Whisper or Nemotron 3.5 Transcribe (on request, with a speaker per word). Plain Whisper returns phrase segments only. To translate the speech (to or from English) instead of transcribing it, use Nemotron 3.5 Transcribe with a target language; a translation carries no word timings. |
| motion transfer (drive a subject by another video) | Kling 2.6 Motion Transfer, Kling 3.0 Motion Transfer | Kling 2.6 base is cheap; Kling 3.0 is premium. |
<!-- AUTO-GEN:END model-recommendations -->

**Editing or restyling a video, motion transfer and motion control.** To edit a video or restyle a video and keep its motion, camera and timing, or for motion transfer or motion control on a whole clip, use **Video Remake** (on Nodaro Cloud; elsewhere, where it is offered), not a model from the tables below: it changes the cast, a prop, the place, the look or the art style of a 4–30 second clip, on its Nodaro Prism and Nodaro Pulse engines (MCP `video_remake`; API `POST /v1/video-remake`). The motion-transfer models above make one still character perform the moves of a reference video. Wan 2.6 and Wan 2.6 Flash video-to-video make a new clip featuring the input video's subject; they neither edit nor restyle the clip.

## Image models

Text-to-image, image-to-image, editing, upscaling, and background removal. For everyday drafts and storyboards, the Everyday tier is plenty; switch to a Premium model for final, high-detail or text-heavy images.

<!-- AUTO-GEN:START model-table-image -->
| Model | Family | Tier | Credits | Modes | Best for |
| --- | --- | --- | --- | --- | --- |
| Grok Imagine 2 Segment Map | xAI | Everyday | 0<!-- credits: grok-2-segment --> | edit | FREE semantic segment map of a prior grok-2 generation — named region masks whose indexes feed grok-2-edit's region targeting. |
| Muse Image 2 | Meta | — | 3<!-- credits: muse-image-2 --> | t2i | Meta Muse Image 2 — pictures at 1K or 2K, same price at either size, in eleven ratios, from text or up to 10 reference images at no extra cost. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| Muse Image 2 (I2I) | Meta | — | 3<!-- credits: muse-image-2-i2i --> | i2i | Image-to-image with Muse Image 2 — edits from up to 10 input images at 1K or 2K, same price at either size. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| Recraft Crisp Upscale | Recraft | Everyday | 3<!-- credits: recraft-upscale --> | upscale | Light-weight image upscale (Recraft Crisp). |
| ⭐ Z-Image | Tongyi-MAI | Everyday | 3<!-- credits: z-image --> | t2i | Cheapest model in catalog. Fast, stylized output. Limited aspect ratios. |
| Flux 2 Klein (Open) | Black Forest Labs | Everyday | 4<!-- credits: flux-2-klein --> | t2i | Open Flux 2 9B from BFL — fast. Runs direct on Replicate. |
| Recraft Remove BG | Recraft | Everyday | 4<!-- credits: recraft-remove-bg --> | remove-bg | Remove image background. Cheap utility. |
| FLUX 3 Klein | Black Forest Labs | Everyday | 5<!-- credits: flux-3-klein --> | t2i | FLUX 3 Klein - the light model of FLUX 3: fast and low cost, at 1K by default, 2K or 4K, in nine shapes, PNG or JPEG. Add images and it edits from up to 10 references, at the same price. |
| FLUX 3 Klein (I2I) | Black Forest Labs | Everyday | 5<!-- credits: flux-3-klein-i2i --> | i2i | FLUX 3 Klein edits - fast, low-cost changes from 1 to 10 reference images, which cost nothing extra. 1K by default, 2K or 4K, PNG or JPEG; auto keeps the first image's shape. |
| Nodaro Image Upscale | Nodaro Upscale | — | 5<!-- credits: nodaro-image-upscale:2K --> | upscale | Image upscale at 1x (enhance only), 2x, 4x or 8x. Restores detail and keeps lettering exactly as written; the output is the input times the factor, nothing cropped. Priced by the output's size. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| MiniMax H3 Image | MiniMax | Everyday | 6<!-- credits: minimax-h3-image --> | t2i | MiniMax H3 Image: detailed pictures up to about 16 MP at 4K, with readable text inside the picture. Ten shapes plus auto, the same price at 1K and 2K (2K by default), PNG or JPEG. |
| MiniMax H3 Image (I2I) | MiniMax | Everyday | 7<!-- credits: minimax-h3-image-i2i --> | i2i | MiniMax H3 Image edits: change or combine up to 16 reference images in one edit, with readable text, up to about 16 MP at 4K. Priced by size and by reference image; auto keeps the first image's shape. |
| Grok Imagine | xAI | Everyday | 11<!-- credits: grok --> | t2i, t2v | Expressive, high-contrast output. Supports both image and video. |
| Grok Imagine (I2I) | xAI | Everyday | 11<!-- credits: grok-i2i --> | i2i | Image-to-image with Grok. |
| Grok Imagine 2 | xAI | Everyday | 11<!-- credits: grok-2 --> | t2i | Grok Imagine Image 2.0 — expressive, high-contrast t2i. Generations chain into grok-2-segment (free named region masks) and grok-2-edit (region-targeted edits). |
| Grok Imagine 2 (reference) | xAI | Everyday | 11<!-- credits: grok-2-i2i --> | i2i | grok-2 guided by ONE reference image via the segment-map → image-edit chain — preserves the reference's composition while applying the prompt. |
| Grok Imagine 2 Edit | xAI | Everyday | 11<!-- credits: grok-2-edit --> | edit | Prompt-edit a prior grok-2 generation by task id. Optional mask indexes (from grok-2-segment) restrict the edit to named regions. |
| Imagen 4 Fast | Google | Everyday | 11<!-- credits: imagen4-fast --> | t2i | Cheaper / quicker Imagen 4 tier. |
| Nano Banana 2 Lite | Google | Everyday | 11<!-- credits: nano-banana-2-lite --> | t2i, i2i | Lightweight Nano Banana 2 (Gemini 3.1 Flash-Lite) — fast, low-cost 1K generation and editing. |
| Nano Banana 2.1 | Google | Everyday | 11<!-- credits: nano-banana-2-1 --> | t2i, i2i | Google's high-efficiency image model for generation and editing — sharper quality, prompt adherence, character consistency and text rendering, up to 10 references and 4K output. |
| Nano Banana Edit | Google | Everyday | 11<!-- credits: nano-banana-edit --> | edit | Image-to-image edits via Google's Nano Banana family. Good general-purpose editor. |
| Qwen | Alibaba | Everyday | 11<!-- credits: qwen --> | t2i | Cheap, fast, decent quality. Native negative-prompt support. |
| Qwen (I2I) | Alibaba | Everyday | 11<!-- credits: qwen-i2i --> | i2i | Image-to-image with Qwen. |
| Seedream 5 Flash | Bytedance | Everyday | 11<!-- credits: seedream-5-flash --> | t2i | Fast, low-cost Seedream 5 — quick generations at 1K or 2K, same price at either size. |
| Seedream 5 Flash (I2I) | Bytedance | Everyday | 11<!-- credits: seedream-5-flash-i2i --> | i2i | Image-to-image with Seedream 5 Flash — fast edits from up to 10 input images at 1K or 2K, same price at either size. |
| Wan 2.7 | Alibaba | Standard | 14<!-- credits: wan-2.7 --> | t2i | Wan 2.7 text-to-image — 1K/2K/4K, up to 9 optional style/character reference images. |
| Flux 2 Pro | Black Forest Labs | Standard | 15<!-- credits: flux --> | t2i | Flux 2 Pro text-to-image. Strong realism, fast. Resolution lever to 2K. |
| Flux 2 Pro (I2I) | Black Forest Labs | Standard | 15<!-- credits: flux-pro-i2i --> | i2i | Image-to-image with Flux Pro. Cheaper than Flex variant, good general edits. |
| Flux Kontext Pro | Black Forest Labs | Standard | 15<!-- credits: flux-kontext --> | t2i, edit | Context-aware editing and style transfer. Strong at preserving subject identity through edits. |
| Qwen Edit | Alibaba | Standard | 15<!-- credits: qwen-edit --> | edit | Qwen image edit endpoint with native negative prompt. |
| Seedream 5 Lite | Bytedance | Standard | 16<!-- credits: seedream-5-lite --> | t2i | Newer Seedream 5 Lite — instruction-based generation, visual reasoning. |
| Seedream 5 Lite (I2I) | Bytedance | Standard | 16<!-- credits: seedream-5-lite-i2i --> | i2i | Image-to-image with Seedream 5 Lite. |
| GPT Image 2.5 Flare | OpenAI | Standard | 17<!-- credits: gpt-image-2-5-flare --> | t2i | Fast everyday GPT Image 2.5 - higher quality than GPT Image 2 at about half the latency. The default of the pair: social and creator content, campaign variants, thumbnails, rapid iteration, high-volume work. |
| GPT Image 2.5 Flare (I2I) | OpenAI | Standard | 17<!-- credits: gpt-image-2-5-flare-i2i --> | i2i | Fast GPT Image 2.5 edits (up to 16 source images) - the default when you are iterating rather than finishing. |
| GPT Image 2.5 Sunburst | OpenAI | Standard | 17<!-- credits: gpt-image-2-5-sunburst --> | t2i | Precision GPT Image 2.5 - trades generation time for tighter control and detail fidelity. Pick it for brand-sensitive and production work: packaging, diagrams, ecommerce retouching, polished campaign creative. |
| GPT Image 2.5 Sunburst (I2I) | OpenAI | Standard | 17<!-- credits: gpt-image-2-5-sunburst-i2i --> | i2i | Precision GPT Image 2.5 edits (up to 16 source images) - the most controlled edit in the GPT family, at the cost of a longer run. |
| Seedream 5.5 | Bytedance | Standard | 18<!-- credits: seedream-5-5 --> | t2i | Seedream 5.5 - more natural light, materials and skin, and dense small text that stays readable. A transparent background in one step, PNG or JPEG, at 1K, 1.5K, 2K (the default) or 3K; 1K and 1.5K cost the same. |
| Ideogram V3 | Ideogram | Standard | 20<!-- credits: ideogram-v3 --> | t2i | Strong typography and stylized illustration. Speed/quality tiered (TURBO/BALANCED/QUALITY). |
| Seedream 5 Pro | Bytedance | Standard | 20<!-- credits: seedream-5-pro --> | t2i | Flagship Seedream 5 Pro — strongest instruction following and visual reasoning. Basic = 1K, high = 2K. |
| ⭐ GPT Image 2 | OpenAI | Standard | 21<!-- credits: gpt-image-2 --> | t2i | Next-gen GPT Image — broader aspect ratios, resolution-based pricing (1K/2K/4K). |
| GPT Image 2 (I2I) | OpenAI | Standard | 21<!-- credits: gpt-image-2-i2i --> | i2i | Image-to-image with GPT Image 2. |
| Seedream 5 Pro (I2I) | Bytedance | Standard | 21<!-- credits: seedream-5-pro-i2i --> | i2i | Image-to-image with Seedream 5 Pro — multi-reference instruction edits. Basic = 1K, high = 2K. |
| GPT Image 2.6 Flare | OpenAI | Premium | 22<!-- credits: gpt-image-2-6-flare --> | t2i | Fast GPT Image 2.6 - pick it for speed: posters, product shots and quick iteration, with stronger layouts. Up to 4K, quality from low to max or auto (priced up to the max), a transparent background at 1K. Writes PNG, JPEG, WebP, an animated GIF or an SVG. |
| GPT Image 2.6 Flare (I2I) | OpenAI | Premium | 22<!-- credits: gpt-image-2-6-flare-i2i --> | i2i | Fast GPT Image 2.6 edits - up to 16 input images, priced per image. Writes PNG, JPEG, WebP, an animated GIF or an SVG. Takes an inpainting mask (PNG, JPEG or WebP; the rest of the picture is kept as it was). Pick it while iterating. |
| GPT Image 2.6 Sunburst | OpenAI | Premium | 22<!-- credits: gpt-image-2-6-sunburst --> | t2i | Precision GPT Image 2.6 - pick it when every detail counts: the strongest consistency across edits and the finest detail. Up to 4K, quality from low to max or auto (priced up to the max), a transparent background at 1K. Writes PNG, JPEG, WebP, an animated GIF or an SVG. |
| GPT Image 2.6 Sunburst (I2I) | OpenAI | Premium | 22<!-- credits: gpt-image-2-6-sunburst-i2i --> | i2i | Precision GPT Image 2.6 edits - up to 16 input images, priced per image. Writes PNG, JPEG, WebP, an animated GIF or an SVG. Takes an inpainting mask (PNG, JPEG or WebP; the rest of the picture is kept as it was). Pick it for finished, detail-critical edits. |
| Imagen 4 | Google | Premium | 22<!-- credits: imagen4 --> | t2i | Google's Imagen 4 — strong photographic quality and prompt fidelity. |
| Nano Banana 2 | Google | Premium | 22<!-- credits: nano-banana-2 --> | t2i, i2i | Newer Nano Banana with native resolution control (1K/2K/4K) and Google Search context. |
| Nano Banana 3 | Google | Premium | 22<!-- credits: nano-banana-3 --> | t2i, i2i | Google's newest Nano Banana for generation and editing — up to 14 references, one video as a reference, a transparent or opaque background, and output up to 8K. Its edits take an inpainting mask (up to 13 images with one, and no video; the result keeps the photo's shape). |
| Seedream 5.5 (I2I) | Bytedance | Premium | 22<!-- credits: seedream-5-5-i2i --> | i2i | Seedream 5.5 edits - change what you ask, round after round, and the rest of the picture stays as it was. Up to 10 input images, priced per image; a transparent background, PNG or JPEG, at 1K, 1.5K, 2K (the default) or 3K. |
| Nano Banana 3 Upscale | Google | Premium | 25<!-- credits: nano-banana-3-upscale --> | upscale | Upscales one PNG or JPEG to 2K, 4K or 8K while keeping its composition and aspect ratio. No prompt. Priced by the target size. |
| Flux 2 Pro (Safety Tolerance) | Black Forest Labs | Premium | 26<!-- credits: flux-2-pro --> | t2i, i2i | BFL Flux 2 Pro flagship via Replicate. Accepts up to 4 reference images. |
| Flux Kontext Max | Black Forest Labs | Premium | 28<!-- credits: flux-kontext-max --> | t2i, edit | Premium Kontext — highest fidelity context-aware edits. |
| Topaz Image Upscale | Topaz | Premium | 28<!-- credits: topaz-image-upscale --> | upscale | High-quality image upscale at 1x (enhance only), 2x or 4x. Best for production-ready output. |
| Kling Image 4.0 | Kuaishou | Premium | 32<!-- credits: kling-image-4 --> | t2i | Kling Image 4.0: native 2K, 4K or 8K pictures, text in quotation marks drawn into the image, and coherent sets of 2 to 10 images from one prompt. Eight shapes plus auto. |
| FLUX Fill Pro | Black Forest Labs | Premium | 33<!-- credits: flux-fill --> | edit | Masked inpainting from BFL via Replicate: repaints the mask's white area; the result keeps the image's size. |
| Imagen 4 Ultra | Google | Premium | 33<!-- credits: imagen4-ultra --> | t2i | Premium Imagen 4 — highest fidelity, slower / more credits. |
| Kling Image 4.0 (I2I) | Kuaishou | Premium | 33<!-- credits: kling-image-4-i2i --> | i2i | Kling Image 4.0 with input images: up to 10 reference images and named subjects in all (a wired character with 2 to 4 views is one subject, called by name in the prompt), at 2K, 4K or 8K, one picture or a set of 2 to 10. |
| Kontext Multi (Open) | Black Forest Labs | Premium | 33<!-- credits: kontext-multi --> | i2i, edit | Multi-image Flux Kontext Pro via Replicate — up to 4 input images. |
| Wan 2.7 Pro | Alibaba | Premium | 33<!-- credits: wan-2.7-pro --> | t2i | Wan 2.7 Pro text-to-image — higher quality, 1K/2K/4K, no image input. |
| Flux 2 Flex | Black Forest Labs | Premium | 39<!-- credits: flux-flex --> | t2i | Flux 2 Flex — premium fidelity, more flexible composition. Pricier than Pro. |
| Ideogram Edit | Ideogram | Premium | 50<!-- credits: ideogram-edit --> | edit | Inpainting / mask-based editing with Ideogram. Pair with a mask URL. |
| Ideogram Remix | Ideogram | Premium | 50<!-- credits: ideogram-remix --> | i2i | Ideogram remix — character-aware restyling driven by reference images. |
| Nano Banana Pro | Google | Premium | 50<!-- credits: nano-banana-pro --> | t2i, i2i | Top-tier Nano Banana — best for text rendering, diagrams, and complex compositions. |
| Flux 2 Flex (I2I) | Black Forest Labs | Premium | 66<!-- credits: flux-i2i --> | i2i | Image-to-image with Flux Flex. Honors source image structure while applying prompt. |
| Flux 2 Max (Safety Tolerance) | Black Forest Labs | Premium | 77<!-- credits: flux-2-max --> | t2i, i2i | BFL Flux 2 Max — even larger sibling of Pro via Replicate, up to 8 reference images. Variable pricing by MP and ref count. |
<!-- AUTO-GEN:END model-table-image -->

## Video models

Many video models support **both** `t2v` and `i2v` from the same id — the Generate Video node picks the mode based on whether you wired an image in. Watch the `audio` feature (native sound/dialogue), duration limits, and whether the model accepts a start **and** end frame. Everyday models are great for batch B-roll; Premium models (Kling 3.0, Seedance 2) are for cinematic, multi-subject, or audio-driven shots.

<!-- AUTO-GEN:START model-table-video -->
| Model | Family | Tier | Credits | Modes | Best for |
| --- | --- | --- | --- | --- | --- |
| Nodaro Video Upscale | Nodaro Upscale | — | 11<!-- credits: nodaro-video-upscale:transparent:1080p:per-sec --> | video-upscale | Upscale any clip of up to 60 seconds and 50 MB, in one of two modes. Transparent (the default) keeps the clip's original colours and look, the safer choice for people and faces: 720p, 1080p, 2K or 4K, priced per second of the clip at its exact length. Sharp adds crisp detail, suiting objects, products, scenery and text more than people: 1080p, 2K or 4K, priced per whole second. Both keep the clip's shape, frame rate, length and sound. The listed price is one second of the clip at 1080p in Transparent. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| LongCat Avatar 1.6 | LongCat | Everyday | 17<!-- credits: longcat-avatar-1-6:480p:per-second --> | lip-sync | Animate a portrait or illustrated character to speech or singing for 1–180 seconds. Optional motion and camera direction, repeatable seed and 25 fps output. Price shown for one second at 480p. Default resolution is 720p. |
| VEO 1080p Upscale | Google | Everyday | 22<!-- credits: veo-1080p --> | video-upscale | Upscale VEO output to 1080p. |
| Bytedance Lite I2V | Bytedance | Everyday | 33<!-- credits: bytedance-lite --> | i2v, t2v | Cheapest Bytedance video tier with end-frame support. |
| OmniHuman 2.0 | Bytedance | Everyday | 39<!-- credits: omnihuman-2-0:per-second --> | lip-sync | Talking avatar from one still image + audio, driven by the voice with an optional prompt for the scene, motion and camera. 720p, 4 seconds to 5 minutes, charged per second of audio. |
| Grok Imagine (I2V) | xAI | Everyday | 44<!-- credits: grok-i2v --> | i2v | Grok image-to-video — stylized motion. 6s or 10s. |
| Topaz Video Upscale | Topaz | Everyday | 44<!-- credits: topaz-video:per-unit --> | video-upscale | High-quality video upscale and enhancement to 720p, 1080p or 4K at 15–60 fps (frames are interpolated). Metered: the price is per Topaz unit, and a run uses a few units per output gigapixel. |
| Grok Imagine Video 1.5 | xAI | Everyday | 55<!-- credits: grok-imagine-video-1.5 --> | i2v | Grok Imagine Video 1.5 — 1–15s at 480p, 720p or 1080p, per-second pricing. An exact first and last frame (the same image as both makes a seamless loop) and up to 4 in-between frames. Requires an input image. |
| Bytedance Pro Fast I2V | Bytedance | Everyday | 66<!-- credits: bytedance-pro-fast --> | i2v | Faster Bytedance Pro variant. |
| Bytedance Pro I2V | Bytedance | Everyday | 66<!-- credits: bytedance-pro --> | i2v, t2v | Pro Bytedance video tier — better quality. |
| Grok Imagine Extend | xAI | Everyday | 77<!-- credits: grok-extend:6s:720p --> | extend | Extend a Grok Imagine video you made here (from text or an image) by 6 or 10 seconds, at the video's own resolution (480p or 720p). |
| VEO 3.1 Lite | Google | Everyday | 83<!-- credits: veo3_lite --> | i2v, t2v | VEO 3.1 Lite — most cost-effective VEO tier for high-volume generation. 4/6/8s with audio, supports first+last frame. |
| VEO Extend | Google | Everyday | 83<!-- credits: veo-extend --> | extend | Continue a VEO 3.1 clip you made here by another segment, on VEO 3.1 Lite. |
| Hailuo 02 Standard | MiniMax | Everyday | 88<!-- credits: hailuo-standard --> | i2v, t2v | Hailuo 02 Standard — economical option with end-frame support. |
| Hailuo 2.3 Standard | MiniMax | Everyday | 88<!-- credits: hailuo-2.3 --> | i2v | Cheaper Hailuo 2.3 tier — good baseline quality. |
| Wan 2.6 Flash | Alibaba | Everyday | 88<!-- credits: wan-flash --> |  | Faster Wan 2.6 video-to-video: a new clip featuring the subject of the input video, in the scene the prompt describes (not an edit or restyle of the clip); optional audio and multi-shot. |
| Wan 2.2 Turbo | Alibaba | Everyday | 110<!-- credits: wan-turbo --> | i2v, t2v | Cheap, fast Wan turbo — 5s. Serves both i2v and t2v under one id. |
| LatentSync | LatentSync | Everyday | 125<!-- credits: latentsync:15s --> | lip-sync | Diffusion lip sync on an existing video — strong on singing and expressive vocals. Video input, charged by what the run uses. |
| Hailuo 2.3 Pro | MiniMax | Everyday | 132<!-- credits: hailuo-2.3-pro --> | i2v | Hailuo 2.3 Pro — newer Hailuo with 768P / 1080P resolutions. |
| PixVerse V6 Extend | PixVerse | Everyday | 132<!-- credits: pixverse-v6-extend:5s:720p:audio --> | extend | Extend ANY video with PixVerse V6: 1–15s continuation at 360p to 1080p, with optional sound, joined onto your original clip. |
| Video Analysis (Lite) | Nodaro | Everyday | 156<!-- credits: video-analysis:lite:1s --> | video-analysis | Get a shot list, camera moves and audio cues in one tuned pass with automated timing checks. Billed per started second. |
| Hailuo 02 I2V Pro | MiniMax | Everyday | 165<!-- credits: minimax --> | i2v, t2v | Hailuo 02 Pro — strong photoreal motion, fixed 6-second clips. Supports end frame. |
| Kling 2.6 Motion Transfer | Kuaishou | Everyday | 165<!-- credits: motion-transfer --> | motion-transfer | Transfer the motion from a driving video onto a still subject. Kling 2.6 base. |
| Muse Video 2.0 | Meta | Everyday | 165<!-- credits: muse-video-2 --> | i2v, t2v | Meta Muse Video 2.0 — 720p video with its sound in one pass, 4–30s or a length the model picks, from text or up to 20 image / 5 video / 5 audio references (mention them as @Image1, @Video1, @Audio1). A start frame guides the clip as a reference image; it is not guaranteed to be its exact first frame. No end frame, no seed. Priced per second of output video: reference images, videos and audio do not change the price. |
| PixVerse V6 Max | PixVerse | Everyday | 165<!-- credits: pixverse-v6-max --> | i2v, t2v | PixVerse V6 Max — cinematic video from text or from an exact first frame, 1–15s at 360p to 1080p, with optional native audio (on by default; it changes the price). Strong prompt following, camera control and on-screen text. |
| Depth Anything (per frame) | Depth Anything | Everyday | 176<!-- credits: depth-anything-frames --> | video-depth | Depth Anything v1 run on each frame. Grayscale or inferno colormap; may flicker between frames. Up to 80 s. |
| Kling 2.5 Turbo Pro | Kuaishou | Everyday | 176<!-- credits: kling-turbo --> | i2v, t2v | Faster Kling with strong motion. Supports end frame. |
| Kling 2.6 | Kuaishou | Everyday | 176<!-- credits: kling --> | i2v, t2v | Kling 2.6 I2V — strong motion realism. 5s/10s, optional native audio. |
| Wan 3.0 | Alibaba | Everyday | 189<!-- credits: wan-3 --> | i2v, t2v | Wan 3.0 — multimodal: first/last frame or image/video/audio references, native audio, 2-30s at 480p/720p/1080p. |
| Gemini Omni | Google | Everyday | 198<!-- credits: gemini-omni-video --> | i2v, t2v | Google multimodal video with native audio; text/image-to-video + video-edit. |
| Gemini Omni Flash | Google | Everyday | 198<!-- credits: gemini-omni-flash --> | i2v, t2v | Google Gemini Omni Flash — faster Omni tier: multimodal video with native audio, text/image-to-video + video-edit. |
| Gemini Omni Flash 1.2 | Google | Everyday | 198<!-- credits: gemini-omni-flash-1-2 --> | i2v, t2v | Google Gemini Omni Flash 1.2 — 3–15s video with native sound, from 360p to 4K: from text, up to 6 reference images, exact first and last frames, or a video edit. Priced per second. |
| LTX 2.3 Fast | Lightricks | Everyday | 198<!-- credits: ltx-2.3-fast --> | i2v, t2v | Lightricks LTX 2.3 Fast — text/image→video up to 20s at 1080p (6/8/10s at 2K and 4K). No audio input, no extend. |
| Wan 2.6 I2V | Alibaba | Everyday | 198<!-- credits: wan-i2v --> | i2v | Wan 2.6 image-to-video — 5/10/15s at 720p/1080p. |
| Vidu Q4 | Vidu | Standard | 209<!-- credits: vidu-q4 --> | i2v | Vidu Q4 — start-frame or reference-driven video (up to 15 reference images + 3 MP3 voice/sound clips), native audio, 3-16s at 540p to 4K. |
| Seedance 2 Mini | Bytedance | Standard | 218<!-- credits: seedance-2-mini --> | i2v, t2v | Budget Seedance 2 tier — 480p/720p only, per-second pricing by resolution. |
| MAGI-2 | Sand AI | Standard | 220<!-- credits: magi-2 --> | i2v, t2v | Sand AI MAGI-2 — 1080p video with its sound in one pass, 4–30s, from text or up to 10 image / 5 video / 5 audio references (audio alone works). A wired first (and last) frame guides the clip; it is not guaranteed to be its exact first frame. Dialogue written in quotes is spoken. No seed. Priced per second of output video: reference images, videos and audio do not change the price. |
| MiniMax H3 | MiniMax | Standard | 220<!-- credits: minimax-h3 --> | i2v, t2v | MiniMax H3 — premium multimodal tier: first/last frame + image/video/audio references, native audio, 2K (default) or 768P output, 4-15s per-second pricing. |
| Kling 4.0 Flash | Kuaishou | Standard | 242<!-- credits: kling-4-flash --> | i2v, t2v | Kling 4.0 Flash — the faster, lower-cost Kling 4.0 at 720p, up to 20s with native audio; a start frame, reference images, videos and characters (each can carry a voice clip), or plain text. |
| LTX 2.3 Pro | Lightricks | Standard | 264<!-- credits: ltx-2.3-pro --> | i2v, t2v | Lightricks LTX 2.3 Pro — text/image/audio→video up to 4K, 6/8/10s, end-frame interpolation. |
| Wan Animate Replace | Alibaba | Standard | 281<!-- credits: wan-animate-replace --> | motion-transfer | Wan 2.2 Animate: replaces the person in a driving video with the subject of a still image, keeping the motion. |
| Wan 2.6 | Alibaba | Standard | 297<!-- credits: wan --> | t2v | Wan 2.6 — text-to-video and video-to-video under a single id. Its video-to-video makes a new clip featuring the subject of the input video, in the scene the prompt describes; it does not edit or restyle the clip. |
| HappyWan | Alibaba | Standard | 306<!-- credits: happywan --> | i2v, t2v, v2v | HappyWan — multimodal: first and/or last frame or up to 50 image / 10 video / 10 audio references, native sound, 2-45s or a length the model picks, at 480p/720p/1080p; and video edits by instruction. |
| HappyHorse 1.1 | HappyHorse | Standard | 311<!-- credits: happyhorse --> | t2v | HappyHorse 1.1 text-to-video — 3–15s at 720p/1080p, 9 aspect ratios incl. 21:9/9:21, per-second pricing. |
| HappyHorse 1.1 I2V | HappyHorse | Standard | 311<!-- credits: happyhorse-i2v --> | i2v | HappyHorse 1.1 image-to-video — 3–15s at 720p/1080p, aspect ratio inferred from input image, per-second pricing. |
| HappyHorse 1.1 Ref2V | HappyHorse | Standard | 311<!-- credits: happyhorse-ref2v --> | i2v | HappyHorse 1.1 reference-to-video — 1–9 reference images, 3–15s at 720p/1080p, per-second pricing. |
| Kling 3.0 Motion Transfer | Kuaishou | Standard | 330<!-- credits: kling-3.0-motion --> | motion-transfer | Premium motion transfer via Kling 3.0. |
| Muse Video 2.0 Extend | Meta | Standard | 330<!-- credits: muse-video-2-extend:720p:per-2s:10u --> | extend | Extend ANY video with Meta Muse Video 2.0: a 4–30s continuation with its sound, made from the source's last 10 seconds at 720p; only the new seconds are joined onto the whole source. It follows the prompt: describing a new subject or place can start a new shot. Held per second of video sent and added, charged for the seconds the model returns; the figure is the hold of the default run, 10s added to a source of 10s or more. |
| Wan 2.7 I2V | Alibaba | Standard | 330<!-- credits: wan-2.7-i2v --> | i2v | Wan 2.7 image-to-video — 2–15s at 720p/1080p, supports start+end frame. |
| Wan 2.7 T2V | Alibaba | Standard | 330<!-- credits: wan-2.7-t2v --> | t2v | Wan 2.7 text-to-video — 2–15s at 720p/1080p. |
| Wan 2.7 VideoEdit | Alibaba | Standard | 330<!-- credits: wan-videoedit --> | v2v | Guided video editing of a 2-10s clip with optional reference image, audio control, and prompt expansion; priced per second of the clip it delivers. |
| Luma Modify | Luma | Standard | 352<!-- credits: luma-modify --> | v2v | Luma Modify — changes or restyles an existing video from a prompt. |
| Wan 3.0 Prime | Alibaba | Standard | 352<!-- credits: wan-3-prime --> | i2v, t2v | Wan 3.0 Prime — Alibaba's high-speed Wan 3.0 tier: same multimodal surface and 2-30s range, faster turnaround at a higher per-second rate. |
| Seedance 2.6 Flash | Bytedance | — | 381<!-- credits: seedance-2-6-flash --> | i2v, t2v, v2v | Seedance 2.6 Flash — the faster, lower-cost tier of Seedance 2.6: 4–30s with native sound at 720p or 1080p, from text, a first frame, first and last frames, or up to 10 image / 5 video / 5 audio references, and video edits by instruction. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| HappyHorse Edit | HappyHorse | Standard | 385<!-- credits: happyhorse-edit --> | v2v | HappyHorse video-edit — video-to-video transformation of a 3-60s clip, 720p/1080p output; priced per started half-second of the clip, above the listed flat price. |
| Kling 4.0 | Kuaishou | Standard | 396<!-- credits: kling-4 --> | i2v, t2v | Kling 4.0 — up to 30s at up to 4K (HDR at 1080p and 4K) with native audio and lip-sync; reference images, videos, characters and voices, or plain text. |
| Kling 4.0 Keyframes | Kuaishou | Standard | 396<!-- credits: kling-4-keyframes --> | i2v, t2v | Kling 4.0 Keyframes — start frame, up to 8 in-between frames and an end frame; up to 30s at up to 4K (HDR at 1080p and 4K) with native audio. |
| ⭐ Kling 3.0 | Kuaishou | Standard | 418<!-- credits: kling-3.0 --> | i2v, t2v | Premium Kling 3.0 — variable 3-15s duration, native audio, 720P/1080P. |
| Kling Avatar Standard | Kuaishou | Standard | 418<!-- credits: kling-avatar --> | lip-sync | Lip-sync a still portrait to driving audio. Standard quality. |
| VEO 4K Upscale | Google | Standard | 418<!-- credits: veo-4k --> | video-upscale | Upscale VEO output to 4K. |
| Gemini Omni Flash 1.2 Extend | Google | Standard | 429<!-- credits: gemini-omni-flash-1-2-extend:720p:sent-10s:added-8s --> | extend | Extend ANY 16:9 or 9:16 video with Gemini Omni Flash 1.2: a 3–10s continuation with sound, from 360p to 4K, of the source's last 10 seconds, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more. |
| LTX 2.5 Fast | Lightricks | Standard | 429<!-- credits: ltx-2.5-fast --> | i2v, t2v | Lightricks LTX 2.5 Fast — picture and sound (dialogue, effects, ambience) in one pass, from text or a start frame, or to an audio clip (2–20s, the clip as long as the audio); 6–20s at 720p or 1080p, 6–10s at 1440p or 48/50 fps. Quoted text is spoken; several shots can be written in one prompt. |
| Kling 2.1 Master | Kuaishou | Premium | 440<!-- credits: kling-master --> | i2v | Master tier I2V — strong cinematic quality. |
| Wan Animate Move | Alibaba | Premium | 451<!-- credits: wan-animate-move:720p --> | motion-transfer | Wan 2.2 Animate: moves the subject of a still image with the motion of a driving video. |
| Kling 4 Extend | Kuaishou | Premium | 468<!-- credits: kling-4-extend:5s:720p --> | extend | Extend ANY video with Kling 4: 3–30s continuation (audio included), stitched into one seamless clip. |
| InfiniTalk | InfiniTalk | Premium | 495<!-- credits: infinitalk --> | lip-sync | Audio-driven talking-head from a still image. 480p / 720p. |
| Seedance 2.6 Flash Extend | Bytedance | — | 510<!-- credits: seedance-2-6-flash-extend:720p:per-2000s:0.009u --> | extend | Extend ANY video with Seedance 2.6 Flash: a 4–30s continuation (audio included) of the source's last 10 seconds at 720p or 1080p, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| Seedance 2 Fast | Bytedance | Premium | 538<!-- credits: seedance-2-fast --> | i2v, t2v | Cheaper / quicker Seedance 2 tier. |
| LTX 2.5 Pro | Lightricks | Premium | 561<!-- credits: ltx-2.5-pro --> | i2v, t2v | Lightricks LTX 2.5 Pro — picture and sound in one pass with finer faces, textures and on-screen text than LTX 2.5 Fast, from text or a start frame; 6/8/10s at 720p or 1080p, 24–50 fps. Quoted text is spoken. |
| HappyWan Prime | Alibaba | Premium | 570<!-- credits: happywan-prime --> | i2v, t2v, v2v | HappyWan Prime — the higher HappyWan tier: the same inputs, sound, 2-45s range and video edits at a higher per-second rate, plus 4K (with an HDR option and the UHD and DCI frames); reference videos are billed at a lower input rate. |
| Kling 3 Omni | Kuaishou | Premium | 616<!-- credits: kling-3-omni --> | i2v | Kling 3 Omni — 3-15s, 720p/1080p, start and end frame or up to 7 reference images, native audio. |
| Kling 4.5 Preview | Kuaishou | Premium | 616<!-- credits: kling-4-5-preview --> | i2v, t2v | Generate 3–45 seconds with sound from text or a start frame, optionally with an end frame. A draft can be finalized once at 1080p where available. |
| Kling 4.5 Preview HD (from draft) | Kuaishou | Premium | 616<!-- credits: kling-4-5-preview-hd --> | video-upscale | Render your Kling 4.5 Preview draft at 1080p once within seven days. |
| Seedance 2 | Bytedance | Premium | 666<!-- credits: seedance-2 --> | i2v, t2v | Seedance 2 — premium tier with native audio. Per-second pricing by resolution. |
| Seedance 2.0 Extend | Bytedance | Premium | 688<!-- credits: seedance-2-0-extend:8s:720p --> | extend | Extend ANY video with Seedance 2.0: 4–15s continuation (audio included), stitched into one seamless clip. |
| PixVerse V7 | PixVerse | Premium | 781<!-- credits: pixverse-v7 --> | i2v, t2v | Generate 3–60s from text, an exact first frame or Fusion references. Mention @image1, @video1 and @audio1 followed by a space. Reference video adds its combined duration to the price. Native audio is optional. |
| HappyWan Extend | Alibaba | Premium | 825<!-- credits: happywan-extend:720p:per-2s:7.5u --> | extend | Extend ANY video with HappyWan: a 2–45s continuation (sound on unless turned off) of the source's last 10 seconds at 480p, 720p or 1080p, joined onto it. Charged per second of video sent and added; the figure is the default run, 5s added at 720p to a source of 10s or more. |
| Kling Avatar Pro | Kuaishou | Premium | 836<!-- credits: kling-avatar-pro --> | lip-sync | Premium lip-sync — better mouth shape and timing. |
| Seedance 2.5 Flash | Bytedance | Premium | 902<!-- credits: seedance-2-5-flash --> | i2v, t2v, v2v | Seedance 2.5 Flash — the faster, lower-cost tier of Seedance 2.5: 4–30s with native sound at 480p or 720p, from text, a first frame or first and last frames, up to 10 image / 5 video / 5 audio references (audio alone works too), and video edits by instruction. |
| Seedance 2.6 | Bytedance | — | 946<!-- credits: seedance-2-6 --> | i2v, t2v | Seedance 2.6 — 4–30s in one shot with native sound at 720p, 1080p or 4K, from text, a first frame, first and last frames, or up to 30 image / 10 video / 10 audio references. Offered on Nodaro Cloud; a self-hosted install lists it only where its deployment serves it. |
| Seedance 2.5 | Bytedance | Premium | 948<!-- credits: seedance-2-5 --> | i2v, t2v, v2v | Seedance 2.5 — up to 30s in one shot, native audio, wide multimodal references. 480p/720p/1080p, and native 4K (slower to render). |
| AI Audit | Nodaro | Premium | 1181<!-- credits: video-audit --> | video-audit | Re-watches a clip against a wired analysis, applies video-verified corrections under guards, and returns a disclosed report of what changed. Billed per duration bucket. |
| HappyWan Prime Extend | Alibaba | Premium | 1217<!-- credits: happywan-prime-extend:720p:per-2s:5.5u --> | extend | Extend ANY video with HappyWan Prime, the higher HappyWan tier: a 2–45s continuation (sound on unless turned off) of the source's last 10 seconds at 480p, 720p or 1080p, or at 4K for a source that is already 4K, joined onto it. Charged per second added, and per second of video sent at a lower rate; the figure is the default run, 5s added at 720p to a source of 10s or more. |
| Seedance 2.5 Flash Extend | Bytedance | Premium | 1268<!-- credits: seedance-2-5-flash-extend:720p:per-2s:9u --> | extend | Extend ANY video with Seedance 2.5 Flash, the faster and lower-cost tier: a 4–30s continuation (audio included) of the source's last 10 seconds at 480p or 720p, joined onto it. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more. |
| Seedance 2.5 Extend | Bytedance | Premium | 1881<!-- credits: seedance-2-5-extend:720p:per-2s:9u --> | extend | Extend ANY video with Seedance 2.5: a 4–30s continuation (audio included) of the source's last 10 seconds, joined onto it, at 480p, 720p, 1080p or (for a 4K source) 4K. Charged per second of video sent and added; the figure is the default run, 8s added at 720p to a source of 10s or more. |
| AI Audit (with analysis run) | Nodaro | Premium | 2149<!-- credits: video-audit:auto --> | video-audit | Same video-verified audit as AI Audit, but auto-runs a fast analysis first when none is wired in, then applies corrections under guards and returns a disclosed report. Billed per duration bucket. |
| Video Analysis (Smart) | Nodaro | Premium | 2499<!-- credits: video-analysis:smart --> | video-analysis | Plan a recreation with multiple models and passes, plus automated checks for timing and continuity. Billed per started second. |
| Seedance 2.5 HD (from draft) | Bytedance | Premium | 3476<!-- credits: seedance-2-5-hd --> | video-upscale | Finalize a Seedance 2.5 draft: the same take, frame for frame, re-rendered at 1080p or 4K. |
| OmniHuman 1.5 | Bytedance | Premium | 4455<!-- credits: omnihuman-1-5 --> | lip-sync | Premium prompt-directed talking avatar from a still image + audio. 720p / 1080p, up to 60s. People, pets, anime. |
| Video Depth Anything | Depth Anything | Premium | 6600<!-- credits: video-depth-anything --> | video-depth | Temporally consistent depth video from any clip. Grayscale or colormapped, up to 2,400 frames or 300 seconds. |
| Volcengine Lip Sync | Volcengine | Premium | 6600<!-- credits: volcengine-lipsync --> | lip-sync | Video-to-video AI dubbing — re-syncs lips to a new vocal track. Multi-speaker (scene detection + speaker ID) in basic mode. Video input, billed per second. |
| HeyGen Lipsync Precision | HeyGen | Premium | 11011<!-- credits: heygen-lipsync-precision --> | lip-sync | Dub existing footage with precise lip sync to a new audio track. Video input, billed per second. |
| Lipsync 2 Pro | Sync | Premium | 13739<!-- credits: lipsync-2-pro --> | lip-sync | Studio-grade lip sync on existing footage, re-synced to a new audio track. Video input, billed per second. |
| Sync Lipsync v3 | Sync | Premium | 22000<!-- credits: sync-lipsync-v3 --> | lip-sync | Dub existing footage — re-syncs lips to a new audio track. Video input, billed per second. |
<!-- AUTO-GEN:END model-table-video -->

**LTX: 2.5 Fast, 2.5 Pro or 2.3.** LTX 2.5 makes the sound with the picture on every run — speech in quotes, effects and ambience you describe in the prompt — so it suits a scene that should arrive with its audio already in place. Pick **LTX 2.5 Fast** for longer clips (up to 20 s at 720p or 1080p) or for 1440p (up to 10 s), and when you are trying several takes; pick **LTX 2.5 Pro** for short hero shots (6–10 s) where faces, textures and on-screen text need the most detail. **LTX 2.3** is a different, older model that stays available: use it when you need its 2K or 4K output, an end frame to land on, an audio clip to drive the picture (2.3 Pro), or LTX 2.3 Pro's Extend and Video Retake, which LTX 2.5 does not offer.

**MAGI-2** makes a 1080p clip of 4 to 30 seconds with its sound in the same pass, and speaks dialogue written in quotes. Pick it for a long single shot at 1080p, or for a scene built from several kinds of reference at once — images, videos and audio clips together, or a prompt with reference audio alone. A frame you wire guides the clip rather than being its exact first frame, so for a clip that must start on your frame pick a model that takes exact frames. It is priced per second of output video: reference images, videos and audio do not change the price. It has no seed, and it is not offered in Generate Video Pro.

**Muse Video 2.0** makes a 720p clip of 4 to 30 seconds, or a length it picks itself (Auto), with its sound in the same pass. Pick it for a scene built from many references at once — up to 20 images, 5 videos and 5 audio clips, each named in the prompt (`@Image1`, `@Video1`, `@Audio1`) — or for a long single shot at 720p. A start frame you wire guides the clip rather than being its exact first frame, and there is no end frame, so for a clip that must start or end on your frames pick a model that takes exact frames. It is priced per second of output video: reference images, videos and audio do not change the price. It has no seed, and it is not offered in Generate Video Pro.

**Seedance 2.6** and **Seedance 2.6 Flash** are served only through the alternate route, so they are offered only on a deployment whose route serves them. Seedance 2.6 makes a clip of 4 to 30 seconds at 720p, 1080p or 4K with its sound; Seedance 2.6 Flash does the same at 720p or 1080p for well under half the price, and also edits a clip by instruction (Video to Video) and continues one (Extend Video). Pick Flash for drafts and iteration, and Seedance 2.6 for 4K or the larger reference pool (30 images, 10 videos, 10 audio clips). Neither picks its own length (no Auto) or offers Draft. **Muse Image 2**, served the same way, makes a picture at 1K or 2K for one low price, from text or up to 10 reference images, and edits a picture in Modify Image.

## Audio, voice & music models

Text-to-speech, voice design/changing, dubbing, sound effects, transcription, and full music generation (Suno).

<!-- AUTO-GEN:START model-table-audio -->
| Model | Family | Tier | Credits | Modes | Best for |
| --- | --- | --- | --- | --- | --- |
| Nemotron 3.5 Transcribe | NVIDIA | Everyday | 4<!-- credits: nemotron-3-5-transcribe:per-4m --> | stt | NVIDIA speech-to-text in 40 languages, detected automatically, with a low word error rate. On request it returns WORD-level timestamps with a speaker label per word, so its transcript can feed captions; or it translates the speech instead (to or from English: other speech into English, or English speech into one of 31 languages), with no word timings. Files up to 60 minutes and 200 MB. Priced per started minute of the file, whatever the options; the listed price is four minutes. |
| Gemini 3.8 Flash-Lite TTS | Google | Everyday | 5<!-- credits: gemini-3-8-flash-lite-tts --> | tts, dialogue | Google's lightest Gemini speech model and the cheapest speech on the platform — 70 named voices grouped by use, its own tone tags (laugh, sigh, short pause and more) and a free-text style direction. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers. |
| ElevenLabs Sound Effects | ElevenLabs | Everyday | 6<!-- credits: elevenlabs-sfx:5s --> | sfx | Generate short sound effects from a text prompt. |
| Gemini 3.8 Flash TTS | Google | Everyday | 7<!-- credits: gemini-3-8-flash-tts --> | tts, dialogue | Google's Gemini 3.8 speech model — the same 70 voices, tone tags and free-text style direction as Flash-Lite, from the larger model of the generation. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers. |
| ElevenLabs Voice Isolation | ElevenLabs | Everyday | 11<!-- credits: elevenlabs-isolation:per-10s --> | isolation | Strip background noise / music from a vocal track. Audio up to 30 minutes; priced per started 10 seconds of the audio. |
| MMAudio | MMAudio | Everyday | 11<!-- credits: replicate-mmaudio --> | video-to-audio | Synchronized sound effects, foley and ambience for a video clip, from an optional prompt. |
| ElevenLabs Voice Changer | ElevenLabs | Everyday | 13<!-- credits: elevenlabs-voice-changer:per-10s --> | voice-changer | Speech-to-speech: convert one voice to another while preserving prosody. Audio up to 5 minutes; priced per started 10 seconds of the audio. |
| Gemini 3.1 Flash TTS | Google | Everyday | 15<!-- credits: gemini-3-1-flash-tts --> | tts, dialogue | Google's Gemini 3.1 speech model — 30 named voices, [audio tags] written freely, and a speaking style, pace, accent and audio profile for the speaker. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers. |
| ElevenLabs Turbo v2.5 | ElevenLabs | Everyday | 17<!-- credits: elevenlabs-turbo --> | tts | Fast, cheap ElevenLabs TTS via the direct ElevenLabs API. Good for narration. |
| ElevenLabs v4 Turbo | ElevenLabs | Everyday | 17<!-- credits: elevenlabs-v4-turbo --> | tts | Faster, cheaper ElevenLabs v4 at lower fidelity — [audio tags], stability and similarity control, at Turbo's credit price. Prefer v4 when quality matters. Direct API. |
| Gemini 2.5 Pro TTS | Google | Everyday | 18<!-- credits: gemini-2-5-pro-tts --> | tts, dialogue | Google's Gemini 2.5 Pro speech model — the same 30 voices, [audio tags] and speaker controls (style, pace, accent, audio profile) as Gemini 3.1 Flash TTS, from the Pro model. The language follows the text; up to 10,000 characters per request. Also voices a dialogue of two speakers. |
| ElevenLabs STT | ElevenLabs | Everyday | 25<!-- credits: elevenlabs-stt --> | stt | Speech-to-text with WORD-level timestamps (always on), speaker diarization and audio-event tags. The engine to use when the transcript feeds captions. |
| ElevenLabs Dialogue v3 | ElevenLabs | Everyday | 28<!-- credits: elevenlabs-dialogue --> | dialogue | Multi-speaker dialogue via the direct ElevenLabs API — give it a script, it voices each role (any voice: premade, library, or cloned). |
| ElevenLabs Dialogue v4 | ElevenLabs | Everyday | 28<!-- credits: elevenlabs-dialogue-v4 --> | dialogue | Multi-speaker dialogue on ElevenLabs v4 — [audio tags], stability and similarity control. Direct API. |
| Demucs | Demucs | Standard | 33<!-- credits: audio-separation --> | separation | Separate any audio into vocals and instrumental, or into full stems (drums, bass, other, guitar, piano). |
| ElevenLabs Forced Alignment | ElevenLabs | Standard | 33<!-- credits: elevenlabs-forced-alignment --> | forced-alignment | Align an existing transcript to audio with word-level timestamps. |
| ElevenLabs Multilingual v2 | ElevenLabs | Standard | 33<!-- credits: elevenlabs-multilingual --> | tts | Multi-language ElevenLabs TTS via the direct ElevenLabs API. |
| ElevenLabs v3 | ElevenLabs | Standard | 33<!-- credits: elevenlabs-v3 --> | tts | Expressive ElevenLabs TTS — supports [audio tags] for emotion / pacing. Direct API. |
| ⭐ ElevenLabs v4 | ElevenLabs | Standard | 33<!-- credits: elevenlabs-v4 --> | tts | Newest ElevenLabs TTS — [audio tags], stability and similarity control, up to 10,000 characters per request. Direct API. |
| Suno v4 | Suno | Standard | 33<!-- credits: suno --> | music | Suno v4 music generation — full songs with vocals, multiple genres. |
| Suno v4.5 | Suno | Standard | 33<!-- credits: suno-v4_5 --> | music | Suno v4.5 — improved quality and coherence over v4. |
| Suno v4.5 All | Suno | Standard | 33<!-- credits: suno-v4_5all --> | music | Suno v4.5 All — full instrument and vocal generation. |
| Suno v4.5 Plus | Suno | Standard | 33<!-- credits: suno-v4_5plus --> | music | Suno v4.5 Plus — richer production than v4.5. |
| Suno v5 | Suno | Standard | 33<!-- credits: suno-v5 --> | music | Suno v5 — better vocal quality than v4, more genres. Same price. |
| Suno v5.5 | Suno | Standard | 33<!-- credits: suno-v5_5 --> | music | Suno v5.5 — improved audio quality and expressiveness over v5. |
| ⭐ Suno V6 | Suno | Standard | 33<!-- credits: suno-v6 --> | music | Suno V6 — greater musical expression with more natural vocals and richer details. Used when the API omits the model. |
| Suno V6 Mini | Suno | Standard | 33<!-- credits: suno-v6_mini --> | music | Suno V6 Mini — lightweight and fast, balancing quality and speed for effortless creation. |
| Suno V6 Wild | Suno | Standard | 33<!-- credits: suno-v6_wild --> | music | Suno V6 Wild — pushes creative boundaries for bolder, more distinctive musical expression; more varied, less predictable results. |
| Suno V6.1 | Suno | Standard | 33<!-- credits: suno-v6_1 --> | music | Suno V6.1 — Clearer vocals and tighter control over song structure. |
| Suno V6.1 Wild | Suno | Standard | 33<!-- credits: suno-v6_1_wild --> | music | Suno V6.1 Wild — More varied arrangements and vocal performances for exploring a song idea. |
| Incredibly Fast Whisper | OpenAI | Premium | 44<!-- credits: incredibly-fast-whisper --> | stt | Fast Whisper speech-to-text. Returns WORD-level timestamps when asked, so its transcript can feed captions. |
| Whisper | OpenAI | Premium | 44<!-- credits: whisper --> | stt | Whisper speech-to-text — PHRASE-level segments only, NO word timestamps. Fine for a transcript or a static subtitle; not for word-timed (kinetic) captions. |
| Seed Audio 1.5 Dubbing | Bytedance | Premium | 50<!-- credits: seed-audio-1-5-dubbing --> | dubbing | Dub a 4–360 s video whose speech is Chinese or English into one of 30 languages; the dubbed speech replaces the video's sound. |
| ElevenLabs Voice Design | ElevenLabs | Premium | 55<!-- credits: elevenlabs-voice-design --> | voice-design | Design a synthetic voice from a description (no reference clip needed). |
| Seed Audio 1.5 | Bytedance | Premium | 75<!-- credits: seed-audio-1-5 --> | scene-audio | A whole scene from one prompt: the spoken lines (in quotes), sound effects and music on a timeline, with up to 6 reference voices or one scene image. MP3 or WAV. |
| Seed Audio 1.5 Separation | Bytedance | Premium | 75<!-- credits: seed-audio-1-5-separation --> | separation | Split 2–360 s of MP3 or WAV into dialogue or vocals, sound effects and music, or into the tracks a prompt describes. |
| Seed Audio 1.5 Video to Audio | Bytedance | Premium | 75<!-- credits: seed-audio-1-5-v2a --> | video-to-audio | A soundtrack for a 4–360 s video: speech (the prompt quotes the lines), sound effects and music, with up to 6 reference voices, laid over the video. |
| ElevenLabs Dubbing | ElevenLabs | Premium | 312<!-- credits: elevenlabs-dubbing --> | dubbing | Translate + dub audio or a whole video into a new language — video in, dubbed video out. Async. |
| ElevenLabs Dubbing v2 | ElevenLabs | Premium | 1375<!-- credits: elevenlabs-dubbing-v2 --> | dubbing | Translate + dub audio or a whole video into a new language — video in, dubbed video out. Async. |
<!-- AUTO-GEN:END model-table-audio -->

## Text & LLM models

LLM-backed nodes and helpers (Generate Text, AI Writer, Generate Structured, Generate Script, Describe to Picker, Text to Picker, Image to Text, QA Check, Image Critic, Choose Best's AI judge, the prompt helper, the scene-graph, motion-graphics and 3D authoring nodes, the scrapes' ad analysis, and the description and caption helpers) let you pick the **model** that runs. Each call is **charged for the tokens it actually used, at that model's rate, on the lane that served it** — every model's rate, in credits per million input and output tokens, is in [LLM model rates](pricing/llm-models.md).

- **The figure before a run is an estimate.** The Run button, the model pickers and `POST /v1/credits/model-costs` show `≈N`: what a typical call of that node on that model is charged. Generate Text on its default model, Gemini 3.6 Flash, shows ≈3 credits<!-- credits: llm-chat:gemini-3.6-flash -->; ask the endpoint for `<feature>:<model>` (`llmPriceKey` in `@nodaro/shared/llm-models`, e.g. `llm-chat:claude-fable-5`) to get any other.
- **A hold, then the real charge.** Before the call, a hold is reserved: the call's first attempt at the model's output cap. A balance below it is refused before anything runs (`402`, "Needs up to N credits"). After the call, the run is charged what it used — usually far below the hold, sometimes above it (a retry on another lane, a long answer). Anything above the hold is taken from your balance; whatever your balance cannot cover is written off, never billed later.
- **Lanes.** A model runs on its default lane. Advanced mode, any reasoning effort on a Claude model, and a fallback when the default lane fails run the call on the provider's own API instead, at that lane's rate (Gemini 4 Argon always runs there; Gemini 4 Neon, GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.3 Astra run on the default lane only). The rate table lists both lanes where a model has two.
- **Effort and Max Tokens change the charge only through the tokens.** A higher reasoning effort usually writes more output tokens, and the output cap sets the size of the hold, not the charge. GPT-6.1 Terra's typical Generate Text run is ≈6 credits<!-- credits: llm-chat:gpt-6.1-terra --> at any Effort.
- **Failures.** A failed call the provider still billed — a refusal, an answer cut off at the cap, an answer that could not be used — is charged for that usage, and the error says how much. A failure the provider did not bill is refunded. A Generate Text stream you stop is charged for the prompt and the text produced before you stopped it.
- **Image approvals never wait on credits.** Approving a character portrait or a creature, location or object main image writes its description with a billed vision caption; with too little balance for it, the image is still approved and the caption is skipped (recaption it later).

**Worked examples** (Nodaro Cloud's charged rates):

| Call | Charged |
| --- | --- |
| Generate Text on Claude Fable 5, 2,000 tokens in and 2,000 out on the aggregator | 27 credits<!-- credits-llm-rate: claude-fable-5:kie@2000/2000 --> |
| The hold for a Claude Fable 5 call with a 2,667-token prompt and a 32,768-token output cap | 368 credits<!-- credits-llm-rate: claude-fable-5:kie@2667/32768 --> |
| The same call when the aggregator fails and the provider's own API answers using the whole cap | 917 credits<!-- credits-llm-rate: claude-fable-5:direct@2667/32768 --> — the 368-credit<!-- credits: n/a --> hold plus 549<!-- credits: n/a --> taken from the balance |
| The same, with only 100 credits<!-- credits: n/a --> left after the hold | 468 credits<!-- credits: n/a --> (the hold plus the 100<!-- credits: n/a --> available); the rest is written off |
| A Generate Text stream on Claude Sonnet 5.5 stopped after 3,200 characters, from a 4,000-character prompt (about 1,000 tokens in, 800 out) | 3 credits<!-- credits-llm-rate: claude-sonnet-5.5:kie@1000/800 --> |

A call's input and output are added up and rounded up to a whole credit once, with a minimum of 2 credits<!-- credits-llm-rate: gemini-3-flash:kie@1/1 --> for any call the provider served. Workflow Copilot is priced separately.

Model availability per node varies (Describe to Picker needs an image-capable structured model; QA Check is narrower), and every node names its default model on its own page. The registry of models lives in `packages/shared/src/llm-models.ts`; their rates in [LLM model rates](pricing/llm-models.md).

## Keeping this guide accurate

The model tables and quick-picks above are generated from `packages/shared/src/model-catalog.ts` (`MODEL_CATALOG` + `MODEL_RECOMMENDATIONS`) by `npm run gen:skills`. To change them, **edit the catalog and regenerate** — don't hand-edit the generated blocks. CI (`gen:skills:check`) fails if this page drifts from the catalog.

# Nodaro.ai Node Reference

Complete reference for all nodes available in the Nodaro.ai visual workflow editor.

> **Tip:** Every node supports [**Presets**](./presets.md) — save a node's configuration under a
> name and reload it in one click, with built-in factory presets plus your own custom ones
> (searchable, exportable/importable).

> **Pre & post text:** every AI prompt node can carry [`promptPrefix` / `promptSuffix`](../prompt-pre-post-text.md) — settings-only text wrapped around the prompt at run time (hidden from app users, captured by presets).

> **Not sure which model to pick?** See [**Choosing Models**](../choosing-models.md) — everyday vs
> premium tiers and a use-case → model table across image, video, audio, and text.

> **Prices:** Prices on these pages are what a run is charged on Nodaro Cloud. The editor, `GET /v1/nodes` and the estimates show the price charged on your deployment; a self-hosted Cloud-edition install charges at its own pricing settings.

## Quick Reference

- **Total Nodes:** 189 creatable from the picker
- **Tabs:** 9  ·  **Families:** 46

---

## Finding a node in the editor

The add-node picker (`Tab` on the canvas, or the sidebar) groups every node by what
you are trying to do, not by which subsystem runs it. Nine tabs, each split into
families:

**Common** — a curated shortcut list. Everything in it also appears in its family below.

A tab shows everything that *deals with* its medium, not only what produces it — so
Describe Image sits on **Image**, Add Captions and 3D Title on **Video**, Transcribe on
**Audio**. Image / Video / Audio also carry a collapsed **Creative Controls** block at
the foot of the list.


### Image

| Family | Nodes |
|---|---|
| **Add Your Own** | Upload Image |
| **Create** | Generate Image |
| **Edit & Retouch** | Modify Image · Upscale Image · Remove Background · Split into Layers · Generate Mask · Paint Mask · Image Collage · Image Overlay · Extract Frame |
| **References** | Reference Sheet · Reference Board |
| **Understand** | Describe Image · Describe to Picker · Image Critic |

### Video

| Family | Nodes |
|---|---|
| **Add Your Own** | Upload Video |
| **Create** | Generate Video · Generate Video Pro · Music Video · Still to Video · Slideshow |
| **Story & Script** | Story → Video · Scene · Content Ideas · Generate Script |
| **Animate & Perform** | AI Avatar · Cinematic Avatar · Lip Sync · Speech to Video · Motion Transfer · Face Swap |
| **Continue & Restyle** | Extend Video · Edit Video Pro · Retake Video · Video to Video · Relight & Switch · Video Depth |
| **Cut & Assemble** | Trim Video · Combine Videos · Apply EDL · Assemble Narrated Video · Adjust Speed · Loop Video · Fade In/Out · Composite · Compose Video · Split into Chunks · Manual Edit |
| **Sound for Video** | Video SFX · Merge Video & Audio · Extract Audio · Remove Audio |
| **Titles, Graphics & Captions** | 3D Title · Motion Graphics · After Effects · Lottie Overlay · Add Captions · Render Video |
| **Format & Export** | Resize Video · Social Media Format · Upscale Video · Transcode Video · Gif to Video |
| **Analyze** | Video Analysis · AI Audit · Content Recipe |
| **UGC Video** | UGC Creator · UGC Script · UGC Clips · UGC Clip · UGC Cards |
| **Podcast** | Tighten Episode · Chapters · Trailer · Clip Pack |

### Audio

| Family | Nodes |
|---|---|
| **Add Your Own** | Upload Audio · Reference Audio |
| **Speech & Voiceover** | Text to Speech · Text to Dialogue |
| **Voices** | Voice Changer · Voice Changer Pro · Voice Design · Voice Remix · Dubbing |
| **Music** | Suno Create Music · Generate Music · Suno Lyrics · Suno Cover · Suno Extend · Suno Mashup · Suno Replace Section · Suno Add Vocals · Suno Add Instrumental · Suno Upload Extend · Suno Style Boost · Suno Convert WAV |
| **Sound Effects** | Text to Audio |
| **Clean & Separate** | Voice Extractor · Audio Separation · Suno Separate |
| **Analyze** | Silence Detect · Audio Sync |
| **Edit Audio** | Trim Audio · Combine Audio · Mix Audio · Adjust Volume · Audio FX |
| **Transcribe** | Transcribe · Forced Alignment |
| **Podcast** | Tighten Episode · Chapters · Clip Pack (listed on the Video tab too) |

### Models

| Family | Nodes |
|---|---|
| **Generation Settings** | Provider · Aspect Ratio · Duration · Motion · Scene Count · Tone · Style Guide |

### Assets

| Family | Nodes |
|---|---|
| **Characters** | Character Asset · Create Face |
| **Creatures** | Animal/Creature Asset |
| **Places** | Location Asset |
| **Objects** | Object/Props Asset |

### Automate

| Family | Nodes |
|---|---|
| **Triggers** | Schedule Trigger · Webhook Trigger · Telegram Trigger |
| **Get Content** | Web Scrape · Site Capture · Video URL · Telegram Channel Feed · Read Collection |
| **Text** | Text · Combine Text · Split Text · Prompt |
| **Lists & Batching** | List · Collect · Selector · Filter List · Sort List · Remove Duplicates · Merge Lists · Choose Best |
| **Logic & Data** | Router · Extract Field · QA Check |
| **Workflows** | Sub-Workflow · Component · Sub-Workflow Input · Sub-Workflow Output |
| **Canvas** | Group · Teleport Send · Teleport Receive · Preview · Sticky Note |

### Publish

| Family | Nodes |
|---|---|
| **One-Click** | Publish to Social |
| **Platforms** | Instagram Post · TikTok Post · YouTube Upload · Facebook Post · X Post · LinkedIn Post · Telegram Post |
| **Export** | Save to Storage · Save to Collection · Webhook Output · Telegram Reply |

### Creative Controls

| Family | Nodes |
|---|---|
| **Subject** | Person · Animal · Vehicle · Weapon |
| **Wardrobe & Pose** | Styling · Pose |
| **Scene** | Setting · Era / Period · Furniture · Held Prop · Material · Backdrop · Loop Subject |
| **Camera** | Framing · Lens · Camera / Film Stock · Exposure Settings |
| **Light & Look** | Lighting · Color / Look · Mood · Atmosphere · Style · Photo Genre · Photographer / Artist Style · Render Quality · Aesthetic / Microtrend |
| **Motion & Time** | Camera Motion · Temporal |
| **Effects** | Action FX · Character FX · Composition Effects · Post-Process Effects · Transition |
| **Music & Voice** | Music Genre · Music Mood · Instrumentation · Voice Character · Voice Delivery · Suno Voice |

A family with no nodes in your edition renders nothing at all — self-hosted
Community builds simply do not show the Cloud-only families.

---

## Table of Contents

- [Input Nodes](#input-nodes)
- [Parameter Nodes](#parameter-nodes)
- [AI Text Nodes](#ai-text-nodes)
- [AI Image Nodes](#ai-image-nodes)
- [AI Video Nodes](#ai-video-nodes)
- [AI Audio & Speech Nodes](#ai-audio--speech-nodes)
- [Suno Music Nodes](#suno-music-nodes)
- [Video Processing Nodes](#video-processing-nodes)
- [Audio Processing Nodes](#audio-processing-nodes)
- [Text Processing Nodes](#text-processing-nodes)
- [Video Composition Nodes](#video-composition-nodes)
- [Asset Nodes](#asset-nodes)
- [Output Nodes](#output-nodes)
- [Workflow Nodes](#workflow-nodes)
- [Generative Pipelines](#generative-pipelines)
- [Utility Nodes](#utility-nodes)

---

## Input Nodes

Provide data to your workflow: text, images, video, audio, or external triggers. These are typically the starting points of any workflow.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Text](./input/text-prompt.md) | User-provided text input with variable support | Provide prompts, descriptions, or text data to downstream nodes |
| [List](./input/list.md) | List of items, or a multi-column typed table, for batch iteration | Batch process multiple prompts or subjects; grow into a typed table for multiple variables per iteration |
| [Upload Image](./input/upload-image.md) | Upload or provide an image URL | Source images for image-to-video, editing, or composition |
| [Upload Video](./input/upload-video.md) | Upload or provide a video URL | Source video for processing, effects, or transformation |
| [Upload Audio](./input/upload-audio.md) | Upload or provide an audio URL | Source audio for TTS, lip sync, dubbing, or mixing |
| [RSS Feed](./input/rss-feed.md) | Pull content from RSS/Atom feeds | Automated content pipelines from blogs or news sources |
| [Web Scrape](./input/web-scrape.md) | Scrape Google Search, web pages, RSS, Instagram, or TikTok (5 actors, dynamic credit cost) | Data ingestion pipelines; seed generation workflows with live search results or social post metadata |
| [Site Capture](./input/site-capture.md) | Capture a web page the way a phone shows it: up to 8 section stills in page order, the full-page image, the section map and the page's exact figures (11 credits<!-- credits: site-capture -->) | Put a real product page on screen in a video; feed each section to Image to Text or Slideshow; read a page's exact prices into a script |
| [Meta Ads](./input/meta-ads-scrape.md) | Pull public Facebook + Instagram ads from Meta's Ad Library by keyword, advertiser (picked by name) or Facebook Page (1.1 credits<!-- credits-rate: meta-ads-scrape:10@0.1 --> per requested ad, tiered) | Competitor ad research; seed creative pipelines with real ad copy, CTAs and visuals |
| [Instagram](./input/instagram-scrape.md) | Pull public Instagram posts (images, carousels, reels) by profile, by hashtag or by post link (1.1 credits<!-- credits-rate: instagram-scrape:10@0.1 --> per requested post, tiered) | Track a creator/brand; research a hashtag; remake a post you liked; seed pipelines with real captions and visuals |
| [Social Search](./input/social-search.md) | Search TikTok, Instagram, YouTube, X, Reddit, LinkedIn or Meta's Ad Library by keyword or account, then pick the posts to pass on (per page of 20 results; Cloud, admin preview) | Find what is working on a topic; collect a creator's or advertiser's best posts; feed real posts into Content Recipe |
| [Video URL](./input/youtube-video.md) | Download the video or audio behind a link | Import a video from a link to where it is |
| [Reference Audio](./input/reference-audio.md) | Extract audio from YouTube or uploaded video | Extract audio tracks for dubbing, remixing, or analysis |
| [Webhook Trigger](./input/webhook-trigger.md) | Trigger workflow via HTTP webhook endpoint | Integrate with external systems, APIs, n8n, or Zapier |
| [Schedule Trigger](./input/schedule-trigger.md) | Trigger workflow on a cron schedule | Daily content generation, recurring social posting |
| [Telegram Trigger](./input/telegram-trigger.md) | Trigger workflow when a Telegram bot receives a message | Run pipelines from chat messages, photos, or videos sent to your bot |
| [Telegram Account Trigger](./input/telegram-account-trigger.md) | Trigger workflow when a message arrives in a chosen chat of your connected Telegram account (Cloud, preview) | React to posts in the channels and groups you follow, private ones included |
| [Telegram Channel Feed](./input/telegram-channel-feed.md) | Read recent posts from a public Telegram channel | Follow channels, pull posts, rewrite and repost |
| [Read Collection](./input/collection-read.md) | Read what a collection holds from the last hours or days | Know what a pipeline already covered; feed saved records into a prompt |
| [Read Inspiration](./input/inspiration-read.md) | Read the posts saved to your Inspiration library, by platform, tag and period | Feed the posts you collected into a prompt |
| [Read Competitor](./input/competitor-read.md) | Read a tracked competitor's posts, by platform and period, as its scans found them | Learn from what a brand published this week |

---

## Parameter Nodes

Configure shared settings that feed into multiple downstream nodes. These control generation behavior.

Parameter picker nodes have a typed colored output pip — click it to see which downstream nodes are connected to this picker, manage connections (disconnect, focus, connect to a new consumer), and drag-reorder where applicable.

Fields every picker shares — the `preText` / `postText` free-text fragments and the **Prompt hint mode** (`full` / `compact`) lever — are documented once in [Parameter nodes — shared behaviour](./parameters/README.md).

### Generation parameters

Free-form or enum settings that feed AI / video / audio generation nodes via FieldMappings or direct text wiring.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Tone](./parameters/tone.md) | Define tone/style for AI generation | Set consistent tone across script and image generation |
| [Style Guide](./parameters/style-guide.md) | Visual style reference text | Maintain consistent visual aesthetics across generated assets |
| [Provider](./parameters/provider.md) | Choose the model of the nodes it's wired into | Switch every connected image or video node's model from one place (their Settings input) |
| [Scene Count](./parameters/scene-count.md) | Specify number of scenes to generate | Control script generation output length |
| [Duration](./parameters/duration.md) | Set target duration in seconds | A script's target length, or a video's duration (Settings input) |
| [Aspect Ratio](./parameters/aspect-ratio.md) | Define an image or video aspect ratio | Set consistent dimensions (16:9, 9:16, 1:1, 4:3, 4:5) across generation nodes (Settings input) |
| [Motion](./parameters/motion.md) | Control motion intensity | A subtle / moderate / dynamic clause in a video node's prompt (Settings input) |

### Picker nodes — Look family

Visual style, mood, color, atmosphere, and aesthetic pickers. Wire into an AI image/video node's `cinematography` handle.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Setting](./parameters/setting.md) | Pick from 66 settings across indoor/urban/nature/fantastical | Establish where a shot takes place |
| [Atmosphere](./parameters/atmosphere.md) | Pick atmospheric conditions (fog, rain, smoke, ...) from 40 entries | Add weather, particles, and light scattering to a scene |
| [Style](./parameters/style.md) | Pick a visual style preset (cinematic, anime, oil-painting, ...) from 54 entries | Lock the overall aesthetic register |
| [Color / Look](./parameters/color-look.md) | Pick a color-grading look (warm, teal-orange, bleached, ...) from 41 entries | Set the chromatic signature of a frame |
| [Mood](./parameters/mood.md) | Pick a mood (calm, tense, melancholic, ...) from 50 entries | Anchor the emotional tone of a generation |
| [Photographer / Artist](./parameters/photographer.md) | Pick from 67 photographers, directors, illustrators, painters | Anchor in a recognizable creator-style canon |
| [Aesthetic / Microtrend](./parameters/aesthetic.md) | Pick a microtrend aesthetic (y2k, cottagecore, vaporwave, ...) from 46 entries | Tap into named visual subcultures |
| [Era / Period](./parameters/era.md) | Pick a historical era (1950s, ancient-rome, victorian, ...) from 32 entries | Set the chronological frame |
| [Photo Genre](./parameters/photo-genre.md) | Pick a photography genre (fashion-editorial, street, macro, ...) from 46 entries | Lock genre conventions |
| [Backdrop](./parameters/backdrop.md) | Pick a studio backdrop (white-seamless, cyc-wall, gradient, ...) from 40 entries | Studio / product / portrait composition |
| [Render Quality](./parameters/render-quality.md) | Pick a render-pipeline preset (raytracing, octane, unreal, ...) from 24 entries | Nudge toward CG/3D aesthetics |
| [Composition Effect](./parameters/composition-effects.md) | Pick a composition effect (bursting-through-frame, DoF, ...) from 19 entries | Compositional discipline |
| [Post-Process Effect](./parameters/post-process-effects.md) | Pick a post-processing effect (vignette, grain, light-leak, ...) from 18 entries | Finishing-pass aesthetics |
| [Action FX](./parameters/action-fx.md) | Pick environmental effects (multi-pick) from 72 entries | Earthquake, lightning, explosion, falling-objects — scene-event prompt injection |
| [Loop Subject](./parameters/loop-subject.md) | Pick a loop subject (tunnel, kaleidoscope, vortex, ...) from 35 entries | Seamlessly-looped video content |

### Picker nodes — Camera family

Lens, format, motion, transitions, character-driven effects, and character movement.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Camera Motion](./parameters/camera-motion.md) | Pick from 71 camera motions; graph-aware startState/endState handles | Set camera behavior (static, pan, dolly, zoom) for video generation |
| [Lens](./parameters/lens.md) | Pick from 16 lenses (wide-angle, normal-50mm, telephoto, fisheye, anamorphic, ...) | Set focal-length character |
| [Camera / Film Stock](./parameters/camera-format.md) | Pick from 31 camera/film formats (35mm, IMAX, super-8, polaroid, VHS, ...) | Specify recording medium |
| [Transition](./parameters/transition.md) | Pick a cinematic transition (76-entry catalog, 8 categories, multi-pick + timing fields) | Inject transition effects into AI-generated video clips (cross-dissolve, time-shift, morph, portal, glitch, etc.) |
| [Character FX](./parameters/character-fx.md) | Apply a character-driven effect (57 entries, 5 categories) with target ref name substitution | Animate transformations, fantastical powers, body modifications, or subject-bound auras on a named character |
| [Character Motion](./parameters/character-motion.md) | Pick what the subject does across the clip (1054 moves, 20 categories), up to 3 in order, with target and partner name substitution | Choreograph entrances, gestures, dance, stunts, and two-person moves for a named character |

### Picker nodes — Subject / Object family

Pose, material, animals, vehicles, weapons, props.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Pose](./parameters/pose.md) | Pick a pose from 81 entries (standing, sitting, action, dynamic) | Direct subject posture |
| [Material](./parameters/material.md) | Pick a material from 66 entries (silk, leather, metal, glass, marble, ...) | Set dominant surface/substance |
| [Animal](./parameters/animal.md) | Pick an animal from 126 entries with descriptions | Feature animals in a scene |
| [Vehicle](./parameters/vehicle.md) | Pick a vehicle from 107 entries with descriptions | Feature vehicles in a scene |
| [Weapon](./parameters/weapon.md) | Pick a weapon from 85 entries with descriptions | Action / fantasy / sci-fi / period work |
| [Held Prop](./parameters/held-prop.md) | Pick a held prop from 59 entries (smartphone, umbrella, bouquet, ...) | Add narrative texture to a portrait or scene |
| [Furniture](./parameters/furniture.md) | Pick a furniture piece from 78 entries across 9 categories | Furnish an interior scene with a specific, well-described piece |

### Picker nodes — Multi-dim composed pickers

Pickers that combine multiple independent dimensions into a single descriptor.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Framing](./parameters/framing.md) | Multi-dim: shot size + angle + coverage + composition + vantage (72 options across 5 fields) | Per-shot framing direction |
| [Lighting](./parameters/lighting.md) | Multi-dim: time-of-day + style + direction (72 options across 3 fields) | Compose a full lighting setup |
| [Person](./parameters/person.md) | Multi-dim: 21 attributes (type, age, ethnicity, regional aesthetic, build, face, hair, eyes, skin, …) — 575 options | Casting brief / recurring-character generation |
| [Styling](./parameters/styling.md) | Multi-dim: makeup + eyewear + headwear + hair + jewelry + nails + face-paint + fabric (274 options across 9 fields) | Fashion-editorial / character continuity |
| [Temporal](./parameters/temporal.md) | Multi-dim: speed + freeze + direction + shutter (18 options across 4 fields) | Time-based effects (slow-mo, freeze, reverse) |
| [Exposure Settings](./parameters/exposure-settings.md) | Multi-dim: aperture + shutter speed + ISO (20 options across 3 fields) | Photographic exposure-triangle direction |

### Picker nodes — Sound / Music / Voice

Music and voice-design pickers. Wire into Suno, Generate Music, Text-to-Audio, or ElevenLabs Voice Design.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Music Genre](./parameters/music-genre.md) | Pick genre + subgenre + era for music generation | Feed Suno Create Music, Generate Music (MiniMax), Text to Audio |
| [Music Mood](./parameters/music-mood.md) | Pick energy + emotion + vibe for music generation | Feed Suno Create Music, Generate Music (MiniMax), Text to Audio |
| [Instrumentation](./parameters/instrumentation.md) | Pick instruments + production style + vocal presence | Feed music generators; flips MiniMax `instrumental` flag |
| [Voice Character](./parameters/voice-character.md) | Pick age + gender + accent + timbre for ElevenLabs Voice Design | Compose voice descriptions for Voice Design |
| [Voice Delivery](./parameters/voice-delivery.md) | Pick pace + emotion + archetype for ElevenLabs Voice Design | Compose voice descriptions for Voice Design |

---

## AI Text Nodes

Generate, transform, or extract text using AI models.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Content Ideas](./ai-text/content-ideas.md) | One or more Content Recipes + your brand → concrete post ideas (hook, format, beats, shot list, why it fits). Emits a list: the next node runs once per idea. Cloud only | Turn posts that worked into a batch of on-brand ideas, then scripts |
| [Content Recipe](./ai-text/content-recipe.md) | Why a post worked: hook, format label, timed beats, why it works, CTA, sound, pace — as data and text. Cloud only | Reverse-engineer a competitor or viral post (best after Video Analysis) |
| [Generate Script](./ai-text/generate-script.md) | AI multi-scene script with cinematography | Create structured video scripts with scene descriptions and camera directions |
| [Generate Text - Any LLM](./ai-text/llm-chat.md) | LLM text generation from a prompt on any of the registry's models (formerly "Prompt") (selectable model, optional image/video/audio refs). Two outputs: full `text` and a `===NEXT===`-split `items` fan-out list. Built-in + user templates; "Create N Image Nodes" fan-out | Rewrite/transform text, caption media, brainstorm, or fan out N image prompts |
| [QA Check](./ai-text/qa-check.md) | LLM quality gate — scores text 0.0-1.0, returns pass/fail + reason | Validate generated scripts or captions before they continue downstream |
| [Transcribe](./ai-text/transcribe.md) | Speech-to-text with diarization | Convert audio to text with speaker identification and timestamps |

---

## AI Image Nodes

Generate, edit, and transform images using 20+ AI providers.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Generate Image](./ai-image/generate-image.md) | AI image generation from text (23 providers) | Create images from prompts with style, aspect ratio, and quality controls; inpaint a masked region or refine a result in place |
| [Edit Image](./ai-image/edit-image.md) *(legacy API endpoint)* | Documents the legacy `edit-image` REST endpoint (upscale / remove-bg / nano-banana-edit). **Editor users:** use [Upscale Image](./ai-image/upscale-image.md), [Remove Background](./ai-image/remove-background.md), or [Modify Image](./ai-image/modify-image.md) instead. | Reference for `edit-image` API calls; new workflows should use the dedicated nodes |
| [Modify Image](./ai-image/modify-image.md) | Transform an image with a text prompt (20+ providers) | Prompt-driven editing: style transfer, inpainting, instruction edits |
| [Upscale Image](./ai-image/upscale-image.md) | Increase image resolution (Recraft, Topaz) | Enhance generated or uploaded images at 2x or 4x |
| [Remove Background](./ai-image/remove-background.md) | Strip the background to a transparent PNG (Recraft) | Cut out subjects for compositing or product shots |
| [Image to Image](./ai-image/image-to-image.md) *(legacy API endpoint)* | Documents the legacy `image-to-image` REST endpoint (20 providers). **Editor users:** use [Modify Image](./ai-image/modify-image.md) instead — it consolidates all prompt-driven image transformation. | Reference for `image-to-image` API calls; new workflows should use Modify Image |
| [Generate Mask](./ai-image/generate-mask.md) | Text-prompted segmentation mask (Grounded SAM) | Create a mask for inpainting from a description; passes image through for chaining |
| [Paint Mask](./ai-image/paint-mask.md) | Hand-painted mask as a reusable canvas value (free, no AI) | Brush a mask over a connected image, or hand-refine a Generate Mask output, and feed it to any mask input |
| [Image Critic](./ai-image/image-critic.md) | Score an image on realism / character consistency / prompt adherence / anatomy / aesthetic / style-match via VLM | QC pipeline gates, automated regeneration loops with modify-image, batch quality scoring |
| [Describe Image](./ai-image/image-to-text.md) | Extract text description from image | Auto-caption images, extract prompts from art, accessibility |
| [Describe to Picker](./ai-image/describe-to-picker.md) | Analyze an image with a vision model → catalog-valid picker JSON (Person) to auto-fill a parameter picker | Turn a reference photo into a Person casting brief; recurring-character setup |
| [Reference Sheet](./ai-image/reference-sheet.md) | Composite a turnaround / expression / full reference sheet from a character, object, or location | Build a model sheet for consistency; export, or feed the clean panels into generators as a multi-image reference |
| [Reference Board](./ai-image/reference-board.md) | Generate a dense reference board (hero + metadata + panels + palette) in one AI pass from reference image(s); refine globally, with a mask, or re-roll | Lock a subject's look in one premium artifact to feed downstream for consistency |

---

## AI Video Nodes

Generate video from images, text, or other video using state-of-the-art models.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Generate Video](./ai-video/generate-video.md) | Unified video producer — text-only, image-to-video, first+last frame, reference mode, or video-edit (V2V) driven by which inputs are wired (`VIDEO_GEN_PROVIDERS` catalog); providers include VEO 3.x, Gemini Omni (Pro & Flash), Kling (incl. Kling 4.0), Seedance 2, Wan 3.0, Vidu Q4, LTX 2.3, and more | Animate images, generate from text, run reference-driven multimodal mode (Seedance 2, VEO 3.x), or edit existing video (Gemini Omni) — one node, all modes |
| [Generate Video Pro](./ai-video/generate-video-pro.md) | Long-form video — auto-splits requests beyond a single segment's 15s limit into multiple Seedance 2 segments and stitches them into one clip (self-host: via your nodaro.ai connection) | One continuous clip longer than 15 seconds |
| [Edit Video Pro](./ai-video/edit-video-pro.md) | Replace a span (min 4s, max 120s) of an existing video with newly generated content — Seedance 2 reference bridge, stitched back into the source (self-host: via your nodaro.ai connection) | Reshoot or restyle a portion of an existing clip without regenerating the whole thing |
| [Image to Video](./ai-video/image-to-video.md) (legacy) | Redirects to Generate Video; legacy `image-to-video` workflows auto-migrate on load | New workflows: use Generate Video instead |
| [Text to Video](./ai-video/text-to-video.md) (legacy) | Redirects to Generate Video; legacy `text-to-video` workflows auto-migrate on load | New workflows: use Generate Video instead |
| [Video to Video](./ai-video/video-to-video.md) | Transform video with text prompt | An edit by instruction as a step in a workflow: content modification, or a whole-clip Seedance 2.5 edit that keeps the source length and ratio. To edit or restyle a video and keep its motion, camera and timing, use Video Remake (on Nodaro Cloud; elsewhere, where it is offered) |
| [Relight & Switch](./ai-video/switchx.md) | Relight + switch/composite driven by the source pixels (Beeble SwitchX) | Relight a subject, swap/restyle a background, or composite via reference image + alpha mask |
| [AI Avatar](./ai-video/ai-avatar.md) | Talking-avatar video from a HeyGen avatar + script or wired audio | Generate presenter or spokesperson videos; two speech modes (script+voice / wired audio) |
| [Cinematic Avatar](./ai-video/cinematic-avatar.md) | Prompt-driven generative avatar clip from 1-3 HeyGen avatar looks (no script/voice) | Cinematic intros, teasers, and stylized character moments driven by a text prompt |
| [Lip Sync](./ai-video/lip-sync.md) | Sync audio to character face | Create talking head videos from portrait + audio |
| [Video Mask](./ai-video/video-mask.md) | Track a subject described in text through a video and output a black-and-white mask video (SAM 3.1 / SAM 3, clips up to 5 min) | Cut a subject out of its footage for Mask Composite, or feed Relight & Switch a matte |
| [Video SFX](./ai-video/video-sfx.md) | Generate synced sound effects, foley, or ambience for a video (replaces existing audio) | Add SFX or atmosphere to silent or AI-generated clips via Replicate's mmaudio |
| [Face Swap](./ai-video/face-swap.md) | Replace face in video with reference image | Character replacement and creative remixing |
| [Speech to Video](./ai-video/speech-to-video.md) | Generate video from speech (Wan 2.2) | Create video driven by speech audio input |
| [Motion Transfer](./ai-video/motion-transfer.md) | Apply video motion to static character | Transfer movement from reference video to character image. For motion transfer or motion control on a whole clip (a new cast, prop, place or look, same motion), use Video Remake (on Nodaro Cloud; elsewhere, where it is offered) |
| [Extend Video](./ai-video/extend-video.md) | Continue video generation with new prompt | Extend VEO or LTX 2.3 Pro video with new footage at the start or end; Seedance 2.5, Seedance 2.0, Kling 4 and PixVerse V6 continue ANY video by URL with seamless stitched audio+video; Grok continues a Grok Imagine video made here |
| [Video Retake](./ai-video/video-retake.md) | Replace a time window of an existing video — audio, video, or both (LTX 2.3 Pro) | Surgically fix a few seconds of dialogue, repaint a botched shot, or re-score a specific beat |

### UGC Video

A creator talking to camera about your product, with your site's screenshots popping up as cards, and captions. Three templates wire the six nodes together: [UGC Video From Your Site](../tutorials.md#ugc-video-from-your-site), [UGC Video With Your Product in Hand](../tutorials.md#ugc-video-with-your-product-in-hand) and [UGC App Demo](../tutorials.md#ugc-app-demo).

| Node | Description | When to Use |
|------|-------------|-------------|
| [UGC Creator](./ai-video/ugc-creator.md) | Who presents the video: an AI creator (in the editor, a few options to pick from) or your own photo; adults only. Free, Cloud only | Choose the person who talks; keep one you like for every later run |
| [UGC Script](./ai-video/ugc-script.md) | Writes the opening line, the beats and the closing line from the product name or website and up to 8 screenshots, checked against the video rules. 22 CR<!-- credits: ugc-script -->, Cloud only | Turn your site's screenshots into a short talking-to-camera script; edit its lines |
| [UGC Clips](./ai-video/ugc-clips.md) | Splits the script into clips, one per take; its Clips output runs UGC Clip once per clip. Free, Cloud only | Between the script and the clips; run it on its own to see what the clips will cost |
| [UGC Clip](./ai-video/ugc-clip.md) | Renders one clip, checks two of its frames and renders once more if the check fails; if any clip fails, the node fails as a whole. Priced per clip, Cloud only | Render the clips; re-render only the ones you do not like |
| [UGC Finish](./ai-video/ugc-finish-clips.md) | Takes every clip at once and hands them on in order; on a Hebrew video, lays the recorded speech back over each clip and trims the pauses. Free on English videos, Cloud only | Between UGC Clip and the join |
| [UGC Cards](./ai-video/ugc-cards.md) | Times the screenshot cards and the captions to the speech, checks that each clip said its line, writes the Notes. Free, Cloud only | After the clips are joined: feeds Video Overlay and Add Captions |

---

## AI Audio & Speech Nodes

Text-to-speech, voice processing, and audio generation using ElevenLabs and other providers.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Text to Speech](./ai-audio/text-to-speech.md) | ElevenLabs TTS with 5 models, 46 languages | Convert text to natural speech with voice selection |
| [Text to Audio](./ai-audio/text-to-audio.md) | Generate ambient audio and sound effects | Create SFX, ambient sounds, or background audio from description |
| [Voice Extractor](./ai-audio/audio-isolation.md) | Isolate voice from mixed audio | Remove background noise, extract clean vocal track |
| [Audio Separation](./ai-audio/audio-separation.md) | Separate any audio into stems (Demucs) | Vocal/instrumental split or full stems on any audio, including commercially released recordings |
| [Text to Dialogue](./ai-audio/text-to-dialogue.md) | Multi-speaker dialogue generation (ElevenLabs Dialogue v3, the default, or Dialogue v4) — with per-line timings for captions on both models | Create conversations with different voices per speaker |
| [Voice Changer](./ai-audio/voice-changer.md) | Revoice audio or a talking video | Replace the voice in audio — or a whole video — preserving emotion and timing |
| [Voice Changer Pro](./ai-audio/voice-changer-pro.md) | Replace each speaker's voice independently in multi-speaker audio or video | Re-voice multi-speaker recordings with per-speaker voice mapping (self-host: via your nodaro.ai connection) |
| [Dubbing](./ai-audio/dubbing.md) | Translate audio preserving speaker identity | Translate spoken audio to another language |
| [Voice Remix](./ai-audio/voice-remix.md) | Generate voice from natural language description | Create custom voice from text description |
| [Voice Design](./ai-audio/voice-design.md) | Design custom voices with full controls | Design voices with loudness, guidance, and quality controls, and save the one you want to use again |
| [Forced Alignment](./ai-audio/forced-alignment.md) | Word-level timestamp alignment | Get precise word timing for captions or animation sync |
| [Generate Music](./ai-audio/generate-music.md) | AI music generation (MiniMax) — for Suno use the dedicated Suno nodes | Create background music or full songs from prompts |

---

## Suno Music Nodes

Dedicated suite for music creation, editing, and manipulation powered by Suno AI.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Suno Voice](./suno-music/suno-voice.md) | Create a custom voice persona from a recording | Train a `voiceId` to sing on Suno Create Music / Cover / Extend |
| [Suno Create Music](./suno-music/suno-generate.md) | Generate full song from prompt and lyrics | Create complete songs with style, lyrics, and vocal control |
| [Suno Cover](./suno-music/suno-cover.md) | Create cover version of existing song | Re-record existing audio in a new style or voice |
| [Suno Extend](./suno-music/suno-extend.md) | Continue/extend existing Suno track | Add more content to a Suno-generated track |
| [Suno Lyrics](./suno-music/suno-lyrics.md) | Generate song lyrics from prompt | AI-write lyrics with structure (verse, chorus, bridge) |
| [Suno Separate](./suno-music/suno-separate.md) | Separate any audio into vocals, stems or one instrument | Extract vocal/instrumental, every stem, or one named instrument and the song without it |
| [Suno Music Video](./suno-music/suno-music-video.md) | Generate music video for track | Auto-create visual accompaniment for Suno audio |
| [Suno Mashup](./suno-music/suno-mashup.md) | Blend two tracks together | Combine two audio tracks into a mashup |
| [Suno Replace Section](./suno-music/suno-replace-section.md) | Replace section of track | Re-generate a specific time range within a track |
| [Suno Style Boost](./suno-music/suno-style-boost.md) | Enhance style of lyrics | Improve and refine style text for better generation |
| [Suno Add Instrumental](./suno-music/suno-add-instrumental.md) | Add instrumental to vocals | Generate backing track for vocal-only audio |
| [Suno Add Vocals](./suno-music/suno-add-vocals.md) | Add vocals to instrumental | Generate vocals for instrumental-only audio |
| [Suno Convert WAV](./suno-music/suno-convert-wav.md) | Convert MP3 to high-quality WAV | Get lossless audio from Suno output |
| [Suno Upload Extend](./suno-music/suno-upload-extend.md) | Extend non-Suno audio via Suno | Continue any uploaded audio using Suno's generation |

---

## Video Processing Nodes

FFmpeg-based video manipulation.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Combine Videos](./processing-video/combine-videos.md) | Concatenate videos with transitions | Join multiple clips with ~50 FFmpeg `xfade` transitions: cuts, fades, dips, wipes, slides, irises, slices, reveals, covers, blurs, and zooms |
| [Apply EDL](./processing-video/apply-edl.md) | Render an edit decision list into one media file (per output minute: 11 CR<!-- credits-rate: apply-edl --> final, 1.1 CR<!-- credits-rate: apply-edl:proxy --> preview) | Turn a structured edit description (sources + ordered segments) into a finished video or audio cut; optionally emit a transcript remapped to match the cut |
| [Edit Plan](./processing-video/edit-plan.md) | Plan an edit from a transcript — tighten, find clips, mark chapters, or cut a trailer (nodaro.ai, or a self-hosted install connected to it; per source-minute × tier) | Turn a timed transcript into an EDL plan that Apply EDL renders; clips mode fans out one render per clip |
| [Camera Switch](./processing-video/camera-switch.md) | Put each cut of an edit on the camera of whoever is speaking (nodaro.ai, or a self-hosted install connected to it; flat 11 credits<!-- credits: camera-switch --> per run) | Multicam podcasts and interviews: Edit Plan's EDL + a diarized transcript → a switched EDL for Apply EDL, sound unchanged |
| [Speaker Frames](./processing-video/speaker-frames.md) | Find where each speaker's face is, over time, on every camera of an edit (Cloud; 2.2 CR<!-- credits-rate: speaker-frames --> per started block of 1,000 sampled frames, at least one block a run) | Tracked podcast framing: an EDL (a clip pack runs once) or a video (+ the renamed transcript) → the face-track file's descriptor for Speaker View |
| [Speaker View](./processing-video/speaker-view.md) | Render an edit with its speakers on screen — a layout, a switch at each speaker change, an emphasis on who is talking (nodaro.ai, or a self-hosted install connected to it; per output minute: 11 CR<!-- credits-rate: speaker-view --> final, 2.2 CR<!-- credits-rate: speaker-view:proxy --> preview with up to two speakers on screen; 13.2 CR<!-- credits-rate: speaker-view:complex --> / 3.3 CR<!-- credits-rate: speaker-view:complex:proxy --> with three to six, or a zoom) | Side-by-side and vertical podcast cuts, panels, picture-in-picture: an EDL (+ transcript) or a plain video (+ transcript) → video, the EDL as drawn, and the transcript remapped through it |
| [Tighten Episode](./processing-video/tighten-episode.md) | Tighten a podcast recording in one step — transcribe, remove silences and filler, cut, and optionally add captions and a music bed (nodaro.ai, or a self-hosted install connected to it; its steps' credits + a per-run fee of 11 credits<!-- credits: use-case-fee:tighten-episode -->) | One recording → the tightened episode (video or audio), with an optional review before the full-quality render; the individual nodes when you need several cameras or a hand-edited EDL |
| [Chapters](./processing-video/episode-chapters.md) | List a recording's chapters in one step — transcribe, then plan the chapters, each with a title and a start time; nothing is rendered (nodaro.ai, or a self-hosted install connected to it; its steps' credits + a per-run fee of 11 credits<!-- credits: use-case-fee:episode-chapters -->) | One recording → show notes (`0:00 Title` per line) and the chapter list as JSON; Edit Plan in Chapters mode when you already have a transcript |
| [Trailer](./processing-video/episode-trailer.md) | Cut a 20–40 second trailer from a recording in one step and deliver it in each chosen social format (9:16, 1:1, 4:5, 16:9), padded, never cropped, optionally after an intro card (nodaro.ai, or a self-hosted install connected to it; its steps' credits + a per-run fee of 11 credits<!-- credits: use-case-fee:episode-trailer -->) | One video recording → a trailer per format, with an optional review before every format is rendered; the Trailer + Formats template when you want to build the chain by hand |
| [Clip Pack](./processing-video/clip-pack.md) | Cut a recording into a pack of short clips in one step — find the best moments, render each as its own clip, framed for 9:16 with the speakers stacked and captioned by default (nodaro.ai, or a self-hosted install connected to it; its steps' credits + a per-run fee of 11 credits<!-- credits: use-case-fee:clip-pack -->) | One recording → a list of clips (audio clips for an audio recording), each with a title and a hook, with an optional review that keeps or drops clips before the full-quality render; the Clip Pack template when you want to build the chain by hand |
| [Reframe](./processing-video/reframe.md) | Follow the speaker — an add-node entry that drops Transcribe (speakers), Speaker Frames and Speaker View, wired and grouped (Cloud; the sum of its three nodes' credits) | A vertical clip that shows whoever is talking: a video → Transcribe → Speaker Frames → Speaker View at 9:16 |
| [Assemble Narrated Video](./processing-video/assemble-narrated-video.md) | Fit N ordered (clip, voice) blocks into one MP4 | Audio-led narrated-video assembly: short voice centers over its clip with padding, long voice slows the clip (capped, then holds); audio is never cropped |
| [Still to Video](./processing-video/still-to-video.md) | One still image + one audio track → MP4, priced by audio length and resolution | Animate a still with zoom / pan / Ken Burns (or none) for exactly the audio's length — narrated slides, visualizers, photo moments |
| [Slideshow](./processing-video/slideshow.md) | 2–100 images over one optional audio track → MP4, zero credits | Ordered stills with per-slide motion + transitions; audio-anchored timing (equal split / pinned rows / disclosed proportional scale), silent without audio |
| [Resize Video](./processing-video/resize-video.md) | Crop, pad, or stretch to target aspect ratio | Reformat video dimensions for different platforms |
| [Gif to Video](./processing-video/gif-to-video.md) | Convert an animated GIF to MP4, zero credits | Turn a GIF into an MP4 motion reference for video models that reject GIF input (local FFmpeg) |
| [Social Media Format](./processing-video/social-media-format.md) | Auto-format for platform specifications | Prepare video for Instagram, TikTok, YouTube, etc. |
| [Trim Video](./processing-video/trim-video.md) | Cut video to start/end times | Extract specific sections from longer video |
| [Extract Frame](./processing-video/extract-frame.md) | Pull a single still frame as a PNG | Capture last frame for i2v chaining, thumbnails, or reference stills |
| [Image Collage](./processing-video/image-collage.md) | Composite N images into one 2K/4K image | Tile a batch of images into a smart (justified) or grid collage — mood boards, contact sheets, social grids |
| [Image Overlay](./processing-video/image-overlay.md) | Place up to 12 layers — pictures, real text, QR codes, shapes — on a base image, pixel-exactly, with a draggable live preview | Logos, watermarks, headlines, price badges, QR codes and stickers placed by anchor + % offsets — banners, thumbnails, covers, before/after cards |
| [Video Overlay](./processing-video/video-overlay.md) | Place up to 20 timed layers — images (logos, product shots, screenshots, cards) or up to 2 videos — over a video, with layouts for a video at the top or bottom, two stacked videos and picture in picture, and a live preview; base audio untouched unless a video layer's sound is on (22 CR<!-- credits: video-overlay --> image-only; with a video layer 11 CR<!-- credits-rate: video-overlay:video --> per started 5 s, base up to 60 s) | Product cards over a talking-head clip timed to the voice-over, a logo for the whole video, a landscape clip at the bottom of a vertical frame, two clips stacked, a fixed picture in picture |
| [Mask Composite](./processing-video/mask-composite.md) | Foreground video over a background video through a mask video — feather, grow/shrink, invert, background fit, audio pick; or pixelate / blur the background inside the mask, or cover it with flat grey (11 CR<!-- credits-rate: mask-composite --> per 5 s) | Drop a Video Mask subject into a new scene; matte compositing without an AI step |
| [Video Upscale](./processing-video/video-upscale.md) | Upscale resolution and frame rate (Topaz, VEO) | Enhance video quality to 720p, 1080p or 4K, at up to 60 fps |
| [Video Depth](./processing-video/video-depth.md) | Depth video from any clip (Depth Anything) | Feed depth-guided generation, relighting, compositing |
| [Add Captions](./processing-video/add-captions.md) | Generate and overlay captions on video | Add subtitles, word-highlight, or karaoke-style captions |
| [Adjust Speed](./processing-video/speed-ramp.md) | Change playback speed (0.25x-4x) | Create slow motion or time-lapse effects |
| [Loop Video](./processing-video/loop-video.md) | Repeat video for target duration | Extend short clips by looping |
| [Fade In/Out](./processing-video/fade-video.md) | Add fade transitions to video | Smooth intro/outro with black or white fades |
| [Transcode Video](./processing-video/transcode-video.md) | Convert video codec and resolution | Change codec (H.264/H.265), quality, or resolution |
| [Manual Edit](./processing-video/manual-edit.md) | Open video in web editor | Make manual adjustments in browser-based editor |
| [Remove Audio](./processing-video/remove-audio.md) | Strip the audio track, output a silent video | Mute a clip losslessly before adding new sound |
| [Replace Audio](./processing-video/replace-audio.md) | Keep a video's speech and replace its music, or replace all its sound, as one run — the new music a file or a track made from a prompt (Nodaro Cloud; 165 CR<!-- credits: replace-audio --> per run) | Put new music under a talking-head clip without losing the voice; swap a soundtrack for a licensed or generated one |
| [Video Analysis](./processing-video/video-analysis.md) | Scene-by-scene breakdown for AI re-creation | Reverse-engineer a video (or YouTube URL) into castable ≤8s scenes with prompt-ready descriptions, layered audio (concurrent speech/music/sfx), and reusable entity slots |
| [AI Audit](./processing-video/video-audit.md) | Re-watch a video against its analysis and disclose every fix | Sanity-check a Video Analysis result before spending downstream generation credits; wire a finished analysis to re-verify it directly, or leave it unwired to auto-run one first |

---

## Audio Processing Nodes

FFmpeg-based audio manipulation.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Split into Chunks](./processing-audio/split-media.md) | Cut a video or audio file into frame-exact parts between a min and max length, and run the next node once per part (22 CR<!-- credits: split-media -->) | Batch transcription, per-scene processing, or chunked dubbing of long recordings |
| [Merge Video & Audio](./processing-audio/merge-video-audio.md) | Combine video with audio tracks | Add voiceover, music, or sound effects to video |
| [Extract Audio](./processing-audio/extract-audio.md) | Demux a video's audio track to MP3 | Pull audio from a video for transcription, dubbing, or reuse |
| [Silence Detect](./processing-audio/silence-detect.md) | Detect silent spans in audio or video and emit them as source-clock ranges (11 CR<!-- credits: silence-detect -->, keyless) | Find dead air and long pauses before an editing pass; feed a downstream tighten/edit step |
| [Audio Sync](./processing-audio/audio-sync.md) | Measure how far apart 2–6 recordings' clocks are, from their sound (10 × (sources − 1) CR, keyless) | Line up a multicam podcast's cameras and master mic before planning the edit |
| [Trim Audio](./processing-audio/trim-audio.md) | Extract section of audio file | Cut specific time range from audio |
| [Mix Audio](./processing-audio/mix-audio.md) | Blend multiple audio tracks with levels | Layer voice, music, and SFX with volume control |
| [Combine Audio](./processing-audio/combine-audio.md) | Concatenate audio tracks end-to-end, with per-segment trim | Join clips sequentially (vs. Mix Audio's layering) |
| [Adjust Volume](./processing-audio/adjust-volume.md) | Change volume and add fade transitions | Normalize, boost, or fade audio tracks |
| [Audio FX](./processing-audio/audio-fx.md) | Reverb / EQ / echo audio effects | Place a dry voice in a room (reverb), telephone/megaphone, echo |
| [Pitch & Tempo](./processing-audio/pitch-tempo.md) | Pitch shift in semitones and tempo change without changing pitch (Rubber Band); audio or video | Move a voice or song up/down, slow down or speed up a clip, chipmunk/giant voices |

---

## Text Processing Nodes

Simple text manipulation utilities.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Combine Text](./processing-text/combine-text.md) | Concatenate text with custom separator | Join multiple text outputs into one |
| [Split Text](./processing-text/split-text.md) | Split text by delimiter into list | Break text into items for batch processing |

---

## Video Composition Nodes

AI-powered video composition and rendering. Create professional video productions from assets and prompts.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Compose Video](./composition/video-composer.md) | AI scene-graph video composition from text | Build track-based video from natural language description |
| [After Effects](./composition/after-effects.md) | AI-generated post-processing effects | Apply color grading, vignette, grain, blur, letterbox to video |
| [Lottie Overlay](./composition/lottie-overlay.md) | AI-placed timed Lottie animations over video | Add confetti, particles, animated graphics at specific times |
| [3D Title](./composition/3d-title.md) | AI animated 3D text scenes | Create cinematic 3D title cards with particles and lighting |
| [Generate 3D Scene](./composition/generate-3d-scene.md) | Create editable animated clay scenes | Preview blocking and camera motion from prompts and references |
| [Edit 3D Scene](./composition/edit-3d-scene.md) | Revise a scene through instructions or deterministic operations | Adjust objects, camera and timing before MP4 export |
| [3D Render Pro](./composition/pro-3d-render.md) | Author a 3D scene and export it in one operation | Get a finished 3D shot plus its editable composition from one run |
| [Motion Graphics](./composition/motion-graphics.md) | AI 2D motion graphics generation | Create lower thirds, title cards, kinetic typography |
| [Composite](./composition/composite.md) | Multi-layer video compositing | Picture-in-picture, split screen, overlay with blend modes |
| [Render Video](./composition/render-video.md) | Finalize composition to video file | Render any composition plan to final video output; a 3D scene is priced by frame size |
| [Scene](./composition/scene.md) | Cloud-only. Pipeline-managed scene container with shot list, camera, motion. Created by the Story → Video pipeline (Phase 1B.2). | Populated by the Scene Director LLM in Stage 5; animated by the pipeline orchestrator in Phase 1C |

---

## Asset Nodes

Create reusable character, creature, object, location, and face assets with multiple variations for consistent generation across workflows.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Character Asset](./assets/character.md) | Multi-variation character assets, built in the full-screen Character Studio (Resources / Identity / Visuals / Character) — or pick an existing character from your Library or the Public Gallery | Define characters with expressions, poses, motions, lighting, structured Person + Wardrobe attributes, a trainable LoRA (Cloud), voice, and personality; or reuse a saved/community character |
| [Animal/Creature Asset](./assets/creature.md) | Animal or creature with angles, poses, variations, motion — built in the full-screen Creature Studio, or chosen from your Library or the Public Gallery | Define recurring animals or creatures (free-text species, incl. mythical) for consistent scenes; or reuse a saved/community creature |
| [Object/Props Asset](./assets/object.md) | Object or prop with angles, materials, variations — created new, or picked from your Library or the Public Gallery | Define props with multiple viewing angles and material options; or reuse a saved/community object |
| [Location Asset](./assets/location.md) | Environment with time/weather variations — created new, or picked from your Library or the Public Gallery | Define settings with time-of-day and weather variations; or reuse a saved/community location |
| [Create Face](./assets/face.md) | Facial asset for lip-sync and replacement | Maintain facial identity across generated images and video |

---

## Output Nodes

Deliver results to storage, webhooks, or social media platforms.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Save to Storage](./output/save-to-storage.md) | Export final asset to cloud storage | Persist generated content to R2 cloud storage |
| [Webhook Output](./output/webhook-output.md) | Send result to external webhook URL | Deliver results to external systems or APIs |
| [Save to Collection](./output/collection-write.md) | Keep each item a run produces as a record in a collection | Store articles, posts, leads; dedupe across runs; export later |
| [Instagram Post](./output/instagram-post.md) | Publish to Instagram | Post images, reels, stories, or carousels |
| [TikTok Post](./output/tiktok-post.md) | Publish to TikTok | Upload video content to TikTok |
| [YouTube Upload](./output/youtube-upload.md) | Upload to YouTube | Publish videos or shorts with title, tags, privacy |
| [LinkedIn Post](./output/linkedin-post.md) | Post to LinkedIn | Share text, images, or video on LinkedIn |
| [X Post](./output/x-post.md) | Post to X/Twitter | Share content on X (280 char limit) |
| [Facebook Post](./output/facebook-post.md) | Post to Facebook | Share text, images, video, or stories |
| [Telegram Post](./output/telegram-post.md) | Send a message, photo, or video to Telegram | Publish to a Telegram chat, channel, or group via a bot |
| [Publish to Social](./output/publish-social.md) | Publish to ANY connected social account | One node for all networks — pick the account, the platform follows |
| [Telegram Reply](./output/telegram-account-send.md) | Send the result back to yourself on Telegram, as your connected account or from your bot (Cloud, preview) | Answer a post you shared to your inbox, under that post; send a digest to your Saved Messages |

---

## Workflow Nodes

Build modular, reusable workflows with sub-workflow nesting.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Sub-Workflow Input](./workflow/sub-workflow-input.md) | Define input ports for nested workflow | Create reusable workflow entry points with typed ports |
| [Sub-Workflow Output](./workflow/sub-workflow-output.md) | Define output ports for nested workflow | Define what a sub-workflow returns to its caller |
| [Sub-Workflow](./workflow/sub-workflow.md) | Embed another workflow as a node, with inline editing and breadcrumb nesting | Compose complex pipelines from reusable workflow modules -- create a fresh child or reference an existing standalone workflow |
| [Component](./workflow/component.md) | Embed a published Nodaro Component (versioned marketplace sub-workflow) with exposed settings | Drop a community or personal published component into any workflow; configure its inputs and settings inline |

---

## Generative Pipelines

Multi-stage AI pipelines that generate an editable Nodaro graph from a single prompt. Cloud edition only.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Story → Video](./generative/generative-pipeline.md) | Cloud-only. Variable cost (~300 cr in Phase 1A). Orchestrates Detection (Haiku) → Showrunner (Opus) → Script + Cast Coverage Critics (Sonnet) under approval gates. | Generate a complete cinematic workflow from a single story prompt; review and approve at each stage |

---

## Utility Nodes

Helpers for debugging and workflow organization.

| Node | Description | When to Use |
|------|-------------|-------------|
| [Preview](./utility/preview.md) | Display text, image, video, or audio in editor | Debug and inspect intermediate results |
| [Choose Best](./utility/reduce.md) | Turn N candidate results into one — an AI judge picks the best against your criteria, or join / first / count / vote / merge JSON (type id `reduce`) | Close a List fan-out or a Collect bundle — pick the winning variant, count what came through, or merge JSON |
| [Selector](./utility/selector.md) | Pick item(s) from a list — 7 modes (item / range / list / random / modulo / predicate / named-key); two outputs: `picked` + `rest` | Share a single selection across multiple consumers, route rejected items, or reach operators the edge selector doesn't support |
| [Sticky Note](./utility/sticky-note.md) | Annotated notes on workflow canvas | Document workflow logic and leave notes for collaborators |
| [Group](./utility/group.md) | Spatial container that aggregates children's outputs by type | Organize related nodes; fan out per-type arrays into list-aware consumers |
| [Collect](./utility/collect.md) | Aggregate multiple inputs into per-type arrays | Merge outputs from many nodes into ordered per-type lists |
| [Filter List](./utility/filter-list.md) | Keep list items matching one or more conditions (AND/OR) | Narrow a scraped or generated list before fan-out |
| [Sort List](./utility/sort-list.md) | Sort a list by value or field (text/number/date, asc/desc) | Order items by score, date, or name |
| [Deduplicate](./utility/deduplicate.md) | Remove duplicate list items by value or field | Drop repeats from scraped or merged lists |
| [Merge Lists](./utility/merge-lists.md) | Combine lists by concatenation or element-wise zip | Join parallel lists; inject a shared value into every item |
| [JSON Process](./utility/json-process.md) | Filter, project, and extract paths from JSON data | Reshape scraped/API JSON; drill into nested payloads |
| [Extract Field](./utility/extract-field.md) | Pull a specific field or dot-notation path from upstream JSON | Extract `title`, `url`, or a nested property from Web Scrape or JSON Process output |
| [Router](./utility/router.md) | Split execution into named routes via radio, checkbox, or data-driven conditional rules | Build branching workflows, A/B paths, or data-conditional pipelines |
| [Teleport Send](./utility/teleport-send.md) | Broadcast a value on a named channel without a visible wire | Declutter large canvases; share one upstream value with distant or multiple downstream nodes |
| [Teleport Receive](./utility/teleport-receive.md) | Receive a value from a Teleport Send on the same channel | Pick up a wirelessly broadcast value anywhere on the canvas |
<!-- gen:units start -->
| Node | Description | When to Use |
|------|-------------|-------------|
| [Image to 3D](./composition/image-to-3d.md) | Turn one to six photos of an object into a 3D model file (GLB, OBJ, USD, USDZ, FBX, 3MF or STL), with or without a texture (Seed3D 3.0). | Turn photos of a product or an object into a 3D model file you can download and open in a 3D tool |
| [Long Image](./ai-image/long-image.md) | Make one very tall image from a prompt: a webpage design (with an optional style and subject picture), or a product detail page from one to three product pictures. | Design a whole web page, or a product detail page from your product photos, as one tall picture |
| [Merge Layers](./processing-video/merge-layers.md) | Merge a base picture and its layers back into one picture: each layer is drawn on the base at its position box, in stacking order, from Split into Layers' layer data. Local compositing, no AI model. | Put a split picture back together — the base with all or some of its layers drawn on it, each in its place — after editing, replacing or dropping layers |
| [Segment Objects](./ai-image/segment-objects.md) | Cut named objects out of a picture: one transparent PNG per object, in the order named, or the object marked on a copy of the picture (Nano Banana 3 Segment). | Cut the objects you name out of a picture, each on its own transparent PNG, to place, animate or reuse them on their own |
| [Shot Cuts](./processing-video/shot-cuts.md) | Find where every shot of a video starts and ends, measured from the file (every decoded frame scored; clips up to 30 minutes). Optionally saves each shot's first and last frame as images. | Get a clip's shot list — every shot's start, end and length — and, on request, each shot's first and last frame |
| [Calendar](./output/social-calendar.md) | Put finished videos, a picture or a text on your posting calendar: one post per connected account, each at its own time. Posts wait for your approval unless you choose to schedule them. | Have a flow that makes a video every week put it on the calendar of each of your accounts, ready for you to approve |
| [Speaker Layout](./processing-video/speaker-layout.md) | Frame a whole recording by speaker — the same length, no cut: one recording framed in turn, or several cameras of one conversation lined up with each speaker on their own camera. Its steps are priced at their own rates, plus a per-run fee. | A whole podcast or interview framed for 9:16 (or any shape) by speaker, nothing cut; with several cameras, each speaker on their own camera |
| [Speaker Map](./processing-audio/speaker-map.md) | Work out which camera each speaker is on, from the cameras' own microphones: 2–6 recordings, their Audio Sync offsets and a diarized transcript. | Tell Camera Switch whose camera is whose in a multicam podcast, without filling in the speaker table by hand |
| [Split into Layers](./ai-image/split-into-layers.md) | Split one image into a base picture and separate layers, each element on its own transparent PNG, with each layer's name, description, position box and stacking order. | Pull a picture apart into its elements — each on its own transparent PNG, with its name, position box and stacking order — to edit, animate or recompose them one by one |
| [Remove FX](./suno-music/suno-remove-fx.md) | Remove reverb, delay and other effects from one audio track (a vocal or an instrument) and get it back dry. Each run returns two dry files. | Clean a vocal or an instrument track of its reverb, delay and other effects before mixing, re-processing or layering it |
| [Suno Speech](./suno-music/suno-speech.md) | Generate spoken audio with Suno Speech: from a one-line brief (Suno writes and performs the script) or from your own script with tone, variety, voice gender and optional background music. Returns two takes. | Voice a scene in Suno's expressive speech — from a one-line brief it scripts itself, or from your own words with a tone, a voice and optional background music |
| [Texture a Mesh](./composition/texture-a-mesh.md) | Paint a texture onto a 3D model (a GLB file) from one to six photos of the same object, and get the textured model back as a 3D file: GLB, OBJ, USD, USDZ, FBX or 3MF (Seed3D 3.0). | Paint a texture onto a 3D model from photos of the same object, and download the textured model |
<!-- gen:units end -->

---
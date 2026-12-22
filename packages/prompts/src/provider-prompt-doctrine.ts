/**
 * Per-provider prompting doctrine — the single source of truth for "how to
 * prompt model family X well". Consumed by:
 *   1. backend/src/prompts/prompt-wizard-system.ts  (enhance/generate system prompts)
 *   2. backend/scripts/gen-skills (provider-prompting block in video node skills)
 *   3. backend/src/lib/mcp/tools/models.ts          (list_models promptTips)
 *   4. compact recipes in MCP tool descriptions point here via get_node_skill
 *
 * Sources, in precedence order (conflicts resolve top-down):
 *   Seedance 2.0:
 *   - Official BytePlus ModelArk "Dreamina Seedance 2.0 series prompt guide"
 *     https://docs.byteplus.com/en/docs/ModelArk/2222480
 *   - Official BytePlus ModelArk "Dreamina Seedance 2.5 prompt guide"
 *     https://docs.byteplus.com/en/docs/ModelArk/2607689 — its "Differences
 *     from Seedance 2.0" section is the authority for every 2.0-vs-2.5 split
 *     below (timestamps, multi-view references, aspect ratios, MOV output).
 *   - Official launch post https://seed.bytedance.com/en/blog/official-launch-of-seedance-2-0
 *   - KIE API docs https://docs.kie.ai/market/bytedance/seedance-2 (and
 *     https://docs.kie.ai/market/bytedance/seedance-2-5-flash for Flash's limits)
 *   Kling:
 *   - Official "Kling Video 2.6 Audio User Guide"
 *     https://kling.ai/quickstart/klingai-video-26-audio-user-guide
 *   - fal.ai "Kling 3.0 Prompting Guide" https://blog.fal.ai/kling-3-0-prompting-guide/
 *   - KIE API docs https://docs.kie.ai/market/kling/kling-3-0
 *   - Live KIE-path dialogue probe 2026-07-16 (scripted lines spoken verbatim,
 *     lip-synced, on both kling-2.6 and kling-3.0 with sound=true)
 *   MiniMax H3:
 *   - KIE API docs https://docs.kie.ai/market/minimax-h3 (text-to-video /
 *     image-to-video / reference-to-video — the API contract is the doctrine
 *     source: limits, modes, aspect rules, pricing dimensions). No live probe
 *     yet — structure guidance mirrors the platform's ordinal-reference
 *     conventions rather than vendor style claims.
 */
export interface ProviderPromptDoctrine {
  /** MODEL_CATALOG ids this doctrine covers. */
  readonly providers: readonly string[]
  /** Human heading for skill docs, e.g. "Seedance 2.0 (seedance-2, seedance-2-fast)". */
  readonly heading: string
  /** Short bullets for compact surfaces (list_models promptTips). ≤220 chars each. */
  readonly tips: readonly string[]
  /** Full markdown doctrine for system prompts and generated skill docs. */
  readonly doctrine: string
}

const SEEDANCE_2_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["seedance-2", "seedance-2-fast", "seedance-2-mini", "seedance-2-5", "seedance-2-5-flash", "seedance-2-6", "seedance-2-6-flash"],
  heading: "Seedance 2 (seedance-2, seedance-2-fast, seedance-2-mini, seedance-2-5, seedance-2-5-flash, seedance-2-6, seedance-2-6-flash)",
  tips: [
    "Storyboard as 'Shot 1: … Shot 2: …'. The 2.0 SKUs ignore timestamps and '(0-3s)' shots are officially unstable there; seedance-2-5 honours integer-second timestamps ('0-3s: …', 'at the 5-second mark').",
    "One camera movement per shot; describe actions per body part with degree ('slowly raises a hand'); express emotion as physical detail, never abstract words.",
    "Native multi-track audio — cue it inline: （background music）, <sound effects>, and quoted dialogue.",
    "References go by ordinal (@Image 1, Video 2) in attachment order; earlier = higher priority. Identity = ONE headshot + ONE full-body (multi-view sheets drift on 2.0; 2.5 accepts them). 4-5 assets beats maxing 9/3/3.",
    "No negative-prompt parameter — put constraints in the prompt: 'keep it subtitle-free, do not generate a watermark, do not generate a logo'.",
    "seedance-2-5 (and -flash, 480p/720p): one shot runs to 30s (2.0 stops at 15s) — storyboard a whole beat; 2.5 timestamps work (gap-free, 1s units); refs 30/10/10 (flash 10/5/5), yet 4-5 assets give the best identity.",
    "Auto-path formula: Subject → Action → Environment → Camera → Style → Constraints in 60-100 words; ONE camera instruction (chain with 'then'); separate camera motion from subject motion; always add one lighting phrase.",
  ],
  doctrine: `Prompt structure (front-load what matters most):
precise subject → action details → scene/environment → lighting & color tone → camera movement → visual style → image quality → constraints.

**Shots & pacing**
- Storyboard complex videos as "Shot 1: … Shot 2: … Shot 3: …" in event order. TIMESTAMPS ARE VERSION-SPLIT: the 2.0 SKUs (seedance-2 / -fast / -mini) respond to shot numbers only — do NOT attach timestamps there (e.g. "(0-3s)"; precise timing is officially unstable on 2.0 and forcing durations can break generation, so let the model pace). seedance-2-5 honours integer-second timestamps — the forms and limits are under "Generation differences" below.
- Per shot cover, in order: camera move or transition, subject action + expression, spatial/position change, audio for that shot.
- One camera movement type per shot — never ask for push + pan + orbit at once (image instability).
- Prefer slow, gentle, continuous movements over high-burst action (sprints, big jumps, violent rolls morph). Describe actions per body part with quantified degree: "slowly raises a hand", "pushes hard off the ground". Chain actions with inertia: "uses the momentum of the turn to naturally raise an arm".
- Express emotion as externalized physical detail, never abstract words: not "very sad" but "lowering the head, shoulders trembling slightly, eyes reddening, fingers clutching the corner of clothing".

**Generation differences (seedance-2-5 vs the 2.0 SKUs)**
- A single 2.5 shot runs to 30s, where every 2.0 SKU stops at 15s. Plan a complete 4-6 shot beat inside ONE generation instead of splitting it into two clips and stitching — no seam to hide, and continuity holds because it never leaves the model.
- 2.5 also takes far more reference material (30 images / 10 videos / 10 audio vs 9/3/3). Treat that as room for COVERAGE — more distinct characters, locations and props in one shot — not as licence to pile refs onto one identity. The "ONE headshot + ONE full-body, 4-5 assets total" rule above still produces the best likeness on 2.5.
- 2.5 renders at 480p/720p/1080p and native 4K (4K since 2026-11-25): 4K is the priciest tier and the slowest to render (minutes for a few seconds), so pick it only when the deliverable needs 4K, and draft at a lower tier first.
- With a start frame, 2.5 always derives the output aspect from that frame — an explicit aspect ratio is rejected outright, so compose the frame at the ratio you want.
- seedance-2-5-flash is the fast, cheaper tier of 2.5 (KIE API docs https://docs.kie.ai/market/bytedance/seedance-2-5-flash): the same 4-30s single shot and the same start-frame aspect rule, but 480p/720p only (no 1080p), up to 10 images / 5 videos / 5 audio clips, reference audio 2-30s a clip and 30s together (other formats are converted to MP3), a prompt with reference audio alone is a valid request, and no draft mode. The official 2.5 guide's timestamp and multi-view notes are written for 2.5; treat them as untested on Flash.
- seedance-2-6 and seedance-2-6-flash are a later generation of the same family, served only where a deployment's route carries them: the same 4-30s single shot and the same start-frame aspect rule (an explicit ratio with a start frame is sent as "adaptive"), 2.6 at 720p/1080p/4K with up to 30 images / 10 videos / 10 audio clips, Flash at 720p/1080p with up to 10 / 5 / 5. Neither picks its own length, and neither takes reference audio alone or a draft. No prompt guide of 2.6's own has been read: prompt them as 2.5, and treat 2.5's timestamp and multi-view notes as untested on 2.6.
- Timestamps (official 2.5 guide, "Differences from Seedance 2.0"): 2.0 does not respond to them; 2.5 supports integer-second timestamps in three forms — gap-free intervals ("0-3s: … 3-7s: … 7-15s: …" or "[1s-4s] … [4s-8s] …"; never leave a hole like "0-3s … 5-6s"), time-point control ("At the 5-second mark, …"), and relative time ("After 3 seconds, …"). Use 1-second units. Too little content in a range lets the model improvise; too much packs in extra cuts or drops beats — budget the seconds. Never use timestamps to drive high-frequency actions ("shake three times per second").
- Multi-view subject images: not recommended on 2.0 (the views read as separate people → twins); supported on 2.5. ONE headshot + ONE full-body remains the safest default on both.
- Transitions and camera terms on 2.5: state a transition's trigger point AND method in one sentence — "At the 5-second mark, the camera quickly transitions leftward using a left wipe combined with a natural dissolve." Basic shot and camera terms are written directly (push in / pull out / pan / track / orbit / dolly zoom / whip pan / hard cut / dissolve / one-shot / speed ramp); only niche terms need [term + descriptive explanation] — which is exactly what the pickers' compact hint mode emits versus their long hints.

**References (when reference media is attached)**
- Refer to assets by ordinal in attachment order: "@Image 1", "Video 2", "Audio 1". Asset ORDER is priority — put the most identity-critical asset first. (In the editor, the \`{image:N:label}\` / \`{video:N}\` / \`{audio:N}\` prompt tokens auto-emit this binding — \`{image:1:person}\` resolves to "the person from @image_1" — so a wired reference and its mention stay in sync. An API caller that passes \`connectedReferences\` can instead name a reference by its own id — \`{ref:<id>}\` / \`{ref:<id>:label}\` — and the platform substitutes the \`@image_N\` seat after it has numbered the references, so the client never computes N; a token whose reference was not attached drops to its label or name.)
- Define each subject once, then reuse the label consistently: 'Define the woman in the red dress in Image 1 as the courier' … 'the courier opens the door'. In multi-character scenes bind every character to its image ("the man from Image 1 hands the box to the woman from Image 2") and append: "do not generate duplicate copies of the same character".
- Character identity: ONE close-up headshot + ONE full-body image is ideal. On the 2.0 SKUs do NOT attach multi-view/three-view character sheets — the model reads the views as separate people, causing identity drift and twin duplicates; 2.5 accepts multi-view images (see "Generation differences").
- 4-5 assets total works best (1-2 character images + 1 scene image + 1 camera-movement video + 1 audio clip). Maxing out the 9-image/3-video/3-audio limits degrades feature priority and adherence.
- Editing/extension instructions name clips directly: "Extend Video 1 backward…", "Remove the chair from Video 1". Saying "reference Video 1" flips the model into reference mode and breaks the edit. Track completion: "Video 1 + [transition description] + followed by Video 2" (≤3 clips, ≤15s total).

**Audio (native multi-track: music + ambience + voice, stereo)**
- Cue the layers separately with the official symbols: full-width parentheses for music （slow jazz piano in the background）, angle brackets for sound effects <rain tapping on glass>, and dialogue as quoted speech: the man says "It's not that bad". Seedance also accepts curly-brace dialogue, but on Nodaro curly braces are reserved for prompt variables — always use quotes for dialogue here.
- Mark the language for non-English/Chinese dialogue ("says in Japanese …").
- With a reference voice attached, also describe the timbre in words: "the low, warm, finely grainy middle-aged male voice of Audio 1".

**Quality & constraints**
- Quality tail: "HD, rich details, cinematic texture, natural colors, stable picture."
- Anti-junk constraints (these official templates ARE negative-form): "keep it subtitle-free", "avoid generating any text or subtitles", "do not generate a watermark", "do not generate a logo". Landscape output is markedly less subtitle-prone than portrait — generate 16:9 and crop when portrait text-safety matters.
- There is NO negative-prompt parameter on Seedance — all constraints belong in the prompt text itself.

**Known weaknesses → workarounds**
- Text rendering is weak: keep on-screen text to short common words; for exact text or logos, attach the artwork as a reference image and instruct "the logo from Image N stays in the corner unchanged".
- More than 4 referenced people gets unstable: group people into composite images of ≤4 first (image generation), then reference those composites.
- Repeated extension degrades quality: prefer high-definition reference assets and avoid stacking many continuations.

**Auto-path formula (community-sourced enrichment; captured 2026-08-09)**
- Six steps IN ORDER, 60-100 words total (longer measurably degrades): Subject → Action → Environment → Camera → Style → Constraints.
- ONE primary camera instruction per shot. Compound moves chain with "then": "camera slow tracking then subtle rise" — never two competing verbs. The 8 reliable camera types: push-in, pull-out, pan, tracking, orbit/arc, aerial, handheld, locked-off.
- SEPARATE camera movement from subject movement — the single biggest quality lever: "The dancer spins slowly. Camera holds fixed framing." — never "spinning camera around a dancing person".
- Pace with human words (slow / gentle / gradual / smooth / controlled) — never fps numbers or f-stops in the basic path.
- ALWAYS add one lighting phrase (highest-impact single addition): golden hour / rim light / neon glow / backlit / overcast.
- Bake stability constraints in: "avoid jitter and bent limbs", "avoid temporal flicker", "avoid identity drift".
- Ban vague adjectives standing alone ("epic", "amazing", "beautiful", bare "cinematic") — every adjective needs a concrete noun.
- Mode notes: i2v — skip subject description (the frame has it), focus on motion, append "preserve composition and colors". v2v — describe the style TRANSFORM, keep motion + identity.
- Advanced (pro path): focal angles in degrees ("47° normal", "29° telephoto", "107° wide"); "180° shutter" for filmic motion blur; handheld texture as "organic shake, micro-drift, subtle dutch"; "white balance locked 5200K"; explicit POSITIVE LOCKS section + "100% matches the reference" for identity-critical shots.

**Camera-path control — the magenta-line method (STORYBOARD community technique; the
manual pro path for precise trajectories, NOT the auto path)**
1. Duplicate the start frame; on the COPY draw a thick magenta line + arrowhead — the line is the camera's flight path, the arrow its end point. Keep the clean original.
2. Attach BOTH frames and declare the guide: "Image N contains a magenta line and arrow — a hidden camera trajectory guide, NOT part of the scene. Completely remove it: no line, no arrow, no paint, no trail, no reflection." Skipping the removal order RENDERS the line.
3. Command the path: "one continuous FPV drone glide following the S-shaped curve as closely as possible — do not shortcut. Camera motion is the priority." Lock the clean frame as first frame + scene reference; lock the destination frame if wired.
4. Pace with timing blocks ("[00:00-00:02] rise over the rooftop … [00:07-00:09] settle on the doorway") and keep any dialogue SHORT — long lines fight the move.
5. Assign image-input roles explicitly: first-frame/scene-ref · destination frame · path-guide · 3-6 character-identity refs — and bind identities with @-mentions exactly like the platform's reference pills.`,
}

const KLING_AUDIO_DOCTRINE: ProviderPromptDoctrine = {
  // kling-turbo (2.5 Turbo Pro) + kling-master (2.1 Master) are SILENT tiers of
  // the same engine: the structure/motion guidance applies, the Audio block
  // does not (variant note in the doctrine body).
  providers: ["kling", "kling-3.0", "kling-3-omni", "kling-turbo", "kling-master"],
  heading: "Kling 2.1 / 2.5 / 2.6 / 3.0 / 3 Omni (kling, kling-3.0, kling-3-omni, kling-turbo, kling-master)",
  tips: [
    "Kling speaks scripted dialogue natively with lip sync — quote the line and enable sound: [Anna: warm calm voice]: \"We made it.\" On kling/kling-3.0 audio raises the credit cost; kling-3-omni includes it.",
    "Structure prompts as Scene → character/element → Motion → Audio → style. Put ALL sound in one 'Audio:' block: dialogue in quotes, then SFX and ambience described plainly ('rain tapping on glass, no music').",
    "Give each speaker a stable label + voice description and reuse it exactly — [Detective: low raspy voice, tired] — pronouns or renamed speakers break voice binding in multi-character scenes.",
    "Tone words in the bracket steer delivery (whispering, crying, fast urgent voice); pace with 'Immediately' / 'after a pause'. 2.6 voices are English/Chinese only; 3.0 adds dialects and code-switching.",
    "kling-3.0 wired references become @element_name mentions (handled automatically by the editor); multi-shot mode forces sound ON. Kling 2.6 prompts cap at 1000 chars — keep the Audio block tight.",
    "Say what should NOT sound: 'no background music, no other sounds' — otherwise Kling invents a music bed under dialogue.",
  ],
  doctrine: `Prompt structure: Scene (setting, light) → Character/Element (who, appearance) → Motion (action, camera) → Audio (dialogue / SFX / ambience / music) → Others (style, emotion).

**Dialogue (native speech + lip sync — verified on the KIE path 2026-07-16)**
- Quote the spoken line and enable the sound toggle; the model bakes the voice AND matching lip movement: the woman says "The quick brown fox jumps over the lazy dog."
- Prefer labeled dialogue with a voice description: [Character label: voice/tone description]: "line". Example: [Exhausted Partner: trembling frustrated voice]: "You never listen to me."
- Keep character labels unique and reuse them verbatim — never switch to pronouns mid-prompt; the label is what binds a voice to a speaker across lines. Kling 2.6 additionally supports [Character@VoiceName] platform-voice binding.
- Tone words inside the bracket steer delivery: whispering, crying voice, controlled serious voice, fast urgent voice. Sequence speech with temporal markers ("Immediately", "after a pause") when two lines must not overlap.
- Languages: Kling 2.6 outputs English/Chinese voices only (other languages are auto-translated to English). Kling 3.0 supports multiple languages, dialects, accents, and code-switching within one scene — mark the language explicitly ("says in Japanese …").

**SFX / ambience / music**
- Put them in the same Audio block, described plainly: "Rain tapping softly on the window, distant thunder, no music."
- State exclusions explicitly — "no background music, no other sounds" — or the model tends to add a bed under dialogue.

**Toggle + cost**
- The audio lever is the node's sound toggle (KIE \`sound\` param). On kling (2.6) and kling-3.0 enabling audio raises the credit cost (the \`:audio\` composite); kling-3.0 generates audio by DEFAULT — pass sound: false for the cheaper silent tier. kling-3-omni (Replicate) includes audio in its flat per-duration rate.
- Multi-shot kling-3.0 (\`multi_shots\`) forces sound ON — budget for the audio rate.

**References & elements (kling-3.0 / omni)**
- Wired references are injected as \`kling_elements\` and MUST be mentioned as @element_name in the prompt — the editor's {image:N} tokens and the server prefixer handle this automatically; when hand-writing prompts, mention every element or it is silently ignored.
- kling-3-omni is image-to-video only (start frame required) and accepts up to 7 reference images; element voice references (element_input_audio_urls, 5-30s clips) bind a voice to an element.

**Limits**
- Kling 2.6 prompts cap at 1000 characters — front-load scene + dialogue and trim style tails first. kling-3.0 accepts long prompts.
- Durations: 2.6 = 5/10s; 3.0/omni = 3-15s. A spoken line needs roughly 1s per 2-3 words — don't script more dialogue than the clip can hold.

**Variant note — kling-turbo (2.5 Turbo Pro) & kling-master (2.1 Master)**
- SILENT tiers: no audio parameter, so the entire Audio block above does not apply — skip dialogue/SFX cues; the Scene → Character → Motion → Style structure and motion guidance carry over unchanged.
- Durations 5/10s; kling-turbo takes an end frame (tail_image_url); kling-master is single-image i2v.`,
}

const MINIMAX_H3_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["minimax-h3"],
  heading: "MiniMax H3 (minimax-h3)",
  tips: [
    "Natural-language prompts up to 7000 chars. Front-load what matters: subject → action → scene/environment → lighting → camera move → style. One camera movement per shot.",
    "Output 2K (default) or 768P (cheaper tier). Aspect: pure text-to-video needs a concrete ratio (21:9/16:9/4:3/1:1/3:4/9:16); reference runs default to adaptive (match the input).",
    "References go by ordinal in attachment order (@Image 1, Video 1) — earlier = higher priority. Caps: 9 images, 3 videos (2-15s each, ≤15s total), 3 audio clips (≤15s total).",
    "Reference audio drives speech/lip-sync but never rides alone — pair it with an image or video reference. Audio input is free; the first 5 input images are free, extras bill per image.",
    "No negative-prompt parameter — put constraints in the prompt text: 'keep it subtitle-free, do not generate a watermark, do not generate a logo'.",
  ],
  doctrine: `Prompt structure (front-load what matters most):
precise subject → action details → scene/environment → lighting & color tone → camera movement → visual style → image quality → constraints. Prompts are natural language, 1-7000 characters, across all three modes.

**Modes (picked automatically from the wired inputs)**
- First frame and/or last frame connected, nothing else → exact frame mode (image-to-video): the output opens on the first frame and/or closes on the last. The clip's aspect is inferred from the frame — there is no aspect parameter in this mode.
- ANY reference connected (image, video, or audio) → reference mode (reference-to-video): frames ride along as reference images with a prompt directive binding them to the opening/closing position. Aspect defaults to adaptive (matches the input); a concrete ratio can be forced.
- Nothing visual connected → text-to-video. A concrete aspect ratio is required (21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16 — no adaptive); Nodaro renders 16:9 unless one is picked.

**References (when reference media is attached)**
- Refer to assets by ordinal in attachment order: "@Image 1", "Video 1", "Audio 1". Put the identity-critical asset first. (In the editor, the \`{image:N:label}\` / \`{video:N}\` / \`{audio:N}\` prompt tokens auto-emit this binding, so a wired reference and its mention stay in sync. An API caller that passes \`connectedReferences\` can instead write \`{ref:<id>}\` / \`{ref:<id>:label}\` with the reference's own id — the platform substitutes the \`@image_N\` seat after numbering.)
- Caps: 9 reference images; 3 reference videos, each 2-15s and ≤15s combined; 3 reference audio clips, ≤15s combined. Reference audio cannot be used alone — it must accompany an image or video reference.
- Define each subject once, then reuse the label consistently ("the woman from @Image 1 … the woman opens the door"). A focused set of 4-5 assets beats maxing every cap.
- Billing note: generated seconds AND reference-video input seconds bill at the same per-second rate; the first 5 input images are free and each extra image adds a small surcharge; audio input is free.

**Audio**
- Audio is always generated — there is no on/off toggle. With reference audio attached, the model syncs speech to the supplied track (the platform's lip-sync surface routes image + voice line through this mode automatically).
- Quoted dialogue in the prompt gives the model the line to perform; describe the voice in words when no reference audio is supplied.

**Duration & pacing**
- 4-15 seconds, integer, default 6. Per-second pricing — a 15s clip costs ~3.7× a 4s clip, so pick the shortest duration that serves the shot.
- One camera movement type per shot; chain actions with physical, quantified detail ("slowly raises a hand", "pushes hard off the ground") rather than abstract emotion words.

**Constraints**
- There is NO negative-prompt parameter — all constraints belong in the prompt text itself: "keep it subtitle-free, do not generate a watermark, do not generate a logo, stable picture".`,
}

const VEO_31_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["veo3_lite", "veo-1080p", "veo-4k", "veo-extend"],
  heading: "VEO 3.1 Lite (veo3_lite)",
  tips: [
    "Structure prompts as [Cinematography] + [Subject] + [Action] + [Context] + [Style & Ambiance] — lead with the camera, not the subject (Google's official formula).",
    "Dialogue: quote the exact line with attribution — A woman says, \"We have to leave now.\" (no subtitles). Cue sound as separate lines: SFX: thunder cracks; Ambient noise: quiet hum of a starship bridge.",
    "Multi-shot pacing via timestamp blocks: [00:00-00:02] medium shot… [00:02-00:04] reverse shot… — VEO honors per-window actions inside one 8s generation.",
    "Negative prompting is positive phrasing: not 'no buildings' but 'a desolate landscape with no buildings or roads'. Keep prompts under ~175 words — longer overloads the generation.",
    "Start+end frame: pass both and describe the transition move ('smooth 180-degree arc ending on the POV behind her'). References (ingredients) keep characters/objects consistent and DO generate audio.",
  ],
  doctrine: `Prompt structure (Google's official Veo 3.1 formula — lead with the camera):
[Cinematography] + [Subject] + [Action] + [Context] + [Style & Ambiance].
Example: "Medium shot, a tired corporate worker, rubbing his temples in exhaustion, in front of a bulky 1980s computer in a cluttered office late at night, lit by harsh fluorescents and the green monitor glow. Retro aesthetic, 1980s color film, slightly grainy."

**Camera vocabulary (use the exact terms)**
- Movement: dolly shot, tracking shot, crane shot, aerial view, slow pan, POV shot, 180-degree arc shot.
- Composition: wide shot, medium shot, close-up, extreme close-up, two-shot, low angle, high angle.
- Lens/focus: shallow depth of field, deep focus, wide-angle lens, macro lens, soft focus.

**Audio (native, multi-track — dialogue / SFX / ambience)**
- Dialogue: quote the exact line with attribution: The detective says in a weary voice, "Of all the offices in this town, you had to walk into mine." Append "(no subtitles)" — VEO otherwise tends to burn captions in.
- Sound effects on their own line: "SFX: a crystal wine glass shatters on the marble floor". Ambient bed: "Ambient noise: rain against the window, distant traffic".
- Sound can drive the visual ("the sound reverberating through the empty ballroom") — VEO syncs audio-visual timing.

**Multi-shot timestamp prompting (inside one generation)**
- Split the clip into [mm:ss-mm:ss] windows, one action per window:
[00:00-00:02] Medium shot from behind a young explorer walking toward a clearing.
[00:02-00:04] Reverse shot of her freckled face, eyes widening.
[00:04-00:08] Wide, high-angle crane shot revealing the ruins below.
- 4 / 6 / 8 second clips; budget ~2s per window.

**Frames & references**
- Start + end frame: wire both (imageUrls [start, end]) and describe the camera path between them — "a smooth 180-degree arc shot, starting front-facing and circling to end on the POV from behind her".
- Reference images (ingredients): attach character/object/scene refs and name them in the prompt ("using the provided images for the detective and the office, …"). Reference runs DO generate audio.

**Constraints**
- Negative prompting works by positive description: write "a desolate landscape with no buildings or roads", not "no buildings".
- Keep prompts ≤ ~175 words — beyond that instructions conflict and adherence drops. Resolution 720p/1080p; aspect 16:9 / 9:16.

Sources: Google Cloud "Ultimate prompting guide for Veo 3.1"
(cloud.google.com/blog/products/ai-machine-learning/ultimate-prompting-guide-for-veo-3-1),
KIE VEO API docs (docs.kie.ai/veo3-api/generate-veo-3-video). Captured 2026-08-09.`,
}

const GEMINI_OMNI_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["gemini-omni-video", "gemini-omni-flash"],
  heading: "Gemini Omni (gemini-omni-video, gemini-omni-flash)",
  tips: [
    "Multimodal Google video with native audio: text-to-video, image-to-video, and video-edit through the same prompt surface. 4/6/8/10s; 720p/1080p or 4K tier.",
    "Structure like the platform default: subject → action → scene → lighting → camera → style. Quote dialogue lines to have them spoken; describe SFX/ambience plainly in the prompt.",
    "Text-to-video REQUIRES a concrete aspect ratio (the API hard-rejects a missing one); image runs infer aspect from the input.",
    "Reference images ride in image_urls, your references first — bind them by ordinal ('the woman from @image_1'); a wired start frame is appended after them and bound as the opening frame. Video-edit: describe the change.",
  ],
  doctrine: `Prompt structure (no public Google prompt guide exists for the Omni video endpoint —
the API contract is the doctrine source, like MiniMax H3; structure guidance mirrors the
platform's ordinal-reference conventions):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Modes (picked from the wired inputs)**
- Nothing visual → text-to-video. A concrete aspect ratio is REQUIRED — the API hard-rejects a missing one (Nodaro sends the node's ratio; there is no adaptive).
- Image(s) wired → image-to-video. Your reference images come FIRST, in your order (\`@image_1\`, \`@image_2\`, …) — bind each in the prompt ("the woman from @image_1", "the interior from @image_2"); a wired start frame is appended after them and the platform names it as the opening frame.
- Source video wired → video-edit (served through the same handle): describe the CHANGE ("replace the daylight with dusk, keep the motion and framing"), not a full re-description.

**Audio (native)**
- Audio is generated with the clip. Quote dialogue to have it spoken; describe SFX and ambience plainly ("rain on glass, low synth bed"). State exclusions ("no music") or a bed may be invented.

**Duration & tiers**
- 4 / 6 / 8 / 10 seconds. 720p/1080p tier or the pricier 4K tier — pick 4K only when the deliverable needs it (nearly 2× the credits).
- gemini-omni-flash is the faster/cheaper tier with the identical request surface — same 4/6/8/10s, same 720p/1080p and 4K tiers, same video-edit path. Everything above applies verbatim.

Source: KIE gemini-omni-video market contract (parameters + live behavior probed for the
aspect-ratio hard-reject, see providers/kie/video.ts). Captured 2026-08-09.`,
}

const GEMINI_OMNI_12_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["gemini-omni-flash-1-2"],
  heading: "Gemini Omni Flash 1.2 (gemini-omni-flash-1-2)",
  tips: [
    "Google video with native sound: text-to-video, frames, reference images and video-edit through one prompt surface. Every second from 3 to 15; 360p, 720p, 1080p or 4K.",
    "Structure like the platform default: subject → action → scene → lighting → camera → style. Quote dialogue lines to have them spoken; describe SFX and ambience plainly.",
    "Only a start frame (and an end frame) wired: they are sent as exact first and last frames. With reference images wired too, frames join the image list after your references and are named in the prompt.",
    "Up to 6 reference images: bind them by ordinal ('the woman from @image_1'). No character or voice references on this model. Video-edit: describe the change; the output follows the source clip, up to 15s.",
  ],
  doctrine: `Prompt structure (no public Google prompt guide exists for this endpoint — the API
contract is the doctrine source):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Modes (picked from the wired inputs)**
- Nothing visual → text-to-video.
- Start frame alone, or start + end frame → exact frames. First + last holds up to 10s; past that the two frames go by the reference route below.
- Reference images wired → your images come FIRST, in your order (\`@image_1\`, \`@image_2\`, …), up to 6. A wired start or end frame is appended after them and the platform names it in the prompt as the opening or closing frame.
- Source video wired → video-edit: describe the CHANGE, not a full re-description. The output follows the source clip, which is cut to 15s at most. Up to 5 images may ride beside it.

**Audio (native)**
- Audio is generated with the clip. Quote dialogue to have it spoken; describe SFX and ambience plainly. State exclusions ("no music") or a bed may be invented.

**Duration & tiers**
- Any whole second from 3 to 15. 360p is for drafts; 720p and 1080p are close in price; 4K only when the deliverable needs it.

Source: KIE google/gemini-omni-flash-1-2 market contract. Captured 2026-11-09.`,
}

const GROK_IMAGINE_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["grok-i2v", "grok-imagine-video-1.5"],
  heading: "Grok Imagine (grok-i2v, grok-imagine-video-1.5)",
  tips: [
    "Keep prompts simple and direct — Subject + Action + Setting + Camera + Mood. Grok expands the prompt itself; over-specification fights the expander.",
    "Image-to-video: the input image IS the first frame (composition, identity, and style are preserved) — describe the MOTION, don't re-describe the still.",
    "Video 1.5: 1-15s (default 8), 480p/720p/1080p; exact start and end frame (one image as both = seamless loop), up to 4 in-between frames. Native audio incl. dialogue — quote the line to have it spoken.",
    "Aspect ratio applies to text runs (1:1/16:9/9:16/3:2/2:3/auto); a single input image locks the output to the image's own aspect.",
  ],
  doctrine: `Prompt structure (xAI's guidance is minimal by design — the model auto-expands prompts):
Subject + Action + Setting + Camera + Lighting/Mood, written simply and directly. Reduce
descriptions of static/unchanged parts — spend the words on what MOVES.

**Image-to-video (the primary mode)**
- The input image is the FIRST FRAME, not a loose reference: composition, subject identity, and visual style carry over. Describe motion and camera only ("she turns toward the window as the camera slowly pushes in"); re-describing the still wastes adherence.
- grok-imagine-video-1.5 takes frames, not loose references: the start frame is the exact FIRST frame, an end frame the exact LAST frame, and the same image wired as both makes a seamless loop. Its Image References are up to 4 IN-BETWEEN frames, in order, placed evenly over the clip at whole seconds (one per second inside it — a 3s clip takes 2); extra frames are left out. Describe the motion that carries the shot from one frame to the next; the frames cannot be named in the prompt, so refer to them in words ("by the midpoint she has reached the door").
- grok-i2v with reference images: images are addressed \`@image(n)\` in array order. Your references come first (\`@image(1)\` is your first reference); a wired start frame is appended after them and the platform names it as the opening frame.

**Audio (video-1.5)**
- Native audio generates with the clip — background music, SFX, and lip-synced dialogue. Quote the spoken line; describe the music/SFX plainly. The platform offers no audio toggle for it — cue (or exclude) sound in the prompt text.

**Durations / tiers**
- grok-i2v: 6 or 10 seconds. grok-imagine-video-1.5: 1-15 seconds in 1s steps (default 8), 480p (default) / 720p / 1080p. At 1080p it takes the start frame ALONE — a run with an end frame, a loop or in-between frames is refused before any credits are held, so use 720p for those. Prompt cap 4096 chars — but shorter is better here.

Sources: KIE Grok Imagine contracts (docs.kie.ai/market/grok-imagine/image-to-video,
docs.kie.ai/market/grok-imagine/1-5-preview), xAI Grok Imagine 1.5 release notes
(x.ai/news/grok-imagine-1-5). Captured 2026-08-09; frames and in-between frames 2026-11-11.`,
}

const WAN_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["wan", "wan-i2v", "wan-turbo", "wan-flash", "wan-2.7", "wan-2.7-i2v", "wan-2.7-t2v", "wan-2.7-pro", "wan-videoedit"],
  heading: "Wan 2.x (wan, wan-i2v, wan-turbo, wan-2.7 family)",
  tips: [
    "Alibaba's official formula: Entity + Scene + Motion (basic) → add Aesthetic control + Stylization (advanced). Image-to-video: Motion + Camera only — the image already defines entity and scene.",
    "Sound (2.5+): append a sound description block — voice / sound effects / background music. Avoid scripting EXACT lip-synced lines (official anti-pattern); describe the voice and intent instead.",
    "Multi-shot (2.6/2.7): Overall description + shot number + timestamp + per-shot content. For ONE continuous take write 'Generate single shot' (the shot_type parameter is gone in 2.7).",
    "References go by 'Image 1' / 'Video 1' (capitalized, with a space). Anti-patterns: naming real people, demanding exact legible text, rapid scene changes in one clip, very long choreography.",
    "Style words are strong levers: cyberpunk, claymation, pixel style, felt style, tilt-shift, time-lapse. wan-videoedit: describe the transform, keep motion + identity.",
    "Video-to-video on wan / wan-flash is reference-to-video: the clip supplies the subject, the prompt a NEW scene. Not an edit or a restyle: edit with seedance-2-5 or wan-videoedit, restyle with Video Remake.",
  ],
  doctrine: `Prompt structure (Alibaba Model Studio's official formulas):
- Basic: Entity + Scene + Motion.
- Advanced: Entity (description) + Scene (description) + Motion (description) + Aesthetic control + Stylization.
- Image-to-video: Motion + Camera movement ONLY — the wired image already defines entity and scene; re-describing it fights the frame.
- Sound (2.5/2.6/2.7): … + Sound description (voice / sound effects / background music).
- Multi-shot (2.6/2.7): Overall description + Shot number + Timestamp + Shot content.
- Reference-to-video (2.6/2.7): Reference identifier + Action + Scene + optional Lines + optional BGM.

**Video-to-video on wan / wan-flash (Wan 2.6) is reference-to-video**
- The input clip is a REFERENCE for its subject; the output is a NEW clip of that subject in the scene the prompt describes. It is not an edit, a restyle or a style transfer of the input clip.
- The prompt describes the scene: what the subject does and where.
- To edit the clip itself by instruction, the model is an edit model: seedance-2-5 (the Video to Video default) or wan-videoedit (describe the transform, keep motion + identity).
- To restyle the clip (keep its motion, camera and timing, change the art style), use Video Remake with an art style, not a Wan model.

**Camera vocabulary**
push-in (intimacy/tension), pull-out (scale/isolation), tracking shot, orbit, fixed camera, and compound movements chained sequentially for epic scale.

**Single-shot control (2.7)**
- The shot_type parameter no longer exists — write "Generate single shot" in the prompt to force one continuous take; otherwise 2.7's planner may cut.

**References**
- English format is "Image 1" / "Video 1" (capitalized, space-separated) — bind every wired asset by that name or it may be ignored.

**Official anti-patterns (from Alibaba's guide)**
- Do NOT name specific real people.
- Do NOT script exact lip-synced dialogue — describe the voice and intent ("she murmurs a reassurance, warm and low") instead of demanding word-perfect lips.
- Avoid rapid scene changes inside a single clip, very long choreographed sequences, and demands for exactly legible on-screen text.

**Stylization**
- Style words are strong levers: cyberpunk, line-art illustration, felt style, 3D cartoon, pixel style, puppet animation, claymation, black-and-white animation, tilt-shift, time-lapse.

Source: Alibaba Cloud Model Studio — "Text-to-video / image-to-video prompt guide"
(alibabacloud.com/help/en/model-studio/text-to-video-prompt). Captured 2026-08-09.
Video-to-video on wan / wan-flash: KIE Wan 2.6 market contract
(docs.kie.ai/market/wan/2-6-video-to-video, docs.kie.ai/market/wan/2-6-flash-video-to-video). Captured 2026-11-19.`,
}

// Wan 3.0 is a SEPARATE doctrine from WAN_DOCTRINE on purpose: Wan 2.x binds
// references as "Image 1" / "Video 1" (capitalised, WITH a space) while the Wan
// 3.0 contract uses "Image1" / "Video1" / "Audio1" (no space), and 3.0's surface
// (adaptive aspect, boolean audio, 30s, mutually-exclusive frame vs reference
// modes) is different. Folding them together would ship a token format the model
// does not use. There is no published Wan 3.0 prompt guide, so the body below is
// KIE contract facts only — no invented vendor style claims.
const WAN_3_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["wan-3", "wan-3-prime"],
  heading: "Wan 3.0 (wan-3, wan-3-prime)",
  tips: [
    "Two INPUT MODES, exclusive on the wire: first/last frame, OR reference mode (images + videos + audio). With any reference wired the platform folds the frame into the references and names it in the prompt.",
    "References bind by ordinal token in array order: Image1, Image2, Video1, Audio1 — no space, unlike Wan 2.x's \"Image 1\". Name every wired asset or it may be ignored.",
    "Reference caps: 10 images / 5 videos / 5 audio clips; each video and each audio clip 1-15s, with ≤15s combined per array. With reference videos, input seconds + output duration ≤ 30.",
    "2-30 seconds (default 5); 480p/720p/1080p; aspect adaptive (default, matches the input media) or 16:9 / 4:3 / 1:1 / 3:4 / 9:16. Prompt cap 20,000 chars — excess is truncated silently.",
    "`audio` is a boolean, ON by default: the clip comes back with an ambient/SFX track. Cue the sound you want in the prompt, or state the exclusion (\"no music\") — it is not a dialogue guarantee.",
    "wan-3-prime is the HIGH-SPEED tier: identical surface and limits, faster turnaround at a higher per-second rate. It is not a quality upgrade — choose it for latency, not for looks.",
  ],
  doctrine: `Prompt structure (no public Wan 3.0 prompt guide exists — the KIE API contract is the
doctrine source, like MiniMax H3 and HappyHorse; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Modes (mutually exclusive at the provider)**
- Frame mode: first_frame_url, optionally with last_frame_url, and NO references — the frames anchor the shot exactly, so describe MOTION and camera, not the still.
- Reference mode: image / video / audio reference arrays. The provider CANNOT take these together with the first/last frame parameters, so when both are wired the platform folds — the frame is appended to the reference images (after the caller's own, ordinals unchanged) and bound in the prompt as the opening/closing frame. Write for reference mode whenever a reference is attached.
- Text-only runs are supported and are the model's default mode.

**Reference binding**
- Assets bind by ORDINAL TOKEN in array order: Image1, Image2, …, Video1, …, Audio1, …. Note the format has NO space — Wan 2.x's "Image 1" is a different generation and does not apply here.
- Write the binding into the prompt explicitly ("Image1 walks into the room described in Image2"); an unnamed reference may simply be ignored.
- Caps: up to 10 images, 5 videos, 5 audio clips. Each video and each audio clip must be 1-15s with ≤15s combined per array. Audio should not be the only media input — pair it with an image or a video.

**Duration, resolution, aspect**
- 2-30 seconds (provider default 5). With reference videos there is an extra ceiling: input video duration + output duration ≤ 30 seconds.
- 480p / 720p / 1080p. Aspect "adaptive" (the default — the model selects the ratio from the input media and intent) or 16:9 / 4:3 / 1:1 / 3:4 / 9:16. There is no 21:9.
- Prompts accept Chinese and English, up to 20,000 characters; anything beyond is truncated silently, so front-load the load-bearing content.

**Audio**
- The "audio" boolean defaults ON and produces an ambient/SFX track with the clip. Describe the soundscape you want plainly ("rain on glass, distant traffic"), or state the exclusion, or turn the toggle off. The contract documents no lip-synced dialogue guarantee — plan spoken lines as a separate TTS + lip-sync pass.

**Tiers**
- wan-3 and wan-3-prime take identical inputs. Prime trades a higher per-second rate for faster turnaround; it is not documented as a quality tier.

Source: KIE Wan 3.0 market contract (docs.kie.ai/market/wan/3-0-video,
docs.kie.ai/market/wan/3-0-video-prime). Captured 2026-09-01.`,
}

// HappyWan is a DIFFERENT model from Wan 3.0 (its own KIE market entry), so it
// has its own doctrine, though its request speaks Wan 3.0's words (the same
// Image1 / Video1 / Audio1 tokens, adaptive aspect, boolean audio). There is no
// published HappyWan prompt guide: the body below is KIE contract facts only,
// like Wan 3.0's.
const HAPPYWAN_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["happywan", "happywan-prime"],
  heading: "HappyWan (happywan, happywan-prime)",
  tips: [
    "Three modes: text only; first frame, last frame or both; or references (images, videos, audio). Frames and references never mix: with a reference wired, the frame joins the references, named in the prompt.",
    "References bind by ordinal token in array order: Image1, Image2, Video1, Audio1 — no space. Name every wired asset or it may be ignored.",
    "Reference caps: 50 images / 10 videos / 10 audio clips; each video and each audio clip 2-45s, with ≤45s combined per array. With reference videos, input seconds + output duration ≤ 90.",
    "2-45 seconds (default 5), or Auto: the model picks the length. 480p/720p/1080p; aspect adaptive (default, follows the input media and prompt) or 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16. Prompt cap 20,000 chars.",
    "`audio` is a boolean, ON by default: the clip comes back with a sound track. Cue the sound you want in the prompt, or state the exclusion (\"no music\").",
    "Edit a clip (Video to Video, modify_video): ONE 2-45s clip as Video1; say what to change and keep. Ratio kept, the model picks the length; image/audio refs may join.",
    "A reference run here generates FROM the references. Extending a video runs through the Extend Video node (HappyWan / HappyWan Prime), which sends the clip's last seconds as Video1: write what happens next.",
  ],
  doctrine: `Prompt structure (no public HappyWan prompt guide exists — the KIE API contract is the
doctrine source, like Wan 3.0; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Modes (mutually exclusive at the provider)**
- Frame mode: a first frame, a last frame, or both, and NO references. A last frame alone is the clip's closing frame. Describe MOTION and camera, not the still.
- Reference mode: image / video / audio reference arrays. The provider cannot take these together with a frame, so when both are wired the platform folds the frame into the reference images (after the caller's own, ordinals unchanged) and binds it in the prompt as the opening/closing frame. Write for reference mode whenever a reference is attached.
- Text-only runs are supported. The prompt is optional when an image, video or audio input is wired.

**Reference binding**
- Assets bind by ORDINAL TOKEN in array order: Image1, Image2, …, Video1, …, Audio1, …, with no space.
- Write the binding into the prompt explicitly ("the woman in Image1 walks into the cafe in Image2"); an unnamed reference may simply be ignored.
- Caps: up to 50 images, 10 videos, 10 audio clips. Each video and each audio clip must be 2-45s, with ≤45s combined per array. Videos are MP4 or MOV; audio MP3 or WAV.

**Editing a clip**
- The Video to Video node and \`modify_video\` send ONE source clip (2-45s) as Video1 with the edit declared. Say what to change and what to keep ("Change the season in Video1 to winter: snow on the ground and falling snowflakes, keep the people and camera movement the same").
- An edit runs in the clip's own shape (aspect "adaptive") at a length the model picks; a set length or ratio is replaced. Image and audio references may be wired beside the clip (Image1, Audio1). A second clip is refused.
- Extending a clip runs through the Extend Video node (HappyWan / HappyWan Prime): it sends the clip's last seconds as Video1 with the extension declared. Write what happens next.

**Duration, resolution, aspect**
- 2-45 seconds (default 5), or Auto, where the model picks the length from the prompt and inputs. With reference videos there is an extra ceiling: input video duration + output duration ≤ 90 seconds.
- 480p / 720p / 1080p. Aspect "adaptive" (the default — the ratio follows the input media and prompt) or 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16.
- Prompts up to 20,000 characters.

**Audio**
- The "audio" boolean defaults ON and produces a sound track with the clip. Describe the soundscape you want plainly ("rain on glass, distant traffic"), state the exclusion, or turn the toggle off. The contract documents no lip-synced dialogue guarantee — plan spoken lines as a separate TTS + lip-sync pass.

**Tiers**
- happywan and happywan-prime take identical inputs and limits; Prime is the higher tier at a higher per-second rate.

Source: KIE HappyWan market contract (docs.kie.ai/market/happywan/video,
docs.kie.ai/market/happywan/video-prime). Captured 2026-12-09.`,
}

// Vidu Q4 — no public Q4 prompt guide is captured, so like Wan 3.0 / MiniMax H3
// the body is KIE contract facts plus the platform-standard structure. The
// contract names references "reference image 2" / "reference audio 1"; the
// editor's reference tokens emit the platform-wide `@image_N` / `@audio_N`
// binding instead (see ref-binding.ts), which is what this doctrine teaches.
const VIDU_Q4_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["vidu-q4"],
  heading: "Vidu Q4 (vidu-q4)",
  tips: [
    "A start frame alone animates that frame (prompt optional). Any reference image or audio switches to reference mode: the prompt is REQUIRED and the start frame joins the reference images.",
    "Reference mode: 1-15 images, up to 3 audio clips (MP3 only, 3-12s each). Name each by ordinal — \"the man from @image_2 says … in the voice of @audio_1\".",
    "No text-only runs and no end frame: wire a start frame or at least one reference image.",
    "3-16s (default 5); 540p / 720p (default) / 1080p / 2K / 4K; reference runs take 16:9 / 9:16 / 1:1 / 4:3 / 3:4. Prompt cap 20,000 chars.",
    "`audio` is ON by default (synchronized sound). Cue the sound you want or state the exclusion; dialogue is not verified here, so plan key lines as a TTS + lip-sync pass.",
  ],
  doctrine: `Prompt structure (no public Vidu Q4 prompt guide is captured — the KIE API contract is the
doctrine source; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Modes (picked by what is wired)**
- Start frame only → image-to-video. The frame anchors the shot and its aspect ratio; describe MOTION and camera, not the still. The prompt is optional.
- Any reference image or reference audio → reference-to-video. The prompt is REQUIRED. A wired start frame cannot be sent as a frame here, so the platform adds it to the reference images (after the caller's own, ordinals unchanged) and names it in the prompt as the opening frame.
- There is no text-only mode and no first+last frame mode.

**Reference binding**
- Refer to inputs by ordinal in attachment order. In the editor the reference tokens emit "@image_N" / "@audio_N" — write the binding explicitly ("the woman from @image_1 turns to the man from @image_2 and says …, in the voice of @audio_1").
- Caps: 1-15 reference images (JPG / PNG / WEBP) and 0-3 reference audio clips. Audio must be MP3, each 3-12 seconds — the platform refuses any other format or length before the run starts.

**Duration, resolution, aspect**
- 3-16 seconds (default 5). 540p / 720p (default) / 1080p / 2K / 4K.
- Image-to-video has no aspect setting — the output inherits the start frame's shape. Reference runs take 16:9 (default) / 9:16 / 1:1 / 4:3 / 3:4.
- Prompts up to 20,000 characters.

**Audio**
- The "audio" boolean defaults ON and generates synchronized sound with the clip (the contract says "dialogue and sound effects"). Describe the soundscape plainly or state the exclusion, or turn the toggle off for a silent clip.

Source: KIE Vidu Q4 market contracts (docs.kie.ai/market/vidu-q4/image-to-video,
docs.kie.ai/market/vidu-q4/reference-to-video). Captured 2026-10-17.`,
}

// Kling 4.0 — two KIE endpoints, two ids. No public Kling 4.0 prompt guide is
// captured, so like Vidu Q4 the body is KIE contract facts plus the
// platform-standard structure. The provider runner maps the platform's
// `@image_N` / `@audio_N` tokens and wired characters onto Kling's own names
// (`@image_1`, `@keyframe_1`, a subject's `@Name`, a voice's `@VoiceN`) and drops
// the `@` from any mention the request does not declare, which KIE rejects.
const KLING_4_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["kling-4", "kling-4-keyframes"],
  heading: "Kling 4.0 (kling-4, kling-4-keyframes)",
  tips: [
    "kling-4: text only, or up to 10 images, 5 videos (2-30s), 7 characters and 3 voices (15 in all). Name each: @image_1, @video_1, a character's @Name, a voice clip @audio_1.",
    "kling-4-keyframes: start frame, up to 8 in-between frames (Image References, in order), end frame — @first_frame, @keyframe_1 …, @last_frame. 3s takes 4 frames in all, 9s or longer 10.",
    "3-30s (default 5), 720p (default) / 1080p, native audio always on. A reference video lends its camera moves and pacing; keep-original-sound keeps its own audio.",
    "Prompt cap 8,000 chars. Aspect auto / 16:9 / 9:16 / 1:1 / 21:9 — Keyframes follows the start frame's shape once a frame is attached.",
  ],
  doctrine: `Prompt structure (no public Kling 4.0 prompt guide is captured — the KIE API contract is the
doctrine source; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Two models**
- Kling 4.0 (kling-4) — reference-to-video. With no materials it is plain text-to-video. Materials: up to 10 reference images, 5 reference videos (2-30 seconds each), 7 subjects (characters) and 3 voices, at most 15 together. A wired start frame cannot be a frame here, so the platform adds it to the reference images and names it as the opening frame.
- Kling 4.0 Keyframes (kling-4-keyframes) — keyframe-to-video. A start frame, up to 8 in-between frames in time order, and an end frame; the story passes through each. With no frame it is text-to-video.

**Naming materials in the prompt**
- Every material is named with "@": @image_1 … for reference images, @video_1 … for reference videos, a character by its own name (@Maya), a voice clip as @audio_1 (sent to Kling as a named voice). Keyframes: @first_frame, @keyframe_1 … @keyframe_8, @last_frame.
- Kling refuses a prompt that names a material the request does not carry; the platform removes the "@" from such a mention so the run still starts — wire the material if the mention matters.
- Write the binding explicitly: "@Maya walks through the street from @image_1 and greets the camera in the voice of @audio_1".

**Keyframe rules**
- Total frames (start + in-between + end) are capped by duration: 3s → 4, 4s → 5, 5s → 6, 6s → 7, 7s → 8, 8s → 9, 9s or longer → 10. Describe how the shot moves from one frame to the next.
- Once any frame is attached the output takes the start frame's shape; aspect ratio applies to text-only runs.

**Reference videos**
- A reference video lends its camera moves and pacing — swap the characters or products in the prompt ("recreate the camera move of @video_1 with …"). Keep original sound keeps the clip's own audio; otherwise new sound is generated.

**Duration, resolution, audio**
- 3-30 seconds (default 5); 720p (default) or 1080p; aspect auto (follows the materials, 16:9 with none) / 16:9 / 9:16 / 1:1 / 21:9. Prompts up to 8,000 characters.
- Native audio is always generated (the contract cites lip-sync and dialogue in 10+ languages); not yet verified for scripted lines here, so plan key dialogue as a TTS + lip-sync pass.

Source: KIE Kling 4.0 market contracts (docs.kie.ai/market/kling/v4-reference-to-video,
docs.kie.ai/market/kling/v4-keyframe-to-video), live-probed 2026-10-23.`,
}

// Kling 4.0 Flash — one id over KIE's two Flash endpoints, picked by what is
// wired (a start frame alone → keyframe endpoint; anything else → reference
// endpoint). KIE contract facts plus the platform-standard structure, as for
// Kling 4.0. The provider runner names subjects (`@Name`), binds each voice
// clip to a subject, and drops the `@` from any undeclared mention.
const KLING_4_FLASH_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["kling-4-flash"],
  heading: "Kling 4.0 Flash (kling-4-flash)",
  tips: [
    "A start frame alone is the exact opening frame (@first_frame). Beside references it joins the reference images, like kling-4.",
    "References: up to 10 images, 5 videos (2-20s together) and 7 characters (15 in all). Name each: @image_1, @video_1, a character's @Name.",
    "No standalone voice: voice clip N is the voice of wired character N, if that character has 2-4 images (else the clip is dropped); write the character, never @audio_N.",
    "3-20s (default 5), 720p only, native audio always on, no end frame. Prompt cap 8,000 chars. Aspect auto / 16:9 / 9:16 / 1:1 / 21:9 (a start frame alone sets its own shape).",
  ],
  doctrine: `Prompt structure (no public Kling 4.0 Flash prompt guide is captured — the KIE API contract is
the doctrine source; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**One model, two endpoints (picked by what is connected)**
- A start frame with nothing else — no reference image, no reference video, no character — runs keyframe-to-video: the frame is the exact opening frame and the clip takes its shape. Name it @first_frame.
- Anything else — text only, reference images, reference videos, characters, or a start frame beside any of them — runs reference-to-video. A start frame there joins the reference images and is named as the opening frame, as on kling-4.

**Naming materials in the prompt**
- @image_1 … for reference images, @video_1 … for reference videos, a character by its own name (@Maya). Kling refuses a prompt that names a material the request does not carry; the platform removes the "@" from such a mention so the run still starts.
- There are no standalone voices. Reference audio clip N becomes the voice of character N, in the order the characters are wired. A character needs 2-4 images to carry a voice: a clip whose character has one image, and any clip past the last character, is dropped (the run still starts). Write who speaks by the character's name ("@Maya says…"), never @audio_1.

**Limits**
- Reference images 10, reference videos 5, characters 7 — 15 in all. Reference videos together must be 2-20 seconds; a longer set is refused before the run starts.
- No end frame and no in-between frames: describe how the shot ends in words.

**Duration, resolution, audio**
- 3-20 seconds (default 5); 720p only; aspect auto (follows the materials, 16:9 with none) / 16:9 / 9:16 / 1:1 / 21:9. Prompts up to 8,000 characters.
- Native audio is always generated; keep-original-sound keeps a reference video's own audio. Not yet verified for scripted lines here, so plan key dialogue as a TTS + lip-sync pass.

Source: KIE Kling 4.0 Flash market contracts (docs.kie.ai/market/kling/v4-flash-reference-to-video,
docs.kie.ai/market/kling/v4-flash-keyframe-to-video), read 2026-11-11.`,
}

const HAPPYHORSE_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["happyhorse", "happyhorse-i2v", "happyhorse-ref2v", "happyhorse-edit"],
  heading: "HappyHorse 1.1 (happyhorse, happyhorse-i2v, happyhorse-ref2v)",
  tips: [
    "Any-language prompts up to 5000 chars (2500 Chinese) — excess is silently truncated, so front-load subject → action → scene → camera → style.",
    "3-15 seconds per second of billing; 720p or 1080p; ratios 16:9 / 9:16 / 1:1 / 4:3 / 3:4. Pick the shortest duration that serves the shot.",
    "ref2v is one of the few true REFERENCE modes on the roster: wired refs keep identity across the clip — bind each reference explicitly in the prompt.",
    "No published vendor style guide — the platform's standard structure applies; keep one camera move per shot and quantify motion physically.",
  ],
  doctrine: `Prompt structure (no public HappyHorse prompt guide exists — the KIE API contract is the
doctrine source; platform-standard structure applies):
subject → action → scene/environment → lighting → camera movement → style → constraints.

**Contract facts (KIE, per-mode pages)**
- Prompts: any language, up to 5000 non-Chinese / 2500 Chinese characters — excess is TRUNCATED silently, so put the load-bearing content first.
- Duration 3-15s (default 5), billed per second. Resolution 720p / 1080p (default). Aspect 16:9 (default) / 9:16 / 1:1 / 4:3 / 3:4.
- Modes: text-to-video (happyhorse), image-to-video (happyhorse-i2v), reference-to-video (happyhorse-ref2v) — ref2v preserves wired identities; name each reference in the prompt so the binding is explicit, as \`[Image N]\` in array order: your references come first (\`[Image 1]\` is your first), and a wired start frame is appended after them and named as the opening frame.

**Style guidance (platform-standard, honestly generic)**
- One camera movement per shot; physical, quantified action ("slowly raises a hand") over abstract emotion words; state exclusions ("no on-screen text, no watermark") in the prompt.

Source: KIE HappyHorse 1.1 contracts (docs.kie.ai/market/happyhorse/text-to-video,
…/happyhorse-1-1/image-to-video, …/happyhorse-1-1/reference-to-video). Captured 2026-08-09.`,
}

const RUNWAY_KIE_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["runway-kie", "runway-extend", "runway-aleph"],
  heading: "Runway via KIE (runway-kie)",
  tips: [
    "Prompt cap is 1800 chars; KIE's own guidance: be specific about subject, action, style, and setting. No native audio — plan sound as a separate pass.",
    "Durations 5 or 10s with a hard trade-off: 10s cannot be 1080p, 1080p cannot exceed 5s — pick per deliverable.",
    "Text runs REQUIRE an aspect ratio (16:9/4:3/1:1/3:4/9:16); image runs IGNORE it — the input image dictates output dimensions.",
    "Image-to-video treats the image as the anchor frame: describe motion and camera, not the still.",
  ],
  doctrine: `Prompt structure (KIE contract guidance): "be specific about subject, action, style, and
setting" — subject → action → scene → camera → style, within the 1800-character cap.

**Contract facts (KIE Runway endpoint)**
- Duration 5 or 10 seconds; quality 720p or 1080p — 10s@1080p does NOT exist (10s forces 720p; 1080p forces 5s). Choose by deliverable: crisp hero shot → 5s/1080p; longer beat → 10s/720p.
- Text-to-video REQUIRES aspectRatio (16:9 / 4:3 / 1:1 / 3:4 / 9:16). Image-to-video IGNORES aspectRatio — the input image dictates output dimensions.
- No audio is generated — score/SFX are a separate pass (merge-video-audio / video-sfx downstream).

**Style guidance**
- The image input anchors composition and identity — describe the motion ("she pushes the door open as the camera tracks left"), not the still.
- Keep one continuous camera idea per clip; front-load the subject and action.

Source: KIE Runway contract (docs.kie.ai/runway-api/generate-ai-video). Captured 2026-08-09.`,
}

const LTX_2_5_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["ltx-2.5-fast", "ltx-2.5-pro"],
  heading: "LTX 2.5 — Fast / Pro (ltx-2.5-fast, ltx-2.5-pro)",
  tips: [
    "Sound is generated with the picture on every run — describe it in the prompt (a \"Sound:\" line: voices, effects, ambience); there is no audio switch.",
    "Text inside quotes is spoken as dialogue, in the language it is written in. Say who speaks and how (\"says in a warm, calm voice, ...\").",
    "Several shots in one clip: write \"Shot 1: ... Shot 2: ...\". Describe scene, action, camera and sound; up to 5000 characters, any language.",
    "No negative prompt and no camera setting — state camera moves and exclusions in the prompt. A start frame is the first frame and sets the shape.",
  ],
  doctrine: `Prompt structure: describe the scene, the action, the camera and the sound, in that order of importance, in plain sentences. Prompts take 1-5000 characters in any language.

**Sound (always generated)**
- Every LTX 2.5 run makes picture and sound in one pass: dialogue, sound effects and ambience. There is no audio on/off setting, so the prompt is the only place to direct the sound.
- Write the sound out, for example a closing "Sound: the fire crackling, two hollow knocks on the crust, her clear voice." line. Name each sound you want heard; anything not described is left to the model.

**Dialogue**
- Text inside quotation marks is spoken as dialogue, in the language it is written in. Put each line in quotes and say who says it and how ("smiles at the camera and says in a warm, calm voice, \"Hear that?\"").
- Keep lines short enough to fit the clip; a 6-second clip holds one or two short sentences.

**Several shots**
- Write "Shot 1: ... Shot 2: ..." to cut between shots inside one clip. Give each shot its own framing and action.

**Camera and constraints**
- There is no camera-motion setting and no negative prompt: state the camera ("static medium shot", "slow push-in") and anything to avoid in the prompt itself.

**Frames and shape**
- With a start frame, the image is the first frame and the clip keeps its aspect ratio (ratios wider than 3:1 are capped at 3:1); describe the motion and the sound, not the still. There is no end frame.
- Text-only runs take 16:9, 9:16, 1:1, 3:2 or 2:3.

**Fast or Pro**
- LTX 2.5 Fast: 6-20 seconds at 720p or 1080p, 6-10 seconds at 1440p or at 48/50 fps.
- LTX 2.5 Pro: 6, 8 or 10 seconds at 720p or 1080p, with finer faces, textures and on-screen text.

Source: KIE LTX 2.5 contracts (docs.kie.ai/market/ltx/2-5-fast-text-to-video, …/2-5-fast-image-to-video,
…/2-5-pro-text-to-video, …/2-5-pro-image-to-video). Captured 2026-11-22.`,
}

// MAGI-2 — no public prompt guide beyond the KIE contract is captured, so the
// body is the contract's own guidance (its field descriptions and examples)
// plus the platform-standard structure. The contract's example names a
// reference in plain words ("the person in the first reference image"); the
// editor's reference tokens emit the platform-wide `@image_N` / `@audio_N`
// binding, and which form the model follows better is not measured.
const MAGI_2_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["magi-2"],
  heading: "MAGI-2 (magi-2)",
  tips: [
    "Picture and sound come in one pass: describe the sound in the prompt (a \"Sound:\" line — voices, effects, ambience), and say it continues to the last frame. The sound switch turns it off at the same price.",
    "Put dialogue in quotes and say who speaks it (\"turns to the camera and says: \\\"These are for you.\\\"\").",
    "Text only, or references — up to 10 images, 5 videos and 5 audio clips; a prompt with only reference audio works. Say how each reference is used.",
    "A wired first (and last) frame guides the clip: it is not guaranteed to be the exact first frame. Describe the motion, not the still.",
    "4-30s (default 5), 1080p only; 21:9 / 16:9 / 4:3 / 1:1 / 3:4 / 9:16. No negative prompt and no seed: state exclusions in the prompt. Prompt cap 15,000 chars.",
  ],
  doctrine: `Prompt structure (KIE contract guidance): describe the subjects, the action, the camera moves and the sound, and — with references — how each reference file should be used; put dialogue in quotes. Prompts take 1-15,000 characters.

**Modes (picked by what is wired)**
- Nothing wired → text-to-video, at the chosen aspect ratio (16:9 by default; also 21:9, 4:3, 1:1, 3:4, 9:16).
- A first frame (optionally a last frame) GUIDES the clip; it is not guaranteed to be the exact first frame. It usually joins the reference images, named in the prompt as the opening (or closing) frame, the way frames go beside references. Describe the motion, the camera and the sound, not the still.
- Any reference image, video or audio → reference-to-video. A wired first or last frame joins the reference images (after the caller's own, ordinals unchanged) and is named in the prompt as the opening or closing frame — it guides the clip rather than pinning it. A lone last frame is handled the same way.

**References**
- Up to 10 images (JPG / PNG / WEBP), 5 videos (MP4 / MOV) and 5 audio clips (MP3 / WAV). Each video or audio clip is 2-30 seconds, and the videos together, like the audio clips together, last at most 30 seconds — the platform refuses a request outside these limits before it runs. Audio in another format is converted to MP3.
- Say which reference is which and what to keep ("use the person in the first reference image as the lead and keep her face, hair and outfit exactly the same"). In the editor the reference tokens emit "@image_N" / "@video_N" / "@audio_N".

**Sound**
- Sound (dialogue, effects, ambience) is generated with the picture by default. Write it out — "Sound: soft market chatter, birdsong and her voice, continuing to the very last frame." — or turn sound off for a silent clip (same price).
- Text in quotes is spoken; keep lines short enough to fit the clip.

**Length and constraints**
- Whole seconds from 4 to 30 (default 5), always 1080p.
- Priced per second of output video: reference images, videos and audio do not change the price.
- There is no negative prompt: state camera moves and anything to avoid in the prompt itself. There is no seed either: each run is a new take.

Source: KIE MAGI-2 market contracts (magi-2/text-to-video, magi-2/image-to-video,
magi-2/reference-to-video on docs.kie.ai). Captured 2026-11-26.`,
}

// Muse Video 2.0 (decided 2026-12-19): one KIE task model for text, references
// and (as a guide) a start frame. Mentions are KIE's own `@Image1` / `@Video1` /
// `@Audio1`; the editor's `@image_N` / `@video_N` / `@audio_N` tokens are
// respelled to them on the wire, so either form reaches the model the same way.
const MUSE_VIDEO_2_DOCTRINE: ProviderPromptDoctrine = {
  providers: ["muse-video-2"],
  heading: "Muse Video 2.0 (muse-video-2)",
  tips: [
    "Picture and sound come in one pass: write the dialogue (in quotes, with who says it), the effects and the ambience into the prompt.",
    "Name references by number in the order they are wired — @Image1, @Video1, @Audio1 (the editor's @image_1 / @video_1 / @audio_1 tokens are sent the same way) — and say what each is for: a face, a camera move, a voice.",
    "Up to 20 reference images, 5 reference videos (30 seconds in all) and 5 audio clips; reference media do not change the price.",
    "A wired start frame GUIDES the clip as a reference image; it is not guaranteed to be the exact first frame. There is no end frame. Describe the motion, not the still.",
    "4-30s (default 10) or Auto (the model picks), always 720p; 16:9 / 21:9 / 4:3 / 1:1 / 3:4 / 9:16 or auto. No negative prompt and no seed: state exclusions in the prompt. Prompt cap 30,000 chars.",
    "Extend Video (Muse Video 2.0) continues a clip's last seconds as the same shot: write only what happens next, as a plain description, never @Video1. A new subject or place can start a new shot.",
  ],
  doctrine: `Prompt structure (KIE contract guidance): describe the scene, who is in it, the action, the camera and the sound, and — with references — which reference is used for what ("The person from @Image1 walks with the camera movement of @Video1, speaking with the voice from @Audio1."). Prompts take 1-30,000 characters.

**Modes (picked by what is wired)**
- Nothing wired → text-to-video, at the chosen aspect ratio (16:9 by default; also 21:9, 4:3, 1:1, 3:4, 9:16, or auto).
- A start frame → it joins the reference images (after the caller's own, ordinals unchanged) and the prompt names it as the opening frame. It guides the clip; it is not guaranteed to be the exact first frame. There is no end frame.
- Any reference image, video or audio → a multimodal reference run.

**References**
- Up to 20 images, 5 videos (MP4 / MOV, at most 30 seconds together) and 5 audio clips. Numbered from 1 in the order they are wired, case-sensitive: @Image1, @Video1, @Audio1. In the editor the reference tokens emit "@image_N" / "@video_N" / "@audio_N", which are sent as the model's own names.
- Use a reference video to borrow a camera move or motion, a reference audio clip for a voice or music.

**Continuing a clip**
- Extend Video (Muse Video 2.0) sends the clip's last seconds (up to 10) in a field of its own, not as a reference, and leads the prompt with continuing the same shot without any cut. Write only what happens next, as a plain description; it takes no @Video name. 4-30 seconds added at 720p, played after the original clip.
- Muse follows the prompt: going on with what is already in the shot continues it from where the clip ends; describing a new subject or place can open on a new shot, which plays as a cut at the join.

**Sound**
- Sound (dialogue, effects, ambience) is always generated with the picture. Put dialogue in quotes and say who speaks it.

**Length and constraints**
- Whole seconds from 4 to 30 (default 10), or Auto: the model picks the length and the run is charged for the seconds delivered. Always 720p.
- Priced per second of output video: reference images, videos and audio do not change the price.
- There is no negative prompt: state anything to avoid in the prompt itself. There is no seed either: each run is a new take.

Source: KIE Muse Video 2.0 market contract (muse/video-2-0 on docs.kie.ai). Captured 2026-12-19.`,
}

export const PROVIDER_PROMPT_DOCTRINES: readonly ProviderPromptDoctrine[] = [
  SEEDANCE_2_DOCTRINE,
  KLING_AUDIO_DOCTRINE,
  MINIMAX_H3_DOCTRINE,
  VEO_31_DOCTRINE,
  GEMINI_OMNI_DOCTRINE,
  GEMINI_OMNI_12_DOCTRINE,
  GROK_IMAGINE_DOCTRINE,
  WAN_DOCTRINE,
  WAN_3_DOCTRINE,
  HAPPYWAN_DOCTRINE,
  VIDU_Q4_DOCTRINE,
  KLING_4_DOCTRINE,
  KLING_4_FLASH_DOCTRINE,
  HAPPYHORSE_DOCTRINE,
  RUNWAY_KIE_DOCTRINE,
  LTX_2_5_DOCTRINE,
  MAGI_2_DOCTRINE,
  MUSE_VIDEO_2_DOCTRINE,
]

const DOCTRINE_BY_PROVIDER: ReadonlyMap<string, ProviderPromptDoctrine> = new Map(
  PROVIDER_PROMPT_DOCTRINES.flatMap((d) => d.providers.map((p) => [p, d] as const)),
)

/** Full doctrine for a provider id, or undefined when none exists. */
export function getPromptDoctrine(providerId: string): ProviderPromptDoctrine | undefined {
  return DOCTRINE_BY_PROVIDER.get(providerId)
}

/** Compact tips for a provider id ([] when none) — used by list_models. */
export function getPromptTips(providerId: string): readonly string[] {
  return DOCTRINE_BY_PROVIDER.get(providerId)?.tips ?? []
}

/**
 * Prompt Wizard — shared types, category definitions, and provider capabilities.
 *
 * Used by the backend (system prompt building) and frontend (type-checking, UI).
 */

// ── Types ──

export interface WizardCategory {
  readonly key: string
  readonly label: string
  readonly optional?: boolean
}

export interface WizardQuestion {
  category: string
  label: string
  options: WizardOption[]
  selected: string | string[] | null
  allowCustom: boolean
  multi?: boolean
}

export interface WizardOption {
  value: string
  label: string
  description?: string
}

export interface WizardSelection {
  category: string
  value: string
  isCustom: boolean
}

export interface RecommendedModel {
  provider: string
  field: string
  label: string
  reason: string
}

export interface WizardNodeContext {
  connectedInputTypes?: string[]
  referenceImageCount?: number
  referenceImageUrls?: string[]
  hasSourceVideo?: boolean
}

export interface ModelChange {
  field: string
  value: string
}

// ── Category Definitions ──

// ── Image (generate-image, image-to-image) ──
export const IMAGE_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "subject", label: "Subject" },
  { key: "environment", label: "Environment / Setting" },
  { key: "lighting", label: "Lighting" },
  { key: "camera-composition", label: "Camera & Composition" },
  { key: "style-medium", label: "Style / Medium" },
  { key: "mood-tone", label: "Mood & Tone" },
  { key: "details-texture", label: "Details / Texture", optional: true },
  { key: "what-to-avoid", label: "What to Avoid", optional: true },
]

// ── Video (text-to-video, image-to-video, video-to-video, motion-transfer, extend-video, speech-to-video) ──
export const VIDEO_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "subject-action", label: "Subject & Action" },
  { key: "environment", label: "Environment / Setting" },
  { key: "camera-movement", label: "Camera Movement" },
  { key: "pacing-speed", label: "Pacing / Speed" },
  { key: "style-look", label: "Style / Look" },
  { key: "mood-tone", label: "Mood & Tone" },
]

// ── Music (generate-music, suno-generate) ──
export const MUSIC_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "genre-style", label: "Genre / Style" },
  { key: "mood-energy", label: "Mood & Energy" },
  { key: "instruments", label: "Instruments" },
  { key: "tempo", label: "Tempo" },
  { key: "vocals", label: "Vocals" },
  { key: "production-style", label: "Production Style" },
]

// ── Audio / SFX (text-to-audio) ──
export const AUDIO_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "sound-type", label: "Sound Type" },
  { key: "environment", label: "Environment" },
  { key: "intensity", label: "Intensity" },
  { key: "texture-quality", label: "Texture / Quality" },
]

// ── Text / General (text-prompt) ──
export const TEXT_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "purpose-intent", label: "Purpose / Intent" },
  { key: "tone-voice", label: "Tone / Voice" },
  { key: "audience", label: "Audience" },
  { key: "length-format", label: "Length / Format" },
]

// ── LLM Chat (llm-chat) ──
export const LLM_CHAT_WIZARD_CATEGORIES: readonly WizardCategory[] = [
  { key: "task", label: "Task / Goal" },
  { key: "tone", label: "Tone & Style" },
  { key: "format", label: "Output Format" },
  { key: "constraints", label: "Constraints" },
]

// ── Node Type Mapping ──

const NODE_TYPE_TO_CATEGORIES: Record<string, readonly WizardCategory[]> = {
  "llm-chat": LLM_CHAT_WIZARD_CATEGORIES,
  "generate-image": IMAGE_WIZARD_CATEGORIES,
  "image-to-image": IMAGE_WIZARD_CATEGORIES,
  "modify-image": IMAGE_WIZARD_CATEGORIES,
  "text-to-video": VIDEO_WIZARD_CATEGORIES,
  "image-to-video": VIDEO_WIZARD_CATEGORIES,
  "generate-video": VIDEO_WIZARD_CATEGORIES,
  "video-to-video": VIDEO_WIZARD_CATEGORIES,
  "motion-transfer": VIDEO_WIZARD_CATEGORIES,
  "extend-video": VIDEO_WIZARD_CATEGORIES,
  "speech-to-video": VIDEO_WIZARD_CATEGORIES,
  // cinematic-avatar's `prompt` IS a generative prompt (unlike ai-avatar's
  // verbatim `script`), so the wizard applies — see design spec Part B.
  "cinematic-avatar": VIDEO_WIZARD_CATEGORIES,
  "generate-music": MUSIC_WIZARD_CATEGORIES,
  "suno-generate": MUSIC_WIZARD_CATEGORIES,
  // Composite wizard targets: same music form as suno-generate, but the backend
  // system-prompt builder reshapes the OUTPUT per field (not prose):
  //   :style         → comma-separated Suno *style tags*
  //   :negativeStyle → comma-separated tags of styles/sounds to AVOID
  //   :lyrics        → full sectioned song LYRICS ([Verse]/[Chorus]/…)
  "suno-generate:style": MUSIC_WIZARD_CATEGORIES,
  "suno-generate:negativeStyle": MUSIC_WIZARD_CATEGORIES,
  "suno-generate:lyrics": MUSIC_WIZARD_CATEGORIES,
  "text-to-audio": AUDIO_WIZARD_CATEGORIES,
  "text-prompt": TEXT_WIZARD_CATEGORIES,
}

export function getCategoriesForNodeType(nodeType: string): readonly WizardCategory[] | undefined {
  return NODE_TYPE_TO_CATEGORIES[nodeType]
}

/** Node types that support the wizard (excludes edit-image, text-to-speech, lip-sync) */
export function isWizardSupported(nodeType: string): boolean {
  return nodeType in NODE_TYPE_TO_CATEGORIES
}

// ── Provider Capabilities (for model recommendation) ──
// Must be updated when providers are added (see Provider Enum Sync in CLAUDE.md)

export const PROVIDER_CAPABILITIES: Record<string, Record<string, string>> = {
  "generate-image": {
    "flux": "Photorealistic, highly detailed, best overall quality",
    "flux-flex": "Fast Flux variant, good quality at lower cost",
    "flux-kontext": "Character consistency, reference-image-aware generation",
    "flux-kontext-max": "Premium character consistency with highest detail",
    "nano-banana": "Fast generation, style flexibility, reference image support",
    "nano-banana-pro": "Higher quality Nano Banana with better detail",
    "nano-banana-2": "Latest Nano Banana with resolution options (1K/2K/4K)",
    "nano-banana-2-1": "Nano Banana 2.1 — sharper quality, prompt adherence, character consistency and text rendering, 1K/2K/4K",
    "nano-banana-3": "Nano Banana 3 — Google's newest, up to 14 references, transparent or opaque background, 1K/2K/4K/8K",
    "nano-banana-2-lite": "Fast, low-cost 1K generation for drafts and iteration",
    "gpt-image": "Creative concepts, illustration, variable quality tiers",
    "gpt-image-2": "Latest GPT Image — sharp text, photorealism, 1K/2K/4K resolution",
    "gpt-image-2-5-flare": "Fast everyday GPT Image 2.5 — higher quality than GPT Image 2 at ~half the latency; default for iteration, social, high volume",
    "gpt-image-2-5-sunburst": "Precision GPT Image 2.5 — slower, tighter control and detail fidelity; brand-sensitive, packaging, diagrams, final creative",
    "gpt-image-2-6-flare": "Fast GPT Image 2.6 — pick for speed; posters, product shots and quick iteration, up to 4K, low/medium/high quality",
    "gpt-image-2-6-sunburst": "Precision GPT Image 2.6 — pick when every detail counts; strongest consistency across edits, up to 4K, low/medium/high quality",
    "gpt-image-2-6-economy": "GPT Image 2.6 at a flat low price, 1K only — pick for volume",
    "grok": "General purpose, good text understanding",
    "grok-2": "Grok Imagine 2 — expressive, high-contrast, stylized output",
    "imagen4": "Google's latest, strong photorealism and text rendering",
    "imagen4-fast": "Faster Imagen 4 variant",
    "imagen4-ultra": "Highest quality Imagen 4",
    "ideogram-v3": "Best for typography, text-in-image, logos, reference images",
    "ideogram-4-6-dev": "Ideogram 4.6 Dev — pictures built around words: posters, logos, labels and signs with the lettering as written; 1K/2K/4K, edits one image from up to 4 references at the same price",
    "qwen": "Versatile, good prompt adherence",
    "seedream": "Artistic, painterly styles, creative interpretation",
    "seedream-5-lite": "Lighter Seedream, faster artistic generation",
    "seedream-5-pro": "Flagship Seedream — strongest instruction following, 2K via high quality",
    "seedream-5-flash": "Fast, low-cost Seedream 5 — quick drafts and iteration at 1K or 2K",
    "muse-image-2": "Muse Image 2 — 1K or 2K at one price, eleven ratios, up to 10 reference images",
    "minimax-h3-image": "MiniMax H3 — readable text in the picture, up to about 16 MP at 4K, same price at 1K and 2K",
    "seedream-5-5": "Seedream 5.5 — natural light, materials and skin, dense small text, transparent backgrounds; 1K / 1.5K / 2K / 3K",
    "kling-image-4": "Kling Image 4.0 — native 2K / 4K / 8K, text in quotation marks drawn into the picture, coherent sets of 2 to 10 images",
    "z-image": "Experimental, novel generation approaches",
    "wan-2.7":     "Wan 2.7 T2I — 1K/2K/4K, up to 9 ref images",
    "wan-2.7-pro": "Wan 2.7 Pro T2I — higher quality, 1K/2K/4K",
    "flux-2-klein": "Open Flux 2 9B via Replicate — fast",
    "flux-3-klein": "FLUX 3 Klein — the light FLUX 3 model: fast and low cost, 1K/2K/4K; edits from up to 10 references at the same price",
    "flux-2-pro": "BFL Flux 2 Pro via Replicate — flagship quality",
    "flux-2-max": "BFL Flux 2 Max via Replicate — even larger than Pro, up to 8 refs (variable pricing)",
  },
  "image-to-image": {
    "nano-banana": "Fast style transfer and transformation",
    "nano-banana-pro": "Higher quality transformations",
    "grok-i2i": "General purpose image transformation",
    "flux-i2i": "High quality image-to-image with strong prompt adherence",
    "flux-pro-i2i": "Premium Flux transformation",
    "gpt-image-i2i": "Creative reinterpretation of source images",
    "gpt-image-2-i2i": "Latest GPT Image — pixel-level edits with original lighting/texture preservation, up to 4K",
    "gpt-image-2-5-flare-i2i": "Fast GPT Image 2.5 edits — up to 16 sources; use while iterating",
    "gpt-image-2-5-sunburst-i2i": "Precision GPT Image 2.5 edits — up to 16 sources, tightest control on demanding retouches; slower",
    "gpt-image-2-6-flare-i2i": "Fast GPT Image 2.6 edits — up to 16 sources, priced per image; use while iterating",
    "gpt-image-2-6-sunburst-i2i": "Precision GPT Image 2.6 edits — up to 16 sources, priced per image; for finished, detail-critical edits",
    "gpt-image-2-6-economy-i2i": "Flat-price GPT Image 2.6 edits, 1K only — pick for volume",
    "ideogram-edit": "Instruction-based editing with text preservation",
    "ideogram-remix": "Style remixing while preserving structure",
    "qwen-i2i": "Versatile transformation",
    "qwen-edit": "Instruction-based editing",
    "seedream-edit": "Artistic style editing",
    "seedream-5-lite-i2i": "Light artistic transformation",
    "seedream-5-pro-i2i": "Pro-grade instruction-based edits, multi-reference",
    "seedream-5-flash-i2i": "Fast, low-cost Seedream edits — up to 10 input images",
    "muse-image-2-i2i": "Muse Image 2 edits — up to 10 input images, 1K or 2K at one price",
    "minimax-h3-image-i2i": "MiniMax H3 edits — up to 16 reference images in one edit, readable text, up to 4K",
    "seedream-5-5-i2i": "Seedream 5.5 edits — round after round, the rest of the picture untouched; up to 10 input images",
    "kling-image-4-i2i": "Kling Image 4.0 with references — up to 10 images and named subjects, at 2K / 4K / 8K, one picture or a set",
    "flux-3-klein-i2i": "FLUX 3 Klein edits — fast, low-cost changes from up to 10 reference images, which cost nothing extra; 1K/2K/4K",
    "ideogram-4-6-dev-i2i": "Ideogram 4.6 Dev edits — change the words or the scene and keep the rest; on auto the result is the source image's own size; up to 4 references, which cost nothing extra",
    "flux-kontext": "Character-consistent edits with reference awareness",
    "flux-kontext-max": "Premium character-consistent editing",
    "kontext-multi": "Multi-image Kontext via Replicate — up to 4 refs",
    "flux-2-pro": "BFL Flux 2 Pro via Replicate — flagship quality with reference images",
    "flux-2-max": "BFL Flux 2 Max via Replicate — even larger sibling, up to 8 refs (variable pricing)",
  },
  "modify-image": {
    "nano-banana": "Fast style transfer and transformation",
    "nano-banana-pro": "Higher quality transformations",
    "nano-banana-edit": "AI-powered image editing with instructions",
    "grok-i2i": "General purpose image transformation",
    "flux-i2i": "High quality image-to-image with strong prompt adherence",
    "flux-pro-i2i": "Premium Flux transformation",
    "gpt-image-i2i": "Creative reinterpretation of source images",
    "gpt-image-2-i2i": "Latest GPT Image — pixel-level edits with original lighting/texture preservation, up to 4K",
    "gpt-image-2-5-flare-i2i": "Fast GPT Image 2.5 edits — up to 16 sources; use while iterating",
    "gpt-image-2-5-sunburst-i2i": "Precision GPT Image 2.5 edits — up to 16 sources, tightest control on demanding retouches; slower",
    "gpt-image-2-6-flare-i2i": "Fast GPT Image 2.6 edits — up to 16 sources, priced per image; use while iterating",
    "gpt-image-2-6-sunburst-i2i": "Precision GPT Image 2.6 edits — up to 16 sources, priced per image; for finished, detail-critical edits",
    "gpt-image-2-6-economy-i2i": "Flat-price GPT Image 2.6 edits, 1K only — pick for volume",
    "ideogram-edit": "Instruction-based editing with text preservation",
    "ideogram-remix": "Style remixing while preserving structure",
    "qwen-i2i": "Versatile transformation",
    "qwen-edit": "Instruction-based editing",
    "seedream-edit": "Artistic style editing",
    "seedream-5-lite-i2i": "Light artistic transformation",
    "seedream-5-pro-i2i": "Pro-grade instruction-based edits, multi-reference",
    "seedream-5-flash-i2i": "Fast, low-cost Seedream edits — up to 10 input images",
    "muse-image-2-i2i": "Muse Image 2 edits — up to 10 input images, 1K or 2K at one price",
    "minimax-h3-image-i2i": "MiniMax H3 edits — up to 16 reference images in one edit, readable text, up to 4K",
    "seedream-5-5-i2i": "Seedream 5.5 edits — round after round, the rest of the picture untouched; up to 10 input images",
    "kling-image-4-i2i": "Kling Image 4.0 with references — up to 10 images and named subjects, at 2K / 4K / 8K, one picture or a set",
    "flux-3-klein-i2i": "FLUX 3 Klein edits — fast, low-cost changes from up to 10 reference images, which cost nothing extra; 1K/2K/4K",
    "ideogram-4-6-dev-i2i": "Ideogram 4.6 Dev edits — change the words or the scene and keep the rest; on auto the result is the source image's own size; up to 4 references, which cost nothing extra",
    "flux-kontext": "Character-consistent edits with reference awareness",
    "flux-kontext-max": "Premium character-consistent editing",
    "kontext-multi": "Multi-image Kontext via Replicate — up to 4 refs",
    "flux-2-pro": "BFL Flux 2 Pro via Replicate — flagship quality with reference images",
    "flux-2-max": "BFL Flux 2 Max via Replicate — even larger sibling, up to 8 refs (variable pricing)",
  },
  "generate-mask": {
    "grounded-sam": "Text-prompted segmentation — isolates the subject you describe in words (Grounding DINO + Segment Anything)",
  },
  "text-to-video": {
    "minimax": "Versatile, good motion quality, reliable",
    "veo3_lite": "Cheapest VEO tier, 4/6/8s output, ideal for high-volume/test runs",
    "kling": "Cinematic, precise camera control, high motion quality",
    "kling-turbo": "Faster Kling generation",
    "kling-3.0": "Latest Kling with motion control and multi-shot",
    "grok": "General purpose video generation",
    "seedance-2": "Seedance 2.0 — multimodal refs (9 images / 3 videos / 3 audio), native multi-track audio, multi-shot storytelling, 4-15s",
    "seedance-2-fast": "Seedance 2.0 Fast — same multimodal + audio capabilities, cheaper and quicker",
    "seedance-2-mini": "Seedance 2.0 Mini — same multimodal + audio capabilities, budget tier, 480p/720p, 4-15s",
    "seedance-2-5": "Seedance 2.5 — up to 30s in ONE shot (no stitching), wider multimodal refs (30 images / 10 videos / 10 audio), native audio, 480p/720p/1080p/4K",
    "seedance-2-5-flash": "Seedance 2.5 Flash — the fast tier of 2.5: up to 30s in one shot, refs 10 images / 5 videos / 5 audio (audio alone works), native audio, 480p/720p",
    "seedance-2-6": "Seedance 2.6 — 4-30s in one shot, refs 30 images / 10 videos / 10 audio, native audio, 720p/1080p/4K",
    "seedance-2-6-flash": "Seedance 2.6 Flash — the fast tier of 2.6: 4-30s in one shot, refs 10 images / 5 videos / 5 audio, native audio, 720p/1080p",
    "minimax-h3": "MiniMax H3 — premium multimodal refs (9 images / 3 videos / 3 audio), always-on audio, 2K or 768P, 4-15s per-second pricing",
    "wan": "Versatile, good for animations and transformations",
    "wan-turbo": "Faster Wan generation",
    "hailuo-standard": "Standard quality, cost-effective",
    "bytedance-lite": "Fast, lightweight generation",
    "bytedance-pro": "Higher quality ByteDance",
    "runway-kie": "Runway via KIE, strong cinematic quality",
    "wan-2.7-t2v": "Wan 2.7 T2V — 2–15s, 720p/1080p",
    "happyhorse":   "HappyHorse 1.1 T2V — 3–15s, 720p/1080p, 9 aspect ratios incl. 21:9/9:21",
    "ltx-2.5-fast": "Lightricks LTX 2.5 Fast — picture and sound in one pass (quoted text is spoken, \"Shot 1 / Shot 2\" for several shots), 6–20s at 720p/1080p, 6–10s at 1440p or 48/50 fps",
    "ltx-2.5-pro":  "Lightricks LTX 2.5 Pro — finer faces, textures and on-screen text, picture and sound in one pass, 6–10s, 720p/1080p",
    "ltx-2.3-pro":  "Lightricks LTX 2.3 Pro — text/image/audio→video, 6–10s, up to 4K",
    "ltx-2.3-fast": "Lightricks LTX 2.3 Fast — text/image→video, 6–20s, up to 4K",
    "gemini-omni-video": "Google Gemini Omni — multimodal video with native audio, 4–10s, up to 4K.",
    "gemini-omni-flash": "Google Gemini Omni Flash — faster Omni tier; multimodal video with native audio, 4–10s, up to 4K.",
    "gemini-omni-flash-1-2": "Google Gemini Omni Flash 1.2 — video with native audio, 3–15s, 360p to 4K; text, up to 6 reference images, exact first and last frames, or a video edit.",
    "wan-3": "Wan 3.0 — multimodal refs (10 images / 5 videos / 5 audio) or first+last frame, native audio, 2–30s, 480p/720p/1080p",
    "wan-3-prime": "Wan 3.0 Prime — high-speed Wan 3.0 tier; same surface, faster turnaround at a higher rate",
    "happywan": "HappyWan — first and/or last frame, or up to 50 image / 10 video / 10 audio refs; native audio, 2–45s or a length the model picks, 480p/720p/1080p",
    "happywan-prime": "HappyWan Prime — the higher HappyWan tier; the same inputs and 2–45s range at a higher per-second rate, up to 4K (HDR and the UHD / DCI frames at 4K)",
    "vidu-q4": "Vidu Q4 — start frame or up to 15 reference images + 3 MP3 audio refs, native audio, 3–16s, 540p–4K (image required)",
    "magi-2": "Sand AI MAGI-2 — 1080p picture and sound in one pass (quoted dialogue is spoken), 4–30s; text, or up to 10 image / 5 video / 5 audio refs",
    "muse-video-2": "Meta Muse Video 2.0 — 720p picture and sound in one pass, 4–30s or a length the model picks; text, or up to 20 image / 5 video / 5 audio refs named @Image1 / @Video1 / @Audio1",
    "kling-4": "Kling 4.0 — text, or up to 10 reference images / 5 videos / 7 characters / 3 voices; native audio, 3–30s, 720p/1080p",
    "kling-4-keyframes": "Kling 4.0 Keyframes — start frame, up to 8 in-between frames and an end frame; native audio, 3–30s, 720p/1080p",
    "kling-4-5-preview": "Kling 4.5 Preview, 3–45s, 480p/1080p, sound, text, first and optional last frame, or up to 9 reference images",
    "kling-4-flash": "Kling 4.0 Flash — text, or up to 10 reference images / 5 videos / 7 characters (a voice clip per character); native audio, 3–20s, 720p",
    "grok-imagine-video-1.5": "Grok Imagine 1.5 — image-to-video only; exact start and end frame (the same image loops), up to 4 in-between frames; requires an input image",
    "pixverse-v7": "PixVerse V7 — text, first frame or Fusion with @image1, @video1 and @audio1 references, 3–60s, 480p–2K",
    "pixverse-v6-max": "PixVerse V6 Max — cinematic text-to-video, 8 aspect ratios incl. 21:9, optional native audio, 1–15s, 360p–1080p",
  },
  "image-to-video": {
    "minimax": "Versatile animation from still images",
    "veo3_lite": "Cheapest VEO tier, 4/6/8s + audio + first/last-frame",
    "kling": "Precise motion from stills, camera control",
    "kling-turbo": "Faster Kling animation",
    "kling-3.0": "Latest Kling with advanced motion",
    "kling-master": "Highest quality Kling",
    "seedance-2": "Seedance 2.0 — start/end frame + multimodal refs, native audio, 4-15s",
    "seedance-2-fast": "Seedance 2.0 Fast — same capabilities, cheaper and quicker",
    "seedance-2-mini": "Seedance 2.0 Mini — same capabilities, budget tier, 480p/720p",
    "seedance-2-5": "Seedance 2.5 — start/end frame + wide multimodal refs, native audio, up to 30s, 480p/720p/1080p/4K",
    "seedance-2-5-flash": "Seedance 2.5 Flash — the fast tier of 2.5: start/end frame + multimodal refs, native audio, up to 30s, 480p/720p",
    "seedance-2-6": "Seedance 2.6 — start/end frame + wide multimodal refs, native audio, 4-30s, 720p/1080p/4K",
    "seedance-2-6-flash": "Seedance 2.6 Flash — the fast tier of 2.6: start/end frame + multimodal refs, native audio, 4-30s, 720p/1080p",
    "minimax-h3": "MiniMax H3 — first/last frame + multimodal refs, always-on audio, 2K or 768P, 4-15s",
    "hailuo-2.3-pro": "Premium Hailuo animation",
    "hailuo-2.3": "Standard Hailuo animation",
    "hailuo-standard": "Cost-effective animation",
    "wan-i2v": "Versatile image-to-video",
    "wan-turbo": "Fast image animation",
    "bytedance-lite": "Fast, lightweight",
    "bytedance-pro": "Higher quality ByteDance",
    "bytedance-pro-fast": "Fast premium ByteDance",
    "grok-i2v": "General purpose animation",
    "runway-kie": "Cinematic image animation",
    "wan-2.7-i2v":    "Wan 2.7 I2V — 2–15s, 720p/1080p, start+end frame",
    "happyhorse-i2v":  "HappyHorse 1.1 I2V — 3–15s, 720p/1080p",
    "happyhorse-ref2v": "HappyHorse 1.1 Ref2V — multi-ref image to video (1–9 refs), 3–15s",
    "ltx-2.5-fast": "Lightricks LTX 2.5 Fast — the image is the first frame and sets the shape; sound in the same pass, 6–20s at 720p/1080p, 6–10s at 1440p or 48/50 fps",
    "ltx-2.5-pro":  "Lightricks LTX 2.5 Pro — the image is the first frame and sets the shape; finer detail, sound in the same pass, 6–10s, 720p/1080p",
    "ltx-2.3-pro":  "Lightricks LTX 2.3 Pro — start/end frame i2v + audio→video, 6–10s, up to 4K",
    "ltx-2.3-fast": "Lightricks LTX 2.3 Fast — start/end frame i2v, 6–20s, up to 4K",
    "gemini-omni-video": "Google Gemini Omni — multimodal video with native audio, 4–10s, up to 4K.",
    "gemini-omni-flash": "Google Gemini Omni Flash — faster Omni tier; multimodal video with native audio, 4–10s, up to 4K.",
    "gemini-omni-flash-1-2": "Google Gemini Omni Flash 1.2 — video with native audio, 3–15s, 360p to 4K; text, up to 6 reference images, exact first and last frames, or a video edit.",
    "wan-3": "Wan 3.0 — multimodal refs (10 images / 5 videos / 5 audio) or first+last frame, native audio, 2–30s, 480p/720p/1080p",
    "wan-3-prime": "Wan 3.0 Prime — high-speed Wan 3.0 tier; same surface, faster turnaround at a higher rate",
    "happywan": "HappyWan — first and/or last frame, or up to 50 image / 10 video / 10 audio refs; native audio, 2–45s or a length the model picks, 480p/720p/1080p",
    "happywan-prime": "HappyWan Prime — the higher HappyWan tier; the same inputs and 2–45s range at a higher per-second rate, up to 4K (HDR and the UHD / DCI frames at 4K)",
    "vidu-q4": "Vidu Q4 — animate a start frame, or direct up to 15 reference images + 3 MP3 audio refs; native audio, 3–16s, 540p–4K",
    "magi-2": "Sand AI MAGI-2 — the image guides the clip (not guaranteed to be its exact first frame); 1080p picture and sound in one pass, 4–30s",
    "muse-video-2": "Meta Muse Video 2.0 — the image guides the clip (not guaranteed to be its exact first frame); 720p picture and sound in one pass, 4–30s or a length the model picks",
    "kling-4": "Kling 4.0 — a start frame joins up to 10 reference images, 5 videos, 7 characters and 3 voices; native audio, 3–30s, 720p/1080p",
    "kling-4-keyframes": "Kling 4.0 Keyframes — start frame, up to 8 in-between frames and an end frame; native audio, 3–30s, 720p/1080p",
    "kling-4-5-preview": "Kling 4.5 Preview, 3–45s, 480p/1080p, sound, text, first and optional last frame, or up to 9 reference images",
    "kling-4-flash": "Kling 4.0 Flash — a start frame alone is the exact opening frame; beside up to 10 reference images, 5 videos and 7 characters it joins them; native audio, 3–20s, 720p",
    "grok-imagine-video-1.5": "Grok Imagine 1.5 — stylized animation, 1–15s, 480p/720p/1080p, start + up to 4 in-between + end frames (image required)",
    "pixverse-v7": "PixVerse V7 — text, first frame or Fusion with @image1, @video1 and @audio1 references, 3–60s, 480p–2K",
    "pixverse-v6-max": "PixVerse V6 Max — the image is the exact first frame and sets the shape; optional native audio, 1–15s, 360p–1080p",
  },
  "video-to-video": {
    "wan": "New clip featuring the subject of the input video, in the scene the prompt describes — not a restyle or edit of the clip",
    "luma-modify": "Video modification preserving structure",
    "runway-aleph": "Advanced video transformation",
    "happyhorse-edit": "HappyHorse video-to-video editing",
    "happywan": "HappyWan Edit — edits one 2–45s clip by instruction, keeps its shape at a length the model picks; image and audio refs may join; 480p/720p/1080p",
    "happywan-prime": "HappyWan Prime Edit — the higher HappyWan tier, the same edit at a higher per-second rate",
  },
  "motion-transfer": {
    "kling": "Motion transfer with camera control",
    "kling-3.0": "Advanced motion transfer",
    "wan-animate-move": "Movement-based motion transfer",
    "wan-animate-replace": "Subject replacement with motion preservation",
  },
  "extend-video": {
    "veo-extend": "Extend VEO-generated videos",
    "runway-extend": "Extend Runway-generated videos",
    "seedance-2-5-extend": "Extend ANY video by URL — seamless trim-stitched continuation with audio, 4–30s added (Seedance 2.5)",
    "seedance-2-5-flash-extend": "Extend ANY video by URL — faster, lower-cost continuation with audio, 4–30s added at 480p/720p (Seedance 2.5 Flash)",
    "seedance-2-6-flash-extend": "Extend ANY video by URL — continuation with audio, 4–30s added at 720p/1080p (Seedance 2.6 Flash)",
    "seedance-2-0-extend": "Extend ANY video by URL — seamless trim-stitched continuation with audio, 4–15s added (Seedance 2.0)",
    "kling-4-extend": "Extend ANY video by URL — seamless trim-stitched continuation with audio, 3–30s added (Kling 4)",
    "gemini-omni-flash-1-2-extend": "Extend a 16:9 or 9:16 video by URL — continuation with sound, 3–10s added at 360p–4K, joined onto the original clip (Gemini Omni Flash 1.2)",
    "happywan-extend": "Extend ANY video by URL — seamless continuation of its last 10s, sound on unless turned off, 2–45s added at 480p/720p/1080p (HappyWan)",
    "happywan-prime-extend": "Extend ANY video by URL — the higher HappyWan tier, the same 2–45s continuation at 480p/720p/1080p, or 4K on a 4K source (HappyWan Prime)",
    "muse-video-2-extend": "Extend ANY video by URL — continuation of its last 10s with sound, 4–30s added at 720p, joined onto the original clip; a new subject or place in the prompt can start a new shot (Muse Video 2.0)",
    "pixverse-v6-extend": "Extend ANY video by URL — native continuation with optional sound, 1–15s added at 360p–1080p, joined onto the original clip (PixVerse V6)",
    "grok-extend": "Extend a Grok Imagine video made here (by its task id) — native continuation with sound, 6 or 10s added at the video's own resolution (Grok)",
  },
  "speech-to-video": {
    "wan-speech": "Wan 2.2 speech-driven video generation",
  },
  "ai-avatar": {
    "heygen": "HeyGen — industry-standard AI avatars; Avatar IV for established quality, Avatar V for premium fidelity",
  },
  "cinematic-avatar": {
    "heygen": "HeyGen Cinematic Avatar — prompt-driven generative clip (Seedance pipeline) from 1-3 avatar looks",
  },
  "generate-music": {
    "minimax": "General music generation, multiple genres",
  },
  "suno-generate": {
    // Current generation first (new music nodes use V6.1), then the earlier ones — all
    // offered in the picker; mirrors SUNO_MODELS order in @nodaro/shared.
    "V6_1": "Clearer vocals and tighter control over song structure.",
    "V6_1_WILD": "More varied arrangements and vocal performances for exploring a song idea.",
    "V6": "Greater musical expression, more natural vocals, richer details",
    "V6_WILD": "Bolder, more distinctive, less predictable results for exploration",
    "V6_MINI": "Lightweight and fast — quality/speed balance",
    "V5_5": "Custom-model tuning with strong vocal quality",
    "V5": "Superior musical expression, faster generation",
    "V4_5PLUS": "Enhanced V4.5 with better production",
    "V4_5ALL": "Full-featured V4.5",
    "V4_5": "Improved quality and coherence",
    "V4": "Standard Suno generation",
  },
  "text-to-audio": {
    "elevenlabs-sfx": "High quality sound effects and ambient audio",
  },
  "text-prompt": {},
}

/** Reference image role options (for multi-select) */
export const REFERENCE_IMAGE_ROLES: readonly WizardOption[] = [
  { value: "character", label: "Character reference", description: "Preserve identity, face, clothing exactly" },
  { value: "style-mood", label: "Style / mood reference", description: "Apply lighting, color palette, atmosphere only" },
  { value: "composition", label: "Composition reference", description: "Follow layout and framing" },
  { value: "scene-background", label: "Scene / background reference", description: "Use as environment, ignore subjects" },
  { value: "texture-material", label: "Texture / material reference", description: "Apply surface details and textures" },
]

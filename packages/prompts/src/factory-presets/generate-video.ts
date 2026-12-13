import type { FactoryPreset } from "./types.js"

// ── UGC & Creator: shared sentences, kept word for word ─────────────────
const UGC_TAIL = "Keep it subtitle-free, do not generate a watermark."
const UGC_PAUSE = "A short natural pause before the first word and after the last."
const ugcSpeech = (line: string): string =>
  `The person says, in a natural American accent, lively and conversational, quicker on connecting words and slower on numbers: "{line || ${line}}"`
/** Seedance 2.5, vertical, 8 s, 720p with audio — pinned, so every surface renders and bills the same clip. */
const UGC_VIDEO = { provider: "seedance-2-5", aspectRatio: "9:16", duration: 8, resolution: "720p", generateAudio: true } as const
/** The same clip at 5 s, for a one-line answer or a quick reaction that 8 s would leave mostly silent. */
const UGC_SHORT_VIDEO = { ...UGC_VIDEO, duration: 5 } as const
const ugcPrompt = (...parts: string[]): string => [...parts, UGC_TAIL].join(" ")
const TALKING_AT_HOME =
  "{image:1:person} talks straight to the viewer at eye level at home, face and shoulders close, the framing a little crooked, deep focus, plain colour, a faint natural sway;"

export const GENERATE_VIDEO_PRESETS: readonly FactoryPreset[] = [
  // ── Camera Moves (composable cinematography fragments) ───────────────────
  {
    id: "generate-video/slow-push-in",
    name: "Slow Push-In",
    description: "Gradual dolly toward the subject.",
    group: "Camera Moves",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "slow cinematic push-in toward {subject || a lone figure at a rain-streaked window}, gradual forward dolly on a smooth gimbal, shallow depth of field with soft bokeh, motivated low-key lighting, deliberate and steady pacing with subtle parallax, filmic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, speed changes, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/dolly-out",
    name: "Dolly Out (reveal)",
    description: "Pull back to reveal the scene.",
    group: "Camera Moves",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "smooth dolly-out pulling back from {subject || a lone figure standing in an empty hall}, gradually revealing the surrounding {environment || a vast cathedral interior at dusk}, wide reveal on a steadicam, expanding sense of scale and depth, soft volumetric light, deliberate and graceful pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/orbit-360",
    name: "360° Orbit",
    description: "Camera circles the subject.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "camera orbits a full 360 degrees around {subject || a hero standing on a rooftop at sunset}, smooth circular tracking on a gimbal, medium shot with shallow depth of field, dynamic parallax as the background sweeps past, golden-hour rim light, continuous and even orbital pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, duplicate subject, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/arc-shot",
    name: "Arc Shot",
    description: "Sweeping lateral arc.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "sweeping arc shot gliding laterally around {subject || a vintage sports car on a coastal road}, smooth curved dolly on a steadicam, medium-wide shot with subtle depth, layered parallax between foreground and background, warm directional light, fluid and continuous pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/crane-up",
    name: "Crane Up",
    description: "Rise up and over to reveal scale.",
    group: "Camera Moves",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "cinematic crane shot rising up and over {subject || a lone traveler on a desert dune}, craning into a high wide angle to reveal the larger {scene || an endless dune sea at golden hour}, smooth vertical boom on a crane, dramatic sense of scale, warm low-angle sun, slow and majestic pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/tracking-follow",
    name: "Tracking Follow",
    description: "Follow the subject from behind.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "tracking shot following {subject || a runner sprinting down a forest trail} from behind, steady gimbal glide matching their pace, medium shot with the background streaming past, immersive sense of momentum, dappled natural light, energetic but smooth pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/slow-pan",
    name: "Slow Pan",
    description: "Horizontal sweep across the scene.",
    group: "Camera Moves",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "slow cinematic pan across {scene || a misty mountain valley at dawn}, smooth horizontal sweep on a locked tripod head, wide establishing shot, gradually revealing layered detail across the frame, soft atmospheric light, unhurried and graceful pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/tilt-reveal",
    name: "Tilt-Up Reveal",
    description: "Vertical reveal from base to top.",
    group: "Camera Moves",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "vertical tilt-up reveal of {subject || a towering skyscraper of glass and steel}, camera tilts smoothly from base to top on a locked head, low-angle wide shot, dramatic sense of scale and height, crisp directional daylight, slow and deliberate pacing, cinematic motion",
      negativePrompt: "jitter, camera shake, warping, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/whip-pan",
    name: "Whip Pan",
    description: "Fast energetic transition.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "fast whip pan snapping across to reveal {subject || a dancer mid-pose in a neon studio}, rapid horizontal swish with directional motion blur, medium shot that lands and settles, punchy energetic transition, bold neon practical light, quick whip-then-hold pacing, cinematic motion",
      negativePrompt: "warping, morphing, stutter, ghosting, distorted features, extra limbs, duplicate subject, low quality, blurry mush, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/dolly-zoom",
    name: "Dolly Zoom (Vertigo)",
    description: "Background warps, subject fixed.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "dolly zoom Vertigo effect on {subject || a man frozen at the end of a long corridor}, camera dollies back while zooming in so the background stretches and the subject stays the same size, medium shot locked on the subject, unsettling spatial distortion, moody low-key light, slow building dread, cinematic motion",
      negativePrompt: "wrong vertigo direction, reversed perspective, subject changing size, subject drift, jitter, camera shake, morphing, stutter, distorted features, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Shot Types & Angles ──────────────────────────────────────────────────
  {
    id: "generate-video/establishing-wide",
    name: "Establishing Wide",
    description: "Vast opening shot with scale.",
    group: "Shot Types & Angles",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "sweeping establishing wide shot of {location || a snow-capped mountain range at sunrise}, slow gentle camera drift on a locked tripod, ultra-wide framing with deep focus, vast cinematic sense of place and scale, soft golden-hour light raking across the landscape, unhurried and majestic pacing with subtle atmospheric movement, filmic motion",
      negativePrompt: "warping, morphing, flickering, jitter, camera shake, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/medium-shot",
    name: "Medium Shot",
    description: "Balanced waist-up framing.",
    group: "Shot Types & Angles",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "medium shot of {subject || a person in conversation in a sunlit cafe}, locked steady framing on a tripod with a faint breathing handheld feel, waist-up composition with a natural 50mm look and gentle depth of field, soft motivated daylight, relaxed natural movement and subtle gestures at an even, lifelike pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/close-up",
    name: "Close-Up",
    description: "Intimate, shallow focus.",
    group: "Shot Types & Angles",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "intimate close-up of {subject || a face lit by warm window light}, slow micro push-in on a smooth gimbal, tight framing with a long lens and very shallow depth of field and creamy bokeh, soft motivated key light, delicate emotional micro-expressions and breathing at a slow, tender pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, deformed face, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/macro-detail",
    name: "Macro Detail",
    description: "Extreme close-up reveal.",
    group: "Shot Types & Angles",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "extreme macro shot of {subject || a dewdrop trembling on a leaf}, slow creeping slider move on a macro rail, ultra-close framing with a true macro lens and razor-thin depth of field, soft diffused light catching fine texture, mesmerizing slow reveal of tactile micro-detail at a hypnotic, deliberate pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, focus hunting, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/low-angle-hero",
    name: "Low-Angle Hero",
    description: "Looking up — powerful, imposing.",
    group: "Shot Types & Angles",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "dramatic low-angle hero shot of {subject || a confident figure against a stormy sky}, camera looking steeply up with a slow rising push on a steadicam, wide angle that exaggerates height and stature, powerful and imposing framing, bold backlit rim light against dark clouds, commanding presence with slow, weighty motion, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/overhead-topdown",
    name: "Overhead Top-Down",
    description: "Bird's-eye with slow rotation.",
    group: "Shot Types & Angles",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "overhead top-down shot of {scene || a beautifully plated meal on a wooden table}, perfectly flat bird's-eye perspective with a slow even rotation on an overhead rig, wide framing with deep focus across the surface, soft directional light defining shape and texture, graceful continuous turning motion at a calm, steady pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, wobble, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/fpv-drone",
    name: "FPV Drone Flythrough",
    description: "Immersive first-person flight.",
    group: "Shot Types & Angles",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "fast FPV drone flythrough of {location || a narrow canyon carved by a rushing river}, aggressive first-person racing-drone flight diving and banking through the space, ultra-wide action-cam lens with deep focus, immersive sense of speed and momentum, bright natural daylight streaking past, exhilarating fast yet fluid pacing, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, motion sickness wobble, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Cinematic & Specialty ────────────────────────────────────────────────
  {
    id: "generate-video/handheld-doc",
    name: "Handheld Documentary",
    description: "Raw, realistic camera shake.",
    group: "Cinematic & Specialty",
    data: {
      provider: "wan-2.7-t2v",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "handheld documentary shot of {subject || a street vendor at work in a busy market}, organic handheld energy with natural micro-shake and subtle reframing, loose medium shot on a documentary lens, realistic and raw available light, candid spontaneous movement at a lively, observational pace, gritty cinema-verite motion",
      negativePrompt: "warping, morphing, flickering, violent jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/slow-motion",
    name: "Slow Motion",
    description: "High-frame-rate dramatic movement.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "epic high-speed slow-motion shot of {subject || a sprinter exploding off the blocks}, smooth gliding gimbal move tracking the action, medium shot with shallow depth of field, silky high-frame-rate slow motion rendering every detail, dramatic motivated light, fluid weighty movement stretched into graceful slow-mo, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, choppy frames, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/timelapse",
    name: "Timelapse",
    description: "Fast passage of time.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "timelapse of {scene || a city skyline from day into night}, locked tripod with a slow subtle creep, wide deep-focus framing, fast-moving clouds streaking overhead and light shifting across the scene, dramatic changing sky, accelerated dynamic passage of time at a smooth, steady cadence, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, strobing, flicker, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/hyperlapse",
    name: "Hyperlapse",
    description: "Moving timelapse through space.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "hyperlapse traveling through {location || a neon-lit city street at night}, stabilized moving timelapse gliding forward with the world rushing past, wide deep-focus framing, motion locked to a vanishing point for a dynamic perspective shift, vivid practical light streaking by, fast yet smooth accelerated pacing, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, strobing, flicker, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/bullet-time",
    name: "Bullet Time",
    description: "Frozen moment, camera rotates.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "bullet-time effect around {subject || a person leaping in mid-air}, the moment frozen in time while the camera sweeps in a smooth arc on a circular rig, medium shot with shallow depth of field, action suspended motionless in mid-air, dramatic rim light catching the frozen pose, only the camera moves at a continuous, gliding orbital pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, subject moving during freeze, distorted anatomy, extra limbs, duplicate subject, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/rack-focus",
    name: "Rack Focus",
    description: "Shift focus between planes.",
    group: "Cinematic & Specialty",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "rack focus pulling from a foreground {subject || a hand resting on a windowsill} to a background {target || a figure approaching in the distance}, locked tripod with a deliberate focus pull between planes, medium shot on a long lens with very shallow depth of field, soft motivated light, cinematic depth as attention shifts at a slow, intentional pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, focus hunting, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Social & Reels (9:16) ────────────────────────────────────────────────
  {
    id: "generate-video/vertical-hero",
    name: "Vertical Hero",
    description: "Punchy 9:16 hero clip.",
    group: "Social & Reels",
    data: {
      provider: "veo3_lite",
      aspectRatio: "9:16",
      duration: 8,
      prompt: "cinematic vertical hero shot of {subject || a confident athlete poised against a bold backdrop}, snappy push-in on a smooth gimbal, tight vertical medium framing with a punchy wide-aperture look and shallow depth of field, bold high-contrast lighting with a glowing rim, dynamic and energetic movement at a punchy, scroll-stopping pace built for social reels, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },
  {
    id: "generate-video/talking-head",
    name: "Talking Head",
    description: "Vertical creator-to-camera.",
    group: "Social & Reels",
    data: {
      provider: "veo3_lite",
      aspectRatio: "9:16",
      duration: 8,
      prompt: "vertical talking-head shot of {subject || a friendly creator addressing the camera} speaking directly to the lens with steady eye contact, locked steady framing with a faint breathing handheld feel, vertical waist-up composition with a flattering 50mm look and gently blurred clean background, soft motivated key light on the face, natural expressive gestures and lifelike micro-expressions at an even, conversational pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, deformed face, wandering eyes, extra limbs, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },
  {
    id: "generate-video/product-reveal-vertical",
    name: "Product Reveal (vertical)",
    description: "9:16 product show-off.",
    group: "Social & Reels",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "vertical product reveal of {product || a sleek matte-black smartwatch}, dynamic snap-rotation and a satisfying hero pop on a smooth turntable move, tight vertical close-up framing with crisp focus and shallow depth of field, bright punchy studio lighting with a clean glowing highlight, eye-catching energetic motion at a quick, scroll-stopping social pace, the product staying perfectly crisp and intact, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },
  {
    id: "generate-video/trend-quickcut",
    name: "Trend Quick-Cut",
    description: "Energetic vertical clip.",
    group: "Social & Reels",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "high-energy vertical clip of {subject || a dancer mid-move in a neon-lit room}, snappy quick-cut energy with fast whip moves and punchy reframes, tight vertical framing with a dynamic wide look and shallow depth of field, vibrant bold practical lighting, fast trendy movement at a rapid, beat-driven social pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, ghosting, distorted anatomy, extra limbs, low quality, blurry mush, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },
  {
    id: "generate-video/pov-vertical",
    name: "POV Walk (vertical)",
    description: "Immersive first-person reel.",
    group: "Social & Reels",
    data: {
      provider: "kling-3.0",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "immersive first-person POV walking through {location || a sunlit city street market}, the camera bobbing naturally with each step as the world moves toward the viewer, vertical wide action-cam framing with deep focus, bright natural daylight, energetic yet smooth handheld momentum at a brisk, immersive walking pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, violent shake, stutter, motion sickness wobble, distorted anatomy, extra limbs, visible body or hands, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },

  // ── Product & Ads ────────────────────────────────────────────────────────
  {
    id: "generate-video/product-hero",
    name: "Product Hero",
    description: "Filmic handheld ad close-up.",
    group: "Product & Ads",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "premium product hero shot of {product || a matte-black smartwatch} resting on {surface || a polished dark stone slab}, slow handheld micro push-in with a gentle organic drift, tight close-up on a macro lens with shallow depth of field and creamy bokeh, soft window key light with a warm hero glow catching the edges, subtle elegant motion at a slow, luxurious advertising pace, the product staying perfectly crisp and undistorted, soft filmic grade, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/product-spin",
    name: "Product 360 Spin",
    description: "Clean rotating studio loop.",
    group: "Product & Ads",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "1:1",
      duration: 5,
      prompt: "{product || a sleek glass perfume bottle} rotating a smooth full turn on a clean studio turntable, locked centered framing with crisp focus and a softly blurred seamless backdrop, even diffused studio lighting with a clean glowing highlight, continuous silky turntable motion at a steady, even spin that loops seamlessly with no visible seam, the product staying perfectly crisp and undistorted, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, visible seam, jump cut, warping, morphing, flickering, jitter, stutter, wobble, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/liquid-splash",
    name: "Liquid Splash",
    description: "Slow-mo commercial splash.",
    group: "Product & Ads",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "dramatic slow-motion liquid splash erupting around {product || a frosted beverage can}, smooth locked-off framing on a macro lens with shallow depth of field, crisp studio lighting catching every droplet, dynamic crowns and ribbons of liquid suspended in silky high-frame-rate slow motion at a graceful, weighty pace, premium commercial look with the product staying perfectly crisp and undistorted, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, warping, morphing, flickering, jitter, stutter, choppy frames, smeared droplets, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/unboxing",
    name: "Unboxing",
    description: "Cinematic reveal of the package.",
    group: "Product & Ads",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "cinematic unboxing of {product || a premium pair of wireless headphones}, hands lifting the lid and easing the product from its packaging, slow handheld push-in on a smooth gimbal, tight close-up on a 50mm lens with shallow depth of field, soft warm window light with a gentle hero glow, deliberate motion building a sense of anticipation at a slow, premium reveal pace, the product staying perfectly crisp and undistorted, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, warping, morphing, flickering, jitter, stutter, distorted anatomy, deformed hands, extra fingers, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/lifestyle-ad",
    name: "Lifestyle Ad",
    description: "Aspirational product-in-use.",
    group: "Product & Ads",
    data: {
      provider: "veo3_lite",
      aspectRatio: "9:16",
      duration: 8,
      prompt: "vertical lifestyle ad clip of {subject || a smiling young woman} naturally using {product || a sleek stainless-steel water bottle} in {setting || a bright sunlit kitchen}, gentle handheld follow on a smooth gimbal, vertical medium framing with a warm wide-aperture look and shallow depth of field, soft natural window light, relaxed authentic movement at an easy, aspirational pace, the product staying perfectly crisp and undistorted, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, warping, morphing, flickering, jitter, stutter, distorted anatomy, deformed hands, extra limbs, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },

  // ── Motion Graphics & Logo ───────────────────────────────────────────────
  {
    id: "generate-video/logo-sting",
    name: "Logo Sting",
    description: "Short punchy brand reveal.",
    group: "Motion Graphics & Logo",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "premium animated logo sting for {BRAND || a modern minimalist brand}, the crisp logo mark assembling and animating in cleanly with sweeping light streaks and a polished glint, centered hero composition on a solid background with subtle depth, sleek motivated studio light, short and punchy with a confident snap-into-place reveal, the logo staying crisp, legible and correctly proportioned, premium motion-graphics polish, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, misspelled text, garbled letters, jumbled type, distorted logo, deformed mark, extra elements",
    },
  },
  {
    id: "generate-video/title-reveal",
    name: "Title Reveal",
    description: "Cinematic text reveal.",
    group: "Motion Graphics & Logo",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "cinematic title reveal of the text '{TITLE}', the letters resolving into focus with a dynamic animated title build, slow push-in on a smooth virtual camera, centered hero framing with shallow depth and soft bokeh, dramatic motivated key light with drifting particles and atmospheric haze, deliberate and majestic pacing that settles into a clean hold, the title staying legible, correctly-spelled and crisp with sharp typography, premium motion-graphics polish, cinematic motion",
      negativePrompt: "misspelled text, garbled letters, jumbled type, gibberish characters, warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, distorted text, deformed letters",
    },
  },
  {
    id: "generate-video/particle-bg",
    name: "Particle Background",
    description: "Abstract drifting overlay.",
    group: "Motion Graphics & Logo",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "abstract flowing particle background in a {color || deep indigo and teal} gradient, soft glowing motes and fine bokeh particles drifting gently across the frame, full-frame ambient field with layered depth and a soft falloff, dreamy diffused light with a gentle glow, slow hypnotic drifting motion at a calm, even pace, seamless loop with no visible seam, ideal for overlays and backgrounds, premium motion-graphics polish, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, text, harsh strobing, banding",
    },
  },
  {
    id: "generate-video/loop-background",
    name: "Loop Background",
    description: "Seamless looping motion bg.",
    group: "Motion Graphics & Logo",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "seamless looping abstract background of smooth flowing {color || violet and magenta} gradient waves, soft liquid ribbons undulating gently across the full frame with layered depth, dreamy diffused light with a subtle inner glow, slow hypnotic motion that drifts and returns smoothly to the start, seamless loop with no visible seam, ideal as a motion backdrop, premium motion-graphics polish, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, text, harsh strobing, banding",
    },
  },

  // ── B-Roll & Nature ──────────────────────────────────────────────────────
  {
    id: "generate-video/clouds-timelapse",
    name: "Clouds Timelapse",
    description: "Dramatic rolling sky.",
    group: "B-Roll & Nature",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "dramatic timelapse of billowing clouds rolling and churning over {landscape || a rugged mountain ridgeline}, locked tripod with a slow subtle creep, wide deep-focus establishing framing, towering cloud banks streaking across a vast dynamic sky as golden light rakes the terrain, accelerated yet smooth passage of time at a steady cadence, serene cinematic b-roll, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, strobing, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/water-slowmo",
    name: "Water Slow-Mo",
    description: "Glistening water in slow motion.",
    group: "B-Roll & Nature",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "slow-motion close-up of {water || a clear mountain stream cascading over rocks}, smooth locked-off framing on a macro lens with shallow depth of field, glistening droplets and silvery ribbons of water suspended in silky high-frame-rate slow motion, soft natural light catching every bead, serene and mesmerizing flow at a graceful, weighty pace, serene cinematic b-roll, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, choppy frames, smeared droplets, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/forest-drift",
    name: "Forest Drift",
    description: "Peaceful sunlit drift.",
    group: "B-Roll & Nature",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "gentle forward drift through a lush sunlit forest, slow steadicam glide weaving between mossy trunks, wide framing with soft depth and natural bokeh, golden light rays streaming through the canopy in drifting volumetric beams with floating dust motes, calm and unhurried movement at a peaceful, meditative pace, serene cinematic b-roll, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, camera shake, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/aerial-landscape",
    name: "Aerial Landscape",
    description: "Sweeping drone vista.",
    group: "B-Roll & Nature",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "sweeping aerial drone shot soaring over {landscape || a snow-capped mountain range at sunrise}, smooth high-altitude glide on a stabilized gimbal, ultra-wide framing with deep focus and layered atmospheric haze, vast cinematic vista with a powerful sense of scale, warm golden-hour light raking across the terrain, graceful and majestic forward motion at an unhurried pace, serene cinematic b-roll, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, camera shake, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/ocean-loop",
    name: "Ocean Loop",
    description: "Calm seamless waves.",
    group: "B-Roll & Nature",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "calm ocean waves rolling gently toward a quiet shore, locked-off wide framing with deep focus across the water, soft natural light glinting off the swell with gentle foam and ripples, slow soothing rhythmic motion at a serene, even pace that returns smoothly to the start, seamless loop with no visible seam, serene ambient cinematic b-roll, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Animation & Style ────────────────────────────────────────────────────
  {
    id: "generate-video/anime-motion",
    name: "Anime Motion",
    description: "Cel-shaded animated scene.",
    group: "Animation & Style",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "2D anime cel-animation scene of {subject || a determined young hero on a windswept rooftop}, hand-drawn anime style with bold cel-shading, clean ink linework and flat vibrant color, smooth dynamic anime motion with expressive action and speed lines, medium shot with a gentle camera push and subtle parallax, dramatic anime lighting with crisp highlights and saturated skies, lively energetic pacing true to the animated look",
      negativePrompt: "photorealistic, live-action, 3D render, off-model, inconsistent style, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/cartoon-3d",
    name: "3D Cartoon",
    description: "Playful animated-film motion.",
    group: "Animation & Style",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "polished 3D-cartoon animated scene of {subject || a cheerful round-faced character on a colorful adventure}, glossy Pixar-style rendering with soft subsurface skin, big expressive eyes and squash-and-stretch appeal, smooth bouncy character animation with playful exaggerated motion, medium shot with a gentle dynamic camera move, warm cinematic 3D lighting with soft shadows and a bright color palette, lively upbeat pacing true to a feature-animation look",
      negativePrompt: "photorealistic, live-action, 2D flat, off-model, inconsistent style, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/claymation-move",
    name: "Claymation",
    description: "Tactile stop-motion feel.",
    group: "Animation & Style",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "claymation stop-motion animation of {subject || a quirky little clay character in a handmade diorama}, sculpted modeling-clay with visible fingerprints, seams and tactile matte texture, charming handcrafted stop-motion movement with a slightly stepped frame-by-frame cadence, medium shot with a gentle deliberate camera move, warm soft studio lighting on a miniature set, cozy whimsical pacing true to a tactile stop-motion look",
      negativePrompt: "photorealistic, live-action, smooth CG, off-model, inconsistent style, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/watercolor-motion",
    name: "Living Watercolor",
    description: "Flowing painterly motion.",
    group: "Animation & Style",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "living watercolor painting of {scene || a misty riverside village in spring}, flowing hand-painted watercolor style with visible paper texture and soft feathered edges, pigments blooming and bleeding gently as wet washes drift and diffuse, slow graceful camera drift across the artwork, luminous translucent layers with soft natural light, calm dreamlike pacing true to a flowing watercolor look",
      negativePrompt: "photorealistic, live-action, 3D render, hard digital edges, off-model, inconsistent style, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Looping & Backgrounds ────────────────────────────────────────────────
  {
    id: "generate-video/subtle-motion",
    name: "Subtle Motion",
    description: "Gentle, natural movement (great for animating a still).",
    group: "Looping & Backgrounds",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "subtle natural ambient motion bringing a still image to life, gentle slow camera drift on a smooth gimbal with delicate parallax, soft micro-movement in the scene that stays understated and lifelike, soft motivated light, calm unhurried pacing, seamless loop with no visible seam, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, flicker, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/living-wallpaper",
    name: "Living Wallpaper",
    description: "Ambient looping scene.",
    group: "Looping & Backgrounds",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "living wallpaper of {scene || a tranquil moonlit lake beneath drifting clouds}, soft ambient motion gently animating the scene with delicate parallax and layered depth, slow hypnotic camera drift, dreamy diffused light with a calm glow, soothing meditative pacing that returns smoothly to the start, seamless loop with no visible seam, ideal as an ambient motion backdrop, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, flicker, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/parallax",
    name: "Parallax (2.5D)",
    description: "Depth move over a still.",
    group: "Looping & Backgrounds",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "2.5D parallax camera move over {scene || a foggy forest valley at dawn}, foreground, midground and background separated into layered planes that slide at different speeds for true depth, smooth slow dolly on a virtual gimbal bringing the still image to life, soft atmospheric light with gentle haze between the layers, calm deliberate pacing, seamless loop with no visible seam, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, flicker, flat single plane, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/cinemagraph",
    name: "Cinemagraph",
    description: "Mostly still, one moving element.",
    group: "Looping & Backgrounds",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "cinemagraph of {scene || a quiet cafe table by a rainy window}, the entire frame held perfectly still and frozen except for one single element in gentle, subtle motion ({moving element || rain trickling down the glass}), locked-off framing with no camera movement, soft natural light, hypnotic minimal motion at a calm, even pace, seamless loop with no visible seam, cinematic",
      negativePrompt: "visible seam, jump cut, pop, flicker, whole scene moving, multiple moving elements, camera movement, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/fire-smoke-loop",
    name: "Fire & Smoke FX",
    description: "Looping embers and smoke.",
    group: "Looping & Backgrounds",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "looping fire and smoke FX over a deep black background, glowing embers drifting upward and slow rolling volumetric smoke curling through the frame, locked-off framing with fine particle detail and soft depth, warm fiery glow against the darkness, hypnotic slow drifting motion at a steady pace that returns smoothly to the start, seamless loop with no visible seam, ideal as an FX overlay, cinematic motion",
      negativePrompt: "visible seam, jump cut, pop, flicker, warping, morphing, flickering, jitter, stutter, harsh strobing, low quality, blurry, artifacts, watermark, text",
    },
  },
  // additional Camera Moves / Cinematic / Social / Product / Motion-graphics / B-roll
  {
    id: "generate-video/crash-zoom",
    name: "Crash Zoom",
    description: "Sudden energetic punch-in.",
    group: "Camera Moves",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "rapid crash zoom punching in toward {subject || a startled face reacting to bad news}, sudden aggressive snap-zoom from wide to tight close-up, directional motion blur on the push, high-impact dramatic emphasis, hard contrasty light, explosive quick-in then hold pacing, cinematic motion",
      negativePrompt: "warping, morphing, stutter, ghosting, distorted features, extra limbs, duplicate subject, low quality, blurry mush, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/slowmo-reveal",
    name: "Slow-Mo Reveal",
    description: "Speed-ramped hero slowdown.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "dramatic hero reveal of {subject || a warrior turning to face the camera}, smooth push-in on a gimbal that speed-ramps from real-time into silky slow motion at the moment of reveal, medium shot with shallow depth of field, bold dramatic rim light, the action stretches into majestic slow-mo at the peak beat, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, abrupt speed jump, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/match-cut",
    name: "Match Cut / Morph",
    description: "Object A morphs into B.",
    group: "Cinematic & Specialty",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "seamless match cut morphing {subject A || a blooming flower} into {subject B || a spinning galaxy}, matched framing and motion so the first subject flows directly into the second, medium shot with shallow depth of field, soft even light through the transition, one continuous fluid transformation at a smooth, hypnotic pace, cinematic motion",
      negativePrompt: "warping, morphing artifacts, flickering, jitter, stutter, abrupt jump cut, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/before-after",
    name: "Before / After Reveal",
    description: "Wipe between two states.",
    group: "Product & Ads",
    data: {
      provider: "kling-3.0",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "before and after reveal of {subject || a freshly renovated living room}, a smooth wipe sweeping across the frame to transition cleanly from the 'before' state to the polished 'after' state, locked steady framing with crisp focus and matched composition on both sides, even flattering lighting, one continuous fluid wipe-reveal at a satisfying, deliberate pace, the subject staying crisp and undistorted through the transition, cinematic motion",
      negativePrompt: "distorted product, melting edges, warped logo, deformed packaging, misaligned wipe, double exposure, ghosting, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/kinetic-typography",
    name: "Kinetic Typography",
    description: "Words animate in with rhythm.",
    group: "Motion Graphics & Logo",
    data: {
      provider: "veo3_lite",
      aspectRatio: "16:9",
      duration: 8,
      prompt: "kinetic typography animation of the words '{TEXT}', the words flying and snapping into place in time with a driving rhythm, words scaling and sliding through layered 3D depth with a virtual camera weaving between them, centered dynamic composition on a clean background with soft shadows, punchy motivated light, energetic beat-synced pacing with confident accents, the words staying legible, correctly-spelled and crisp with sharp typography, premium motion-graphics polish, cinematic motion",
      negativePrompt: "misspelled text, garbled letters, jumbled type, gibberish characters, warping, morphing, flickering, jitter, stutter, low quality, blurry, artifacts, watermark, distorted text, deformed letters",
    },
  },
  {
    id: "generate-video/fashion-walk",
    name: "Fashion Walk",
    description: "Runway stride, fabric in motion.",
    group: "Social & Reels",
    data: {
      provider: "kling-3.0",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "vertical fashion runway walk, {model || a striking high-fashion model in a flowing couture gown} striding confidently toward the camera with a poised runway strut, slow tracking pull-back on a smooth gimbal, vertical full-body framing with an editorial wide-aperture look and shallow depth of field, dramatic editorial lighting with a crisp rim, fabric billowing and rippling in motion at a steady, commanding catwalk pace, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, stutter, distorted anatomy, deformed face, extra limbs, mangled fabric, low quality, blurry, artifacts, watermark, text, letterboxing, horizontal bars",
    },
  },
  {
    id: "generate-video/weather-atmosphere",
    name: "Weather Atmosphere",
    description: "Rain / snow / fog rolling in.",
    group: "B-Roll & Nature",
    data: {
      provider: "runway-kie",
      aspectRatio: "16:9",
      duration: 5,
      prompt: "atmospheric weather rolling into {scene || a quiet forest clearing at dusk}: {weather || e.g. drifting fog, soft rain, or falling snow} sweeping across the frame, slow gentle camera drift on a locked head, wide deep-focus framing, moody motivated light filtering through the atmosphere with rich depth and haze, calm and immersive movement at an unhurried, brooding pace, serene cinematic b-roll, cinematic motion",
      negativePrompt: "warping, morphing, flickering, jitter, camera shake, stutter, strobing, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Viral & Effects (transformation / POV effects — best with an input image) ──
  {
    id: "generate-video/frozen-in-ice",
    name: "Frozen in Ice",
    description: "Subject freezes into solid ice.",
    group: "Viral & Effects",
    data: {
      provider: "veo3_lite",
      aspectRatio: "9:16",
      duration: 8,
      prompt: "{subject || a standing person} slowly freezes into solid ice — frost spreads across the skin, crystals form, then a final shimmer as the figure becomes a glassy ice sculpture; cold blue light, drifting frost, cinematic",
      negativePrompt: "identity change, distorted face, deformed features, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/superhero-transformation",
    name: "Superhero Transformation",
    description: "Ordinary subject → superhero reveal.",
    group: "Viral & Effects",
    data: {
      provider: "kling-3.0",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "{subject || an ordinary person} transforms into a superhero — a swirl of energy spirals around them, a cape and suit form, then a confident heroic reveal; dynamic light streaks, dramatic, cinematic",
      negativePrompt: "identity change, distorted face, deformed features, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/elevator-doors-reveal",
    name: "Elevator Doors Reveal",
    description: "Doors open, objects cascade out.",
    group: "Viral & Effects",
    data: {
      provider: "kling-3.0",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "locked static camera: {subject || a stylish person} stands perfectly still inside a luxury mirrored elevator; the doors slowly slide open and {objects, e.g. roses, balloons, butterflies || roses, balloons, butterflies} cascade out and fill the space, soft cinematic light, the subject stays completely frozen, editorial",
      negativePrompt: "subject moving, identity change, distorted face, deformed features, camera movement, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/pov-skydive",
    name: "POV Skydive",
    description: "First-person freefall over a place.",
    group: "Viral & Effects",
    data: {
      provider: "kling-3.0",
      aspectRatio: "9:16",
      duration: 5,
      prompt: "first-person POV skydiving freefall over {location || a sweeping tropical coastline}, the ground far below rushing closer, clouds and wind streaking past, wide action-cam lens, exhilarating",
      negativePrompt: "warping, morphing, flickering, jitter, violent shake, stutter, motion sickness wobble, visible body or hands, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },
  {
    id: "generate-video/underwater-pov",
    name: "Underwater POV",
    description: "First-person dive, sunbeams + bubbles.",
    group: "Viral & Effects",
    data: {
      provider: "veo3_lite",
      aspectRatio: "9:16",
      duration: 8,
      prompt: "first-person POV diving underwater toward {subject || a sunken coral reef teeming with fish}, shafts of sunlight piercing the deep blue, drifting bubbles and gentle currents, serene and immersive",
      negativePrompt: "warping, morphing, flickering, jitter, violent shake, stutter, motion sickness wobble, visible body or hands, murky muddy water, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, text",
    },
  },

  // ── Scene Recipes (board-driven Step-2 scenes; ports of the viral guide
  // workflows). Step 1 lives in generate-image (Reference Sheet boards /
  // Cast & Consistency grids); these stage beat-scripted scenes on seedance-2
  // — native audio, quoted-line lip-sync, up to 9 reference images. The
  // source guides' "avoid…" tail lives in negativePrompt, where the
  // reveal-timing line ("noticing … before impact") is load-bearing. Quoted
  // {line} placeholders are spoken, lip-synced dialogue. Cartoon recipes hold
  // the look with an in-prompt "NOT photorealistic" clause (the mirror of the
  // image catalog's "NOT digital CG" guard). ──
  {
    id: "generate-video/viral-meteor-scene",
    name: "Viral Meteor Scene",
    description: "Step 2 · connect two Character Boards → the argument-meteor-tsunami-embrace short.",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 15,
      prompt:
        `Beat-scripted prestige drama using the attached character boards as the single source of truth for both characters' faces, hair and outfits. Wide cinematic shot of {location || a stormy rocky northern Atlantic coast} — gray sky, dark waves crashing, wind-whipped grass, salt mist, howling wind and distant ocean roar, mournful strings underneath. The two characters stand in profile facing each other in a heated argument, faces inches apart, shouting, eyes blazing. The first: "{line 1 || You never listened to me.}" The second: "{line 2 || I gave you everything I had.}" Slow handheld push-in. camera switch. The argument escalates, neither looks away. The first: "{line 3 || Then why does it feel like nothing?}" The second, voice cracking: "{line 4 || Because you stopped looking at me.}" Behind them unnoticed, a bright streak of fire tears across the sky — a massive flaming meteor with a long burning tail of white fire and black smoke, a faint screaming whistle, slamming into the far horizon with a blinding white-orange flash, a deafening sub-bass boom and an erupting mushroom fireball. Only at the shockwave do both flinch and freeze mid-shout, expressions snapping to shock; they slowly turn together toward the ocean, backs to camera. Wide pull-back as shockwave rings spread across the water and a colossal tsunami wall rises from the glowing crater, hellish red-orange glow crowning its top, apocalyptic and unstoppable, low rumble. camera switch. His arm comes around her shoulder, she leans into him, both silhouetted against the impossibly tall wave, embers drifting. The camera circles to a tight close-up as they turn to each other — anger gone, tender resigned love, faint tears; tragic string crescendo. camera switch. Tight close-up profile — a deep passionate kiss, hands clutching each other's coats, the colossal wave curling overhead in slow majestic motion, then crashing down with explosive force, sweeping figures and camera into a violent torrent of foam, spray and darkness — a thunderous water crash, the frame shakes hard and cuts to black mid-impact, sudden silence. Hyper-realistic premium feature-film look, cold desaturated slate-gray and steel-blue palette, anamorphic widescreen letterbox feel, shallow depth of field on close-ups, fine film grain, dramatic backlit storm rim lighting, IMAX-scale water and meteor VFX, clear lip-sync on every spoken line.`,
      negativePrompt:
        "characters noticing the meteor before impact, meteor appearing too early, multiple meteors, comet flying upward, sunny weather, peaceful ending, slow fade out, cartoon style, on-screen text, subtitles, identity drift from the reference boards, distorted faces, out-of-sync lips, extra fingers, morphing limbs, shaky cam during dialogue, oversaturated colors, cheap CGI water, warping, flickering, stutter, low quality, blurry, artifacts, watermark",
    },
  },
  {
    id: "generate-video/cartoon-short-opening",
    name: "Cartoon Short · Opening",
    description: "Step 2 · connect Character + Location Boards → beat-scripted comedy setup (covet → notice → launch).",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "9:16",
      duration: 6,
      prompt:
        `Hyper-cute premium 3D cartoon animation, NOT photorealistic — strong silhouettes, enormous expressive eyes, clean simplified shading, vivid family-friendly color. Use the attached character and location boards as the single source of truth for every character's design and the set. Opening scene of a comedy short in {location || a bright modern family kitchen with warm morning sunlight}: Beat 1 (0-1.5s) — {character 1 || the dad} holds {the prize || a glorious gourmet burger} reverently, eyes half-closed in bliss, leaning in for the first bite with a stylized sparkle. Beat 2 (1.5-3s) — quick pan to {character 2 || the lazy house cat}: one eye opens slowly, focuses on the prize, narrows in mild interest, closes again with a tiny comedic snore. Beat 3 (3-4.5s) — the camera pulls back to reveal {character 3 || the toddler} peeking around the counter, eyes scanning, then LOCKING onto the prize with an audible target-acquisition ping, eyes widening with the prize reflected in each pupil. Beat 4 (4.5-6s) — close-up of grim tactical determination, then a sudden launch into a high-speed crawl; {character 1 || the dad} glances down, sees them coming, eyes widening to enormous saucers in slow-motion silent horror; cut to black on a single dramatic comedic horn-sting. Snappy classic-animation pause-and-reaction comedy timing, exaggerated expressions, dramatic golden hero-light on the prize. Audio: cheerful warm morning score with light strings and piano, soft ambient room tone, a contented hum, a tactical music shift on a single violin pizzicato, the bright ping, the horn-sting at the cut.`,
      negativePrompt:
        "photorealistic rendering, live-action look, realistic skin, identity drift from the reference boards, off-model characters, dull muted colors, scary or sinister tone, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, on-screen text, subtitles",
    },
  },
  {
    id: "generate-video/cartoon-short-chase",
    name: "Cartoon Short · Chase",
    description: "Step 2 · connect boards → the centerpiece chase (torch-run, vault, pet-explosion, slow-mo flight).",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "9:16",
      duration: 8,
      prompt:
        `Hyper-cute premium 3D cartoon animation, NOT photorealistic — strong silhouettes, enormous expressive eyes, clean simplified shading, vivid family-friendly color, maximum comedic chase chaos. Use the attached character and location boards as the single source of truth for every character and the set. Chase scene through {location || an open-plan family home with warm side-window light}: Beat 1 (0-2s) — wide tracking shot: {character 1 || the dad} sprints holding {the prize || the burger} high overhead like a sacred torch; {character 2 || the toddler} pursues at impossibly fast comedic crawl speed and shoots UNDERNEATH {an obstacle || the dining table} without slowing, gaining ground. Beat 2 (2-4s) — a desperate one-handed vault over {a set piece || the sofa}, a throw pillow puffing feathers — revealing {character 3 || the sleeping cat} directly in the landing path; eyes widen — too late. Beat 3 (4-6s) — IMPACT: the startled {character 3 || cat} EXPLODES upward in pure panic — legs splayed, fur puffed to triple size, a silent screaming yowl, comedic exclamation marks — then scrambles onto the runner's head and face; the runner goes cross-eyed, the prize wobbles, feathers float in slow motion. Beat 4 (6-8s) — a slip into a slow-motion fall, the prize flying from his hand in a stylized spinning arc trailing golden light; all three faces track it as it lands perfectly in {character 2 || the toddler}'s reaching starfish-hands — the grim tactical face FINALLY breaking into pure joy. Cut to black on a comedic timing-pause. Classic cartoon sight-gag timing — hold the animal-explosion beat long enough to land. Audio: urgent building chase score with strings and percussion, panicked grunts, rapid pitter-patter, a dramatic vault swoosh, a pillow-puff, one comically loud yowl, a single shimmering chime as the prize flies in slow motion, a soft landing thump.`,
      negativePrompt:
        "photorealistic rendering, live-action look, realistic skin, identity drift from the reference boards, off-model characters, missing chase beats, characters teleporting, real violence or injury, dull muted colors, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, on-screen text, subtitles",
    },
  },
  {
    id: "generate-video/cartoon-short-resolution",
    name: "Cartoon Short · Resolution",
    description: "Step 2 · connect boards → the heartwarming share-the-prize finale with FIN card.",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "9:16",
      duration: 6,
      prompt:
        `Hyper-cute premium 3D cartoon animation with warm soft lighting, NOT photorealistic — the heartwarming finale of a comedy short, vivid family-friendly color, slower tender timing. Use the attached character and location boards as the single source of truth for every character and the set. Resolution scene in {location || the living-room floor in warm golden morning light, a few feathers still drifting down}: Beat 1 (0-2s) — wide warm establishing shot: the three characters sit in a perfect triangle around {the prize || the burger}, now divided into three fair portions on a plate between them; {character 2 || the toddler} is mid-bite with comically bulging cheeks, {character 3 || the cat} regards its own portion with regal approval. Beat 2 (2-4s) — slow push-in on {character 1 || the dad}: he looks at one happy face, then the other, and a slow tender realization-smile spreads — it was never about the prize; he picks a stray crumb from his chin and offers it to {character 3 || the cat}, who accepts with a regal head-tilt. Beat 3 (4-6s) — final warm hero shot: all three eat together in synchronized contentment — a blissful closed-eye first bite, another enormous cheek-stuffing bite, a delicate paw-assisted nibble — feathers drifting in slow motion, the warm light brightening around them like a hug; final hold, then a tiny stylized FIN title card in warm gold lettering. Gentle classic-animation resolution timing; the triangle composition is the visual key; every character equally important in the final frame. Audio: warm gentle piano-and-strings score, three distinct contented eating sounds, a happy baby-sigh, a soft purring trill, a warm chuckle, a final musical sting on the FIN card.`,
      negativePrompt:
        "photorealistic rendering, live-action look, realistic skin, identity drift from the reference boards, off-model characters, frantic pacing, sad or bitter tone, dull muted colors, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, subtitles, misspelled FIN card text",
    },
  },
  {
    id: "generate-video/two-character-dialogue",
    name: "Two-Character Dialogue",
    description: "Step 2 · connect Character Boards → a charged two-line exchange with lip-sync and a held beat.",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 10,
      prompt:
        `Board-driven dialogue scene using the attached character boards as the single source of truth for every speaker's face, hair and outfit. Two characters in {location || a dim late-night kitchen with one practical light on} play a charged exchange: the framing opens on a balanced two-shot with a slow handheld push-in as tension builds. The first speaks: "{line 1 || I wasn't going to tell you like this.}" camera switch to a clean single on the second, who answers: "{line 2 || Then you should have said nothing at all.}" camera switch back to a tighter two-shot for the silent beat after — held eye contact, a breath, an unresolved ending on held tension. Naturalistic performances with subtle facial micro-expressions, clear lip-sync on every spoken line, motivated practical lighting with soft falloff, shallow depth of field, fine film grain, restrained cinematic color grade, intimate drama blocking with believable eye-lines. Audio: quiet room tone, a low sparse score entering under the second line, the spoken dialogue clean and intelligible.`,
      negativePrompt:
        "out-of-sync lips, garbled speech, identity drift from the reference boards, swapped speakers, distorted faces, cartoon style, on-screen text, subtitles, jump cuts during lines, shaky cam during dialogue, warping, morphing, flickering, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark",
    },
  },
  {
    id: "generate-video/disaster-reveal",
    name: "Disaster Reveal",
    description: "Step 2 · connect boards → unnoticed background catastrophe, shockwave, the slow turn.",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 10,
      prompt:
        `Board-driven spectacle scene using the attached character boards (and location board if attached) as the single source of truth. Characters in the foreground of {location || a windswept clifftop overlook} are absorbed in {foreground action || an animated argument}, NOT noticing the background. Behind them, {the event || a colossal meteor streaks down and detonates on the horizon} — staged in three beats: first a subtle distant cue only the audience catches; then the full event erupting with a blinding flash and a rolling shockwave; only when the shockwave arrives do the characters flinch, freeze, and slowly turn together toward it, backs to camera, dwarfed by the aftermath as {the aftermath || a glowing dust wall climbs the sky}. Wide cinematic staging with deep layered depth, the characters small against the spectacle, dramatic scale contrast, motivated environmental lighting that shifts when the event hits, fine film grain, premium feature-film VFX look. Audio: ambient location sound, a faint early whistle or rumble the characters miss, a deafening impact with sub-bass, then stunned near-silence under wind.`,
      negativePrompt:
        "characters noticing the event before the shockwave, event happening too early, characters reacting instantly, multiple simultaneous events, cartoon style, identity drift from the reference boards, distorted faces, on-screen text, subtitles, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark, cheap CGI",
    },
  },
  {
    id: "generate-video/chase-scene",
    name: "Chase Scene",
    description: "Step 2 · connect boards → three-beat pursuit with an obstacle gag and a near-catch.",
    group: "Scene Recipes",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      prompt:
        `Board-driven chase scene using the attached character boards as the single source of truth for every character. {pursued || A breathless courier clutching a satchel} flees through {location || a crowded night market}, pursued by {pursuer || two relentless figures in dark coats}. Three-beat choreography: Beat 1 — a fast tracking shot weaving with the pursued through obstacles, the pursuers gaining. Beat 2 — an obstacle beat at {set piece || a fruit stall}: the pursued slides under it cleanly while the pursuers crash through in a burst of debris. Beat 3 — a near-catch lunge, fingertips brushing the satchel, then the pursued breaks away around a corner and the camera skids to a halt on the empty turn, the pursuers arriving a beat too late. Dynamic handheld energy with motivated whip-pans between beats, kinetic but readable action with clear screen direction, practical motivated lighting, shallow focus pulls between pursued and pursuers, fine film grain, gritty cinematic grade. Audio: a driving percussive chase score, layered footfalls and crowd reactions, the debris crash, hard breathing close to camera, the score cutting to a tense pulse on the empty corner.`,
      negativePrompt:
        "identity drift from the reference boards, swapped pursuer and pursued, characters teleporting, unreadable screen direction, motion-sickness shake, cartoon style, on-screen text, subtitles, warping, morphing, flickering, jitter, stutter, distorted anatomy, extra limbs, low quality, blurry, artifacts, watermark",
    },
  },
  // ── Seedance Director (official Seedance 2.0 doctrine — BytePlus prompt guide).
  // No negativePrompt by design: Seedance has no native negative param, so the
  // fallback would append "Avoid: …" to the prompt — constraints live in-prompt
  // instead. Audio is cued with the official symbols: （music）, <sfx>, "dialogue".
  {
    id: "generate-video/seedance-calm-scene",
    name: "Calm Scene Close-Up",
    description: "Hyper-real quiet moment with layered ambient audio.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "Extreme close-up of {subject || a young woman in a thick knitted wool sweater holding a steaming ceramic mug}, 85mm portrait lens, fixed camera with a slow imperceptible push-in, shallow depth of field. {environment || A dark wooden coffee shop interior at golden hour}, soft window light mixed with cool side light, subtle volumetric dust in the air. She slowly lifts the mug, eyes softening, the corners of her mouth rising faintly. Hyper-realistic skin and fabric texture, film grain, cinematic color grading. （soft muffled jazz piano playing far away）<steady rain tapping on the window glass, slow gentle breathing> HD, rich details, cinematic texture, natural colors, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-multi-shot-story",
    name: "Multi-Shot Mini Story",
    description: "Three-shot storyboard with dialogue and per-shot audio.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 12,
      generateAudio: true,
      prompt:
        "{subject || A young courier} in {environment || a rainy neon-lit city street at night}. Shot 1: wide establishing shot, slow push-in; the courier weaves through the crowd, shoulders hunched against the rain. <city traffic, rain on umbrellas> Shot 2: medium tracking shot from the side; they stop under a doorway, check a small parcel, slightly lower their head. （low tense synth pulse building） Shot 3: close-up; they look up, the corners of the mouth rising into a relieved smile, and say \"It's finally here\". The camera slowly pulls back and freezes. Warm-against-cold color contrast, cinematic documentary style. HD, rich details, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-continuous-take",
    name: "One Continuous Take",
    description: "Single unbroken FPV shot along a chronological route.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 10,
      generateAudio: true,
      prompt:
        "ONE CONTINUOUS UNINTERRUPTED TAKE, single unbroken shot, no cuts. FPV camera flying smoothly: it starts {route_start || diving from a glass rooftop}, glides {route_mid || through an open window into a sunlit empty office where loose papers swirl in the draft}, and exits {route_end || through the far doorway into a dark stairwell}. The environment unfolds as one chronological route; dynamic lighting shifts from bright exterior sun to cold interior shadow; one fluid camera path at steady speed. <howling wind, papers rustling, a deep echo as the space closes in> Cinematic motion, photorealistic render. HD, rich details, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-action-beat",
    name: "Action Beat (Chase)",
    description: "Two-shot parkour beat — body-specific action, one move per shot.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "{subject || A parkour runner in a worn gray hoodie} sprints down {environment || a narrow brick alley at dusk}. Shot 1: low tracking shot from behind; he pushes hard off the ground and vaults a low barrier, arms swinging with momentum. Shot 2: handheld side shot with motion blur; he lands, knees bending to absorb the impact, and keeps running without breaking stride. <pounding footsteps, sharp breathing, fabric rustling>（fast percussive beat）High-contrast dusk light, gritty cinematic style. HD, rich details, stable picture, accurate anatomy, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-food-macro",
    name: "Food Macro Commercial",
    description: "Sizzling macro food shot with foley-rich native audio.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "Extreme macro shot of {dish || a gourmet smash burger on a charred rustic wooden board}. The camera glides slowly across the surface and tilts up toward the top. {action || A thick strand of glossy melted cheddar slowly falls over the hot patty}, dense steam rising, glistening highlights on the juicy surface. Harsh warm backlight to catch the steam, soft fill light, brutal shallow depth of field. <loud crisp sizzling, soft bubbling, one heavy juicy drip> Commercial food styling, photorealistic textures. HD, rich macro details, cinematic texture, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-film-noir",
    name: "Film Noir Scene",
    description: "Chiaroscuro single-source lighting, oppressive mood.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "{subject || A detective in a long trench coat} stands in {environment || a dead-end alley at midnight}. Extreme low-key chiaroscuro lighting: a single flickering tungsten street lamp directly above carves a harsh cone of light, the rest of the frame sinks into deep black shadow. Fixed camera, slow imperceptible push-in. His face stays half-hidden under the hat brim; he slowly raises his head into the light. Film noir, heavy film grain, deep blacks, moody oppressive atmosphere. <hissing wind, the low broken electrical hum of the lamp, distant thunder>（sparse lonely saxophone, very quiet）HD, cinematic contrast, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-asmr-foley",
    name: "ASMR Foley Close-Up",
    description: "First-person trigger sounds, no music — pure foley.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "9:16",
      duration: 10,
      generateAudio: true,
      prompt:
        "Immersive first-person hand ASMR video. Close-up shot under warm, soft lighting, fixed camera. A pair of slender hands gently triggers {objects || frosted glass, plush fabric, an acrylic board, bubble wrap and a wooden comb} in sequence: light scratching, slow rubbing, gentle tapping, soft pinching. Finger movements are slow, gentle and continuous. <pure natural trigger sounds only: scratching, rubbing, tapping, popping> No background music. Relaxing, healing visual atmosphere. HD, rich details, natural colors, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-silhouette-crowd",
    name: "Epic Silhouette Crowd",
    description: "Backlit crowd at scale — silhouettes hide face complexity.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "{crowd || A massive army} marching over {terrain || a hill ridge} at sunset, backlit by a blazing low sun so the crowd reads as dark epic silhouettes against the burning orange sky. 24mm wide-angle establishing shot, slow lateral pan, waist-high dust haze drifting through the ranks. One {foreground_figure || banner-bearer} in the near foreground in sharp focus, the masses soft behind. （slow war drums building）<rhythmic marching feet, wind sweeping over the ridge> Epic cinematic scale, volumetric light. HD, rich details, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-speed-ramp-duel",
    name: "Speed-Ramp Duel",
    description: "Wuxia clash with ultra-slow-motion ramp (official showcase).",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 10,
      generateAudio: true,
      prompt:
        "A wuxia duel in {environment || a rain-soaked bamboo forest}. Shot 1: the camera slowly pushes in between {fighter_a || a white-clad swordsman} and {fighter_b || a straw-caped blademaster}, focus shifting between falling raindrops and sword hilts; the air is oppressive and only rain is heard. <heavy rain, a low rumble of thunder> Shot 2: both charge at once; a fast side tracking shot catches mud splashing under their steps. At the exact moment the weapons clash, the footage switches to ultra slow motion, showing ring-shaped shockwaves of rainwater blasted away by the blades, then normal speed resumes as they land back-to-back. （one sharp orchestral hit on the clash, then silence）Cinematic wuxia style, high contrast. HD, rich details, stable picture, accurate anatomy, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-vertical-dance-reel",
    name: "Vertical Dance Reel",
    description: "9:16 music-driven dance edit with whip-pan energy.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2-fast",
      aspectRatio: "9:16",
      duration: 8,
      generateAudio: true,
      prompt:
        "Vertical reel of {subject || a street dancer in a neon-lit underpass}. Shot 1: full-body fixed low-angle shot; she hits sharp isolations, arms snapping in time with the beat. Shot 2: quick whip pan into a closer medium shot; footwork detail, sneakers splashing a shallow neon puddle. Shot 3: high-angle overhead shot for the final frozen pose. Movement speed and cut rhythm follow the music. （aggressive bass-heavy phonk beat driving the edit）<sneaker squeaks, water splashes> Neon magenta and cyan rim light, cinematic motion. HD, rich details, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  {
    id: "generate-video/seedance-creature-feature",
    name: "Creature Feature",
    description: "Mythic creature anchored to real-animal anatomy.",
    group: "Seedance Director",
    data: {
      provider: "seedance-2",
      aspectRatio: "16:9",
      duration: 8,
      generateAudio: true,
      prompt:
        "{creature || A monstrous yeti with the physique and bone structure of a giant silverback gorilla}, {texture || thick matted white fur with snow crusted on the shoulders}, charges forward and smashes both fists into the ground. Low-angle ground shot looking up to emphasize its scale, heavy camera shake on impact, snow and debris bursting toward the lens. Overcast mountain light, volumetric breath mist around its muzzle. <deep guttural roar, the crunch of impact, debris scattering>（low ominous brass drone）Biologically accurate anatomy, epic cinematic scale. HD, sharp micro-details, stable picture, keep it subtitle-free, do not generate a watermark.",
    },
  },
  // ── Video Editing ─────────────────────────────────────────────────────────
  // Seedance 2.5 EDITS a wired reference clip when the prompt reads as an edit
  // instruction. Edit mode takes the source clip's own ratio and length, so the
  // preset ships the exact shape the provider requires — Adaptive + Auto
  // (duration -1) — and the run goes through on the first submit. The user's
  // own sentence is the whole prompt: the preset only supplies the pre & post
  // text, with the clip bound as {video:1} (wire it into Video Refs).
  {
    id: "generate-video/edit-video",
    name: "Edit Video",
    description: "Change a wired clip by instruction — keeps its length, ratio and everything you don't mention.",
    group: "Video Editing",
    data: {
      provider: "seedance-2-5",
      aspectRatio: "adaptive",
      duration: -1,
      generateAudio: true,
      promptPrefix: "edit {video:1} as follows:\n",
      promptSuffix:
        "Keep everything else in the clip unchanged: the same people, motion, framing and timing. Keep it subtitle-free, do not generate a watermark.",
    },
  },

  // ── UGC & Creator (everyday talking-to-camera clips) ──────────────────────
  {
    id: "generate-video/ugc-talking-head",
    name: "UGC Talking Head",
    description: "Talks to the viewer at home — type the line to be spoken; write numbers as words.",
    group: "UGC & Creator",
    data: { ...UGC_VIDEO, prompt: ugcPrompt(`${TALKING_AT_HOME} hands move naturally while talking and hold nothing.`, ugcSpeech("I cut my weekly reporting from three hours to twenty minutes."), UGC_PAUSE) },
  },
  {
    id: "generate-video/ugc-product-closer",
    name: "UGC Product Closer",
    description: "Holds your product up while talking — wire a face photo and a product photo; type the line, numbers as words.",
    group: "UGC & Creator",
    data: { ...UGC_VIDEO, prompt: ugcPrompt(`${TALKING_AT_HOME} hands move naturally while talking and hold nothing until the first word.`, "In the pause before the first word, they glance down for a moment as one hand reaches for the product; their eyes are back on the viewer as they say the first word and the hand lifts {image:2:product} into view and holds it up beside their face, turned to the viewer as it is in its photo, while they talk; the other hand keeps moving naturally.", ugcSpeech("Honestly, this is the one I keep coming back to."), UGC_PAUSE, "After the last word, they keep it up beside their face and tilt it slowly toward the viewer.", "Then they lower it with a small smile.") },
  },
  {
    id: "generate-video/handheld-unboxing",
    name: "Handheld Unboxing",
    description: "Opens a box with their own hands and reveals your product — wire a face photo and a product photo.",
    group: "UGC & Creator",
    data: { ...UGC_VIDEO, prompt: ugcPrompt(
      "Close on a table at home, seen the whole time through the eyes of {image:1:person} as they look down at it.",
      "From the first moment their own two hands are on the lid of a plain box, both forearms coming up from the bottom of the frame.",
      "One adult's left and right hand, no one else's; only their hands and forearms are seen.",
      "They open the box at once and lift out {image:2:product} with both hands, clear of the box by the middle of the clip.",
      "Until the end they hold it up in front of them, the whole of it in frame, tilting it slowly in the light with the same side toward them.",
      "Daylight, deep focus from their hands to the background, plain colour, the framing a little crooked, a faint natural sway.",
    ) },
  },
  {
    id: "generate-video/get-ready-with-me",
    name: "Get Ready With Me",
    description: "Gets ready at a mirror while chatting — type the line, numbers as words.",
    group: "UGC & Creator",
    data: { ...UGC_VIDEO, prompt: ugcPrompt("{image:1:person} at a bathroom mirror applies a little makeup while chatting to the viewer, everyday light, deep focus, plain colour.", ugcSpeech("Two minutes and I'm ready to go."), UGC_PAUSE) },
  },
  {
    id: "generate-video/street-qa",
    name: "Street-Style Q&A",
    description: "A staged street-interview look — cast it yourself; type a short answer, numbers as words.",
    group: "UGC & Creator",
    data: { ...UGC_SHORT_VIDEO, prompt: ugcPrompt("A staged street-interview look: {image:1:person} stands on a sidewalk answering an interviewer who stays out of frame, beside the viewer; only the interviewer's hand is seen, holding a plain microphone out toward them from a lower corner of the frame, passers-by soft in the background.", "Their eyes stay on the interviewer the whole time, off to the side the microphone comes from.", "The answer starts at once, with no wait before the first word.", ugcSpeech("I'd say about twenty minutes a day, tops."), "After the last word, a small laugh and a shrug, eyes still on the interviewer.") },
  },
  {
    id: "generate-video/reaction-shot",
    name: "Reaction Shot",
    description: "A quick reaction to something out of frame.",
    group: "UGC & Creator",
    data: { ...UGC_SHORT_VIDEO, prompt: ugcPrompt("{image:1:person} sits on a couch at home, a cushion and a lamp behind them, looking off to one side at something just out of frame; at eye level, the framing a little crooked, deep focus, plain colour, a faint natural sway.", "Almost at once, what they see catches them by surprise: their eyes go wide, a hand flies to their mouth and they break into a laugh, their shoulders shaking.", "Still laughing, they glance briefly at the viewer, then look back off to the side, shaking their head.", "A short exclamation at most.") },
  },
  {
    id: "generate-video/acts-on-phone",
    name: "Acts on Phone, Screen Hidden",
    description: "Taps a phone whose screen faces away — type the line, numbers as words.",
    group: "UGC & Creator",
    data: { ...UGC_VIDEO, prompt: ugcPrompt(`${TALKING_AT_HOME} hands move naturally while talking and hold nothing until the last seconds.`, ugcSpeech("That's the whole setup, and it took me five minutes."), UGC_PAUSE, "In the last seconds the person glances down, picks up a phone and looks into its screen while typing on it for a moment, then looks back up at the viewer; the screen faces away from the camera.") },
  },
]

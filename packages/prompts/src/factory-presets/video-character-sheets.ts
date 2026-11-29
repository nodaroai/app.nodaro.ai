import type { FactoryPreset, PresetSheetPanel } from "./types.js"

/**
 * Character Pack for Video: one sheet of face and full body views to send to any
 * video model. One general sheet, on purpose: compared over five video models,
 * the whole sheet, three separate panels and five separate panels did equally
 * well; what mattered was that the model saw the full body.
 *
 * The layout is data (`COLS`, `PANELS`): the prompt's rows and the preset's
 * `sheet` metadata are built from it. It is a regular grid on one seamless
 * background, so a client can cut it into equal cells (`POST /v1/split-image`)
 * and use each panel on its own.
 */

/** What each panel shows, as the prompt says it. */
export const PANEL_TEXT: Readonly<Record<PresetSheetPanel, string>> = {
  "face-front": "the face from the front, head and shoulders, looking straight ahead",
  "face-45": "the face turned 45 degrees toward the right edge of the image, head and shoulders",
  "face-profile": "the face in full profile, turned 90 degrees toward the right edge of the image, head and shoulders",
  "body-front": "the full body from the front, standing relaxed, arms at the sides",
  "body-side": "the full body from the side, turned 90 degrees toward the right edge of the image, standing relaxed",
  "body-back": "the full body from the back, standing relaxed",
}

/** Two rows, row by row, left to right; on a square image each panel is two units wide and three tall. */
const COLS = 3
const PANELS: readonly PresetSheetPanel[] = ["face-front", "face-45", "face-profile", "body-front", "body-side", "body-back"]

/**
 * The field a person fills. It has no "character", "subject", "person" or
 * "creature" in its name: a client reads those as the photo's subject and fills
 * them itself, so the field would never be shown.
 */
export const CLOTHES_FIELD = "Clothes and shoes"
const CLOTHES_DEFAULT =
  "the same clothes the photos show; for any part no photo shows, plain everyday clothes that match, with plain closed shoes"

const rowText = (name: string, panels: readonly PresetSheetPanel[]): string =>
  `${name}, left to right: ${panels.map((panel) => PANEL_TEXT[panel]).join("; ")}.`

const GRID_TEXT = [
  "The sheet is a strict regular grid of six equal panels: three columns of exactly the same width and two rows of exactly the same height.",
  "The two rows have exactly the same height: the top row fills the top half of the image and the bottom row fills the bottom half, and the boundary between them is exactly at the middle of the image's height. Never make one row taller than the other.",
  rowText("Top row", PANELS.slice(0, COLS)),
  rowText("Bottom row", PANELS.slice(COLS)),
  "Every view is centered in its own panel with clear empty background on all four sides. In a head-and-shoulders panel the hair has empty space above it and the shoulders end before the panel's lower edge. In a full body panel the whole figure, from the top of the hair to the soles of the shoes, fits inside the panel, with empty space above the head and below the shoes. Nothing crosses from one panel into another, so the image can be cut into equal parts along the grid.",
].join(" ")

export const VIDEO_CHARACTER_SHEET_PRESET: FactoryPreset = {
  id: "generate-image/character-pack-video",
  name: "Character Pack for Video",
  description:
    "Connect a face photo, and a full body photo if you have one → six clean face and body views, ready as references for any video model.",
  group: "Cast & Consistency",
  // The full body photo is optional, so the prompt says "if a second photo is
  // attached" in words: an `{image:2}` token would make it required.
  minReferences: 1,
  references: [
    { role: "face", required: true },
    { role: "body", required: false },
  ],
  sheet: { cols: COLS, rows: PANELS.length / COLS, panels: PANELS },
  data: {
    provider: "gpt-image-2",
    aspectRatio: "1:1",
    resolution: "4K",
    promptPrefix: [
      "Create one clean character reference sheet of the person in the attached photos.",
      "The first photo is the single source of truth for face, hair, facial hair, eyes, skin tone and age.",
      "If a second photo is attached, it is a full body photo of the same person and the single source of truth for clothes, shoes, body build and proportions: copy them exactly, change nothing and invent nothing, and follow it over any written description of the clothes.",
      GRID_TEXT,
      "The SAME person in every panel: identical face, age, hairstyle, build, clothes and shoes. Neutral expression.",
      "One single seamless neutral light-grey studio background across the whole image, with identical soft, even studio lighting in every panel and no dramatic shadows. No lines, borders, frames or gaps of another color between the panels. No text, no labels, no numbers, no decorations, no props, no UI elements.",
    ].join(" "),
    // In `prompt`, not in the pre/post text: that is where clients look for fields to fill.
    prompt: `Clothes and shoes, wherever no photo shows them: {${CLOTHES_FIELD} || ${CLOTHES_DEFAULT}}.`,
    promptSuffix: "Photorealistic, sharp focus, accurate natural skin texture, true-to-life color.",
    negativePrompt:
      "rows of different heights, panels of different sizes, cropped head, cropped feet, figure crossing into another panel, overlapping figures, missing panel, extra panel, panel borders, dividing lines, text, labels, numbers, props, decorative background, dramatic lighting, stylization, illustration, inconsistent face between panels, identity drift, changed outfit, invented accessories, deformed, blurry, watermark",
  },
}

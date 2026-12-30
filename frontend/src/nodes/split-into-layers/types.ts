import type { FieldMappings, GeneratedResult } from "@/types/nodes"

/** A box on the base picture: its corners, x1/y1 the top left. */
export interface SplitLayerBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

/**
 * Where a layer's element belongs in the picture that was split (decided
 * 2026-12-29). Written for a model that returns every layer as a whole
 * transparent canvas (Nano Banana 3), where the element can come back enlarged
 * and moved inside the canvas. Merge Layers draws a placed layer by it.
 */
export interface SplitLayerFit {
  /** Whether the element was found in the picture. False: the layer is used as it was returned. */
  placed: boolean
  /** 0 to 1: how closely the element's pixels match the picture at the place chosen. */
  confidence: number
  /** Why it was not placed (only then): no opaque pixels, no match, two places alike, a layer whose shape is not the picture's, out of time, or a file that could not be read. */
  reason?: "empty" | "no-match" | "ambiguous" | "shape" | "budget" | "error"
  /** The element's bounds in the layer's own file, in that file's pixels (only when placed). */
  source?: SplitLayerBox
  /** The same bounds on a 0–1000 scale of the file's width and height. */
  sourceNormalized?: SplitLayerBox
  /** Where those bounds belong in the picture that was split, in that picture's pixels (only when placed). */
  box?: SplitLayerBox
  /** The same box on a 0–1000 scale of the picture's width and height. */
  boxNormalized?: SplitLayerBox
}

/**
 * One layer's data (the "Layer data" output, one entry per layer, in the
 * Layers output's order). A Seedream 5.5 layer file is NOT in the base's
 * pixels: it is cropped to its element at about the size setting's pixel
 * budget, at the element's own shape — put it back in place by scaling it to
 * its `box`. A Nano Banana 3 layer covers the whole canvas (its box is the
 * whole picture) and carries no name or description.
 */
export interface SplitLayer {
  /** What the element is: in English where it could be translated, the model's own words otherwise. */
  name?: string
  description?: string
  /** The model's own words, only when the name or description was translated to English. */
  nameOriginal?: string
  descriptionOriginal?: string
  /** Stacking order: 1 sits on the base, higher is drawn above. */
  zIndex: number
  /** The layer file's own pixels. */
  width?: number
  height?: number
  /** Where it sits on the base picture, in the base's pixels. */
  box?: SplitLayerBox
  /** The same box on a 0–1000 scale of the base's width and height. */
  boxNormalized?: SplitLayerBox
  /** The layer's fit to the picture that was split: only on a layer of a model that returns whole-canvas layers (Nano Banana 3). */
  fit?: SplitLayerFit
  url: string
  /**
   * The base picture this layer was cut from, as its run stored it (that run's
   * Base). After a run once per picture, pair a layer with its base by this,
   * never by `row`: Base lists only the pictures that made a result.
   */
  baseUrl?: string
  /**
   * After a run once per picture, on the node's own Layer data only (each
   * take's carries none): the picture this layer came from, its 0-based place
   * among the pictures the node ran on (unit-batch-side-outputs.ts, `row`).
   */
  row?: number
}

/** Split into Layers: the node's data. Every field here is a node setting gen:skills documents. */
export type SplitIntoLayersData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  /** The model: "seedream-5.5" (default) or "nano-banana-3". Nano Banana 3 takes `resolution`, `numLayers` and `layerPrompts` instead of `size` and Max layers (no aspect ratio: its layers keep the picture's own shape); with `numLayers` on "auto" and no `layerPrompts`, it decides how many layers it returns. */
  provider?: "seedream-5.5" | "nano-banana-3"
  /** Nano Banana 3 only: "1K" (default), "2K", "4K" or "8K", for every output image. */
  resolution?: "1K" | "2K" | "4K" | "8K"
  /** Nano Banana 3 only: how many layers it returns, the background included (3–6; 4 = the background and 3 elements), or "auto" (default: the model decides). With `layerPrompts`, "auto" or their number. A run is held and charged for at most this many images. */
  numLayers?: number | "auto"
  /** Nano Banana 3 only: one description per layer, 3–6 of them, each 1–500 characters: the background's first, then one for each element layer. Sets the layer count when `numLayers` is "auto". */
  layerPrompts?: string[]
  /** Seedream 5.5 only. The most layers a run makes, 1–99 (default 9); the base comes on top. More elements merge into fewer layers. */
  maxLayers?: number
  /** Seedream 5.5 only. "1K" (default), "1.5K" or "2K" — a pixel budget per image — or "auto", the picture's own size (between 1K and 2K). */
  size?: "1K" | "1.5K" | "2K" | "auto"
  /** What to separate (optional, up to 2,000 characters; `<bbox>x1 y1 x2 y2</bbox>` marks on 0–1000). Empty: the main elements. */
  prompt?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  currentJobId?: string
  /** Wired into the "image" input, or uploaded on the node. */
  imageUrl?: string
  /** The "base" output: the base picture (opaque). */
  generatedImageUrl?: string
  /** The "layers" output: each layer's file, bottom to top; null when the run made none. After a run once per picture, every picture's, picture by picture (each take holds its own). */
  generatedLayerUrls?: string[] | null
  /** The "layerData" output: one entry per layer, in the same order; null when the run made none. After a run once per picture, every picture's, each entry with its `row` (each take holds its own, without). */
  generatedLayerData?: SplitLayer[] | null
  /** How many layers the run made but could not store (each retried; one that still fails is dropped, and is not charged): 0 when every one was; null when the run reported none. Rides on each take too. After a run once per picture, the sum (each take its own). */
  layersNotSaved?: number | null
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

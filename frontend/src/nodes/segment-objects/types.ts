import type { FieldMappings, GeneratedResult } from "@/types/nodes"

/** Segment Objects: the node's data. Every field here is a node setting gen:skills documents. */
export type SegmentObjectsData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  /** The objects to cut out, in order: 1–6 names, each 1–200 characters (e.g. "the red mug"). One transparent PNG per name, in this order. May be empty when a marked image is wired into the "marked" input: the model then cuts out what the marks hold. A run is held and charged for one cutout per name (6 with no names). */
  objects?: string[]
  /** Where each cutout sits: "original" (default) keeps the picture's shape with the object in its place and the rest transparent; "centered" crops tightly around the object (sizes vary) and redraws it as a cleaner version. */
  placement?: "original" | "centered"
  /** "1K" (default), "2K", "4K" or "8K", for every cutout. */
  resolution?: "1K" | "2K" | "4K" | "8K"
  /** Extra instructions for the cutouts (optional, up to 500 characters). */
  prompt?: string
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  currentJobId?: string
  /** Wired into the "image" input, or uploaded on the node. */
  imageUrl?: string
  /** The "object" output: the first cutout (a transparent PNG). */
  generatedImageUrl?: string
  /** The "objects" output: every cutout the run stored, in the names' order, the first included; null when the run made none. After a run once per picture, every picture's, picture by picture (each take holds its own). */
  generatedObjectUrls?: string[] | null
  /** How many cutouts the run made but could not store (each retried; one that still fails is dropped, and is not charged): 0 when every one was; null when the run reported none. Rides on each take too. After a run once per picture, the sum (each take its own). */
  objectsNotSaved?: number | null
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

import type { FieldMappings, GeneratedResult } from "@/types/nodes"

/** Merge Layers: the node's data. Every field here is a node setting gen:skills documents. */
export type MergeLayersData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  /** Which layers to keep, each a layer's place in the layer list (1-based, 1 to 100). Empty or absent: every layer. */
  layersToMerge?: number[]
  /** The merged picture's format: "png" (default) or "jpeg". */
  format?: "png" | "jpeg"
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  currentJobId?: string
  /** Wired into the "base" input: the picture the layers are drawn on. */
  imageUrl?: string
  /** The "image" output: the merged picture, at the base's pixel size (a base over the size limits is scaled down to them first). */
  generatedImageUrl?: string
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

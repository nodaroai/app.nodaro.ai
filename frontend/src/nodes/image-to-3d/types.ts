import type { Model3dJobOutput } from "@nodaro/shared/media"
import type { FieldMappings } from "@/types/nodes"

/** Image to 3D: the node's data. Every field here is a node setting gen:skills documents. */
export type ImageTo3dData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  /** The geometry quality: "low", "medium" (default), "high", "xhigh" or "ultra". Sets the price with `texture`. Ultra takes much longer. */
  geometryQuality?: "low" | "medium" | "high" | "xhigh" | "ultra"
  /** The texture: "none" (geometry only), "4k" (default) or "8k". Sets the price with `geometryQuality`. */
  texture?: "none" | "4k" | "8k"
  /** The file format: "glb" (default), "obj", "usd", "usdz", "fbx", "3mf" or "stl". "stl" carries no texture, so it needs `texture: "none"`. "obj", "fbx" and "usd" are several files and are delivered as one ZIP package. Does not change the price. */
  fileFormat?: "glb" | "obj" | "usd" | "usdz" | "fbx" | "3mf" | "stl"
  /** How many faces the mesh has (optional, a whole number). Its range depends on the quality: low 10,000–500,000; medium 30,000–1,000,000; high 30,000–2,000,000; xhigh 1,500,000–2,500,000; ultra 2,000,000–3,500,000. Leave unset for the model's own choice. */
  faceCount?: number
  /** The geometry detail (optional): "micro" (fine surface detail) or "smooth" (cleaner surfaces). Only with `geometryQuality` "high", "xhigh" or "ultra". */
  geometryDetail?: "micro" | "smooth"
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  currentJobId?: string
  /** The "model" output: the model as one file (GLB, USDZ, 3MF, STL). Unset for a format delivered as a ZIP package. */
  generatedModelUrl?: string
  /** The run's result as its job wrote it: the model file or its ZIP package, the format, the download's name and its size. */
  generatedModel?: Model3dJobOutput
}

import type { Model3dJobOutput } from "@nodaro/shared/media"
import type { FieldMappings } from "@/types/nodes"

/** Texture a Mesh: the node's data. Every field here is a node setting gen:skills documents. */
export type TextureAMeshData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  /** A link to the 3D model to texture, a GLB file of up to 500 MB (optional). Used only when nothing is wired into the `model` input. A ZIP package or another 3D format is refused. */
  meshUrl?: string
  /** The texture size: "4k" (default) or "8k". Sets the price. An 8K texture takes longer. */
  textureResolution?: "4k" | "8k"
  /** The file format of the textured model: "glb" (default), "obj", "usd", "usdz", "fbx" or "3mf". "obj", "fbx" and "usd" are several files and are delivered as one ZIP package. Does not change the price. */
  fileFormat?: "glb" | "obj" | "usd" | "usdz" | "fbx" | "3mf"
  /** Whether the model's own UV layout is kept (optional): true keeps it, false makes a new one. Leave unset for the model's own choice. Does not change the price. */
  preserveUv?: boolean
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobProgress?: number
  currentJobId?: string
  /** The "model-out" output: the textured model as one file (GLB, USDZ, 3MF). Unset for a format delivered as a ZIP package. */
  generatedModelUrl?: string
  /** The run's result as its job wrote it: the model file or its ZIP package, the format, the download's name and its size. */
  generatedModel?: Model3dJobOutput
}

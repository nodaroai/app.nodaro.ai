import type { FieldMappings, GeneratedResult } from "@/types/nodes"

/** Remove FX: the node's data. Every field here is a node setting gen:skills documents. */
export type SunoRemoveFxData = {
  [key: string]: unknown
  label: string
  fieldMappings: FieldMappings
  executionStatus?: "idle" | "pending" | "running" | "completed" | "failed"
  errorMessage?: string
  currentJobId?: string
  currentJobProgress?: number
  /** The audio track to clean, when nothing is wired into the "audio" input. Wired audio wins. */
  audioUrl?: string
  /** The "audio" output: the active dry file. */
  generatedAudioUrl?: string
  /** Both dry files of every run. */
  generatedResults?: readonly GeneratedResult[]
  activeResultIndex?: number
}

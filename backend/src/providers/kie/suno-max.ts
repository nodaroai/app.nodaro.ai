import { sunoMaxCreditId } from "@nodaro/shared/credits"

/** Per request, including both takes. Mashup adds any transcription separately. */
export function sunoMaxCostUsd(operation: string | null, maxMode: unknown): number | undefined {
  if (!operation || sunoMaxCreditId(operation, maxMode) === operation) return undefined
  return operation === "suno-replace-section" ? 0.05 : 0.12
}

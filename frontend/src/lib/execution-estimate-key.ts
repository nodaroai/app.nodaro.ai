import { kling3SettingsAsRun } from "@nodaro/shared/models"

/**
 * The key a node's run time is estimated by (`/v1/execution-stats/estimate`):
 * the model the node runs (its provider, speech model or language model),
 * else its node type.
 *
 * The server keeps its timing history under the same key: a model id where
 * the node names one, the node type otherwise (backend `buildStatsKey`). An
 * estimate asked under anything else, such as the node's display label,
 * finds no history and gets a category default that can be minutes short,
 * so the progress bar reaches 99% long before the run ends.
 *
 * An empty or non-text field is passed over, never sent as the key.
 */
export function estimateModelKey(
  nodeType: string | undefined,
  data: Readonly<Record<string, unknown>>,
): string {
  for (const candidate of [data.provider, data.ttsModel, data.llmModel, nodeType]) {
    if (typeof candidate === "string" && candidate.length > 0) return candidate
  }
  return "unknown"
}

/** The clip length a node's run time is estimated by, in seconds: the length its run renders (a Kling 3.0 multi-shot node: its shots' total). */
export function estimateDurationSec(data: Readonly<Record<string, unknown>>): number | undefined {
  return Number(kling3SettingsAsRun(data.provider, data).duration) || undefined
}

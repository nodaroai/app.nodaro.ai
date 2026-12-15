import { tx } from "@/lib/i18n"
import type { LlmModelDef } from "@nodaro/shared/llm-models"

/**
 * An LLM model's name as the editor shows it on a node that names it. A model
 * nothing serves any more (`noLongerServed` — GPT-6 Luna) says so beside its
 * name: a saved node keeps it (never moved to another model) and its run is
 * refused, so the label tells the person before they run it. Every other model
 * is its plain name. Reads the current locale (`tx`).
 */
export function llmModelShownName(model: Pick<LlmModelDef, "displayName" | "noLongerServed">): string {
  return model.noLongerServed ? tx("cfgshared.llmModelNoLongerRuns", { model: model.displayName }) : model.displayName
}

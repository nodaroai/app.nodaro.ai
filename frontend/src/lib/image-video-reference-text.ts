/**
 * A video reference problem (`imageVideoReferenceProblem`, @nodaro/shared) in
 * the interface language. The shared rule phrases it in English for the API,
 * MCP and the server engine; the editor's Run and the config panel say the
 * same thing from the dictionary. Only the problems a run can have before the
 * server reads the file are phrased here (the editor never reads the file):
 * any other returns undefined, and the caller shows the shared sentence.
 */

import { imageVideoReferenceModels, type ImageVideoReferenceProblem } from "@nodaro/shared/model-catalog"
import { getEffectiveProviders } from "@nodaro/shared/workflow"
import type { MessageKey } from "@/lib/i18n"

/**
 * Every model an image node's run uses, as the run reads them: the models of a
 * node set to several (`getEffectiveProviders`) and the one it runs. The Run
 * (execute-node) and the input's limit (handle-limits) both ask the video rule
 * with this list, so the pip and the run never disagree.
 */
export function imageRunModels(data: Record<string, unknown> | undefined, runModel: string | undefined): string[] {
  const models = [...(getEffectiveProviders(data ?? {}) ?? []), runModel]
  return [...new Set(models.filter((m): m is string => typeof m === "string" && m.length > 0))]
}

export interface ImageVideoReferenceText {
  readonly key: MessageKey
  readonly vars: Record<string, string | number>
}

export function imageVideoReferenceProblemText(
  problem: ImageVideoReferenceProblem,
  opts: {
    /** The run uses several models (every one must take the video). */
    readonly multi: boolean
    /** A model's name as this deployment shows it (`catalogModelLabel`). */
    readonly label: (model: string) => string
  },
): ImageVideoReferenceText | undefined {
  const model = opts.label(problem.model)
  switch (problem.code) {
    case "video_reference_not_supported": {
      const takers = imageVideoReferenceModels().map(opts.label).join(", ")
      return {
        key: opts.multi ? "nodeRun.videoReferenceNotSupportedMulti" : "nodeRun.videoReferenceNotSupported",
        vars: { model, takers },
      }
    }
    case "too_many_video_references":
      return { key: "nodeRun.videoReferenceTooMany", vars: { model, max: problem.max ?? 1, given: problem.given ?? 0 } }
    case "video_reference_with_mask":
      return { key: "nodeRun.videoReferenceWithMask", vars: { model } }
    case "video_reference_page_link":
      return { key: "nodeRun.videoReferencePageLink", vars: { model } }
    default:
      return undefined
  }
}

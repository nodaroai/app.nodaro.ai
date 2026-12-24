import { tx, type MessageKey } from "@/lib/i18n"
import type { EditPlanSourceIssue } from "@nodaro/shared/edl"
import { imageVideoReferenceProblem } from "@nodaro/shared/model-catalog"
import { catalogModelLabel } from "@/lib/catalog-model-text"
import { imageVideoReferenceProblemText } from "@/lib/image-video-reference-text"

/**
 * `Node "<label>": <message>` in the interface language — the one shape every
 * pre-run check of the node executors reports in.
 */
export function nodeRunText(label: string | undefined, message: string): string {
  return tx("nodeRun.nodeMessage", { label: label ?? "", message })
}

/** {@link nodeRunText} with the message from the dictionary. */
export function nodeRunError(
  label: string | undefined,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  return nodeRunText(label, tx(key, vars))
}

/**
 * One edit-plan pre-run issue (B4: `resolveEditPlanSources`) in the interface
 * language. The shared `describeAudioSyncOffsetIssue` phrases the same issues
 * in English for the API, MCP and the server engine.
 */
export function editPlanIssueText(issue: EditPlanSourceIssue, labelOf: (sourceId: string) => string): string {
  switch (issue.code) {
    case "not-audio-sync":
      return tx("nodeRun.editPlanNoSyncResult")
    case "invalid-offset":
      return tx("nodeRun.editPlanInvalidOffset", { source: labelOf(issue.sourceId) })
    case "anchor-offset":
      return tx("nodeRun.editPlanMasterOffset", { source: labelOf(issue.sourceId), offset: issue.offsetMs })
    case "anchor-unmeasured":
      return tx("nodeRun.editPlanMasterUnmeasured", { source: labelOf(issue.sourceId) })
    case "weak-match":
      return issue.anchor
        ? tx("nodeRun.editPlanWeakMaster", { source: labelOf(issue.sourceId), confidence: issue.confidence })
        : tx("nodeRun.editPlanWeakMatch", { source: labelOf(issue.sourceId), confidence: issue.confidence })
    case "unmeasured":
      return tx("nodeRun.editPlanUnmeasured", { source: labelOf(issue.sourceId) })
    case "transcript-off-clock":
      return tx("nodeRun.editPlanTranscriptOffClock", { source: labelOf(issue.sourceId), master: labelOf(issue.masterId), offset: issue.offsetMs })
  }
}

/**
 * Why a Generate Image / Modify Image Run cannot use the video wired into its
 * Video Reference input (decided 2026-12-23), in the interface language, or
 * undefined when it can (or none is wired). The route's own rule
 * (`imageVideoReferenceProblem`), checked before anything is sent so a run on
 * several models is refused whole rather than model by model.
 */
export function videoReferenceRunError(
  label: string | undefined,
  args: { readonly models: readonly (string | undefined)[]; readonly videoUrls: readonly string[] | undefined; readonly masked?: boolean },
): string | undefined {
  const models = [...new Set(args.models.filter((m): m is string => typeof m === "string" && m.length > 0))]
  const problem = imageVideoReferenceProblem({ models, videoUrls: args.videoUrls ?? [], masked: args.masked })
  if (!problem) return undefined
  const text = imageVideoReferenceProblemText(problem, { multi: models.length > 1, label: (m) => catalogModelLabel(m) })
  return text ? nodeRunError(label, text.key, text.vars) : nodeRunText(label, problem.message)
}

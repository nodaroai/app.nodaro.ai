import { objectSegmentHoldCreditId, objectSegmentProblem, objectSegmentProblemText, objectSegmentRunSettings, objectSegmentWiredMarkedImage } from "@nodaro/render-rules"
import { applyPromptPolicies } from "../../lib/prompt-policy.js"
import { NB3_SEGMENT_MODEL_KEY } from "../../providers/kie/models.js"
import type { UnitPayload } from "../kit.js"
import { descriptor } from "./descriptor.generated.js"

/** The input a marked copy is wired into (unit.json): read off the image lane, never off the node's data. */
const MARKED_INPUT = "marked"

// The orchestrator payload: the video-queue job worker.ts runs, holding the row
// the route holds for the same settings (objectSegmentHoldCreditId). The wired
// image wins over the node's own (an upload on the node); the marked copy comes
// only from its input (the image lane, `unitInputs`). A run the route would
// refuse — no names and no marked copy, more than 6 names, a blank or
// over-long one, over-long instructions, a marked input wired to nothing — fails
// the node with the route's sentence, before anything is held: this path
// bypasses the route. The extra instructions are policed here, their assembly
// point on this lane (the unit's payload runs before the engine's own prompt
// step), as the route polices them. `model` names the provider model to the
// pickup's safety check, as the route's queue job does.
export const payload: UnitPayload = (kit) => {
  const marked = objectSegmentWiredMarkedImage(kit.resolvedInputs.unitInputs, MARKED_INPUT)
  if (marked.problem) throw new Error(marked.problem)
  const problem = objectSegmentProblem(kit.data, marked.url !== undefined)
  if (problem) throw new Error(objectSegmentProblemText(problem))
  const asked = {
    imageUrl: kit.resolvedInputs.imageUrl || kit.data.imageUrl,
    ...(marked.url ? { markedImageUrl: marked.url } : {}),
    ...objectSegmentRunSettings(kit.data),
  }
  // Only when there are instructions: policing none would make a policy's clause the whole prompt.
  const run = asked.prompt ? { ...asked, prompt: applyPromptPolicies({ prompt: asked.prompt, negativePrompt: "", kind: "image" }).prompt } : asked
  return kit.ffmpegResult(
    descriptor.type,
    { jobId: kit.jobId, ...run, model: NB3_SEGMENT_MODEL_KEY, usageLogId: kit.usageLogId },
    objectSegmentHoldCreditId(descriptor.type, run),
  )
}

import { fanOutTextFeedsPrompt, isFanOutUrlItem } from "@nodaro/shared/workflow"
import { linkLandsAs } from "@nodaro/render-rules"
import type { ResolvedInputs } from "../services/workflow-engine/types.js"

/** The words of a fan-out item, as the run's prompt: both `prompt` (what the wires
 *  bring) and `overridePrompt` (above a typed prompt). An item that is a link to a
 *  file writes nothing: the wire's own reading placed it on the input the wire is on
 *  (`resolveNodeInputs`). Caller handles REPEAT_PLACEHOLDER / provider sentinels
 *  before calling.
 *
 *  `lane` is where the DRIVING list is wired: the target node's type and the handle
 *  on it. It says whether a link is a file there (on Save to Collection's `in` it is
 *  the record, on Generate Text's prompt a page to read), and whether words are a
 *  prompt at all: on `negative`, `system-prompt`, an avatar's `script`, … they are
 *  not, and the wire's own reading delivered them. Omitted (older callers) = a prompt. */
export function overrideInputWithListItem(
  inputs: ResolvedInputs,
  item: string,
  lane?: { nodeType: string | null | undefined; targetHandle: string | null | undefined },
): void {
  // An empty cell overrides nothing — the row simply has no value for this input.
  if (item.trim().length === 0) return
  const { nodeType, targetHandle } = lane ?? { nodeType: undefined, targetHandle: "prompt" }
  if (isFanOutUrlItem(item) && linkLandsAs(item, { type: nodeType ?? "", handle: targetHandle }, true).file) return
  if (!lane || fanOutTextFeedsPrompt(nodeType, targetHandle)) {
    inputs.prompt = item
    inputs.overridePrompt = item
  }
}

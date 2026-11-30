import { tx } from "@/lib/i18n"
import { nodeRunText } from "./node-run-message"

/**
 * A video run refused by its model's route while its prompt is empty.
 *
 * The Run button's price for a model an admin may route is asked with a
 * stand-in prompt (`QUOTE_PROMPT_STAND_IN`, `lib/seedance-ref-quote.ts`): the
 * price never follows the prompt's words, so a node with an empty prompt shows
 * a price. The text-to-video lane, the Seedance edit and Seedance extend stop
 * an empty prompt before the run with their own message; the image-to-video
 * lane (Generate Video with a start frame, Image to Video) does not, because
 * on the default route an empty prompt runs (the model's own motion text), and
 * the editor cannot tell which route a model is on. So the refusal is named
 * here, where it arrives: a `route_cannot_take_request` with the route's
 * catch-all reason (`other`, whose sentence names no setting) for a run sent
 * with an empty prompt says the prompt is missing, in the words the
 * text-to-video lane's own check uses. Any other failure, a refusal that
 * already names its setting (a length, a size, a draft, a reference), or a run
 * with a prompt, is left as it was.
 */
export function namingMissingPrompt(err: unknown, prompt: string | undefined, label: string | undefined): unknown {
  if (prompt?.trim()) return err
  if (!(err instanceof Error)) return err
  const { code, reason } = err as Error & { code?: unknown; reason?: unknown }
  if (code !== "route_cannot_take_request" || reason !== "other") return err
  return Object.assign(new Error(nodeRunText(label, tx("nodeRun.noPromptTypeOneMention"))), err, { code, reason })
}

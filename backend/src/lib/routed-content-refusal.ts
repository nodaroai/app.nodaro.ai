/**
 * A routed run the route ended because it refused the run's CONTENT (the
 * route's poll answered `failed` with `code: "content_refused"`): the error the
 * job fails with, in the platform's own content-refusal words — the same
 * sentence, class and hint a refusal on the default provider gets — so the
 * person learns it was a content refusal, not a generic failure.
 *
 * Like every routed failure it is final and refunded (`deterministic`), never
 * resent and never sent to the default route (`routedFailure`), and nothing in
 * it says where the run ran. The route's own words are classified here and
 * never shown: they go to the server log and the route's ledger (admin-only).
 * It is the person's content, not a fault of the route, so it is not counted
 * toward the route's failure alert.
 */
import {
  classifyContentPolicyClass,
  CONTENT_POLICY_MESSAGES,
  copyrightSubjectOf,
  INPUT_COPYRIGHT_MESSAGES,
  isInputVideoRefusal,
  type ContentPolicyClass,
} from "../providers/kie/client.js"

/** The route's failure code for a refusal of content (the plugin contract's `PluginAlternateRoutePoll`). */
export const ROUTE_CONTENT_REFUSED_CODE = "content_refused"

/** A content refusal's words blaming the audio the model made ("the output audio may be related to copyright restrictions"). */
const GENERATED_AUDIO_RE = /\b(?:generated|output) audio\b/i
/** A content refusal's words naming the prompt. */
const PROMPT_RE = /\bprompts?\b/i

/** The class of a refusal the route named, from its words; `safety` when the words name none. */
function classOf(words: string): ContentPolicyClass {
  return classifyContentPolicyClass(words) ?? "safety"
}

export class RoutedContentRefusalError extends Error {
  /** A routed run's failure: final, refunded, never resent nor sent to the default route. */
  readonly routedFailure = true as const
  readonly deterministic = true as const
  /** The duck-typed content-block contract (`lib/safety-block.ts`, the plugin toolkit's `isContentPolicyError`). */
  readonly contentPolicy = true as const
  readonly contentPolicyClass: ContentPolicyClass
  /** The operator detail the job keeps: neutral, never the route's words. */
  readonly internalDetails: string
  readonly inputVideoRefused: boolean
  readonly inputImageRefused: boolean
  readonly promptRefused: boolean
  readonly audioRefused: boolean

  constructor(words: string) {
    const cls = classOf(words)
    const subject = cls === "copyright" ? copyrightSubjectOf(words) : null
    super(subject ? INPUT_COPYRIGHT_MESSAGES[subject] : CONTENT_POLICY_MESSAGES[cls])
    this.name = "RoutedContentRefusalError"
    this.contentPolicyClass = cls
    this.internalDetails = `The video model refused this for its content (${cls}).`
    this.inputVideoRefused = subject === "input_video" || isInputVideoRefusal(words)
    this.inputImageRefused = subject === "input_image"
    this.promptRefused = PROMPT_RE.test(words)
    this.audioRefused = GENERATED_AUDIO_RE.test(words)
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

/** True when a routed poll's failure is a refusal of content. */
export function isRouteContentRefusal(polled: { readonly code?: unknown } | null | undefined): boolean {
  return polled?.code === ROUTE_CONTENT_REFUSED_CODE
}

import type { NodaroClientCore } from "../core.js"

/**
 * Structured LLM output — `POST /v1/llm/structured` and its asynchronous
 * twin. The platform supplies the model lane, forced JSON-Schema output with
 * validation and error-fed retries, the job row and the credit lifecycle; the
 * caller supplies its own system prompt and schema (an app-owned vocabulary
 * the platform cannot know — Nodaro Studio's production plan is the first).
 */
export interface LlmStructuredInput {
  /** The system prompt (≤ 200,000 chars, `LLM_STRUCTURED_SYSTEM_MAX` in `@nodaro/shared`). */
  system: string
  /** The user turn (1–100,000 chars). */
  input: string
  /** A JSON Schema OBJECT (`type: "object"`, ≤ 64 KB, ≤ 20 levels) in the
   *  keyword subset the server converts — see the API guide. */
  jsonSchema: Record<string, unknown>
  /** Names the forced-output tool the provider sees (≤ 64 chars). */
  schemaName?: string
  llmModel?: string
  reasoningEffort?: string
  /** Invalid answers fed back with their error before the call fails (0–3, default 2). */
  maxRetries?: number
  /** Your app's slug — attribution only; `jobs.list({ origin })` finds the rows. */
  origin?: string
  advancedMode?: boolean
  temperature?: number
  maxTokens?: number
}

export interface LlmStructuredResult<T = unknown> {
  jobId: string
  output: T
  usage: { inputTokens: number; outputTokens: number }
}

export interface LlmStructuredJobInput extends LlmStructuredInput {
  /** Display label stored on the job (≤ 120 chars) — a run list's row title. */
  label?: string
  /** Draft FROM this video: the platform analyzes it first (`POST
   *  /v1/video-analysis`, a separate job you own) and appends the analysis
   *  to `input` before the LLM call. */
  videoUrl?: string
  /** Analysis options, handed to the analysis route unchanged (its tiers). */
  videoAnalysis?: { llmModel?: AnalyzeVideoInput["llmModel"] }
  /** Draft from THIS finished `video-analysis` job of yours instead of
   *  analyzing `videoUrl` again: no second analysis, no second analysis
   *  charge — a retry after a failed draft, another model, different
   *  notes. `videoUrl` may still ride beside it as the record of the source.
   *  422 when the job is not yours, does not exist, or is not a finished,
   *  readable video analysis (`analysis_not_found` / `not_analysis` /
   *  `analysis_failed` / `analysis_not_ready` / `invalid_analysis` — never a
   *  404, which means the route itself is absent). Not combinable with
   *  `videoAnalysis`. */
  analysisJobId?: string
}

/** `output_data` of an `llm-structured` job as it progresses: `stage` while
 *  running (`analyzing` only for movie runs), then the result. */
export interface LlmStructuredJobOutput<T = unknown> {
  stage?: "analyzing" | "drafting"
  output?: T
  inputTokens?: number
  outputTokens?: number
  analysisJobId?: string
  analysisCredits?: number
}

export type AnalyzeVideoInput = ({ videoUrl: string; youtubeUrl?: never } | { youtubeUrl: string; videoUrl?: never }) & {
  /** Smart requires a subscription. Choose Lite without a plan. */
  llmModel?: "smart" | "lite"
  /** Smart only. Also record how each person, place or object looks when that changes between scenes. */
  variations?: boolean
  /** With `variations`: a lasting visible state, such as soaked or muddy, counts as a look of its own. */
  stateLooks?: boolean
  musicVideo?: boolean
  translateSpeechToEnglish?: boolean
  translateOnScreenTextToEnglish?: boolean
  analysisFocus?: string
}

export interface VideoAnalysisPromptsInput {
  analysisJobId: string
  /** Confirm the quote for the selected source duration. Zero requests the free offer only. */
  promptQuoteCredits: number
  ranges?: { startSec: number; endSec: number }[]
  references?: ("character" | "location" | "object")[]
  targetSeconds?: number
  maxSeconds?: number
  instructions?: string
}

export interface VideoAnalysisPromptSet {
  /** Absolute end times on the output timeline, in milliseconds. */
  clips: { endMs: number; prompt: string }[]
  /** Present when `references` was requested: what each `@token` in the prompts stands for. */
  references?: VideoAnalysisPromptReference[]
}

/** One look of one person, place or object. Each look has a token of its own. */
export interface VideoAnalysisPromptReference {
  /** Written `@token` in the prompts. */
  token: string
  name: string
  category: "character" | "location" | "object"
  /** The token this is another look of. Make its picture from that one. */
  base?: string
  /** A complete description of this one state, ready to make a picture from. */
  description: string
  /** Zero-based indexes into `clips`. Empty for a base that only its other looks need. */
  clips: number[]
  /** Where it appears on the output timeline, in milliseconds. */
  spans: [number, number][]
  /** The entity, and its non-default look, in the analysis. */
  source?: { slotId: string; variationId?: string }
}

export class LlmResource {
  constructor(private client: NodaroClientCore) {}

  /** Analyze once. Reuse the completed job for multiple prompt sets. */
  analyzeVideo(input: AnalyzeVideoInput): Promise<{ jobId: string }> {
    return this.client.request("POST", "/v1/video-analysis", { body: { ...input, llmModel: input.llmModel ?? "smart" } })
  }

  /** Poll jobs.getStatus for output_data.output (VideoAnalysisPromptSet). */
  videoAnalysisPrompts(input: VideoAnalysisPromptsInput): Promise<{ jobId: string }> {
    return this.client.request("POST", "/v1/video-analysis/prompts", { body: input })
  }

  /**
   * Synchronous forced-schema completion (`POST /v1/llm/structured`). A
   * slow route: it waits 95 s by default (see "Time limits" in the SDK
   * reference), but a call can run several minutes. For a long one use
   * {@link LlmResource.structuredJob}, or a larger `timeoutMs` on a
   * deployment that lets a request wait that long.
   */
  structured<T = unknown>(input: LlmStructuredInput): Promise<LlmStructuredResult<T>> {
    return this.client.request<LlmStructuredResult<T>>("POST", "/v1/llm/structured", { body: input })
  }

  /**
   * The same call as a job (`POST /v1/llm/structured/jobs`): answers `{ jobId }`
   * at once. Poll `jobs.getStatus(jobId)` — `output_data` is an
   * {@link LlmStructuredJobOutput}; `error_message` says why a run failed.
   * `jobs.list({ type: "llm-structured", origin })` finds every run later.
   * Throws `NotFoundError` on a platform that predates the route. An instance
   * that proxies its LLM calls to nodaro.ai answers `503 provider_unavailable`
   * permanently — the SDK surfaces that as a generic `NodaroError` with the
   * same code; treat it as unavailable here, not as transient.
   */
  structuredJob(input: LlmStructuredJobInput): Promise<{ jobId: string }> {
    return this.client.request<{ jobId: string }>("POST", "/v1/llm/structured/jobs", { body: input })
  }
}

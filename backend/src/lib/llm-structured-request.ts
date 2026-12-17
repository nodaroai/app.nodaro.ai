/**
 * The structured-LLM request, shared by POST /v1/llm/structured (synchronous),
 * POST /v1/llm/structured/jobs (asynchronous) and the `llm-structured` worker:
 * the body schema, the pre-flight that refuses before any money moves, the
 * stored `input_data` projection, and the ONE completion call. A route or
 * worker that re-implemented any of these would drift from the others.
 */
import { createHash } from "node:crypto"
import { z, type ZodType } from "zod"
import {
  buildLlmCreditIdentifier,
  getLlmModel,
  LLM_FEATURE_DEFAULTS,
  LLM_MODEL_IDS,
  LLM_REASONING_EFFORTS,
  type LlmModelDef,
} from "@nodaro/shared/llm-models"
import {
  LLM_STRUCTURED_SYSTEM_MAX,
  LLM_TEXT_INPUT_MAX,
} from "@nodaro/shared/models"
import { VIDEO_ANALYSIS_MAX_DURATION_SEC } from "@nodaro/shared/credits"
import { stripDerivedAnalysisFields, type VideoAnalysisResult } from "@nodaro/shared/video"
import { llmCompleteStructured, LLM_MAX_LANES_PER_CALL, LLM_STRUCTURED_DIRECT_BACKUP_ASKS, type LlmRequest, type StructuredLlmOutput } from "./llm-client.js"
// Re-exported: the structured routes size their hold with it.
export { plannedStructuredCall } from "./llm-metered-route.js"
import { LLM_ADVANCED_SHAPE, advancedModeError, resolveLlmParams } from "./llm-advanced-mode.js"
import { buildJobInputData } from "./job-input-data.js"
import { clientOriginSchema } from "./client-origin-schema.js"

/** Serialized ceiling for the caller's JSON Schema — large enough for a
 *  20-scene authoring format with descriptions, small enough that a rejected
 *  body is never a 64 KB-per-row storage problem. */
export const JSON_SCHEMA_MAX_BYTES = 64 * 1024

/**
 * Nesting ceiling for the caller's JSON Schema, counted as RAW container
 * nesting of the parsed body.
 *
 * The bound that matters is recursion, not size — 64 KB of `{"a":{"a":…`
 * nests ~10,000 deep, and both `z.fromJSONSchema` and the depth walk itself
 * recurse. 20 stops that while leaving real headroom: the deepest REAL schema
 * we know of is Nodaro Studio's production format, whose rendered document
 * measures 11 at v1, 13 for the studio-shaped fixture in the schema tests, and
 * 18 at plan version 3 (the dependency vocabulary under
 * `sequenceRecommendations`) — two levels of headroom, pinned on the studio side.
 */
export const JSON_SCHEMA_MAX_DEPTH = 20

/**
 * Per-request timeout for the forced-schema call (Task 3 passes it to
 * `llmCompleteStructured`).
 *
 * A forced-schema call carries a rendered catalog legend in and up to
 * `maxTokens` out — several minutes of generation on a premium model. The
 * client's 120 s default (`llm/params.ts` `LLM_TIMEOUT_MS`, applied at
 * `effectiveTimeout`; KIE's is 300 s, `KIE_LLM_TIMEOUT_MS`) aborts the very workload this route exists for: studio's
 * planner sends a ≈12-18k-token system prompt with `maxTokens: 16384`, and a
 * 20-scene plan is ≈12k output tokens. The Lottie worker raised its own for the
 * same reason (`workers/handlers/motion-graphics-lottie.ts`). The route answers
 * synchronously, so this is also the ceiling on how long a client waits.
 */
export const STRUCTURED_LLM_TIMEOUT_MS = 240_000

/**
 * Ceiling on the caller's `maxRetries` — named, because two things read it: the
 * body schema below, and the reconciliation threshold that has to outlast the
 * worst case it implies ({@link STRUCTURED_LLM_MAX_RUNTIME_MS}).
 */
export const STRUCTURED_LLM_MAX_RETRIES = 3

/**
 * The longest ONE `POST /v1/llm/structured` call can legitimately occupy its
 * job row — the bound the reconciliation sweep must not undercut.
 *
 * Three multipliers, each already a constant here or in the client:
 *  - `STRUCTURED_LLM_MAX_RETRIES + 1` validation attempts. A retry re-asks a
 *    provider that ANSWERED, so every one is a fresh call with a fresh budget.
 *  - `LLM_MAX_LANES_PER_CALL` lanes per attempt — `llmComplete` falls back from
 *    the primary lane to one alternate, and each lane reads `timeoutMs` again.
 *  - `STRUCTURED_LLM_TIMEOUT_MS`, this route's per-lane budget.
 * Plus `LLM_STRUCTURED_DIRECT_BACKUP_ASKS` single-lane asks: a call whose KIE
 * prompt-JSON answers never validated (a Claude model, or a `kieSchemaInPrompt`
 * Gemini one) asks its direct lane once more.
 *
 * It is a BUDGET, not a measurement: a real draft answers in under a minute
 * (the studio Director's 20-scene plan measured ~50 s). But a call that spends
 * every attempt on both lanes is the route doing exactly what it is configured
 * to do, and it can still succeed on the last one — so it is legitimate
 * runtime, and a reconciliation sweep that fires inside it kills a live job.
 */
export const STRUCTURED_LLM_MAX_RUNTIME_MS =
  ((STRUCTURED_LLM_MAX_RETRIES + 1) * LLM_MAX_LANES_PER_CALL + LLM_STRUCTURED_DIRECT_BACKUP_ASKS) * STRUCTURED_LLM_TIMEOUT_MS

/** How much of an oversized text field the job row keeps verbatim. */
const TEXT_HEAD_CHARS = 500

/**
 * Combinators the caller's schema may not carry at its ROOT.
 *
 * Two independent reasons, either one sufficient. The Anthropic tool lane
 * refuses them outright — `input_schema does not support oneOf, allOf, or
 * anyOf at the top level` (measured 2026-09-10 against `claude-fable-5`). And
 * the conversion below turns a root combinator into a Zod intersection that
 * `llmCompleteStructured` renders back as a type-less `allOf`, which every
 * lane then rejects (`tools.0.custom.input_schema.type: Field required`).
 * Before this check such a schema cleared the `type: "object"` refinement,
 * reserved credits, 400'd on the direct lane, fell back to KIE and burned
 * three attempts on whatever came back — the 2026-09-10 Studio Director
 * outage. Below the root the same keywords convert and serve fine.
 */
export const ROOT_COMBINATORS = ["anyOf", "oneOf", "allOf"] as const

/**
 * Nesting depth of a parsed JSON value — a scalar is 0, `{}` / `[]` is 1.
 *
 * Recursion stops at `limit` rather than at the stack: the only question a
 * caller asks is "deeper than the ceiling?", so answering `limit` for anything
 * beyond it is a complete answer at a bounded cost.
 */
export function jsonSchemaDepth(value: unknown, limit: number = JSON_SCHEMA_MAX_DEPTH + 1): number {
  if (limit <= 0) return 0
  if (Array.isArray(value)) {
    let deepest = 0
    for (const item of value) deepest = Math.max(deepest, jsonSchemaDepth(item, limit - 1))
    return deepest + 1
  }
  if (value !== null && typeof value === "object") {
    let deepest = 0
    for (const nested of Object.values(value)) deepest = Math.max(deepest, jsonSchemaDepth(nested, limit - 1))
    return deepest + 1
  }
  return 0
}

/** Row-safe stand-in for a text field too big to store whole: the digest, the
 *  size, and enough head to recognise the prompt in the admin job view. */
export function digestText(text: string): { sha256: string; chars: number; head: string } {
  return {
    sha256: createHash("sha256").update(text).digest("hex"),
    chars: text.length,
    head: text.slice(0, TEXT_HEAD_CHARS),
  }
}

/**
 * Convert the caller's JSON Schema into the Zod schema `llmCompleteStructured`
 * validates against.
 *
 * `z.fromJSONSchema` (semi-experimental in zod 4.4) THROWS on a keyword it
 * cannot represent — `not`, `if`/`then`/`else`, `dependent*`, an external
 * `$ref` — so the conversion is the route's last validation gate rather than a
 * runtime hazard: a schema it refuses is a 400 carrying the converter's own
 * sentence, never a 500.
 *
 * NOT converted and NOT rejected: an `anyOf` of bare `required` branches (the
 * at-least-one-of idiom) is accepted, but zod turns those branches into a
 * schema that constrains nothing (measured on 4.4.3: a ZodIntersection whose
 * union branch accepts `{}`), so the constraint vanishes silently rather than
 * throwing. The route's schema is therefore deliberately WEAKER than a client's
 * own validator, and cross-field rules belong on the client. Pinned by
 * `__tests__/llm-structured-schema.test.ts` so a zod upgrade cannot change it
 * unnoticed.
 */
export function convertJsonSchema(
  jsonSchema: Record<string, unknown>,
): { schema: ZodType } | { error: string } {
  try {
    return { schema: z.fromJSONSchema(jsonSchema as Parameters<typeof z.fromJSONSchema>[0]) }
  } catch (err) {
    const detail = err instanceof Error ? err.message : "unknown error"
    return { error: `jsonSchema could not be converted: ${detail}` }
  }
}

export const llmStructuredBody = z.object({
  /** The caller's system prompt: its own vocabulary, which grows with its
   *  catalogs (Studio's production format is close to 100k chars), so it has a
   *  ceiling of its own, twice the LLM text ceiling `input` keeps. The prompt
   *  is stored as a digest (`structuredJobInputData`), never whole. */
  system: z.string().max(LLM_STRUCTURED_SYSTEM_MAX),
  input: z.string().min(1).max(LLM_TEXT_INPUT_MAX),
  jsonSchema: z
    .record(z.string(), z.unknown())
    .refine((schema) => schema.type === "object", {
      message: 'jsonSchema must declare type "object"',
    })
    .refine((schema) => !ROOT_COMBINATORS.some((keyword) => keyword in schema), {
      message: `jsonSchema must not carry ${ROOT_COMBINATORS.join(", ")} at the top level (a forced-tool schema root must be a plain object; nest the alternative under a property instead)`,
    })
    .refine((schema) => Buffer.byteLength(JSON.stringify(schema), "utf8") <= JSON_SCHEMA_MAX_BYTES, {
      message: `jsonSchema must serialize to at most ${JSON_SCHEMA_MAX_BYTES} bytes`,
    })
    .refine((schema) => jsonSchemaDepth(schema) <= JSON_SCHEMA_MAX_DEPTH, {
      message: `jsonSchema must nest at most ${JSON_SCHEMA_MAX_DEPTH} levels deep`,
    }),
  /** Names the forced-output tool the provider sees; aids nothing else. */
  schemaName: z.string().max(64).optional(),
  llmModel: z.enum(LLM_MODEL_IDS as [string, ...string[]]).optional(),
  reasoningEffort: z.enum(LLM_REASONING_EFFORTS).optional(),
  /** Invalid answers fed back to the model with their validation error before
   *  the call fails. `llmCompleteStructured`'s own default is 2. */
  maxRetries: z.number().int().min(0).max(STRUCTURED_LLM_MAX_RETRIES).default(2),
  /** Originating client app slug ('studio', …) — attribution only. The one
   *  slug rule every job-creating route applies (`clientOriginSchema`). */
  origin: clientOriginSchema.optional(),
  ...LLM_ADVANCED_SHAPE,
})

export type LlmStructuredBody = z.infer<typeof llmStructuredBody>

export type PreparedStructuredRequest =
  | { ok: true; model: LlmModelDef; schema: ZodType; modelIdentifier: string }
  | { ok: false; status: 400; error: { code: string; message: string } }

/**
 * Everything that can be refused BEFORE a row or a reservation exists:
 * model resolution, Advanced-mode legality, the output cap, schema
 * conversion — and the credit id the request bills under.
 */
export function prepareStructuredRequest(body: LlmStructuredBody): PreparedStructuredRequest {
  // No `llm-structured` entry in LLM_FEATURE_DEFAULTS: the route is generic
  // and has no opinion about the task, so it borrows the generic chat
  // default. Billing is a separate axis and uses its OWN feature id below.
  const llmModelId = body.llmModel ?? LLM_FEATURE_DEFAULTS["llm-chat"]
  const model = getLlmModel(llmModelId)
  if (!model) {
    return { ok: false, status: 400, error: { code: "validation_error", message: "Unknown llmModel" } }
  }
  const advancedError = advancedModeError(body, model.id)
  if (advancedError) return { ok: false, status: 400, error: advancedError }
  // `deriveParams` floors the output cap UP when reasoning shares the
  // budget but never clamps it DOWN, so an over-cap value would reach the
  // vendor and be rejected there — after the credits are reserved. Refuse
  // it here, where nothing has been spent.
  if (body.maxTokens !== undefined && body.maxTokens > model.maxOutputTokens) {
    return {
      ok: false,
      status: 400,
      error: {
        code: "validation_error",
        message: `maxTokens ${body.maxTokens} exceeds the ${model.id} output limit of ${model.maxOutputTokens}`,
      },
    }
  }
  const converted = convertJsonSchema(body.jsonSchema)
  if ("error" in converted) {
    return { ok: false, status: 400, error: { code: "validation_error", message: converted.error } }
  }
  // The OUTPUT invariant, checked where the sync route, the jobs route and the
  // worker meet: what `llmCompleteStructured` renders for the provider must
  // still be an object schema. The body refinement above names the three root
  // keywords for a clear message; this catches every spelling of the same
  // thing (a root `$ref` into a `$defs` combinator, a future zod rendering) and
  // it is the check the worker runs for a job enqueued before the body rule
  // existed — so such a job fails with THIS sentence, not after three paid
  // attempts on a provider 400.
  if (renderProviderSchema(converted.schema).type !== "object") {
    return {
      ok: false,
      status: 400,
      error: {
        code: "validation_error",
        message: "jsonSchema must convert to an object schema — a root anyOf/oneOf/allOf (even through $ref) renders without its type and no provider lane can take it; nest the alternatives under a property",
      },
    }
  }
  return {
    ok: true,
    model,
    schema: converted.schema,
    // The TIER credit id — what a reservation under the rollback bills
    // (`LLM_TIER_PRICING_ROLLBACK`). A metered run is charged under
    // `llm-structured:<model>` instead, which `reserveLlmCall` derives and
    // returns as `chargeId`.
    modelIdentifier: buildLlmCreditIdentifier("llm-structured", llmModelId, body.reasoningEffort, body.advancedMode),
  }
}

/** The provider-facing render of a converted schema — the exact call
 *  `llmCompleteStructured` makes (llm-client.ts), so the pre-flight judges the
 *  bytes the provider will see, not the caller's spelling of them. */
export function renderProviderSchema(schema: ZodType): Record<string, unknown> {
  const rendered = z.toJSONSchema(schema, { target: "draft-7", unrepresentable: "any", io: "input" }) as Record<string, unknown>
  delete rendered.$schema
  return rendered
}

export type StructuredCompletionBody = Pick<
  LlmStructuredBody,
  "system" | "schemaName" | "reasoningEffort" | "maxRetries" | "maxTokens" | "advancedMode" | "temperature"
>

/**
 * The request the one completion call sends, BEFORE the structured client adds
 * the forced schema — built once, so the metered hold
 * ({@link plannedStructuredCall}) and the call are sized from the same object.
 */
export function structuredCompletionRequest(
  body: StructuredCompletionBody,
  prepared: { model: { id: string } },
  input: LlmRequest["messages"][number]["content"],
): LlmRequest {
  return {
    modelId: prepared.model.id,
    system: body.system,
    messages: [{ role: "user", content: input }],
    reasoningEffort: body.reasoningEffort,
    timeoutMs: STRUCTURED_LLM_TIMEOUT_MS,
    // The caller's maxTokens is the DEFAULT, not an Advanced-only lever: a
    // generic route has no tuned literal of its own to protect, and a bare
    // resolveLlmParams(body) would discard the value outside Advanced mode.
    ...resolveLlmParams(body, { maxTokens: body.maxTokens }),
  }
}

/** The one completion call. `input` is passed separately because the async
 *  worker composes it (caller text + analysis) after the body was stored. */
export function runStructuredCompletion(
  body: StructuredCompletionBody,
  prepared: { model: { id: string }; schema: ZodType },
  input: LlmRequest["messages"][number]["content"],
): Promise<StructuredLlmOutput<unknown>> {
  return llmCompleteStructured(
    structuredCompletionRequest(body, prepared, input),
    prepared.schema,
    { schemaName: body.schemaName, maxRetries: body.maxRetries },
  )
}

/**
 * Characters one second of analyzed video adds to a drafted prompt — a SEED
 * (D5), measured for real by `scripts/measure-llm-typical-usage.ts` (Task 17).
 */
export const LLM_ANALYSIS_CHARS_PER_SECOND = 100

/**
 * The caller's input + the analysis, in the ONE compact form the
 * `llm-structured` worker drafts from (its `composeAnalysisInput`; a test
 * holds the two byte-identical). Compact, not pretty-printed.
 */
export function composeStructuredAnalysisInput(input: string, analysis: VideoAnalysisResult): string {
  return `${input}\n\n${JSON.stringify(stripDerivedAnalysisFields(analysis))}`
}

/**
 * D5 — how many characters a jobs-route draft adds to the caller's input from
 * its video analysis, for the metered hold:
 *  - with `analysisJobId`: exactly what the reused analysis (already parsed by
 *    the route's precheck) adds to the input the worker composes;
 *  - with `videoUrl`: the analysis does not exist yet — the route holds BEFORE
 *    the child is created (spec D16), so the duration bucket is unknown — so
 *    the longest analysis, `VIDEO_ANALYSIS_MAX_DURATION_SEC` (600 s), ×
 *    {@link LLM_ANALYSIS_CHARS_PER_SECOND}. The settle charges the actual (D1);
 *  - neither: 0.
 * The analysis child keeps its own fixed video-analysis price.
 */
export function llmStructuredVideoBound(
  body: { input: string; videoUrl?: string; analysisJobId?: string },
  reusedAnalysis?: VideoAnalysisResult,
): { extraChars: number } {
  if (body.analysisJobId && reusedAnalysis) {
    return { extraChars: composeStructuredAnalysisInput(body.input, reusedAnalysis).length - body.input.length }
  }
  if (body.videoUrl) return { extraChars: VIDEO_ANALYSIS_MAX_DURATION_SEC * LLM_ANALYSIS_CHARS_PER_SECOND }
  return { extraChars: 0 }
}

/**
 * The `jobs.input_data` projection: the body minus the two things not to
 * store per row — a system prompt of up to 200k chars and a 64 KB schema. The digest
 * identifies the prompt, the head makes it recognisable in the admin job
 * view; the schema's name and size answer "what config produced this".
 * `resolvedModel` is the model the call runs — the prepared request's, the
 * chat default included when the body names none.
 */
export function structuredJobInputData(
  body: LlmStructuredBody,
  prepared: { readonly model: { readonly id: string } },
  type: string = "llm-structured",
): Record<string, unknown> & { type: string } {
  return {
    ...buildJobInputData(body, type),
    resolvedModel: prepared.model.id,
    system: digestText(body.system),
    jsonSchema: {
      name: body.schemaName ?? null,
      bytes: Buffer.byteLength(JSON.stringify(body.jsonSchema), "utf8"),
    },
  }
}

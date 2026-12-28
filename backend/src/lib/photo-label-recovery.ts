import type { FastifyRequest } from "fastify"
import type { LlmRequest, LlmResponse } from "./llm-client.js"
import { LlmAdvancedModeUnavailableError, LlmLaneError } from "./llm-errors.js"
import { isPhotoLabelChild } from "./job-submission-context.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import { throwIfJobCancelled } from "./job-cancellation.js"
import { watchSyncLlmCall } from "./sync-call-watch.js"

/**
 * One internal read, one reservation, one settlement. Only an explicit direct
 * provider refusal can trigger another send. Never retry ambiguous transport
 * failures, moderation refusals, wallet failures or malformed model answers.
 */
export async function completeWithLabelRecovery(
  req: FastifyRequest, request: LlmRequest, complete: (input: LlmRequest) => Promise<LlmResponse>,
): Promise<LlmResponse> {
  try {
    return await complete(request)
  } catch (err) {
    if (!(err instanceof LlmAdvancedModeUnavailableError ||
        (err instanceof LlmLaneError && err.lane === "direct" && (err.httpStatus === 429 || err.httpStatus === 503)))) throw err
    if (request.modelId !== "gemini-3.8-flash" || !request.advancedMode || request.requireLane !== "direct" ||
        request.messages.length !== 1 || !isPhotoLabelChild(req)) throw err
    const recover = getPluginServices().alternateRoutes?.photoLabels
    const message = request.messages[0]
    if (!recover || message?.role !== "user" || !Array.isArray(message.content)) throw err
    const blocks = message.content
    const last = blocks.at(-1)
    const refs = blocks.slice(0, -1)
    if (last?.type !== "text" || refs.length < 1 || refs.length > 5 || !refs.every(ref => ref.type === "image")) throw err

    await throwIfJobCancelled()
    const { prefetchAsBase64 } = await import("./anthropic-image.js")
    const photos = await Promise.all(refs.map(ref => prefetchAsBase64(ref.url)))
    if (!photos.every(photo => photo.type === "image_base64")) throw err
    await throwIfJobCancelled()
    const model = request.modelId
    // Watched as the client's own calls are: this one goes to a supplier around them, for the same job.
    const result = await watchSyncLlmCall(() => recover({
      model, system: request.system, text: last.text, maxTokens: request.maxTokens ?? 4096,
      images: photos.map(photo => `data:${photo.mediaType};base64,${photo.data}`),
    }))
    if (!result) throw err
    return { ...result, model: request.modelId, lane: "alternate" }
  }
}

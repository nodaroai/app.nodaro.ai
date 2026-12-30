import type { FastifyRequest } from "fastify"
import type { LlmRequest, LlmResponse } from "./llm-client.js"
import { LlmContentRefusalError } from "./llm-errors.js"
import { isRemixShotChild } from "./job-submission-context.js"
import { getPluginServices } from "./private-plugins/services-registry.js"
import { throwIfJobCancelled } from "./job-cancellation.js"
import { restrictedInputKey } from "./content-restriction-gate.js"
import { watchSyncLlmCall } from "./sync-call-watch.js"

export class RemixRefusal extends LlmContentRefusalError {}

const model = "gpt-6.2-sol"

/** Shared by the single metered read and the covered rewrite after a paid audio read. */
export async function readRemixShots(input: { system: string; text: string; imageUrls: string[] }) {
  const read = getPluginServices().alternateRoutes?.remixShots
  if (!read || !input.imageUrls.length || input.imageUrls.length > 5) return null
  await throwIfJobCancelled()
  if (await restrictedInputKey({ referenceImageUrls: input.imageUrls })) return "blocked" as const
  const { prefetchAsBase64 } = await import("./anthropic-image.js")
  const refs = await Promise.all(input.imageUrls.map(url => prefetchAsBase64(url)))
  if (!refs.every(ref => ref.type === "image_base64")) return null
  await throwIfJobCancelled()
  // Watched as the text client's own calls are: this one goes to a supplier around it, for the same job.
  return watchSyncLlmCall(() => read({ model, system: input.system, text: input.text, maxTokens: 16384,
    images: refs.map(ref => `data:${ref.mediaType};base64,${ref.data}`) }))
}

export async function completeRemixShots(
  req: FastifyRequest, request: LlmRequest, complete: (input: LlmRequest) => Promise<LlmResponse>,
): Promise<LlmResponse> {
  if (!isRemixShotChild(req)) return complete(request)
  const message = request.messages[0]
  const unavailable = new Error("The shot list could not be written. Please try again.")
  if (request.modelId !== model || request.messages.length !== 1 || message?.role !== "user" ||
      !Array.isArray(message.content) || request.maxTokens !== 16384) throw unavailable
  const last = message.content.at(-1)
  const refs = message.content.slice(0, -1)
  if (last?.type !== "text" || !refs.every(ref => ref.type === "image")) throw unavailable
  const result = await readRemixShots({ system: request.system, text: last.text, imageUrls: refs.map(ref => ref.url) })
  if (!result) throw unavailable
  if (result === "blocked") throw new RemixRefusal("Content refused", {
    inputTokens: 0, outputTokens: 0, complete: false,
  }, "alternate")
  return { ...result, model, lane: "alternate" }
}

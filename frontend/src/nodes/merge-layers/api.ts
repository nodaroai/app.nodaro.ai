import { apiJson } from "@/lib/api"
import type { LayerMergeRunSettings } from "@nodaro/render-rules"

/**
 * What a run sends: the base picture, the layer data (a list of entries, as
 * Split into Layers' Layer data output gives it) and its settings, as the
 * route reads them (backend/src/nodes/merge-layers/route.ts).
 */
export type MergeLayersRequest = { readonly imageUrl: string; readonly layerData: readonly unknown[] } & LayerMergeRunSettings

/** Start a Merge Layers job (POST /v1/merge-layers); the editor polls it. `idempotencyKey` is the press's own: the same request sent again starts nothing new. */
export async function mergeLayersApi(req: MergeLayersRequest, userId?: string, idempotencyKey?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { ...req }
  if (userId) body.userId = userId
  return apiJson("/v1/merge-layers", { body, workflowId: true, label: "apiErr.startMergeLayers", idempotencyKey })
}

import { apiJson } from "@/lib/api"
import type { LayerSplitRunSettings } from "@nodaro/render-rules"

/**
 * What a run sends: the image and its settings, as the route reads them
 * (backend/src/nodes/split-into-layers/route.ts) — Seedream 5.5's Max layers
 * and size, or Nano Banana 3's `provider` and resolution, with its aspect
 * ratio, layer count and layer descriptions when set; the description only
 * when there is one (`layerSplitRunSettings`).
 */
export type SplitIntoLayersRequest = { readonly imageUrl: string } & LayerSplitRunSettings

/** Start a Split into Layers job (POST /v1/split-into-layers); the editor polls it. */
export async function splitIntoLayersApi(req: SplitIntoLayersRequest, userId?: string): Promise<{ jobId: string }> {
  const { prompt, ...rest } = req
  const body: Record<string, unknown> = { ...rest }
  if (prompt) body.prompt = prompt
  if (userId) body.userId = userId
  return apiJson("/v1/split-into-layers", { body, workflowId: true, label: "apiErr.startSplitIntoLayers" })
}

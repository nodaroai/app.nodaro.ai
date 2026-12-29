import { apiJson } from "@/lib/api"
import type { MeshTextureRunSettings } from "@nodaro/render-rules"

/**
 * What a run sends: the model to texture, the photos, each under its view's
 * field (the front one always), and its settings as the route reads them
 * (backend/src/nodes/texture-a-mesh/route.ts), the UV setting only when set
 * (`meshTextureRunSettings`).
 */
export type TextureAMeshRequest = { readonly meshUrl: string; readonly frontImageUrl: string } & Readonly<Record<string, unknown>> & MeshTextureRunSettings

/**
 * Start a Texture a Mesh job (POST /v1/texture-a-mesh); the editor polls it.
 * `idempotencyKey` is one press's key: the same request sent again (a retry
 * after a lost answer) is answered with the job the first one started.
 */
export async function textureAMeshApi(req: TextureAMeshRequest, userId?: string, idempotencyKey?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { ...req }
  if (userId) body.userId = userId
  return apiJson("/v1/texture-a-mesh", { body, workflowId: true, label: "apiErr.startTextureMesh", ...(idempotencyKey ? { idempotencyKey } : {}) })
}

import { apiJson } from "@/lib/api"
import type { ImageModel3dRunSettings } from "@nodaro/render-rules"

/**
 * What a run sends: the photos, each under its view's field (the front one
 * always), and its settings as the route reads them
 * (backend/src/nodes/image-to-3d/route.ts), the face count and the geometry
 * detail only when set (`imageModel3dRunSettings`).
 */
export type ImageTo3dRequest = { readonly frontImageUrl: string } & Readonly<Record<string, unknown>> & ImageModel3dRunSettings

/** Start an Image to 3D job (POST /v1/image-to-3d); the editor polls it. */
export async function imageTo3dApi(req: ImageTo3dRequest, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { ...req }
  if (userId) body.userId = userId
  return apiJson("/v1/image-to-3d", { body, workflowId: true, label: "apiErr.startImageTo3d" })
}

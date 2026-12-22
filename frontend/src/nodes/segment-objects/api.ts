import { apiJson } from "@/lib/api"
import type { ObjectSegmentRunSettings } from "@nodaro/render-rules"

/**
 * What a run sends: the picture, its marked copy when one is wired, and its
 * settings as the route reads them (backend/src/nodes/segment-objects/route.ts):
 * the object names and the extra instructions only when set
 * (`objectSegmentRunSettings`).
 */
export type SegmentObjectsRequest = { readonly imageUrl: string; readonly markedImageUrl?: string } & ObjectSegmentRunSettings

/** Start a Segment Objects job (POST /v1/segment-objects); the editor polls it. */
export async function segmentObjectsApi(req: SegmentObjectsRequest, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { ...req }
  if (userId) body.userId = userId
  return apiJson("/v1/segment-objects", { body, workflowId: true, label: "apiErr.startSegmentObjects" })
}

import { apiJson } from "@/lib/api"

/** Start a Remove FX run (POST /v1/suno-remove-fx) on one audio file; the editor polls it. */
export async function sunoRemoveFxApi(audioUrl: string, userId?: string): Promise<{ jobId: string }> {
  const body: Record<string, unknown> = { audioUrl }
  if (userId) body.userId = userId
  return apiJson("/v1/suno-remove-fx", { body, workflowId: true, label: "apiErr.startSunoRemoveFx" })
}

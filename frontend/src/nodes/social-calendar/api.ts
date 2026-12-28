import type { SocialCalendarRunBody } from "@nodaro/render-rules"
import { apiJson } from "@/lib/api"

/** Start a Calendar run (POST /v1/social-calendar, backend/src/nodes/social-calendar/route.ts); the editor polls it. */
export async function socialCalendarApi(body: SocialCalendarRunBody & { readonly runId: string }): Promise<{ jobId: string }> {
  return apiJson("/v1/social-calendar", { body: { ...body }, workflowId: true, label: "apiErr.startSocialCalendar" })
}

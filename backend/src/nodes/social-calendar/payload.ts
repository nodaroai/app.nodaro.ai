// The orchestrator payload: the video-queue job worker.ts runs. The run's rules
// are the ones the editor's run applies (socialCalendarRunInputs,
// @nodaro/render-rules), checked here because this path skips the route's Zod.
import { SOCIAL_CALENDAR_PROBLEM_TEXT, socialCalendarRunInputs } from "@nodaro/render-rules"
import { safeUrlSchema } from "../../lib/url-validator.js"
import type { UnitPayload } from "../kit.js"

export const payload: UnitPayload = (kit) => {
  const run = socialCalendarRunInputs(kit.resolvedInputs.unitInputs, kit.data, {
    wiredText: kit.resolvedInputs.prompt,
    fetchable: (url) => safeUrlSchema.safeParse(url).success,
  })
  if ("problem" in run) throw new Error(SOCIAL_CALENDAR_PROBLEM_TEXT[run.problem])
  return kit.ffmpegResult("social-calendar", { jobId: kit.jobId, ...run.body, usageLogId: kit.usageLogId })
}

/**
 * `scheduled_posts.group_id` (migration 999018) until it reaches the database:
 * the marker for everything that migration adds (undated drafts, groups, the
 * kept account names, `social_connections.posting_hours`). Absent means those
 * are answered "not available yet"; one dated post is scheduled as before.
 */
import { optionalTableColumn } from "./jobs-optional-column.js"

const column = optionalTableColumn("scheduled_posts", "group_id")

export const socialCalendarReady = (): boolean => column.present()
/** Asked by a process that does not watch (the job worker): what is known, else the database now. */
export const socialCalendarExists = async (): Promise<boolean> => column.present() || column.probe()
export const watchSocialCalendar = (): void => column.watch()
export const setSocialCalendarReadyForTests = (value: boolean): void => column.setPresentForTests(value)

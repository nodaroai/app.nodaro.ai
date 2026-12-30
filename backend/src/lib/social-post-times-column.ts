/**
 * `scheduled_posts.time_choice` until it reaches the database: the marker for
 * everything migration 999114 adds. Absent means times are recommended as
 * usual, and neither the audience nor how a time was chosen is kept.
 */
import { optionalTableColumn } from "./jobs-optional-column.js"

const column = optionalTableColumn("scheduled_posts", "time_choice")

export const socialPostTimesReady = (): boolean => column.present()
export const watchSocialPostTimes = (): void => column.watch()
export const setSocialPostTimesReadyForTests = (value: boolean): void => column.setPresentForTests(value)

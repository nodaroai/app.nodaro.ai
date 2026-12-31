/**
 * Nodaro Chat on a Facebook Page (migration 999131: `ig_autoreply_pages`,
 * `ig_autoreply_rules.channel`, `ig_autoreply_sends.channel`) until it reaches
 * the database: absent means "not available yet". The one migration adds all
 * three, so one probe of the rules' new column stands for them.
 */
import { optionalTableColumn } from "./jobs-optional-column.js"

const column = optionalTableColumn("ig_autoreply_rules", "channel")

export const autoreplyFacebookReady = (): boolean => column.present()
export const watchAutoreplyFacebook = (): void => column.watch()
export const setAutoreplyFacebookReadyForTests = (value: boolean): void => column.setPresentForTests(value)

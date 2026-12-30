/** `social_connections.collab_accept_from` (migration 999113) until it reaches the database: absent means "not available yet". */
import { optionalTableColumn } from "./jobs-optional-column.js"

const column = optionalTableColumn("social_connections", "collab_accept_from")

export const socialAutoAcceptReady = (): boolean => column.present()
export const watchSocialAutoAccept = (): void => column.watch()
export const setSocialAutoAcceptReadyForTests = (value: boolean): void => column.setPresentForTests(value)

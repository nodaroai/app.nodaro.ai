/**
 * The refusals of agent-started exports (`EDITOR_AGENT_FEATURES` lists
 * `export`), spread into the one catalogue (`errors.ts`): each with its
 * status, what happened, and the next step. Their recoveries name the MCP
 * export tools (`editor_export`, `editor_get_export`, `editor_cancel_export`),
 * which pass them on as they are.
 */
import type { Details, ErrorEntry } from "./errors.js"
import { EXPORT_COMMAND_KINDS, EXPORTS_PER_HOUR, EXPORTS_UNANSWERED_MAX } from "./keys.js"

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const fixed = (s: string) => () => s

const exportNamed = (d: Details): string =>
  text(d.exportId) ? `editor_get_export with export_id ${text(d.exportId)}` : "get_editor_session, whose export names the session's newest export, then editor_get_export"

/** Whether the details are an export command's (its kind as the server sent it). */
export const isExportCommand = (d: Details): boolean => (EXPORT_COMMAND_KINDS as readonly unknown[]).includes(d.kind)

/**
 * What to do when an export command's outcome is not known: read the export
 * first. A start is never sent again blind: the tab may be rendering it. Such
 * a start keeps the session's one export slot until the panel reports it, a
 * cancel the tab answers frees it, or the session ends.
 */
export function exportLookFirst(d: Details): string {
  if (d.kind === "export_cancel") return `First call ${exportNamed(d)}: it reads cancelled once the export stopped. Send the cancel again only if it is still going.`
  return (
    `First call ${exportNamed(d)}, and start no other export until it reads an end (done, failed, cancelled, declined or interrupted): the editor tab may be rendering it. ` +
    "Once it reads awaiting_person, rendering, uploading or saving_version, the tab took it: follow it. " +
    "If it still reads starting a minute from now, cancel it with editor_cancel_export: a tab that does not hold it ends it interrupted, and the session can export again."
  )
}

/** Said of an export command whose outcome is not known. */
export const exportMaybe = (d: Details): string => (d.kind === "export_cancel" ? " The cancel may or may not have reached the export." : " The export may or may not have started.")

export const EXPORT_ERRORS = {
  export_busy: {
    status: 409,
    message: (d) => (text(d.exportId) ? `Export ${text(d.exportId)} of this session is still going. Nothing was started.` : "An export is already going in the editor tab. Nothing was started."),
    next: (d) => `Follow it with ${exportNamed(d)} until it reads an end, or cancel it with editor_cancel_export, then start again.`,
    fromTab: true,
  },
  export_not_found: {
    status: 404,
    message: (d) => `No export${text(d.exportId) ? ` ${text(d.exportId)}` : ""} in this session.`,
    next: fixed("Use the export_id editor_export answered; get_editor_session names the session's newest export."),
    fromTab: true,
  },
  exports_rate_limited: {
    status: 429,
    message: fixed(`An account can start at most ${EXPORTS_PER_HOUR} exports an hour. Nothing was started.`),
    next: (d) => (num(d.retryAfterSeconds) !== null ? `Wait ${num(d.retryAfterSeconds)} s, then start again.` : "Start again in the next hour."),
  },
  export_unavailable_here: {
    status: 409,
    message: (d) =>
      d.missing === "editor"
        ? "The editor in the person's tab cannot export for an agent yet. Nothing was started."
        : "The editor page in the person's tab cannot export for an agent yet. Nothing was started.",
    next: fixed("Ask the person to reload the editor tab (the session rejoins by itself), then start again. If it is refused again, exports for agents are not available in this editor yet: tell the person."),
    fromTab: true,
  },
  export_revision_changed: {
    status: 409,
    message: (d) =>
      num(d.revision) !== null ? `The timeline changed since the revision you checked (now ${num(d.revision)}). Nothing was exported.` : "The timeline changed since the revision you checked. Nothing was exported.",
    next: fixed("Call editor_get_timeline, check the timeline is what the person wants exported, then start again with its revision as expect_revision."),
  },
  nothing_to_export: {
    status: 409,
    message: fixed("The timeline is empty. Nothing was exported."),
    next: fixed("Add media to the timeline first (editor_add_media), then start again."),
    fromTab: true,
  },
  media_missing: {
    status: 409,
    message: fixed("Some files of the project are not available in the person's browser, so the export would have gaps. Nothing was exported."),
    next: fixed("Ask the person to add or re-link the missing files in the editor, then start again."),
    fromTab: true,
  },
  export_busy_editor: {
    status: 409,
    message: fixed("The editor is already rendering a video (the person's own export). Nothing was started."),
    next: fixed("Start again once the person's export has finished."),
    fromTab: true,
  },
  export_not_started: {
    status: 504,
    message: fixed("The editor page did not take the export in time. Nothing is being exported."),
    next: fixed("Ask the person to keep the editor tab in front, then start again. If it is refused again, ask them to reload the editor tab."),
    fromTab: true,
  },
  export_failed: {
    status: 422,
    message: (d) => `The editor page could not start the export${text(d.reason) ? ` (${text(d.reason)})` : ""}. Nothing is being exported.`,
    next: fixed("Tell the person; start again once they have looked at the editor tab."),
    fromTab: true,
  },
  export_ended: {
    status: 409,
    message: (d) => `The export already ended${text(d.state) ? ` (${text(d.state)})` : ""}.`,
    next: fixed("Report nothing more for it."),
  },
  export_not_waiting: {
    status: 409,
    message: (d) => `The export does not wait for the person${text(d.state) ? ` (it is ${text(d.state)})` : ""}.`,
    next: fixed("Nothing to allow."),
  },
  export_not_allowed: {
    status: 409,
    message: fixed("The export waits for the person to allow it, so it cannot be reported as going."),
    next: fixed("Report it only once the person allowed it."),
  },
  export_report_stale: {
    status: 409,
    message: (d) => `The report is not newer than the one kept${num(d.seq) !== null ? ` (seq ${num(d.seq)})` : ""}, so it was not kept.`,
    next: fixed("Send the newest state again with a seq above the one kept."),
  },
  exports_declined: {
    status: 409,
    message: fixed("The person said Not now to an export in this session, so no more exports are asked for in it. Nothing was started."),
    next: fixed("Do not ask again in this session. The person can export the video themselves in the editor; a new session may ask once more."),
  },
  exports_unanswered: {
    status: 409,
    message: fixed(`The person left ${EXPORTS_UNANSWERED_MAX} export requests in this session unanswered (cancelled while waiting for them, or expired), so no more are asked for in it. Nothing was started.`),
    next: fixed("Do not ask again in this session. Ask the person in your conversation whether they want the export; they can export the video themselves in the editor, or you can open a new session."),
  },
  export_asset_not_found: {
    status: 422,
    message: fixed("The finished export names no video of this account made since the export began, or one already the result of another export."),
    next: fixed("Report the export failed (upload_failed)."),
  },
} satisfies Record<string, ErrorEntry>

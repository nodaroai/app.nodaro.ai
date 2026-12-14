/**
 * The refusals of the person's editor projects read by an agent, and of a
 * session opened on a project's version (`EDITOR_AGENT_FEATURES` lists
 * `projects`), spread into the one catalogue (`errors.ts`): each with its
 * status, what happened, and the next step. Their recoveries name the MCP
 * project tools (`list_editor_projects`, `get_editor_project`), which pass
 * them on as they are.
 */
import type { Details, ErrorEntry } from "./errors.js"
import { PROJECT_FILE_READS_PER_MINUTE, PROJECT_READS_PER_MINUTE } from "./project-limits.js"

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)
const fixed = (s: string) => () => s
const kib = (bytes: number) => `${Math.ceil(bytes / 1024)} KB`
const waitFor = (d: Details, otherwise: number) => `Wait ${num(d.retryAfterSeconds) ?? otherwise} s`

export const PROJECT_ERRORS = {
  version_not_found: {
    status: 404,
    message: (d) => `The project has no version ${num(d.version) ?? "with this number"} (it may have been thinned out, or never made).`,
    next: fixed("Call get_editor_project for the project's version numbers, then ask again with one of them."),
  },
  file_too_large: {
    status: 413,
    message: (d) =>
      `The project file is more than the ${kib(num(d.limit) ?? 96 * 1024)} it may be read as once what may not be passed on is removed, or holds more to read than that allows. Nothing else was wrong.`,
    next: fixed("Read the project without with_file (its versions and media), or open a session on it with open_editor_session and read the timeline with editor_get_timeline."),
  },
  projects_rate_limited: {
    status: 429,
    message: (d) =>
      d.scope === "file"
        ? `A project's file or an earlier version is read at most ${PROJECT_FILE_READS_PER_MINUTE} times a minute per account.`
        : `The person's projects are read at most ${PROJECT_READS_PER_MINUTE} times a minute per account.`,
    next: (d) => `${waitFor(d, 60)}, then ask again.`,
  },
  busy: {
    status: 429,
    message: fixed("Another read of a project file is running for this account, or every agent-read slot of this server stayed taken while this one waited."),
    next: (d) => `${waitFor(d, 2)}, then ask again; read projects one at a time.`,
  },
  project_unreadable: {
    status: 500,
    message: fixed("The project's saved file, or the version asked for, could not be read back."),
    next: fixed("Open a session on the project with open_editor_session and read the timeline with editor_get_timeline, or tell the person the project could not be read."),
  },
} satisfies Record<string, ErrorEntry>

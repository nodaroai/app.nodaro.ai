/**
 * `GET /v1/library?madeIn=`: the files made in one of the apps.
 *
 * The app is read from the PROJECT a file was made in: a file's job records its
 * workflow (`jobs.workflow_id`), and a workflow records the client app that owns
 * it (`workflows.app_slug`: `studio` for a Studio production, null for one made
 * in the Flow editor). Not from the address the request came from
 * (`assets.source_detail`): Studio is also served on the site's main address,
 * which names no app, and a workflow run comes from our own server.
 *
 * A whole workflow run records its execution on each step's job
 * (`jobs.workflow_execution_id`) and leaves `workflow_id` empty, so those files
 * are Flow's by their run.
 *
 * So a file made with no project (an upload, a standalone tool, an agent's
 * single generation) is in neither list, nor is one whose job or project was
 * deleted for good.
 */
export const LIBRARY_APPS = ["flow", "studio"] as const
export type LibraryApp = (typeof LIBRARY_APPS)[number]

/** What the listing adds to its select, and the filters that read it, for one app. */
export interface MadeIn {
  readonly select: string
  /** Column to value; null is `is.null`. */
  readonly equals: Readonly<Record<string, string | null>>
  readonly present?: string
  /** An `or=` across the embeds. */
  readonly or?: string
}

// trash-read: a file kept in the library outlives its deleted job, and was still made where it was made.
const MADE_IN: Readonly<Record<LibraryApp, MadeIn>> = {
  studio: {
    select: ", in_project:jobs!job_id!inner(workflows!workflow_id!inner(app_slug))",
    equals: { "in_project.workflows.app_slug": "studio" },
  },
  // Either embed is enough, so neither is an inner join: `or` asks that one of them found its row.
  flow: {
    select: ", in_project:jobs!job_id(workflows!workflow_id!inner(app_slug)), in_run:jobs!job_id(workflow_execution_id)",
    equals: { "in_project.workflows.app_slug": null },
    present: "in_run.workflow_execution_id",
    or: "in_project.not.is.null,in_run.not.is.null",
  },
}

export const madeInOf = (app: LibraryApp | undefined): MadeIn | undefined => (app ? MADE_IN[app] : undefined)
export const madeInSelect = (app: LibraryApp | undefined): string => madeInOf(app)?.select ?? ""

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
 * So a file made with no project (an upload, a standalone tool, an agent's
 * single generation) is in neither list, nor is one whose job or project was
 * deleted for good.
 */
export const LIBRARY_APPS = ["flow", "studio"] as const
export type LibraryApp = (typeof LIBRARY_APPS)[number]

/** The column `madeIn` filters on, inside the embed below. */
export const MADE_IN_COLUMN = "made_in.workflows.app_slug"

/** Added to the listing's select: an inner join, so only a file made in a project is kept. */
export function madeInSelect(app: LibraryApp | undefined): string {
  // trash-read: a file kept in the library outlives its deleted job, and was still made where it was made.
  return app ? ", made_in:jobs!job_id!inner(workflows!workflow_id!inner(app_slug))" : ""
}

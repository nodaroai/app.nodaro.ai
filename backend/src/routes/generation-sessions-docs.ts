/** OpenAPI entries for `/v1/sessions` (routes in `generation-sessions.ts`). */
import { z } from "zod"
import { openApiRegistry } from "../lib/openapi-registry.js"
import {
  createSessionBody,
  idParams,
  importItemsBody,
  itemParams,
  listItemsQuery,
  listSessionsQuery,
  moveItemsBody,
  removeItemQuery,
  updateSessionBody,
} from "../lib/generation-sessions-schemas.js"

const ModePreview = z.object({ itemCount: z.number().int(), removedCount: z.number().int(), previewUrls: z.array(z.string()) })
const Session = z.object({
  videoModes: z.object({ video: ModePreview, remake: ModePreview }).optional().describe("Separate counts and covers on listed create-video sessions."),
  id: z.string().uuid(),
  projectId: z.string().uuid().nullable().describe("Fixed at creation. Null when the session has no project, or its project was deleted."),
  title: z.string().nullable().describe("Null = untitled; a UI may fall back to the first prompt."),
  tool: z.string().describe("The creation tool that owns the session, e.g. `create-image`."),
  createdAt: z.string(),
  updatedAt: z.string().describe("The session's latest activity: an item added, or an edit."),
  archivedAt: z.string().nullable(),
  coverJobId: z.string().uuid().nullable().describe("The item picked as the session's cover; null = automatic."),
  itemCount: z.number().int().describe("Live items: not removed, and their job not deleted."),
  removedCount: z.number().int().describe("Items removed from the session — its part of the Trash (`GET /v1/sessions/{id}/items?removed=true`)."),
  previewUrls: z.array(z.string()).describe(
    "Up to four image links: the cover's image first when one is set, then the newest completed items.",
  ),
})

const SessionItem = z.object({
  jobId: z.string().uuid(),
  addedAt: z.string(),
  removedAt: z.string().nullable().describe("When the item was removed from the session (it is in the Trash); null for a live item."),
  imported: z.boolean().describe("True when the item was imported from elsewhere rather than born in this session."),
  importedFrom: z.object({ sessionId: z.string().uuid(), title: z.string().nullable() }).nullable(),
  job: z.unknown().describe("The job, in the same shape `GET /v1/jobs/{id}` returns."),
})

const security = [{ bearerAuth: [] }]
const notFound = { description: "Not found (or not yours)" }
const unauthorized = { description: "Unauthorized" }

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/sessions",
  description:
    "Create a generation session, optionally inside one of your projects. Send its id as `sessionId` on a generation request (generate-image, generate-video, text-to-speech, music, …) and the job is born in it.",
  security,
  request: { body: { content: { "application/json": { schema: createSessionBody } } } },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: z.object({ data: Session }) } } },
    401: unauthorized,
    404: { description: "Project not found" },
  },
})

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/sessions",
  description: "List your sessions, newest first. Archived ones are left out unless `includeArchived=true`. `projectId=none` lists the sessions with no project.",
  security,
  request: { query: listSessionsQuery },
  responses: {
    200: {
      description: "A page of sessions",
      content: { "application/json": { schema: z.object({ data: z.array(Session), next: z.string().nullable() }) } },
    },
    401: unauthorized,
  },
})

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/sessions/{id}",
  description: "Get one session.",
  security,
  request: { params: idParams },
  responses: {
    200: { description: "The session", content: { "application/json": { schema: z.object({ data: Session }) } } },
    401: unauthorized,
    404: notFound,
  },
})

openApiRegistry.registerPath({
  method: "patch",
  path: "/v1/sessions/{id}",
  description:
    "Rename (or untitle with null), archive, or pick a cover (`coverJobId`: one of the session's items, or null for automatic) for a session. Its project cannot change.",
  security,
  request: { params: idParams, body: { content: { "application/json": { schema: updateSessionBody } } } },
  responses: {
    200: { description: "The session", content: { "application/json": { schema: z.object({ data: Session }) } } },
    401: unauthorized,
    404: notFound,
  },
})

openApiRegistry.registerPath({
  method: "delete",
  path: "/v1/sessions/{id}",
  description: "Delete a session and its links. Its jobs are kept, and stay in every other session that holds them.",
  security,
  request: { params: idParams },
  responses: { 200: { description: "Deleted" }, 401: unauthorized, 404: notFound },
})

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/sessions/{id}/items",
  description:
    "The session's live items, born-in and imported, newest first. With `removed=true`, the items removed from it (its part of the Trash), newest removal first. An item whose job was deleted is in neither: it is in the Trash as the deleted job.",
  security,
  request: { params: idParams, query: listItemsQuery },
  responses: {
    200: {
      description: "A page of items",
      content: { "application/json": { schema: z.object({ data: z.array(SessionItem), next: z.string().nullable() }) } },
    },
    401: unauthorized,
    404: notFound,
  },
})

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/sessions/{id}/items",
  description:
    "Import some of your own jobs into the session — a link, not a copy. All-or-nothing: if any id is not one of your jobs, or is deleted, nothing is imported (404). Items already in the session are left as they are; an item removed from it comes back where it was.",
  security,
  request: { params: idParams, body: { content: { "application/json": { schema: importItemsBody } } } },
  responses: {
    201: {
      description: "Imported",
      content: { "application/json": { schema: z.object({ data: z.object({ imported: z.number().int(), requested: z.number().int() }) }) } },
    },
    401: unauthorized,
    404: notFound,
  },
})

openApiRegistry.registerPath({
  method: "delete",
  path: "/v1/sessions/{id}/items/{jobId}",
  description:
    "Remove one item from the session: it goes to the session's Trash (`GET /v1/trash`, or this session's `items?removed=true`) until it is restored or deleted for good — no automatic cleanup. Only the link moves: the job, and every other session holding it, are untouched; an item in no live session shows in General (`GET /v1/jobs?inSession=false`). With `forever=true` an item already removed is deleted for good (the job stays); a live one answers 409 `not_in_trash`.",
  security,
  request: { params: itemParams, query: removeItemQuery },
  responses: {
    200: { description: "Removed" },
    401: unauthorized,
    404: notFound,
    409: { description: "`forever=true` on an item that is not removed (`not_in_trash`)" },
  },
})

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/sessions/{id}/items/{jobId}/restore",
  description: "Bring a removed item back into the session, where it was. An item that is not removed answers success too.",
  security,
  request: { params: itemParams },
  responses: { 200: { description: "Restored" }, 401: unauthorized, 404: notFound },
})

openApiRegistry.registerPath({
  method: "post",
  path: "/v1/sessions/{id}/items/move",
  description:
    "Move items of another of your sessions into this one, in one transaction: this session gets them (born-in stays born-in, else imported from the source), the source keeps them as removed items, so the move can be undone from its Trash. A session in another project is how an item moves to another project. All-or-nothing: if any id is not a live item of `fromSessionId`, nothing moves (404).",
  security,
  request: { params: idParams, body: { content: { "application/json": { schema: moveItemsBody } } } },
  responses: {
    200: {
      description: "Moved",
      content: { "application/json": { schema: z.object({ data: z.object({ moved: z.number().int() }) }) } },
    },
    400: { description: "`fromSessionId` is this session" },
    401: unauthorized,
    404: notFound,
  },
})

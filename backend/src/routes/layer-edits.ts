import type { FastifyInstance, FastifyReply } from "fastify"
import { z } from "zod"
import { LAYER_MERGE_MAX_ROTATION, LAYER_MERGE_NORMALIZED_MAX, LAYER_MERGE_NORMALIZED_MIN, LAYER_MERGE_PART_MIN_SIZE, layerMergePartValid } from "@nodaro/render-rules"
import { openApiRegistry } from "../lib/openapi-registry.js"
import { formatZodError } from "../lib/zod-error.js"
import { sendInternalError } from "../lib/http-errors.js"
import { requireAppScope } from "../lib/scope-prehandler.js"
import {
  LAYER_EDITS_PER_SPLIT,
  LAYER_EDIT_MAX_LAYERS,
  LAYER_EDIT_MAX_SPLITS,
  LAYER_EDIT_NAME_MAX_CHARS,
  createLayerEdit,
  deleteLayerEdit,
  layerEditInstant,
  listLayerEdits,
  updateLayerEdit,
  type LayerEditOutcome,
} from "../lib/layer-edits.js"

/**
 * Saved edits of a split (lib/layer-edits.ts, decided 2026-12-30):
 *
 *   GET    /v1/jobs/:id/layer-edits            the split's edits, oldest first
 *   POST   /v1/jobs/:id/layer-edits            keep a new one
 *   PATCH  /v1/jobs/:id/layer-edits/:editId    change one (only the fields sent; `ifUpdatedAt` holds it to the edit last read)
 *   DELETE /v1/jobs/:id/layer-edits/:editId    delete one
 *
 * `:id` is a completed split job of the caller's; anything else (another job
 * type, another owner's job, an admin's request included, a job that is not
 * completed) is `404 not_found`. Free: nothing is held or charged. An OAuth
 * app needs `jobs:read` to list and `assets:write` to change, as for a job's
 * name or rating.
 *
 * The node that owns the split registers these with its own job type
 * (`registerLayerEditRoutes(app, { jobType })`), so no node is named here.
 */

const jobParams = z.object({ id: z.string().uuid() })
const editParams = z.object({ id: z.string().uuid(), editId: z.string().uuid() })

const share = z.number().finite().min(LAYER_MERGE_NORMALIZED_MIN).max(LAYER_MERGE_NORMALIZED_MAX)
const box = z
  .object({ x1: share, y1: share, x2: share, y2: share })
  .refine((b) => b.x2 > b.x1 && b.y2 > b.y1, { message: "box must be a rectangle: x2 greater than x1 and y2 greater than y1" })
  .describe(`Where the layer is drawn, in shares of the picture (0 to 1000 of its width and height); a corner may sit up to one whole picture outside it (${LAYER_MERGE_NORMALIZED_MIN} to ${LAYER_MERGE_NORMALIZED_MAX}).`)

const fileShare = z.number().finite().min(0).max(1000)
const part = z
  .object({ x1: fileShare, y1: fileShare, x2: fileShare, y2: fileShare })
  .refine((p) => layerMergePartValid(p), { message: `part must be a rectangle inside the layer's own file: x2 greater than x1 and y2 greater than y1, each by at least ${LAYER_MERGE_PART_MIN_SIZE}` })
  .describe(`The part of the layer's own file that is drawn into \`box\`, in shares of that file (0 to 1000 of its width and height, each side at least ${LAYER_MERGE_PART_MIN_SIZE}): the box is then the box of what is seen, not of the whole file. It is measured on the whole file as it is stored and takes the place of the part the layer's \`fit\` names. Only with \`box\`.`)

const layer = z.object({
  split: z.string().uuid().describe("The split job the layer is from: this one, or another completed split of yours."),
  key: z.number().int().min(1).describe("The layer's place in that split's `output_data.layerData` (1-based)."),
  visible: z.boolean().default(true).describe("False keeps the layer in the edit but leaves it out of the picture."),
  box: box.optional(),
  part: part.optional(),
  rotation: z.number().finite().min(-LAYER_MERGE_MAX_ROTATION).max(LAYER_MERGE_MAX_ROTATION).optional().describe("Degrees about the centre of the layer's box, positive clockwise."),
}).refine((l) => l.part === undefined || l.box !== undefined, { message: "part needs a box in the same layer: the box is where that part is drawn", path: ["part"] })

const background = z.object({ split: z.string().uuid().describe("The split job whose background the picture uses.") })
// The cap here only bounds the request; the real rule (trimmed, 1–80 characters, one line) is normalizeLayerEditName's.
const name = z.string().max(1000).describe(`The edit's name. Trimmed; 1–${LAYER_EDIT_NAME_MAX_CHARS} characters of plain text on one line.`)
const layers = z.array(layer).max(LAYER_EDIT_MAX_LAYERS).describe("The layers of the picture, bottom to top.")

const createBody = z.object({
  name,
  background: background.optional().describe("Default: this split's own background."),
  backgroundHidden: z.boolean().optional().describe("True leaves the background out of the picture. Default false."),
  layers,
})

const updateBody = z
  .object({
    name: name.optional(),
    background: background.optional(),
    backgroundHidden: z.boolean().optional(),
    layers: layers.optional(),
    ifUpdatedAt: z
      .string()
      .max(64)
      .refine((v) => layerEditInstant(v) !== null, { message: "ifUpdatedAt must be the updatedAt of the edit as you last read it" })
      .optional()
      .describe("The `updatedAt` of the edit as you last read it. The change is written only when the edit has not changed since; otherwise `409 conflict`. Send the text exactly as it was answered: it carries microseconds, and a copy cut to milliseconds is another time and is refused. Left out: the change is written onto whatever the edit is now."),
  })
  .refine((b) => b.name !== undefined || b.background !== undefined || b.backgroundHidden !== undefined || b.layers !== undefined, {
    message: "Send name, background, backgroundHidden or layers",
  })

const Edit = z.object({
  id: z.string().uuid(),
  jobId: z.string().uuid().describe("The split the edit is kept under."),
  name: z.string(),
  background: z.object({ split: z.string().uuid(), missing: z.literal(true).optional().describe("That split was deleted, or is in the Trash.") }),
  backgroundHidden: z.boolean(),
  layers: z.array(z.object({
    split: z.string().uuid(),
    key: z.number().int(),
    visible: z.boolean(),
    box: z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() }).optional(),
    part: z.object({ x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number() }).optional().describe("The part of the layer's own file drawn into `box`, 0 to 1000 of that file."),
    rotation: z.number().optional(),
    missing: z.literal(true).optional().describe("The layer's split was deleted, or is in the Trash."),
  })),
  createdAt: z.string(),
  updatedAt: z.string(),
})

const DOC_COMMON =
  " An edit is a picture composed by hand from a split's layers: `layers` lists them bottom to top, each `{ split, key, visible, box?, part?, rotation? }` " +
  "(`split` a completed split job of yours, `key` the layer's 1-based place in that split's `output_data.layerData`, `box` in 0–1000 shares of the picture, " +
  "`part` the part of the layer's own file drawn into that box, in 0–1000 shares of the file, `rotation` in degrees, clockwise), " +
  "`background.split` says whose background it uses and `backgroundHidden` leaves it out. " +
  "A layer whose split was since deleted, or is in the Trash, reads back with `missing: true`. Free. The owner only: anyone else's job, a job that is not a completed split, or one in the Trash, is `404 not_found`."

const RESPONSES = {
  401: { description: "Unauthorized" },
  403: { description: "An OAuth token without the scope" },
  404: { description: "No such completed split of yours (or no such edit of it)" },
  429: { description: "Too many requests" },
  503: { description: "Saved edits are not available on this server yet" },
}

openApiRegistry.registerPath({
  method: "get",
  path: "/v1/jobs/{id}/layer-edits",
  description: "The saved edits of one of your completed splits, oldest first." + DOC_COMMON + " OAuth apps need `jobs:read`.",
  security: [{ bearerAuth: [] }],
  request: { params: jobParams },
  responses: { 200: { description: "The edits", content: { "application/json": { schema: z.object({ data: z.array(Edit) }) } } }, ...RESPONSES },
})
openApiRegistry.registerPath({
  method: "post",
  path: "/v1/jobs/{id}/layer-edits",
  description:
    `Keep a new edit of one of your completed splits (at most ${LAYER_EDITS_PER_SPLIT} per split, each of at most ${LAYER_EDIT_MAX_LAYERS} layers from at most ${LAYER_EDIT_MAX_SPLITS} splits).` +
    DOC_COMMON + " OAuth apps need `assets:write`.",
  security: [{ bearerAuth: [] }],
  request: { params: jobParams, body: { content: { "application/json": { schema: createBody } } } },
  responses: {
    201: { description: "The edit as kept", content: { "application/json": { schema: z.object({ data: Edit }) } } },
    400: { description: `A name that is empty, longer than ${LAYER_EDIT_NAME_MAX_CHARS} characters or not one line; a split that is not a completed split of yours; a key that split does not have; a layer listed twice; or (\`limit_reached\`) a split that already keeps ${LAYER_EDITS_PER_SPLIT} edits` },
    ...RESPONSES,
  },
})
openApiRegistry.registerPath({
  method: "patch",
  path: "/v1/jobs/{id}/layer-edits/{editId}",
  description:
    "Change a saved edit: only the fields sent (`name`, `background`, `backgroundHidden`, `layers`; `layers` replaces the whole list). " +
    "Send `ifUpdatedAt` (the `updatedAt` you last read) to have the change refused, `409 conflict`, when the edit has changed since, in another tab or on another device." + DOC_COMMON + " OAuth apps need `assets:write`.",
  security: [{ bearerAuth: [] }],
  request: { params: editParams, body: { content: { "application/json": { schema: updateBody } } } },
  responses: {
    200: { description: "The edit now", content: { "application/json": { schema: z.object({ data: Edit }) } } },
    400: { description: "No field sent, or a field refused as on create (the edit is judged as it will be stored: what is sent, over what is there)" },
    409: {
      description: "Another change to this edit landed first, or the edit is no longer the one `ifUpdatedAt` names; nothing was written (`conflict`). `error.current` is the edit as it is now: make the change from it and send it again",
      content: { "application/json": { schema: z.object({ error: z.object({ code: z.literal("conflict"), message: z.string(), current: Edit.optional() }) }) } },
    },
    ...RESPONSES,
  },
})
openApiRegistry.registerPath({
  method: "delete",
  path: "/v1/jobs/{id}/layer-edits/{editId}",
  description: "Delete a saved edit of one of your completed splits. The split and its layers are untouched. OAuth apps need `assets:write`.",
  security: [{ bearerAuth: [] }],
  request: { params: editParams },
  responses: {
    200: { description: "Deleted", content: { "application/json": { schema: z.object({ data: z.object({ id: z.string().uuid(), deleted: z.literal(true) }) }) } } },
    ...RESPONSES,
  },
})

const READ_LIMIT = { rateLimit: { max: 300, timeWindow: "1 minute" } }
const WRITE_LIMIT = { rateLimit: { max: 120, timeWindow: "1 minute" } }

const unauthorized = (reply: FastifyReply) => reply.status(401).send({ error: { code: "unauthorized", message: "Authentication required" } })
const notFound = (reply: FastifyReply) => reply.status(404).send({ error: { code: "not_found", message: "Job not found" } })

/** The answer to an outcome that is not `ok`. */
function refuse(reply: FastifyReply, outcome: Exclude<LayerEditOutcome<unknown>, { kind: "ok" }>) {
  switch (outcome.kind) {
    case "not_found":
      return notFound(reply)
    case "not_available":
      return reply.status(503).send({ error: { code: "not_available", message: "Saved edits are not available on this server yet." } })
    case "limit":
      return reply.status(400).send({ error: { code: "limit_reached", message: `A split keeps at most ${LAYER_EDITS_PER_SPLIT} edits. Delete one first.` } })
    case "conflict":
      return reply.status(409).send({
        error: { code: "conflict", message: "Another change to this edit landed first. Read the edit and try again.", ...(outcome.current ? { current: outcome.current } : {}) },
      })
    case "invalid":
      return reply.status(400).send({ error: { code: "validation_error", message: outcome.message, issues: [{ path: outcome.path, message: outcome.message }] } })
  }
}

export function registerLayerEditRoutes(app: FastifyInstance, opts: { readonly jobType: string }): void {
  const { jobType } = opts

  app.get<{ Params: { id: string } }>("/v1/jobs/:id/layer-edits", { preHandler: requireAppScope("jobs:read"), config: READ_LIMIT }, async (req, reply) => {
    if (!req.userId) return unauthorized(reply)
    // An id that cannot be a job is no job of theirs.
    const params = jobParams.safeParse(req.params)
    if (!params.success) return notFound(reply)
    try {
      const outcome = await listLayerEdits(req.userId, params.data.id, jobType)
      if (outcome.kind !== "ok") return refuse(reply, outcome)
      return { data: outcome.edits }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to list the edits")
    }
  })

  app.post<{ Params: { id: string } }>("/v1/jobs/:id/layer-edits", { preHandler: requireAppScope("assets:write"), config: WRITE_LIMIT }, async (req, reply) => {
    if (!req.userId) return unauthorized(reply)
    const params = jobParams.safeParse(req.params)
    if (!params.success) return notFound(reply)
    const body = createBody.safeParse(req.body ?? {})
    if (!body.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(body.error) } })
    try {
      const outcome = await createLayerEdit(req.userId, params.data.id, jobType, body.data)
      if (outcome.kind !== "ok") return refuse(reply, outcome)
      return reply.status(201).send({ data: outcome.edit })
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to save the edit")
    }
  })

  app.patch<{ Params: { id: string; editId: string } }>("/v1/jobs/:id/layer-edits/:editId", { preHandler: requireAppScope("assets:write"), config: WRITE_LIMIT }, async (req, reply) => {
    if (!req.userId) return unauthorized(reply)
    const params = editParams.safeParse(req.params)
    if (!params.success) return notFound(reply)
    const body = updateBody.safeParse(req.body ?? {})
    if (!body.success) return reply.status(400).send({ error: { code: "validation_error", ...formatZodError(body.error) } })
    try {
      const outcome = await updateLayerEdit(req.userId, params.data.id, jobType, params.data.editId, body.data)
      if (outcome.kind !== "ok") return refuse(reply, outcome)
      return { data: outcome.edit }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to change the edit")
    }
  })

  app.delete<{ Params: { id: string; editId: string } }>("/v1/jobs/:id/layer-edits/:editId", { preHandler: requireAppScope("assets:write"), config: WRITE_LIMIT }, async (req, reply) => {
    if (!req.userId) return unauthorized(reply)
    const params = editParams.safeParse(req.params)
    if (!params.success) return notFound(reply)
    try {
      const outcome = await deleteLayerEdit(req.userId, params.data.id, jobType, params.data.editId)
      if (outcome.kind !== "ok") return refuse(reply, outcome)
      return { data: { id: outcome.id, deleted: true } }
    } catch (err) {
      return sendInternalError(reply, req, err, "Failed to delete the edit")
    }
  })
}

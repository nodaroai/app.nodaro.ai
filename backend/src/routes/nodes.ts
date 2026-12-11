import type { FastifyInstance } from "fastify"
import { hasCredits } from "../lib/config.js"
import { CLOUD_ONLY_NODE_TYPES, NODARO_EXCLUSIVE_NODE_TYPES } from "../lib/cloud-only-nodes.js"
import { effectiveDeniedWebScrapeSources, isModelDenied, isNodeDenied, USER_VIEWER } from "../lib/surface-deny.js"
import { scene3DProAvailable } from "../services/scene3d/scene3d-engine.js"
import { isNodaroConnected } from "../lib/nodaro-connect.js"
import { z } from "zod"
import { PRO3D_RENDER_NODE_TYPE } from "@nodaro/shared/scene3d"
import { getEnrichedRegistry, findNode, chargedDescriptor, webScrapeDescription, type NodeDescriptor } from "../lib/node-registry.js"
import { loadChargedPrices } from "../lib/pricing/charged-prices.js"
import { discoveryFields } from "../lib/discovery-text.js"


import { openApiRegistry } from "../lib/openapi-registry.js"

const NodeDescriptorSchema = z.object({
  type: z.string(),
  label: z.string(),
  category: z.string(),
  description: z.string(),
  outputType: z.string(),
  creditCost: z.union([z.number(), z.string()]).optional(),
  // A metered LLM node whose default model has no price lists `creditCost: "unpriced"` (never its tier band).
  estimate: z.literal(true).optional().openapi({
    description: "creditCost is an estimate: a metered LLM node's typical call on its default model, charged its actual usage after the run. Absent for a fixed price.",
  }),
  creditRate: z.object({
    identifier: z.string(),
    unit: z.string(),
    creditsPerUnit: z.number(),
    minUnits: z.number(),
    rounding: z.literal("ceil-run-total"),
    note: z.string(),
  }).optional().openapi({
    description: "A node charged per unit of its own measure: the charged credits of one unit (exact) and the rounding rule — a run is charged ceil(units × creditsPerUnit) once.",
  }),
  inputSchema: z.object({ fields: z.array(z.object({
    key: z.string(), type: z.string(), required: z.boolean().optional(), options: z.array(z.string()).optional(),
  })) }).optional(),
  providers: z.array(z.string()).optional(),
}).openapi("NodeDescriptor")

openApiRegistry.registerPath({
  method: "get", path: "/v1/nodes",
  description: "List every runnable node type with its descriptor (label, category, credit cost, providers).",
  security: [],
  responses: { 200: { description: "Node descriptors", content: { "application/json": { schema: z.object({ data: z.array(NodeDescriptorSchema) }) } } } },
})
openApiRegistry.registerPath({
  method: "get", path: "/v1/nodes/{type}",
  description: "Descriptor for one node type — including its provider list for model pickers.",
  security: [],
  request: { params: z.object({ type: z.string() }) },
  responses: {
    200: { description: "Node descriptor", content: { "application/json": { schema: z.object({ data: NodeDescriptorSchema }) } } },
    404: { description: "Unknown node type" },
  },
})

const typeParams = z.object({ type: z.string().min(1) })

/**
 * A descriptor as a USER of this deployment sees it. Its models are the ones
 * this deployment offers (`offeredModelsOnly`). Web Scrape's description
 * drops the sources withdrawn from users (the Instagram source follows the
 * Instagram node's availability), like the editor's source dropdown does.
 * Always the user view: these routes answer with `Cache-Control: public`.
 */
function describedForUsers(desc: NodeDescriptor): NodeDescriptor {
  const offered = offeredModelsOnly(desc)
  if (offered.type !== "web-scrape") return discoveredNode(offered)
  const withdrawn = effectiveDeniedWebScrapeSources(USER_VIEWER)
  return discoveredNode(withdrawn.length === 0 ? offered : { ...offered, description: webScrapeDescription(new Set(withdrawn)) })
}

/**
 * A descriptor's words as a deployment that hides its provider details serves
 * them (lib/discovery-text.ts): its label, description and rate note, so
 * "using Demucs on X." reads "using Demucs.". Its models and options are ids
 * and stay. The same object with the setting off.
 */
function discoveredNode(desc: NodeDescriptor): NodeDescriptor {
  const worded = discoveryFields(desc, ["label", "description"])
  const rate = desc.creditRate ? discoveryFields(desc.creditRate, ["note"]) : desc.creditRate
  return rate === desc.creditRate ? worded : { ...worded, creditRate: rate }
}

/**
 * The descriptor without the models this deployment does not offer: the ones
 * `isModelDenied` names (a restriction, a house model this install does not
 * serve, the admin's model switch), which `GET /v1/models` leaves out and a
 * run on them refuses. They leave its provider lists, its per-model maps and
 * the choices of its select fields; a value that is no model is never denied.
 * The registry itself keeps every model: the switch can turn one back on.
 */
function offeredModelsOnly(desc: NodeDescriptor): NodeDescriptor {
  const denied = (id: string): boolean => isModelDenied(id)
  const namesDenied =
    desc.providers?.some(denied) === true ||
    desc.inputSchema?.fields.some((field) => field.options?.some(denied) === true) === true
  if (!namesDenied) return desc
  const keep = (ids: readonly string[]): string[] => ids.filter((id) => !denied(id))
  const keepModels = <V>(byModel: Readonly<Record<string, V>>): Record<string, V> =>
    Object.fromEntries(Object.entries(byModel).filter(([id]) => !denied(id)))
  return {
    ...desc,
    ...(desc.providers ? { providers: keep(desc.providers) } : {}),
    ...(desc.sparseProviders ? { sparseProviders: keep(desc.sparseProviders) } : {}),
    ...(desc.providerResolutions ? { providerResolutions: keepModels(desc.providerResolutions) } : {}),
    ...(desc.providerResolutionWire ? { providerResolutionWire: keepModels(desc.providerResolutionWire) } : {}),
    ...(desc.inputSchema
      ? {
          inputSchema: {
            ...desc.inputSchema,
            fields: desc.inputSchema.fields.map((field) => (field.options ? { ...field, options: keep(field.options) } : field)),
          },
        }
      : {}),
  }
}

export async function nodesRoutes(app: FastifyInstance) {
  app.get("/v1/nodes", async (_req, reply) => {
    // Editions without the Cloud plugin lane must not advertise nodes they
    // cannot execute — this is the discovery contract the SDK, CLI and MCP
    // agents build against. The Nodaro-EXCLUSIVE nodes (4b) are runnable on
    // a self-host through the nodaro.ai credential, so they list iff the
    // install is connected — a live read; note the 5-min Cache-Control means
    // a connect/disconnect lags discovery by up to that long.
    const connected = hasCredits() ? true : await isNodaroConnected().catch(() => false)
    const data = getEnrichedRegistry().filter((n) => {
      // Deployment surface deny (B1) applies on every edition the gate is open
      // for (business+), so it runs before the cloud/credits branch.
      // ALWAYS the user view: this route is public and answers with
      // `Cache-Control: public`, so it cannot vary by caller — a node an admin
      // has not released to users is not part of the public discovery contract.
      if (isNodeDenied(n.type, USER_VIEWER)) return false
      // Readiness, not edition: 3D Render Pro exists only while an installed
      // engine actually implements the operation. Discovery asks the same
      // predicate the route does, so an agent is never told about a node whose
      // only possible answer today is 503.
      if (n.type === PRO3D_RENDER_NODE_TYPE && !scene3DProAvailable(USER_VIEWER)) return false
      if (hasCredits()) return true
      if (CLOUD_ONLY_NODE_TYPES.has(n.type)) return false
      if (NODARO_EXCLUSIVE_NODE_TYPES.has(n.type)) return connected
      return true
    })
    // The prices a run is charged, not the registry's base figures.
    const prices = await loadChargedPrices()
    return reply
      .header("Cache-Control", "public, max-age=300")
      .send({ data: data.map((n) => describedForUsers(chargedDescriptor(n, prices))) })
  })

  app.get("/v1/nodes/:type", async (req, reply) => {
    const parsed = typeParams.safeParse(req.params)
    if (!parsed.success) {
      return reply.status(400).send({ error: { code: "validation_error", message: "Invalid type" } })
    }
    // Deployment surface deny (B1): a denied node is not describable either.
    if (isNodeDenied(parsed.data.type, USER_VIEWER)) {
      return reply.status(404).send({
        error: { code: "not_found", message: `Node type not found: ${parsed.data.type}` },
      })
    }
    // Same reason as the list route: an engine-gated node that isn't ready is
    // not describable either.
    if (parsed.data.type === PRO3D_RENDER_NODE_TYPE && !scene3DProAvailable(USER_VIEWER)) {
      return reply.status(404).send({
        error: { code: "not_found", message: `Node type not found: ${parsed.data.type}` },
      })
    }
    // Same reason as the list route: don't describe a node this edition can't run.
    if (!hasCredits() && CLOUD_ONLY_NODE_TYPES.has(parsed.data.type)) {
      return reply.status(404).send({
        error: { code: "not_found", message: `Node type not found: ${parsed.data.type}` },
      })
    }
    if (!hasCredits() && NODARO_EXCLUSIVE_NODE_TYPES.has(parsed.data.type)) {
      const connected = await isNodaroConnected().catch(() => false)
      if (!connected) {
        return reply.status(404).send({
          error: { code: "not_found", message: `Node type not found: ${parsed.data.type}` },
        })
      }
    }
    const node = findNode(parsed.data.type)
    if (!node) {
      return reply.status(404).send({ error: { code: "not_found", message: `Node type not found: ${parsed.data.type}` } })
    }
    return reply
      .header("Cache-Control", "public, max-age=300")
      .send({ data: describedForUsers(chargedDescriptor(node, await loadChargedPrices())) })
  })
}

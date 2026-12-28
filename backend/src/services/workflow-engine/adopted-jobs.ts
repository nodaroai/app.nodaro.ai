import { SUB_WORKFLOW_SCOPE_FIELD } from "../../lib/sub-workflow-scope-field.js"
import type { AdoptedChildJob, OrchestratorContext } from "./types.js"

/**
 * The `input_data` key a job carries the sub-workflow path its node ran under
 * in (decided 2026-12-09): the scope the engine already keys that node's
 * idempotency on (`syncHttpIdempotencyKey`'s `scope` — each sub-workflow node
 * it sits under, with the fan-out iteration that entered it), and the empty
 * path for a top-level node. Two sub-workflow nodes running the same child
 * workflow share its inner node ids; this tells their jobs apart. Absent only
 * on a job made before it existed (or by a path that does not stamp): nothing
 * then tells a top-level node's job from an inner node's of the same id, and
 * it is matched as it was before the stamp (`setAsideUnstampedAdoptions`).
 */
export { SUB_WORKFLOW_SCOPE_FIELD }

/** Joins a slot's parts: a character no node id carries. */
const SLOT_SEPARATOR = "\u001f"

/**
 * The adoption slot of a node's run: the node id for a top-level node (so the
 * orchestrator finds a top-level adoption by `node.id`), the sub-workflow path
 * and the node for a node inside a sub-workflow.
 */
export function adoptionSlot(nodeId: string, scope?: readonly string[]): string {
  return scope && scope.length > 0 ? [...scope, nodeId].join(SLOT_SEPARATOR) : nodeId
}

/** A slot as a log line names it: the sub-workflow path and the node, joined by "/". */
export function slotLabel(slot: string | null): string {
  return slot === null ? "(none)" : slot.split(SLOT_SEPARATOR).join("/")
}

/** Whether a slot is a top-level node's, not one inside a sub-workflow. */
export function isTopLevelSlot(slot: string): boolean {
  return !slot.includes(SLOT_SEPARATOR)
}

/** What a job's `input_data` adds for the node that made it: its path, the empty one at the top level. */
export function subWorkflowScopeStamp(scope?: readonly string[]): Record<string, string[]> {
  return { [SUB_WORKFLOW_SCOPE_FIELD]: scope ? [...scope] : [] }
}

/** Whether a stamp's value names a node inside a sub-workflow: a path, or a value that cannot be read
 *  (never read into a top-level node). The empty path (top level) and no stamp do not. */
export function isSubWorkflowScope(scope: unknown): boolean {
  if (scope === undefined || scope === null) return false
  return !(Array.isArray(scope) && scope.length === 0)
}

/** Whether a job row was made by a node inside a sub-workflow (see `isSubWorkflowScope`). */
export function isSubWorkflowJob(input: Record<string, unknown> | null | undefined): boolean {
  return isSubWorkflowScope(input?.[SUB_WORKFLOW_SCOPE_FIELD])
}

/** Whether a job row carries the stamp at all: false only for one made before the stamp existed. */
export function hasSubWorkflowScopeStamp(input: Record<string, unknown> | null | undefined): boolean {
  const scope = input?.[SUB_WORKFLOW_SCOPE_FIELD]
  return scope !== undefined && scope !== null
}

/**
 * The slot a job row was made for, read off its `input_data`: its node, under
 * the sub-workflow path it carries (the empty path: the top-level node of its
 * id). A row with no stamp is placed in the top-level slot of its id too, and
 * the resume names it (`unstampedSlots`), so the orchestrator matches it as
 * before the stamp (`setAsideUnstampedAdoptions`). Null when it names no node,
 * or carries a stamp that is not a list of strings — no slot is its own, so
 * nothing adopts it.
 */
export function adoptionSlotOfJob(input: Record<string, unknown>): string | null {
  const nodeId = input.node_id
  if (typeof nodeId !== "string") return null
  const scope = input[SUB_WORKFLOW_SCOPE_FIELD]
  if (scope === undefined || scope === null) return nodeId
  if (!Array.isArray(scope) || !scope.every((s) => typeof s === "string")) return null
  return adoptionSlot(nodeId, scope as string[])
}

/**
 * Whether the resume left an adoption a top-level node takes. A Stop after
 * current finishes those as the run's current level; one inside a
 * sub-workflow is not finished there (running its sub-workflow node would
 * dispatch the rest of it): it finishes in the owner's library, charged, as
 * an adopted fan-out item does. A row made before the stamp existed counts
 * when its id is a top-level node's: that node would take it first.
 */
export function hasTopLevelAdoption(
  ctx: Pick<OrchestratorContext, "adoptableJobs" | "unstampedJobs">,
  topLevelNodeIds: ReadonlySet<string>,
): boolean {
  for (const slot of ctx.adoptableJobs?.keys() ?? []) if (isTopLevelSlot(slot)) return true
  for (const nodeId of ctx.unstampedJobs?.keys() ?? []) if (topLevelNodeIds.has(nodeId)) return true
  return false
}

/** Whether a top-level node has an adoption to finish under a Stop after current (its own, or an unstamped row of its id). */
export function hasAdoptionForTopLevelNode(ctx: Pick<OrchestratorContext, "adoptableJobs" | "unstampedJobs">, nodeId: string): boolean {
  return ctx.adoptableJobs?.has(nodeId) === true || ctx.unstampedJobs?.has(nodeId) === true
}

/**
 * Rows made BEFORE the stamp existed carry none (decided 2026-12-09): nothing
 * tells a top-level node's job from an inner node's of the same id. They are
 * matched as they were before the stamp, never worse: moved out of the
 * stamped slots into `unstampedJobs`, by node id, each is taken by the first
 * node of that id to ask — at the top level or inside any sub-workflow
 * (`takeAdoptedJob`). Only single runs: the resume never adopts a fan-out item
 * with no stamp (none was adopted before it). Called once, by the
 * orchestrator, with the slots the resume named (`unstampedSlots`).
 */
export function setAsideUnstampedAdoptions(
  ctx: Pick<OrchestratorContext, "adoptableJobs" | "unstampedJobs">,
  unstampedSlots: ReadonlySet<string>,
): void {
  for (const slot of unstampedSlots) {
    const job = ctx.adoptableJobs?.get(slot)
    if (!job) continue
    ;(ctx.unstampedJobs ??= new Map()).set(slot, job)
    ctx.adoptableJobs!.delete(slot)
  }
}

/** Take one entry out of a slot map (single run) or a slot's items (fan-out item). */
function takeFrom(
  jobs: Map<string, AdoptedChildJob> | undefined,
  iterations: Map<string, Map<number, AdoptedChildJob>> | undefined,
  slot: string,
  iterationIndex: number | undefined,
): AdoptedChildJob | undefined {
  if (iterationIndex === undefined) {
    const adopted = jobs?.get(slot)
    if (adopted) jobs!.delete(slot)
    return adopted
  }
  const items = iterations?.get(slot)
  const adopted = items?.get(iterationIndex)
  if (!adopted) return undefined
  items!.delete(iterationIndex)
  if (items!.size === 0) iterations!.delete(slot)
  return adopted
}

/**
 * The job a re-picked orchestrator adopts for one node's run — or for one
 * iteration of a fan-out (`iterationIndex`) — taken out so it is polled once.
 * Undefined when the prior attempt left nothing for it: the node (or the
 * iteration) is dispatched as on a first run.
 *
 * ONE lookup for both kinds: a node's single run reads `ctx.adoptableJobs`,
 * an iteration reads `ctx.adoptableIterations` at its own index and never a
 * single-shot entry (nor the other way round), so an adopted job is only ever
 * the result of the slot that made it — the same (node, iteration) identity
 * the fan-out's reuse of completed iterations keys on
 * (`loadCompletedFanOutIterations`). A node inside a sub-workflow passes the
 * path it runs under (`scope`): it takes only its own instance's job
 * (decided 2026-12-09). When a node's single run has none, it takes a job
 * made before the stamp existed by node id alone, whatever its scope — the
 * first node of that id to ask, as before (`setAsideUnstampedAdoptions`). A
 * stamped job never falls back, and a fan-out item never does.
 */
export function takeAdoptedJob(
  ctx: Pick<OrchestratorContext, "adoptableJobs" | "adoptableIterations" | "unstampedJobs">,
  nodeId: string,
  iterationIndex?: number,
  scope?: readonly string[],
): AdoptedChildJob | undefined {
  const own = takeFrom(ctx.adoptableJobs, ctx.adoptableIterations, adoptionSlot(nodeId, scope), iterationIndex)
  if (own || iterationIndex !== undefined) return own
  return takeFrom(ctx.unstampedJobs, undefined, nodeId, undefined)
}

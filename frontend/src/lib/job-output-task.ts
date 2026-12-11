/**
 * The provider task a job's result carries, as the editor reads it to
 * continue that result: Extend Video, Video Upscale, the music tools, an edit
 * or segment map of a generated image.
 *
 * The server stores the task twice, as `providerTaskId` and as `kieTaskId`,
 * with the same value. An output written before `providerTaskId` existed
 * carries `kieTaskId` alone, and a deployment that hides its provider details
 * serves `providerTaskId` alone. Either is read, `providerTaskId` first.
 *
 * For a job's OUTPUT only (a status poll, a run's node output, a route's
 * answer naming its task): a saved node keeps its task in its own `kieTaskId`
 * field, and the request bodies name it as their routes do.
 */

const taskIdOf = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined)

/** The task an output carries: its `providerTaskId`, else its `kieTaskId`; nothing for anything else. */
export function outputTaskIdOf(output: unknown): string | undefined {
  if (!output || typeof output !== "object") return undefined
  const o = output as { readonly providerTaskId?: unknown; readonly kieTaskId?: unknown }
  return taskIdOf(o.providerTaskId) ?? taskIdOf(o.kieTaskId)
}

/**
 * The same output with its task ({@link outputTaskIdOf}) under `kieTaskId`,
 * the key the shared run-result rules read (`runResultTaskFields`,
 * @nodaro/render-rules). The very value when it already carries that task
 * there, or carries none. Never mutates.
 */
export function withOutputTaskAsKieTaskId<T>(output: T): T {
  const task = outputTaskIdOf(output)
  if (task === undefined || (output as { readonly kieTaskId?: unknown }).kieTaskId === task) return output
  return { ...(output as Record<string, unknown>), kieTaskId: task } as T
}

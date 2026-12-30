/** The values an app's field card offers, less the choices the app left out at publish: the rule its runs share. */
export { appOfferedValues } from "@nodaro/render-rules"

/** A field's current value in an app: the run's value where the user set one, else the node's saved one. */
export function appFieldValueOf(
  nodes: ReadonlyArray<{ readonly id: string; readonly data?: unknown }>,
  inputValues: Readonly<Record<string, Readonly<Record<string, unknown>> | undefined>>,
): (nodeId: string, field: string) => unknown {
  const byId = new Map(nodes.map((n) => [n.id, (n.data ?? {}) as Record<string, unknown>]))
  return (nodeId, field) => {
    const run = inputValues[nodeId]
    if (run && Object.hasOwn(run, field)) return run[field]
    return byId.get(nodeId)?.[field]
  }
}

import { leftOutFieldValues, leftOutValueKey, type LeftOutChoices } from "@nodaro/render-rules"
import { runningAllowedValues } from "@nodaro/shared/models"

type AllowedValue = string | number | boolean

/**
 * The values an app's field card offers, with the choices the app left out at publish taken away
 * (`@nodaro/render-rules` `app-left-out-choices.ts`: its route refused them, and a run that makes one is
 * refused). They are not offered, as a value the publisher restricted away is not: the card's
 * `allowedValues` narrows to the values the listing enumerated for the field (the publisher's own
 * restriction where set) less the ones left out beside the other fields' current values. A field that
 * leaves nothing out keeps its restriction (or none) as it was.
 */
export function appOfferedValues(
  leftOut: LeftOutChoices | null | undefined,
  nodeId: string,
  field: string,
  restricted: AllowedValue[] | undefined,
  valueOf: (nodeId: string, field: string) => unknown,
): AllowedValue[] | undefined {
  // A retired video model is offered as the model it runs as (RETIRED_VIDEO_PROVIDERS), as the run checks it.
  const allowedValues = runningAllowedValues(field, restricted)
  if (!leftOut) return allowedValues
  const out = leftOutFieldValues(leftOut, nodeId, field, valueOf)
  if (out.size === 0) return allowedValues
  const domain = leftOut.fields.find((f) => f.nodeId === nodeId && f.field === field)?.values ?? []
  const base: unknown[] = allowedValues ?? [...domain]
  return base.filter((v): v is AllowedValue => (typeof v === "string" || typeof v === "number" || typeof v === "boolean") && !out.has(leftOutValueKey(v)))
}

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

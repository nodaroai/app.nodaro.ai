import { withoutProviderNames } from "./provider-names.js"

/**
 * The sentences a failure answer carries, found by the shape of their field's
 * name rather than by a list of names: `message`, `detail`, `details` and
 * `error`, and any field whose name ends in one of them (`errorMessage`,
 * `providerError`, `failure_details`, …). A route that adds a failure field of
 * its own is covered by its name. Codes, ids, counts and every other field are
 * never read.
 */
const SENTENCE_KEY = /^(?:message|details?|error)$|(?:Message|_message|Details?|_details?|Error|_error)$/

/** A validation error's list of issues (`[{ path, message }]`). */
const ISSUES_KEY = "issues"

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

/** One field's value without provider names; the same value when nothing changes. */
function sentenceShown(key: string, value: unknown): unknown {
  if (key === ISSUES_KEY) {
    if (!Array.isArray(value)) return value
    const next = value.map((issue) => (isPlainObject(issue) ? failureTextShown(issue) : issue))
    return next.some((issue, index) => issue !== value[index]) ? next : value
  }
  if (!SENTENCE_KEY.test(key)) return value
  if (typeof value === "string") return withoutProviderNames(value)
  // An error object (`{ code, message }`): its own sentences, the same way.
  return isPlainObject(value) ? failureTextShown(value) : value
}

/**
 * `fields` with every sentence it carries (above) without provider names
 * (lib/provider-names.ts `withoutProviderNames`): a string, the sentences of
 * an object such a field holds, and each issue's message. The same object
 * when nothing changes, and on a deployment that shows its provider details
 * (where `withoutProviderNames` changes nothing), so a caller can send an
 * untouched answer exactly as it came. Never changes the object it is given.
 */
export function failureTextShown<T extends Record<string, unknown>>(fields: T): T {
  const changed = Object.entries(fields).flatMap(([key, value]) => {
    const shown = sentenceShown(key, value)
    return shown === value ? [] : [[key, shown] as const]
  })
  return changed.length === 0 ? fields : ({ ...fields, ...Object.fromEntries(changed) } as T)
}

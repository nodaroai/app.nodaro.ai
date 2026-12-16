// @reads-none reads only the operator's @file from NODARO_SURFACE_PROFILE (no default, no tracked example)
import { readFileSync } from "node:fs"

/**
 * `NODARO_SURFACE_PROFILE` as the operator wrote it, before the schema reads
 * it: the JSON value, or why there is none (a `@<file>` that cannot be read,
 * text that is not JSON). The schema's reader (`parseSurfaceProfile`) and the
 * API's boot checks read the same document through it.
 */
export type RawSurfaceProfile =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly unreadableFile?: string; readonly detail: string }

/** Undefined when nothing is set (empty or blank). Never throws. */
export function readRawSurfaceProfile(raw: string | undefined): RawSurfaceProfile | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  let text = trimmed
  if (trimmed.startsWith("@")) {
    try {
      text = readFileSync(trimmed.slice(1), "utf8")
    } catch (err) {
      return { ok: false, unreadableFile: trimmed, detail: (err as Error).message }
    }
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch (err) {
    return { ok: false, detail: (err as Error).message }
  }
}

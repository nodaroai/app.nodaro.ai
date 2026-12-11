/**
 * The storage prefixes no public address may name: a restricted file's
 * evidence (lib/evidence-keys.ts) and a blocked result's held files
 * (lib/held-keys.ts). The address gates (the job input gate, the download and
 * image proxies, the cover checks) ask {@link isReservedStoragePath} of the
 * key an address decodes to.
 *
 * Asked of the key as decoded AND as a path would be read after it: every
 * percent-escape decoded (twice at most: `%2568` is refused too), empty and
 * `.` segments dropped, `..` applied, compared without regard to case. So
 * `%68eld/…`, `held%2F…`, `//held/…` and `/./held/…` are refused as `held/…`
 * is: refusing a spelling storage would read literally costs nothing, and an
 * edge or a storage layer that normalises it would otherwise serve the file.
 *
 * A leaf: two leaf imports, pure helpers.
 */
import { EVIDENCE_STORAGE_PREFIX, isEvidenceKey } from "./evidence-keys.js"
import { HELD_STORAGE_PREFIX, isHeldKey, redactHeldKey } from "./held-keys.js"

/** `key` read as a path: decoded, empty and `.` segments dropped, `..` applied, lower case. */
export function normalizedKeyPath(key: string): string {
  let decoded = key
  for (let i = 0; i < 2; i++) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      break
    }
    if (next === decoded) break
    decoded = next
  }
  const segments: string[] = []
  for (const segment of decoded.replace(/\\/g, "/").split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") segments.pop()
    else segments.push(segment)
  }
  return segments.join("/").toLowerCase()
}

/** Whether `key`, as stored or read as a path, is under the held prefix. */
export function isHeldStoragePath(key: string): boolean {
  return isHeldKey(key) || isHeldKey(normalizedKeyPath(key))
}

/** Whether `key`, as stored or read as a path, is under the evidence or the held prefix. */
export function isReservedStoragePath(key: string): boolean {
  if (isEvidenceKey(key) || isHeldKey(key)) return true
  const path = normalizedKeyPath(key)
  return isEvidenceKey(path) || isHeldKey(path)
}

/**
 * A key as a log line or an error may show it, for ANY spelling that reads as
 * a reserved path (the same reading {@link isReservedStoragePath} decides
 * by): a held key in its exact shape with its random part replaced
 * (`held/content-check/<job>/<random>/<name>`), any other spelling of a held
 * path as `held/…`, any evidence path as `evidence/…`. Any other key is shown
 * as it is. Every line that can carry a reserved key goes through this.
 */
export function redactStoragePath(key: string): string {
  if (!isReservedStoragePath(key)) return key
  if (isHeldKey(key)) {
    const shaped = redactHeldKey(key)
    if (shaped !== key && shaped.includes("<random>")) return shaped
    return `${HELD_STORAGE_PREFIX}…`
  }
  if (isEvidenceKey(key)) return `${EVIDENCE_STORAGE_PREFIX}…`
  return isHeldKey(normalizedKeyPath(key)) ? `${HELD_STORAGE_PREFIX}…` : `${EVIDENCE_STORAGE_PREFIX}…`
}

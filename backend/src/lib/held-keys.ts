/**
 * Where a blocked result's files are held for review (decided 2026-12-09):
 * `held/content-check/<job id>/<128-bit random hex>/<file name>`, in the
 * media bucket itself, behind `CONTENT_CHECK_HOLD_FILES` (off by default).
 *
 * `held/` is a kept prefix (lib/kept-storage-prefixes.ts): no delete of the
 * app removes a key under it but the hold's own (lib/held-objects.ts). No
 * writer writes one but the hold's copy (lib/storage.ts refuses it), no
 * public address is built for one (`r2Url` refuses it), the proxies, the job
 * input gate and the cover checks refuse an address naming one, and it is
 * never a job's own file (`isOwnedObjectKey`). The random part of every key
 * is on a record administrators alone read (`content_checks`, server only).
 * The bucket itself is public on the cloud deployment, so the deployment
 * adds an edge rule refusing the path (docs/deployment.md); a self-hosted
 * bucket's policy denies it.
 *
 * A leaf: constants and pure helpers.
 */
import { randomBytes } from "node:crypto"

export const HELD_STORAGE_PREFIX = "held/"

/** The content check's own folder under the held prefix. */
export const CONTENT_CHECK_HELD_PREFIX = `${HELD_STORAGE_PREFIX}content-check/`

/** Whether `key` is under the held prefix. */
export function isHeldKey(key: string): boolean {
  return key.startsWith(HELD_STORAGE_PREFIX)
}

/** The folder every held file of job `jobId` sits in. */
export function contentCheckHeldFolderOf(jobId: string): string {
  return `${CONTENT_CHECK_HELD_PREFIX}${jobId}/`
}

/** 128 random bits, as 32 hex digits: the part of a held key nobody can guess. */
export function heldKeyToken(): string {
  return randomBytes(16).toString("hex")
}

const TOKEN_RE = /^[0-9a-f]{32}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** A held file's name: the source's own, cut to what a key segment safely holds. */
const UNSAFE_NAME_CHARS = /[^A-Za-z0-9._-]/g

/** The file name a held copy of `sourceKey` keeps: the source's last segment, nothing outside a plain name. */
export function heldFileNameOf(sourceKey: string): string {
  const base = sourceKey.slice(sourceKey.lastIndexOf("/") + 1).replace(UNSAFE_NAME_CHARS, "_").slice(-120)
  return base.replace(/^\.+/, "") || "file"
}

/** The held key of `sourceKey`, for job `jobId`, under a fresh random token. */
export function contentCheckHeldKeyOf(jobId: string, sourceKey: string, token: string = heldKeyToken()): string {
  return `${contentCheckHeldFolderOf(jobId)}${token}/${heldFileNameOf(sourceKey)}`
}

/** The job id of a content-check held key (`held/content-check/<job id>/<token>/<name>`), or null for any other key. */
export function jobIdOfContentCheckHeldKey(key: string): string | null {
  if (!key.startsWith(CONTENT_CHECK_HELD_PREFIX)) return null
  const [jobId, token, name, ...rest] = key.slice(CONTENT_CHECK_HELD_PREFIX.length).split("/")
  if (rest.length > 0 || !jobId || !token || !name) return null
  return UUID_RE.test(jobId) && TOKEN_RE.test(token) ? jobId : null
}

/** Whether `key` is a content-check held key of job `jobId`, in the exact shape the hold writes. */
export function isContentCheckHeldKeyOf(jobId: string, key: string): boolean {
  return jobIdOfContentCheckHeldKey(key) === jobId
}

/**
 * A held key as a log line or an error may show it: its random part replaced
 * (`held/content-check/<job>/<random>/<name>`), so a log reader never learns
 * an address. Any other key under the held prefix shows the prefix alone; a
 * key outside it is returned as it is.
 */
export function redactHeldKey(key: string): string {
  if (!isHeldKey(key)) return key
  const shaped = /^(held\/content-check\/[^/]+\/)[^/]+(\/[^/]*)$/.exec(key)
  return shaped ? `${shaped[1]}<random>${shaped[2]}` : `${HELD_STORAGE_PREFIX}…`
}

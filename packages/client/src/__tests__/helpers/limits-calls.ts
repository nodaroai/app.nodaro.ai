/**
 * `uploads.upload` and `uploads.uploadLarge` read `GET /v1/uploads/limits`
 * (through the client's fetch) before they send a file. Tests about how the
 * file itself is sent look at the other requests.
 */

/** Whether a fetch call's address is the limits read. */
export function isLimitsCall(url: unknown): boolean {
  const href = typeof url === "string" ? url : url instanceof URL ? url.href : undefined
  return href !== undefined && new URL(href).pathname === "/v1/uploads/limits"
}

/** A mocked fetch's calls other than the limits read. */
export function withoutLimits<T extends readonly unknown[]>(calls: readonly T[]): T[] {
  return calls.filter((call) => !isLimitsCall(call[0]))
}

/**
 * Whether a fetch call's address is `GET /v1/uploads/by-key/:key`, which an
 * upload asks (through the client's fetch) only after its own answer was lost.
 */
export function isByKeyCall(url: unknown): boolean {
  const href = typeof url === "string" ? url : url instanceof URL ? url.href : undefined
  return href !== undefined && new URL(href).pathname.startsWith("/v1/uploads/by-key/")
}

/**
 * HeyGen API client — auth transport, request helper, error mapping.
 *
 * HeyGen auth: `X-Api-Key: <key>` header.
 * Base URL: https://api.heygen.com
 *
 * GOTCHA: HeyGen sometimes returns HTTP 200 with a body of shape
 *   `{ error: { code, message } }`
 * instead of a proper non-2xx status. Both cases are checked here.
 */

import { config } from "../../lib/config.js"
import { requireProviderKey } from "../provider-keys.js"
import { providerFetch, type EgressMeta } from "../egress.js"
import { callCreatesWork, readProviderAnswer } from "../transport-error.js"
import type { RawHeygenErrorBody } from "./types.js"

export const HEYGEN_BASE_URL = "https://api.heygen.com"

// ---------------------------------------------------------------------------
// Configuration guard
// ---------------------------------------------------------------------------

/**
 * Returns true when HEYGEN_API_KEY is set (non-empty string).
 * When false, catalog functions return empty arrays and generation calls
 * should short-circuit.
 */
export function isHeygenConfigured(): boolean {
  return !!config.HEYGEN_API_KEY
}

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

export class HeygenError extends Error {
  /** HeyGen-supplied error code string (from the error body), if present. */
  readonly code?: string
  /** HTTP status code, if the error came from a non-2xx response. */
  readonly status?: number

  constructor(message: string, opts?: { code?: string; status?: number }) {
    super(message)
    this.name = "HeygenError"
    this.code = opts?.code
    this.status = opts?.status
    // Maintain proper prototype chain for instanceof checks
    Object.setPrototypeOf(this, HeygenError.prototype)
  }
}

// ---------------------------------------------------------------------------
// Base fetch helper
// ---------------------------------------------------------------------------

/**
 * EgressMeta, plus the label a call is recorded under when its path carries an
 * id (GET /v3/videos/{video_id}): one label per endpoint, never one per id.
 */
export interface HeygenFetchMeta extends EgressMeta {
  operation?: string
}

/**
 * Fetches a HeyGen API endpoint.
 *
 * - Prepends HEYGEN_BASE_URL when the path does not start with "http".
 * - Injects `X-Api-Key` and `Content-Type: application/json` headers.
 * - Parses the JSON response.
 * - Throws `HeygenError` on non-2xx HTTP status.
 * - Throws `HeygenError` on a 200 response whose body contains
 *   `{ error: { code, message } }` (HeyGen's mixed-status error pattern).
 */
export async function heygenFetch<T>(path: string, init?: RequestInit, meta?: HeygenFetchMeta): Promise<T> {
  // isHeygenConfigured() only ever reached the catalog, so generation sent
  // `X-Api-Key: ""` and surfaced a raw HeyGen 401 after burning the retry
  // budget (community grind, 2026-08-13). Guard the fetch itself.
  requireProviderKey(config.HEYGEN_API_KEY, "HEYGEN_API_KEY")
  const url = path.startsWith("http") ? path : `${HEYGEN_BASE_URL}${path}`

  const headers: Record<string, string> = {
    "X-Api-Key": config.HEYGEN_API_KEY,
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  }

  const operation = meta?.operation ?? `heygen${new URL(url).pathname}`
  const response = await providerFetch(
    {
      provider: "heygen",
      operation,
      modelKey: meta?.modelKey ?? null,
      body: init?.body,
      dimensions: meta?.dimensions ?? {},
    },
    url,
    { ...init, headers },
  )

  // The body, read whole. A connection cut while it arrives is a network
  // failure, typed like one: a render's create may then exist (never sent
  // again), and a status read polls again (`poll-read.ts`).
  const text = await readProviderAnswer({ provider: "heygen", operation }, response, callCreatesWork(init?.method))
  // Parse JSON regardless of status — the body may contain useful error info
  let body: T & RawHeygenErrorBody
  try {
    body = JSON.parse(text) as T & RawHeygenErrorBody
  } catch {
    // Non-JSON body on an error status
    throw new HeygenError(
      `HeyGen API error: HTTP ${response.status} (non-JSON response)`,
      { status: response.status },
    )
  }

  // Non-2xx HTTP status
  if (!response.ok) {
    const message =
      (body as RawHeygenErrorBody).error?.message ??
      (body as RawHeygenErrorBody).message ??
      `HTTP ${response.status}`
    const code = (body as RawHeygenErrorBody).error?.code
    throw new HeygenError(message, { code, status: response.status })
  }

  // 200-with-error body (HeyGen's mixed-status error pattern)
  const errorBody = body as RawHeygenErrorBody
  if (errorBody.error?.message) {
    throw new HeygenError(errorBody.error.message, { code: errorBody.error.code })
  }

  return body as T
}

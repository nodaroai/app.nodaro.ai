import { inspectGlbBytes } from "@nodaro/render-rules"

/**
 * Why a model's bytes were not handed to the viewer. `network`: the file
 * could not be fetched (trying again may work). `too_large`: it is larger
 * than this load may read. `file`: its bytes failed the check (trying again
 * would not help).
 */
export class Model3dPreviewRefused extends Error {
  constructor(readonly kind: "network" | "too_large" | "file", readonly reason: string) {
    super(`The 3D preview was not loaded: ${reason}`)
    this.name = "Model3dPreviewRefused"
  }
}

/**
 * Download the one model file and check it (decided 2026-12-27). This is the
 * only request the preview makes:
 *
 *   - no cookies or credentials, no referrer;
 *   - a redirect is refused, so the bytes come from the address given (a file
 *     on the deployment's own storage) and from nowhere it points to;
 *   - the body is read up to `maxBytes` and dropped past it, whatever length
 *     the response or the result states;
 *   - the bytes are joined once, into one buffer (the response's stated
 *     length, when it is honest, sizes it up front);
 *   - the bytes are then held to the same rule the server applied when it
 *     stored the file (`inspectGlbBytes`: a glTF 2.0 binary complete in
 *     itself and bounded once opened). Only bytes that pass reach the viewer.
 *
 * An aborted request rejects with the abort itself.
 */
export async function fetchModelForPreview(url: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  let response: Response
  try {
    response = await fetch(url, { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Model3dPreviewRefused("network", "the file could not be fetched")
  }
  if (!response.ok) throw new Model3dPreviewRefused("network", `the file answered ${response.status}`)
  const header = response.headers.get("content-length")
  const stated = header !== null && /^\d+$/.test(header) ? Number(header) : undefined
  if (stated !== undefined && stated > maxBytes) {
    void response.body?.cancel()
    throw new Model3dPreviewRefused("too_large", "the file is larger than this preview loads")
  }
  let bytes: Uint8Array
  try {
    bytes = await readCapped(response, maxBytes, stated)
  } catch (error) {
    if (signal.aborted || error instanceof Model3dPreviewRefused) throw error
    throw new Model3dPreviewRefused("network", "the file could not be read to its end")
  }
  const verdict = await inspectGlbBytes(bytes)
  if (!verdict.previewable) throw new Model3dPreviewRefused("file", verdict.reason)
  return bytes
}

/** The body in one buffer, never more than `maxBytes` of it. */
async function readCapped(response: Response, maxBytes: number, stated: number | undefined): Promise<Uint8Array> {
  const tooLarge = () => new Model3dPreviewRefused("too_large", "the file is larger than this preview loads")
  const reader = response.body?.getReader()
  if (!reader) {
    const whole = new Uint8Array(await response.arrayBuffer())
    if (whole.length > maxBytes) throw tooLarge()
    return whole
  }
  // The stated length sizes the buffer once; bytes past it (a body that was packed in transit) are kept aside and joined at the end.
  let out = new Uint8Array(stated ?? 0)
  let filled = 0
  const extra: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxBytes) {
      void reader.cancel()
      throw tooLarge()
    }
    const fits = Math.min(value.length, out.length - filled)
    if (fits > 0) {
      out.set(fits === value.length ? value : value.subarray(0, fits), filled)
      filled += fits
    }
    if (fits < value.length) extra.push(fits === 0 ? value : value.subarray(fits))
  }
  if (extra.length === 0) return filled === out.length ? out : out.subarray(0, filled)
  const joined = new Uint8Array(total)
  joined.set(out.subarray(0, filled), 0)
  let at = filled
  for (const part of extra) {
    joined.set(part, at)
    at += part.length
  }
  out = joined
  return out
}

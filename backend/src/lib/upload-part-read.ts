/**
 * Reading one multipart file part into memory, but never past a limit: the
 * read settles as "too large" the moment the file passes `maxBytes`, instead
 * of buffering the rest of it first and checking its size afterwards.
 *
 * Past the limit nothing more is kept: what is still arriving is read and
 * dropped so the form parser does not stall, and the caller answers through
 * `refuseUploadRequest` (lib/upload-refusal.ts), which bounds how much more is
 * read before the connection is closed.
 */
import type { Readable } from "node:stream"

export type PartRead =
  | { readonly ok: true; readonly buffer: Buffer }
  /** `bytesRead`: what had arrived of the file when the read stopped keeping it. */
  | { readonly ok: false; readonly bytesRead: number }

/**
 * Read `file` (a part's stream; its `limit` event, from the form parser's own
 * `fileSize`, counts as too large as well) up to `maxBytes`.
 */
export function readFilePartWithin(file: Readable & { readonly truncated?: boolean }, maxBytes: number): Promise<PartRead> {
  return new Promise<PartRead>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const tooLarge = () => {
      if (settled) return
      settled = true
      chunks.length = 0
      resolve({ ok: false, bytesRead: total })
    }
    file.on("data", (chunk: Buffer) => {
      total += chunk.length
      if (settled) return
      if (total > maxBytes) tooLarge()
      else chunks.push(chunk)
    })
    file.once("limit", tooLarge)
    file.once("end", () => {
      if (file.truncated) return tooLarge()
      if (settled) return
      settled = true
      resolve({ ok: true, buffer: Buffer.concat(chunks) })
    })
    file.once("error", (err) => {
      if (settled) return
      settled = true
      reject(err)
    })
  })
}

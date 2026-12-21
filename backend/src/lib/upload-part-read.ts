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
import type { IncomingMessage } from "node:http"
import type { UploadBudgetRefusal } from "./upload-buffer-budget.js"

export type PartRead =
  | { readonly ok: true; readonly buffer: Buffer }
  /**
   * `bytesRead`: what had arrived of the file when the read stopped keeping it.
   * `overBudget`: set when it stopped because the upload buffer budget had no
   * room for more (lib/upload-buffer-budget.ts), not because the file passed `maxBytes`.
   */
  | { readonly ok: false; readonly bytesRead: number; readonly overBudget?: UploadBudgetRefusal }

/** What a read reports its bytes to as they arrive: an upload's hold on the buffer budget. */
export interface PartReadBudget {
  ensure(bytes: number): UploadBudgetRefusal | null
}

/** The code of the error a read fails with when its connection closes before the file arrived. */
export const UPLOAD_ABORTED = "UPLOAD_ABORTED"

/** Did a read fail because its connection closed before the file arrived (nothing to answer)? */
export function isUploadAborted(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === UPLOAD_ABORTED
}

export interface PartReadOptions {
  /** Grown with every chunk kept; the read stops when it has no room. */
  readonly budget?: PartReadBudget
  /**
   * The request the part arrives in: its connection closing before the body
   * is whole fails the read, which the form parser alone does not always do,
   * so the route's work (and the budget it holds) cannot wait forever.
   */
  readonly request?: IncomingMessage
}

/**
 * Read `file` (a part's stream; its `limit` event, from the form parser's own
 * `fileSize`, counts as too large as well) up to `maxBytes`.
 */
export function readFilePartWithin(
  file: Readable & { readonly truncated?: boolean },
  maxBytes: number,
  { budget, request }: PartReadOptions = {},
): Promise<PartRead> {
  return new Promise<PartRead>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    /**
     * Settle once. The read keeps nothing past this point: the chunk list is
     * emptied (after the join, so the chunks and the joined buffer are not both
     * kept for the route's whole work) and the request's close listener goes.
     */
    const settle = (done: () => void) => {
      if (settled) return
      settled = true
      request?.off("close", onRequestClose)
      done()
      chunks.length = 0
    }
    const tooLarge = (overBudget?: UploadBudgetRefusal) =>
      settle(() => resolve(overBudget ? { ok: false, bytesRead: total, overBudget } : { ok: false, bytesRead: total }))
    // Past the settle the data listener only drains: it keeps no chunk.
    file.on("data", (chunk: Buffer) => {
      total += chunk.length
      if (settled) return
      if (total > maxBytes) return tooLarge()
      const overBudget = budget?.ensure(total)
      if (overBudget) return tooLarge(overBudget)
      chunks.push(chunk)
    })
    file.once("limit", () => tooLarge())
    file.once("end", () => {
      if (file.truncated) return tooLarge()
      settle(() => resolve({ ok: true, buffer: Buffer.concat(chunks) }))
    })
    file.once("error", (err) => settle(() => reject(err)))
    function onRequestClose() {
      if (request?.complete) return
      settle(() => reject(Object.assign(new Error("the upload's connection closed before the file arrived"), { code: UPLOAD_ABORTED })))
    }
    if (request) {
      if (request.destroyed && !request.complete) onRequestClose()
      else request.once("close", onRequestClose)
    }
  })
}

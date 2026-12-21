// The part read keeps nothing once it settles (lib/upload-part-read.ts): its
// listener on the request's close goes, so the closure holding the read's
// chunks does not live as long as the request.
import { describe, it, expect } from "vitest"
import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import type { IncomingMessage } from "node:http"
import { isUploadAborted, readFilePartWithin } from "../upload-part-read.js"

function request() {
  return Object.assign(new EventEmitter(), { complete: false, destroyed: false }) as unknown as IncomingMessage & EventEmitter & { complete: boolean }
}

describe("readFilePartWithin", () => {
  it("removes its close listener once the file is read whole", async () => {
    const req = request()
    const file = new PassThrough()
    const reading = readFilePartWithin(file, 1024, { request: req })
    expect(req.listenerCount("close")).toBe(1)
    file.end(Buffer.from("hello"))
    const read = await reading
    expect(read).toEqual({ ok: true, buffer: Buffer.from("hello") })
    expect(req.listenerCount("close")).toBe(0)
  })

  it("removes it when the read stops at its limit too", async () => {
    const req = request()
    const file = new PassThrough()
    const reading = readFilePartWithin(file, 4, { request: req })
    file.write(Buffer.from("too long"))
    expect(await reading).toMatchObject({ ok: false })
    expect(req.listenerCount("close")).toBe(0)
    file.destroy()
  })

  it("fails as an abort when the connection closes before the file is whole", async () => {
    const req = request()
    const file = new PassThrough()
    const reading = readFilePartWithin(file, 1024, { request: req })
    file.write(Buffer.from("par"))
    req.emit("close")
    await expect(reading).rejects.toSatisfy(isUploadAborted)
    file.destroy()
  })
})

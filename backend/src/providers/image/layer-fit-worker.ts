// @reads-none reads only the picture and layer files its thread is handed
import { parentPort } from "node:worker_threads"
import { fitLayer, prepareFitPicture, type FitPicture } from "./layer-fit.js"

/**
 * The fit thread (started by layer-fit-thread.ts, one per job): the layer
 * fit's pixel search runs here, never on the thread that serves the process.
 *
 *   in  `{ type: "picture", path }`            → out `{ type: "picture", ok }`
 *   in  `{ type: "layer", id, path, budgetMs }` → out `{ type: "fit", id, fit }`
 *
 * One message at a time. A layer's budget is counted here, from the moment its
 * search starts, so time the job spent waiting for this thread is not the
 * layer's. `fitLayer` never throws; a layer asked for before a picture was
 * read is answered as an error.
 *
 * The image library's thread count and cache are settings of the whole
 * process, not of this thread, so they are not changed here: that would slow
 * every other image step of the server.
 */
const port = parentPort
if (!port) throw new Error("layer-fit-worker.ts runs only as a worker thread")

let picture: FitPicture | undefined

type Ask = { type: "picture"; path: string } | { type: "layer"; id: number; path: string; budgetMs: number }

port.on("message", (ask: Ask) => {
  void (async () => {
    if (ask.type === "picture") {
      try {
        picture = await prepareFitPicture(ask.path)
        port.postMessage({ type: "picture", ok: true })
      } catch {
        port.postMessage({ type: "picture", ok: false })
      }
      return
    }
    const fit = picture ? await fitLayer(picture, ask.path, { budgetMs: ask.budgetMs }) : { placed: false, confidence: 0, reason: "error" }
    port.postMessage({ type: "fit", id: ask.id, fit })
  })()
})

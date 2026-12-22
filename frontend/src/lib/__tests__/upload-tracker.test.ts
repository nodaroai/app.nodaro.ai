import { afterEach, describe, expect, it } from "vitest"
import { UploadCancelledError, isUploadCancelled, showUpload, trackUpload, useUploadTracker, type UploadAttempt } from "../upload-tracker"

const file = new File([new Uint8Array(100)], "clip.mp4", { type: "video/mp4" })
const FINAL = new Error("final")
const options = {
  reasonOf: (err: unknown) => `failed: ${(err as Error).message}`,
  isFinal: (err: unknown) => err === FINAL,
  isResumable: (err: unknown) => (err as Error).message === "interrupted",
}
const entry = (id: string) => useUploadTracker.getState().uploads[id]

/** An attempt the test settles by hand, recording its signal and progress callback. */
function controlled<T>() {
  const tries: Array<{ signal: AbortSignal; progress: (l: number, t: number) => void; resolve: (v: T) => void; reject: (e: unknown) => void }> = []
  const attempt: UploadAttempt<T> = (signal, progress) =>
    new Promise<T>((resolve, reject) => {
      tries.push({ signal, progress, resolve, reject })
      signal.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
  return { attempt, tries }
}

const flush = () => new Promise((r) => setTimeout(r, 0))
let hides: Array<() => void> = []
const show = (id: string) => hides.push(showUpload(id))

afterEach(() => {
  for (const hide of hides) hide()
  hides = []
  useUploadTracker.setState({ uploads: {}, views: {} })
})

describe("trackUpload", () => {
  it("shows progress that never goes down, and clears it when the upload is stored", async () => {
    show("a")
    const { attempt, tries } = controlled<string>()
    const seen: number[] = []
    const done = trackUpload("a", file, attempt, { ...options, onProgress: (l) => seen.push(l) })
    expect(entry("a")).toMatchObject({ phase: "uploading", fileName: "clip.mp4", loaded: 0, total: 100 })
    tries[0]!.progress(40, 100)
    tries[0]!.progress(20, 100)
    tries[0]!.progress(70, 100)
    expect(entry("a")).toMatchObject({ phase: "uploading", loaded: 70 })
    expect(seen).toEqual([40, 70])
    tries[0]!.resolve("stored")
    await expect(done).resolves.toBe("stored")
    expect(entry("a")).toBeUndefined()
  })

  it("a cancel aborts the request and rejects as cancelled", async () => {
    show("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, options)
    const current = entry("a")
    if (current?.phase !== "uploading") throw new Error("not uploading")
    current.cancel()
    const err = await done.catch((e: unknown) => e)
    expect(err).toBeInstanceOf(UploadCancelledError)
    expect(isUploadCancelled(err)).toBe(true)
    expect(tries[0]!.signal.aborted).toBe(true)
    expect(entry("a")).toBeUndefined()
  })

  it("the caller's own abort rejects with its reason", async () => {
    show("a")
    const own = new AbortController()
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, signal: own.signal })
    own.abort("left the page")
    await expect(done).rejects.toBe("left the page")
    expect(tries[0]!.signal.aborted).toBe(true)
  })

  it("a failure where it is shown stays there with its file; retry tries again and finishes the same call", async () => {
    show("a")
    const { attempt, tries } = controlled<string>()
    let settled = false
    const done = trackUpload("a", file, attempt, options).finally(() => (settled = true))
    tries[0]!.reject(new Error("interrupted"))
    await flush()
    const failed = entry("a")
    expect(failed).toMatchObject({ phase: "failed", reason: "failed: interrupted", resumable: true, file })
    expect(settled).toBe(false)
    if (failed?.phase !== "failed") throw new Error("not failed")
    failed.retry()
    failed.retry()
    expect(tries).toHaveLength(2)
    expect(entry("a")).toMatchObject({ phase: "uploading", loaded: 0 })
    tries[1]!.resolve("stored")
    await expect(done).resolves.toBe("stored")
  })

  it("the caller giving the work up while a failure is on screen settles it with the caller's reason", async () => {
    show("a")
    const own = new AbortController()
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, signal: own.signal })
    tries[0]!.reject(new Error("network"))
    await flush()
    expect(entry("a")?.phase).toBe("failed")
    const reason = new Error("closed")
    own.abort(reason)
    await expect(done).rejects.toBe(reason)
    expect(entry("a")).toBeUndefined()
  })

  it("a failure the person dismisses rejects as cancelled (they have seen it)", async () => {
    show("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, options)
    const err = new Error("network")
    tries[0]!.reject(err)
    await flush()
    const failed = entry("a")
    if (failed?.phase !== "failed") throw new Error("not failed")
    expect(failed.resumable).toBe(false)
    failed.dismiss()
    const got = await done.catch((e: unknown) => e)
    expect(isUploadCancelled(got)).toBe(true)
    expect(entry("a")).toBeUndefined()
  })

  it("the last place showing a failure going away rejects with the failure, for the caller to tell", async () => {
    show("a")
    show("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, options)
    const err = new Error("network")
    tries[0]!.reject(err)
    await flush()
    hides.pop()!()
    await flush()
    expect(entry("a")?.phase).toBe("failed")
    hides.pop()!()
    await expect(done).rejects.toBe(err)
  })

  it("a place that moves (removed and added in one go) keeps the failure", async () => {
    show("a")
    const { attempt, tries } = controlled<string>()
    void trackUpload("a", file, attempt, options).catch(() => undefined)
    tries[0]!.reject(new Error("network"))
    await flush()
    hides.pop()!()
    show("a")
    await flush()
    expect(entry("a")?.phase).toBe("failed")
  })

  it("rejects at once where nothing shows the upload, and for a final failure", async () => {
    const first = controlled<string>()
    const unseen = trackUpload("a", file, first.attempt, options)
    const err = new Error("network")
    first.tries[0]!.reject(err)
    await expect(unseen).rejects.toBe(err)

    show("b")
    const second = controlled<string>()
    const final = trackUpload("b", file, second.attempt, options)
    second.tries[0]!.reject(FINAL)
    await expect(final).rejects.toBe(FINAL)
    expect(entry("b")).toBeUndefined()
  })

  it("a new upload under the same id dismisses a failed one", async () => {
    show("a")
    const first = controlled<string>()
    const old = trackUpload("a", file, first.attempt, options)
    const err = new Error("network")
    first.tries[0]!.reject(err)
    await flush()
    const second = controlled<string>()
    const next = trackUpload("a", file, second.attempt, options)
    expect(isUploadCancelled(await old.catch((e: unknown) => e))).toBe(true)
    second.tries[0]!.resolve("stored")
    await expect(next).resolves.toBe("stored")
  })
})

describe("trackUpload with a target", () => {
  /** A place the test removes or brings back by hand. */
  function place() {
    let exists = true
    let gone = false
    const listeners = new Set<() => void>()
    return {
      target: {
        exists: () => exists,
        gone: () => gone,
        subscribe: (cb: () => void) => {
          listeners.add(cb)
          return () => listeners.delete(cb)
        },
      },
      scrollOut: () => {
        exists = true
      },
      remove: () => {
        exists = false
        gone = true
        for (const cb of [...listeners]) cb()
      },
      listeners,
    }
  }

  it("tells, once, of a failure left waiting where nothing shows it, and keeps it for Retry", async () => {
    const p = place()
    const told: string[] = []
    const onHiddenFailure = (f: { fileName: string; reason: string }) => told.push(`${f.fileName}: ${f.reason}`)
    let hide = showUpload("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, target: p.target, onHiddenFailure })
    tries[0]!.reject(new Error("lost"))
    await flush()
    expect(told).toEqual([])
    hide()
    await flush()
    expect(told).toEqual(["clip.mp4: failed: lost"])
    hide = showUpload("a")
    showUpload("a")()
    await flush()
    hide()
    await flush()
    expect(told).toHaveLength(1)
    const failed = entry("a")
    if (failed?.phase !== "failed") throw new Error("not failed")
    failed.retry()
    tries[1]!.resolve("stored")
    await expect(done).resolves.toBe("stored")
  })

  it("tells of a failure that happens while nothing shows it", async () => {
    const p = place()
    const told: string[] = []
    const hide = showUpload("a")
    const { attempt, tries } = controlled<string>()
    void trackUpload("a", file, attempt, { ...options, target: p.target, onHiddenFailure: (f) => told.push(f.fileName) }).catch(() => {})
    hide()
    await flush()
    tries[0]!.reject(new Error("lost"))
    await flush()
    expect(told).toEqual(["clip.mp4"])
    expect(entry("a")?.phase).toBe("failed")
  })

  it("keeps a failure waiting while its place exists off screen (a node scrolled out of view), and Retry still works", async () => {
    const p = place()
    const hide = showUpload("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, target: p.target })
    hide()
    p.scrollOut()
    tries[0]!.reject(new Error("interrupted"))
    await flush()
    expect(entry("a")).toMatchObject({ phase: "failed" })
    show("a")
    const waiting = entry("a")
    if (waiting?.phase !== "failed") throw new Error("expected a failure waiting")
    waiting.retry()
    tries[1]!.resolve("stored")
    await expect(done).resolves.toBe("stored")
  })

  it("cancels the upload when its place goes away while it is out, and stops listening", async () => {
    const p = place()
    show("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, target: p.target })
    p.remove()
    await expect(done).rejects.toBeInstanceOf(UploadCancelledError)
    expect(tries[0]!.signal.aborted).toBe(true)
    expect(entry("a")).toBeUndefined()
    expect(p.listeners.size).toBe(0)
  })

  it("dismisses a waiting failure when its place goes away", async () => {
    const p = place()
    show("a")
    const { attempt, tries } = controlled<string>()
    const done = trackUpload("a", file, attempt, { ...options, target: p.target })
    tries[0]!.reject(new Error("interrupted"))
    await flush()
    expect(entry("a")).toMatchObject({ phase: "failed" })
    p.remove()
    await expect(done).rejects.toBeInstanceOf(UploadCancelledError)
    expect(entry("a")).toBeUndefined()
  })

  it("remembers the control that had focus when the upload started", () => {
    const button = document.createElement("button")
    document.body.append(button)
    button.focus()
    show("a")
    const { attempt } = controlled<string>()
    void trackUpload("a", file, attempt, options).catch(() => {})
    expect(entry("a")).toMatchObject({ returnFocus: button })
    button.remove()
  })
})

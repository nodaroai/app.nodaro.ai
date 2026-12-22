import { create } from "zustand"

/**
 * Uploads in progress and uploads that failed, by the id of the place that
 * shows them (a node, an input card, a dialog). Held in memory only, never in
 * node data, so a progress tick never touches autosave or undo.
 *
 * An upload that fails where its place is on screen stays there, failed, with
 * its file: the person can try again (a large upload continues where it
 * stopped) or dismiss it. Its caller's promise waits meanwhile, so a retry
 * that succeeds finishes the caller's own work as if nothing had failed. The
 * person dismissing it (or starting another upload in its place) rejects it as
 * cancelled: they have seen it. The place showing it going away rejects it
 * with the failure, for the caller to tell another way. Where nothing shows the upload, or the
 * failure is one trying again cannot change (a file too large, a full
 * storage), the promise rejects at once, as before.
 */
export type TrackedUpload =
  | {
      readonly phase: "uploading"
      readonly fileName: string
      /** Bytes of the file sent so far; never goes down within one try. */
      readonly loaded: number
      readonly total: number
      readonly cancel: () => void
      /** Where focus goes back when the upload is cancelled: the control that started it. */
      readonly returnFocus: HTMLElement | null
    }
  | {
      readonly phase: "failed"
      readonly fileName: string
      /** The failure, worded for the person. */
      readonly reason: string
      /** The failure was an interruption a later pick of the same file continues (a large upload). */
      readonly resumable: boolean
      /** The file, kept for {@link retry}. */
      readonly file: File
      readonly retry: () => void
      /** The person drops it: the caller's promise rejects as cancelled. */
      readonly dismiss: () => void
      /** Nothing shows it any more: the caller's promise rejects with the failure. */
      readonly abandon: () => void
      /** It waits where nothing shows it (its place exists off screen): its caller tells the person, once. */
      readonly hidden: () => void
      /** Where focus goes back when the failure is dismissed. */
      readonly returnFocus: HTMLElement | null
    }

interface UploadTrackerState {
  readonly uploads: Readonly<Record<string, TrackedUpload>>
  /** How many places show each id right now. */
  readonly views: Readonly<Record<string, number>>
}

export const useUploadTracker = create<UploadTrackerState>(() => ({ uploads: {}, views: {} }))

function setUpload(id: string, upload: TrackedUpload | undefined): void {
  useUploadTracker.setState((state) => {
    const uploads = { ...state.uploads }
    if (upload) uploads[id] = upload
    else delete uploads[id]
    return { uploads }
  })
}

/**
 * Registers a place showing `id`; returns its removal. When the last place
 * goes, a failed upload is dismissed: checked once the render that removed it
 * is done, so a place that moves (one removed, one added in the same render)
 * keeps it.
 */
export function showUpload(id: string): () => void {
  useUploadTracker.setState((state) => ({ views: { ...state.views, [id]: (state.views[id] ?? 0) + 1 } }))
  return () => {
    useUploadTracker.setState((state) => {
      const views = { ...state.views }
      const left = (views[id] ?? 1) - 1
      if (left > 0) views[id] = left
      else delete views[id]
      return { views }
    })
    queueMicrotask(() => {
      const upload = useUploadTracker.getState().uploads[id]
      if (upload?.phase !== "failed") return
      if (!isWanted(id)) upload.abandon()
      else if (!isShown(id)) upload.hidden()
    })
  }
}

const isShown = (id: string): boolean => (useUploadTracker.getState().views[id] ?? 0) > 0

/** Uploads whose place exists though it is not on screen now (a node scrolled out of view), by id. */
const kept = new Map<string, () => boolean>()

/** Shown now, or its place still exists: a failure waits there for Retry. */
const isWanted = (id: string): boolean => isShown(id) || (kept.get(id)?.() ?? false)

/**
 * Where an upload's result goes, as far as the tracker needs to know it:
 * `exists`, the place still exists though it may be off screen (a failure
 * waits for it); `gone`, the slot the result was for is gone (its node
 * deleted, its row removed, another workflow opened): the upload is cancelled
 * or its failure dismissed, and the caller writes nothing. `subscribe` calls
 * back on any change that may answer either differently.
 */
export interface UploadTarget {
  readonly exists: () => boolean
  readonly gone: () => boolean
  readonly subscribe: (onChange: () => void) => () => void
}

/** The control that has focus now (the one that started the upload), or null for none. */
function focusedControl(): HTMLElement | null {
  if (typeof document === "undefined") return null
  const active = document.activeElement
  return active instanceof HTMLElement && active !== document.body ? active : null
}

/** The person's cancel: the rejection an upload they cancelled ends with. */
export class UploadCancelledError extends Error {
  constructor() {
    super("upload cancelled")
    this.name = "UploadCancelledError"
  }
}

/** Whether `err` ends an upload the person cancelled (nothing to tell them). */
export function isUploadCancelled(err: unknown): boolean {
  return err instanceof UploadCancelledError
}

export interface TrackOptions {
  /** The caller's own cancel; the person's Cancel is added to it. */
  readonly signal?: AbortSignal
  /** The caller's own progress, called as the tracked one is. */
  readonly onProgress?: (loaded: number, total: number) => void
  /** The failure, worded for the person. */
  readonly reasonOf: (err: unknown) => string
  /** Whether trying again cannot change the failure: rejected at once, as before. */
  readonly isFinal: (err: unknown) => boolean
  /** Whether a later pick of the same file continues the failed upload. */
  readonly isResumable: (err: unknown) => boolean
  /** Where the result goes (see {@link UploadTarget}); without one, only what is on screen counts. */
  readonly target?: UploadTarget
  /**
   * Called once per failure that waits for Retry where nothing shows it (it
   * failed, or the last view of it went, while its place still exists): the
   * caller tells the person, and where to retry.
   */
  readonly onHiddenFailure?: (failure: { readonly fileName: string; readonly reason: string }) => void
}

/** One try of the upload, with the signal that cancels it and its progress. */
export type UploadAttempt<T> = (signal: AbortSignal, onProgress: (loaded: number, total: number) => void) => Promise<T>

/**
 * Runs `attempt` for `file` under `id`, showing its progress there. A cancel
 * rejects with {@link UploadCancelledError} (or the caller's own reason), a
 * failure as described in {@link TrackedUpload}.
 */
export function trackUpload<T>(id: string, file: File, attempt: UploadAttempt<T>, options: TrackOptions): Promise<T> {
  // A failed upload still on screen under this id gives way to the new one.
  const previous = useUploadTracker.getState().uploads[id]
  if (previous?.phase === "failed") previous.dismiss()

  const returnFocus = focusedControl()
  const target = options.target
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let stopWatching: (() => void) | undefined
    let activeCancel: (() => void) | undefined
    let activeFailure: TrackedUpload | undefined
    const finish = (): void => {
      stopWatching?.()
      stopWatching = undefined
      if (target && kept.get(id) === target.exists) kept.delete(id)
    }
    const resolve = (value: T): void => {
      finish()
      resolvePromise(value)
    }
    const reject = (reason: unknown): void => {
      finish()
      rejectPromise(reason)
    }
    if (target) {
      kept.set(id, target.exists)
      // The slot going away meanwhile ends the upload: nothing is written for it.
      stopWatching = target.subscribe(() => {
        if (!target.gone()) return
        const current = useUploadTracker.getState().uploads[id]
        if (current?.phase === "uploading" && current.cancel === activeCancel) current.cancel()
        else if (current?.phase === "failed" && current === activeFailure) current.dismiss()
      })
    }
    const run = (): void => {
      if (target?.gone()) {
        if (activeFailure && useUploadTracker.getState().uploads[id] === activeFailure) setUpload(id, undefined)
        reject(new UploadCancelledError())
        return
      }
      const controller = new AbortController()
      const own = options.signal
      const onOwnAbort = () => controller.abort(own?.reason)
      if (own?.aborted) controller.abort(own.reason)
      else own?.addEventListener("abort", onOwnAbort, { once: true })
      let cancelled = false
      let loaded = 0
      const cancel = (): void => {
        cancelled = true
        controller.abort(new UploadCancelledError())
      }
      activeCancel = cancel
      setUpload(id, { phase: "uploading", fileName: file.name, loaded: 0, total: file.size, cancel, returnFocus })
      const onProgress = (sent: number, total: number): void => {
        if (sent < loaded) return
        loaded = sent
        const current = useUploadTracker.getState().uploads[id]
        if (current?.phase === "uploading" && current.cancel === cancel) setUpload(id, { ...current, loaded: sent, total })
        options.onProgress?.(sent, total)
      }
      const mine = (): boolean => {
        const current = useUploadTracker.getState().uploads[id]
        return current?.phase === "uploading" && current.cancel === cancel
      }
      attempt(controller.signal, onProgress).then(
        (result) => {
          own?.removeEventListener("abort", onOwnAbort)
          if (mine()) setUpload(id, undefined)
          resolve(result)
        },
        (err: unknown) => {
          own?.removeEventListener("abort", onOwnAbort)
          const wasMine = mine()
          if (cancelled || own?.aborted) {
            if (wasMine) setUpload(id, undefined)
            reject(cancelled ? new UploadCancelledError() : own?.reason)
            return
          }
          if (!wasMine || options.isFinal(err) || !isWanted(id)) {
            if (wasMine) setUpload(id, undefined)
            reject(err)
            return
          }
          let settled = false
          let told = false
          const reason = options.reasonOf(err)
          const settle = (reason: unknown): void => {
            if (settled) return
            settled = true
            if (useUploadTracker.getState().uploads[id] === failed) setUpload(id, undefined)
            reject(reason)
          }
          const failed: TrackedUpload = {
            phase: "failed",
            fileName: file.name,
            reason,
            resumable: options.isResumable(err),
            file,
            retry: () => {
              if (settled) return
              settled = true
              run()
            },
            dismiss: () => settle(new UploadCancelledError()),
            abandon: () => settle(err),
            hidden: () => {
              if (settled || told) return
              told = true
              options.onHiddenFailure?.({ fileName: file.name, reason })
            },
            returnFocus,
          }
          activeFailure = failed
          setUpload(id, failed)
          if (!isShown(id)) failed.hidden()
          // The caller giving the work up meanwhile (closing its dialog) settles it as a cancel would.
          own?.addEventListener("abort", () => settle(own.reason), { once: true })
        },
      )
    }
    run()
  })
}

import { useCallback, useId, useState } from "react"
import {
  uploadFile,
  StorageExceededError,
  isFinalUploadFailure,
  isResumableUploadFailure,
  uploadFailureText,
  type UploadOptions,
  type UploadResult,
} from "@/lib/api"
import { toast } from "sonner"
import { tx } from "@/lib/i18n"
import { isUploadCancelled, trackUpload, useUploadTracker, type UploadTarget } from "@/lib/upload-tracker"

export { isUploadCancelled }

export interface StorageExceededState {
  readonly exceeded: boolean
  readonly usedBytes: number
  readonly quotaBytes: number
  readonly remainingBytes: number
  readonly tier: string
}

export interface FileUploadState {
  readonly isUploading: boolean
  readonly uploadError: string | null
}

const EMPTY_STORAGE: StorageExceededState = {
  exceeded: false,
  usedBytes: 0,
  quotaBytes: 0,
  remainingBytes: 0,
  tier: "free",
}

/** An upload's options, and where its result goes (`upload-target`): a failure waits while that place exists, and the upload ends when it is gone. */
export interface TrackedUploadOptions extends UploadOptions {
  readonly target?: UploadTarget
  /**
   * For a place shown only in a panel or a window (a table cell in the
   * settings, Extra references): where the person retries, worded to follow
   * "It waits in". A failure that waits there with nothing showing it (the
   * panel closed) is then told once, in a message with the file, the reason
   * and this place; it still waits for Retry there.
   */
  readonly retryWhere?: () => string
}

/**
 * `uploadFile`, tracked under `id` for `<UploadStatus uploadId={id}>`: for a
 * place that uploads outside a component (a drop on the canvas uploads for
 * the node it creates). Rejects as `useFileUpload`'s `upload` does.
 */
export function uploadTracked(id: string, file: File, userId: string | undefined, options: TrackedUploadOptions = {}): Promise<UploadResult> {
  const { target, retryWhere, ...send } = options
  return trackUpload(id, file, (signal, onProgress) => uploadFile(file, userId, { ...send, signal, onProgress }), {
    ...(send.signal ? { signal: send.signal } : {}),
    ...(send.onProgress ? { onProgress: send.onProgress } : {}),
    ...(target ? { target } : {}),
    ...(retryWhere
      ? { onHiddenFailure: ({ reason }: { readonly reason: string }) => toast.error(tx("upload.waitsOutOfView", { reason, where: retryWhere() })) }
      : {}),
    reasonOf: (err) => uploadFailureText(err, file.name),
    isFinal: isFinalUploadFailure,
    isResumable: isResumableUploadFailure,
  })
}

/**
 * Uploads a file, tracked under `uploadId` (the given one, or one of this
 * hook's own) so `<UploadStatus uploadId>` shows its progress with Cancel,
 * and a failure with its reason and Retry (see `trackUpload`).
 *
 * `upload` resolves with the stored file. It rejects when the person cancels
 * (`isUploadCancelled`: nothing to tell them), when the failure is final (a
 * file too large, a full storage: `uploadError` and `storageExceeded` say
 * so), when a failed upload is dismissed, and at once when nothing shows the
 * upload. A retry that succeeds resolves the same call.
 */
export function useFileUpload(uploadId?: string) {
  const ownId = useId()
  const id = uploadId ?? `upload${ownId}`
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [storageExceeded, setStorageExceeded] = useState<StorageExceededState>(EMPTY_STORAGE)
  // Narrow reads: the phase and a failed upload's file change a few times per upload, its progress on every tick (only `<UploadStatus>` reads that).
  const phase = useUploadTracker((s) => s.uploads[id]?.phase)
  const failedFile = useUploadTracker((s) => {
    const tracked = s.uploads[id]
    return tracked?.phase === "failed" ? tracked.file : null
  })

  const upload = useCallback(
    async (file: File, options: TrackedUploadOptions = {}): Promise<UploadResult> => {
      setUploadError(null)
      setStorageExceeded(EMPTY_STORAGE)
      try {
        // The server stores the file for the signed-in account; no account id is sent (so no router or auth hook is needed here).
        return await uploadTracked(id, file, undefined, options)
      } catch (err) {
        if (isUploadCancelled(err) || options.signal?.aborted) throw err
        if (err instanceof StorageExceededError) {
          setStorageExceeded({
            exceeded: true,
            usedBytes: err.usedBytes,
            quotaBytes: err.quotaBytes,
            remainingBytes: err.remainingBytes,
            tier: err.tier,
          })
        }
        setUploadError(uploadFailureText(err, file.name))
        throw err
      }
    },
    [id],
  )

  const clearError = useCallback(() => {
    setUploadError(null)
  }, [])

  const clearStorageExceeded = useCallback(() => {
    setStorageExceeded(EMPTY_STORAGE)
  }, [])

  const cancel = useCallback(() => {
    const current = useUploadTracker.getState().uploads[id]
    if (current?.phase === "uploading") current.cancel()
  }, [id])

  /** Gives up whatever is under this id: an upload going up is cancelled, a failure waiting is dismissed (a dialog closing). */
  const discard = useCallback(() => {
    const current = useUploadTracker.getState().uploads[id]
    if (current?.phase === "uploading") current.cancel()
    else if (current?.phase === "failed") current.dismiss()
  }, [id])

  const retry = useCallback(() => {
    const current = useUploadTracker.getState().uploads[id]
    if (current?.phase === "failed") current.retry()
  }, [id])

  return {
    upload,
    uploadId: id,
    isUploading: phase === "uploading",
    /** The file of a failed upload still on screen, kept for `retry`. */
    failedFile,
    cancel,
    discard,
    retry,
    uploadError,
    clearError,
    storageExceeded,
    clearStorageExceeded,
  }
}

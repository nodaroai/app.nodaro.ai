import { useEffect, useRef } from "react"
import { AlertCircle, RotateCcw, X } from "lucide-react"
import { useT } from "@/lib/i18n"
import { formatNumber } from "@/lib/i18n/format"
import { cn } from "@/lib/utils"
import { showUpload, useUploadTracker } from "@/lib/upload-tracker"

interface UploadStatusProps {
  /** The id the upload is tracked under (`useFileUpload`'s `uploadId`). */
  readonly uploadId: string
  readonly className?: string
  /** A smaller layout, for a node or a small card. */
  readonly compact?: boolean
}

/**
 * An upload in progress, or one that failed, where the person started it: a
 * percent bar with Cancel while it goes up; once failed, the reason (read out
 * as it appears) with Retry, which keeps the file and continues a large
 * upload where it stopped, and a button to dismiss it. Renders nothing
 * otherwise. While it is mounted, a failed upload stays failed here instead
 * of rejecting at once (see `trackUpload`).
 */
export function UploadStatus({ uploadId, className, compact = false }: UploadStatusProps) {
  const t = useT()
  const upload = useUploadTracker((s) => s.uploads[uploadId])
  useEffect(() => showUpload(uploadId), [uploadId])
  const rootRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // Retry replaces its own button with Cancel: focus follows it there.
  const focusCancel = useRef(false)
  const phase = upload?.phase
  useEffect(() => {
    if (phase !== "uploading" || !focusCancel.current) return
    focusCancel.current = false
    cancelRef.current?.focus()
  }, [phase])
  if (!upload) return null

  /** Cancel and dismiss remove this status: focus goes back to what started the upload, never to the page. */
  const leave = (end: () => void): void => {
    returnFocus(upload.returnFocus, rootRef.current)
    end()
  }

  const text = compact ? "text-[11px]" : "text-xs"
  if (upload.phase === "uploading") {
    const fraction = upload.total > 0 ? Math.min(1, upload.loaded / upload.total) : 0
    return (
      <div ref={rootRef} className={cn("flex w-full items-center gap-2", className)} data-testid="upload-progress">
        <progress
          className={cn(
            "h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-muted",
            "[&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-[#ff0073] [&::-moz-progress-bar]:bg-[#ff0073]",
          )}
          max={upload.total > 0 ? upload.total : 1}
          value={upload.total > 0 ? Math.min(upload.loaded, upload.total) : 0}
          aria-label={t("upload.progressLabel", { name: upload.fileName })}
        />
        <span className={cn("shrink-0 tabular-nums text-muted-foreground", text)} aria-hidden="true">
          {formatNumber(fraction, { style: "percent", maximumFractionDigits: 0 })}
        </span>
        <button
          ref={cancelRef}
          type="button"
          className={cn("nodrag shrink-0 rounded px-1.5 py-0.5 font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-[#ff0073]", text)}
          onClick={(e) => {
            e.stopPropagation()
            leave(upload.cancel)
          }}
          aria-label={t("upload.cancelLabel", { name: upload.fileName })}
        >
          {t("common.cancel")}
        </button>
      </div>
    )
  }

  return (
    <div ref={rootRef} className={cn("flex w-full flex-col gap-1.5 rounded bg-red-500/10 px-2 py-1.5", className)} data-testid="upload-failed">
      <div className="flex items-start gap-1.5">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-400" aria-hidden="true" />
        <p role="alert" className={cn("min-w-0 flex-1 break-words text-red-400", text)}>
          {upload.reason}
        </p>
        <button
          type="button"
          className="nodrag shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-[#ff0073]"
          onClick={(e) => {
            e.stopPropagation()
            leave(upload.dismiss)
          }}
          aria-label={t("upload.dismissLabel", { name: upload.fileName })}
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      {upload.resumable && <p className={cn("text-muted-foreground", text)}>{t("upload.chooseAgainHint")}</p>}
      <button
        type="button"
        className={cn(
          "nodrag inline-flex items-center gap-1 self-start rounded bg-cta px-2 py-1 font-medium text-white hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff0073]",
          text,
        )}
        onClick={(e) => {
          e.stopPropagation()
          focusCancel.current = true
          upload.retry()
        }}
        aria-label={t("upload.retryLabel", { name: upload.fileName })}
      >
        <RotateCcw className="h-3 w-3" aria-hidden="true" />
        {t("common.retry")}
      </button>
    </div>
  )
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="file"]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Whether focus can go to `el` now: in the page, enabled, not hidden, and not a file input (those are kept out of sight). */
function canFocus(el: HTMLElement | null): el is HTMLElement {
  if (!el?.isConnected || !el.matches(FOCUSABLE)) return false
  return el.closest("[hidden], [inert], [aria-hidden='true'], .hidden") === null
}

/**
 * Moves focus to the control that started the upload, or, when it is gone or
 * cannot take focus (a hidden file input), to the nearest control around the
 * status that can; left alone when focus is elsewhere already.
 */
function returnFocus(started: HTMLElement | null, status: HTMLElement | null): void {
  if (typeof document === "undefined") return
  const active = document.activeElement
  const holdsFocus = active === null || active === document.body || (status !== null && status.contains(active))
  if (!holdsFocus) return
  if (canFocus(started) && !status?.contains(started)) {
    started.focus()
    return
  }
  for (let around = status?.parentElement ?? null, depth = 0; around && depth < 6; around = around.parentElement, depth++) {
    const near = Array.from(around.querySelectorAll<HTMLElement>(FOCUSABLE)).find((el) => !status?.contains(el) && canFocus(el))
    if (near) {
      near.focus()
      return
    }
  }
}

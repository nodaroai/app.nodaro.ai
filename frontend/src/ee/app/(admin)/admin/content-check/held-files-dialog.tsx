/**
 * Admin → Content Check: a blocked result's held files (decided 2026-12-09).
 *
 * With `CONTENT_CHECK_HOLD_FILES` on, a result the check blocks keeps its
 * files for 7 days so an admin can review the block. "Held files" on a
 * blocked result whose files are held opens them here, with when they expire.
 * Every view is recorded in the admin log before the server sends a byte. The
 * files come down through the admin route only: there is no address to share.
 *
 * A picture up to `INLINE_PICTURE_BYTES` is shown inline (MediaPreview keeps
 * it in the tab only while the dialog is open). A sound, any other
 * file and a larger picture are never fetched on their own: each is offered
 * as a download, fetched only when the admin asks for it.
 *
 * English only (an operator surface).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { queryKeys } from "@/lib/query-keys"
import { useState } from "react"
import { Download, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useHeldFiles } from "@/ee/hooks/queries/use-content-check"
import { ContentCheckApiError, fetchHeldFileBlob, releaseHeldVideo, type HeldFile, type HeldFiles } from "@/ee/lib/content-check-api"
import { MediaPreview } from "../review/media-preview"
import { formatWhen } from "./format"

/** The largest picture shown inline; anything larger is offered as a download. */
export const INLINE_PICTURE_BYTES = 20 * 1024 * 1024

const sizeFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })

/** A size as an admin reads it: 1.2 MB. */
function formatSize(bytes: number | null): string {
  if (bytes === null) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${sizeFormat.format(bytes / 1024)} KB`
  return `${sizeFormat.format(bytes / (1024 * 1024))} MB`
}

const KIND_WORDS: Readonly<Record<HeldFile["kind"], string>> = { image: "Picture", video: "Video", audio: "Audio", other: "File" }

/** Where the hold stands, in one sentence. */
function stateSentence(held: HeldFiles): string {
  switch (held.state) {
    case "held":
      return `Held until ${formatWhen(held.heldUntil)}, then deleted. ${held.heldCount} of ${held.count} file${held.count === 1 ? "" : "s"} held.`
    case "pending":
      return "These files are still being held. Try again in a few minutes."
    case "purged":
      return `These files were deleted on ${formatWhen(held.purgedAt)}.`
    default:
      return "No files are held for this check."
  }
}

/** Whether a held file is shown inline: a picture of a known size up to the limit. */
const showsInline = (file: HeldFile): boolean => file.kind === "image" && file.sizeBytes !== null && file.sizeBytes <= INLINE_PICTURE_BYTES

/** One held file fetched only when asked, and saved; its object URL dropped once the save has started. */
function HeldFileDownload({ checkId, file }: { checkId: string; file: HeldFile }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const save = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const url = URL.createObjectURL(await fetchHeldFileBlob(checkId, file.index))
      const link = document.createElement("a")
      link.href = url
      // download-site: an admin's copy of a blocked result's held file under review (the held copy is the only one; no original to give)
      link.download = `held-file-${file.index + 1}`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void save()}>
        {busy ? <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" /> : <Download className="me-2 size-4" aria-hidden="true" />}
        Download
      </Button>
      {failed && <span className="text-sm text-muted-foreground">The file could not be downloaded.</span>}
    </div>
  )
}

interface HeldProps { checkId: string; flaggedAtSec?: number }

function HeldFileItem({ checkId, file, flaggedAtSec }: HeldProps & { file: HeldFile }) {
  const [preview, setPreview] = useState(false)
  return (
    <li className="space-y-1">
      <p className="text-sm text-muted-foreground">
        {`${KIND_WORDS[file.kind]} ${file.index + 1} · ${formatSize(file.sizeBytes)}${file.from === "stored" ? " · kept beside the result" : ""}`}
      </p>
      {!file.held ? (
        <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">Not held: this file could not be copied, and was deleted all the same.</p>
      ) : file.kind === "video" ? (
        <div className="space-y-2">
          {preview ? (
            <MediaPreview jobId={checkId} heldCheckId={checkId} index={file.index} mediaKind="video" flaggedAtSec={flaggedAtSec} />
          ) : (
            <Button type="button" className="min-h-11" onClick={() => setPreview(true)}>
              {flaggedAtSec === undefined ? "Preview video" : `Preview flagged frame · ${flaggedAtSec}s`}
            </Button>
          )}
          <HeldFileDownload checkId={checkId} file={file} />
        </div>
      ) : showsInline(file) ? (
        <MediaPreview jobId={checkId} heldCheckId={checkId} index={file.index} mediaKind="image" />
      ) : (
        <HeldFileDownload checkId={checkId} file={file} />
      )}
    </li>
  )
}

function ReleaseVideo({ checkId, state }: { checkId: string; state: "ready" | "released" }) {
  const client = useQueryClient()
  const release = useMutation({
    mutationFn: () => releaseHeldVideo(checkId),
    retry: false,
    onSuccess: ({ jobId }) => {
      void client.invalidateQueries({ queryKey: queryKeys.admin.contentCheck })
      void client.invalidateQueries({ queryKey: queryKeys.admin.jobPage(jobId) })
    },
  })
  if (state === "released" || release.isSuccess) {
    return <p role="status" className="text-sm font-medium">Released to the owner’s library. The original charge was kept.</p>
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="text-sm">Release marks this block incorrect and restores the video to the original job and library. The existing charge stays. No workflow will restart.</p>
      <Button type="button" className="min-h-11" disabled={release.isPending} onClick={() => release.mutate()}>
        {release.isPending ? "Releasing…" : "Release video"}
      </Button>
      {release.isError && <p role="alert" className="text-sm text-destructive">{release.error.message}</p>}
    </div>
  )
}

function HeldFilesBody({ checkId, flaggedAtSec }: HeldProps) {
  const query = useHeldFiles(checkId)
  if (query.isPending) {
    return (
      <p className="flex items-center text-sm text-muted-foreground">
        <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" />
        Loading…
      </p>
    )
  }
  if (query.isError) {
    const nothing = query.error instanceof ContentCheckApiError && query.error.status === 404
    return <p className="text-sm text-muted-foreground">{nothing ? "No files are held for this check." : query.error instanceof Error ? query.error.message : "The held files could not be read."}</p>
  }
  const held = query.data
  return (
    <div className="space-y-4">
      <p className="text-sm">{stateSentence(held)}</p>
      {held.state === "held" && held.release && <ReleaseVideo checkId={checkId} state={held.release} />}
      {held.state === "held" && held.files.length > 0 && (
        <ul className="space-y-4" aria-label="Held files">
          {held.files.map((file) => (
            <HeldFileItem key={file.index} checkId={checkId} file={file}
              flaggedAtSec={file.from === "output" && held.files.filter(f => f.kind === "video" && f.from === "output").length === 1 ? flaggedAtSec : undefined} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** "Held files" on a blocked result whose files are held, and the dialog it opens. */
export function HeldFilesButton({ checkId, flaggedAtSec }: HeldProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => setOpen(true)}>
        Held files
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Held files</DialogTitle>
            <DialogDescription>A blocked result&apos;s files, kept for review. Each view is recorded in the admin log.</DialogDescription>
          </DialogHeader>
          {open && <HeldFilesBody checkId={checkId} flaggedAtSec={flaggedAtSec} />}
        </DialogContent>
      </Dialog>
    </>
  )
}

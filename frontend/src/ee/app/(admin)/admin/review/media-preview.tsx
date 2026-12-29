import { useEffect, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { useT } from "@/lib/i18n"
import { fetchHeldOutputBlob, type ReviewMediaKind } from "@/ee/lib/review-api"
import { fetchHeldFileBlob } from "@/ee/lib/content-check-api"

/**
 * The held output, previewed from bytes the admin route streamed.
 *
 * There is no public URL to fall back on, by design: `hold` is the one place
 * the platform promises the output is not exposed, and a live URL survives the
 * review in browser history, in the referrer chain and in a screenshot. So the
 * bytes come down authenticated, become an object URL for exactly as long as
 * this card is mounted, and are revoked on the way out — the revoke is not
 * housekeeping, it is the end of the object's reachability in the tab.
 *
 * Admin → Content Check shows a blocked result's held files with it too
 * (`heldCheckId`: the check whose file `index` is read, through its own route).
 */
export function MediaPreview({
  jobId,
  index,
  mediaKind,
  heldCheckId,
  flaggedAtSec,
}: {
  readonly jobId: string
  readonly index: number
  readonly mediaKind: ReviewMediaKind
  /** A content check's held file instead of a held job's output. */
  readonly heldCheckId?: string
  readonly flaggedAtSec?: number
}) {
  const video = useRef<HTMLVideoElement>(null)
  const t = useT()
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let objectUrl: string | null = null
    let cancelled = false
    setSrc(null)
    setFailed(false)
    void (async () => {
      try {
        const blob = heldCheckId ? await fetchHeldFileBlob(heldCheckId, index) : await fetchHeldOutputBlob(jobId, index)
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setSrc(objectUrl)
      } catch {
        if (!cancelled) setFailed(true)
      }
    })()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [jobId, index, heldCheckId])

  if (failed) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
        {t("adminReview.previewFailed")}
      </div>
    )
  }

  if (!src) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border text-sm text-muted-foreground">
        <Loader2 className="me-2 h-4 w-4 animate-spin" />
        {t("adminReview.previewLoading")}
      </div>
    )
  }

  // `mediaKind` is the OBJECT's own kind; the server never substitutes the
  // job's kind for a file it could not place. "other" — a file the result gate
  // could not place, or an entry with no recorded kind — is a download-only row
  // rather than a broken <video> or <img>: a download is honest about any
  // file, a black rectangle is not.
  if (mediaKind === "image") {
    return <img data-testid="review-media" src={src} alt="" className="max-h-64 rounded-md object-contain" />
  }
  if (mediaKind === "video") {
    const seek = () => {
      const player = video.current
      if (player && flaggedAtSec !== undefined && flaggedAtSec < player.duration) {
        player.pause()
        player.currentTime = flaggedAtSec
      }
    }
    return (
      <div className="space-y-2">
        {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a held job's generated video under review; no captions exist for it */}
        <video ref={video} data-testid="review-media" src={src} controls playsInline onLoadedMetadata={seek}
          onError={() => setFailed(true)} className={heldCheckId ? "max-h-[52vh] w-full rounded-md bg-black" : "max-h-64 w-full rounded-md"} />
        {flaggedAtSec !== undefined && (
          <button type="button" className="min-h-11 text-sm underline underline-offset-4" onClick={seek}>
            Jump to flagged frame · {flaggedAtSec}s
          </button>
        )}
      </div>
    )
  }
  if (mediaKind === "audio") {
    // eslint-disable-next-line jsx-a11y/media-has-caption -- a held job's generated audio under review; no captions exist for it
    return <audio data-testid="review-media" src={src} controls className="w-full" />
  }
  if (mediaKind === "model3d") {
    // A 3D model: said in words, never a broken player and never an unnamed
    // file. The reviewer downloads it and opens it in a 3D tool.
    return (
      <div data-testid="review-media-model3d" className="flex h-40 flex-col items-center justify-center gap-2 rounded-md border px-3 text-center text-sm">
        <span className="text-muted-foreground">{t("adminReview.model3dNoPreview")}</span>
        <a
          data-testid="review-media"
          href={src}
          // download-site: an admin's copy of a held 3D model (a held job has no original yet)
          download
          className="flex min-h-11 items-center underline underline-offset-4"
        >
          {t("cfgshared.download")}
        </a>
      </div>
    )
  }
  return (
    <a
      data-testid="review-media"
      href={src}
      // download-site: an admin's copy of a held file of unknown kind (a held job has no original yet)
      download
      className="flex h-40 items-center justify-center rounded-md border text-sm underline"
    >
      {t("cfgshared.download")}
    </a>
  )
}

/**
 * The original video, shown where the editor is, so the person can compare it
 * with the edit. The editor stays open beneath it, with the edit untouched;
 * "Back to the edit" hides this again.
 *
 * Once the video has been heard (a run listened to it), its words are the
 * video's captions: a WebVTT file made from them, offered in the player's own
 * captions menu (off until chosen) and let go with the video.
 */
import { useEffect, useMemo, useState, type ComponentProps } from "react"
import { Undo2 } from "lucide-react"
import { captionsVtt } from "@/ee/lib/freecut-ai/captions-vtt"
import type { HeardVideo } from "@/ee/lib/freecut-ai/run-ai-edit"
import { useT } from "@/lib/i18n"
import { useUserLocale } from "@/lib/locale-store"

/** The captions file's address while this video is shown; none until there is something to caption. */
function useCaptionsFile(videoUrl: string, heard: HeardVideo | undefined): string | null {
  const vtt = useMemo(() => (heard ? captionsVtt(heard) : null), [heard])
  const [file, setFile] = useState<{ readonly key: string; readonly url: string } | null>(null)
  const key = `${videoUrl}\n${vtt ?? ""}`
  useEffect(() => {
    if (!vtt) return
    const url = URL.createObjectURL(new Blob([vtt], { type: "text/vtt" }))
    setFile({ key, url })
    return () => URL.revokeObjectURL(url)
  }, [key, vtt])
  return vtt && file?.key === key ? file.url : null
}

/** The spoken language's name in the page's language, when what was heard says which. */
function languageName(code: string | null | undefined, locale: string): string | null {
  if (!code) return null
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? null
  } catch {
    return null
  }
}

export function OriginalView({ url, heard, onBack }: { readonly url: string; readonly heard?: HeardVideo; readonly onBack: () => void }) {
  const t = useT()
  const locale = useUserLocale()
  const captions = useCaptionsFile(url, heard)
  const video: ComponentProps<"video"> = { src: url, controls: true, playsInline: true, preload: "metadata", className: "max-h-full max-w-full rounded", "aria-label": t("freecutAi.originalBadge") }
  return (
    <div className="relative flex min-w-0 flex-1 flex-col bg-black" dir="ltr">
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        {captions ? (
          <video key={url} {...video}>
            <track kind="captions" src={captions} srcLang={heard?.language ?? undefined} label={languageName(heard?.language, locale) ?? t("freecutAi.originalCaptions")} />
          </video>
        ) : (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- the person's own video before a run has heard it; no captions exist for it yet
          <video key={url} {...video} />
        )}
      </div>
      <span className="absolute start-4 top-4 rounded bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">{t("freecutAi.originalBadge")}</span>
      <div className="flex justify-center pb-4">
        <button type="button" onClick={onBack} className="flex items-center gap-1.5 rounded-md bg-cta px-3 py-1.5 text-xs font-medium text-white hover:bg-cta-hover">
          <Undo2 className="h-3.5 w-3.5" aria-hidden />
          {t("freecutAi.backToEdit")}
        </button>
      </div>
    </div>
  )
}

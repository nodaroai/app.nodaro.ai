import { useT } from "@/lib/i18n"
import { videoDownloadLinkProps } from "@/lib/video-result-download"

/** The finished film, with its music and cuts, and its Download link. */
export function FinalCut({ url }: { url: string }) {
  const t = useT()
  return (
    <div className="space-y-2">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- a film the pipeline generated; no captions exist for it */}
      <video key={url} src={url} controls playsInline className="max-h-[60vh] w-full rounded-lg bg-black" />
      <a
        {...videoDownloadLinkProps(url)}
        className="inline-flex rounded-md bg-cta px-3 py-1.5 text-sm font-medium text-white hover:bg-cta-hover"
      >
        {t("common.download")}
      </a>
    </div>
  )
}

import {
  extractAssets,
  extractTextFields,
  type ExtractedAsset,
} from "./job-asset-view-extractors"
import { WaveformAudioPlayer } from "@/components/audio-player"
import { useT } from "@/lib/i18n"

interface JobAssetViewProps {
  readonly data: Record<string, unknown> | null
  /** "large" on the admin job page, which has the room: media and the raw JSON shown bigger. */
  readonly size?: "compact" | "large"
}

/** The media and raw-JSON height caps per size. */
const SIZES = {
  compact: { video: "max-h-64", image: "max-h-48", json: "max-h-64", text: "text-xs" },
  large: { video: "max-h-[70vh]", image: "max-h-[60vh]", json: "max-h-[60vh]", text: "text-sm" },
} as const

type Sizes = (typeof SIZES)[keyof typeof SIZES]

export function JobAssetView({ data, size = "compact" }: JobAssetViewProps) {
  const sizes = SIZES[size]
  const t = useT()
  if (data === null) {
    return <p className="text-xs text-muted-foreground">{t("misc.noData")}</p>
  }

  const textFields = extractTextFields(data)
  const assets = extractAssets(data)
  const noContent = textFields.length === 0 && assets.length === 0

  return (
    <div className="flex flex-col gap-4">
      {textFields.length > 0 && (
        <div className="flex flex-col gap-3">
          {textFields.map((tf) => (
            <div key={tf.label} className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground font-mono">{tf.label}</span>
              <div className={`whitespace-pre-wrap break-words rounded-md bg-muted/50 p-3 ${sizes.text}`}>{tf.value}</div>
            </div>
          ))}
        </div>
      )}

      {assets.length > 0 && (
        <div className="flex flex-col gap-3">
          {assets.map((a, i) => (
            <AssetRow key={i} asset={a} sizes={sizes} />
          ))}
        </div>
      )}

      <details open={noContent}>
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground select-none mb-2">
          {t("misc.rawJson")}
        </summary>
        <pre className={`text-xs bg-muted/50 rounded-lg p-4 overflow-auto ${sizes.json} whitespace-pre-wrap`}>
          {JSON.stringify(data, null, 2)}
        </pre>
      </details>
    </div>
  )
}

function AssetRow({ asset, sizes }: { readonly asset: ExtractedAsset; readonly sizes: Sizes }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground font-mono break-all">{asset.path}</span>
      {renderAsset(asset, sizes)}
    </div>
  )
}

function renderAsset(asset: ExtractedAsset, sizes: Sizes) {
  switch (asset.kind) {
    case "video":
      return (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- a job's output video, shown to an admin; no captions exist for it
        <video
          controls
          preload="metadata"
          className={`${sizes.video} max-w-full rounded-md bg-muted`}
          src={asset.url}
        />
      )
    case "image":
      return (
        <a href={asset.url} target="_blank" rel="noopener noreferrer">
          <img
            className={`${sizes.image} max-w-full rounded-md object-contain`}
            loading="lazy"
            src={asset.url}
            alt={asset.path}
          />
        </a>
      )
    case "audio":
      return <WaveformAudioPlayer url={asset.url} variant="compact" className="w-full" />
    case "other":
      return (
        <a
          href={asset.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 hover:underline break-all text-xs"
        >
          {asset.url}
        </a>
      )
  }
}

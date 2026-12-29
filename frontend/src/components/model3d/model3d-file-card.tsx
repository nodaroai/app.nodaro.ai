import { Box, Download } from "lucide-react"
import type { Model3dResult } from "@nodaro/shared/media"
import { useT } from "@/lib/i18n"
import { model3dDownloadLinkProps } from "./model3d-download"

/** A file size as people read it. */
export function formatModelBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

/** What a model's line under its name says: its format, that it is a ZIP package when it is one, and its size. */
export function model3dFileFacts(model: Model3dResult): string {
  const parts = [model.format.toUpperCase()]
  if (model.isArchive) parts.push("ZIP")
  if (model.bytes !== undefined) parts.push(formatModelBytes(model.bytes))
  return parts.join(" · ")
}

/**
 * A 3D model result as a file: its name, its format and size, and Download —
 * the one card the node, the Library, a published app and a presentation show
 * (`model3dOutputOf` reads the result for each). The download is the stored
 * file, a model file or the ZIP package of a format that is several files,
 * saved under the name the card shows (`model3dDownloadLinkProps`).
 */
export function Model3dFileCard({ model, className = "" }: { readonly model: Model3dResult; readonly className?: string }) {
  const t = useT()
  return (
    <div data-testid="model3d-file-card" className={`flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-3 ${className}`}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-background text-muted-foreground">
        <Box className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={model.fileName}>{model.fileName}</p>
        <p className="text-[11px] text-muted-foreground tabular-nums">{model3dFileFacts(model)}</p>
      </div>
      {/* download-site: a 3D model file (or its ZIP package), through model3dDownloadLinkProps */}
      <a
        href={model3dDownloadLinkProps(model).href}
        download={model3dDownloadLinkProps(model).download}
        target={model3dDownloadLinkProps(model).target}
        rel={model3dDownloadLinkProps(model).rel}
        className="nodrag inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium hover:bg-accent"
        onClick={(e) => e.stopPropagation()}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        {t("common.download")}
      </a>
    </div>
  )
}

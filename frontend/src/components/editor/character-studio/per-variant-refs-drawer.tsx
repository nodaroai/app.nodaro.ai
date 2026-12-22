import { useId, useRef, useState } from "react"
import { optimizedImageUrl } from "@/lib/image"
import { X, Upload, ChevronRight, ChevronDown } from "lucide-react"
import { toast } from "sonner"
import { uploadFailureText } from "@/lib/api"
import { isUploadCancelled, useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { openWorkflowUpload } from "@/lib/upload-target"
import { tx, useT } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

const MAX_PHOTOS_PER_VARIANT = 5

interface PerVariantRefsDrawerProps {
  readonly open: boolean
  readonly onClose: () => void
  readonly title: string
  readonly variants: ReadonlyArray<string>
  readonly refsByVariant: Readonly<Record<string, ReadonlyArray<string>>>
  readonly onChange: (next: Record<string, ReadonlyArray<string>>) => void
}

export function PerVariantRealLifeRefsDrawer({
  open,
  onClose,
  title,
  variants,
  refsByVariant,
  onChange,
}: PerVariantRefsDrawerProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const [expanded, setExpanded] = useState<string | null>(null)
  // Each drawer's uploads are its own (another character's drawer never shows or retries them).
  const uploadIdBase = `variant-refs${useId()}`
  // The photos as they are when an upload lands (one variant's upload may land after another's, or after a Retry):
  // the studio is mounted once per character (keyed by its node), so these are that character's.
  const latestRefs = useRef(refsByVariant)
  latestRefs.current = refsByVariant

  if (!open) return null

  const normalize = (k: string) => k.toLowerCase().trim()

  const addPhoto = (key: string, url: string, fileName: string) => {
    const current = latestRefs.current[key] ?? []
    if (current.length >= MAX_PHOTOS_PER_VARIANT) {
      // The variant filled up while this photo was on its way (another upload, a Retry): it is not added, and the person is told.
      toast.error(tx("studio.variantFullPhotoDropped", { name: fileName, n: MAX_PHOTOS_PER_VARIANT }))
      return
    }
    onChange({ ...latestRefs.current, [key]: [...current, url] })
  }

  const removeUrl = (variant: string, url: string) => {
    const key = normalize(variant)
    const current = refsByVariant[key] ?? []
    const next = current.filter((u) => u !== url)
    const copy: Record<string, ReadonlyArray<string>> = { ...refsByVariant }
    if (next.length === 0) delete copy[key]
    else copy[key] = next
    onChange(copy)
  }

  return (
    <div className="absolute inset-y-0 end-0 w-80 bg-[#0d1017] border-s border-[#1e293b] z-40 flex flex-col">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[#1e293b]">
        <span className="text-[11px] text-slate-200">{title}</span>
        <button aria-label={t("common.close")} type="button" onClick={onClose} className="text-slate-500 hover:text-slate-200">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        {variants.map((variant) => {
          const key = normalize(variant)
          const urls = refsByVariant[key] ?? []
          const isExpanded = expanded === variant
          return (
            <div key={variant} className="border border-[#1e293b] rounded">
              <button
                type="button"
                onClick={() => setExpanded(isExpanded ? null : variant)}
                className="w-full flex items-center justify-between px-2 py-1.5 text-[11px] text-slate-300 hover:bg-[#13161f]"
              >
                <span className="flex items-center gap-1">
                  {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className={cn("w-3 h-3", isRtl && "rotate-180")} />}
                  {variant}
                </span>
                <span className="text-[11px] text-slate-500 tabular-nums">{urls.length}/{MAX_PHOTOS_PER_VARIANT}</span>
              </button>
              {isExpanded && (
                <div className="p-2 space-y-2">
                  <div className="grid grid-cols-3 gap-1.5">
                    {urls.map((url) => (
                      <div key={url} className="relative group aspect-square">
                        <img src={optimizedImageUrl(url)} alt="" className="w-full h-full object-cover rounded" />
                        <button
                          type="button"
                          onClick={() => removeUrl(variant, url)}
                          className="absolute -top-1 -end-1 w-4 h-4 rounded-full bg-black/80 text-white opacity-0 group-hover:opacity-100"
                          aria-label={t("common.remove")}
                        >
                          <X className="w-2 h-2" />
                        </button>
                      </div>
                    ))}
                    {urls.length < MAX_PHOTOS_PER_VARIANT && (
                      <AddPhotoTile uploadId={`${uploadIdBase}:${key}`} onAdd={(url, fileName) => addPhoto(key, url, fileName)} full={urls.length >= MAX_PHOTOS_PER_VARIANT} />
                    )}
                  </div>
                  <UploadStatus uploadId={`${uploadIdBase}:${key}`} compact />
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** A variant's "+" tile: its upload is tracked under the variant's id, shown below the photos (progress, Cancel, a failure with Retry). */
function AddPhotoTile({ uploadId, onAdd, full }: { readonly uploadId: string; readonly onAdd: (url: string, fileName: string) => void; readonly full: boolean }) {
  const { upload, isUploading } = useFileUpload(uploadId)
  const uploadFile = async (file: File) => {
    if (full) {
      toast.error(tx("studio.maxPhotosPerVariant", { n: MAX_PHOTOS_PER_VARIANT }))
      return
    }
    // The photo is for the workflow open when it is picked: nothing is added once another is open.
    const opening = openWorkflowUpload()
    try {
      const { url } = await upload(file, { target: opening.target })
      if (opening.isOpen()) onAdd(url, file.name)
    } catch (err) {
      if (isUploadCancelled(err)) return
      toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
    }
  }
  return (
    <label className="relative aspect-square border border-dashed border-[#334155] rounded flex items-center justify-center cursor-pointer hover:border-[#3b82f6]/60">
      <input
        type="file"
        accept="image/*"
        disabled={isUploading}
        className="absolute inset-0 opacity-0 cursor-pointer"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ""
          if (f) void uploadFile(f)
        }}
      />
      {isUploading ? (
        <Upload className="w-3 h-3 animate-pulse text-slate-500" />
      ) : (
        <span className="text-[14px] text-slate-500">+</span>
      )}
    </label>
  )
}

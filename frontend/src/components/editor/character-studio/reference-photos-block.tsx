import { useId, useRef } from "react"
import { optimizedImageUrl } from "@/lib/image"
import { X, Upload } from "lucide-react"
import { toast } from "sonner"
import type { ReferencePhoto, ReferencePhotoKind } from "@/lib/reference-photo-routing"
import { uploadFailureText } from "@/lib/api"
import { isUploadCancelled, useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { openWorkflowUpload } from "@/lib/upload-target"
import { useT, type MessageKey } from "@/lib/i18n"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * Reference Photos block — 7 named slots for raw reference photos that get
 * routed into different character-studio generations (portrait, expressions,
 * poses, motions, angles, lighting) per the `routePhotosForAsset` heuristic
 * in `@/lib/reference-photo-routing`.
 *
 * Six of the slots (front, three-quarter L/R, side L/R, full body) hold ONE
 * photo each — uploading replaces. The "other" slot is a catch-all that
 * accumulates multiple photos; clicking it always adds another (no replace).
 *
 * Upload: each slot has an invisible `<input type="file">` overlay so the
 * whole 64×64 tile acts as a click target. We don't add native drag-drop
 * here — the file picker keeps the implementation small and the input
 * element already accepts dropped files on most browsers.
 */

const SLOTS: ReadonlyArray<ReferencePhotoKind> = [
  "frontFace",
  "threeQuarterLeft",
  "sideLeft",
  "sideRight",
  "threeQuarterRight",
  "frontBody",
  "other",
]

const SLOT_LABEL_KEYS: Record<Exclude<ReferencePhotoKind, "other">, MessageKey> = {
  frontFace: "assetlib.typeFace",
  threeQuarterLeft: "studio.slotThreeQuarterLeft",
  sideLeft: "studio.slotProfileLeft",
  sideRight: "studio.slotProfileRight",
  threeQuarterRight: "studio.slotThreeQuarterRight",
  frontBody: "studio.slotBody",
}

interface ReferencePhotosBlockProps {
  readonly photos: ReadonlyArray<ReferencePhoto>
  readonly onChange: (next: ReadonlyArray<ReferencePhoto>) => void
}

export function ReferencePhotosBlock({ photos, onChange }: ReferencePhotosBlockProps) {
  const t = useT()
  // Each slot's upload is tracked under its own id; its progress, or a failure with Retry, shows below the tiles.
  const uploadIdBase = `reference-photos${useId()}`
  const slotUploadId = (slot: ReferencePhotoKind) => `${uploadIdBase}:${slot}`
  // The photos as they are when an upload lands (another slot's upload, or a removal, may come first).
  // The studio is mounted once per character (keyed by its node), so these are that character's.
  const latestPhotos = useRef(photos)
  latestPhotos.current = photos

  // First photo per kind goes on its named slot; everything routed to "other"
  // is bundled into the multi-photo slot.
  const byKind = new Map<ReferencePhotoKind, ReferencePhoto>()
  const otherPhotos: ReferencePhoto[] = []
  for (const p of photos) {
    if (p.kind === "other") otherPhotos.push(p)
    else if (!byKind.has(p.kind)) byKind.set(p.kind, p)
  }

  const addToSlot = (slot: ReferencePhotoKind, url: string) => {
    const current = latestPhotos.current
    // For "other": always append (multi-photo bucket).
    // For named slots: replace any existing photo on that slot.
    const filtered = slot === "other" ? current : current.filter((p) => p.kind !== slot)
    onChange([...filtered, { url, kind: slot }])
  }

  const removePhoto = (target: ReferencePhoto) => {
    onChange(photos.filter((p) => !(p.url === target.url && p.kind === target.kind)))
  }

  return (
    <div className="space-y-2">
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{t("studio.referencePhotosUpper")}</div>
      <div className="flex flex-wrap gap-1.5">
        {SLOTS.map((slot) => (
          <Slot
            key={slot}
            label={slot === "other" ? "+" : t(SLOT_LABEL_KEYS[slot])}
            name={slot === "other" ? t("studio.otherLower") : t(SLOT_LABEL_KEYS[slot])}
            photo={byKind.get(slot)}
            otherCount={slot === "other" ? otherPhotos.length : 0}
            uploadId={slotUploadId(slot)}
            onUploaded={(url) => addToSlot(slot, url)}
            onRemove={(p) => removePhoto(p)}
          />
        ))}
      </div>
      {SLOTS.map((slot) => (
        <UploadStatus key={slot} uploadId={slotUploadId(slot)} compact />
      ))}
      <div className="text-[11px] text-slate-500">
        {t("studio.slotUploadHint")}
      </div>
    </div>
  )
}

function Slot({
  label,
  name,
  photo,
  otherCount,
  uploadId,
  onUploaded,
  onRemove,
}: {
  /** What the tile shows ("+" for the multi-photo slot). */
  label: string
  /** The slot's name for screen readers and alt text — never the internal kind id. */
  name: string
  photo?: ReferencePhoto
  otherCount: number
  /** The id this slot's upload is tracked under (shown below the tiles). */
  uploadId: string
  onUploaded: (url: string) => void
  onRemove: (p: ReferencePhoto) => void
}) {
  const t = useT()
  const { upload, isUploading: uploading } = useFileUpload(uploadId)
  const onUpload = async (file: File) => {
    // The photo is for the workflow open when it is picked: nothing is added once another is open.
    const opening = openWorkflowUpload()
    try {
      const { url } = await upload(file, { target: opening.target })
      if (opening.isOpen()) onUploaded(url)
    } catch (err) {
      if (isUploadCancelled(err)) return
      toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
    }
  }
  return (
    <div className="relative group">
      {/* Invisible file input overlays the whole tile so the entire 64×64 area
          is a click target. Sits beneath the X button (z-10 < z-20) so the
          remove button still wins clicks on a filled slot. */}
      <input
        type="file"
        accept="image/*"
        className="absolute inset-0 opacity-0 cursor-pointer z-10"
        aria-label={t("studio.uploadSlot", { slot: name })}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void onUpload(f)
          // Reset value so picking the same file again refires `change`.
          e.target.value = ""
        }}
      />
      <button
        type="button"
        aria-label={t("studio.slotAria", { slot: name })}
        className="w-16 h-16 rounded-md border border-dashed border-[#334155] bg-[#13161f] flex items-center justify-center text-[11px] text-slate-500 overflow-hidden hover:border-[#3b82f6]/60"
      >
        {photo ? (
          <img src={optimizedImageUrl(photo.url)} alt={name} className="w-full h-full object-cover" />
        ) : uploading ? (
          <Upload className="w-3 h-3 animate-pulse" />
        ) : (
          <span>
            {label}
            {otherCount > 0 ? ` +${otherCount}` : ""}
          </span>
        )}
      </button>
      {photo && (
        <button
          type="button"
          aria-label={t("cfgshared.removeModel", { name })}
          className="absolute -top-1 -end-1 w-4 h-4 rounded-full bg-black/80 text-white text-[11px] flex items-center justify-center opacity-0 group-hover:opacity-100 z-20"
          onClick={() => onRemove(photo)}
        >
          <X className="w-2 h-2" />
        </button>
      )}
    </div>
  )
}

"use client"

import { useCallback, useEffect } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { useImageAspect } from "@/hooks/use-image-aspect"
import { useT } from "@/lib/i18n"

interface ImageLightboxProps {
  readonly src: string | null
  readonly alt?: string
  readonly onClose: () => void
}

export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    },
    [onClose],
  )

  useEffect(() => {
    if (!src) return
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [src, handleKeyDown])

  const aspect = useImageAspect(src)
  const t = useT()

  if (!src) return null

  return createPortal(
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- not a control: a click on the backdrop closes the lightbox, as Escape and the Close button do
    <div
      role="dialog"
      aria-modal="true"
      data-state="open"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm"
      onClick={onClose}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="absolute top-4 end-4 w-10 h-10 flex items-center justify-center rounded-full bg-white/20 hover:bg-white/40 text-white transition-colors cursor-pointer"
        onClick={(e) => {
          e.stopPropagation()
          onClose()
        }}
        aria-label={t("common.close")}
      >
        <X className="w-6 h-6" />
      </button>
      {aspect !== null && (
        <div
          className="rounded-lg shadow-2xl overflow-hidden"
          style={{
            width: `min(90vw, calc(90vh * ${aspect}))`,
            height: `min(90vh, calc(90vw / ${aspect}))`,
          }}
          role="presentation"
          onClick={(e) => e.stopPropagation()}
        >
          <CachedImage
            src={src}
            alt={alt ?? t("common.preview")}
            className="w-full h-full object-contain"
            noPlaceholder
          />
        </div>
      )}
    </div>,
    document.body,
  )
}

"use client"

// frontend/src/components/presentation/input-cards/ai-avatar-input-card.tsx
//
// Published-app input card for the `ai-avatar` (HeyGen) node.
// Gives app users the same rich avatar/voice/script pickers as the editor,
// with optional per-field editability controlled by a `appInputFields` meta
// stored in the node's data by the workflow author.
//
// Layout by source + speech mode:
//   avatar source → avatar picker (+ voice/script in text mode)
//   image  source → image upload/URL control (+ voice/script in text mode)
//   audio speech mode → no voice/script (audio is wired upstream)
//
// Value resolution follows the same fullscreen vs. canvas pattern used by
// every other input card: in fullscreen (app-runner) mode, `inputValues`
// overrides take precedence; in canvas mode the live node.data values are
// read directly (and updated via the store).

import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { uploadFailureText } from "@/lib/api"
import { toast } from "sonner"
import { useCallback, useRef } from "react"
import { User, Upload, X } from "lucide-react"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isUploadCancelled, useFileUpload } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { optimizedImageUrl } from "@/lib/image"
import { cn } from "@/lib/utils"
import type { InputCardProps } from "../input-card"
import { GlassCard } from "../output-cards/shared"
import { AvatarPicker } from "@/components/heygen/avatar-picker"
import { VoicePicker } from "@/components/heygen/voice-picker"
import type { HeygenAvatar, HeygenVoice } from "@/lib/api"
import { useT } from "@/lib/i18n"
import { INPUT_CLS } from "./shared"

// ---------------------------------------------------------------------------
// AppInputFields — per-sub-control visibility flag stored by the app author
// in node.data.appInputFields.  All three default to true when absent.
// The `avatar` flag gates the source control (avatar picker OR image upload —
// whichever the node's avatarSource selects), since both occupy the same slot.
// ---------------------------------------------------------------------------
interface AppInputFields {
  avatar?: boolean
  voice?: boolean
  script?: boolean
}

const LABEL_CLS =
  "text-xs font-medium text-muted-foreground uppercase tracking-wider"

// ---------------------------------------------------------------------------
// Sub-section label separator
// ---------------------------------------------------------------------------
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className={cn(LABEL_CLS, "mb-2")}>{children}</p>
  )
}

// ---------------------------------------------------------------------------
// AiAvatarInputCard
// ---------------------------------------------------------------------------

/**
 * Input card for the `ai-avatar` node in published apps and presentation mode.
 *
 * Source slot (gated by `appInputFields.avatar`):
 * - `avatarSource === "avatar"` (default): avatar picker
 * - `avatarSource === "image"`: image upload + URL input (bound to `imageUrl`)
 *
 * Speech sections (text mode only):
 * - `speechMode === "text"` (default): voice picker + script textarea
 * - `speechMode === "audio"`: neither (audio is wired from an upstream audio
 *   node; the voice picker has no meaning in that mode)
 *
 * Per-field editability: set `node.data.appInputFields.{avatar,voice,script} = false`
 * to hide/disable a sub-control.  The full card is still rendered; omitted
 * fields simply don't appear so the card stays clean even when only one lever
 * is exposed.
 *
 * Value reads: `isFullscreen` → inputValues[nodeId] override first, falls
 * back to node.data (same pattern as every other input card).
 */
export function AiAvatarInputCard({
  node,
  isFullscreen,
  inputValues,
  onUpdateInput,
  readOnly,
}: InputCardProps) {
  const data = node.data as Record<string, unknown>
  const t = useT()

  // Determine which sub-controls the app author wants to expose.
  const fields = (data.appInputFields ?? {}) as AppInputFields
  const showAvatar = fields.avatar !== false
  const showVoice  = fields.voice  !== false
  const showScript = fields.script !== false

  // Read speech mode + source from node.data (the app author sets these; they
  // are not overridden at run time via inputValues).
  const speechMode = (data.speechMode as string) ?? "text"
  const isTextMode = speechMode !== "audio"
  const avatarSource = (data.avatarSource as string) ?? "avatar"
  const isImageSource = avatarSource === "image"

  // ---- Resolve current values (fullscreen: inputValues first, else data) ----
  const nodeOverrides = isFullscreen ? (inputValues[node.id] ?? {}) : {}

  const avatarId  = String(nodeOverrides.avatarId  ?? data.avatarId  ?? "")
  const voiceId   = String(nodeOverrides.voiceId   ?? data.voiceId   ?? "")
  const script    = String(nodeOverrides.script     ?? data.script    ?? "")
  const imageUrl  = String(nodeOverrides.imageUrl   ?? data.imageUrl   ?? "")

  // ---- Writers ---------------------------------------------------------------
  const write = useCallback(
    (key: string, value: unknown) => {
      if (isFullscreen) {
        onUpdateInput(node.id, key, value)
      } else {
        useWorkflowStore.getState().updateNodeData(node.id, { [key]: value })
      }
    },
    [isFullscreen, node.id, onUpdateInput],
  )

  // ---- Image-source upload (mirrors ai-avatar-config.tsx) --------------------
  // Tracked under this card's own id: its progress, or its failure with Retry, shows under the picker.
  const { upload, uploadId, isUploading } = useFileUpload(`app-input:${node.id}:image`)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleImageUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      e.target.value = "" // reset so re-selecting the same file fires onChange
      if (readOnly || !file) return
      try {
        const result = await upload(file)
        write("imageUrl", result.url)
      } catch (err) {
        if (isUploadCancelled(err)) return
        toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
      }
    },
    [readOnly, upload, write],
  )

  const handleImageUrlChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (readOnly) return
      write("imageUrl", e.target.value)
    },
    [readOnly, write],
  )

  const handleImageRemove = useCallback(() => {
    if (readOnly) return
    write("imageUrl", "")
  }, [readOnly, write])

  const handleAvatarSelect = useCallback(
    (avatar: HeygenAvatar) => {
      if (readOnly) return
      // Pre-fill voice with the avatar's default when no voice is set yet.
      const nextVoiceId = voiceId || avatar.defaultVoiceId
      write("avatarId", avatar.avatarId)
      if (nextVoiceId) write("voiceId", nextVoiceId)
    },
    [readOnly, voiceId, write],
  )

  const handleVoiceSelect = useCallback(
    (voice: HeygenVoice) => {
      if (readOnly) return
      write("voiceId", voice.voiceId)
    },
    [readOnly, write],
  )

  const handleScriptChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (readOnly) return
      write("script", e.target.value)
    },
    [readOnly, write],
  )

  // ---- Render ----------------------------------------------------------------

  // Nothing to show: app author hid every relevant control.
  const nothingVisible =
    !showAvatar &&
    (!isTextMode || (!showVoice && !showScript))

  if (nothingVisible) {
    return (
      <GlassCard>
        <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
          <User className="size-4 shrink-0" />
          <span>{t("present.aiAvatarNoFields")}</span>
        </div>
      </GlassCard>
    )
  }

  return (
    <GlassCard>
      <div className={cn("flex flex-col gap-4", readOnly && "opacity-70 pointer-events-none")}>

        {/* ---- Source: avatar picker OR image upload/URL ---- */}
        {showAvatar && (isImageSource ? (
          <div>
            <SectionLabel>{t("common.image")}</SectionLabel>
            {imageUrl ? (
              <div className="relative w-full overflow-hidden rounded-lg border border-border">
                <img
                  src={optimizedImageUrl(imageUrl)}
                  alt={t("inputcfg.source")}
                  className="w-full max-h-40 object-contain bg-black/20"
                />
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={t("present.removeImage")}
                    className="absolute top-1.5 end-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/70"
                    onClick={handleImageRemove}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <label className={cn("flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-muted-foreground/30 py-3 text-xs text-muted-foreground hover:border-muted-foreground/60 hover:text-foreground transition-colors", isUploading && "pointer-events-none opacity-60")}>
                <Upload className="h-3.5 w-3.5" /> {t("present.uploadImage")}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={isUploading || readOnly}
                  onChange={handleImageUpload}
                />
              </label>
            )}
            {!readOnly && <UploadStatus uploadId={uploadId} compact className="mt-2" />}
            <input
              type="text"
              value={imageUrl}
              onChange={handleImageUrlChange}
              placeholder={t("apps.previewMediaPlaceholder")}
              className={cn(INPUT_CLS, "mt-2")}
              aria-label={t("present.sourceImageUrl")}
            />
          </div>
        ) : (
          <div>
            <SectionLabel>{t("present.avatar")}</SectionLabel>
            <AvatarPicker
              value={avatarId || undefined}
              onSelect={handleAvatarSelect}
              // A published app's viewer may not be the operator (or even
              // signed in) — the keys screen would bounce them to a login.
              showKeysAction={false}
            />
          </div>
        ))}

        {/* ---- Voice picker (text mode only) ---- */}
        {isTextMode && showVoice && (
          <div>
            <SectionLabel>{t("present.voice")}</SectionLabel>
            <VoicePicker
              value={voiceId || undefined}
              onSelect={handleVoiceSelect}
              showKeysAction={false}
            />
          </div>
        )}

        {/* ---- Script textarea (text mode only) ---- */}
        {isTextMode && showScript && (
          <div>
            <SectionLabel>{t("present.script")}</SectionLabel>
            <textarea
              value={script}
              onChange={handleScriptChange}
              placeholder={t("present.avatarScriptPlaceholder")}
              rows={4}
              maxLength={5000}
              className={cn(
                INPUT_CLS,
                "resize-none max-h-[40vh] overflow-y-auto",
              )}
              aria-label={t("present.avatarScript")}
            />
            <p className="mt-1 text-end text-[11px] text-muted-foreground">
              {script.length}/5000
            </p>
          </div>
        )}

      </div>
    </GlassCard>
  )
}

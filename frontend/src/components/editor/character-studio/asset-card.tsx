import { useEffect, useRef, useState } from "react"
import { optimizedImageUrl } from "@/lib/image"
import { useMediaAspectRatio } from "../studio-shell/use-media-aspect"
import { Link as LinkIcon, Maximize2, Plus, Star } from "lucide-react"
import { useModelCredits } from "@/ee/hooks/use-model-credits"
import { formatCreditUnits } from "@/lib/credit-units"
import { copyToClipboard } from "@/lib/utils"
import { AiHelperButton } from "@/components/ui/ai-helper-button"
import { useT } from "@/lib/i18n"

export interface AssetCardItem {
  readonly name: string
  readonly url: string
  readonly description?: string
  readonly motionDescription?: string
}

interface AssetCardProps {
  readonly item: AssetCardItem
  readonly isVideo?: boolean
  readonly onDelete: () => void
  /** undefined → no refine button (e.g. motions in Phase 1) */
  readonly onRefine?: (refinementPrompt: string, mode: "replace" | "add") => void
  /** undefined → no regen buttons. "replace" deletes the current card and regenerates same variant;
   *  "add" appends a fresh variation as a new card. */
  readonly onRegenerate?: (mode: "replace" | "add") => void
  /** undefined → name label is read-only; defined → label becomes inline-editable */
  readonly onRename?: (newName: string) => void
  readonly errored?: boolean
  /** Model identifier used to look up CR cost for the regen + refine buttons. */
  readonly costModel?: string
  /** Called when the user clicks the Enlarge button. Caller manages the
   *  lightbox + decides which list to navigate across. Works for both
   *  images and videos — the lightbox supports both kinds. */
  readonly onEnlarge?: () => void
  /** Inline description editor. Provide to make the description row click-to-edit;
   *  omit to keep the card unchanged. The row also surfaces when `item.description`
   *  is set, regardless of this prop (read-only fallback). */
  readonly onDescriptionChange?: (next: string) => void
  /** Optional second-row editor for motion description (video assets). Only renders
   *  when `item.motionDescription` is defined AND this callback is provided. */
  readonly onMotionDescriptionChange?: (next: string) => void
  /** When provided, shows the ✨ AI helper next to the description textarea. The
   *  helper resolves to the suggested string and is wired to `onDescriptionChange`. */
  readonly onSuggestDescription?: () => Promise<string>
  /** Inject-to-canvas: creates a new `upload-image` (or `upload-video` for
   *  motions) node on the workflow canvas pre-filled with this asset's URL.
   *  Caller owns node placement + workflow-store side-effects; the studio
   *  modal stays open after a click so the user can inject multiple assets. */
  readonly onInjectToCanvas?: () => void
  /** Set-as-default: marks this asset as the character node's canvas
   *  thumbnail. Per-canvas-node (NOT per-character-DB-row). Toggle-style —
   *  click on the active default clears it back to the portrait. */
  readonly onSetAsDefault?: () => void
  /** When true, the ★ button renders highlighted (yellow) to indicate this
   *  card is the active default for the character node. */
  readonly isDefault?: boolean
  /** Fallback container ratio (width/height) shown until the real media aspect
   *  is probed — pass the asset-type default (e.g. 0.5625 for 9:16 full-body
   *  poses/motions) so the card doesn't crop the asset. Defaults to 3:4. */
  readonly fallbackAspect?: number
}

export function AssetCard({ item, isVideo, onDelete, onRefine, onRegenerate, onRename, errored, costModel, onEnlarge, onDescriptionChange, onMotionDescriptionChange, onSuggestDescription, onInjectToCanvas, onSetAsDefault, isDefault, fallbackAspect }: AssetCardProps) {
  const t = useT()
  const [refining, setRefining] = useState(false)
  const [prompt, setPrompt] = useState("")
  const cost = useModelCredits(costModel, 0)
  const costLabel = cost > 0 ? ` (${formatCreditUnits(cost)})` : ""
  // Video preview: rewind + play on mouse-enter, pause + rewind on mouse-leave.
  // `muted`+`playsInline` are required for the browser to honor a JS-driven
  // play() outside a click handler. We catch the play() rejection promise
  // (some browsers reject when the tab is backgrounded or autoplay policy
  // intervenes) so the hover doesn't throw to the console. The previous "▶"
  // overlay was a lie — it implied click-to-play but had no handler.
  const videoRef = useRef<HTMLVideoElement>(null)
  const handleMouseEnter = () => {
    if (!isVideo || !videoRef.current) return
    videoRef.current.currentTime = 0
    void videoRef.current.play().catch(() => {})
  }
  const handleMouseLeave = () => {
    if (!isVideo || !videoRef.current) return
    videoRef.current.pause()
    videoRef.current.currentTime = 0
  }

  // Size the card to the asset's REAL aspect (9:16 full-body poses/motions were
  // cropped by the old hardcoded aspect-[3/4] container). `object-top` keeps any
  // residual crop off the head.
  const { ratio, onVideoLoadedMetadata } = useMediaAspectRatio(
    item.url,
    isVideo ? "video" : "image",
    fallbackAspect ?? 0.75,
  )

  return (
    <div
      className="relative rounded-md overflow-hidden bg-[#1a1d27] group"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="bg-gradient-to-br from-[#1e2535] to-[#252836] flex items-center justify-center" style={{ aspectRatio: ratio }}>
        {isVideo ? (
          <video
            ref={videoRef}
            src={item.url}
            className="w-full h-full object-cover object-top"
            muted
            playsInline
            loop
            preload="metadata"
            onLoadedMetadata={onVideoLoadedMetadata}
          />
        ) : (
          <img src={optimizedImageUrl(item.url)} alt={item.name} className="w-full h-full object-cover object-top" />
        )}
        {errored && (
          <span className="absolute inset-0 flex items-center justify-center text-red-400 text-xs bg-black/50">{t("studio.failedLower")}</span>
        )}
        {/* Top-left hover overlay: matches the pattern used by canvas nodes
            (upload-image-node, generate-image-node, …). Renders for both
            images AND videos — the Enlarge button on videos opens the
            lightbox in video mode, and Copy URL works equally well for
            either kind. */}
        <div className="absolute top-1 start-1 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity z-10">
          {onEnlarge && (
            <button
              type="button"
              aria-label={t("common.enlarge")}
              title={t("common.enlarge")}
              className="w-6 h-6 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
              onClick={(e) => {
                e.stopPropagation()
                onEnlarge()
              }}
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            aria-label={t("cfgshared.copyUrl")}
            title={t("cfgshared.copyUrl")}
            className="w-6 h-6 flex items-center justify-center bg-black/40 backdrop-blur-sm hover:bg-black/60 border border-white/10 text-white rounded-full shadow-sm"
            onClick={(e) => {
              e.stopPropagation()
              copyToClipboard(item.url, t("node.urlCopied"))
            }}
          >
            <LinkIcon className="w-3 h-3" />
          </button>
        </div>
      </div>
      {/* Always-visible default indicator: when this card is the active
          default, render a small filled star at the top-right of the image
          so the user can see it without hovering. The action-row toggle
          below (also a Star) is the click target — this is just a marker. */}
      {isDefault && (
        <span
          aria-hidden
          className="absolute top-1 end-1 z-10 flex items-center justify-center w-5 h-5 rounded-full bg-black/40 backdrop-blur-sm border border-yellow-400/50 text-yellow-400 shadow-sm pointer-events-none"
        >
          <Star className="w-3 h-3" fill="currentColor" />
        </span>
      )}
      <div className="px-2 py-1.5 flex items-center justify-between gap-1.5">
        <NameLabel name={item.name} onRename={onRename} />
        <div className="flex gap-1.5 items-center opacity-0 group-hover:opacity-100 transition shrink-0">
          {onSetAsDefault && (
            <button
              type="button"
              title={isDefault ? t("studio.defaultClickToUnset") : t("studio.setAsDefaultForNode")}
              aria-pressed={isDefault}
              className={`flex items-center justify-center transition ${
                isDefault ? "text-yellow-400" : "text-slate-500 hover:text-yellow-300"
              }`}
              onClick={onSetAsDefault}
            >
              <Star className="w-3 h-3" fill={isDefault ? "currentColor" : "none"} />
            </button>
          )}
          {onInjectToCanvas && (
            <button
              type="button"
              title={t("studio.addAsNodeOnCanvas")}
              className="flex items-center justify-center text-slate-500 hover:text-sky-300 transition"
              onClick={onInjectToCanvas}
            >
              <Plus className="w-3 h-3" />
            </button>
          )}
          {onRegenerate && (
            <button
              title={`${t("studio.regenerateReplaceTitle")}${costLabel}`}
              className="text-[11px] text-slate-500 hover:text-slate-200"
              onClick={() => onRegenerate("replace")}
            >
              ↻
            </button>
          )}
          {onRegenerate && (
            <button
              title={`${t("studio.addVariationTitle")}${costLabel}`}
              className="text-[11px] text-slate-500 hover:text-slate-200"
              onClick={() => onRegenerate("add")}
            >
              ＋
            </button>
          )}
          {onRefine && (
            <button
              title={`${t("studio.img2imgRefineTitle")}${costLabel}`}
              className="text-[11px] text-slate-500 hover:text-slate-200"
              onClick={() => setRefining((v) => !v)}
            >
              ✏
            </button>
          )}
          <button
            title={t("studio.deleteLower")}
            className="text-[11px] text-slate-500 hover:text-red-400"
            onClick={onDelete}
          >
            ✕
          </button>
        </div>
      </div>
      {(item.description || onDescriptionChange) && (
        <div className="px-2 pb-1.5">
          <DescriptionRow
            description={item.description ?? ""}
            motionDescription={item.motionDescription}
            onDescriptionChange={onDescriptionChange}
            onMotionDescriptionChange={onMotionDescriptionChange}
            onSuggestDescription={onSuggestDescription}
          />
        </div>
      )}
      {refining && onRefine && (
        <div className="absolute inset-x-0 bottom-0 bg-[#0d1017]/95 p-2 space-y-1.5">
          <input
            // eslint-disable-next-line jsx-a11y/no-autofocus -- the field appears when the user presses Refine
            autoFocus
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t("studio.refinePh")}
            className="w-full text-[11px] bg-[#13161f] border border-[#334155] rounded px-2 py-1 text-slate-200"
          />
          <div className="flex gap-1.5">
            <button
              className="flex-1 text-[11px] bg-[#3b82f6] text-white rounded px-2 py-1"
              onClick={() => {
                onRefine(prompt, "replace")
                setRefining(false)
                setPrompt("")
              }}
            >
              {t("common.replace")}{costLabel}
            </button>
            <button
              className="flex-1 text-[11px] bg-[#1e293b] text-slate-300 rounded px-2 py-1"
              onClick={() => {
                onRefine(prompt, "add")
                setRefining(false)
                setPrompt("")
              }}
            >
              {t("studio.addAsNew")}{costLabel}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Renders the asset's structured tag. When `onRename` is provided the label is click-to-edit:
 * clicking the text (or the ✎ pencil) swaps in a minimal text input pre-filled with the current
 * name. Enter / blur commits the trimmed value via `onRename` (empty input → keep old name);
 * Escape cancels. With no `onRename` it stays plain truncated text (original behavior).
 */
function NameLabel({ name, onRename }: { name: string; onRename?: (newName: string) => void }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  const beginEdit = () => {
    setDraft(name)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    const trimmed = draft.trim()
    if (trimmed.length > 0 && trimmed !== name && onRename) onRename(trimmed)
  }

  const cancel = () => {
    setEditing(false)
    setDraft(name)
  }

  if (!onRename) {
    return <span className="text-[11px] text-slate-300 truncate">{name}</span>
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            commit()
          } else if (e.key === "Escape") {
            e.preventDefault()
            cancel()
          }
        }}
        className="min-w-0 flex-1 text-[11px] bg-[#13161f] border border-[#334155] rounded px-1 py-0.5 text-slate-200 outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      title={t("studio.renameLower")}
      onClick={beginEdit}
      className="min-w-0 flex items-center gap-1 text-start group/name"
    >
      <span className="text-[11px] text-slate-300 truncate">{name}</span>
      <span className="text-[11px] text-slate-600 opacity-0 group-hover:opacity-100 group-hover/name:text-slate-300 transition shrink-0">✎</span>
    </button>
  )
}

/**
 * Inline description editor. Collapsed state shows the description (or "click to add
 * description" placeholder) as a 2-line clamped italic button; clicking expands into
 * a textarea + optional ✨ AI helper. When `motionDescription` is defined and its
 * setter is provided, a second textarea appears for motion-specific copy (video assets).
 */
function DescriptionRow({
  description,
  motionDescription,
  onDescriptionChange,
  onMotionDescriptionChange,
  onSuggestDescription,
}: {
  description: string
  motionDescription?: string
  onDescriptionChange?: (next: string) => void
  onMotionDescriptionChange?: (next: string) => void
  onSuggestDescription?: () => Promise<string>
}) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="text-[11px] text-slate-500 hover:text-slate-300 italic line-clamp-2 w-full text-start"
      >
        {description || t("studio.clickToAddDescription")}
      </button>
    )
  }
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <textarea
          // eslint-disable-next-line jsx-a11y/no-autofocus -- the field appears when the user clicks the description to edit it
          autoFocus
          value={description}
          onChange={(e) => onDescriptionChange?.(e.target.value)}
          onBlur={() => setEditing(false)}
          rows={2}
          maxLength={1000}
          className="flex-1 text-[11px] bg-[#13161f] border border-[#334155] rounded px-2 py-1 text-slate-200"
        />
        {onSuggestDescription && (
          <AiHelperButton
            onSuggest={onSuggestDescription}
            onReplace={(t) => onDescriptionChange?.(t)}
            title={t("studio.suggestDescription")}
          />
        )}
      </div>
      {motionDescription !== undefined && onMotionDescriptionChange && (
        <textarea
          value={motionDescription}
          onChange={(e) => onMotionDescriptionChange(e.target.value)}
          placeholder={t("studio.motionDescriptionLowerPh")}
          rows={1}
          maxLength={500}
          className="block w-full text-[11px] bg-[#13161f] border border-[#334155] rounded px-2 py-1 text-slate-200"
        />
      )}
    </div>
  )
}

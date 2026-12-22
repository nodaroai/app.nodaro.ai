"use client"

/**
 * Extra reference images section — a collapsible block rendered in each
 * image / video generator's config panel BELOW the prompt area, ABOVE the
 * normal references handle UI.
 *
 * An "extra ref" is a user-attached reference image whose intent is captured
 * by a per-ref `description`. At build time (see `execute-node.ts` /
 * `payload-builder.ts`) each row maps to a `ConnectedReference` entry that
 * carries `isExtraRef: true`; the shared `buildImagePrompt` then emits a
 * dedicated directive in the assembled prompt:
 *   - manual upload row →   "Image N (reference): <description>."
 *   - picked-from-character row whose character was ALSO mentioned/canonical-
 *     attached upstream →   "Image N is the same subject as Image M, <description>."
 *   - picked-from-character row whose character has NOT been emitted yet →
 *     a canonical-style directive using the description.
 *
 * The component is shared across Generate Image, Modify Image, Image-to-Video,
 * Text-to-Video, and Video-to-Video config panels.
 */

import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"
import { toast } from "sonner"
import { useT, tx } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useId, useMemo, useRef, useState } from "react"
import { Plus, X, Loader2, Upload, UserCircle, ChevronDown, ChevronRight } from "lucide-react"
import { CachedImage } from "@/components/ui/cached-image"
import { Textarea } from "@/components/ui/textarea"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { uploadFailureText } from "@/lib/api"
import { isUploadCancelled, uploadTracked } from "@/hooks/use-file-upload"
import { UploadStatus } from "@/components/upload/upload-status"
import { nodeSettingsPlace, nodeTarget, nodeUploadTarget, writeNodeData } from "@/lib/upload-target"
import { useUploadTracker } from "@/lib/upload-tracker"

/** Numbers the pictures sent from Extra references, for their upload ids. */
let nextUploadNumber = 1

/** Settles when `sending` does, or as soon as the upload under `id` failed and waits for Retry. */
function untilDoneOrWaiting(id: string, sending: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const stop = useUploadTracker.subscribe((state) => {
      if (state.uploads[id]?.phase !== "failed") return
      stop()
      resolve()
    })
    void sending.finally(() => {
      stop()
      resolve()
    })
  })
}
import { USAGE_MODES, type UsageMode, characterMentionSlug, characterOwnName, entityImageUrl, wiredCharacterNamesOf, wiredCharacterSlug, usageModeLabel } from "@nodaro/shared/entities"
import { bypassTeleports } from "@nodaro/render-rules"
import type {
  ExtraRef,
  WorkflowNode,
  WorkflowEdge,
  CharacterAssetItem,
} from "@/types/nodes"

interface ExtraRefsSectionProps {
  readonly extraRefs: readonly ExtraRef[] | undefined
  readonly onChange: (next: readonly ExtraRef[]) => void
  readonly consumerNodeId: string | undefined
  readonly nodes: readonly WorkflowNode[]
  readonly edges: readonly WorkflowEdge[]
}

/** Single picker entry: a character variant the user can pick as an extra. */
interface CharacterVariantOption {
  readonly key: string                  // unique key for React lists
  readonly characterSlug: string
  readonly characterName: string
  readonly variantSlug: string | undefined
  readonly variantDisplayName: string
  readonly description: string          // pre-fill for the row description
  readonly url: string
}

/**
 * Walk back through edges from the consumer node, find wired Character
 * upstreams, and produce one option per (character × variant). The canonical
 * entry uses `variantSlug = undefined` and the character's `description` as
 * pre-fill; per-asset variants use the asset's `description` (or its name).
 */
function buildCharacterOptions(
  consumerNodeId: string | undefined,
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): CharacterVariantOption[] {
  if (!consumerNodeId) return []
  const out: CharacterVariantOption[] = []
  const incoming = edges.filter((e) => e.target === consumerNodeId)
  // Named as the run names them (each unnamed node its own "Character N"); a
  // node wired only by its image pip goes by its own name (the slug of the
  // wired character with that name, in any script: wiredCharacterSlug).
  const names = wiredCharacterNamesOf(consumerNodeId, nodes, bypassTeleports(nodes, edges))
  for (const e of incoming) {
    const upstream = nodes.find((n) => n.id === e.source)
    if (!upstream || upstream.type !== "character") continue
    const charData = upstream.data
    // Latin identity seed, NOT display copy: `characterMentionSlug` keeps only
    // [a-z0-9], so a localized fallback slugifies to "" and the character is
    // skipped. The picker localizes the name at render (node-label table).
    const named = names.get(upstream.id)
    const charName = named ? named.name : characterOwnName(charData)
    const slug = wiredCharacterSlug(names, upstream.id, charData)
    if (!slug) continue

    // Canonical entry (the character's portrait / source image).
    // The character's portrait: the node's output (entityImageUrl, the run's rule).
    const canonicalUrl = entityImageUrl(charData) ?? ""
    if (canonicalUrl) {
      out.push({
        key: `${upstream.id}__canonical`,
        characterSlug: slug,
        characterName: charName,
        variantSlug: undefined,
        variantDisplayName: tx("cfgshared.variantCanonical"),
        description: charData.description ?? "",
        url: canonicalUrl,
      })
    }

    // Asset variants — same set used by @-mention autocomplete elsewhere.
    const assetArrays: Record<string, readonly CharacterAssetItem[]> = {
      expressions: charData.expressions ?? [],
      poses: charData.poses ?? [],
      motions: charData.motions ?? [],
      angles: charData.angles ?? [],
      bodyAngles: charData.bodyAngles ?? [],
      lightingVariations: charData.lightingVariations ?? [],
    }
    for (const [arrayName, items] of Object.entries(assetArrays)) {
      for (const item of items) {
        if (!item.url) continue
        const variantSlug = characterMentionSlug(item.name)
        if (!variantSlug) continue
        out.push({
          key: `${upstream.id}__${arrayName}__${variantSlug}`,
          characterSlug: slug,
          characterName: charName,
          variantSlug,
          variantDisplayName: item.name,
          description: item.description ?? "",
          url: item.url,
        })
      }
    }
  }
  return out
}

/**
 * Group options by character so the picker can render a per-character section
 * with all its variants underneath. Stable order — insertion order from
 * `buildCharacterOptions` matches edge order.
 */
function groupByCharacter(
  options: readonly CharacterVariantOption[],
): ReadonlyArray<{ readonly characterSlug: string; readonly characterName: string; readonly variants: readonly CharacterVariantOption[] }> {
  const groups = new Map<string, { characterName: string; variants: CharacterVariantOption[] }>()
  for (const opt of options) {
    let g = groups.get(opt.characterSlug)
    if (!g) {
      g = { characterName: opt.characterName, variants: [] }
      groups.set(opt.characterSlug, g)
    }
    g.variants.push(opt)
  }
  return Array.from(groups, ([characterSlug, g]) => ({
    characterSlug,
    characterName: g.characterName,
    variants: g.variants,
  }))
}

export function ExtraRefsSection({
  extraRefs,
  onChange,
  consumerNodeId,
  nodes,
  edges,
}: ExtraRefsSectionProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const localizeNode = useLocalizeNodeLabel()
  const refs: readonly ExtraRef[] = extraRefs ?? []
  // Start collapsed when there are no extras; expanded once the user has
  // added one (so the rows are immediately visible after they pick).
  const [expanded, setExpanded] = useState<boolean>(refs.length > 0)
  // The pictures go up one at a time, each under an id of its own: its progress with Cancel, or a failure with
  // Retry, shows under the rows. A failure waits there without holding up the pictures after it.
  const ownId = useId()
  const idBase = consumerNodeId ? `${consumerNodeId}:extra-refs` : `extra-refs${ownId}`
  // Read from the tracker, so a failure that waited while the panel was closed shows again when it reopens.
  const uploadIdList = useUploadTracker((state) =>
    Object.keys(state.uploads).filter((id) => id.startsWith(`${idBase}:`)).join("\n"),
  )
  const uploadIds = useMemo(() => (uploadIdList ? uploadIdList.split("\n") : []), [uploadIdList])
  const [sending, setSending] = useState(false)
  const uploading = sending
  const [addPopoverOpen, setAddPopoverOpen] = useState(false)
  const [charPickerOpen, setCharPickerOpen] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const characterOptions = useMemo(
    () => buildCharacterOptions(consumerNodeId, nodes, edges),
    [consumerNodeId, nodes, edges],
  )
  const groupedOptions = useMemo(
    () => groupByCharacter(characterOptions),
    [characterOptions],
  )
  const hasCharacterUpstream = groupedOptions.length > 0

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files || files.length === 0) return
    setSending(true)
    setAddPopoverOpen(false)
    if (fileInputRef.current) fileInputRef.current.value = ""
    // The node is the one shown when the files are picked: each picture is added to ITS references as it lands
    // (whatever was edited meanwhile kept), never to a node the panel shows later, nor to another workflow's.
    const target = consumerNodeId ? nodeTarget(consumerNodeId) : null
    let added: ExtraRef[] = [...refs]
    const sendOne = async (file: File, id: string): Promise<void> => {
      try {
        const { url } = await uploadTracked(id, file, undefined, target ? { target: nodeUploadTarget(target), retryWhere: nodeSettingsPlace(target) } : {})
        const row: ExtraRef = { url, description: "" }
        if (target) writeNodeData(target, (data) => ({ extraRefs: [...((data.extraRefs as ExtraRef[] | undefined) ?? []), row] }))
        else {
          added = [...added, row]
          onChange(added)
        }
        setExpanded(true)
      } catch (err) {
        // A cancelled file says nothing; a failure is said per file; the other files are still sent.
        if (!isUploadCancelled(err)) toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
      }
    }
    try {
      for (const file of Array.from(files)) {
        const id = `${idBase}:${nextUploadNumber++}`
        // The next picture starts once this one is stored, or once it failed and waits for Retry.
        await untilDoneOrWaiting(id, sendOne(file, id))
      }
    } finally {
      setSending(false)
    }
  }

  function handlePickCharacter(opt: CharacterVariantOption) {
    const next: ExtraRef = {
      url: opt.url,
      description: opt.description,
      characterSlug: opt.characterSlug,
      variantSlug: opt.variantSlug,
      variantDisplayName: opt.variantDisplayName,
    }
    onChange([...refs, next])
    setCharPickerOpen(false)
    setAddPopoverOpen(false)
    setExpanded(true)
  }

  function removeRow(idx: number) {
    onChange(refs.filter((_, i) => i !== idx))
  }

  function updateRow(idx: number, patch: Partial<ExtraRef>) {
    const current = refs[idx]
    const next: ExtraRef = { ...current, ...patch }
    onChange(refs.map((r, i) => (i === idx ? next : r)))
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/60 bg-muted/20 p-2">
      <div className="flex items-center justify-between">
        <button
          type="button"
          className="flex items-center gap-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide hover:text-foreground"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className={cn("w-3 h-3", isRtl && "rotate-180")} />}
          {t("cfgshared.extraRefsTitle")}
          {refs.length > 0 && (
            <span className="ms-1 text-[11px] px-1.5 py-0.5 rounded bg-primary/20 text-primary-ink normal-case tracking-normal">
              {refs.length}
            </span>
          )}
        </button>
        <Popover open={addPopoverOpen} onOpenChange={setAddPopoverOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-6 px-2 text-[11px]"
              disabled={uploading}
            >
              {uploading ? (
                <Loader2 className="w-3 h-3 me-1 animate-spin" />
              ) : (
                <Plus className="w-3 h-3 me-1" />
              )}
              {t("handle.add")}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-1" align="end">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleUpload}
            />
            <button
              type="button"
              className="w-full flex items-center gap-2 px-2 py-2 text-xs rounded hover:bg-muted text-start"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-3.5 h-3.5 text-primary-ink" />
              <div className="flex-1">
                <div className="font-medium">{t("cfgshared.extraRefsUploadDevice")}</div>
                <div className="text-[11px] text-muted-foreground">PNG, JPG, WebP</div>
              </div>
            </button>
            {hasCharacterUpstream ? (
              <Popover open={charPickerOpen} onOpenChange={setCharPickerOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="w-full flex items-center gap-2 px-2 py-2 text-xs rounded hover:bg-muted text-start"
                  >
                    <UserCircle className="w-3.5 h-3.5 text-pink-500" />
                    <div className="flex-1">
                      <div className="font-medium">{t("cfgshared.extraRefsPickCharacter")}</div>
                      <div className="text-[11px] text-muted-foreground">{t("cfgshared.extraRefsWiredMany", { count: groupedOptions.length })}</div>
                    </div>
                    <ChevronRight className={cn("w-3 h-3 text-muted-foreground", isRtl && "rotate-180")} />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-72 p-1" side="left" align="start">
                  <div className="flex flex-col gap-1 max-h-[60vh] overflow-y-auto">
                    {groupedOptions.map((group) => (
                      <div key={group.characterSlug}>
                        <div className="text-[11px] font-semibold text-muted-foreground uppercase px-2 py-1">
                          {localizeNode(group.characterName)}
                        </div>
                        {group.variants.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            className="w-full flex items-center gap-2 px-2 py-1.5 text-xs rounded hover:bg-muted text-start"
                            onClick={() => handlePickCharacter(opt)}
                          >
                            <div className="w-8 h-10 rounded overflow-hidden bg-muted flex-shrink-0">
                              {opt.url && (
                                <CachedImage
                                  src={opt.url}
                                  alt={opt.variantDisplayName}
                                  className="w-full h-full object-cover"
                                  thumbnail
                                  thumbnailWidth={80}
                                />
                              )}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="truncate">{opt.variantDisplayName}</div>
                              {opt.description && (
                                <div className="text-[11px] text-muted-foreground truncate">
                                  {opt.description}
                                </div>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            ) : (
              <div className="flex items-center gap-2 px-2 py-2 text-xs text-muted-foreground">
                <UserCircle className="w-3.5 h-3.5" />
                <div className="flex-1">
                  <div>{t("cfgshared.extraRefsPickCharacter")}</div>
                  <div className="text-[11px]">{t("cfgshared.extraRefsNoCharacterWired")}</div>
                </div>
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>

      {uploadIds.map((id) => (
        <UploadStatus key={id} uploadId={id} compact />
      ))}

      {expanded && (
        <div className="flex flex-col gap-1.5">
          {refs.length === 0 ? (
            <p className="text-[11px] text-muted-foreground px-1">
              {t("cfgshared.extraRefsEmptyHint")}
            </p>
          ) : (
            refs.map((ref, i) => (
              <ExtraRefRow
                key={`${ref.url}_${i}`}
                ref={ref}
                index={i}
                onRemove={() => removeRow(i)}
                onUpdate={(patch) => updateRow(i, patch)}
              />
            ))
          )}
        </div>
      )}
    </div>
  )
}

interface ExtraRefRowProps {
  readonly ref: ExtraRef
  readonly index: number
  readonly onRemove: () => void
  readonly onUpdate: (patch: Partial<ExtraRef>) => void
}

function ExtraRefRow({ ref, onRemove, onUpdate }: ExtraRefRowProps) {
  const t = useT()
  const label = ref.characterSlug
    ? `${ref.characterSlug}${ref.variantDisplayName ? ` / ${ref.variantDisplayName}` : ""}`
    : t("cfgshared.extraRefsUploadedLabel")
  return (
    <div className="flex gap-2 p-1.5 rounded border border-border/40 bg-background">
      <div className="w-12 h-16 rounded overflow-hidden bg-muted flex-shrink-0">
        {ref.url && (
          <CachedImage
            src={ref.url}
            alt={label}
            className="w-full h-full object-cover"
            thumbnail
            thumbnailWidth={96}
          />
        )}
      </div>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <span className="text-[11px] font-medium truncate" title={label}>{label}</span>
          {ref.characterSlug && (
            <span className="text-[11px] px-1 py-0 rounded bg-pink-500/10 text-pink-500">{t("cfgshared.extraRefsCharacterBadge")}</span>
          )}
          <button
            type="button"
            onClick={onRemove}
            className="ms-auto p-0.5 rounded hover:bg-destructive/10 hover:text-destructive flex-shrink-0"
            aria-label={t("cfgshared.extraRefsRemove")}
          >
            <X className="w-3 h-3" />
          </button>
        </div>
        <Textarea
          rows={2}
          className="text-xs min-h-[40px] resize-y"
          value={ref.description}
          onChange={(e) => onUpdate({ description: e.target.value })}
          placeholder={t("cfgshared.extraRefsDescPlaceholder")}
        />
        <Select
          value={ref.usageMode ?? "__inherit__"}
          onValueChange={(v) =>
            onUpdate({ usageMode: v === "__inherit__" ? undefined : (v as UsageMode) })
          }
        >
          <SelectTrigger className="h-6 text-[11px]" aria-label={t("cfgshared.extraRefsUsageMode")}>
            <SelectValue placeholder={t("cfgshared.extraRefsInherit")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__inherit__">{t("cfgshared.extraRefsInherit")}</SelectItem>
            {USAGE_MODES.map((m) => (
              <SelectItem key={m} value={m}>{usageModeLabel(m)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

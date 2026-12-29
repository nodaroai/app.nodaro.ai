import { useState, useCallback, useMemo, useEffect, useRef } from "react"
import { Rocket, Copy, Check, Loader2, ExternalLink, ChevronDown, ChevronRight, X, Store, AlertTriangle } from "lucide-react"
import type { WorkflowNode } from "@/types/nodes"
import { getNodeLabel } from "@/lib/presentation-utils"
import { getExposableFields } from "./exposable-fields"
import { componentSetting } from "./component-quick-settings"
import { unpublishableComponentHandles } from "./component-handle-kinds"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { toast } from "sonner"
import { publishApp, getAppByWorkflow, CredentialUnboundError, type UnboundCredentialUse } from "@/lib/api"
import { CredentialLockDialog } from "./credential-lock-dialog"
import { LeftOutChoicesNotice } from "./left-out-choices-notice"
import { getNodeResult, getOutputType } from "@/lib/presentation-utils"
import type { PresentationSettings, PresentationViewMode } from "@/hooks/use-workflow-store"
import { VIEW_MODES, ALL_VIEW_MODES } from "./view-mode-selector"
import { APP_CATEGORIES, OUTPUT_TYPES, categoryLabel, outputTypeLabel } from "@/lib/app-categories"
import {
  INPUT_FIELD_MAP,
  OUTPUT_FIELD_MAP,
  canonicalExposedFieldKey,
  parseHandleId,
  type ExposedSetting
} from "@nodaro/shared/apps"
import type { PresentationItem } from "@nodaro/shared/types"
import { deriveSubWorkflowHandles } from "./derive-sub-workflow-handles"
import { useT } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { cn } from "@/lib/utils"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { publishedAppUrl } from "@/lib/public-links"
import { appInputNodeIds, presentationItemNodeIds, readUgcComposedGraph, ugcCreatorsWithoutPhotoInput } from "@/lib/ugc-publish-photo"
import { ugcComposedKey, ugcSubWorkflowReference, type UgcComposedGraph } from "@nodaro/render-rules"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/** Extract unique node IDs from a PresentationItem list (recursive for groups). */
const extractItemNodeIds = presentationItemNodeIds

interface PublishDialogProps {
  workflowId: string
  presentationSettings?: PresentationSettings
  updatePresentationSettings?: (patch: Partial<PresentationSettings>) => void
  nodes?: WorkflowNode[]
}

export function PublishDialog({ workflowId, presentationSettings, updatePresentationSettings, nodes }: PublishDialogProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const [open, setOpen] = useState(false)
  const [publishName, setPublishName] = useState("")
  const [publishSlug, setPublishSlug] = useState("")
  const [publishDesc, setPublishDesc] = useState("")
  const [publishing, setPublishing] = useState(false)
  const [unboundUses, setUnboundUses] = useState<ReadonlyArray<UnboundCredentialUse> | null>(null)
  const [publishedSlug, setPublishedSlug] = useState<string | null>(null)
  // The published version's settings: they carry the choices the publish left out (said once published).
  const [publishedSettings, setPublishedSettings] = useState<unknown>(null)
  const [publishCopied, setPublishCopied] = useState(false)
  const [thumbnailNodeId, setThumbnailNodeId] = useState<string>("__none__")
  const [loadingExisting, setLoadingExisting] = useState(false)

  // Publish type (app vs component)
  const [publishType, setPublishType] = useState<"app" | "component">("app")

  // Component handle configuration
  const [componentHandles, setComponentHandles] = useState<{
    inputs: Array<{ id: string; name: string; type: string; required: boolean; fieldKey: string }>
    outputs: Array<{ id: string; name: string; type: string; required: boolean; mediaPreview: boolean; fieldKey: string }>
  }>({ inputs: [], outputs: [] })

  // A UGC Creator set to "My photo" — here, or inside a sub-workflow at any depth — that the app or
  // the component gives no way to receive the runner's photo: publishing empties every value that
  // can flow into its photo input, so every run would be refused. Said before publishing, never
  // blocked. Read over the workflow and the sub-workflow graphs it references, as publishing reads
  // them (ugc-publish-photo.ts); a component's inputs are its input handles, and a creator's own
  // handle carries no photo.
  const edges = useWorkflowStore((s) => s.edges)
  // The referenced graphs are read when the dialog opens, and again when a reference changes; the
  // workflow itself is always the canvas as it is now.
  const referenceKey = useMemo(() => (nodes ?? []).flatMap((n) => ugcSubWorkflowReference(n) ?? []).sort().join("\n"), [nodes])
  const [referencedGraphs, setReferencedGraphs] = useState<UgcComposedGraph | null>(null)
  const creatorsWithoutPhoto = useMemo(() => {
    if (!nodes) return []
    const composed = new Map(referencedGraphs ?? [])
    composed.set(ugcComposedKey([]), { nodes, edges })
    if (publishType === "component") {
      // A caller's value on a handle that takes text is no photo: only the image handles carry one in.
      const handleNodes = new Set(componentHandles.inputs.map((h) => parseHandleId(h.id).nodeId))
      const imageHandleNodes = new Set(componentHandles.inputs.filter((h) => h.type === "image").map((h) => parseHandleId(h.id).nodeId))
      return ugcCreatorsWithoutPhotoInput(composed, { any: handleNodes, image: imageHandleNodes }, { creatorTakesPhoto: false })
    }
    return ugcCreatorsWithoutPhotoInput(composed, appInputNodeIds(nodes, presentationSettings))
  }, [nodes, edges, referencedGraphs, presentationSettings, publishType, componentHandles])

  // Marketplace settings
  const [showMarketplace, setShowMarketplace] = useState(false)
  const [isListed, setIsListed] = useState(false)
  const [category, setCategory] = useState("other")
  const [outputTypes, setOutputTypes] = useState<string[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [supportsRemix, setSupportsRemix] = useState(false)

  // Reset all form state when dialog opens so we get a fresh fetch
  // (prevents stale publishedSlug from a prior publish from lingering)
  const handleOpenChange = useCallback((nextOpen: boolean) => {
    if (nextOpen) {
      setPublishedSlug(null)
      setPublishedSettings(null)
      setPublishCopied(false)
      setPublishing(false)
    }
    setOpen(nextOpen)
  }, [])

  // Pre-fill from existing published app when dialog opens
  useEffect(() => {
    if (!open || !workflowId) return
    let cancelled = false
    setLoadingExisting(true)
    getAppByWorkflow(workflowId).then((app) => {
      if (cancelled) return
      if (!app) { setLoadingExisting(false); return }
      setPublishName(app.name)
      setPublishSlug(app.slug)
      setPublishDesc(app.description || "")
      setThumbnailNodeId(app.thumbnailNodeId || "__none__")
      setIsListed(app.isListed)
      setCategory(app.category || "other")
      setOutputTypes(app.outputTypes || [])
      setTags(app.tags || [])
      setSupportsRemix(app.supportsRemix)
      setPublishType(app.publishType || "app")
      if (app.isListed || app.category !== "other" || (app.tags && app.tags.length > 0)) {
        setShowMarketplace(true)
      }
      setLoadingExisting(false)
    })
    return () => { cancelled = true }
  }, [open, workflowId]) // eslint-disable-line react-hooks/exhaustive-deps

  // The sub-workflow graphs the workflow references, at any depth (see creatorsWithoutPhoto).
  useEffect(() => {
    if (!open || !nodes || referenceKey === "") {
      setReferencedGraphs(null)
      return
    }
    let cancelled = false
    readUgcComposedGraph(nodes, edges).then(
      (composed) => { if (!cancelled) setReferencedGraphs(composed) },
      () => { if (!cancelled) setReferencedGraphs(null) },
    )
    return () => { cancelled = true }
  }, [open, referenceKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // A Component's handles carry a picture, a video, a sound or a text. One that would carry
  // anything else (a 3D model) is named under the form and holds the Publish button.
  const refusedHandles = publishType === "component" ? unpublishableComponentHandles(componentHandles) : []

  // Derive component handles from presentation-flagged nodes.
  // Uses a ref to only derive ONCE when switching to component mode,
  // so user edits (rename, delete) are not overwritten by re-derivation.
  const handlesInitialized = useRef(false)
  useEffect(() => {
    if (publishType !== "component") {
      setComponentHandles({ inputs: [], outputs: [] })
      handlesInitialized.current = false
      return
    }
    if (handlesInitialized.current || !nodes) return
    handlesInitialized.current = true

    // Sub-workflow contract takes precedence: if the workflow has any
    // sub-workflow-input / sub-workflow-output nodes, those ports ARE the
    // component's published interface — auto-derive handles per port and skip
    // the presentation-flag-based path entirely.  Lets a sub-workflow publish
    // as a component without flagging anything in Present mode.
    const subHandles = deriveSubWorkflowHandles(nodes)
    if (subHandles) {
      setComponentHandles(subHandles)
      return
    }

    // Derive from curated presentation settings (outputItems/inputItems) to match
    // what the user sees in Present mode.  Falls back to raw flags when no curated
    // list exists (e.g. first-time publish before using the node-picker dialog).
    const oItems = presentationSettings?.outputItems
    const oOrder = presentationSettings?.outputOrder
    const iItems = presentationSettings?.inputItems
    const iOrder = presentationSettings?.inputOrder

    let outputNodeIds: Set<string>
    if (oItems && oItems.length > 0) {
      outputNodeIds = extractItemNodeIds(oItems)
    } else if (oOrder && oOrder.length > 0) {
      outputNodeIds = new Set(oOrder)
    } else {
      outputNodeIds = new Set(
        nodes.filter((n) => (n.data as Record<string, unknown>)?.presentationOutput).map((n) => n.id),
      )
    }

    let inputNodeIds: Set<string>
    if (iItems && iItems.length > 0) {
      inputNodeIds = extractItemNodeIds(iItems)
    } else if (iOrder && iOrder.length > 0) {
      inputNodeIds = new Set(iOrder)
    } else {
      inputNodeIds = new Set(
        nodes.filter((n) => (n.data as Record<string, unknown>)?.presentationInput).map((n) => n.id),
      )
    }

    // Deduplicate by node ID — the nodes array is [...inputNodes, ...outputNodes]
    // so a node with BOTH flags appears twice in the array.
    const dedupById = (arr: typeof nodes) => {
      const seen = new Set<string>()
      return arr.filter((n) => {
        if (seen.has(n.id)) return false
        seen.add(n.id)
        return true
      })
    }
    const inputNodes = dedupById(nodes.filter((n) => inputNodeIds.has(n.id)))
    const outputNodes = dedupById(nodes.filter((n) => outputNodeIds.has(n.id)))

    // Only source node types (text-prompt, upload-*, parameters) can be component
    // input handles. AI generation nodes (generate-image etc.) are NOT valid inputs —
    // their settings should be exposed settings, not input handles.
    const validInputNodes = inputNodes.filter((n) => INPUT_FIELD_MAP[n.type || ""])

    const inputs = validInputNodes.map((n) => {
      const nodeType = n.type || ""
      const outputType = getOutputType(nodeType)
      const handleType = outputType !== "data" ? outputType : "text"
      const fieldKey = INPUT_FIELD_MAP[nodeType] || "text"
      return {
        id: n.id,
        name: getNodeLabel(n),
        type: handleType,
        required: true,
        fieldKey,
      }
    })

    // Exclude from outputs: nodes already used as input handles,
    // AND nodes that are ONLY presentationInput (not also presentationOutput)
    // — those are input-config-only nodes, not true outputs.
    const inputIdSet = new Set(inputs.map((h) => h.id))
    const outputIdSet = new Set(outputNodes.map((n) => n.id))
    const inputOnlyIds = new Set(
      inputNodes.filter((n) => !outputIdSet.has(n.id)).map((n) => n.id),
    )
    const validOutputNodes = outputNodes.filter((n) =>
      !inputIdSet.has(n.id) && !inputOnlyIds.has(n.id),
    )

    const outputs = validOutputNodes.map((n, idx) => {
      const nodeType = n.type || ""
      const outputType = getOutputType(nodeType)
      const handleType = outputType !== "data" ? outputType : "text"
      const fieldKey = OUTPUT_FIELD_MAP[handleType] || "text"
      return {
        id: n.id,
        name: getNodeLabel(n),
        type: handleType,
        required: true,
        mediaPreview: idx === 0, // First output gets mediaPreview by default
        fieldKey,
      }
    })

    setComponentHandles({ inputs, outputs })
  }, [publishType, nodes])

  // Build exposed settings from presentationInput nodes that are NOT source
  // types. Uses getExposableFields (exposable-fields.ts) to get real field definitions
  // with proper option lists (same data the Present mode uses).
  const buildExposedSettings = useCallback(() => {
    if (!nodes) return []

    // Use curated input list (same source as handle derivation) so we only
    // expose settings for nodes actually visible in Present mode.
    const iItems = presentationSettings?.inputItems
    const inputNodeIds = appInputNodeIds(nodes, presentationSettings)

    // Build per-node field selections from curated input items.
    // When a user toggles specific fields in the node-picker dialog,
    // those become type:"field" items (replacing the type:"node" item).
    // If a node has field items → only expose those specific fields.
    // If a node has a "node" item (no field selections) → expose all fields.
    const fieldSelections = new Map<string, Set<string>>() // nodeId → selected field keys
    const nodeItemIds = new Set<string>() // nodes present as type:"node" (all fields)
    if (iItems && iItems.length > 0) {
      // A field exposed before a rename is stored under its old key: collect the descriptor key it stands for.
      const nodeTypeById = new Map(nodes.map((n) => [n.id, n.type]))
      const collect = (items: readonly PresentationItem[]) => {
        for (const item of items) {
          if (item.type === "field") {
            let fields = fieldSelections.get(item.nodeId)
            if (!fields) { fields = new Set(); fieldSelections.set(item.nodeId, fields) }
            fields.add(canonicalExposedFieldKey(nodeTypeById.get(item.nodeId), item.field))
          } else if (item.type === "node") {
            nodeItemIds.add(item.nodeId)
          } else if (item.type === "group") {
            collect(item.items)
          }
        }
      }
      collect(iItems)
    }

    const inputNodes = nodes.filter((n) => inputNodeIds.has(n.id))
    const nonSourceInputNodes = inputNodes.filter((n) => !INPUT_FIELD_MAP[n.type || ""])
    const settings: ExposedSetting[] = []
    const seen = new Set<string>() // deduplicate by nodeId:field — prevents duplicate entries

    for (const node of nonSourceInputNodes) {
      const nodeType = node.type || ""
      // Hand-declared fields plus the quick-strip-derived ones (exposable-fields.ts).
      const fields = getExposableFields(nodeType)
      if (fields.length === 0) continue

      // Only expose fields the user explicitly toggled as type:"field" items
      // in the node-picker dialog.  A type:"node" item (or raw flag fallback)
      // means the node is visible in Present mode, but the user didn't choose
      // which settings to expose — so we expose NONE by default.
      const selectedFields = fieldSelections.get(node.id)
      if (!selectedFields || selectedFields.size === 0) continue

      const nd = (node.data ?? {}) as Record<string, unknown>
      const nodeLabel = getNodeLabel(node)

      for (const f of fields) {
        if (!selectedFields.has(f.key)) continue

        const dedup = `${node.id}:${f.key}`
        if (seen.has(dedup)) continue
        seen.add(dedup)

        // A setting whose choices follow the node carries what the consuming card needs to behave like the app card
        // (its options for the component's chosen model, and the snap) — component-quick-settings.tsx.
        const setting = componentSetting(f, { id: node.id, type: nodeType, data: nd }, `${nodeLabel} — ${f.label}`)
        if (setting) settings.push(setting)
      }
    }
    return settings
  }, [nodes, presentationSettings])

  const handlePublish = useCallback(async () => {
    if (!publishName.trim()) {
      toast.error(t("pubTemplate.nameRequired"))
      return
    }
    setPublishing(true)
    try {
      const slug = publishSlug.trim() || undefined

      // The thumbnail the author picked is theirs to show. With none, the server derives the
      // preview from what it publishes: a UGC video's renders and the author's photo never ship
      // (stripUgcPublishState), and only the server can see a sub-workflow holding such a video.
      let previewMediaUrl: string | undefined
      let previewMediaType: string | undefined
      if (nodes) {
        const thumbId = thumbnailNodeId !== "__none__" ? thumbnailNodeId : null
        const thumbNode = thumbId ? nodes.find((n) => n.id === thumbId) : null
        if (thumbNode?.data) {
          const result = getNodeResult(thumbNode.data as Record<string, unknown>)
          if (result.url) {
            previewMediaUrl = result.url
            const otype = getOutputType(thumbNode.type)
            previewMediaType = otype === "video" ? "video" : "image"
          }
        }
      }

      const result = await publishApp({
        workflowId,
        name: publishName.trim(),
        slug,
        description: publishDesc.trim() || undefined,
        thumbnailNodeId: thumbnailNodeId === "__none__" ? null : thumbnailNodeId,
        // Marketplace fields
        isListed,
        category: category !== "other" ? category : undefined,
        outputTypes: outputTypes.length > 0 ? outputTypes : undefined,
        tags: tags.length > 0 ? tags : undefined,
        supportsRemix: supportsRemix || undefined,
        previewMediaUrl,
        previewMediaType,
        // Component fields
        publishType,
        componentMetadata: publishType === "component" ? {
          inputs: componentHandles.inputs.map((h) => ({ ...h, type: h.type as "image" | "video" | "audio" | "text" })),
          outputs: componentHandles.outputs.map((h) => ({ ...h, type: h.type as "image" | "video" | "audio" | "text" })),
          exposedSettings: buildExposedSettings(),
        } : undefined,
      })
      setPublishedSlug(result.slug)
      setPublishedSettings(result.snapshotSettings)
      toast.success(publishType === "component" ? t("pubDialog.componentPublished") : t("pubDialog.appPublished"))
    } catch (err) {
      // The publish / share gate (409 credential_unbound): a Webhook Output
      // still sends with a plain or missing credential. Offer the one-click
      // lock, then publish again.
      if (err instanceof CredentialUnboundError) {
        if (err.details.length === 0) {
          // Refused, but nothing named to lock: say so rather than do nothing.
          toast.error(err.message, ...walletOfferToastArgs(err))
          return
        }
        setUnboundUses(err.details)
        return
      }
      toast.error(err instanceof Error ? err.message : t("pubDialog.publishFailed"), ...walletOfferToastArgs(err))
    } finally {
      setPublishing(false)
    }
  }, [workflowId, publishName, publishSlug, publishDesc, thumbnailNodeId, isListed, category, outputTypes, tags, supportsRemix, publishType, componentHandles, buildExposedSettings, nodes, t])

  const publishedUrl = publishedSlug
    ? publishedAppUrl(publishedSlug)
    : ""

  const handleCopyPublished = useCallback(() => {
    if (publishedUrl) {
      navigator.clipboard.writeText(publishedUrl)
      setPublishCopied(true)
      toast.success(t("runner.linkCopied"))
      setTimeout(() => setPublishCopied(false), 2000)
    }
  }, [publishedUrl, t])

  // View mode settings
  const allowedModes = presentationSettings?.shareAllowedModes ?? ALL_VIEW_MODES
  const allowedSet = useMemo(() => new Set(allowedModes), [allowedModes])
  const defaultMode = presentationSettings?.shareDefaultMode ?? "horizontal"

  const handleToggleMode = useCallback((mode: PresentationViewMode) => {
    if (!updatePresentationSettings) return
    const current = presentationSettings?.shareAllowedModes ?? ALL_VIEW_MODES
    const currentSet = new Set(current)

    if (currentSet.has(mode)) {
      if (currentSet.size <= 1) return
      const next = current.filter((m) => m !== mode)
      const patch: Partial<PresentationSettings> = { shareAllowedModes: next }
      if (presentationSettings?.shareDefaultMode === mode) {
        patch.shareDefaultMode = next[0]
      }
      updatePresentationSettings(patch)
    } else {
      updatePresentationSettings({ shareAllowedModes: [...current, mode] })
    }
  }, [updatePresentationSettings, presentationSettings?.shareAllowedModes, presentationSettings?.shareDefaultMode])

  const handleDefaultModeChange = useCallback((mode: string) => {
    updatePresentationSettings?.({ shareDefaultMode: mode as PresentationViewMode })
  }, [updatePresentationSettings])

  const handleReadOnlyChange = useCallback((checked: boolean) => {
    updatePresentationSettings?.({ shareReadOnly: checked })
  }, [updatePresentationSettings])

  // Compare node options
  const nodeOptions = useMemo(() => {
    if (!nodes) return []
    return nodes.map((n) => ({ id: n.id, label: getNodeLabel(n) }))
  }, [nodes])

  const handleCompareChange = useCallback((side: "compareLeft" | "compareRight", nodeId: string) => {
    updatePresentationSettings?.({ [side]: nodeId })
  }, [updatePresentationSettings])

  const showSettings = !!updatePresentationSettings && !!presentationSettings
  const showCompareSettings = showSettings && allowedSet.has("compare")

  // Tag handling
  const handleAddTag = useCallback(() => {
    const trimmed = tagInput.trim().toLowerCase()
    if (!trimmed || tags.includes(trimmed) || tags.length >= 10) return
    setTags([...tags, trimmed])
    setTagInput("")
  }, [tagInput, tags])

  const handleRemoveTag = useCallback((tag: string) => {
    setTags(tags.filter((t) => t !== tag))
  }, [tags])

  const handleToggleOutputType = useCallback((type: string) => {
    setOutputTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type],
    )
  }, [])

  return (
    <>
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Rocket className="h-4 w-4 me-1" />
          {t("pubDialog.trigger")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{publishType === "component" ? t("pubDialog.publishComponentTitle") : t("pubDialog.publishMiniAppTitle")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {publishType === "component"
              ? t("pubDialog.subtitleComponent")
              : t("pubDialog.subtitleApp")}
          </p>

          {loadingExisting ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : publishedSlug ? (
            <>
              <div className="flex gap-2">
                <Input value={publishedUrl} readOnly className="text-xs" />
                <Button aria-label={t("common.copy")} variant="outline" size="sm" onClick={handleCopyPublished}>
                  {publishCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setOpen(false)
                  window.open(`/app/${publishedSlug}`, "_blank")
                }}
              >
                <ExternalLink className="h-4 w-4 me-1" />
                {publishType === "component" ? t("pubDialog.openComponent") : t("pubDialog.openMiniApp")}
              </Button>
              <LeftOutChoicesNotice snapshotSettings={publishedSettings} nodes={nodes} />
            </>
          ) : (
            <>
              {/* Publish type selector */}
              <div className="flex gap-2">
                <button
                  type="button"
                  className={`flex-1 rounded-lg border p-2 text-sm font-medium transition-colors ${
                    publishType === "app" ? "border-primary bg-primary/10 text-primary-ink" : "border-border text-muted-foreground"
                  }`}
                  onClick={() => setPublishType("app")}
                >
                  {t("pubDialog.typeMiniAppLabel")}
                </button>
                <button
                  type="button"
                  className={`flex-1 rounded-lg border p-2 text-sm font-medium transition-colors ${
                    publishType === "component" ? "border-purple-400 bg-purple-400/10 text-purple-400" : "border-border text-muted-foreground"
                  }`}
                  onClick={() => setPublishType("component")}
                >
                  {t("pubDialog.typeComponentLabel")}
                </button>
              </div>

              <div>
                <label className="text-sm font-medium mb-1 block">{publishType === "component" ? t("pubDialog.nameLabelComponent") : t("pubDialog.nameLabelMiniApp")}</label>
                <Input
                  value={publishName}
                  onChange={(e) => setPublishName(e.target.value)}
                  placeholder={t("pubDialog.namePlaceholder")}
                />
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">{t("pubDialog.urlSlugLabel")}</label>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-muted-foreground shrink-0">{t("apps.appUrlPrefix")}</span>
                  <Input
                    value={publishSlug}
                    onChange={(e) => setPublishSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))}
                    placeholder={t("pubDialog.slugPlaceholder")}
                    className="text-xs"
                  />
                </div>
                <p className="text-[11px] text-muted-foreground mt-1">{t("pubDialog.slugHint")}</p>
              </div>
              <div>
                <label className="text-sm font-medium mb-1 block">{t("apps.descriptionLabel")}</label>
                <Input
                  value={publishDesc}
                  onChange={(e) => setPublishDesc(e.target.value)}
                  placeholder={t("pubDialog.descPlaceholder")}
                />
              </div>

              {/* Component handle configuration */}
              {publishType === "component" && (
                <div className="space-y-3 border border-border rounded-lg p-3">
                  <h3 className="text-sm font-medium text-foreground">{t("pubDialog.componentHandlesHeading")}</h3>

                  {componentHandles.inputs.length === 0 && componentHandles.outputs.length === 0 && (
                    <div className="flex items-start gap-2 text-xs text-amber-500 bg-amber-500/10 rounded-md p-2.5">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{t("pubDialog.noHandlesWarning")}</span>
                    </div>
                  )}

                  {componentHandles.inputs.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-2">{t("preview.inputs")}</p>
                      <div className="space-y-2">
                        {componentHandles.inputs.map((handle) => (
                          <div key={handle.id} className="flex items-center gap-2">
                            <Input
                              value={handle.name}
                              onChange={(e) => {
                                setComponentHandles((prev) => ({
                                  ...prev,
                                  inputs: prev.inputs.map((h) =>
                                    h.id === handle.id ? { ...h, name: e.target.value } : h,
                                  ),
                                }))
                              }}
                              className="h-8 text-xs flex-1"
                              placeholder={t("pubDialog.handleNamePlaceholder")}
                            />
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                              {handle.type}
                            </span>
                            {handle.required && (
                              <span className="text-[11px] text-amber-500 shrink-0">{t("pubDialog.requiredBadge")}</span>
                            )}
                            <button aria-label={t("common.remove")}
                              type="button"
                              onClick={() => setComponentHandles((prev) => ({
                                ...prev,
                                inputs: prev.inputs.filter((h) => h.id !== handle.id),
                              }))}
                              className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {componentHandles.outputs.length > 0 && (
                    <div>
                      <p className="text-xs font-medium text-muted-foreground mb-2">{t("preview.outputs")}</p>
                      <div className="space-y-2">
                        {componentHandles.outputs.map((handle) => (
                          <div key={handle.id} className="flex items-center gap-2">
                            <Input
                              value={handle.name}
                              onChange={(e) => {
                                setComponentHandles((prev) => ({
                                  ...prev,
                                  outputs: prev.outputs.map((h) =>
                                    h.id === handle.id ? { ...h, name: e.target.value } : h,
                                  ),
                                }))
                              }}
                              className="h-8 text-xs flex-1"
                              placeholder={t("pubDialog.handleNamePlaceholder")}
                            />
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground shrink-0">
                              {handle.type}
                            </span>
                            <label className="flex items-center gap-1 text-[11px] text-muted-foreground shrink-0 cursor-pointer">
                              <input
                                type="radio"
                                name="mediaPreview"
                                checked={handle.mediaPreview}
                                onChange={() => {
                                  setComponentHandles((prev) => ({
                                    ...prev,
                                    outputs: prev.outputs.map((h) => ({
                                      ...h,
                                      mediaPreview: h.id === handle.id,
                                    })),
                                  }))
                                }}
                                className="h-3 w-3"
                              />
                              {t("pubDialog.previewRadioLabel")}
                            </label>
                            <button aria-label={t("common.remove")}
                              type="button"
                              onClick={() => setComponentHandles((prev) => ({
                                ...prev,
                                outputs: prev.outputs.filter((h) => h.id !== handle.id),
                              }))}
                              className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Marketplace Settings (collapsible) */}
              <div className="border border-border rounded-lg">
                <button
                  type="button"
                  className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium text-foreground hover:bg-zinc-50 dark:hover:bg-zinc-800/50 rounded-lg transition-colors"
                  onClick={() => setShowMarketplace(!showMarketplace)}
                >
                  <span className="flex items-center gap-2">
                    <Store className="h-4 w-4" />
                    {t("pubDialog.marketplaceSettingsHeading")}
                  </span>
                  {showMarketplace ? (
                    <ChevronDown className="h-4 w-4 text-muted-foreground" />
                  ) : (
                    <ChevronRight className={cn("h-4 w-4 text-muted-foreground", isRtl && "rotate-180")} />
                  )}
                </button>

                {showMarketplace && (
                  <div className="px-3 pb-3 space-y-3 border-t border-border pt-3">
                    {/* List on marketplace toggle */}
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium">{t("pubTemplate.listOnMarketplace")}</p>
                        <p className="text-xs text-muted-foreground">{t("pubDialog.listOnMarketplaceDescApps")}</p>
                      </div>
                      <Switch checked={isListed} onCheckedChange={setIsListed} />
                    </div>

                    {/* Category */}
                    <div>
                      <p className="text-sm font-medium mb-1.5">{t("pubTemplate.categoryLabel")}</p>
                      <Select value={category} onValueChange={setCategory}>
                        <SelectTrigger className="w-full h-9 text-sm">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {APP_CATEGORIES.map((cat) => (
                            <SelectItem key={cat.value} value={cat.value}>{categoryLabel(cat.value, t)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* Output types (multi-select checkboxes) */}
                    <div>
                      <p className="text-sm font-medium mb-1.5">{t("pubTemplate.outputTypesLabel")}</p>
                      <div className="flex items-center gap-2 flex-wrap">
                        {OUTPUT_TYPES.map((ot) => (
                          <label
                            key={ot.value}
                            className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border cursor-pointer transition-colors ${
                              outputTypes.includes(ot.value)
                                ? "bg-[#ff0073]/10 text-primary-ink border-[#ff0073]/30"
                                : "text-muted-foreground border-border hover:border-zinc-400"
                            }`}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={outputTypes.includes(ot.value)}
                              onChange={() => handleToggleOutputType(ot.value)}
                            />
                            {outputTypeLabel(ot.value, t)}
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Tags */}
                    <div>
                      <p className="text-sm font-medium mb-1.5">{t("marketplace.tagsLabel")} <span className="text-xs text-muted-foreground font-normal">{t("pubTemplate.tagCount", { n: tags.length })}</span></p>
                      {tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mb-1.5">
                          {tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center gap-1 text-[11px] bg-muted px-2 py-0.5 rounded-full text-muted-foreground"
                            >
                              {tag}
                              <button aria-label={t("common.remove")} type="button" onClick={() => handleRemoveTag(tag)} className="hover:text-destructive">
                                <X className="h-3 w-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="flex gap-1.5">
                        <Input
                          value={tagInput}
                          onChange={(e) => setTagInput(e.target.value)}
                          placeholder={t("pubTemplate.tagPlaceholder")}
                          className="h-8 text-xs flex-1"
                          maxLength={30}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleAddTag() } }}
                          disabled={tags.length >= 10}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 px-2 text-xs"
                          onClick={handleAddTag}
                          disabled={!tagInput.trim() || tags.length >= 10}
                        >
                          {t("pubTemplate.addTag")}
                        </Button>
                      </div>
                    </div>

                    {/* RemX support toggle */}
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm font-medium">{t("pubDialog.supportsRemixLabel")}</p>
                        <p className="text-xs text-muted-foreground">{t("pubDialog.supportsRemixDesc")}</p>
                      </div>
                      <Switch checked={supportsRemix} onCheckedChange={setSupportsRemix} />
                    </div>
                  </div>
                )}
              </div>

              {/* View mode settings */}
              {showSettings && (
                <div className="space-y-3 border-t border-border pt-3">
                  <h3 className="text-sm font-medium text-foreground">{t("pubDialog.appSettingsHeading")}</h3>

                  {/* Read-only toggle */}
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm font-medium">{t("pubDialog.readOnlyLabel")}</p>
                      <p className="text-xs text-muted-foreground">{t("pubDialog.readOnlyDesc")}</p>
                    </div>
                    <Switch
                      checked={!!presentationSettings.shareReadOnly}
                      onCheckedChange={handleReadOnlyChange}
                    />
                  </div>

                  {/* Allowed view modes */}
                  <div>
                    <p className="text-sm font-medium mb-2">{t("pubDialog.allowedViewModesLabel")}</p>
                    <div className="flex items-center gap-1">
                      {VIEW_MODES.map(({ mode, icon: Icon, label }) => {
                        const isActive = allowedSet.has(mode)
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => handleToggleMode(mode)}
                            title={t(label)}
                            className={`flex items-center justify-center w-9 h-8 rounded-md border transition-colors ${
                              isActive
                                ? "bg-[#ff0073]/10 text-primary-ink border-[#ff0073]/30"
                                : "text-muted-foreground border-border hover:text-muted-foreground hover:border-border"
                            }`}
                          >
                            <Icon className="h-4 w-4" />
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Default view mode */}
                  <div>
                    <p className="text-sm font-medium mb-1.5">{t("pubDialog.defaultViewModeLabel")}</p>
                    <Select value={defaultMode} onValueChange={handleDefaultModeChange}>
                      <SelectTrigger className="w-full h-9 text-sm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {VIEW_MODES.filter((m) => allowedSet.has(m.mode)).map(({ mode, label }) => (
                          <SelectItem key={mode} value={mode}>{t(label)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {/* Compare side defaults */}
                  {showCompareSettings && nodeOptions.length >= 2 && (
                    <div>
                      <p className="text-sm font-medium mb-1.5">{t("pubDialog.compareDefaultsLabel")}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <p className="text-xs text-muted-foreground mb-1">{t("pubDialog.leftLabel")}</p>
                          <Select
                            value={presentationSettings.compareLeft || undefined}
                            onValueChange={(v) => handleCompareChange("compareLeft", v)}
                          >
                            <SelectTrigger className="w-full h-8 text-xs">
                              <SelectValue placeholder={t("pubDialog.selectNodePlaceholder")} />
                            </SelectTrigger>
                            <SelectContent>
                              {nodeOptions.map(({ id, label }) => (
                                <SelectItem key={id} value={id}>{label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div>
                          <p className="text-xs text-muted-foreground mb-1">{t("pubDialog.rightLabel")}</p>
                          <Select
                            value={presentationSettings.compareRight || undefined}
                            onValueChange={(v) => handleCompareChange("compareRight", v)}
                          >
                            <SelectTrigger className="w-full h-8 text-xs">
                              <SelectValue placeholder={t("pubDialog.selectNodePlaceholder")} />
                            </SelectTrigger>
                            <SelectContent>
                              {nodeOptions.map(({ id, label }) => (
                                <SelectItem key={id} value={id}>{label}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Thumbnail node for runs list */}
                  {nodeOptions.length > 0 && (
                    <div>
                      <p className="text-sm font-medium mb-1.5">{t("pubDialog.runThumbnailLabel")}</p>
                      <p className="text-xs text-muted-foreground mb-1.5">
                        {t("pubDialog.runThumbnailHint")}
                      </p>
                      <Select value={thumbnailNodeId} onValueChange={setThumbnailNodeId}>
                        <SelectTrigger className="w-full h-9 text-sm">
                          <SelectValue placeholder={t("pubDialog.noneOption")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">{t("pubDialog.noneOption")}</SelectItem>
                          {nodeOptions.map(({ id, label }) => (
                            <SelectItem key={id} value={id}>{label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              )}

              {refusedHandles.length > 0 && (
                <div className="flex flex-col gap-1.5 text-xs text-amber-500 bg-amber-500/10 rounded-md p-2.5" data-testid="publish-component-model3d-refused">
                  {refusedHandles.map((handle) => (
                    <div key={handle.id} className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{t("pubDialog.componentModel3dRefused", { label: handle.name })}</span>
                    </div>
                  ))}
                </div>
              )}

              {creatorsWithoutPhoto.length > 0 && (
                <div className="flex flex-col gap-1.5 text-xs text-amber-500 bg-amber-500/10 rounded-md p-2.5" data-testid="publish-ugc-photo-warning">
                  {creatorsWithoutPhoto.map(({ key, node: creator }) => (
                    <div key={`${key}:${creator.id}`} className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                      <span>{t(publishType === "component" ? "pubDialog.ugcPhotoMissingComponent" : "pubDialog.ugcPhotoMissing", { label: getNodeLabel(creator) })}</span>
                    </div>
                  ))}
                </div>
              )}

              <Button
                onClick={handlePublish}
                disabled={publishing || !publishName.trim() || refusedHandles.length > 0}
                className="w-full text-white hover:opacity-90"
                style={{ backgroundColor: "#ff0073" }}
              >
                {publishing ? (
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                ) : (
                  <Rocket className="h-4 w-4 me-2" />
                )}
                {publishType === "component" ? t("pubDialog.publishComponentTitle") : t("pubDialog.publishAppSubmit")}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
    <CredentialLockDialog
      uses={unboundUses}
      onLocked={() => { setUnboundUses(null); void handlePublish() }}
      onClose={() => setUnboundUses(null)}
    />
    </>
  )
}

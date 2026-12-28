import { curatedNodeDefaults } from "@/lib/curated-node-defaults"
import { surfaceFactoryPresets } from "@/lib/surface-selectors"
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import { Check, ChevronDown, ChevronRight, Download, Folder, FolderOpen, Layers, Plus, RotateCcw, Settings2, Star, Trash2, Upload } from "lucide-react"
import { PROMPT_PREFIX_KEY, PROMPT_SUFFIX_KEY, buildNodePresetExport, extractPresetData, parseNodePresetExport, presetApplyClearKeys, presetDataMatches, presetLeverClearKeys } from "@nodaro/shared/nodes"
import { getFactoryPresets, groupFactoryPresets, type FactoryPreset } from "@nodaro/prompts/presets"
import { canonicalVideoProvider } from "@nodaro/shared/models"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useAuth } from "@/hooks/use-auth"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import {
  useNodePresets,
  useFactoryPresets,
  useNodePresetGroups,
  useNodePresetMutations,
  useNodePresetFavorites,
  useNodePresetFavoriteMutations,
} from "@/hooks/queries/use-node-presets-queries"
import { NodePresetNameTakenError, type FactoryNodePreset, type NodePreset, type NodePresetGroup } from "@/lib/api"
import { buildPresetTree, factoryPresetIdMatchesQuery, presetMatchesQuery, buildResetToDefaultData } from "@/lib/preset-tree"
import { NodePresetManageDialog } from "./node-preset-manage-dialog"
import { withVideoSoundChoice } from "@/lib/video-sound"
import { KLING_VIDEO_NODE_TYPES, withKlingRunNames } from "./kling-settings"
import { noteNewNodesFromDefaults, withOfferedResetModels } from "./new-node-models"
import { mergeNodeData } from "@/lib/node-data-merge"
import { NODE_DEF_MAP } from "@/types/nodes"
import { cn } from "@/lib/utils"
import { NODE_TITLE_TYPOGRAPHY } from "@/lib/node-title-style"
import { toast } from "sonner"
import { useT } from "@/lib/i18n"
import { useAppDir } from "@/lib/locale-store"
import { useLocalizePresetGroup, useLocalizePresetCopy } from "@/lib/i18n/labels"

/** Asset/entity nodes are DB-backed (own galleries) — no config preset applies. Gated by category
 *  so new entity node types are excluded automatically. */
const ASSET_CATEGORIES = new Set(["character", "object", "location", "face", "scene"])

type MergedPreset = {
  source: "factory" | "user"
  id: string
  name: string
  description?: string
  /** Factory-only: folder/section label for grouping in the picker. */
  group?: string
  groupKind?: "folder" | "section"
  data: Record<string, unknown>
}

const toMerged = (p: NodePreset): MergedPreset => ({
  source: "user",
  id: p.id,
  name: p.name,
  description: p.description,
  data: p.data,
})

/**
 * Build the data patch that applying a preset writes to the node. Spread order is
 * load-bearing: clear first (-> undefined; use-workflow-store merges shallowly, so
 * a cleared key drops off both the preview and the output handle), then the preset's
 * own config (so its values land back on top of the clear), then the active-preset
 * marker. Pass empty presetData to only clear + mark active (the no-config-change path).
 * Exported pure for unit testing.
 *
 * What gets cleared is decided per preset by `presetApplyClearKeys` (@nodaro/shared):
 * always the generated composer-plan fields (a stale plan would keep the OLD animation
 * showing under the NEW prompt), PLUS `promptPrefix` / `promptSuffix` when the preset
 * owns prompt content — otherwise a preset shipping only `prompt` would run wrapped in
 * the PREVIOUS preset's pre/post text. A settings-only preset clears no affix, and
 * `prompt` is never cleared, so a preset shipping only affixes keeps what the user typed.
 */
export function buildPresetApplyPatch(
  rawPresetData: Record<string, unknown>,
  presetId: string,
  nodeType?: string,
  from?: PresetApplyFrom,
): Record<string, unknown> {
  // A preset saved on a retired video model (RETIRED_VIDEO_PROVIDERS) applies the model it runs as,
  // so the node's provider snap keeps the preset's settings where that model offers them.
  const presetData = asRunSettings(withRunningPresetProvider(rawPresetData), nodeType, from?.nodeData.provider)
  return {
    ...Object.fromEntries(presetApplyClearKeys(presetData, nodeType).map((k) => [k, undefined])),
    ...(from ? leftoverPresetPromptClear(presetData, from) : {}),
    ...presetData,
    __activePresetId: presetId,
  }
}

/** Whether the node holds what the preset sets, a video node's size and sound compared as its run reads them. */
export function nodeMatchesPreset(nodeData: Record<string, unknown>, presetData: Record<string, unknown>, nodeType: string): boolean {
  return presetDataMatches(asRunSettings(nodeData, nodeType), asRunSettings(presetData, nodeType, nodeData.provider))
}

/** Settings with a video node's size and sound under the names its run reads first. Settings that name no model run on `nodeProvider`. */
function asRunSettings(settings: Readonly<Record<string, unknown>>, nodeType: string | undefined, nodeProvider?: unknown): Readonly<Record<string, unknown>> {
  if (nodeType === undefined || !KLING_VIDEO_NODE_TYPES.has(nodeType)) return settings
  return withVideoSoundChoice((settings.provider ?? nodeProvider) as string | undefined, withKlingRunNames(settings, nodeType))
}

function withRunningPresetProvider(presetData: Record<string, unknown>): Record<string, unknown> {
  const provider = presetData.provider
  const runsAs = canonicalVideoProvider(provider)
  return runsAs === provider ? presetData : { ...presetData, provider: runsAs }
}

/** What the node holds before a preset is applied: its data and the data of the preset active on it, if any. */
export interface PresetApplyFrom {
  readonly nodeData: Readonly<Record<string, unknown>>
  readonly previousPresetData?: Readonly<Record<string, unknown>>
}

/** The fields a node's prompt body lives in (each node type uses one). */
const PROMPT_BODY_KEYS = ["prompt", "scenePrompt", "editPrompt"] as const

/**
 * A preset that ships only pre/post text (Remove Faces, Remove People: a whole instruction) applied over another
 * preset: the prompt the previous preset wrote is not the user's, so it would run inside the new instruction. Each
 * prompt body the new preset does not set is emptied when it still holds the previous preset's own text, word for
 * word; a prompt the user typed or edited is kept, wrapped, as before. A settings-only preset (no prompt content)
 * clears nothing. Exported pure for unit testing.
 */
export function leftoverPresetPromptClear(
  presetData: Readonly<Record<string, unknown>>,
  from: PresetApplyFrom,
): Record<string, unknown> {
  const shipsAffixes = presetData[PROMPT_PREFIX_KEY] !== undefined || presetData[PROMPT_SUFFIX_KEY] !== undefined
  if (!shipsAffixes || !from.previousPresetData) return {}
  const out: Record<string, unknown> = {}
  for (const key of PROMPT_BODY_KEYS) {
    if (presetData[key] !== undefined) continue
    const previous = from.previousPresetData[key]
    if (typeof previous === "string" && previous !== "" && from.nodeData[key] === previous) out[key] = ""
  }
  return out
}

/**
 * The patch for selecting a preset the node already matches: no config is rewritten and the
 * pre/post text is left as it is (the node equals the preset on every key the preset sets);
 * only stale generated plan state and, for a node type with a lever group, the group's levers
 * the preset does not set are cleared. Exported pure for unit testing.
 */
export function buildPresetMatchPatch(
  presetData: Record<string, unknown>,
  presetId: string,
  nodeType?: string,
): Record<string, unknown> {
  return {
    ...buildPresetApplyPatch({}, presetId),
    ...Object.fromEntries(presetLeverClearKeys(presetData, nodeType).map((k) => [k, undefined])),
  }
}

interface PresetDropdownProps {
  readonly nodeId: string
  /** "panel" = full config-panel trigger, "node" = compact trigger in the node hover toolbar. */
  readonly variant: "panel" | "node"
  /** Node canvas zoom (node variant only) — sizes the trigger to the zoom-scaled node title. */
  readonly zoom?: number
  readonly className?: string
  /** Notifies the parent when the menu opens/closes (BaseNode pins its hover toolbar while open). */
  readonly onOpenChange?: (open: boolean) => void
}

/**
 * Preset selector dropdown. Self-contained: reads its node's `{type,data}` from the store by id
 * (so each instance re-renders only when ITS node changes) and applies via `updateNodeData`.
 *
 * This OUTER component gates on eligibility using ONLY the store — so ineligible nodes (no portable
 * config, or asset/structural nodes) never mount the data hooks (no preset query is fired, no
 * QueryClient/auth needed). The inner component (with React Query + auth) renders only when eligible.
 */
export function PresetDropdown({ nodeId, variant, zoom, className, onOpenChange }: PresetDropdownProps) {
  const node = useWorkflowStore((s) => s.nodes.find((n) => n.id === nodeId))
  const updateNodeData = useWorkflowStore((s) => s.updateNodeData)

  const nodeType = node?.type as string | undefined
  const data = (node?.data ?? {}) as Record<string, unknown>
  const hasConfig = Object.keys(extractPresetData(data, nodeType)).length > 0
  const isAssetNode = ASSET_CATEGORIES.has(NODE_DEF_MAP.get(nodeType ?? "")?.category ?? "")

  if (!node || !nodeType || !hasConfig || isAssetNode) return null
  return (
    <PresetDropdownInner
      nodeId={nodeId}
      nodeType={nodeType}
      data={data}
      updateNodeData={updateNodeData}
      variant={variant}
      zoom={zoom}
      className={className}
      onOpenChange={onOpenChange}
    />
  )
}

interface InnerProps extends PresetDropdownProps {
  readonly nodeType: string
  readonly data: Record<string, unknown>
  readonly updateNodeData: (nodeId: string, data: Record<string, unknown>) => void
}

function PresetDropdownInner({ nodeId, nodeType, data, updateNodeData, variant, zoom = 1, className, onOpenChange }: InnerProps) {
  const t = useT()
  const isRtl = useAppDir() === "rtl"
  const localizePresetGroup = useLocalizePresetGroup()
  const localizeCopy = useLocalizePresetCopy()
  // Display name for a merged preset: factory copy is localized, user names are
  // the user's own data (passed through). Single source of truth so the picker
  // row, the apply toast and the confirm dialog never disagree about the name.
  const presetDisplayName = (p: Pick<MergedPreset, "id" | "name" | "source">) =>
    p.source === "factory" ? localizeCopy(p.id, p.name).name : p.name
  const { user } = useAuth()
  const captured = useMemo(() => extractPresetData(data, nodeType), [data, nodeType])

  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState("")
  const [saving, setSaving] = useState(false)
  const [newName, setNewName] = useState("")
  const [manageOpen, setManageOpen] = useState(false)
  // The folders opened or closed on this menu, each flipped from where it
  // starts: factory folders start collapsed (there can be ~10 of them) so the
  // menu opens as a scannable list of category headers, whenever they appear
  // (the served catalog lands after the menu may have opened); user folders
  // start expanded.
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(() => new Set())
  const isFolderCollapsed = (key: string, startsCollapsed: boolean) => flipped.has(key) !== startsCollapsed
  const [confirm, setConfirm] = useState<
    { kind: "select"; preset: MergedPreset } | { kind: "override" } | { kind: "reset" } | null
  >(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const { data: userPresets = [] } = useNodePresets(nodeType, user?.id)
  const { data: groups = [] } = useNodePresetGroups(nodeType, user?.id)
  const { create, update, remove, importMany } = useNodePresetMutations()

  // The deployment's factory catalog as the server serves it: the bundled
  // presets (unless it switched them off), then its own preset packs. Until
  // that answer lands, and whenever it cannot be read (offline), the bundled
  // presets the deployment allows — what the menu always showed.
  const { data: served } = useFactoryPresets(nodeType)
  const factory = useMemo<MergedPreset[]>(
    () =>
      (served ?? (surfaceFactoryPresets() ? getFactoryPresets(nodeType ?? "") : [])).map((p: FactoryPreset | FactoryNodePreset) => ({
        source: "factory" as const,
        id: p.id,
        name: p.name,
        description: p.description,
        group: p.group,
        groupKind: p.groupKind,
        data: p.data as Record<string, unknown>,
      })),
    [served, nodeType],
  )
  // Factory presets bucketed into folders/sections for the browse (non-search) view.
  const factoryGroups = useMemo(() => groupFactoryPresets(factory), [factory])
  // User-curated favorites (factory ids AND user-preset uuids), most-recent first.
  const { data: favoriteIds = [] } = useNodePresetFavorites(nodeType, user?.id)
  const favMutations = useNodePresetFavoriteMutations(nodeType)
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds])
  const toggleFavorite = (id: string) => {
    if (favoriteSet.has(id)) favMutations.remove.mutate(id)
    else favMutations.add.mutate(id)
  }
  const userMerged = useMemo<MergedPreset[]>(
    () =>
      (userPresets as NodePreset[]).map((p) => ({
        source: "user" as const,
        id: p.id,
        name: p.name,
        description: p.description,
        data: p.data,
      })),
    [userPresets],
  )
  const all = useMemo(() => [...factory, ...userMerged], [factory, userMerged])
  // Resolve favorite ids against ALL presets (favorites can be user presets too); skip any
  // id that no longer resolves (deleted user preset / removed factory id).
  const favoriteRows = useMemo(
    () => favoriteIds.map((id) => all.find((p) => p.id === id)).filter((p): p is MergedPreset => p !== undefined),
    [favoriteIds, all],
  )

  const activeId = data.__activePresetId as string | undefined
  const activePreset = useMemo(() => all.find((p) => p.id === activeId), [all, activeId])
  const dirty = activePreset ? !nodeMatchesPreset(data, activePreset.data, nodeType) : false
  const isRunning = data.executionStatus === "running" || data.executionStatus === "pending"

  const q = search.trim().toLowerCase()
  const searching = q.length > 0
  const factoryMatches = useMemo(
    () =>
      factory.filter((p) => {
        if (!q) return true
        // Match the localized copy the row actually shows AND the English
        // catalog name, so a factory preset is findable by either spelling,
        // and its id, which outlives a change of display name.
        const copy = localizeCopy(p.id, p.name, p.description)
        return (
          factoryPresetIdMatchesQuery(p.id, q) ||
          copy.name.toLowerCase().includes(q) ||
          (copy.description ?? "").toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (p.description ?? "").toLowerCase().includes(q)
        )
      }),
    [factory, q, localizeCopy],
  )
  // When searching, present a flat list of matching user presets (ignore folder collapse). When
  // not searching, present the organized tree.
  const userMatches = useMemo(
    () => (userPresets as NodePreset[]).filter((p) => presetMatchesQuery(p, search)).map(toMerged),
    [userPresets, search],
  )
  const tree = useMemo(
    () => buildPresetTree(userPresets as NodePreset[], groups as NodePresetGroup[]),
    [userPresets, groups],
  )

  const setOpenState = (o: boolean) => {
    setOpen(o)
    if (!o) {
      setSaving(false)
      setSearch("")
      setNewName("")
    }
  }

  // Report "active" to the parent for the WHOLE interaction — the popover being open OR a
  // confirm/Manage dialog being pending — not just while the popover is open. The node-variant
  // dropdown lives in a hover toolbar gated by this signal (BaseNode: isVisible={isHovered ||
  // presetMenuOpen}). Reporting inactive the instant the popover closed (while a confirm was still
  // pending) unmounted the dropdown + its dialog before the user could click Apply, so the preset
  // never applied. Driving it from the derived state keeps the toolbar mounted through select-,
  // override-, reset-confirms and the Manage dialog.
  useEffect(() => {
    onOpenChange?.(open || confirm !== null || manageOpen)
  }, [open, confirm, manageOpen, onOpenChange])

  const toggleCollapsed = (id: string) => {
    setFlipped((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const applyPreset = (p: MergedPreset) => {
    if (isRunning) {
      toast.error(t("preset.cantApplyRunning"))
      return
    }
    updateNodeData(nodeId, buildPresetApplyPatch(p.data, p.id, nodeType, { nodeData: data, previousPresetData: activePreset?.data }))
    toast.success(t("preset.applied", { name: presetDisplayName(p) }))
  }

  const onSelect = (p: MergedPreset) => {
    if (isRunning) {
      toast.error(t("preset.cantApplyRunning"))
      return
    }
    if (nodeMatchesPreset(data, p.data, nodeType)) {
      // No config change needed — mark it active (no destructive confirm). Still
      // clear any stale generated plan-state: the node can match the preset's
      // config yet carry a plan/lottieUrl from a prior run, which would otherwise
      // keep showing the old animation under the now-active preset.
      updateNodeData(nodeId, buildPresetMatchPatch(p.data, p.id, nodeType))
      setOpenState(false)
      return
    }
    setConfirm({ kind: "select", preset: p })
    setOpenState(false)
  }

  const doSaveNew = async () => {
    const name = newName.trim()
    if (!name) return
    try {
      const created = await create.mutateAsync({ nodeType, name, data: captured })
      updateNodeData(nodeId, { __activePresetId: created.id })
      toast.success(t("preset.saved", { name }))
      setOpenState(false)
    } catch (e) {
      if (e instanceof NodePresetNameTakenError) toast.error(t("preset.nameTaken"))
      else toast.error(t("preset.failedSave"))
    }
  }

  const doOverride = async () => {
    if (!activePreset || activePreset.source !== "user") return
    try {
      await update.mutateAsync({ id: activePreset.id, patch: { data: captured } })
      toast.success(t("preset.updated", { name: activePreset.name }))
    } catch {
      toast.error(t("preset.failedUpdate"))
    }
  }

  // Clear the active preset and restore the node's default config ("go back to no preset").
  const doReset = () => {
    if (isRunning) {
      toast.error(t("preset.cantResetRunning"))
      return
    }
    const defaultData = NODE_DEF_MAP.get(nodeType)?.defaultData as Record<string, unknown> | undefined
    // The defaults on models the deployment offers: a reset starts the node
    // where a new one starts (new-node-models.ts), judged again once if the
    // availability answer has not landed yet.
    const reset = withOfferedResetModels(nodeType, data, curatedNodeDefaults(nodeType, buildResetToDefaultData(data, defaultData, nodeType)))
    updateNodeData(nodeId, reset)
    noteNewNodesFromDefaults([{ id: nodeId, type: nodeType, data: mergeNodeData(data, reset) }])
    toast.success(t("preset.wasReset"))
  }

  const doDelete = async (p: MergedPreset) => {
    try {
      await remove.mutateAsync(p.id)
      if (p.id === activeId) updateNodeData(nodeId, { __activePresetId: undefined })
      toast.success(t("preset.deleted"))
    } catch {
      toast.error(t("preset.failedDelete"))
    }
  }

  const doExport = () => {
    const env = buildNodePresetExport(
      userMerged.map((p) => ({ nodeType, name: p.name, description: p.description, data: p.data })),
      new Date().toISOString(),
    )
    const blob = new Blob([JSON.stringify(env, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    // download-site: a file this page made (a JSON or text export), no stored result
    a.download = `${nodeType}-presets.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      const env = parseNodePresetExport(JSON.parse(await file.text()))
      const count = await importMany.mutateAsync(env.presets)
      toast.success(t("preset.imported", { n: count }))
    } catch {
      toast.error(t("preset.invalidFile"))
    }
  }

  const triggerLabel = activePreset ? presetDisplayName(activePreset) : t("preset.trigger")
  const canOverride = !!activePreset && activePreset.source === "user"

  // Node-variant sizing scales with `zoom` so the trigger tracks the node title (text-[11px], which
  // lives inside the node's `scale(zoom)` wrapper). 13px icon matches the 3-dots glyph (zoom*13).
  const isNode = variant === "node"
  const np = isNode
    ? {
        font: 11 * zoom,
        icon: Math.round(13 * zoom),
        h: Math.round(18 * zoom),
        px: Math.round(6 * zoom),
        gap: Math.round(3 * zoom),
        radius: Math.round(5 * zoom),
        // Trigger name width — 2× wider so longer preset names show on the node before truncating.
        // Only this cap doubles; the icon/chevron/font stay glyph-sized to keep matching the title.
        maxName: Math.round(192 * zoom),
      }
    : null

  return (
    <>
      <Popover open={open} onOpenChange={setOpenState}>
        <PopoverTrigger asChild>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            title={t("preset.presets")}
            aria-label={t("preset.presets")}
            style={np ? { fontSize: np.font, height: np.h, paddingLeft: np.px, paddingRight: np.px, gap: np.gap, borderRadius: np.radius } : undefined}
            className={cn(
              "inline-flex items-center border border-gray-200 dark:border-[#2D2D2D] bg-white dark:bg-[#1E1E1E] text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-[#2D2D2D] transition-colors",
              isNode ? "" : "h-8 gap-1.5 rounded-md px-2.5 text-sm",
              className,
            )}
          >
            <Layers className={cn("shrink-0 opacity-70", !isNode && "h-3.5 w-3.5")} size={np?.icon} />
            {/* Always show a label — the node's chosen preset, or a muted "PRESET" hint when none. */}
            <span
              className={cn(
                "truncate",
                // Node variant: match the node's floating title (EditableNodeLabel) — 11px (via the
                // inline np.font) + the shared NODE_TITLE_TYPOGRAPHY (semibold/uppercase/tracking).
                isNode ? NODE_TITLE_TYPOGRAPHY : "text-sm",
                !activePreset && "text-muted-foreground",
                !activePreset && !isNode && "tracking-wide",
              )}
              style={np ? { maxWidth: np.maxName } : undefined}
            >
              {triggerLabel}
            </span>
            {dirty && <span className={cn("font-bold text-primary-ink", !isNode && "text-sm")}>*</span>}
            <ChevronDown className={cn("shrink-0 opacity-60", !isNode && "ms-auto h-3.5 w-3.5")} size={np?.icon} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[40rem] p-0" onClick={(e) => e.stopPropagation()}>
          <div className="border-b border-gray-200 p-2 dark:border-[#2D2D2D]">
            <Input
              placeholder={t("preset.search")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8"
            />
          </div>
          <div className="max-h-72 overflow-y-auto p-1">
            {/* FAVORITES band — user-starred presets (factory or user), pinned to the top.
                Hidden while searching and when empty. */}
            {!searching && favoriteRows.length > 0 && (
              <>
                <div className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <Star className="h-3 w-3 shrink-0" /> {t("preset.favorites")}
                </div>
                {favoriteRows.map((p) => (
                  <PresetRow
                    key={`fav:${p.id}`}
                    preset={p}
                    active={p.id === activeId}
                    indented
                    onSelect={() => onSelect(p)}
                    isFavorite={favoriteSet.has(p.id)}
                    onToggleFavorite={() => toggleFavorite(p.id)}
                  />
                ))}
              </>
            )}

            {/* USER (custom) presets first — flat when searching, organized tree when browsing. */}
            {(searching ? userMatches.length > 0 : tree.length > 0) && (
              <>
                <GroupLabel>{t("preset.myPresets")}</GroupLabel>
                {searching
                  ? userMatches.map((p) => (
                      <PresetRow
                        key={p.id}
                        preset={p}
                        active={p.id === activeId}
                        onSelect={() => onSelect(p)}
                        onDelete={() => doDelete(p)}
                        isFavorite={favoriteSet.has(p.id)}
                        onToggleFavorite={() => toggleFavorite(p.id)}
                      />
                    ))
                  : tree.map((node) => {
                      if (node.kind === "preset") {
                        const mp = toMerged(node.preset)
                        return (
                          <PresetRow
                            key={mp.id}
                            preset={mp}
                            active={mp.id === activeId}
                            onSelect={() => onSelect(mp)}
                            onDelete={() => doDelete(mp)}
                            isFavorite={favoriteSet.has(mp.id)}
                            onToggleFavorite={() => toggleFavorite(mp.id)}
                          />
                        )
                      }
                      const g = node.group
                      const isFolder = g.kind === "folder"
                      const isCollapsed = isFolder && isFolderCollapsed(g.id, false)
                      const rows = node.presets.map((p) => {
                        const mp = toMerged(p)
                        return (
                          <PresetRow
                            key={mp.id}
                            preset={mp}
                            active={mp.id === activeId}
                            indented
                            onSelect={() => onSelect(mp)}
                            onDelete={() => doDelete(mp)}
                            isFavorite={favoriteSet.has(mp.id)}
                            onToggleFavorite={() => toggleFavorite(mp.id)}
                          />
                        )
                      })
                      return (
                        <div key={g.id}>
                          {isFolder ? (
                            <button
                              type="button"
                              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-start hover:bg-accent"
                              onClick={() => toggleCollapsed(g.id)}
                            >
                              {isCollapsed ? <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 opacity-70", isRtl && "rotate-180")} /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                              {isCollapsed ? <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" /> : <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                              <span className="truncate text-sm font-medium">{g.name}</span>
                              <span className="ms-auto text-[11px] text-muted-foreground">{node.presets.length}</span>
                            </button>
                          ) : (
                            <GroupLabel>{g.name}</GroupLabel>
                          )}
                          {!isCollapsed && rows}
                        </div>
                      )
                    })}
              </>
            )}

            {/* FACTORY presets second — organized into folders/sections. */}
            {(searching ? factoryMatches.length > 0 : factory.length > 0) && (
              <>
                <GroupLabel>{t("preset.factory")}</GroupLabel>
                {searching ? (
                  factoryMatches.map((p) => (
                    <PresetRow
                      key={p.id}
                      preset={p}
                      active={p.id === activeId}
                      onSelect={() => onSelect(p)}
                      isFavorite={favoriteSet.has(p.id)}
                      onToggleFavorite={() => toggleFavorite(p.id)}
                    />
                  ))
                ) : (
                  <>
                    {factoryGroups.map((g) => {
                      const isRoot = g.group === null
                      const folderKey = `factory:${g.key}`
                      const isFolder = !isRoot && g.groupKind === "folder"
                      const isCollapsed = isFolder && isFolderCollapsed(folderKey, true)
                      return (
                        <div key={folderKey}>
                          {/* Root (ungrouped) presets render directly under the Factory header. */}
                          {isRoot ? null : isFolder ? (
                            <button
                              type="button"
                              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-start hover:bg-accent"
                              onClick={() => toggleCollapsed(folderKey)}
                            >
                              {isCollapsed ? <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 opacity-70", isRtl && "rotate-180")} /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                              {isCollapsed ? <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" /> : <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-70" />}
                              <span className="truncate text-sm font-medium">{localizePresetGroup(g.group ?? "")}</span>
                              <span className="ms-auto text-[11px] text-muted-foreground">{g.presets.length}</span>
                            </button>
                          ) : (
                            <GroupLabel>{localizePresetGroup(g.group ?? "")}</GroupLabel>
                          )}
                          {!isCollapsed &&
                            g.presets.map((p) => (
                              <PresetRow
                                key={p.id}
                                preset={p}
                                active={p.id === activeId}
                                indented={!isRoot}
                                onSelect={() => onSelect(p)}
                                isFavorite={favoriteSet.has(p.id)}
                                onToggleFavorite={() => toggleFavorite(p.id)}
                              />
                            ))}
                        </div>
                      )
                    })}
                  </>
                )}
              </>
            )}

            {(searching ? userMatches.length === 0 && factoryMatches.length === 0 : tree.length === 0 && factory.length === 0) && (
              <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                {searching ? t("preset.noMatch") : t("preset.noneYet")}
              </div>
            )}
          </div>
          <div className="space-y-2 border-t border-gray-200 p-2 dark:border-[#2D2D2D]">
            {saving ? (
              <div className="flex gap-1">
                <Input
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- the field appears when the user presses Save as a new preset
                  autoFocus
                  placeholder={t("preset.namePlaceholder")}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void doSaveNew()
                  }}
                  className="h-8"
                />
                <Button size="sm" className="h-8" onClick={() => void doSaveNew()} disabled={!newName.trim() || create.isPending}>
                  {t("preset.save")}
                </Button>
              </div>
            ) : (
              <Button variant="outline" size="sm" className="h-8 w-full justify-start gap-2" onClick={() => setSaving(true)}>
                <Plus className="h-3.5 w-3.5" /> {t("preset.saveAsNew")}
              </Button>
            )}
            {canOverride && !saving && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 w-full justify-start gap-2"
                disabled={!dirty}
                onClick={() => {
                  setConfirm({ kind: "override" })
                  setOpenState(false)
                }}
              >
                <Check className="h-3.5 w-3.5" /> {t("preset.override", { name: activePreset?.name ?? "" })}
              </Button>
            )}
            <div className="flex gap-1">
              <Button variant="ghost" size="sm" className="h-8 flex-1 gap-2" onClick={() => fileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" /> {t("preset.import")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 flex-1 gap-2"
                onClick={doExport}
                disabled={userMerged.length === 0}
              >
                <Download className="h-3.5 w-3.5" /> {t("preset.export")}
              </Button>
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-full justify-start gap-2"
              onClick={() => {
                setConfirm({ kind: "reset" })
                setOpenState(false)
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" /> {t("preset.resetToDefault")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-full justify-start gap-2"
              onClick={() => {
                setManageOpen(true)
                setOpenState(false)
              }}
            >
              <Settings2 className="h-3.5 w-3.5" /> {t("preset.managePresets")}
            </Button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={onFile} />
          </div>
        </PopoverContent>
      </Popover>

      <NodePresetManageDialog
        nodeType={nodeType}
        open={manageOpen}
        onOpenChange={setManageOpen}
        activeId={activeId}
      />

      <AlertDialog open={confirm !== null} onOpenChange={(o) => { if (!o) setConfirm(null) }}>
        <AlertDialogContent>
          {confirm?.kind === "select" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("preset.applyTitle", { name: presetDisplayName(confirm.preset) })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("preset.applyDesc")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    const p = confirm.preset
                    setConfirm(null)
                    applyPreset(p)
                  }}
                >
                  {t("preset.apply")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirm?.kind === "override" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("preset.overwriteTitle", { name: activePreset?.name ?? "" })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("preset.overwriteDesc")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    setConfirm(null)
                    void doOverride()
                  }}
                >
                  {t("preset.overwrite")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : confirm?.kind === "reset" ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("preset.resetTitle")}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t("preset.resetDesc")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    setConfirm(null)
                    doReset()
                  }}
                >
                  {t("preset.reset")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
      {children}
    </div>
  )
}

function PresetRow({
  preset,
  active,
  indented,
  onSelect,
  onDelete,
  isFavorite,
  onToggleFavorite,
}: {
  preset: MergedPreset
  active: boolean
  indented?: boolean
  onSelect: () => void
  onDelete?: () => void
  isFavorite: boolean
  onToggleFavorite: () => void
}) {
  const t = useT()
  const localizeCopy = useLocalizePresetCopy()
  // Factory presets carry English copy in the catalog; user presets are the
  // user's own words and pass through untouched.
  const copy = preset.source === "factory"
    ? localizeCopy(preset.id, preset.name, preset.description)
    : { name: preset.name, description: preset.description }
  return (
    <div
      className={cn(
        "group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent",
        indented && "ms-3",
        active && "bg-accent/60",
      )}
    >
      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-start" onClick={onSelect}>
        <Check className={cn("h-3.5 w-3.5 shrink-0", active ? "opacity-100 text-primary-ink" : "opacity-0")} />
        <span className="min-w-0">
          <span className="block truncate text-sm">{copy.name}</span>
          {copy.description && (
            <span className="block truncate text-[11px] text-muted-foreground">{copy.description}</span>
          )}
        </span>
      </button>
      {/* Favorite toggle — visible on hover, always visible once favorited. Shown on every row
          (factory + user), so it must NOT be gated behind onDelete. */}
      <button
        type="button"
        aria-label={isFavorite ? t("preset.unfavorite") : t("preset.favorite")}
        className={cn(
          "shrink-0 text-muted-foreground hover:text-primary-ink",
          isFavorite ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        )}
        onClick={(e) => {
          e.stopPropagation()
          onToggleFavorite()
        }}
      >
        <Star className={cn("h-3.5 w-3.5", isFavorite && "fill-current text-primary-ink")} />
      </button>
      {onDelete && (
        <button
          type="button"
          aria-label={t("preset.deleteAria", { name: copy.name })}
          className="shrink-0 text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
          onClick={(e) => {
            e.stopPropagation()
            void onDelete()
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

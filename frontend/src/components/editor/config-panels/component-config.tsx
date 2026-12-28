"use client"

import { componentRunGraphOf } from "@/hooks/use-live-run-estimate"
import { componentRunPrice, sentSettings } from "@/lib/component-credits"
import { listingCeilingCredits } from "@/lib/listing-price"
import { videoSoundShown } from "@/lib/video-sound"
import { useCallback, useMemo, useEffect, useRef, useState } from "react"
import { Puzzle } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { AspectRatioSelector } from "./aspect-ratio-selector"
import { useEdges } from "@xyflow/react"
import { getPublishedApp } from "@/lib/api"
import { useT, type MessageKey } from "@/lib/i18n"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import type { ConfigProps } from "./types"
import type { ComponentNodeData, WorkflowEdge, WorkflowNode } from "@/types/nodes"
import { chosenComponentSettings, type ComponentHandle, type ComponentMetadata, type ExposedSetting } from "@nodaro/shared/apps"
import { ComponentQuickSetting, hasAppCard, settingsOfPublishedNodes } from "@/components/presentation/component-quick-settings"

/** A component port's media type in words; the type id itself is never shown. */
const HANDLE_TYPE_KEYS: Readonly<Record<ComponentHandle["type"], MessageKey>> = {
  image: "cfgext.cmpCfgTypeImage",
  video: "cfgext.cmpCfgTypeVideo",
  audio: "cfgext.cmpCfgTypeAudio",
  text: "cfgext.cmpCfgTypeText",
}

export function ComponentConfig({ data, onUpdate, nodeId }: ConfigProps<ComponentNodeData> & { nodeId?: string }) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const nodeData = data as ComponentNodeData
  // Metadata from an older published version may carry a type this map does
  // not know yet; it shows as sent rather than blank.
  const handleType = (type: string) => {
    const key = (HANDLE_TYPE_KEYS as Readonly<Record<string, MessageKey | undefined>>)[type]
    return key ? t(key) : type
  }
  const edges = useEdges()

  // The settings as they are now: a choice made while the published version loads is kept.
  const settingsNow = useRef(nodeData.exposedSettings)
  useEffect(() => { settingsNow.current = nodeData.exposedSettings }, [nodeData.exposedSettings])
  // Counts the prices asked for: the answer to one that a newer one replaced is dropped.
  const priceAsked = useRef(0)
  // A component inside a run estimate is priced at its most: a per-minute listing at
  // the longest recording (decided 2026-10-07). 0 for a component with no price per minute.
  const perMinuteMost = useRef(0)

  /** Stores what a run at `settings` is charged, the creator's fee in it as the listing holds it, unless a newer price was asked for since. */
  const storePriceAt = useCallback(async (asked: number, metadata: ComponentMetadata | undefined, settings: Record<string, unknown>) => {
    const priced = await componentRunPrice({
      appSlug: nodeData.appSlug,
      pinnedVersion: nodeData.pinnedVersion || undefined,
      exposedSettings: sentSettings(metadata, settings),
    })
    if (asked !== priceAsked.current || priced.estimatedCredits <= 0) return
    // The flag is always written (true or false), so a re-estimate that is fixed clears a stale `≈`.
    onUpdate({
      estimatedCredits: Math.max(priced.estimatedCredits, perMinuteMost.current),
      estimatedCreditsIsEstimate: priced.estimatedCreditsIsEstimate === true,
    })
  }, [nodeData.appSlug, nodeData.pinnedVersion, onUpdate])

  // Auto-refresh metadata + credits from the published version on first open. A setting nobody chose shows its
  // published value and is not stored: sent with the run, it would replace what the component's node holds.
  const [freshMeta, setFreshMeta] = useState<ComponentMetadata | null>(null)
  const [published, setPublished] = useState<{ readonly nodes: WorkflowNode[]; readonly edges: WorkflowEdge[] } | null>(null)
  const refreshed = useRef(false)
  useEffect(() => {
    if (refreshed.current || !nodeData.appSlug) return
    refreshed.current = true
    getPublishedApp(nodeData.appSlug, nodeData.pinnedVersion || undefined)
      .then(async (app) => {
        const nodes = (app.snapshotNodes ?? []) as WorkflowNode[]
        setPublished({ nodes, edges: (app.snapshotEdges ?? []) as WorkflowEdge[] })
        const stored = nodeData.componentMetadata as ComponentMetadata | undefined
        let served = (app.componentMetadata as ComponentMetadata | null | undefined) ?? stored
        let settings = settingsNow.current ?? {}
        const exposed = settingsOfPublishedNodes(served?.exposedSettings ?? [], nodes)
        if (served && (served !== stored || exposed !== served.exposedSettings)) {
          served = { ...served, exposedSettings: exposed }
          setFreshMeta(served) // immediate local update
          onUpdate({ componentMetadata: served }) // persist to store
          // A value nobody chose, by the settings stored until now, goes with them: under the fresh ones it would read as chosen.
          const kept = chosenComponentSettings(settings, stored?.exposedSettings ?? [])
          if (Object.keys(kept).length < Object.keys(settings).length) {
            settings = kept
            onUpdate({ exposedSettings: kept })
          }
        }
        const ceiling = app.estimatedCredits != null ? listingCeilingCredits(app.estimatedCredits, app.perMinuteCredits) : null
        if (ceiling == null) return
        if (app.perMinuteCredits) perMinuteMost.current = ceiling
        const publishedValues = new Map((served?.exposedSettings ?? []).map((s) => [`${s.nodeId}:${s.field}`, s.defaultValue]))
        const asPublished = Object.entries(settings).every(([key, value]) => JSON.stringify(value ?? "") === JSON.stringify(publishedValues.get(key) ?? ""))
        if (asPublished) {
          if (ceiling !== nodeData.estimatedCredits) onUpdate({ estimatedCredits: ceiling })
          return
        }
        // The listing is the price at the creator's settings. This node has its own, so it is priced at those.
        await storePriceAt(++priceAsked.current, served, settings)
      })
      .catch(() => {})
  }, [nodeData.appSlug, nodeData.pinnedVersion]) // eslint-disable-line react-hooks/exhaustive-deps

  const rawMeta = freshMeta ?? nodeData.componentMetadata ?? { inputs: [], outputs: [], exposedSettings: [] }

  // Deduplicate outputs by handle id and settings by nodeId:field to handle
  // any stale/duplicate metadata from previous publishes.
  const meta = useMemo(() => {
    const seenOutputs = new Set<string>()
    const outputs = (rawMeta.outputs ?? []).filter((h) => {
      if (seenOutputs.has(h.id)) return false
      seenOutputs.add(h.id)
      return true
    })
    const seenSettings = new Set<string>()
    const exposedSettings = (rawMeta.exposedSettings ?? []).filter((s) => {
      const key = `${s.nodeId}:${s.field}`
      if (seenSettings.has(key)) return false
      seenSettings.add(key)
      return true
    })
    return { ...rawMeta, outputs, exposedSettings }
  }, [rawMeta])

  // Determine which input handles have a wired connection
  const connectedInputIds = useMemo(() => {
    if (!nodeId) return new Set<string>()
    const set = new Set<string>()
    for (const e of edges) {
      if (e.target === nodeId && e.targetHandle?.startsWith("in_")) {
        set.add(e.targetHandle.replace(/^in_/, ""))
      }
    }
    return set
  }, [edges, nodeId])

  // The graph the component's run executes, as this workflow starts it: what a card's sizes follow.
  const runGraph = useMemo(
    () => (published && nodeId ? componentRunGraphOf(published, { id: nodeId, data: { ...nodeData, componentMetadata: meta } }, edges) : undefined),
    [published, nodeId, nodeData, meta, edges],
  )

  // Debounced credit re-estimation when settings change
  const creditTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reEstimateCredits = useCallback((newSettings: Record<string, unknown>) => {
    if (!nodeData.appSlug) return
    if (creditTimer.current) clearTimeout(creditTimer.current)
    const asked = ++priceAsked.current
    creditTimer.current = setTimeout(() => { storePriceAt(asked, meta, newSettings).catch(() => {}) }, 400)
  }, [nodeData.appSlug, meta, storePriceAt])

  const handleSettingChange = useCallback((setting: ExposedSetting, value: unknown) => {
    const key = `${setting.nodeId}:${setting.field}`
    const newSettings = { ...nodeData.exposedSettings, [key]: value }
    onUpdate({ exposedSettings: newSettings })
    reEstimateCredits(newSettings)
  }, [nodeData.exposedSettings, onUpdate, reEstimateCredits])

  const handleSettingsChange = useCallback((changes: Record<string, unknown>) => {
    const newSettings = { ...nodeData.exposedSettings, ...changes }
    onUpdate({ exposedSettings: newSettings })
    reEstimateCredits(newSettings)
  }, [nodeData.exposedSettings, onUpdate, reEstimateCredits])

  // Input handle values are stored in exposedSettings with the same "nodeId:fieldKey" format
  const handleInputChange = useCallback((handleId: string, fieldKey: string, value: string) => {
    const key = `${handleId}:${fieldKey}`
    onUpdate({
      exposedSettings: {
        ...nodeData.exposedSettings,
        [key]: value,
      },
    })
  }, [nodeData.exposedSettings, onUpdate])

  const getSettingValue = (setting: ExposedSetting): unknown => {
    const key = `${setting.nodeId}:${setting.field}`
    const val = nodeData.exposedSettings[key]
    return val !== undefined ? val : setting.defaultValue
  }

  /** The sound the component's node runs with, this workflow's choices on it: its value may be held under another name. */
  const soundOf = (setting: ExposedSetting, value: unknown): unknown => {
    const node = runGraph?.nodes.find((n) => n.id === setting.nodeId)
    return node ? videoSoundShown(node.type, node.data as Record<string, unknown>, value) : value
  }

  const getInputValue = (handleId: string, fieldKey: string): string => {
    const key = `${handleId}:${fieldKey}`
    const val = nodeData.exposedSettings[key]
    return typeof val === "string" ? val : ""
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Info card */}
      <div className="rounded-lg bg-gray-100 dark:bg-[#1a1a2e] border border-gray-200 dark:border-[#2D2D2D] p-3">
        <div className="flex items-center gap-2 mb-1">
          <Puzzle className="w-4 h-4 text-primary-ink" />
          <span className="text-sm font-medium truncate">{localizeNode(nodeData.label || "Component")}</span>
        </div>
        {nodeData.pinnedVersion > 0 && (
          <Badge variant="secondary" className="text-[11px] px-1.5 py-0 mt-1">
            v{nodeData.pinnedVersion}
          </Badge>
        )}
      </div>

      {/* Input handles — editable when not wired */}
      {meta.inputs.length > 0 && (
        <div className="flex flex-col gap-3">
          <Label className="text-xs font-medium">{t("preview.inputs")}</Label>
          {meta.inputs.map((h) => {
            const isConnected = connectedInputIds.has(h.id)
            return (
              <div key={h.id}>
                <div className="flex items-center justify-between mb-1">
                  <Label className="text-[11px] text-muted-foreground">
                    {h.name}
                    {h.required && <span className="text-red-400 ms-0.5">*</span>}
                  </Label>
                  <Badge variant="outline" className="text-[11px] px-1 py-0">{handleType(h.type)}</Badge>
                </div>
                {isConnected ? (
                  <div className="text-[11px] text-muted-foreground italic px-2 py-1.5 bg-muted/30 rounded-md">
                    {t("cfgext.cmpCfgConnectedUpstream")}
                  </div>
                ) : h.type === "text" ? (
                  <Textarea
                    className="text-xs min-h-[60px]"
                    placeholder={t("cfgext.cmpCfgEnterField", { field: h.name.toLowerCase() })}
                    value={getInputValue(h.id, h.fieldKey)}
                    onChange={(e) => handleInputChange(h.id, h.fieldKey, e.target.value)}
                  />
                ) : (
                  <div className="text-[11px] text-muted-foreground italic px-2 py-1.5 bg-muted/30 rounded-md">
                    {t("cfgext.cmpCfgConnectTypeFromUpstream", { type: handleType(h.type) })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Exposed settings */}
      {(meta.exposedSettings ?? []).length > 0 && (
        <div className="flex flex-col gap-3">
          <Label className="text-xs font-medium">{t("nav.settings")}</Label>
          {(meta.exposedSettings ?? []).map((setting) => {
            const key = `${setting.nodeId}:${setting.field}`
            const value = getSettingValue(setting)

            // One of the component node's quick settings: the app's card, following the component's chosen model.
            if (hasAppCard(setting)) {
              return (
                <ComponentQuickSetting
                  key={key}
                  setting={setting}
                  settings={meta.exposedSettings ?? []}
                  node={published?.nodes.find((n) => n.id === setting.nodeId)}
                  runGraph={runGraph}
                  values={nodeData.exposedSettings}
                  onChange={handleSettingsChange}
                />
              )
            }

            switch (setting.type) {
              case "aspect-ratio": {
                const opts = setting.options ?? (setting.allowedValues ?? []).map((v) => ({ value: String(v), label: String(v) }))
                return (
                  <div key={key}>
                    <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                    <AspectRatioSelector
                      options={opts}
                      value={String(value ?? "")}
                      onValueChange={(v) => handleSettingChange(setting, v)}
                      className="mt-1"
                    />
                  </div>
                )
              }
              case "select": {
                // Prefer options (value+label) over raw allowedValues
                const opts: Array<{ value: string; label: string }> = setting.options
                  ?? (setting.allowedValues ?? []).map((v) => ({ value: String(v), label: String(v) }))

                // Auto-detect aspect-ratio fields published with "select" type
                // (pre-fix metadata). Render as AspectRatioSelector instead.
                if (setting.field === "aspectRatio") {
                  return (
                    <div key={key}>
                      <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                      <AspectRatioSelector
                        options={opts}
                        value={String(value ?? "")}
                        onValueChange={(v) => handleSettingChange(setting, v)}
                        className="mt-1"
                      />
                    </div>
                  )
                }

                // Ensure the current value is in the options list (may be absent if
                // the option set changed after the component was published).
                const strVal = String(value ?? "")
                const hasCurrentValue = !strVal || opts.some((o) => o.value === strVal)
                const displayOpts = hasCurrentValue ? opts : [{ value: strVal, label: strVal }, ...opts]
                return (
                  <div key={key}>
                    <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                    <Select
                      value={strVal}
                      onValueChange={(v) => handleSettingChange(setting, v)}
                    >
                      <SelectTrigger className="mt-1 h-8 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {displayOpts.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )
              }
              case "toggle":
                return (
                  <div key={key} className="flex items-center justify-between">
                    <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                    <Switch
                      checked={!!(setting.field === "generateAudio" ? soundOf(setting, value) : value)}
                      onCheckedChange={(v) => handleSettingChange(setting, v)}
                    />
                  </div>
                )
              case "number":
                return (
                  <div key={key}>
                    <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                    <Input
                      type="number"
                      className="mt-1 h-8 text-xs"
                      value={value !== undefined && value !== null ? String(value) : ""}
                      onChange={(e) => handleSettingChange(setting, e.target.value === "" ? undefined : Number(e.target.value))}
                    />
                  </div>
                )
              case "text":
              default:
                return (
                  <div key={key}>
                    <Label className="text-[11px] text-muted-foreground">{setting.label}</Label>
                    <Input
                      className="mt-1 h-8 text-xs"
                      value={String(value ?? "")}
                      onChange={(e) => handleSettingChange(setting, e.target.value)}
                    />
                  </div>
                )
            }
          })}
        </div>
      )}

      {/* Outputs (read-only) */}
      {meta.outputs.length > 0 && (
        <div>
          <Label className="text-xs font-medium">{t("preview.outputs")}</Label>
          <div className="flex flex-col gap-1 mt-1">
            {meta.outputs.map((h) => (
              <div key={h.id} className="flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">{h.name}</span>
                <Badge variant="outline" className="text-[11px] px-1 py-0">{handleType(h.type)}</Badge>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

"use client"

import { createContext, useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { RunNodeButton } from "./run-node-button"
import { PromptEditButton } from "./prompt-edit-button"
import { QuickConfigSelect, getQuickConfigs, readQuickConfigValue } from "./node-quick-configs"
import { nodeHasPromptField } from "@/lib/prompt-fields"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useWiredSettings, wiredFieldSources } from "@/hooks/use-wired-settings"
import { SETTINGS_INPUT_HANDLE } from "@nodaro/shared/nodes"
import { useLocalizeNodeLabel } from "@/lib/i18n/labels"
import { useCatalogModelLabel } from "@/lib/catalog-model-text"
import { useT } from "@/lib/i18n"

/**
 * Supplies the strip's `handleOpenChange` to inline `children` (e.g. the Suno
 * Mix popover). A child that consumes this composes its open-state into the
 * SAME `openCount` the registry configs use — so `openCount` stays the single
 * writer of `setQuickStripPinned`. This removes the last-writer-wins race a
 * second strip child would otherwise create by writing the pin directly.
 * `null` (no provider) means "rendered standalone" — the child should fall back
 * to writing the pin itself.
 */
export const QuickStripOpenChangeContext = createContext<((open: boolean) => void) | null>(null)

interface NodeQuickStripProps {
  readonly nodeId: string
  readonly credits?: number
  /** `credits` is an estimate (a metered LLM call): the Run button shows `≈`. */
  readonly creditsEstimate?: boolean
  readonly disabled?: boolean
  readonly disabledReason?: string
  readonly isRunning: boolean
  /** Extra inline controls appended after the registry configs, before Run. */
  readonly children?: ReactNode
}

/**
 * Standard bottom config strip shared by AI nodes without a bespoke quick
 * toolbar. Enforces the canonical layout — **Prompt (left) → configs → Run
 * (right)**. The Prompt button self-hides for node types without a prompt
 * field; the configs come from {@link getQuickConfigs} (per-node-type registry).
 *
 * While a config dropdown is open, its Radix portal renders outside the node,
 * which would let the hover toolbar hide mid-pick — so we pin the node via
 * `setQuickStripPinned` (BaseNode keeps the toolbar visible while pinned).
 */
export function NodeQuickStrip({ nodeId, credits, creditsEstimate, isRunning, children, disabled, disabledReason }: NodeQuickStripProps) {
  const runSingleNode = useWorkflowStore((s) => s.runSingleNode)
  const setQuickStripPinned = useWorkflowStore((s) => s.setQuickStripPinned)
  const node = useWorkflowStore((s) => s.nodes.find((n) => n.id === nodeId))

  const data = (node?.data ?? {}) as Record<string, unknown>
  const configs = getQuickConfigs(node?.type)
  // A node with a Settings input: the controls show what the node runs with,
  // a field a wired node sets is fixed, and a Run the input refuses is disabled.
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const settings = useWiredSettings(nodeId, node?.type ?? "", data)
  const wiredFrom = wiredFieldSources(settings, localizeNode)
  // A model that comes through a Teleport pair, not on a wire drawn into
  // Settings: what the node holds is not fitted to it (`ownData`).
  const modelSource = settings.wired.find((w) => w.field === "provider")?.sourceId
  const modelTeleported = useWorkflowStore((s) => modelSource !== undefined
    && !s.edges.some((e) => e.target === nodeId && e.targetHandle === SETTINGS_INPUT_HANDLE && e.source === modelSource))
  const catalogLabel = useCatalogModelLabel()
  const refused = settings.problem
  const refusedReason = refused
    ? t("node.settingsProviderRefused", {
        model: catalogLabel(refused.value),
        source: localizeNode(settings.labels[refused.sourceId] ?? "provider"),
      })
    : undefined
  // Prompt button only for node types that actually have a prompt field (the
  // single source is NODE_PROMPT_FIELDS) — reference-sheet etc. have none.
  const hasPrompt = nodeHasPromptField(node?.type)

  // Keep the toolbar pinned while any dropdown is open. Count opens/closes;
  // defer the decrement a macrotask so moving between two dropdowns stays net
  // positive (mirrors the bespoke toolbars).
  const [openCount, setOpenCount] = useState(0)
  const pendingClose = useRef<number | null>(null)
  useEffect(() => {
    setQuickStripPinned(openCount > 0 ? nodeId : null)
  }, [openCount, nodeId, setQuickStripPinned])
  useEffect(
    () => () => {
      if (pendingClose.current !== null) clearTimeout(pendingClose.current)
      setQuickStripPinned(null)
    },
    [setQuickStripPinned],
  )
  const handleOpenChange = useCallback((open: boolean) => {
    if (open) {
      setOpenCount((c) => c + 1)
    } else {
      pendingClose.current = window.setTimeout(() => {
        pendingClose.current = null
        setOpenCount((c) => Math.max(0, c - 1))
      }, 0)
    }
  }, [])

  // Render only the strip CONTENTS — BaseNode frames every node's run strip in
  // the shared zoom-scaled pill ({@link NodeRunStripShell}), so the container,
  // scaling, and click-isolation live there (single source of truth).
  return (
    <>
      {hasPrompt && <PromptEditButton nodeId={nodeId} />}
      {configs.map((control) => (
        <QuickConfigSelect
          key={control.field}
          nodeId={nodeId}
          control={control}
          value={readQuickConfigValue(control, settings.data)}
          data={settings.data}
          disabled={isRunning}
          onOpenChange={handleOpenChange}
          wiredFrom={wiredFrom.get(control.field)}
          ownData={modelTeleported ? data : undefined}
        />
      ))}
      <QuickStripOpenChangeContext.Provider value={handleOpenChange}>{children}</QuickStripOpenChangeContext.Provider>
      <RunNodeButton
        nodeId={nodeId}
        credits={credits}
        creditsEstimate={creditsEstimate}
        disabled={disabled || !!refused}
        disabledReason={refusedReason ?? disabledReason}
        isRunning={isRunning}
        onRun={(nid) => runSingleNode?.(nid)}
      />
    </>
  )
}

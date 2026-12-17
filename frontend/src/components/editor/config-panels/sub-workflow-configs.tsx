"use client"

import { useCallback, useMemo, useState } from "react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Plus, Trash2, RefreshCw, AlertCircle, ExternalLink, Eye } from "lucide-react"
import { WorkflowViewerModal } from "@/components/editor/workflow-viewer-modal"
import { useT, tx } from "@/lib/i18n"
import { useLocalizeNodeLabel, useLocalizeOptionLabel } from "@/lib/i18n/labels"
import type { ConfigProps } from "./types"
import type {
  SubWorkflowInputData,
  SubWorkflowOutputData,
  SubWorkflowData,
  SubWorkflowPort,
} from "@/types/nodes"
import { useCallableWorkflows, useWorkflowInterface } from "@/hooks/queries/use-callable-workflows"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useNavigateWithGuard } from "@/hooks/use-navigate-with-guard"
import { discoverRoutes } from "@/lib/sub-workflow-utils"
import { isNodeOf } from "@/lib/workflow-node"
import { openSubWorkflow } from "@/lib/sub-workflow-navigation"
import { createChildSubWorkflow } from "@/lib/api"
import { DEFAULT_VIEW_MODE_ID, listSubWorkflowViewModes } from "@/components/nodes/sub-workflow-views/view-mode-registry"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

// ---------- Shared: Ports Editor ----------

function PortsEditor({
  ports,
  onChange,
}: {
  readonly ports: SubWorkflowPort[]
  readonly onChange: (ports: SubWorkflowPort[]) => void
}) {
  const t = useT()
  const addPort = useCallback(() => {
    const newPort: SubWorkflowPort = {
      id: crypto.randomUUID(),
      // tx(), not t(): this seeds persisted node data from a callback, so it
      // must read the live locale rather than close over a render-time value.
      name: tx("cfgext.subwfPortN", { n: ports.length + 1 }),
      mediaType: "any",
    }
    onChange([...ports, newPort])
  }, [ports, onChange])

  const removePort = useCallback((id: string) => {
    if (ports.length <= 1) return
    onChange(ports.filter((p) => p.id !== id))
  }, [ports, onChange])

  const updatePort = useCallback((id: string, field: keyof SubWorkflowPort, value: string) => {
    onChange(ports.map((p) => (p.id === id ? { ...p, [field]: value } : p)))
  }, [ports, onChange])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium">{t("cfgext.subwfPorts")}</Label>
        <Button variant="ghost" size="sm" onClick={addPort} className="h-6 px-2 text-xs">
          <Plus className="w-3 h-3 me-1" /> {t("cfgshared.add")}
        </Button>
      </div>
      {ports.map((port) => (
        <div key={port.id} className="flex items-center gap-2">
          <Input
            className="flex-1 h-8 text-xs"
            value={port.name}
            onChange={(e) => updatePort(port.id, "name", e.target.value)}
            placeholder={t("cfgext.subwfPortName")}
          />
          <Select
            value={port.mediaType}
            onValueChange={(v) => updatePort(port.id, "mediaType", v)}
          >
            <SelectTrigger className="w-24 h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="text">{t("out.text")}</SelectItem>
              <SelectItem value="image">{t("common.image")}</SelectItem>
              <SelectItem value="video">{t("common.video")}</SelectItem>
              <SelectItem value="audio">{t("usage.catAudio")}</SelectItem>
              <SelectItem value="any">{t("cfgext.subwfAny")}</SelectItem>
            </SelectContent>
          </Select>
          <Button aria-label={t("common.delete")}
            variant="ghost"
            size="sm"
            onClick={() => removePort(port.id)}
            disabled={ports.length <= 1}
            className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="w-3 h-3" />
          </Button>
        </div>
      ))}
    </div>
  )
}

// ---------- Sub-Workflow Input Config ----------

export function SubWorkflowInputConfig({ data, onUpdate }: ConfigProps<SubWorkflowInputData>) {
  const t = useT()
  const localizeNode = useLocalizeNodeLabel()
  const nodeData = data as SubWorkflowInputData

  // Auto-generate routeId if empty
  const routeId = nodeData.routeId || ""

  const handleLabelChange = useCallback((label: string) => {
    onUpdate({ label })
  }, [onUpdate])

  const handlePortsChange = useCallback((ports: SubWorkflowPort[]) => {
    // Ensure ports have stable IDs
    const withIds = ports.map((p) => ({
      ...p,
      id: p.id || crypto.randomUUID(),
    }))
    onUpdate({ ports: withIds })
  }, [onUpdate])

  const handleGenerateRouteId = useCallback(() => {
    onUpdate({ routeId: crypto.randomUUID() })
  }, [onUpdate])

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Label className="text-xs font-medium">{t("configPanel.label")}</Label>
        <Input
          className="mt-1 h-8 text-xs"
          value={nodeData.label}
          onChange={(e) => handleLabelChange(e.target.value)}
          placeholder={t("cfgext.subwfRouteLabel")}
        />
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.subwfLabelHint")}
        </p>
      </div>

      <div>
        <Label className="text-xs font-medium">{t("cfgext.subwfRouteId")}</Label>
        <div className="flex items-center gap-2 mt-1">
          <Input dir="ltr"
            className="flex-1 h-8 text-xs font-mono"
            value={routeId}
            readOnly
            placeholder={t("cfgext.subwfClickGenerate")}
          />
          {!routeId && (
            <Button variant="outline" size="sm" onClick={handleGenerateRouteId} className="h-8 text-xs">
              {t("vd.generate")}
            </Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground mt-1">
          {t("cfgext.subwfPairHint", { node: localizeNode("Sub-Workflow Output") })}
        </p>
      </div>

      <PortsEditor ports={nodeData.ports ?? []} onChange={handlePortsChange} />
    </div>
  )
}

// ---------- Sub-Workflow Output Config ----------

export function SubWorkflowOutputConfig({ data, onUpdate, nodes }: ConfigProps<SubWorkflowOutputData>) {
  const t = useT()
  const nodeData = data as SubWorkflowOutputData

  // Find all sub-workflow-input nodes in the current workflow that have a routeId
  const inputNodes = useMemo(() => {
    return nodes
      .flatMap((n) => (isNodeOf(n, "sub-workflow-input") ? [{ id: n.id, routeId: n.data.routeId, label: n.data.label }] : []))
      .filter((n) => !!n.routeId)
  }, [nodes])

  const handleRouteChange = useCallback((routeId: string) => {
    onUpdate({ routeId })
  }, [onUpdate])

  const handlePortsChange = useCallback((ports: SubWorkflowPort[]) => {
    const withIds = ports.map((p) => ({
      ...p,
      id: p.id || crypto.randomUUID(),
    }))
    // If visible output port was removed, reset to first port
    const visibleStillExists = withIds.some((p) => p.id === nodeData.visibleOutputPortId)
    const updates: Record<string, unknown> = { ports: withIds }
    if (!visibleStillExists && withIds.length > 0) {
      updates.visibleOutputPortId = withIds[0].id
    }
    onUpdate(updates)
  }, [onUpdate, nodeData.visibleOutputPortId])

  const handleVisibleOutputChange = useCallback((portId: string) => {
    onUpdate({ visibleOutputPortId: portId })
  }, [onUpdate])

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Label className="text-xs font-medium">{t("configPanel.label")}</Label>
        <Input
          className="mt-1 h-8 text-xs"
          value={nodeData.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
        />
      </div>

      <div>
        <Label className="text-xs font-medium">{t("cfgext.subwfPairedInputRoute")}</Label>
        <Select value={nodeData.routeId || ""} onValueChange={handleRouteChange}>
          <SelectTrigger className="mt-1 h-8 text-xs">
            <SelectValue placeholder={t("cfgext.subwfSelectInputNode")} />
          </SelectTrigger>
          <SelectContent>
            {inputNodes.map((input) => (
              <SelectItem key={input.routeId || input.id} value={input.routeId || input.id}>
                {input.label} {input.routeId ? `(${input.routeId.slice(0, 8)}...)` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <PortsEditor ports={nodeData.ports ?? []} onChange={handlePortsChange} />

      {(nodeData.ports ?? []).length > 0 && (
        <div>
          <Label className="text-xs font-medium">{t("cfgext.subwfVisibleOutput")}</Label>
          <p className="text-[11px] text-muted-foreground mb-1">
            {t("cfgext.subwfVisibleOutputHint")}
          </p>
          <div className="flex flex-col gap-1">
            {(nodeData.ports ?? []).map((port) => (
              <label key={port.id} className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="radio"
                  name="visibleOutput"
                  checked={nodeData.visibleOutputPortId === port.id}
                  onChange={() => handleVisibleOutputChange(port.id)}
                  className="accent-[#ff0073]"
                />
                {port.name}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ---------- Sub-Workflow Config (Caller Node) ----------

export function SubWorkflowConfig({ data, onUpdate }: ConfigProps<SubWorkflowData>) {
  const localizeOption = useLocalizeOptionLabel()
  const t = useT()
  const nodeData = data as SubWorkflowData
  const navigate = useNavigateWithGuard()
  const projectId = useWorkflowStore((s) => s.projectId)
  const workflowId = useWorkflowStore((s) => s.workflowId)
  const workflowName = useWorkflowStore((s) => s.workflowName)
  const localNodes = useWorkflowStore((s) => s.nodes)
  const [showAllProjects, setShowAllProjects] = useState(false)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [creating, setCreating] = useState(false)

  const { data: callableWorkflows, isLoading: isLoadingWorkflows } = useCallableWorkflows(
    showAllProjects ? undefined : (projectId ?? undefined),
  )

  // Merge current workflow from local store (may have unsaved sub-workflow-input/output nodes)
  const mergedWorkflows = useMemo(() => {
    const remote = callableWorkflows ?? []
    if (!workflowId) return remote

    // Discover routes from local (possibly unsaved) state
    const localRoutes = discoverRoutes(localNodes)
    if (localRoutes.length === 0) return remote

    const localEntry = {
      id: workflowId,
      name: workflowName || t("cfgext.subwfCurrentWorkflow"),
      projectId: projectId ?? "",
      projectName: "",
      routes: localRoutes.map((r) => ({
        routeId: r.routeId,
        inputLabel: r.inputData.label || t("cfgext.entUnnamed"),
        inputPorts: r.inputData.ports ?? [],
        outputPorts: r.outputData.ports ?? [],
        visibleOutputPortId: r.outputData.visibleOutputPortId ?? "",
      })),
    }

    // Replace the remote entry for the current workflow with the local one
    const filtered = remote.filter((w) => w.id !== workflowId)
    return [localEntry, ...filtered]
  }, [callableWorkflows, workflowId, workflowName, projectId, localNodes, t])

  const { data: workflowInterface, isLoading: isLoadingInterface, refetch: refetchInterface } = useWorkflowInterface(
    nodeData.referencedWorkflowId || undefined,
  )

  const handleWorkflowSelect = useCallback((selectedId: string) => {
    const workflow = mergedWorkflows.find((w) => w.id === selectedId)
    if (!workflow) return

    const updates: Record<string, unknown> = {
      referencedWorkflowId: selectedId,
      referencedWorkflowName: workflow.name,
      selectedRouteId: workflow.routes[0]?.routeId ?? "",
      routeSnapshot: workflow.routes[0] ?? null,
    }
    onUpdate(updates)
  }, [mergedWorkflows, onUpdate])

  const handleRouteSelect = useCallback((routeId: string) => {
    const route = workflowInterface?.routes.find((r) => r.routeId === routeId)
    if (!route) return
    onUpdate({
      selectedRouteId: routeId,
      routeSnapshot: route,
    })
  }, [workflowInterface, onUpdate])

  const handleRefreshInterface = useCallback(async () => {
    const { data: fresh } = await refetchInterface()
    const routes = fresh?.routes ?? workflowInterface?.routes ?? []
    const route = routes.find((r) => r.routeId === nodeData.selectedRouteId)
    if (route) {
      onUpdate({ routeSnapshot: route })
    }
  }, [refetchInterface, workflowInterface, nodeData.selectedRouteId, onUpdate])

  const snapshot = nodeData.routeSnapshot

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Label className="text-xs font-medium">{t("configPanel.label")}</Label>
        <Input
          className="mt-1 h-8 text-xs"
          value={nodeData.label}
          onChange={(e) => onUpdate({ label: e.target.value })}
        />
      </div>

      <div>
        <Label className="text-xs font-medium">{t("cfgext.subwfCreateNew")}</Label>
        <Button
          variant="default"
          size="sm"
          className="mt-1 w-full h-8 text-xs bg-cta hover:bg-cta-hover text-white disabled:opacity-50"
          disabled={!workflowId || creating}
          onClick={async () => {
            if (!workflowId || creating) return
            setCreating(true)
            try {
              const child = await createChildSubWorkflow(workflowId, { name: tx("cfgext.subwfNewName") })
              onUpdate({
                referencedWorkflowId: child.id,
                referencedWorkflowName: child.name,
                selectedRouteId: "",
                routeSnapshot: null,
              })
              openSubWorkflow({
                childWorkflowId: child.id,
                childWorkflowName: child.name,
                childProjectId: child.projectId,
                navigate,
              })
            } catch (err) {
              console.error("Failed to create sub-workflow:", err)
              toast.error(err instanceof Error ? err.message : tx("cfgext.subwfCreateFailed"), ...walletOfferToastArgs(err))
            } finally {
              setCreating(false)
            }
          }}
        >
          <Plus className="w-3.5 h-3.5 me-1.5" />
          {creating ? t("cfgext.subwfCreating") : t("cfgext.subwfCreateEmpty")}
        </Button>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {t("cfgext.subwfSeedsHint")}
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium">{t("apps.workflow")}</Label>
          <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={showAllProjects}
              onChange={(e) => setShowAllProjects(e.target.checked)}
              className="accent-[#ff0073]"
            />
            {t("cfgext.subwfAllProjects")}
          </label>
        </div>
        <Select
          value={nodeData.referencedWorkflowId || ""}
          onValueChange={handleWorkflowSelect}
        >
          <SelectTrigger className="mt-1 h-8 text-xs">
            <SelectValue placeholder={isLoadingWorkflows ? t("cfgext.subwfLoading") : t("cfgext.subwfSelectWorkflow")} />
          </SelectTrigger>
          <SelectContent>
            {mergedWorkflows.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}{w.id === workflowId ? `${t("common.fragmentGap")}${t("cfgext.subwfCurrent")}` : ""}{t("common.fragmentGap")}
                {w.routes.length === 1
                  ? t("cfgext.subwfRouteCountOne", { count: w.routes.length })
                  : t("cfgext.subwfRouteCount", { count: w.routes.length })}
              </SelectItem>
            ))}
            {!isLoadingWorkflows && mergedWorkflows.length === 0 && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                {t("cfgext.subwfNoCallable")}
              </div>
            )}
          </SelectContent>
        </Select>
      </div>

      {nodeData.referencedWorkflowId && workflowInterface && workflowInterface.routes.length > 1 && (
        <div>
          <Label className="text-xs font-medium">{t("cfgext.subwfRoute")}</Label>
          <Select value={nodeData.selectedRouteId || ""} onValueChange={handleRouteSelect}>
            <SelectTrigger className="mt-1 h-8 text-xs">
              <SelectValue placeholder={t("cfgext.subwfSelectRoute")} />
            </SelectTrigger>
            <SelectContent>
              {workflowInterface.routes.map((route) => (
                <SelectItem key={route.routeId} value={route.routeId}>
                  {route.inputLabel} {t("cfgext.subwfPortCounts", { inPorts: route.inputPorts.length, outPorts: route.outputPorts.length })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {snapshot && (
        <div className="rounded-lg bg-gray-100 dark:bg-[#1a1a2e] border border-gray-200 dark:border-[#2D2D2D] p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium">{t("cfgext.subwfInterface")}</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleRefreshInterface}
              disabled={isLoadingInterface}
              className="h-6 px-2 text-[11px]"
            >
              <RefreshCw className="w-3 h-3 me-1" /> {t("exec.refresh")}
            </Button>
          </div>
          <div className="flex flex-col gap-1">
            <div className="text-[11px] text-muted-foreground">
              <span className="font-medium">{t("cfgext.subwfInputs")}</span>{" "}
              {snapshot.inputPorts.map((p) => `${p.name} (${p.mediaType})`).join(", ")}
            </div>
            <div className="text-[11px] text-muted-foreground">
              <span className="font-medium">{t("cfgext.subwfOutputs")}</span>{" "}
              {snapshot.outputPorts.map((p) => `${p.name} (${p.mediaType})`).join(", ")}
            </div>
          </div>
        </div>
      )}

      {nodeData.referencedWorkflowId && nodeData.referencedWorkflowId !== workflowId && (
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            className="flex-1 h-8 text-xs"
            onClick={() => setViewerOpen(true)}
          >
            <Eye className="w-3 h-3 me-1.5" />
            {t("cfgext.subwfViewWorkflow")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="flex-1 h-8 text-xs"
            onClick={() => {
              const wf = mergedWorkflows.find((w) => w.id === nodeData.referencedWorkflowId)
              const pid = wf?.projectId || projectId
              if (pid && nodeData.referencedWorkflowId) {
                openSubWorkflow({
                  childWorkflowId: nodeData.referencedWorkflowId,
                  childWorkflowName: nodeData.referencedWorkflowName ?? wf?.name ?? tx("cfgext.subwfUntitledWorkflow"),
                  childProjectId: pid,
                  navigate,
                  extraQuery: "?focusType=sub-workflow-input",
                })
              }
            }}
          >
            <ExternalLink className="w-3 h-3 me-1.5" />
            {t("cfgext.subwfOpenWorkflow")}
          </Button>
        </div>
      )}

      {nodeData.referencedWorkflowId && !workflowInterface && !isLoadingInterface && (
        <div className="flex items-center gap-2 text-xs text-red-400">
          <AlertCircle className="w-3.5 h-3.5" />
          {t("cfgext.subwfNotFound")}
        </div>
      )}

      <div>
        <Label className="text-xs font-medium">{t("inputcfg.viewMode")}</Label>
        <Select
          value={nodeData.viewMode ?? DEFAULT_VIEW_MODE_ID}
          onValueChange={(v) => onUpdate({ viewMode: v })}
        >
          <SelectTrigger className="mt-1 h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {listSubWorkflowViewModes().map((mode) => (
              <SelectItem key={mode.id} value={mode.id}>{localizeOption(mode.label)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {t("cfgext.subwfViewModeHint")}
        </p>
      </div>

      {viewerOpen && nodeData.referencedWorkflowId && (
        <WorkflowViewerModal
          workflowId={nodeData.referencedWorkflowId}
          onClose={() => setViewerOpen(false)}
        />
      )}
    </div>
  )
}

import { useState, useEffect, useCallback, useMemo } from "react"
import { CreditCost } from "@/components/ui/credit-cost"
import { createPortal } from "react-dom"
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Controls,
  BackgroundVariant,
  type Node,
  type Edge,
} from "@xyflow/react"
import { X, Heart, Copy, Layers, Tag } from "lucide-react"
import { useNavigate } from "react-router-dom"
import { toast } from "sonner"
import Markdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { cn } from "@/lib/utils"
import { migrateListLoopNodes } from "@/lib/list-loop-migration"
import { migrateRetiredVideoProviders } from "@/lib/retired-video-provider-migration"
import { migrateRetiredImageNodes } from "@/lib/retired-image-node-migration"
import type { WorkflowNode, WorkflowEdge } from "@/types/nodes"
import { orderNodesParentFirst } from "@/components/editor/workflow-editor/group-coords"
import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  cloneTemplate,
  type TemplateBrowseCard,
} from "@/lib/api"
import { useTemplateDetail } from "@/hooks/queries/use-template-marketplace-queries"
import { nodeTypes } from "@/components/nodes"
import { COMPLEXITY_CONFIG, getNodeTypeLabel, formatCount } from "@/lib/template-utils"
import { OUTPUT_TYPE_COLORS, CATEGORY_COLORS, getCategoryLabelKey, outputTypeLabel } from "@/lib/app-categories"
import "@xyflow/react/dist/style.css"
import { useT } from "@/lib/i18n"
import { useProjectDisplayName } from "@/lib/project-display-name"
import { ZOOM_MIN, ZOOM_MAX } from "@/lib/zoom"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

interface TemplatePreviewModalProps {
  template: TemplateBrowseCard | null
  onClose: () => void
  isFavorited: boolean
  onToggleFavorite: (id: string) => void
  projects: Array<{ id: string; name: string }>
}

function TemplateFlowCanvas({
  nodes,
  edges,
}: {
  nodes: Node[]
  edges: Edge[]
}) {
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={false}
      edgesFocusable={false}
      fitView
      fitViewOptions={{ padding: 0.2 }}
      // Same range as the editor — React Flow's own 0.5–2 default made a large
      // template impossible to read up close or take in whole.
      minZoom={ZOOM_MIN}
      maxZoom={ZOOM_MAX}
      proOptions={{ hideAttribution: true }}
      className="canvas-ambient"
    >
      <Background variant={BackgroundVariant.Dots} gap={32} size={2} color="var(--canvas-dot)" className="!bg-transparent" />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}

export function TemplatePreviewModal({
  template,
  onClose,
  isFavorited,
  onToggleFavorite,
  projects,
}: TemplatePreviewModalProps) {
  const t = useT()
  const projectDisplayName = useProjectDisplayName()
  const navigate = useNavigate()
  const [selectedProjectId, setSelectedProjectId] = useState(projects[0]?.id ?? "")
  const [isCloning, setIsCloning] = useState(false)

  // Fetch full template detail (with snapshot data)
  const { data: fullTemplate, isLoading: isLoadingDetail } = useTemplateDetail(
    template?.slug ?? null,
  )

  // Reset selected project when projects change
  useEffect(() => {
    if (projects.length > 0 && !selectedProjectId) {
      setSelectedProjectId(projects[0].id)
    }
  }, [projects, selectedProjectId])

  // Escape key handler
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose()
    },
    [onClose],
  )

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown)
    return () => document.removeEventListener("keydown", handleKeyDown)
  }, [handleKeyDown])

  // Prepare snapshot nodes/edges. Migrate legacy `loop` ("Table") nodes to the
  // canonical `list` type FIRST (mirror the app-runner `migrateAppSnapshot`
  // path): the raw template JSON gets no editor heal, so an un-swept `loop`
  // node would hit `NODE_DEF_MAP["loop"]` (now undefined after the loop→list
  // unification) and break node-def lookups in the preview canvas. Then order
  // parent-first so a group saved after its children doesn't teleport.
  const { snapshotNodes, snapshotEdges } = useMemo(() => {
    const rawNodes = (fullTemplate?.snapshotNodes as WorkflowNode[] | undefined) ?? []
    const rawEdges = (fullTemplate?.snapshotEdges as WorkflowEdge[] | undefined) ?? []
    const migrated = migrateListLoopNodes(migrateRetiredVideoProviders(migrateRetiredImageNodes(rawNodes)), rawEdges)
    return {
      snapshotNodes: orderNodesParentFirst(migrated.nodes as unknown as Node[]),
      snapshotEdges: migrated.edges as unknown as Edge[],
    }
  }, [fullTemplate])

  const handleClone = useCallback(async () => {
    if (!template || !selectedProjectId) return
    setIsCloning(true)
    try {
      const result = await cloneTemplate(template.slug, selectedProjectId, template.name)
      toast.success(t("templates.cloneSuccess"))
      onClose()
      navigate(`/projects/${result.projectId}`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("templates.cloneFailed"), ...walletOfferToastArgs(err))
    } finally {
      setIsCloning(false)
    }
  }, [template, selectedProjectId, navigate, onClose, t])

  if (!template) return null

  const categoryLabelKey = getCategoryLabelKey(template.category)
  const categoryColor = CATEGORY_COLORS[template.category] ?? CATEGORY_COLORS.other
  const complexity =
    COMPLEXITY_CONFIG[template.complexity as keyof typeof COMPLEXITY_CONFIG]

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-[9999] bg-black/80 flex items-center justify-center"
      onClick={onClose}
    >
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- only stops a click inside the dialog from reaching the backdrop, which closes it; not a control */}
      <div
        role="dialog"
        aria-modal="true"
        className="relative flex w-[95vw] h-[90vh] bg-background rounded-xl border border-border overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          type="button"
          aria-label={t("templates.closePreview")}
          className="absolute top-3 end-3 z-20 p-1.5 rounded-full bg-background/80 backdrop-blur-sm border border-border hover:bg-accent transition-colors"
          onClick={onClose}
        >
          <X className="w-5 h-5 text-foreground" />
        </button>

        {/* Left: ReactFlow canvas (~60%) on the editor's own canvas ground
            (globals.css --canvas-bg), so the preview looks like the editor. */}
        <div className="flex-1 min-w-0 bg-[var(--canvas-bg)] relative">
          {isLoadingDetail ? (
            <div className="flex items-center justify-center h-full">
              <div className="w-8 h-8 border-2 border-muted-foreground/30 border-t-muted-foreground rounded-full animate-spin" />
            </div>
          ) : snapshotNodes.length > 0 ? (
            <ReactFlowProvider>
              <TemplateFlowCanvas nodes={snapshotNodes} edges={snapshotEdges} />
            </ReactFlowProvider>
          ) : (
            <div className="flex items-center justify-center h-full text-muted-foreground text-sm">
              {t("templates.noWorkflowPreview")}
            </div>
          )}
        </div>

        {/* Right: Info panel (~40%) */}
        <div className="w-[40%] min-w-[340px] max-w-[500px] flex flex-col border-s border-border bg-background">
          {/* Scrollable content */}
          <div className="flex-1 overflow-y-auto p-6 space-y-5">
            {/* Name */}
            <h2 className="text-xl font-bold text-foreground leading-tight">
              <span dir="auto">{template.name}</span>
            </h2>

            {/* Creator */}
            {template.creatorDisplayName && (
              <p className="text-xs text-muted-foreground -mt-3">
                {t("preview.by", { name: template.creatorDisplayName })}
              </p>
            )}

            {/* Category + output type badges */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={cn(
                  "text-xs px-2 py-0.5 rounded-full font-medium",
                  categoryColor,
                )}
              >
                {t(categoryLabelKey)}
              </span>
              {template.outputTypes.map((outType) => (
                <span
                  key={outType}
                  className={cn(
                    "text-xs px-2 py-0.5 rounded-full border font-medium capitalize",
                    OUTPUT_TYPE_COLORS[outType] ?? "bg-zinc-500/10 text-zinc-500 border-zinc-500/20",
                  )}
                >
                  {outputTypeLabel(outType, t)}
                </span>
              ))}
            </div>

            {/* Stats row */}
            <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
              {complexity && (
                <span
                  className={cn(
                    "px-2 py-0.5 rounded border text-xs font-medium",
                    complexity.color,
                  )}
                >
                  {complexity.label}
                </span>
              )}
              <span className="flex items-center gap-1">
                <Layers className="h-3.5 w-3.5" />
                {t("templates.nodes", { n: template.nodeCount })}
              </span>
              <CreditCost credits={template.estimatedCredits} approx={template.estimatedCreditsIsEstimate === true} perMinute={template.estimatedPerMinuteCredits} upTo={{ credits: template.maxEstimatedCredits, perMinute: template.maxEstimatedPerMinuteCredits }} icon="md" />
              <span className="flex items-center gap-1">
                <Copy className="h-3.5 w-3.5" />
                {formatCount(template.cloneCount)}
              </span>
              {template.favoriteCount > 0 && (
                <span className="flex items-center gap-1">
                  <Heart className="h-3.5 w-3.5" />
                  {formatCount(template.favoriteCount)}
                </span>
              )}
            </div>

            {/* Short description */}
            {template.description && (
              <p dir="auto" className="text-sm text-muted-foreground leading-relaxed">
                {template.description}
              </p>
            )}

            {/* Markdown description */}
            {fullTemplate?.markdownDescription && (
              <div className="border-t border-border pt-4">
                <div className="prose prose-sm dark:prose-invert max-w-none">
                  <Markdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      a: ({ href, children, ...props }) => (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary-ink hover:underline"
                          {...props}
                        >
                          {children}
                        </a>
                      ),
                      code: ({ children, className, ...props }) => {
                        const isInline = !className
                        return isInline ? (
                          <code
                            className="bg-muted px-1 py-0.5 rounded text-xs font-mono"
                            {...props}
                          >
                            {children}
                          </code>
                        ) : (
                          <code
                            className={cn(
                              "block bg-muted p-3 rounded-lg text-xs font-mono overflow-x-auto",
                              className,
                            )}
                            {...props}
                          >
                            {children}
                          </code>
                        )
                      },
                    }}
                  >
                    {fullTemplate.markdownDescription}
                  </Markdown>
                </div>
              </div>
            )}

            {/* Nodes Used */}
            {template.nodeTypesUsed.length > 0 && (
              <div className="border-t border-border pt-4">
                <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
                  {t("templates.nodesUsedHeading")}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {template.nodeTypesUsed.map((type) => (
                    <span
                      key={type}
                      className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground font-medium"
                    >
                      {getNodeTypeLabel(type)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Providers */}
            {template.providersUsed.length > 0 && (
              <div className="border-t border-border pt-4">
                <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
                  {t("templates.providersHeading")}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {template.providersUsed.map((provider) => (
                    <span
                      key={provider}
                      className="text-xs px-2 py-0.5 rounded-full bg-zinc-500/10 text-zinc-600 dark:text-zinc-400 border border-zinc-500/20 font-medium"
                    >
                      {provider}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Tags */}
            {template.tags.length > 0 && (
              <div className="border-t border-border pt-4">
                <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider mb-2">
                  {t("templates.tagsHeading")}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {template.tags.map((tag) => (
                    <span
                      key={tag}
                      className="text-xs px-2 py-0.5 rounded-full bg-[#ff0073]/10 text-primary-ink border border-[#ff0073]/20 font-medium"
                    >
                      <Tag className="inline h-3 w-3 me-0.5 -mt-px" />
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Bottom sticky bar */}
          <div className="border-t border-border p-4 flex items-center gap-3 bg-background">
            {/* Favorite toggle */}
            <Button aria-label={t("templates.favorite")} aria-pressed={isFavorited}
              variant="outline"
              size="icon"
              className="shrink-0"
              onClick={() => onToggleFavorite(template.id)}
            >
              <Heart
                className={cn(
                  "h-4 w-4 transition-colors",
                  isFavorited
                    ? "fill-[#ff0073] text-primary-ink"
                    : "text-muted-foreground",
                )}
              />
            </Button>

            {/* Project selector */}
            <Select value={selectedProjectId} onValueChange={setSelectedProjectId}>
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue placeholder={t("templates.selectProject")} />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {projectDisplayName(p)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Clone button */}
            <Button
              className="shrink-0 bg-cta hover:bg-cta-hover text-white"
              disabled={isCloning || !selectedProjectId}
              onClick={handleClone}
            >
              {isCloning ? (
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin me-2" />
              ) : (
                <Copy className="h-4 w-4 me-2" />
              )}
              {t("templates.cloneToProject")}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

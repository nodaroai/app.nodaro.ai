import { useProjectDisplayName } from "@/lib/project-display-name"
import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Search, Folder, GitBranch, X, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { useT } from "@/lib/i18n"
import { useClickOutside } from "@/hooks/use-click-outside"
import { createClient } from "@/lib/supabase"
import { queryKeys } from "@/lib/query-keys"
import { useWorkspaceScope } from "@/hooks/use-workspace-scope"
import {
  fetchListedAppSlugs,
  isAppSlugColumnMissing,
  projectVisibilityFilter,
  readShowClientAppsFlag,
  workflowVisibilityFilter,
} from "@/hooks/queries/use-client-apps-queries"

interface Project {
  id: string
  name: string
  description: string | null
  created_at: string
  is_default?: boolean
}

interface Workflow {
  id: string
  name: string
  project_id: string
  project_name?: string
  created_at: string
}

interface SearchModalProps {
  readonly open: boolean
  readonly onClose: () => void
}

export function SearchModal({ open, onClose }: SearchModalProps) {
  const t = useT()
  const projectDisplayName = useProjectDisplayName()
  const [query, setQuery] = useState("")
  const [debouncedQuery, setDebouncedQuery] = useState("")
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  // Debounce the search query
  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => {
      setDebouncedQuery(query)
    }, query ? 300 : 0)
    return () => clearTimeout(timer)
  }, [open, query])

  const queryClient = useQueryClient()

  // The key and the filter, from the same render. Read separately they can
  // disagree across a switch, and this search is where that showed: keyed by
  // the text alone, the same word in a second class returned the first one.
  const { workspaceId, ready } = useWorkspaceScope()

  const { data: searchResults, isLoading: loading } = useQuery({
    queryKey: queryKeys.search.results(debouncedQuery, workspaceId),
    queryFn: async () => {
      const supabase = createClient()

      // Same visibility rule as the dashboard lists: native OR a listed client
      // app, unless an admin has revealed client-app rows. This matters MOST for
      // the empty query — ⌘K with no text returns the 10 most-recently-updated
      // of each, where unfiltered voice-changer-pro rows rode to the top.
      const showAll = readShowClientAppsFlag()
      const listed = showAll ? [] : await fetchListedAppSlugs(queryClient)

      // Fetch projects. projects.app_slug is new (migration 256); tolerate a DB
      // that hasn't applied it yet by retrying unfiltered (mirrors useProjects).
      // Both halves, for the reason in use-workspace-scope: without them a
      // search mixes class results into personal ones with nothing on the row
      // to tell them apart.
      const buildProjects = (applyFilter: boolean) => {
        let q = supabase
          .from("projects")
          .select("id, name, description, created_at, is_default")
          .order("updated_at", { ascending: false })
          .limit(10)
        if (debouncedQuery) q = q.ilike("name", `%${debouncedQuery}%`)
        if (applyFilter) q = q.or(projectVisibilityFilter(listed))
        q = workspaceId ? q.eq("workspace_id", workspaceId) : q.is("workspace_id", null)
        return q
      }
      let projectsRes = await buildProjects(!showAll)
      if (projectsRes.error && isAppSlugColumnMissing(projectsRes.error)) {
        projectsRes = await buildProjects(false)
      }
      const projectsData = projectsRes.data

      // Fetch workflows with project names. workflows.app_slug predates this work
      // (migration 253), so no pre-migration fallback is needed here.
      let workflowsQuery = supabase
        .from("workflows")
        .select("id, name, project_id, created_at, projects(name)")
        .order("updated_at", { ascending: false })
        .limit(10)
      if (debouncedQuery) {
        workflowsQuery = workflowsQuery.ilike("name", `%${debouncedQuery}%`)
      }
      if (!showAll) {
        workflowsQuery = workflowsQuery.or(workflowVisibilityFilter(listed))
      }
      workflowsQuery = workspaceId
        ? workflowsQuery.eq("workspace_id", workspaceId)
        : workflowsQuery.is("workspace_id", null)
      const { data: workflowsData } = await workflowsQuery

      return {
        // `is_default` (migration 119) is not in the generated DB types yet — same
        // untyped read the projects store does via `select("*")`.
        projects: ((projectsData || []) as unknown) as Project[],
        workflows: (workflowsData || []).map((w) => ({
          ...w,
          project_name: w.projects?.name,
        })) as Workflow[],
      }
    },
    // `ready` as well as `open`: before the selection is confirmed the
    // scope is not known, and answering "personal" in the meantime shows
    // private work to someone who is standing in a class.
    enabled: open && ready,
    staleTime: 10_000,
  })

  const projects = searchResults?.projects ?? []
  const workflows = searchResults?.workflows ?? []

  // Focus input and reset state when modal opens
  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus()
      setQuery("")
      setDebouncedQuery("")
      setSelectedIndex(0)
    }
  }, [open])

  // Handle click outside
  useClickOutside(containerRef, onClose, open)

  // Calculate all results for keyboard navigation
  const allResults = useMemo(() => [
    ...projects.map((p) => ({ type: "project" as const, item: p })),
    ...workflows.map((w) => ({ type: "workflow" as const, item: w })),
  ], [projects, workflows])

  // Handle keyboard navigation
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose()
        return
      }

      if (e.key === "ArrowDown") {
        e.preventDefault()
        setSelectedIndex((prev) => Math.min(prev + 1, allResults.length - 1))
        return
      }

      if (e.key === "ArrowUp") {
        e.preventDefault()
        setSelectedIndex((prev) => Math.max(prev - 1, 0))
        return
      }

      if (e.key === "Enter" && allResults[selectedIndex]) {
        e.preventDefault()
        const result = allResults[selectedIndex]
        if (result.type === "project") {
          window.open(`/projects/${result.item.id}`, "_blank")
        } else {
          window.open(
            `/projects/${result.item.project_id}/workflows/${result.item.id}`,
            "_blank"
          )
        }
        onClose()
      }
    },
    [allResults, selectedIndex, onClose]
  )

  const handleResultClick = (type: "project" | "workflow", item: Project | Workflow) => {
    if (type === "project") {
      window.open(`/projects/${item.id}`, "_blank")
    } else {
      const workflow = item as Workflow
      window.open(
        `/projects/${workflow.project_id}/workflows/${workflow.id}`,
        "_blank"
      )
    }
    onClose()
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" />

      {/* Modal */}
      {/* Catches the arrow, Enter and Escape keys its field and results send. */}
      <div
        ref={containerRef}
        role="presentation"
        className={cn(
          "relative w-full max-w-xl",
          "bg-white dark:bg-[#1E1E1E]",
          "border border-[#E2E8F0] dark:border-[#2D2D2D]",
          "rounded-xl shadow-2xl",
          "overflow-hidden",
          "animate-in fade-in-0 zoom-in-95 duration-150"
        )}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[#E2E8F0] dark:border-[#2D2D2D]">
          <Search className="w-5 h-5 text-[#94A3B8]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            aria-label={t("addnode.searchProjectsAria")}
            placeholder={t("addnode.searchProjectsPlaceholder")}
            className={cn(
              "flex-1 bg-transparent border-none outline-none",
              "text-[#1E293B] dark:text-white",
              "placeholder:text-[#94A3B8]",
              "text-base"
            )}
          />
          <button aria-label={t("common.close")}
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[#F1F5F9] dark:hover:bg-[#2D2D2D] transition-colors"
          >
            <X className="w-4 h-4 text-[#64748B]" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[400px] overflow-y-auto">
          {loading ? (
            <div className="px-4 py-8 text-center text-[#94A3B8]">
              {t("addnode.searching")}
            </div>
          ) : allResults.length === 0 ? (
            <div className="px-4 py-8 text-center text-[#94A3B8]">
              {query ? t("addnode.noResultsFound") : t("addnode.startTyping")}
            </div>
          ) : (
            <>
              {/* Projects Section */}
              {projects.length > 0 && (
                <div className="py-2">
                  <div className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    {t("nav.projects")}
                  </div>
                  {projects.map((project, idx) => {
                    const globalIndex = idx
                    return (
                      <button
                        key={project.id}
                        type="button"
                        onClick={() => handleResultClick("project", project)}
                        className={cn(
                          "w-full flex items-center gap-3 px-4 py-2.5 text-start",
                          "transition-colors",
                          globalIndex === selectedIndex
                            ? "bg-[#F1F5F9] dark:bg-[#2D2D2D]"
                            : "hover:bg-[#F8FAFC] dark:hover:bg-[#252525]"
                        )}
                      >
                        <Folder className="w-4 h-4 text-[#3B82F6]" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-[#1E293B] dark:text-white truncate">
                            {projectDisplayName({ name: project.name, isDefault: project.is_default })}
                          </div>
                          {project.description && (
                            <div className="text-xs text-[#94A3B8] truncate">
                              {project.description}
                            </div>
                          )}
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-[#94A3B8] opacity-0 group-hover:opacity-100" />
                      </button>
                    )
                  })}
                </div>
              )}

              {/* Workflows Section */}
              {workflows.length > 0 && (
                <div className="py-2 border-t border-[#E2E8F0] dark:border-[#2D2D2D]">
                  <div className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    {t("dash.workflows")}
                  </div>
                  {workflows.map((workflow, idx) => {
                    const globalIndex = projects.length + idx
                    return (
                      <button
                        key={workflow.id}
                        type="button"
                        onClick={() => handleResultClick("workflow", workflow)}
                        className={cn(
                          "w-full flex items-center gap-3 px-4 py-2.5 text-start",
                          "transition-colors",
                          globalIndex === selectedIndex
                            ? "bg-[#F1F5F9] dark:bg-[#2D2D2D]"
                            : "hover:bg-[#F8FAFC] dark:hover:bg-[#252525]"
                        )}
                      >
                        <GitBranch className="w-4 h-4 text-primary-ink" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium text-[#1E293B] dark:text-white truncate">
                            {workflow.name}
                          </div>
                          {workflow.project_name && (
                            <div className="text-xs text-[#94A3B8] truncate">
                              {t("addnode.inProject", { name: workflow.project_name })}
                            </div>
                          )}
                        </div>
                        <ExternalLink className="w-3.5 h-3.5 text-[#94A3B8] opacity-0 group-hover:opacity-100" />
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between px-4 py-2 border-t border-[#E2E8F0] dark:border-[#2D2D2D] bg-[#F8FAFC] dark:bg-[#1A1A1A]">
          <div className="flex items-center gap-4 text-[11px] text-[#94A3B8]">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-white dark:bg-[#252525] rounded border border-[#E2E8F0] dark:border-[#3D3D3D] font-mono">
                ↑↓
              </kbd>
              {t("addnode.navigate")}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-white dark:bg-[#252525] rounded border border-[#E2E8F0] dark:border-[#3D3D3D] font-mono">
                Enter
              </kbd>
              {t("addnode.openInNewTab")}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 bg-white dark:bg-[#252525] rounded border border-[#E2E8F0] dark:border-[#3D3D3D] font-mono">
                Esc
              </kbd>
              {t("addnode.close")}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

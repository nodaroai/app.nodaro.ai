import { useState } from "react"
import { useT } from "@/lib/i18n"
import { useProjectDisplayName, useProjectDisplayDescription } from "@/lib/project-display-name"
import { Link } from "react-router-dom"
import { MoreHorizontal, Trash2, Pencil, FolderOpen, Star } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Project } from "@/hooks/queries/use-projects-queries"
import { Badge } from "@/components/ui/badge"
import { formatDate } from "@/lib/i18n/format"

interface ProjectCardProps {
  readonly project: Project
  readonly onDelete: (id: string) => void
  readonly onRename: (id: string, newName: string) => Promise<void>
  readonly isOwn?: boolean
  readonly showOwner?: boolean
  readonly viewMode?: "grid" | "list"
  readonly readOnly?: boolean
}

export function ProjectCard({ project, onDelete, onRename, isOwn, showOwner, viewMode = "grid", readOnly }: ProjectCardProps) {
  const t = useT()
  const projectDisplayName = useProjectDisplayName()
  const displayName = projectDisplayName(project)
  const displayDescription = useProjectDisplayDescription()(project)
  const [renameOpen, setRenameOpen] = useState(false)
  const [newName, setNewName] = useState(project.name)
  const [renaming, setRenaming] = useState(false)

  const handleRename = async () => {
    if (!newName.trim() || newName === project.name) {
      setRenameOpen(false)
      return
    }
    setRenaming(true)
    try {
      await onRename(project.id, newName.trim())
      setRenameOpen(false)
    } finally {
      setRenaming(false)
    }
  }

  const menuDropdown = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={viewMode === "list"
            ? "h-7 w-7 p-0 hover:bg-muted"
            : "h-7 w-7 p-0 bg-background/80 hover:bg-background shadow-sm"}
          onClick={(e) => e.preventDefault()}
          aria-label={t("project.optionsFor", { name: displayName })}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onClick={(e) => {
            e.preventDefault()
            setNewName(project.name)
            setRenameOpen(true)
          }}
        >
          <Pencil className="h-3.5 w-3.5 me-2" />
          {t("project.rename")}
        </DropdownMenuItem>
        {!project.isDefault && (
          <DropdownMenuItem
            className="text-destructive"
            onClick={(e) => {
              e.preventDefault()
              onDelete(project.id)
            }}
          >
            <Trash2 className="h-3.5 w-3.5 me-2" />
            {t("common.delete")}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  return (
    <>
      {viewMode === "list" ? (
        <Link
          to={`/projects/${project.id}`}
          className="group flex items-center gap-3 py-2 px-3 rounded-lg hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50 transition-colors"
        >
          <div className="w-16 h-16 rounded-lg flex items-center justify-center flex-shrink-0 bg-zinc-100 dark:bg-zinc-800">
            <FolderOpen className="h-8 w-8 text-zinc-400 dark:text-zinc-500" />
          </div>
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            {project.isDefault && (
              <span
                title={t("project.autoCreated")}
                className="flex-shrink-0"
              >
                <Star
                  className="h-3.5 w-3.5 text-primary-ink fill-[#ff0073]"
                  aria-label={t("project.defaultWorkspace")}
                />
              </span>
            )}
            <h2 className="font-medium text-sm truncate">{displayName}</h2>
            {readOnly && (
              <Badge variant="outline" className="text-[11px] px-1.5 py-0 h-4 border-[#ff0073]/40 text-primary-ink flex-shrink-0">
                {t("project.studioBadge")}
              </Badge>
            )}
          </div>
          {showOwner && isOwn && (
            <Badge variant="outline" className="text-[11px] px-1.5 py-0 h-4 border-[#ff0073]/40 text-primary-ink flex-shrink-0">
              {t("dash.mine")}
            </Badge>
          )}
          <p className="text-[11px] text-muted-foreground w-32 text-end hidden sm:block flex-shrink-0">
            {formatDate(project.updatedAt)}
          </p>
          <p className="text-[11px] text-muted-foreground w-32 text-end hidden md:block flex-shrink-0">
            {formatDate(project.createdAt)}
          </p>
          <div role="presentation" className="flex-shrink-0" onClick={(e) => e.preventDefault()}>
            {!readOnly && menuDropdown}
          </div>
        </Link>
      ) : (
        <Link
          to={`/projects/${project.id}`}
          className="group block"
        >
          {/* Thumbnail */}
          <div className="relative h-28 rounded-lg overflow-hidden bg-zinc-100 group-hover:bg-zinc-200 dark:bg-zinc-800 dark:group-hover:bg-zinc-700 flex items-center justify-center transition-all duration-200">
            <FolderOpen className="h-12 w-12 text-zinc-500 dark:text-zinc-600" />

            {/* Three-dot menu — top-right, visible on hover */}
            <div className="absolute top-2 end-2 opacity-0 group-hover:opacity-100 transition-opacity">
              {!readOnly && menuDropdown}
            </div>
          </div>

          {/* Metadata — below thumbnail, no bg/border */}
          <div className="pt-2 pb-1 px-0.5">
            <div className="flex items-center gap-1.5">
              {project.isDefault && (
                <span
                  title={t("project.autoCreated")}
                  className="flex-shrink-0"
                >
                  <Star
                    className="h-3.5 w-3.5 text-primary-ink fill-[#ff0073]"
                    aria-label={t("project.defaultWorkspace")}
                  />
                </span>
              )}
              <h2 className="font-medium text-sm truncate">{displayName}</h2>
              {readOnly && (
                <Badge variant="outline" className="text-[11px] px-1.5 py-0 h-4 border-[#ff0073]/40 text-primary-ink flex-shrink-0">
                  {t("project.studioBadge")}
                </Badge>
              )}
              {showOwner && isOwn && (
                <Badge variant="outline" className="text-[11px] px-1.5 py-0 h-4 border-[#ff0073]/40 text-primary-ink flex-shrink-0">
                  {t("dash.mine")}
                </Badge>
              )}
            </div>
            {showOwner && project.ownerEmail && (
              <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                {project.ownerEmail}
              </p>
            )}
            {displayDescription && (
              <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                {displayDescription}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground mt-1">
              {formatDate(project.updatedAt)}
            </p>
          </div>
        </Link>
      )}

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t("project.renameTitle")}</DialogTitle>
            <DialogDescription>
              {t("project.renameDesc")}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label htmlFor="project-name" className="sr-only">
              {t("project.namePlaceholder")}
            </Label>
            <Input
              id="project-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={t("project.namePlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !renaming) {
                  handleRename()
                }
              }}
              // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog the user opened to rename the project
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)} disabled={renaming}>
              {t("common.cancel")}
            </Button>
            <Button onClick={handleRename} disabled={renaming || !newName.trim()}>
              {renaming ? t("project.renaming") : t("project.rename")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

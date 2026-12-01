"use client"

import { useState } from "react"
import { Pencil, Paintbrush, type LucideIcon } from "lucide-react"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { useT } from "@/lib/i18n"
import { getPromptFields, nodeHasPromptField } from "@/lib/prompt-fields"
import { AiAvatarScriptModal } from "@/components/nodes/ai-avatar-script-modal"
import { isNodeOf } from "@/lib/workflow-node"
import { SHORTCUTS, formatBinding, isMacPlatform } from "@/lib/shortcuts"

/**
 * Map a node's string icon kind (from the pure-data `prompt-fields` registry)
 * to a concrete lucide component. Lives here, the only place icons render, so
 * `prompt-fields.ts` stays icon-library-free (importable into the app bundle
 * and tests without dragging in lucide). Image-edit nodes get a paintbrush;
 * everything else defaults to a pencil.
 */
export function getPromptIcon(nodeType: string | undefined): LucideIcon {
  return getPromptFields(nodeType)?.icon === "paintbrush" ? Paintbrush : Pencil
}

interface PromptEditButtonProps {
  readonly nodeId: string
  /** Icon-only rendering for the compact toolbar pill row. */
  readonly compact?: boolean
}

/**
 * Left-most button of a node's bottom config strip (the goal layout: Prompt →
 * configs → Run). Always rendered on a strip so every AI node has it:
 *  - nodes WITH a prompt field → opens the quick-edit Prompt modal;
 *  - `ai-avatar` in text mode → opens the focused AiAvatarScriptModal
 *    (verbatim script field — NOT the TipTap PromptEditor with @-mentions);
 *  - transform/utility nodes with NO text input → opens the node's full
 *    settings, so the button stays functional and the left slot is consistent.
 */
export function PromptEditButton({ nodeId, compact }: PromptEditButtonProps) {
  const t = useT()
  const nodeType = useWorkflowStore((s) => s.nodes.find((n) => n.id === nodeId)?.type)
  const speechMode = useWorkflowStore((s) => {
    const node = s.nodes.find((n) => n.id === nodeId)
    return isNodeOf(node, "ai-avatar") ? node.data.speechMode : undefined
  })
  const openPromptEditor = useWorkflowStore((s) => s.openPromptEditor)
  const hasPrompt = nodeHasPromptField(nodeType)
  const Icon = getPromptIcon(nodeType)
  const isMac = isMacPlatform()
  const sc = formatBinding(SHORTCUTS.promptEditor.bindings[0], isMac)

  // FIX 3 — focused script modal for ai-avatar (text mode only).
  const [scriptModalOpen, setScriptModalOpen] = useState(false)
  const isAiAvatarText = nodeType === "ai-avatar" && (speechMode ?? "text") === "text"

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation()
    if (isAiAvatarText) {
      setScriptModalOpen(true)
    } else if (hasPrompt) {
      openPromptEditor(nodeId)
    }
  }

  return (
    <>
      <button
        type="button"
        title={isAiAvatarText ? t("node.editScriptShortcut", { sc }) : t("node.editPromptShortcut", { sc })}
        aria-label={isAiAvatarText ? t("node.editScript") : t("node.editPrompt")}
        onClick={handleClick}
        className="flex items-center gap-1 h-6 px-1.5 rounded-md text-[11px] font-medium whitespace-nowrap text-primary-ink hover:bg-primary/10"
      >
        <Icon className="w-3 h-3" />
        {!compact && <span>{isAiAvatarText ? t("node.script") : t("node.prompt")}</span>}
      </button>

      {/* Focused script editor — mounted for ai-avatar nodes while open
          (keep mounted even if speechMode is toggled mid-edit so the draft
          is not silently discarded; the modal closes via its own controls) */}
      {(isAiAvatarText || scriptModalOpen) && (
        <AiAvatarScriptModal
          key={scriptModalOpen ? "open" : "closed"}
          nodeId={nodeId}
          open={scriptModalOpen}
          onClose={() => setScriptModalOpen(false)}
        />
      )}
    </>
  )
}

/**
 * Renders the body of each auto-gen block from parsed NODE_DEFINITIONS +
 * *Data interface shapes + MCP tool schemas. Pure functions; marker
 * substitution is handled by marker-blocks.ts.
 */
import type {
  NodeDef,
  InterfaceShape,
} from "./parse-node-definitions.js"
import type { CapturedSchema } from "./capture-mcp-schemas.js"
import { renderCreditCostLine } from "./credit-line.js"
import {
  PROVIDER_PROMPT_DOCTRINES,
  IMAGE_REFERENCE_PROMPT_DOCTRINE,
} from "@nodaro/prompts/doctrine"
import {
  getPickerCatalog,
} from "@nodaro/prompts/picker-catalogs"
import { MODEL_CATALOG } from "@nodaro/shared/model-catalog"

/** Node types whose skill doc carries the per-provider prompting doctrine. */
export const PROVIDER_PROMPTING_NODE_TYPES = new Set([
  "generate-video",
  "text-to-video",
  "image-to-video",
])

/** Node types whose skill doc carries the image reference-token doctrine. */
export const IMAGE_PROMPTING_NODE_TYPES = new Set(["generate-image"])

/**
 * The doctrines the node skills carry: one per model family the docs show. A
 * doctrine whose every model the catalog hides from the docs (`docsHidden`: its
 * provider cannot serve it now) is left out with them, and comes back with them.
 */
export function shownProviderPromptDoctrines(): typeof PROVIDER_PROMPT_DOCTRINES {
  return PROVIDER_PROMPT_DOCTRINES.filter((d) => d.providers.some((id) => !MODEL_CATALOG[id]?.docsHidden))
}

export function renderProviderPromptingBlock(): string {
  const doctrines = shownProviderPromptDoctrines()
  if (doctrines.length === 0) return ""
  const sections = doctrines.map(
    (d) => `### ${d.heading}\n\n${d.doctrine}`,
  ).join("\n\n")
  return [
    "## Provider prompting doctrine",
    "",
    "Model-family-specific prompting rules. Apply the section matching the node's `provider`.",
    "",
    sections,
    "",
    "_Generated from `PROVIDER_PROMPT_DOCTRINES` in `@nodaro/prompts` — edit there, then `npm run gen:skills`._",
  ].join("\n")
}

export function renderImageReferencePromptingBlock(): string {
  return [
    `## ${IMAGE_REFERENCE_PROMPT_DOCTRINE.heading}`,
    "",
    IMAGE_REFERENCE_PROMPT_DOCTRINE.doctrine,
    "",
    "_Generated from `IMAGE_REFERENCE_PROMPT_DOCTRINE` in `@nodaro/prompts` — edit there, then `npm run gen:skills`._",
  ].join("\n")
}

export function renderNodeDataShapeBlock(
  def: NodeDef,
  shape: InterfaceShape | undefined,
): string {
  const lines: string[] = []
  lines.push(`**Type:** \`${def.type}\``)
  lines.push(`**Category:** ${def.category}`)
  lines.push(renderCreditCostLine(def.type))
  lines.push(
    `**Inputs (target handles):** ${
      def.inputs.length
        ? def.inputs.map((h) => `\`${h}\``).join(", ")
        : "(none)"
    }`,
  )
  lines.push(
    `**Outputs (source handles):** ${
      def.outputs.length
        ? def.outputs.map((h) => `\`${h}\``).join(", ")
        : "(none)"
    }`,
  )
  lines.push("")

  if (shape) {
    const required = shape.fields.filter((f) => !f.optional)
    const optional = shape.fields.filter((f) => f.optional)
    if (required.length) {
      lines.push("**Required data fields:**")
      for (const f of required) lines.push(`- \`${f.name}: ${f.type}\``)
      lines.push("")
    }
    if (optional.length) {
      lines.push("**Optional data fields:**")
      for (const f of optional) lines.push(`- \`${f.name}?: ${f.type}\``)
      lines.push("")
    }
  }

  // Catalog-backed picker nodes: point readers at the catalog API so they can
  // discover the valid ids for the picker's value field(s).
  if (getPickerCatalog(def.type)) {
    lines.push(
      `**Valid values:** call \`get_picker_catalog("${def.type}")\` (MCP) or ` +
        `\`GET /v1/picker-catalogs/${def.type}\` for the catalog of valid ids.`,
    )
    lines.push("")
  }

  lines.push("**Default data:**")
  lines.push("```json")
  lines.push(JSON.stringify(def.defaultData, null, 2))
  lines.push("```")
  return lines.join("\n")
}

export function renderMcpCallBlock(
  toolName: string,
  schema: CapturedSchema | undefined,
): string {
  if (!schema) return ""
  const lines: string[] = []
  lines.push(`**MCP tool:** \`${toolName}\``)
  lines.push("")
  const fieldNames = Object.keys(schema.inputSchema)
  if (fieldNames.length) {
    lines.push("**Input parameters:**")
    for (const name of fieldNames) lines.push(`- \`${name}\``)
  } else {
    lines.push("**Input parameters:** (none)")
  }
  return lines.join("\n")
}

export function renderExampleBlock(def: NodeDef): string {
  const example = {
    id: `${def.type}-1`,
    type: def.type,
    position: { x: 0, y: 0 },
    data: def.defaultData,
  }
  return [
    "## Worked example",
    "",
    "```json",
    JSON.stringify(example, null, 2),
    "```",
  ].join("\n")
}

export function renderWorkflowEditorCatalog(defs: NodeDef[]): string {
  const lines: string[] = []
  lines.push("## Available node types")
  lines.push("")
  lines.push(
    "Call `get_node_skill(<type>)` for the full schema of any node type:",
  )
  lines.push("")
  const sorted = [...defs].sort((a, b) => a.type.localeCompare(b.type))
  for (const d of sorted) lines.push(`- \`${d.type}\` — ${d.label}`)
  return lines.join("\n")
}

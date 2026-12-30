/**
 * Ancestor reference image collection — traverses upstream nodes to find
 * image-producing ancestors, with passthrough for text/logic nodes.
 * Shared between frontend and backend via a callback for extracting image URLs.
 */

import type { GenericNode, GenericEdge } from "./types.js"

// Node types that produce reference images
export const IMAGE_REF_TYPES = new Set([
  "upload-image", "face", "character", "object", "creature", "location",
  "generate-image", "edit-image", "image-to-image",
])

// Node types that pass through (don't produce images but connect to ancestors that do)
export const PASSTHROUGH_TYPES = new Set([
  "ai-writer", "llm-chat", "split-text", "combine-text", "text-prompt", "list",
])

/**
 * Collect reference image URLs from upstream ancestor nodes.
 * @param getImageUrl - Callback to extract an image URL from a node. Frontend uses
 *   extractNodeOutput(), backend uses nodeStates[id]?.output?.imageUrl.
 */
export function collectAncestorRefs<N extends GenericNode, E extends GenericEdge>(
  nodeId: string,
  nodes: N[],
  edges: E[],
  getImageUrl: (node: N) => string | undefined,
  visited = new Set<string>(),
): string[] {
  if (visited.has(nodeId)) return []
  visited.add(nodeId)
  // Each made once: a chain of texts may be as long as the workflow.
  const nodeById = new Map<string, N>()
  for (const node of nodes) if (!nodeById.has(node.id)) nodeById.set(node.id, node)
  const sourcesInto = new Map<string, string[]>()
  for (const { source, target } of edges) {
    const sources = sourcesInto.get(target)
    if (sources) sources.push(source)
    else sourcesInto.set(target, [source])
  }

  const refs: string[] = []
  // The sources still to look at, the next one last: what is behind a text comes in the place of the text.
  const ahead: string[] = []
  const follow = (id: string) => {
    const sources = sourcesInto.get(id) ?? []
    for (let i = sources.length - 1; i >= 0; i--) ahead.push(sources[i]!)
  }
  follow(nodeId)
  for (let id = ahead.pop(); id !== undefined; id = ahead.pop()) {
    const src = nodeById.get(id)
    if (!src) continue
    if (IMAGE_REF_TYPES.has(src.type)) {
      const url = getImageUrl(src)
      if (url?.trim()) refs.push(url.trim())
    }
    if (PASSTHROUGH_TYPES.has(src.type) && !visited.has(id)) {
      visited.add(id)
      follow(id)
    }
  }
  return refs
}

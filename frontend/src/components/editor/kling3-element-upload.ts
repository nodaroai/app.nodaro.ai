import { uploadTracked } from "@/hooks/use-file-upload"
import { tx } from "@/lib/i18n"
import { listItemKeyAt, nodeListItem, nodeListItemUploadTarget, nodeNameNow, nodeTarget, writeNodeListItem } from "@/lib/upload-target"
import type { ImageToVideoData } from "@/types/nodes"

type Kling3Element = NonNullable<ImageToVideoData["elements"]>[number]

const elementsOf = (data: Record<string, unknown>): readonly Kling3Element[] | undefined =>
  data.elements as Kling3Element[] | undefined

/**
 * The id an element's upload is tracked under: the node's, and the element's
 * own in-memory key, so its progress or failure stays with the element when
 * others are added, removed or moved.
 */
export function elementUploadId(nodeId: string, elements: readonly Kling3Element[], index: number): string {
  return `${nodeId}:element-${listItemKeyAt(nodeTarget(nodeId), "elements", elements, index) ?? `new-${index}`}`
}

/**
 * Uploads `file` into the element at `index` of the node's elements (the
 * Kling 3 studio panel and the director window): the URL is added to that
 * element as it is when the upload lands, wherever it has moved, and the type
 * is taken from the first file. Nothing is written when the element, its node
 * or its workflow is gone by then; the upload is cancelled when they go while
 * it is out. Rejects as `uploadTracked` does.
 */
export async function uploadIntoElement(nodeId: string, index: number, file: File, userId: string | undefined): Promise<void> {
  const item = nodeListItem(nodeTarget(nodeId), "elements", elementsOf, index)
  if (!item) return
  const result = await uploadTracked(`${nodeId}:element-${item.key}`, file, userId, {
    target: nodeListItemUploadTarget(item),
    retryWhere: () => tx("upload.whereNodeElements", { node: nodeNameNow(item.node) }),
  })
  const detectedType = file.type.startsWith("video/") ? ("video" as const) : ("image" as const)
  writeNodeListItem(item, (data, at) => ({
    elements: (elementsOf(data) ?? []).map((el, i) =>
      i === at ? { ...el, urls: [...el.urls, result.url], type: el.urls.length === 0 ? detectedType : el.type } : el,
    ),
  }))
}

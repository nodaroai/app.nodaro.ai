import { useCallback } from "react"
import { toast } from "sonner"
import { uploadFailureText } from "@/lib/api"
import { useFileUpload } from "@/hooks/use-file-upload"
import { isUploadCancelled } from "@/lib/upload-tracker"
import { useWorkflowStore } from "@/hooks/use-workflow-store"
import { isNodeOf } from "@/lib/workflow-node"
import { OVERLAY_HANDLE_IDS, OVERLAY_MAX_LAYERS, visibleOverlayLayerCount } from "@/types/nodes"
import { tx } from "@/lib/i18n"
import { walletOfferToastArgs } from "@/lib/wallet-refusal-copy"

/**
 * "Upload an image as a layer" from inside the compositor. A layer is a WIRE
 * into the node — so the upload becomes a real Upload Image node on the
 * canvas, placed to the left of the overlay node and connected to the next
 * free layer handle. The graph stays the single source of truth: the run,
 * the resolver and the preview all see the same edge.
 */
export function useImageOverlayAddLayer(nodeId: string): { addFromFile: (file: File) => Promise<void>; isUploading: boolean; uploadId: string } {
  // Tracked under its own id in the overlay node: `<UploadStatus uploadId>`
  // beside "Upload a layer" shows the progress, and a failure with Retry.
  const { upload, isUploading, uploadId } = useFileUpload(`${nodeId}:add-layer`)

  const addFromFile = useCallback(
    async (file: File) => {
      // The overlay node and its first free layer handle, as the canvas has them now.
      const freeSlot = () => {
        const store = useWorkflowStore.getState()
        const target = store.nodes.find((n) => n.id === nodeId)
        if (!isNodeOf(target, "image-overlay")) return null
        const wired = new Set(store.edges.filter((e) => e.target === nodeId).map((e) => e.targetHandle ?? "image"))
        return { store, target, free: (OVERLAY_HANDLE_IDS as readonly string[]).findIndex((h) => !wired.has(h)) }
      }
      const tooMany = () => toast.error(tx("toastMsg.imageOverlaySupportsAtMost", { max: OVERLAY_MAX_LAYERS }))
      const before = freeSlot()
      if (!before) return
      if (before.free < 0) {
        tooMany()
        return
      }
      try {
        const result = await upload(file)
        // An upload can wait on a Retry: the slot is taken again from the canvas as it is now.
        const slot = freeSlot()
        if (!slot) return
        const { store, target, free } = slot
        if (free < 0) {
          tooMany()
          return
        }
        const meta = result.metadata
        const generatedResult = {
          url: result.url,
          jobId: `upload-${Date.now()}`,
          timestamp: new Date().toISOString(),
          ...(result.thumbnailUrl ? { thumbnailUrl: result.thumbnailUrl } : {}),
          ...(meta?.width && meta?.height ? { width: meta.width, height: meta.height } : {}),
        }
        const sourceId = store.addNode(
          "upload-image",
          { x: target.position.x - 380, y: target.position.y + free * 60 },
          {
            label: file.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Layer",
            assetId: result.assetId ?? "",
            url: result.url,
            r2Url: result.url,
            thumbnailUrl: result.thumbnailUrl ?? "",
            filename: result.filename,
            fileSize: result.sizeBytes,
            mimeType: result.mimeType,
            metadata: result.metadata ?? {},
            isUploading: false,
            uploadError: "",
            externalUrl: "",
            generatedResults: [generatedResult],
            activeResultIndex: 0,
          },
        )
        if (!sourceId) return
        store.onConnect({ source: sourceId, sourceHandle: "image", target: nodeId, targetHandle: OVERLAY_HANDLE_IDS[free] })
        // Make sure the node shows the handle the new wire landed on.
        const data = target.data
        const shown = visibleOverlayLayerCount(data.layerCount, Array.isArray(data.layers) ? data.layers.length : 0, 0)
        if (free + 1 > shown) store.updateNodeData(nodeId, { layerCount: free + 1 })
      } catch (err) {
        // A cancel says nothing.
        if (isUploadCancelled(err)) return
        toast.error(uploadFailureText(err, file.name), ...walletOfferToastArgs(err))
      }
    },
    [nodeId, upload],
  )

  return { addFromFile, isUploading, uploadId }
}

import type { Model3dResult } from "@nodaro/shared/media"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useBackToClose } from "@/hooks/use-back-to-close"
import { Model3dPreview } from "./model3d-preview"

/**
 * A 3D model file opened from a list (the Library): its rotatable preview at
 * a comfortable size, above its file card. Closed, it holds no viewer: the
 * preview unmounts and gives its WebGL context back. The browser's Back
 * closes it, as it closes the media viewer.
 */
export function Model3dPreviewDialog({ model, onClose }: { readonly model: Model3dResult | null; readonly onClose: () => void }) {
  useBackToClose(model !== null, onClose)
  return (
    <Dialog open={model !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-3xl" aria-describedby={undefined}>
        {model && (
          <>
            <DialogHeader>
              <DialogTitle className="truncate pe-8">{model.fileName}</DialogTitle>
            </DialogHeader>
            <Model3dPreview model={model} areaClassName="h-[60vh]" surface="dialog" />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

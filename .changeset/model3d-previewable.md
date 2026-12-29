---
"@nodaro/shared": minor
"@nodaro/sdk": minor
---

A GLB 3D model result says whether a viewer may open it: `Model3dJobOutput` gains `modelPreviewable` (present for a `glb` only: `true` when the stored file is a self-contained glTF 2.0 binary that names no file outside itself, needs no decoder and is within the preview's limits), `model3dOutputOf` answers it as `previewable`, and a Library file of a `glb` carries `metadata.modelPreviewable`.

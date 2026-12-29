---
"@nodaro/shared": minor
---

A 3D model as a kind of result: `OutputType` gains `"model3d"` (a node whose result is a 3D model file, shown as a download), `MODEL3D_PRODUCER_TYPES` lists the nodes that make one, and `@nodaro/shared/media` exports the model fields of a job's output (`Model3dJobOutput`, `model3dOutputOf`, `MODEL3D_FORMATS`, `model3dContentType`, `model3dIsSingleFile`). `getNodeResult` names such a result on a new `model` field, never on `url`.

A workflow export, a template and a published app's graph no longer carry a node unit's results that were missing from `EXECUTION_DATA_KEYS`: a generated 3D model (`generatedModel`, `generatedModelUrl`), cut-out objects and layers (`generatedObjectUrls`, `generatedLayerUrls`, `generatedLayerData`), a shot list's frames (`generatedFirstFrames`, `generatedLastFrames`) and a speaker map's edit (`generatedEdl`).

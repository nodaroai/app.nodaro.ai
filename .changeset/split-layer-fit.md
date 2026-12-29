---
"@nodaro/sdk": minor
---

A Nano Banana 3 layer of a split says where its element belongs: `SplitLayer` gains `fit` (`SplitLayerFit`, a new exported type), written for a model that returns every layer as a whole transparent canvas, where the element can come back enlarged and moved. `placed` says whether the element was found in the picture that was split, `confidence` is 0 to 1, `source` / `sourceNormalized` are the element's bounds in the layer's own file and `box` / `boxNormalized` where they belong in the picture; a layer that was not placed carries `reason`. Merge Layers draws a placed layer by its fit. Seedream 5.5 layers are unchanged.

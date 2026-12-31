---
"@nodaro/sdk": minor
---

`client.jobs.updateLayerEdit` takes an optional `ifUpdatedAt` (the `updatedAt` of the edit as you last read it): a change made from an edit that has changed since, in another tab or on another device, is refused with the 409 `conflict` and writes nothing. The conflict error's `details.current` is the edit as it is now.

A layer of a saved edit (`createLayerEdit`, `updateLayerEdit`, `LayerEdit`) and of a Merge Layers edit (`media.mergeLayers`) can carry `part`: the part of the layer's own file that its `box` holds, 0–1000 of that file. The box is then the box of the object seen, not of the whole file, and `rotation` turns the object about its own centre.

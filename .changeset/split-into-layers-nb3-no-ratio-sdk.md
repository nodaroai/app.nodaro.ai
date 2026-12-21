---
"@nodaro/sdk": patch
---

`SplitIntoLayersInput` has no aspect ratio for Nano Banana 3: with one set, the model returned only the background and no layers, so every image keeps the picture's own shape. The server accepts and ignores an `aspectRatio` still sent, at the same price.

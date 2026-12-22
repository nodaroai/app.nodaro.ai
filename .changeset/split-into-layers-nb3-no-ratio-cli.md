---
"@nodaro/cli": patch
---

`nodaro media split-layers --model nano-banana-3` takes no aspect ratio: with one set, the model returned only the background and no layers, so every image keeps the picture's own shape.

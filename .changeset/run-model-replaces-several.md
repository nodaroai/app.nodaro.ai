---
"@nodaro/shared": patch
---

`mergeNodeInputOverrides` (and `withRunOverrides`, which reads through it): a model chosen for a run is the one it runs. An override that sets `provider` now leaves out the several models (`providers`) the node was saved with, unless it lists several itself. Before, the run rendered every saved model and ignored the one chosen. An override that names no model, or clears it, still runs the saved ones.

---
"@nodaro/shared": patch
---

The three Runway catalog entries (`runway-kie`, `runway-aleph`, `runway-extend`) are marked `docsHidden`: the provider they run through no longer serves Runway, so the model tables and the model lists built from the catalog (`modelIdsByKindMode`) leave them out. The entries, their capabilities and their prices are unchanged. `docsHidden`'s description now also names the other places that leave such a model out: the models the `extend_video` and `modify_video` MCP tools offer, and the per-model prompting advice in the node guides.

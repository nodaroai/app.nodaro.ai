---
"@nodaro/shared": minor
---

`withWiredSettings` (`@nodaro/shared/nodes`) also reads a length, a model or an aspect ratio that a node takes from another node: a wire into the field's own handle (`field-duration`, `field-provider`, `field-aspectRatio`) or a mapping of the field (`fieldMappings`), in the order a run reads them (the field's wire, then the Settings input, then the mapping). It read the Settings input alone, so a price worked out from its answer was the price of the node's saved length and model. Only a source whose value the graph holds is read (Duration, Provider and Aspect Ratio nodes, a Text); any other source, or one that is gone, leaves the saved value.

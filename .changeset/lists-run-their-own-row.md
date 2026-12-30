---
"@nodaro/shared": minor
"@nodaro/prompts": minor
---

Readings of the wires that carry a list, for a client that plans or prices a run as Nodaro does. `resolveListFanOut` and `planFanOut` name the wires whose lists make the runs (`wireIds`, the driving one last) when their candidates carry a `wireId`. Combine Text, Split Text and Extract Field are in `FAN_IN_TARGETS`: they take the list wired into them in one run. `fanOutTextFeedsPrompt` is false for a field's own input and for Audio Style. `resolveIndex` reads a number as well as text, `buildConditionVariables` hands its reader the wire, and `resolveFieldMappings` reads the output that a mapping names (`sourceHandle`). `collectAncestorRefs` takes time that grows with the graph, however long a chain of texts it goes behind. New: `wiredSettingsOf`, `withWiredSettings` for every node of a graph. In `@nodaro/prompts`, `composeSoundHintFromConnections` and `assembleSunoInput` take the words that wires on Audio Style bring.

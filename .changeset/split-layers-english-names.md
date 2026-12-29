---
"@nodaro/sdk": patch
---

Split into Layers: a layer's `name` and `description` are delivered in English where they could be translated (the model's own words otherwise). `SplitLayer` gains the optional `nameOriginal` and `descriptionOriginal`, the model's own words, present only where one was translated.

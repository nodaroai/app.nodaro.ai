---
"@nodaro/shared": patch
---

`extractAllGeneratedResults` reads a saved `generatedResults` that is not a list, or an entry of it that holds no link or text, as nothing instead of throwing.

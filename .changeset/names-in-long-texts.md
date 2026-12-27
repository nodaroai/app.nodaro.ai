---
"@nodaro/shared": minor
---

The `{Name}` references of a text are found and replaced in time that grows with the text's length, however many brackets it holds, and a text grows to at most ten million characters as they are replaced: past that, the references that are left stay as written. `nodeRefTokens(text)` gives every token of a text, `replaceNodeRefTokens(text, replacer)` replaces them, and `RESOLVED_AT_MOST` is the limit.

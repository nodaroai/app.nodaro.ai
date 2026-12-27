---
"@nodaro/shared": patch
---

`resolveSourceThroughConnectedList`: something among a List's `rows` that is no row (a `null`, a text, a number for a cell), or `rows` that is no list, no longer throws. It holds no text, so a List that holds none is read through to what is wired into it.

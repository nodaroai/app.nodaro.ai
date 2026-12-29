---
"@nodaro/shared": patch
---

`firstSentImageSize` (the size an estimate reads for an edit on "auto" that is priced by its source picture) now answers nothing for every node. No node states the size of the stored file it sends: a result's size is the on-screen copy's (a 4K file reads as a small picture), and an upload's measured size is not tied to the picture the upload sends. An estimate that asks therefore shows the larger size the run holds, never one below it; the run still measures the file and settles on it.

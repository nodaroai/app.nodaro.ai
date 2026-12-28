---
"@nodaro/shared": patch
---

`klingImage4EstimatedItems` counts every panel of a Reference Sheet whose `panels` output is wired to an edit's source input: the first panel is the picture edited, and each of the others is an input item, as the run sends them. Until now that wire counted as the source alone, so a Modify Image on Kling Image 4.0 with a sheet of nine panels was shown the price of one picture.

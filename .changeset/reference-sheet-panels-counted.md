---
"@nodaro/shared": patch
---

An image model priced per input image is quoted for every panel of a Reference Sheet wired to its references, as its run is charged. `countImageInputEdges` (`@nodaro/shared/workflow`) takes the graph's nodes as a third argument and counts the panels a sheet holds, one image each; without the nodes, or for a sheet with no panels yet, a wire is one image as before. `klingImage4EstimatedItems` counts them the same way.

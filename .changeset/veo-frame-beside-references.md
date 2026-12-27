---
"@nodaro/shared": minor
---

`videoRunDeclaresReferenceMode(wiring)` (in `@nodaro/shared/models`, with the `VideoRunWiring` type) answers whether a video request declares reference mode (`generationType: "REFERENCE_2_VIDEO"`) for what a run wires: its start frame, its reference pictures, a reference video, and the run's own choice of reference mode. A start frame beside reference pictures declares none, so the server keeps the frame: the pictures are sent first and the frame after them, named in the prompt as the opening frame. The server's direct route, its workflow runs and the editor's Run all take this rule, so a client that builds its own request can take it too.

`videoRunSendsAsReferences` now reads two more shapes as a reference run on the image lane, as the server sends them: reference pictures with no start frame under any named `generationType`, and a start or end frame with `frameDelivery: "reference"`. `VideoRunReferenceInputs` gains the optional `hasEndFrame` and `frameDelivery`, which `videoRunReferenceInputsOf` reads from a body's `endFrameUrl` and `frameDelivery`; `VIDEO_REFERENCE_FRAME_DELIVERY` names the delivery. `countFrameEdges(edges, nodeId)` (in `@nodaro/shared/workflow`) counts the start and end frames wired into a node.

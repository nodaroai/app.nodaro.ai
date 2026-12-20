---
"@nodaro/shared": minor
---

New in `@nodaro/shared/models`: `videoProviderTakesReferenceDelivery`, the one rule for where a wired start or end frame can travel as a reference image (a model that takes reference images, not a keyframes model, and has a frame field to move the frame out of). Muse Video 2.0 has no frame field and seats a start frame as a reference image by itself, so it offers no reference delivery; every other model delivers its frames as before.

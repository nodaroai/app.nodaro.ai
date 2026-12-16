---
"@nodaro/shared": minor
---

A white-label deployment's surface profile may give its own words for a mini app and its own clips for the tiles of the apps-first menus. `RuntimeSurface["toolApps"]` (`@nodaro/shared/runtime-config`) gains `words` (by language, then by app id: any of `name`, `tagline`, `use` and `get`, each replacing the product's word) and `clips` (by the keys `pictures` uses, each 1 to 80 characters: an `https://` address of a `.mp4`, `.webm`, `.mov` or `.m4v` clip with no user name or password, played over the tile's picture). Both are `{}` when the deployment sets none, so every other surface reads exactly as before.

- `toolAppWordsOf` and `toolAppClipsOf` read the two keys as the contract does (a word trimmed and 1 to 400 characters, a clip an https address of a clip file, at most 200); `appWordOf` reads one word, and `isTileClipAddress` says whether an address is a clip's.
- `APP_WORD_FIELDS`, `MAX_APP_WORD`, `MAX_TILE_CLIPS`, `MAX_TILE_CLIP_KEY`, `MAX_TILE_CLIP_URL` and the types `AppWordField`, `SurfaceAppWords` and `SurfaceToolAppWords`.

# @nodaro/sdk resources (client.<resource>)

| Resource | Purpose |
|----------|---------|
| `workflows` | List, get, create, update, delete, run |
| `projects` | Workspace organization |
| `sessions` | Generation sessions inside projects: create, list (`projectId`, or `"none"`), rename/archive, delete; the feed (`items`, `{ removed: true }` for its Trash), `importItems` (a link, not a copy), `moveItems` (atomic, undoable), `removeItem` (to the Trash, `{ forever }`), `restoreItem`. Send `sessionId` on a generation request to file the job in one |
| `jobs` | Job status (`get`, lean `getStatus` for poll loops), `list` (status / type / origin / favorited / rating filters, `projectId` / `inSession` / `withSessions`), `rate` (good / bad / clear), cancel, delete (to the Trash, `{ forever }`), `restore` |
| `trash` | The Trash: `list` the items removed from sessions and the deleted jobs, by project (or `"none"`), tool and type |
| `videoPro` | Generate Video Pro runs: stop / continue a long video (Cloud) |
| `executions` | Workflow execution status, list, cancel |
| `nodes` | Node discovery (`list`/`get`) + direct `run` / `runAndWait` / `runMany` |
| `scene3d` | 3D scenes: generate, edit, render to MP4, 3D Render Pro |
| `developerApps` | Manage your own OAuth apps |
| `oauth` | Code exchange, revoke, app-info |
| `webhooks` | Outbound webhooks: endpoints that receive your `job.completed` / `job.failed` (create returns the signing secret once), rotate the secret (the old one keeps signing for a grace period), delivery log and one delivery by id, test ping. Verify a delivery with `verifyWebhookSignature` |
| `apps` | Published apps: inputs, run, runs history, Retry of a failed run (`resume`) |
| `characters` | Character Studio: CRUD, portraits, assets, motion; high-fidelity training — `train`, `trainingStatus`, `deleteLora` (Cloud) |
| `locations` | Location Studio: CRUD, assets, atmosphere motion |
| `objects` | Object Studio: CRUD, assets, motion |
| `creatures` | Creature Studio: CRUD, assets, motion |
| `keepers` | Nodaro Keepers, the shared catalog of characters / creatures / locations / objects: `catalog` (public, by `kind`, cursor-paged), `copy` (a copy of an item in your own account, the same copy on every call, no credits); an admin puts their own items on it with `characters.setCatalog` (and the same on the other three) |
| `pipelines` | Showrunner pipelines: stages, approvals, chat, branch |
| `reduce` | Fan-in reducer (pick-best, concat, vote, merge…) |
| `promptHelper` | Prompt enhancement / wizard |
| `voices` | Voice catalog + library, change, recast (Voice Changer Pro), design, remix, dub |
| `dubbing` | A dub after it is made: start one (`create`), read its structure: the languages with their lines, the speakers, what it can do now (`get`), export captions as SRT or WebVTT (`captions`), add a language to it (`addLanguage`, charged per started minute) |
| `llm` | Validated structured JSON from a language model |
| `media` | Social video import, trim, split into parts, metadata, captions, overlays, collage, slideshow |
| `contentRights` | The declaration a person confirms before a link is imported (`declaration`) and the confirmation a download carries (`confirm` → `confirmationId` on `media.downloadVideo`) |
| `audio` | Separation, isolation, effects, volume, mix, combine, transcription |
| `credits` | `balance()`, `modelCosts(ids)`; `transactions()` (runs), `history()` / `exportHistory()` (every movement of the balance, a CSV), `usageSummary()` (totals, by model, over time, by session) |
| `userSettings` | The person's own settings: `get()` / `update(patch)` — the interface language, gallery visibility, node-menu and canvas preferences, the monthly statement opt-in |
| `billing` | `plans()` — plans and credit packs on sale, with prices and Stripe price ids (public, Cloud); `subscription()`; `surface()` / `account()` — how the deployment bills, and the caller's plan and balance in its unit; signed-in session only: `purchases()`, `invoices()`, `paymentMethod()`, `autoRecharge()` / `setAutoRecharge()`, `checkout()`, `loadCredits()`, `portal()`, `changePlan()` |
| `surface` | `availability()` — what the deployment offers the caller: the node types and models it does not offer, the Web Scrape sources it withdraws, and every world of the shared site header with whether the caller is offered it (`worlds: [{ id, enabled }]`) |
| `uploads` | Signed upload URLs for image / video / audio |
| `library` | Your media library (uploads + generations): `list` (filter by type, source, search, `favorited`), `favorite` (star a file, an upload too) |
| `gallery` | The public gallery (`browse`) and your favorites: `toggleFavorite`, `favorites` |
| `favorites` | Every favorite in one list (`list`: generations, uploads, voices, presets, picker options; newest first, one cursor — page on `nextCursor` until null, a page can be short or empty) and favorite picker options: `listCatalog`, `addCatalog`, `removeCatalog` |
| `presets` | Node presets: your own (create, update, delete, import, reorder, folders) and the factory catalog; favorites; `needsImage` / `minReferences` (photos a preset works from) and `previewUrl` |
| `savedPosts` | Inspiration wall: save, list, look up, update, delete saved posts |
| `social` | Connected social accounts and the calendar: list, save drafts, schedule, change, cancel posts |
| `instagramAutoreply` | Instagram auto-replies on a connected Instagram account: `status` (allowance and this month's use), `accounts`, `resubscribe`, rules (`listRules`, `createRule`, `updateRule`, `deleteRule`, `testRule` — a dry run that sends nothing), `listSends` (activity log), `stats`. Comment rules answer with one private message (and an optional public reply); message rules answer within 24 hours of the person's last message. Rolled out behind a server setting |
| `collections` | Where a workflow's records live: list, create, update, delete collections; records (newest first, words, since), addRecord (dedupe + idempotency, eviction past the cap), deleteRecord, export CSV / JSON |
| `palettes` | Your colour palettes: list, get, create, update, delete. Use one on generate-image as `direction.colorLook: paletteDirectionId(id)` — its colours, named, go into the prompt |
| `moodboards` | Your moodboards (description + 1–12 image links): list, get, create, update, delete. Use one on generate-image as `direction.style: moodboardDirectionId(id)` — its description goes into the prompt, its images go as style references |
| `competitors` | Tracked brands: add (from a website), scan, action cards, what works, and did it work? (`markDone`, `tried`) (Cloud) |
| `pickerCatalogs` | Parameter-picker catalog discovery |
| `catalogs` | Catalog packs a deployment registered (`GET /v1/catalogs`) |
| `models` | Model catalog: capabilities + credit prices, each model's maker + the maker's `logoUrl` (`GET /v1/models`) |
| `shots` | Saved shots: prompt, references, results; private or public |
| `shares` | View-only share links to one result, a session or a project: `get` / `set` your link (on, off, "allow copy"; the same token when turned on again); `getPublic` / `publicItems` read what a link shows, signed out |
| `recast` | Recast runs: quote, buy, follow, answer picks, import a script |
| `videoRemake` | Video Remake: edit or restyle a short video and keep its motion, camera and timing (the lane for motion transfer and motion control on a whole clip) — replace the people, pets, products and/or location, or change the look with a prompt or an art style, on Nodaro Prism or Nodaro Pulse (`engine`: `"nodaro-prism"` / `"nodaro-pulse"`) — `run`, `estimate`, `styleChoice`, `advanced`, `artStyles`, `previews`, `describeStyle` (an image's style in words, for a run's `direction: { customStyle }`), `planRoles` (roles and references planned from a request in the person's own words and loose reference images, to send to `estimate` / `run`), `intent` (a free check, before a run, of whether the typed words ask for something Video Remake does: `{ checked, fits, code? }`, never a refusal; send `intent: { code, action }` on a run that went ahead after `fits: false`), `fullQualityEstimate`, `fullQuality`; a 3D previz clip is rendered into the run's look instead of edited (`clipKind: "previz"`, each role's `name` its model's locator and `subject` what it is, where `styleChoice()` answers `previz`) (Cloud) |
| `trends` | Trends: ready-made Video Remake recipes — browse (`list`, `get`), `estimate`, `run` with your own pictures, your `runs`, `favorite` / `unfavorite` (Cloud) |
| `trendRadar` | Trend Radar: the candidate trends the daily radar run found and an admin's decisions on them — `summary`, `candidates`, `candidate`, `approve` (a draft trend), `watch`, `reject`, `settings`, `updateSettings`, `run` (Cloud; a signed-in admin session only) |
| `studio` | Studio productions: plan, edit, stills and clips, share, copy |
| `copilot` | Copilot threads and streamed turns (signed-in session only) |
| `community` | Shared characters/locations/objects: browse, clone, favorites |
| `templates` | Public workflow templates: browse, get, clone |
| `tutorials` | Tutorial list (templates grouped by category) |
| `organizations` | Organizations, members, invitations |
| `workspaces` | Workspaces, members, join codes, usage |
| `edit` | Podcast / long-video editing: silence, sync, edit plan, EDL render |

Full signatures: https://nodaro.ai/docs/developers/sdk.md (one page per area; every resource: https://nodaro.ai/docs/developers/sdk/client.md)

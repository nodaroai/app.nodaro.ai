# Nodaro Documentation

Nodaro is an AI workflow editor. It lets you compose text-to-image,
AI video generation (text-to-video and image-to-video unified in the
Generate Video node), audio synthesis, video composition, and LLM nodes
into multi-step DAGs that run autonomously on a server. The backend is
REST-first; the included visual editor is one of many possible clients.

## Quickstart by goal

- **Self-host Nodaro for my team** → [Community Edition Quickstart](./community-edition-quickstart.md)
- **Learn the editor with guided tutorials** (the Tutorials list under Level up on the home screen's Explore tab; self-host installs seed a starter set on first boot) → [Tutorials](./tutorials.md)
- **Use Nodaro Cloud models from my self-hosted instance** → [Community Cloud-Connect](./community-cloud-connect.md)
- **Build a server-side integration** → [API Integration](./api-integration.md) → [OAuth Flow](./oauth-flow.md)
- **Have your server told when a job finishes, instead of polling** (signed `job.completed` / `job.failed` POSTs, retries, a delivery log; REST, SDK, CLI) → [Webhooks](./webhooks.md)
- **Let a trusted external identity provider sign users in** (LibreChat-style assertion exchange, or Supabase-native OIDC/SAML) → [External SSO](./sso.md)
- **Move a hosted deployment from one payer to users who pay for themselves** → [Direct billing](./direct-billing.md)
- **Run a school or a team on Nodaro Cloud** (workspaces, invitations, join codes, audit — from the app, the [SDK](./sdk-reference.md#clientorganizations), the [CLI](./cli.md#working-in-a-workspace) or [MCP](./mcp/tools.md#workspace-tools)) → [Organizations](./organizations.md)
- **Build a custom frontend** → [SDK Quickstart](./sdk-quickstart.md) → [SDK Reference](./sdk-reference.md)
- **Build Nodaro's parameter pickers in your own app** (Mood, Framing, Lens, Voice…) → [Picker Catalogs](./picker-catalogs.md)
- **Keep characters/products consistent across generations** (boards, cast grids, model choice) → [Reference Boards Guide](./reference-boards-guide.md)
- **Control what each wired reference contributes** (identity, outfit, background, style — role labels + identity-lock) → [Reference Roles Guide](./reference-roles-guide.md)
- **Pick the right model for a task** (everyday vs premium tiers, use-case → model table) → [Choosing Models](./choosing-models.md)
- **Switch the editor's language** (app chrome + picker catalogs, one setting, saved to your account) → [Language Picker](./language-picker.md)
- **Make pages easier to read** (text size, contrast, motion — one set of choices for every Nodaro product) → [Accessibility Menu](./accessibility.md)
- **Enrich prompts with reusable fragments** (Identity Lock, Golden Hour, Slow Dolly-In — `/` slash menu) → [Prompt Snippets](./prompt-snippets.md)
- **Steer image generations with your own colours and references** (saved colour palettes and moodboards used as a generate-image direction — REST, SDK, CLI, MCP) → [Palettes and moodboards](./palettes-and-moodboards.md)
- **Move a workflow between accounts or installs** (the home screen's Import JSON button, the editor's Export, and what happens to entities and media) → [Workflow Import & Export](./workflow-import-export.md)
- **Run Nodaro from the terminal** → [CLI](./cli.md)
- **Embed a published Nodaro MiniApp in an external UI** (Lovable / v0 / Bolt) → [Embed App Guide](./embed-app-guide.md)
- **Embed the 3D scene previsualization viewport in my own app** (stateless iframe, postMessage, no auth) → [Scene3D Preview Embed](./scene3d-embed.md)
- **Script Character Studio (REST / SDK / CLI / MCP)** → [Character Platform](./character-platform.md)
- **Read and write a studio production from a script or an agent** (the shots, the plan, the generations — the same production that opens in the studio editor; Cloud) → [Studio Productions API](./api/studio-productions.md) → [over MCP](./mcp/studio-productions.md)
- **Browse & clone the shared community library** (admin-curated characters / locations / objects; Business + Cloud) → [Community Library](./community-library.md)
- **Build a workflow by describing it** (in-app chat that edits your canvas; Cloud) → [Workflow Copilot](./features/workflow-copilot.md)
- **Wipe a run off the canvas before changing the workflow** (what Clear results removes, what it never touches, and how to get it back) → [Clear results](./features/clear-results.md)
- **See what a workflow run produced, and what reopening shows after a long run** (structured results on the canvas, nodes a Run from here only passes through, the newer run on a render and its plan, continuing a run that failed) → [Run results on the canvas](./features/run-results.md)
- **Download a video as the model made it** (the original HEVC 10-bit or HDR file, the browser-friendly copy the app plays, where Download gives which) → [Downloading a video](./features/video-downloads.md)
- **What an LLM call costs** (the per-token rate of every model on every lane, the hold before a call and the charge after; Cloud) → [LLM model rates](./pricing/llm-models.md)
- **Free credits on a new account** (what the signup grant is, and when it waits for a first purchase; Cloud) → [Free credits](./features/free-credits.md)
- **Keep the posts worth coming back to** (save Social Search results with notes and tags, find them again; Cloud) → [Inspiration](./features/inspiration.md)
- **Give a workflow a place to keep what it produces** (collections of records a workflow saves and reads back: one record per story, caps per plan, CSV / JSON export) → [Collections](./features/collections.md)
- **Give a node a link to a video or audio file** (which links the server reads, what a streaming playlist or an unreachable host is answered with) → [Media links](./features/media-links.md)
- **Choose which provider runs each Seedance model** (Admin → Video route: per model and service, held from the route's quote and charged what it billed, balance alerts, a daily spend check; Cloud) → [Video route](./features/video-route.md)
- **See every price change and turn one back, and keep your prices through updates** (the price list's history with who, when and why, one-step revert, the lock that keeps an administrator's price, how many results each plan's monthly credits give; Cloud) → [Price list history and locks](./features/admin-price-history.md)
- **Erase an account and everything it holds, for good** (Settings → Danger zone for your own account, or the admin action for a data erasure request: what is removed, what is kept and why, what stops it, and what must be asked for by hand; Business and Cloud) → [Deleting an account permanently](./features/account-erasure.md)
- **See who is running what right now, and set how much each plan runs at once** (Admin → Live usage: users, providers and servers live, the last 30 days, plan sizes, provider ceilings and the concurrency-limits switch; Business + Cloud) → [Admin live usage](./features/admin-live-usage.md)
- **Know how your customers are doing** (Admin → Numbers and Weekly summary: health and the risk of leaving with reasons, the aha moment, what each source is worth, retention, revenue kept, checks against outside totals, an organization as a customer; Cloud) → [Customer numbers](./features/customer-numbers.md)
- **Know what your competitors are doing, and what to do about it** (tracked brands, scheduled scans, action cards; Cloud) → [Competitors](./features/competitors.md)
- **Answer Instagram comments and messages on their own** (keyword rules that send a private message and an optional public reply, monthly allowance per plan; rolled out behind `INSTAGRAM_AUTOREPLY`) → [Instagram auto-replies](./instagram-auto-replies.md)
- **Catch trends in a hashtag or phrase** (topics scanned on a schedule, what is spreading; Cloud) → [Topics](./features/topics.md)
- **Connect an AI client (Claude.ai, Cursor, Cline, Continue, Goose) via MCP** → [MCP](./mcp/index.md)
- **Contribute to Nodaro** → [Architecture](./architecture.md) → [Contributing](./contributing.md)

## Editions

- **Community** — self-hosted, no credits, no admin panel, no billing
- **Business** — self-hosted with admin panel + user management
- **Cloud** — full SaaS with credits + billing (powers nodaro.ai)

Set `EDITION=community|business|cloud` to switch.

## Packages

Three npm packages in this repo:

- `@nodaro/shared` — pure-logic types, model registries, prompt helpers, [picker catalogs](./picker-catalogs.md)
- `@nodaro/sdk` — typed REST client (3 auth modes, a typed resource class per `/v1` surface — the full inventory lives in the [SDK Reference](./sdk-reference.md))
- `@nodaro/cli` — terminal client wrapping `@nodaro/sdk`; also distributed as standalone binaries via [GitHub Releases](https://github.com/nodaroai/app.nodaro.ai/releases)

## API reference

- OpenAPI 3.1 spec: `GET /v1/openapi.json` from your Nodaro instance
- Node metadata discovery: `GET /v1/nodes`

## Support

- GitHub Issues: https://github.com/nodaroai/app.nodaro.ai/issues

## License

Nodaro Sustainable Use License — see [LICENSE](../LICENSE).

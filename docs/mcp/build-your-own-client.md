# Build your own MCP client against Nodaro

Nodaro's MCP server speaks standard MCP over Streamable HTTP. Connect any
MCP-compatible client by:

1. Pointing the client at `https://mcp.nodaro.ai/mcp`.
2. Letting it discover OAuth via `https://mcp.nodaro.ai/.well-known/oauth-protected-resource`.
3. Performing the standard OAuth Dynamic Client Registration flow (RFC 7591) at
   `https://app.nodaro.ai/v1/oauth/register`.

On a deployment that serves MCP by path
([MCP by path](../deployment.md#mcp-by-path-no-dedicated-mcp-host)) all three
are on the host you connect to: the endpoint is `https://<host>/v1/mcp`, its
401 challenge names its metadata document in `resource_metadata`
(`https://<host>/.well-known/oauth-protected-resource/v1/mcp`), and the issuer
and registration endpoint are on `https://<host>`.

## The GET stream

A Streamable HTTP client may open a `GET` on the MCP endpoint, with
`Accept: text/event-stream`, to receive messages the server starts. Nodaro's
server never starts one: every request is answered in its own response, so a
client that does not open the stream misses nothing. The stream stays silent:
nothing is sent on it after the response headers. Expect it to be closed when
it has been idle for a while (by a proxy on the way, or when the server
restarts), and simply reopen it. A `GET` without `text/event-stream` in its
`Accept` header is answered `406`.

## Allowlist gate

By default any client may register (`MCP_DYNAMIC_REGISTRATION=open`): the
consent screen is the gate, and at most 5 registrations per (`client_name` +
`redirect_uris`) may sit unused within 24 hours. An operator can accept only
known client names instead (`MCP_DYNAMIC_REGISTRATION=allowlist`, the names in
`MCP_DCR_ALLOWLIST`; unset, the MCP clients the app names plus OpenAI, Gemini,
Gemini CLI and MCP Inspector), or turn dynamic registration off (`off`).

The name your client registers with (`client_name`) is the name its
conversations are listed under in MCP Conversations, so register under your
product's name.

## Connecting with a personal API token {#personal-api-token}

A client that cannot run the OAuth flow connects with a personal API token
instead: create one in **Settings → API Tokens**, named after the client, and
send it on every request to the MCP endpoint as `Authorization: Bearer ndr_…`.

- The session gets every tool an OAuth client can be granted, except the
  workspace tools (`list_workspaces`, `select_workspace`) and the
  [editor session tools](tools.md#editor-session-tools), which work in the
  person's own editor tab and are only for an app they authorized.
- A token limited to specific workflows cannot be used for MCP: the endpoint
  answers `403 forbidden`. A token bound to a workspace (organizations) gets
  only the tools that need no scope, as before.
- Its conversations are listed under the token's name in MCP Conversations.
- The token is the account's own key: keep it secret, and delete it in
  **Settings → API Tokens** when the client no longer needs it.

Prefer OAuth where the client supports it: the user approves each client on
the consent screen and can disconnect it from Connected Apps.

A deployment that lists its MCP clients (`MCP_ALLOWED_CLIENT_IDS`) accepts
no self-registered client at all: registration answers `403 dcr_disabled`, and
only the clients the deployment created can sign in for MCP or call the
endpoint — see [MCP only through your own client](../deployment.md#mcp-only-through-your-own-client)
and the [refusals a client sees](./troubleshooting.md#listed-clients).

## A deployment's own application, without a consent screen {#own-application}

On a deployment that lists its MCP clients, the client it set up for its own
application normally signs each person in once through the deployment's
consent screen. When that application also signs the people in (it is the
deployment's [external SSO](../sso.md) provider), the deployment can let its
**server** skip the consent screen: it signs an assertion naming the person and
exchanges it for an MCP access token at `POST /v1/oauth/token` with
`grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer`.

1. The operator turns it on for your client
   ([MCP without a consent click](../deployment.md#mcp-without-a-consent-click-the-assertion-exchange))
   and gives your server three values: your `client_id` and client secret, and
   the provider's exchange audience (the provider's secret you already hold).
2. When a person needs MCP, your server signs an assertion for them (HS256,
   `aud` = the exchange audience, a fresh `jti`, a lifetime of a minute or two)
   and exchanges it, naming the MCP endpoint as `resource`
   ([the request and response](../oauth-flow.md#assertion-exchange)).
3. Connect to the MCP endpoint with the token (`Authorization: Bearer …`):
   `initialize`, `tools/list`, `tools/call` as with any client. It lives an
   hour by default (`expires_in`); exchange again before then, or on a `401`.
   There is no refresh token.

Keep all of it on your server: the client secret and the provider's secret
together obtain a token for anyone the provider can sign in. If a call answers
something unexpected, see
[troubleshooting the exchange](./troubleshooting.md#assertion-exchange).

## Manual registration

For a long-lived integration, prefer registering once via the dashboard:
`app.nodaro.ai/(dashboard)/settings/developer-apps`. You'll get a stable
`client_id` + `client_secret` that doesn't expire (rotate via the dashboard).

## Reference

- [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
- [MCP Apps spec](https://modelcontextprotocol.io/specification)

# Instagram auto-replies

Auto-replies answer people on your Instagram professional account for you.
Someone comments a keyword under your post (say "price") and gets a private
message from your account with the answer, and if you want, a short public
reply under their comment. A rule can also answer direct messages.

> **Rollout.** Auto-replies are turned on per deployment with the
> `INSTAGRAM_AUTOREPLY` setting (`off` by default, `testers`, or `on`; see
> [Deployment](./deployment.md#2b-2-social-network-apps-optional-per-network)).
> While it is off for you, the app does not show the feature and every
> auto-reply route answers `404 feature_disabled`.

## Connect your Instagram account

Auto-replies run on an account connected with **Instagram (no Facebook
needed)** in **Settings → Integrations**:

1. Choose **Instagram (no Facebook needed)** and sign in with your Instagram
   account (or with Facebook, if that is how you manage it).
2. The account must be a **professional account** (Business or Creator). You
   do not need a Facebook Page.
3. If the login manages more than one Instagram account, pick the one to
   connect.

Once the account is connected, Nodaro subscribes it to its comments and
messages, so the rules start working right away. If replies stop arriving
(for example after you removed the app's access in Instagram), connect the
account again, or subscribe it again (`POST /v1/instagram/autoreply/accounts/:connectionId/subscribe`,
the SDK's `resubscribe`). An account that must be connected again is marked
`reconnectNeeded`.

Disconnecting the account (or deleting your Nodaro account) removes its rules,
its reply history, the people it talked to and every comment and message
event Instagram sent for it, right away.

## Instagram accounts linked to a Facebook Page

If your Instagram account is linked to a Facebook Page, Meta delivers its
messages through the Page. Connect the Page too: on the auto-replies page,
under your Instagram account, choose **Connect Facebook Page** and pick the
Page in Facebook's window. From then on:

- messages to your Instagram account reach Nodaro Chat, and the private
  replies go out through the Page (you still see them in Instagram);
- a rule can also answer **on the Facebook Page itself**: choose
  **Facebook Page** under **Where** in the rule (`channel: "facebook"`).
  A comment rule then answers comments on the Page's posts with one private
  message in Messenger (and, if set, a public reply under the comment), and
  a message rule answers Messenger messages to the Page. The same limits
  apply: one private reply per comment within 7 days, messages within 24
  hours, never the Page's own comments, and the Page's replies count
  toward the same monthly allowance and hourly cap as the Instagram
  account.

Facebook groups are not included: Meta gives no app access to them.

Accounts with no Facebook Page need none of this. The button is offered
where the deployment sets `NODARO_CHAT_PAGES_CONFIG_ID`; how the login works:
[OAuth Flow](./oauth-flow.md#instagram-standalone-pages). Disconnecting the
Instagram account also removes its linked Page and the Page's stored events.

## Rules

A rule says what to listen for and what to answer.

| Field | What it does |
|---|---|
| `name` | Your name for the rule (1–80 characters). |
| `channel` | Where the rule answers: `instagram` (default), or `facebook` for the linked Facebook Page (its post comments and Messenger messages; the Page must be connected first, else `409 page_not_connected`). |
| `trigger` | `comment`: a comment under one of your posts. `dm`: a direct message to your account. |
| `keywords` | Up to 20 words or phrases (each 1–50 characters). Case does not matter. Empty means every comment (or every message). |
| `matchMode` | `contains` (default): the keyword appears anywhere in the text. `exact`: the whole text is the keyword. |
| `mediaIds` | Comment rules: up to 50 posts the rule watches (Instagram posts, or the Page's posts for a `facebook` rule). Empty means any post. |
| `publicReply` | Comment rules: a public reply under the comment (up to 2,200 characters), or none. |
| `dmText` | The private message (1–1,000 characters). |
| `dmButton` | An optional link button under the message: `{ title, url }`, a title of up to 20 characters and an `https://` link. |
| `active` | Off pauses the rule without deleting it. On by default. |

Use **Test** (the SDK's `testRule`) to try a rule on a sample text: it says
whether the rule matches and what it would send, and sends nothing.

## How replies are sent

These follow Instagram's own messaging rules, plus a few safety limits of
our own:

- **One private reply per comment.** Instagram allows one private message in
  answer to a comment, and only within 7 days of the comment. If several
  rules match one comment, only one private reply goes out.
- **Messages within 24 hours.** A `dm` rule answers only while the person's
  last message to you is less than 24 hours old. Auto-replies never use the
  human-agent message tag to answer later.
- **Never to yourself.** Comments and messages from your own account are
  ignored.
- **At most 750 private replies per hour per account.** Past that, further
  matches are skipped (and logged) until the hour has passed.
- **Each event once.** Instagram can deliver the same event more than once; a
  repeat is ignored.

Every reply that was sent, failed or skipped is listed in the activity log
with the reason, newest first.

## Limits by plan

On Nodaro Cloud each plan has a monthly allowance of private messages
(private replies to comments and answers to direct messages; public replies
under comments do not count) and a number of Instagram accounts that can run
rules:

| Plan | Messages a month | Accounts | Rules |
|---|---|---|---|
| Free | 500 | 1 | 3 |
| Basic, Pay as you go | 2,500 | 1 | Unlimited |
| Starter | 5,000 | 1 | Unlimited |
| Standard | 10,000 | 2 | Unlimited |
| Pro | 25,000 | 3 | Unlimited |
| Business, Enterprise | 100,000 | 5 | Unlimited |

The month is the calendar month in UTC. When the month's messages are used
up, auto-replies pause until the first day of the next month; your rules stay
as they are. A rule or account beyond your plan is refused with
`403 plan_limit`.

Messages are not charged credits. Self-hosted editions without credits have
no allowance.

## From the API, the SDK and agents

- REST: [Instagram auto-replies routes](./api-integration.md#instagram-auto-replies)
  under `/v1/instagram/autoreply/`.
- SDK: [`client.instagramAutoreply`](./sdk-reference.md#clientinstagramautoreply).
- MCP: `list_instagram_autoreply_rules`, `save_instagram_autoreply_rule`,
  `delete_instagram_autoreply_rule`, `test_instagram_autoreply_rule` and
  `instagram_autoreply_activity` (see [MCP tools](./mcp/tools.md)).

## Running it on your own deployment

The connection uses Meta's Instagram login with a login configuration; the
app credentials, redirect URI and webhook are set up as described in
[Deployment](./deployment.md#2b-2-social-network-apps-optional-per-network)
and [OAuth Flow](./oauth-flow.md#instagram-standalone). The webhook lives at
`https://YOUR-DOMAIN/v1/instagram/webhook` and receives the fields
`comments`, `messages` and `messaging_postbacks` (the Instagram object),
and `feed`, `messages` and `messaging_postbacks` (the Page object, for
linked Facebook Pages).

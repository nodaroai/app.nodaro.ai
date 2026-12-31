# Deleting an account permanently (data erasure)

An administrator can erase an account and everything it holds, for good: the
answer to a person who asks for their data to be erased. Available where the
admin panel is (Business and Cloud).

Admin → Users → the user → **Access & risk** → **Delete account permanently…**

The dialog first shows, without changing anything, what would be removed,
what would be kept and why, and anything that stops the erase. To go on, the
administrator types the account's email (its id, for an account without one)
and presses **Delete permanently**. The result lists what was done, what was
kept, and any problem the check after found. It cannot be undone.

## Deleting your own account

Anyone can delete their own account: **Settings → Danger zone → Delete my
account**. The dialog says that the account and everything in it is deleted
for good, and the final button stays off until the person types `DELETE`.
Then the account is erased the same way as below, the session ends, and the
person lands on the sign-in page.

- A live subscription is cancelled at the payment provider first, at once and
  without a prorated refund.
- An administrator account, the platform owner and operators, the deployment's
  billing account, and an account holding files under a legal hold cannot be
  deleted from Settings: the person is asked to contact support.
- Only a signed-in browser session can do it: an API key, an app token or an
  MCP session is refused, and the MCP server has no tool for it, so no
  integration or AI agent can delete the account it acts for. The SDK has
  `client.deleteMyAccount({ confirm: "DELETE" })` for a signed-in app.
- The audit trail records it by account id as the person's own act
  (`actor: "self"`), without the email.
- If it cannot finish, the person can still sign in, and trying again
  carries on from where it stopped. A second request after it finished answers that the
  account is already erased.

Available where the admin panel is (Business and Cloud): the erase is part of
the Enterprise features. On the Community Edition the section is not shown; the
operator of a self-hosted install deletes accounts from their own database.

## What is removed

- **The account and everything that hangs off it in the database.** The
  account is deleted through the authentication service, and the database
  deletes every row that belongs to it: workflows, runs, library items,
  characters and other entities, sessions, settings, consents, visits, the
  signup signals (browser, device and network fingerprints) and so on.
  What the database holds is read from the database itself when the erase runs,
  so a table added later is covered without a change here.
- **Rows the account's deletion would not remove by itself:** messages the
  team sent the person, their runs of published apps and what those earned,
  templates they published, and assistant messages left on workflows that a
  shared workspace keeps.
- **Stored files:** everything in the account's own storage folders (uploads,
  clones, exports, covers, preset previews, files received through a connected
  messaging bot, a character's training set), the files its library items and
  its runs made, and its video-editor projects. A file that another account
  also uses is kept for that account. Files of 3D scenes and retained copies
  are queued for the cleanup that already removes them.
- **Copies held elsewhere:** the person's contact in the mailing tool, their
  customer at the payment provider when they never paid, trained character
  models and saved voices at the AI providers, and the access granted to
  connected social accounts (revoked at the network).
- **Anonymous visits** recorded from the browsers they signed in from.

## What is kept, and why

- **Payment records**, when the person paid: tax law requires them. The
  platform's ledger keeps each payment without naming the account, and the
  payment provider keeps its own customer, charges and invoices.
- **Legal records:** copyright complaints and counter-notices, repeat-infringer
  records, restrictions an administrator placed on content, and rights
  declarations. A rights declaration keeps what was declared; its email,
  address and browser are cleared.
- **Records that name the account by its id only**, with nothing else about the
  person: settlement ledgers of paid runs, deletion tasks the storage cleanup
  still has to run, and the administrators' audit trail.

## What stops the erase

The erase is refused, and nothing is changed, for:

- the administrator's own account, an administrator, the platform's owner and
  operators, and the deployment's billing account;
- a typed email that is not the account's;
- an account holding files that are evidence of an open complaint or under a
  restriction (close the case or lift the restriction first);
- an account with a live subscription (cancel it first);
- an account that owns an organization (transfer it or delete it first), or
  any other row the erase does not know how to remove: it is named;
- a part of what the database holds that could not be read: a count that
  cannot be read never counts as zero.

## Running it again

Before the account is deleted, sign-in is blocked so nothing new is written.
If a step before the deletion fails, the erase stops there: the account still
exists, its sign-in stays blocked, and running the erase again carries on.
Running it on an account that is already gone finishes whatever an earlier
run left, and answers "already erased" when nothing was left.

After the deletion the erase checks that the account is gone and that nothing
but the records kept on purpose still names it; whatever it finds is reported.

## Not erasable from the platform

Some services hold copies the platform has no way to delete. The result lists
them so the administrator can ask by hand: the session-recording tool and the
web analytics tool (each keyed by the account id), and the authentication
service's own sign-in log, which its own retention removes.

## The audit trail

Each erase is recorded in the administrators' audit trail by account id, with
what was done. It never keeps the person's email.

## API

Administrator-only, not part of the public API:

- `GET /v1/admin/users/:id/erasure`: the preview. Reads only.
- `POST /v1/admin/users/:id/erasure` with `{ "confirm": "<the account's email>" }`:
  the erase. A refusal answers `409` (`400` for a typed email that does not
  match) with its code: `cannot_erase_self`, `target_is_admin`,
  `target_protected`, `payer_account_protected`, `confirmation_mismatch`,
  `legal_hold`, `live_subscription`, `blocked_by_rows`, `inventory_unreadable`.
  The result's `status` is `erased`, `erased_with_problems`, `stopped` or
  `already_erased`.

For the person themself, from a signed-in browser session only:

- `POST /v1/me/account/erase` with `{ "confirm": "DELETE" }`: answers
  `{ "data": { "status": "erased" | "erased_with_problems" | "already_erased" } }`.
  `400 confirmation_mismatch` for anything but `DELETE`, `401` for any other
  credential, `409` for an account that cannot go from here (contact support),
  `503 erase_stopped` when it could not finish. At most 3 tries an hour.

The admin action is not offered through the MCP server (an MCP session is never an
administrator's) or the SDK, like the other access controls (block, quiet stop,
network block). Deleting one's own account has an SDK method but no MCP tool:
an AI agent must not be able to destroy the account it acts for.

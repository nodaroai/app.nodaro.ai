# Price list history and locks

The price list (Admin → Models, the `model_pricing` table) keeps a record of
every change, and a price an administrator sets stays as set when the platform
is updated. Available on Cloud (the editions with credits).

## What is recorded

Every change of a price-list row is recorded: its price (base credits), its
on/off switch, its tier restriction and its lock, and every row created or
deleted. Each record says when, what the row held before and after, and where
the change came from:

| Source | Meaning |
|--------|---------|
| `admin` | An administrator saved it (Admin → Models, or an installed plugin saving for an administrator) |
| `revert` | An administrator turned an earlier change back (it names that change) |
| `unlock` | An administrator chose to follow the platform's price again |
| `seed` | An update of the platform set a new price for the row |
| `system` | Anything else: a new row an update added, a model switched off automatically, a direct database edit |

An administrator's change also records who made it, and the reason when one
was given. The record is written by the database itself on every write of a
row, so no row's change escapes it. Administrators and the server read it; no
account the platform uses can add to it, change it, delete from it or empty
it: every right is taken from the signed-in role and the server's role, and
reading alone is given back, so only the database's own trigger writes it (the
database's owner aside).
One write is not recorded row by row: emptying the whole price list at once
(a `TRUNCATE` in the database) fires no row trigger; the price list's
version still moves, so every server reads the list again.

## The lock

When an administrator changes a row's price, the row is **locked**: a later
update of the platform that brings a new price for that row leaves the
administrator's price as it is. Saving a row without changing its price (for
example switching a model off) does not lock it.

The lock starts with the price list's history: a price an administrator set
before it is not locked, and a later update of the platform may move it. It is
locked the first time an administrator changes it from then on.

The lock is cleared only by the explicit action **follow the platform's price
again**: the row returns to the price the platform sets for it (when the
platform sets one) and later updates move it again.

A revert is an administrator's price decision too: it locks the row when it
changes the price, and never clears a lock.

## The price sheet (Admin → Models)

On Cloud, Admin → Models opens on the price sheet, in Hebrew or English (the
switch at the top of the page). The table of every row, where a model is
switched on or off and limited to a plan, is a link away ("All models: on, off
and plan limits"). Without credits there is no price sheet, and Admin → Models
is that table.

The list shows every price, with a search by id and a filter for video or
image prices. For each price:

| Column | What it shows |
|--------|---------------|
| Customer pays | What a run is charged at the saved price; the price as saved in the panel beside it when the two differ. For a model on the alternate route, the price the route charges, marked **Routed: the route sets the price** |
| State | **Locked** (an administrator set it) or **Set by the system** |
| Price floor | The reference figure an installed plugin reports for the price, in credits like the price. **No data** where no plugin reports one: never 0 |
| Mark | **Below the floor**, **Above the floor** (at the floor counts as above), or **No data** without a floor |

A model an administrator put on the alternate route (see
[Video route](./video-route.md)) is charged the price the route sets, not its
row's: the sheet shows the route's price, marks it **Routed: the route sets the
price**, counts the plans by it, and weighs it, not the row's own price,
against the floor for the mark. The row keeps its own price, and saving it is
not refused.

**Open** shows that price below the list:

- **Customer price**: type a price and press **Save**. The mark follows what
  is typed at once. A save is recorded in the history, and a save that changes
  the price locks it. Every whole number from 0 up to 2,147,483,647 (the
  column's own limit) is saved as typed, below the floor too: the mark is only
  a mark. A larger number is refused with a clear message (`400`).
- The lock: a locked price shows the price the platform sets for it today (or
  **No data** when it sets none) and **Go back to the price the system sets**,
  which clears the lock and returns the row to that price (a row the platform
  sets no price for keeps its price).
- **The floor beside the price**: the price typed, what the customer pays at
  the saved price, the floor, and the mark with how many credits it is below
  or above the floor.
- How many results each paid plan's monthly credits give, at the saved price
  (see [Plan yield](#plan-yield)). A price typed and not yet saved is counted
  once it is saved.
- **Price history**: each change of the price or its lock, newest first: when
  (Israel time), who (the administrator's name or address, or the system),
  from what to what, and how. **Undo** turns a change back, as
  [the revert endpoint](#admin-endpoints) does: only what that change moved
  goes back, and each part only while it still holds what the change left;
  what changed since stays (a model switched off since, by an administrator or
  automatically, stays off; a plan limit set since stays), and the page says
  which parts were left. It is offered while the price is still the one the
  change set (or, for a change that cleared a lock, while the row is still
  unlocked); a price changed again since says so instead. A change that only
  locked the row, and the change that created it (turning that back would
  delete the row), offer none. A change that deleted the row offers no
  **Undo** on this page either. A change of the switch or the plan limit
  alone is not listed here.

## Plan yield

Beside each price, the price sheet shows for each paid plan how many of that
result the plan's monthly credits give: the plan's monthly credits divided by
the price a run is charged (what the Run button shows), rounded down. For
example, a plan granting 11,000 credits<!-- credits: n/a --> a month gives 20 of
a result charged 550 credits<!-- credits: n/a -->. A free result has no count.

## Admin endpoints

All need an administrator's sign-in. The two that change a price need the same
access as saving a price in Admin → Models.

| Endpoint | What it does |
|----------|--------------|
| `GET /v1/admin/model-pricing/sheet` | Every row: `baseCredits`, `chargedCredits` (as a run is charged: for a model on the alternate route, the route's price, or null where the route lists none), `routed`, `routeBaseCredits` (for a routed model, the route's price in the same credits as the row's own, which the floor mark weighs; null otherwise), `seededBaseCredits` (the platform's price for the row, or null), `adminLocked`, `isEnabled`, `floorCredits` (a reference figure an installed plugin may report, or null) and `yields` (per plan id). With `plans` (each paid plan and its monthly credits) and `plansFrom` (`on-sale`, or `tiers` when the plans on sale cannot be read). |
| `GET /v1/admin/model-pricing/changes` | The history, newest first. `?identifier=` for one row, `?limit=` (1–200, default 50), `?cursor=` (the `next` of the previous page). |
| `POST /v1/admin/model-pricing/changes/:changeId/revert` | Turns that change back. A change of a row puts back only what it moved (its price, switch, plan limit, or a lock it cleared), and each part only while it still holds what the change left (checked by the database under the row's lock): a part changed again since is left as it is and named in `kept`. A row the change created is deleted; a row the change deleted is created again as it was; a change of a row deleted since creates the row again with the values it had before the change (`outcome: "recreated"`; only created, never written over: a row somebody created meanwhile is left, `outcome: "exists"`). A change that moved nothing an undo puts back (it only locked the row), or whose every part changed again since (two administrators undoing the same change: the second finds it undone), writes nothing (`outcome: "nothing"`, with a message; in the second case `kept` names the parts). Answers `{ data, reverted, outcome, kept }`, `outcome` being `reverted`, `recreated`, `exists` or `nothing`. Optional body `{ "reason": "…" }`. |
| `POST /v1/admin/models/:identifier/pricing/follow-seeded` | Clears the lock and returns the row to the platform's price. Answers `seededCredits` (null when the platform sets no price for the row; it then keeps its price). Optional body `{ "reason": "…" }`. |

These writes accept an optional `reason`, kept in the record: saving a price
(`PUT /v1/admin/models/:identifier/pricing`), creating or updating a row
(`POST /v1/admin/model-pricing`), switching a model on or off
(`PUT /v1/admin/model-pricing/:id/toggle`), deleting a row
(`DELETE /v1/admin/model-pricing/:id`), a revert and following the seeded
price. Switching an LLM model on or off (`PATCH /v1/admin/llm-models/:modelId`)
and an installed plugin's save for an administrator are recorded without one.
A failure of the price sheet's own routes answers a general message; the full
error goes to the server's log.

None of these refuses a price for what it is: the sheet shows figures beside a
price, and every save goes through as the administrator made it.

## For self-hosted installs

A migration that changes the price of an existing row does it with
`SELECT public.seed_model_price('<id>', <credits>);`, which leaves a locked row
alone; `SELECT public.seed_model_price('<id>', <credits>, <old credits>);`
moves the row only from that old price, so a price somebody set by hand stays
too. A new row is added with `INSERT INTO model_pricing … ON CONFLICT
(model_identifier) DO NOTHING`. The migration linter fails any other write of
a price, and a migration that deletes price rows unless it is listed with its
reason. Every running server follows a price change within about a second.

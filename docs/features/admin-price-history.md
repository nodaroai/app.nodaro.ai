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

The list shows every price, with a search by the model's name or by the
price's id, and a filter for video or image prices. For each price:

| Column | What it shows |
|--------|---------------|
| Price | The model's name, and under it the request the price is for: its size (a `1080p` size reads **1080**) and, for a video, its seconds; for anything else, what it makes (**image**, **audio**, …). A price id with a part the sheet cannot read is named by its model and the rest of the id as written; an id of no model in the model catalog is shown as the id. Two prices that read the same show their ids too |
| Customer pays | What a run is charged at the saved price, with what one price buys where the id says it (**per 10 seconds**, **per image**, **per 1,000 characters**); the price as saved in the panel beside it when the two differ. For a model on the alternate route, the price the route charges, marked **Routed: the route sets the price** |
| State | **Locked** (an administrator set it) or **Set by the system** |
| Price floor | The reference figure an installed plugin reports for the price, in credits like the price. **No data** where no plugin reports one: never 0 |
| Mark | **Below the floor**, **Above the floor** (at the floor counts as above), or **No data** without a floor |

A model an administrator put on the alternate route (see
[Video route](./video-route.md)) is charged the price the route sets, not its
row's: the sheet shows the route's price, marks it **Routed: the route sets the
price**, counts the plans by it, and weighs it, not the row's own price,
against the floor for the mark. The row keeps its own price, and saving it is
not refused.

### What an installed plugin may add

An installed plugin may offer words of its own to draw beside the prices, in
both languages. The price sheet draws them as they come and knows nothing of
what they mean:

- in the list: a name for a row, a line under what the customer pays, up to
  four columns of its own between **State** and **Mark** (a figure and a
  smaller line under it; a row the plugin says nothing of reads **No data**),
  the mark's chip (red, amber, green or grey), and a note under the list,
  which may link to an admin page (a plain path under `/admin`) or an `https`
  address, and is shown without the link otherwise;
- beside the open price, at the price in its box: the heading and the
  explanation of the second section, a figure for the **Customer pays** box and
  up to three more boxes, the words after the unit beside the price box, and
  the mark with its sentence. They follow the price as it is typed.

They take the place of the **Price floor** column, the floor's boxes and the
floor's mark described here. Nothing else changes: the names read from the
model catalog where the plugin gives none, the units, the plan counts, the
history and **Undo** are the price sheet's own in both cases, and so is the
last line of the mark, which says the mark is only a mark.

These words are shown only to an administrator who may also save prices (the
same access as saving a price in Admin → Models; that access is checked again
at most once a minute while the sheet is open). The server waits a few
seconds for them at most, keeps only what is well formed, and otherwise
answers without them: for any other administrator, without such a plugin, and
whenever the plugin does not answer in time, the price sheet shows its own
figures as described here. They never refuse or change a save.

**Open** shows that price below the list, under its name and request:

- **Customer price**: type a price and press **Save**. The mark and the plan
  counts below follow what is typed at once. What is typed is kept as a whole number of credits: a
  fraction is rounded down, and a minus, an empty box or anything that is not
  a number reads 0 at once. A point and the digits typed after it stay in the
  box while they are typed and are dropped when the typing ends, so they are
  never read as more digits of the price: 12.5 is 12. The arrow keys move the
  price by one credit. A save is recorded in the history, and a save that
  changes the price locks it. Every whole number from 0 up to 2,147,483,647
  (the column's own limit) is saved as it reads, below the floor too: the mark
  is only a mark. A larger number is refused with a clear message (`400`).
- The lock: a locked price shows the price the platform sets for it today (or
  **No data** when it sets none) and **Go back to the price the system sets**,
  which clears the lock and returns the row to that price (a row the platform
  sets no price for keeps its price).
- **The floor beside the price**: the price typed, what the customer pays at
  the saved price, the floor, and the mark with how many credits it is below
  or above the floor.
- How many results each paid plan's monthly credits give at the price in the
  box (see [Plan yield](#plan-yield)). While a price is typed the server
  counts them for it, a moment after the last key; until its answer arrives
  the counts from before stay, dimmed. While the price in the box is not the
  saved one, each plan also shows its count **at the saved price**. A price of
  0 gives 0 of them. For a model on the alternate route the counts do not move
  with the typing: the route sets what is charged.
- **Price history**: each change of the price or its lock, newest first: when
  (Israel time; **Just now** for a change of the last minute), who (the
  administrator's first name, the account's address when it has no name, or
  the system), from what to what, and how. **Undo** is offered on every change whose price
  before it is not the price now, however old the change: it puts the price
  back to what it was before that change, whatever the price was changed to
  since, and writes nothing else of the row (a model switched off since, by an
  administrator or automatically, stays off; a plan limit set since stays).
  The undo is recorded as a new change and locks the price, like any save;
  undoing back to the price the platform sets does not clear the lock. It goes
  through only while the price is still the one the page shows: when somebody
  changed it meanwhile, the price is left as it is, and the page says so and
  shows the current price. A change whose price before it is already the price
  now says **Already at this price**. A change that moved no price and cleared
  a lock is undone by locking the row again, while it is still unlocked. A
  change that only locked the row, the change that created it (turning that
  back would delete the row) and a change that deleted it offer none. A change
  of the switch or the plan limit alone is not listed here.

## Plan yield

Beside each price, the price sheet shows for each paid plan how many of that
result the plan's monthly credits give: the plan's monthly credits divided by
the price a run is charged (what the Run button shows), rounded down. For
example, a plan granting 11,000 credits<!-- credits: n/a --> a month gives 20 of
a result charged 550 credits<!-- credits: n/a -->. A free result has no count
(`null` in the answers below); the price sheet shows 0 for it.

## Admin endpoints

All need an administrator's sign-in. The two that change a price need the same
access as saving a price in Admin → Models.

| Endpoint | What it does |
|----------|--------------|
| `GET /v1/admin/model-pricing/sheet` | Every row: `what` (what the id prices, read from the id's own parts and the model catalog: `modelId`, `modelName`, `kind`, `seconds`, `resolution`, `quality`, `withReference`, `withAudio`, `unit` (one result, or a rate's unit) and `clean`, false when a part of the id is not known; null for an id of no model in the catalog), `baseCredits`, `chargedCredits` (as a run is charged: for a model on the alternate route, the route's price, or null where the route lists none), `routed`, `routeBaseCredits` (for a routed model, the route's price in the same credits as the row's own, which the floor mark weighs; null otherwise), `seededBaseCredits` (the platform's price for the row, or null), `adminLocked`, `isEnabled`, `floorCredits` (a reference figure an installed plugin may report, or null) and `yields` (per plan id). With `plans` (each paid plan and its monthly credits), `plansFrom` (`on-sale`, or `tiers` when the plans on sale cannot be read) and `beside`: the words an installed plugin offers beside the prices, or `null` without them. `beside` holds `columns` (up to four, each a `key` and a `label`), `note` (a `text`, and a `link` placed at the text's `{link}` mark, to an admin page or an `https` address), `openTitle` and `lines` (by price id: `name`, `pays`, `cells` by column key with a `value` and a `note`, and `mark` with a `tone` of `bad`, `warn`, `good` or `none` and a `label`). Every text is `{ en, he }`. |
| `GET /v1/admin/model-pricing/sheet/price` | One row weighed at a price that is not saved: `?identifier=` (the row's id) and `?baseCredits=` (a whole number in digits, 0 to 2,147,483,647). Answers `id`, `baseCredits` (the price asked), `chargedCredits` (what a run would be charged at it; for a model on the alternate route, the route's price whatever is asked; null where it cannot be priced), `routed` and `yields` (per plan id, at that charged price). Also `open`: the words an installed plugin offers beside that price at the price asked, or `null` without them: `sub`, `pays`, `paysFigure`, `figures` (up to three, each a `label`, a `value` and a `note`) and `mark` (a `tone`, a `title` and a `text`), every text `{ en, he }`. Nothing is saved. `404` for an id with no row, `400` for anything that is not an id and a price. |
| `GET /v1/admin/model-pricing/changes` | The history, newest first. `?identifier=` for one row, `?limit=` (1–200, default 50), `?cursor=` (the `next` of the previous page). |
| `POST /v1/admin/model-pricing/changes/:changeId/revert` | Turns that change back. A change of a row puts back only what it moved (its price, switch, plan limit, or a lock it cleared), and each part only while it still holds what the change left (checked by the database under the row's lock): a part changed again since is left as it is and named in `kept`. A row the change created is deleted; a row the change deleted is created again as it was; a change of a row deleted since creates the row again with the values it had before the change (`outcome: "recreated"`; only created, never written over: a row somebody created meanwhile is left, `outcome: "exists"`). A change that moved nothing an undo puts back (it only locked the row), or whose every part changed again since (two administrators undoing the same change: the second finds it undone), writes nothing (`outcome: "nothing"`, with a message; in the second case `kept` names the parts). Answers `{ data, reverted, outcome, kept }`, `outcome` being `reverted`, `recreated`, `exists` or `nothing`. Optional body `{ "reason": "…" }`. **The price alone:** with `{ "scope": "price", "ifCurrentCredits": n }` in the body, a change that moved the price is undone by its price only: the price goes back to what it was before that change, whatever it was changed to since, and only while the row's price is still `n`, the price the administrator saw (checked by the database under the row's lock). The switch and the plan limit are not written; the row is locked as any save of a price locks it. When the price is no longer `n`, nothing is written (`outcome: "nothing"`, `kept: ["credit_cost"]`, `data` the row as it is now). The one exception is a row deleted since: it is created again whole, with the values it had before the change (`outcome: "recreated"`), as any undo of that change does. A change that moved no price, or a price already what it was before the change, writes nothing (`outcome: "nothing"`). `ifCurrentCredits` is required with the scope and refused without it (`400`). |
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

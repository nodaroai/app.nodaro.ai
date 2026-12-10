# Counting visits without cookies

The admin Funnel page counts every visitor of Nodaro's own sites, not only the ones
who allowed tracking. It does so without a cookie, without an account and without
keeping anything that could name a visitor. This note says how, what is kept, for
how long, and what goes wrong when part of it is lost.

## What a page sends

Each site's pages send their steps to `POST /v1/site/step`
([the route](../api-integration.md)): a visit, a sign-in offered (and why), what
followed it (a try and the way, an error and its kind, or the window closed
with no try), the pricing opened, a service opened or used, a run stopped to ask for a sign-in, and
the run kept through the sign-in started. A body is `{ mark, service?, reason?,
signedIn? }` and nothing else.

- **The site is never sent.** The server takes it from the request's `Origin`. A
  browser sends that header itself, but anything that is not a browser can send any
  value, so a script can make up steps for our sites (see [abuse](#abuse-and-the-per-network-cap)).
  A page that is not one of Nodaro's own sites counts nothing, and a staging copy
  (`next.`) counts only on the staging backend, never on production.
- **A signed-out page sends plain text with no credential and no cookie**
  (`text/plain`, `credentials: "omit"`, `keepalive`), so the browser sends it
  without asking the server first and the page never waits on it.
- **A signed-in page may add its session** as a bearer token, without `keepalive`
  (some browsers refuse a keepalive request that has to ask first). The step is then
  counted as signed in. The app's own pricing page does this, so the account's own
  "opened pricing" step is recorded too, once a day. That step belongs to the
  account's journey and is never written next to the visitor counts.

The server answers `204` at once and counts after the answer. A crawler, a request
whose address is unknown, an install other than production and staging, a staging
page on production, and a country an administrator turned off
(`site_steps_off_countries`) are not counted.

The service and the reason come from closed lists kept on the server. A service
that is not a Tools job origin or a Tools page id is counted as `other`, and so is
a reason for a stopped run that is not on its list. Nothing is refused for it, so
a page that ships a new id before the server knows it loses nothing.

The backend writes no request line for this route to its own logs: those lines
carry the client's address, so the route logs only its warnings, and a warning
carries no address, User-Agent or key. The hosting platform and the network edge
in front of it keep their own request logs, with the address, under their own
retention; the counter neither reads nor keeps them.

## The day key

A visitor is known for one day only, as a **day key**: the first 32 hex characters
of HMAC-SHA256 under the **day salt**, over the request's address and its browser's
User-Agent.

- **The day salt** is 32 random bytes, one per environment and UTC day. The first
  request of the day makes it with `SET … NX`, so concurrent requests agree on one,
  and every request reads it back. It lives in Redis only, with a 48-hour expiry,
  and is never written anywhere else.
- **The day key is never stored next to anything that names a visitor.** Redis keeps
  it only inside the names of the keys below. Postgres never sees it.
- Once the salt has expired, nobody can make that day's keys again, from the
  address or from anything else. A key cannot be turned back into an address,
  because the HMAC is one-way. Nothing links one day's key to the next day's,
  because each day has a new salt.

## What is kept, and for how long

| Where | What | How long |
|---|---|---|
| Redis | The day salt, per environment and UTC day | 48 hours |
| Redis | "This key was counted on this row today": one key per row and day key, holding `1` | 48 hours |
| Redis | The join note: under the day key, that the visitor was counted signed out today, the reason a sign-in was offered, and the service a run was stopped on | 48 hours, written in one transaction with its expiry |
| Redis | The day key's verdict under the per-network cap: `pending` while it is decided, then `ok` (counted) or `held` (held back); one key per day key | 48 hours |
| Redis | How many new day keys a network brought today, under a network tag (HMAC under the day salt of the network: the IPv4 address or the IPv6 /64) | 48 hours, written in one transaction with its expiry |
| Redis | "This account was met": one key per account, holding `1` | 48 hours after its last write |
| Postgres | One count per UTC day, environment, site, signed out or in, mark, service, reason, country (from the network edge, `??` when unknown) and kind of device (desktop, mobile, tablet) | Kept as counts |

| Redis, **only where an administrator turned the week and month count on** | The week salt and the month salt, per environment | Until a day after the week or month ends |
| Redis, the same | "This key was counted in this week" and "in this month": one key per period key, holding `1` | Until a day after the week or month ends |
| Postgres, the same | One count per environment and UTC week or month, with the day its first browser was counted | Kept as counts |
| Postgres | The UTC days each account used a site signed in, per environment | With the account |

Every Redis key the daily counter writes expires within 48 hours of its last write. The count
tables hold counts only. No account, no address, no User-Agent and no key is in them. An
account's active days are a record about the account, kept with it and deleted with it.

Each step adds one to up to three rows: its own, the same over every reason, and
the same over every site. Each row is counted once a day per day key. The admin
page reads totals from the every-site rows and never adds the sites up. So a
visitor seen on two sites in a day is one visitor-day, not two.

## Visitor-days

The unit is the **visitor-day**: one browser on one network on one day. A person who
comes on three days counts three times. A person who changes network (from office
Wi-Fi to a phone's data) or browser within a day counts once on each. People who
share one network and one browser build count as one. These are counts of browsers
seen, not of people, and the page says so.

## Different people per week and month

A visitor-day counts a person once per day. Two things say how many different people
came in a week or a month, and neither uses a cookie or reads anything from the device.

**Accounts, exactly.** After each answered request of a browser session, the server
notes the account's UTC day in `account_active_days` (one row per account, day and
environment; a second request that day changes nothing, and each process remembers the
accounts it has already noted today). An account is known by its own id, so the count
of different accounts in a period is exact. An API token, a connected app and the MCP
server are not a person on a site and are not noted; neither is a crawler or a staging
page on production.

**Signed-out browsers, as a count.** Where the setting `site_steps_unique_periods` is
`true`, a signed-out `visit` that was counted is also counted once in its UTC week and
once in its UTC month. The period key is made like the day key, with two differences:

- its salt is random per environment and period, made by the period's first request,
  and lives until a day after the period ends;
- what is hashed is the network (the IPv4 address, or the IPv6 /64, since a phone or a
  home line changes its address inside one), the User-Agent, `Accept-Language`, and the
  two platform hints a browser sends by default (`Sec-CH-UA-Platform`,
  `Sec-CH-UA-Mobile`). None is asked for: each is in the request already.

A week's key says nothing of the same browser's key in the month or in the next week:
each has its own salt. When the salt expires, no key of that period can be made again.
Only a visit the per-network cap let through reaches this count, so the cap bounds it
too. The setting is off by default: a key that lasts a month is a longer-lived
identifier than the day key, and a deployment decides it together with what its privacy
notice says.

The two counts overlap (a person who visited signed out and then signed in is in both)
and are shown side by side, never summed.

## Abuse and the per-network cap

The counter cannot tell a browser from a script that sends the same requests, and
such a script can set any `Origin` and any User-Agent. Three things bound what it
can do:

- **A per-network cap.** One network (an IPv4 address, or an IPv6 /64) may bring
  at most 50 new visitor-days a UTC day. A day key already counted that day goes
  on counting its other steps; a new one past the cap is not counted at all, only
  added to a "held back" total that the admin Funnel page shows ("N visitor-days
  held back by the per-network cap"). Many real people can share one address too:
  above all mobile carriers, which put many phones behind one address (carrier-grade
  NAT), and offices and schools. They can reach the cap, which is why the page says
  how many were held back.
- **The cap holds under parallel requests.** A key's verdict is written first as
  `pending` and only then decided. A step that meets `pending` (a page's first two
  steps of the day often arrive together) reads the verdict again a few times,
  about 100 ms apart, after the answer has gone, and counts only once it reads
  `ok`; one that stays `pending`, turns `held` or cannot be read counts nothing.
  Sending the same new key twice at once therefore cannot slip it past the cap, and a key whose network counter could not be written counts nothing
  that day. Each held key adds one to the held-back total, once.
- **Who is capped.** Every request without a valid session, including one whose
  page says its visitor is signed in (a claim anybody can send); such a held day is
  filed under the audience it claimed, and the page shows that part apart. A
  request with a valid session, the join at sign-up and the account's own steps are
  not capped.
- **Closed lists.** A made-up service, or a made-up reason for a stopped run, is
  counted as `other`, so a script cannot add rows at will. The marks that carry no
  reason of their own (a visit, a service opened or touched, a resumed run, the
  pricing opened) accept a reason of the bounded form (a slug of at most 40
  characters) but drop it: they are counted with no reason, so no stored row keeps
  a word a sender chose.
- **A rate limit**: 60 requests a minute per network signed out, per account
  signed in.

## Joining a sign-up to its visit, as a count

The first signed-in request of a brand-new account (made in the last 24 hours) adds
one to the day's sign-up rows. Their reason says what that account's browser did
signed out on the same day: whether it was counted as a visitor, why it was offered
a sign-in, and which service a run was stopped on. The server reads this from the
join note under the request's day key.

- **Only counts are written.** The account is never written next to the visitor's
  steps. The "met" key holds no visitor data, only that this account was looked at,
  so it is not counted twice. It is set for every signed-in account that makes a
  request, new or not, so each active account's record is read once per 48 hours,
  and it expires 48 hours after its last write.
- **A staging page on production joins nothing**, and leaves the account unclaimed,
  so its first request from a production page still joins it.
- **When the account's record cannot be read**, the "met" key is handed back at once,
  so a later request can try again. Nothing has been counted at that point. Once a
  count has been tried, the key is never handed back.
- **The limits are the day key's.** The join works only on the same UTC day, and
  only from the same network and browser. A sign-up on a phone after a visit on a
  laptop, or one just after midnight UTC, counts as a sign-up that was "not
  counted" as a visitor.

## What a lost salt does

If the day salt is lost in the middle of a day (Redis restarted, or the key was
evicted), the next request makes a new one. That day's visitors then get new keys:

- Each visitor is counted once more on every row they reach again that day.
- The join notes made under the old keys are not found. A sign-up later that day
  counts as "not counted".

The error stays inside that day. It is the price of having no lasting secret:
nothing exists that could link a key back to a visitor, or one day to the next.

If Redis cannot be reached at all, nothing is counted, except that a signed-in
page's pricing open still writes the account's own "opened pricing" step (it needs
no day key). The page still gets its `204`, and the server logs one line per step
that says so. The line contains no address, no User-Agent and no key.

## Why nothing in the database identifies a visitor

- The database holds only counts, over coarse dimensions: day, site, signed out or
  in, step, service, reason, country and kind of device.
- The only value derived from a visitor, the day key, exists only in Redis, for at
  most 48 hours. It is keyed by a salt that exists nowhere else and expires with it.
- The step's site comes from `Origin`, a body with any key outside the contract is
  refused, and the service and reason are kept only when they are on the server's
  lists. Nothing a sender writes can add an identifier to what is stored.
- The network tag of the per-network cap is made under the day salt, so like the
  day key it is gone with the salt and links nothing from one day to the next.
- The account-side records (an account opened the pricing, a new account was met)
  are written apart from the visitor counts and never carry a day key.

## The consent-rate estimate

The page compares these counts with the visits recorded from people who allowed
tracking. It divides the distinct visitor-days that allowed tracking by every
visitor-day, signed out and signed in. The two sides are counted by different means,
so the result is an estimate and can pass 100%. Under 50 visitor-days the page does
not give it. The same estimate is given per country: a visitor-day on either side is
placed in the country of its first visit or step that day, and a country with under
50 visitor-days gets none.

Both sides are taken over the same days. The recorded visits go back further than
the counter, so for a range that starts before the counter's first day the visits
are counted from the day after it (a counter's first day is never a whole one). When
from when the counter counts cannot be read, no estimate is given. The collector of
those visits drops a crawler's or an automated browser's batch by the same rule as
the counter, so neither side counts programs.

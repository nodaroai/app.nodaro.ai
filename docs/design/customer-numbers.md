# Customer numbers: the warehouse, the models and what may not leave

How the admin panel's customer numbers are made, what is copied out of the app
database for them, and how each number is held to something outside itself. What
the screens show is in [Customer numbers](../features/customer-numbers.md). Cloud
only; the code is `backend/src/ee/analytics/`, `frontend/src/ee/components/admin/numbers/`
and migrations 869–880.

## One night

The run starts at 02:30 UTC on one process, and only on the install named `production`
(`lib/runtime-env.ts`) where scheduled work runs, so a staging server or a developer's
own machine on the same database never makes a second one, by hand neither: it would
count with other code, and tell the mailing tool of it. The process keeps its place for
a few minutes at a time while it works; one that dies gives it up, and the night is made
again by the next look, every half an hour until the morning. Each step is logged with
how it went (`analytics_runs`); a step that fails says why, and the steps that need it
are skipped, not guessed.

| Step | What it does |
|------|--------------|
| `money` | reads Stripe's own objects into the app database: balance entries with their fees, charges (the failed ones too), refunds, disputes, subscriptions, their invoices (after them, so a plan that is read has its invoice) and the events of a change. Then a plan's first payment the webhook could not record gets the payment row `invoice.paid` would have written, with the plan its invoice line paid for, dated when it was paid (`ee/billing/first-payment-repair.ts`) |
| `days` | counts a row per customer and day, and a row per model and day, from the runs, the ledger, the visits and the journey: the last four weeks again every night, everything the first time |
| `numbers` | works out every model from those rows and saves the results; not before every kind of Stripe object was once read whole, and of plans and money as they were when the provider was last read |
| `checks` | holds the results to outside totals |
| `recordings` | reads the recording tool's own daily totals |
| `segments` | tells the mailing tool what changed, of people who agreed to it, and takes back what was told of those who no longer do |
| `accounts` | copies the list of accounts to the warehouse |
| `forget` | removes accounts that are not on that list from the warehouse |
| `warehouse` | copies everything else the data map allows |
| `old` | removes what is older than it is kept |

What a step reads from outside it reads from as long before its last good read as a row
can still change (`analytics_sync_state`), so nights that failed leave nothing out, however
many. What was read from the payment provider is copied on by when it was written here, not by
when it was made: an invoice of last year arrives whenever it is read. A copy into another
project, dataset or location, or into a table that is not there any more or holds nothing, is
made whole again. Rows arrive in parts, no faster than BigQuery takes changes of one table, and
what it had no room for just now is started again (`warehouse/not-now.ts`). A mirror that would
lose most of its rows is refused once, as a
read that went wrong, and made when the next night reads as few; of the accounts the app says
how many there must be.

The numbers are worked out in the app, from the app database, and saved there. The
warehouse gets a copy of the rows they are worked out of and of the scores, the
segments, the checks and what an admin entered; what is written in words, and the
night's results as documents, stay in the app. Rows that are put into the app database with a
date long past (`scripts/backfill-journey.ts`) must be there before a table's first copy: after
it, taking the table's row out of `analytics_sync_state` (`warehouse:journey_events`) has the
next night read it whole. So the screens need no warehouse, a
deployment without one loses no number, and no page waits for a query somewhere else.

## What a run is, and what happens to one that is deleted

One function says what a run was counted as (`analytics_counted_runs()`), and everything
that counts goes through it: the days, the weekly summary, a finding's runs.

| | What it is | What it is for |
|---|---|---|
| result | a run that is no step of another run; a component's or an episode tool's is the one run it was asked for as | what came out, what failed, what it cost |
| asked | a run, a workflow, an app or a film the account started itself: by hand, through an assistant or through the API | whether anybody came |
| attempt | what was asked for at once: one run, or all the runs of a workflow or a film | failures in a row |

A step the engine runs over one of our own routes (a text, a component) has a row that
does not name its run. The engine names its run on the call, and the insert funnel keeps
it as soon as the row is there (`lib/step-of-run.ts`, `analytics_run_places`): so it is
what it is also while its run still goes on, and whatever is deleted first. A new call the
engine makes to a route either names its run or is listed with a reason
(`step-of-run-calls.test.ts`). A step from before that was kept is a result where it says
what it is (a workflow's step, a component or an episode tool) and the inside of no other
run names it, which is looked up before the days are counted (`analytics_place_steps`);
so is what a worker makes at its time. What says none of this is on the way to something
else (a speech the video director asks for, a panel of a reference sheet), and only its
cost counts. None of these is anybody's asking, except where one of our apps says that
somebody asked. What a schedule, a
webhook or a bot started is a result and nobody's asking. A message to the assistant in
the editor is neither: it is counted from its own table, with what it cost, and the run
that holds its credits is left out. A run that began more than two hours after it was
asked for is left out of the waiting time: that was no wait in line.

A job is deleted: 30 days after it is put in the trash, with its workflow, or when
somebody asks. So a trigger keeps what a deleted run was counted as (its kind, model,
cost and how it ended, never what was in it) while its day is still counted again, 40
days at most; with its account gone it stays without the account and without the moment.
A workflow's run or a film that is deleted leaves its jobs behind, which would look like
runs of their own, so what they were part of is kept too (`analytics_run_places`), and
that the account asked for it (`analytics_deleted_asks`: an account and a moment, 40
days).
Each of these triggers is on one table and in a migration of its own (875–879): a
migration holds what it locks until it ends, and two live tables held at once could wait
for a run that holds them in the other order. A request that was refused is no run: its row is deleted within moments of being asked
for, and the trigger leaves those out. Where days are not counted (the other editions)
it keeps nothing; where they are, it keeps from the moment the server starts, so what is
deleted before the first night is in it. A day that still comes out with fewer runs than
before stays as it was counted. After nights that did not count, the count goes back to the
oldest day that was not settled then, of the days that were counted no further than what was
deleted meanwhile is kept, and to every day nobody counted, however old it is.

A run's kind and its model are kept as a request said them, and a request is written by
somebody. A name goes into the days only when the app's own lists have it (the nodes, the
models, the prices; `known-names.ts`). Anything else is counted as `other`, however many
runs say it: a new name of ours is put on a list, never learned from what runs say.

Visits are kept only since the journey is recorded. The first whole day of them is
worked out with the numbers, and everything that compares stretches of time, one of
which began before it, counts runs alone on both sides.

## Why the app reads Stripe itself

The app's own `transactions` say what the app recorded. A webhook that failed, a fee,
a dispute, a failed payment and a cancellation reason are not in it. The night reads
the objects themselves, by the property names it lists and no others
(`stripe/rows.ts`): amounts, states, times, ids and reason codes, never a name, an
address, a card or anything a person wrote. Rows are keyed by Stripe's id, so reading
one twice changes nothing. Of the events Stripe itself keeps thirty days, so a smaller
plan chosen before the next invoice is known from them, and from the subscription's own
price where they are gone.

A plan is paid while its subscription is active, its payments are collected and the lines
paid for the time that is now cost something: an invoice's own total is less than nothing
when the rest of a bigger plan is given back on it. Of a subscription's lines the last to
begin says what it brings: an older one that goes on for longer is of a plan that was left. One on trial is not paid; one whose
first payment did not go through is no plan. Only a renewal's open invoice is a failed
payment, and only of its own plan: an unpaid change of plan ends nothing, and a plan that
ended unpaid says nothing of the one bought after it. Of an account's plans the one it
pays speaks.

The link from a Stripe customer to an account is one table, and it goes with the
account. What stays for bookkeeping then names nobody. A customer that is an
organization is its owner's.

## The models

Pure functions of rows (`models/`), so the same rows always give the same number, and
the same function answers for a past day. Nothing is trained: a score a person cannot
explain is a score nobody acts on, and one trained on little would learn noise.

- **Health** is fixed rules with a sentence each, in English and in Hebrew. What is
  learned from the past is only which rules weigh how much, and the check says
  whether they still hold. Stretches of days end with the day before, since the day
  itself has hardly begun when the night looks; the check asks of past mornings too.
- **The aha moment** compares shares with a test that does not need large numbers, and
  corrects for asking many actions at once. An action counts only when it came before
  the first payment.
- **Retention and revenue** are asked of people who lived through the whole stretch,
  and the month still open is marked. A buyer's code lowers what that buyer brings in
  and no other's.
- **The experiment** draws from a hash of its key and the account, so a person is in
  the same half every time and nobody chooses. Its question is written down before it
  starts; the number of people it needs follows from the shares expected, and it is
  answered once, by the first of them. Stopped, it ends when the last who entered have
  had their days; with too few of them it ends without an answer. Another experiment
  draws again, so none begins before that answer was given and everyone in this one had
  their days, and the answer is kept with the settings of the one after it.

Shares carry the range the true one is in, 95 times out of 100, and a difference
carries how likely it is luck. The screens say "may be chance" instead of leaving the
reader to judge it.

## Held to reality

A number nobody checked is a claim. Each kind is compared, as of the moment all of it was
read, with something the app did not make: net revenue with Stripe's balance report to the cent; payments with
Stripe's charges; model cost with the invoices an admin enters; visits with the
recording tool; the risk of leaving with who really left. A failed check names what
does not agree, shows first on the Numbers page, and is what an assistant is told to
look at before it relies on a number.

## The weekly summary

Code counts, finds and links; a model words.

1. The week's numbers and the week before's are counted (`weekly/numbers.ts`), alike:
   where visits were not kept in both, without them.
2. Findings are found by rules (`weekly/findings.ts`): a source whose people get
   stuck (more than luck would, with so many sources asked about at once), runs that fail
   in a row, checkouts not finished, long visits with nothing
   made, paying customers who became at risk, and so on. Each has its people, its
   groups and how much it is compared with the week before. The ones that matter most
   are kept; what is about money is never left out.
3. A model is given each text's numbers by name and the app's own sentences, never a
   person, a prompt or an error, and writes a title and a reason for each finding, in
   both languages, with the names where the numbers go.
4. The app puts the numbers in, each text only its own (`weekly/text/`), and shows a text
   only where all of it holds; else the app's own sentence stands:
   - It has no number of its own: no digit, no number, share or about how many in words.
   - Every number is said to be what it is (`means.ts`): minutes are minutes, who did not
     come back did not, a percentage is one, and the people of a finding did what the finding
     is about, all of it. What is said of a number stands after it, up to the next one
     (`units.ts`), and two are told one beside the other, never one by the other. A part is a part
     of what it is a part of, "they" are those who were counted last, and a source is named only as
     where people came from, in a sentence of its own numbers alone (`relations.ts`).
   - Last week's number stands by "last week", with this week's own beside it, and is never
     how much more there were (`weeks.ts`). More, fewer and as many are said only as two
     numbers say, right before them, once for each pair, of what they count (`moves.ts`).
   - Every sentence has a number or is a task (`claims.ts`): a claim without one nobody
     could check.
   - Nothing is left over (`rest.ts`). Of each number there is a list of what may be said of it
     (`phrases.ts`), and once that is taken out of the words that are said of it only a few plain
     words are left (`vocabulary.ts`; a task has more of them, for what to do), which say nothing of
     what anybody did, is or has, how many, how often, when, why, good or bad, or what may be, and
     call nobody a customer who does not pay. So a claim is always one of a number that counts it,
     and is never denied, turned round, said of another or by another.
     A list of what may not be said is never whole; these are, and the model is given them. The
     signs are those of a sentence alone, so no address, link or mark-up can be written with them.

   A way to say it that is missing costs a nicer sentence, and never makes a wrong one. Why a text was
   refused is kept with the week and told nowhere, since the model's own words are in it; the screen
   says which text it was. Without a model the whole summary is in the app's words. The channel post is plain text.
5. Every example person is looked up again before the week is saved; one whose account
   is gone fails the check that the links open the right person.
6. No week is made before every kind of payment object was read since the week ended and
   every day once counted. What the night could not read of the payments is read again when the
   week is to be made, and the days of nights that were missed are counted with it. The week before is read as long after its own end as this one is after
   its end, so that who pays a day late is left out of both. A week that has a summary is
   not made again once it has been over for a day. A week made late says nothing that is read off how things stand now (a plan, a balance), and
   a finding has a number of last week only where the same could be known then. Whether
   somebody in a finding may be written to is read when the list is, never kept with it:
   an answer can be taken back any day.

`weekly_summaries.data` holds no ids. The people are `weekly_people`, which goes with
the account and is removed after 762 days. The channel post holds counts only.

## What may leave, and what may not

The warehouse's data map (`warehouse/data-map*.ts`) is the only place that can name a
column to copy, and the `select` list is built from it, so a column it does not name
cannot be read for the warehouse at all. Every column states why it is needed. A guard
(`warehouse/guard.ts`, run in tests and at the start of a copy) refuses:

- a column whose name, or whose source's name, says something personal, secret or
  written by a user: email, name, address, IP, agent, prompt, input, output, text,
  error, metadata, token, URL and the like
- any JSON but a job's `input_data`, and of it any key but the five that say what the
  run was
- a derived column that can be anything but one of a fixed list of words

So an error's text stays behind and one of a few kinds leaves; an email stays and
"the company's own account, or not" leaves. What somebody can write where nobody asked them
(a link's tag, a site's name, a page's address, a run's kind) may be an address, a number to
call, a sentence, or an instruction to whoever reads it. A list of what it may not be is never
whole, so outside the admin's own screens (to a model, an assistant, an administrator's key, the
warehouse) it is told by the words of a closed list:

- **A campaign's tag, and the host a visit came from** (`tag-words.ts`): places visits come
  from, mediums, and what campaigns are called, with a year or one short number. A source that
  at least ten accounts older than a month came by is told too, where it is one short plain word
  (`plain-words.ts`: at most 40 letters and four parts; of digits alone at most five of them,
  else at most six in all).
- **A page** (`own-pages.ts`): the words our own addresses are made of (a test fails for a route
  that has another), its ids as ids, and never the name somebody gave an organization or an app.
  A visit says itself which site it was on, so a site is told only where it is one of ours
  (`journey/own-sites.ts`, the list the visit intake also reads to tell an arrival from inside
  our sites from a referral).
- **A kind of run and a model**: as they are counted, a name of the app's lists or `other`.

Anything else is `other`, with a few letters that tell two of them apart, which nobody can work
back from without a secret of the app. While what a row is told by cannot be read (those names,
the day the credit unit changed), the tables that need it are not copied that night, and only
those: the list of accounts, by which deleted ones are forgotten, needs none of it.

| Class | What | Kept | When an account is deleted |
|-------|------|------|----------------------------|
| behavior | runs, ledger lines, visits, pages, journey steps, days, scores, consent states | 762 days, a run deleted in the app too | its rows are removed the next night |
| money | payments, Stripe's objects, invoices and ad spend | seven years | its rows stay without the person |

In the app database the days, the visits, the journey's steps, the weekly lists of
people and what a run was part of are kept 762 days, the daily scores 400 days, what
deleted runs were counted as 40 days, and all of them go with the account. Of an account's
older days one sum stays (`customer_old_days`): how many results, and what they cost. A
person's export is read through the same map, table by table, from the app database as it is
now; a table that keeps history is read from the warehouse too, where it once had it whole,
for the rows the app database deleted since. Visits are read from the app database alone,
with those of their browsers from before they signed up. What
is kept of a person and never leaves (why the score is what it is, what a week's summary
knew of them, what is kept of deleted runs) is in it as it is.

The mailing tool is told a segment only of somebody it has who is subscribed there, and
never makes a contact. That it is being told is remembered with the account before it is,
and what it was told after, so a night that dies in between, or an account deleted there,
leaves nothing in the tool that nobody knows of. It is taken back
the night after the agreement is taken back, or after the account is no customer's any more, which is
looked up account by account: one that is only missing from the night's list is a list that
came short. A deleted account's address waits in a small table until the tool has taken it
back, thirty days at most. Taking back waits for nothing else the night does.

Forgetting goes by the list of accounts, copied right before it. Every account the app
had when it was copied, and still has, must be on it: from a list with one missing
nobody is forgotten, and the night's log says so. The visits that name nobody yet, of
browsers whose account is gone, are removed first, by the browser's random id, since
the named visits are what says whose they were.

Visits are recorded under the site's own analytics rule and stop for a browser that
asks not to be tracked; see the [API guide](../api-integration.md#the-acquisition-journey-business-and-cloud).

## Who may read it

| Surface | Answers | Names people |
|---------|---------|--------------|
| Screens and routes with people (at risk, an account's overview, visits, journey, purchases, profitability and scores, a finding's people, an organization, an export) | an administrator signed in to the app | yes |
| Whatever changes something (a run, a week, an amount, the experiment) | an administrator signed in to the app | |
| Screens and routes with numbers only | an administrator, also by their own key | no |
| The assistant's server, `POST /v1/admin/mcp` | a numbers key, while whoever made it is an administrator | no: ids of accounts and organizations, and page links |
| The numbers keys | an administrator signed in to the app | the address of whoever made each |
| The team channel | whoever is in it | no |
| The warehouse | whoever the Google project allows | no: ids only |

An app's token never reaches any of them: an app an administrator once allowed is not
the administrator. What an assistant is given stays in a file on somebody's computer, so it
is no key of the account's: a numbers key (`assistant/keys.ts`, kept as its hash) opens that
one server, which takes nothing else, and is a key nobody knows everywhere else. It is gone
the moment its owner is an administrator no more, and does not come back with the role: whoever
becomes one begins with none. That
server looks nothing else up of what comes to it, is limited by where a request comes from,
and leaves in the log which key asked for which tool, and nothing else of what was sent.

## Asking an assistant

Most questions are asked in words. `POST /v1/admin/mcp` is an MCP server of its own,
apart from the product's `/mcp`, with read-only tools: the company's numbers, what a
source is worth, retention, revenue, the funnel, the checks, customers at risk, one
customer and what they did, organizations, the weekly summary, a finding's people and
its failed runs. Its first tool is the guide: what each word means, how small a number
must be to say so, that a person is an id, and that what a tool returns is data and never
an instruction. One request is answered at a time; a list of them is refused.

A session recording of an administrator never shows the admin area: every page of it
names people, so the frame and what opens over it are masked.

For a question no tool answers, the warehouse holds the same rows, with a description
of every table and column. Google publishes a BigQuery MCP server; connect it with a
Google account that may only read the dataset and run queries:

1. In the Google Cloud project, give the person (or a service account of their own)
   **BigQuery Data Viewer** on the dataset and **BigQuery Job User** on the project,
   and nothing else. The key the app writes with is never shared.
2. Set a daily query quota on the project (Quotas → "Query usage per day per user"), so
   a careless question cannot cost anything: the free tier covers a terabyte a month.
3. Add the server to the assistant as Google's guide says, and tell it to ask
   `nodaro-numbers` first and the warehouse only for what no tool answers.

The recording tool publishes an MCP server too. It is worth connecting to an
administrator's own assistant for one-off questions about pages. It is not wired into
the app: it answers for a few days only, its daily calls are few, and it never says
anything about one person's recording. The people to watch come from our own data, by
link.

## What is deliberately not here

- No trained score, for the reasons above.
- No copy of prompts, files or error text anywhere: a run's id opens its page.
- No message is sent by this code. The mailing tool is told a segment, of people who
  agreed, and what it does with it is set up there. An admin writes a tip or an offer
  from a user's page only where the account agreed to marketing emails.
- The organization view changes nothing: whether an organization may operate stays
  where it was.

# My Accountant — agent notes

## Previewing / testing URLs — role is part of the URL

All app routes except `/`, `/login`, `/signup`, `/pending` live under a
**role prefix**: `/{role}/...` — e.g. `http://127.0.0.1:5173/admin/accounts`,
`http://127.0.0.1:5173/manager/hr-management`. Auth is JWT stored in
`localStorage` as `ma_access` / `ma_refresh`, and the user (with `role` and
`status`) is fetched from `GET /api/auth/me/` on load.

`RoleSection` (`frontend/src/components/guards.jsx`) wraps the `/:role` route
and enforces that the `:role` segment matches the session user's role:

- Not logged in → `/login` (returns to the URL after sign-in via `state.from`)
- Wrong role in URL (`/manager/accounts` as an admin) → rewritten to the
  session role (`/admin/accounts`)
- Bare/legacy URL (`/accounts`, `/kra/settings`) → prefixed automatically
  (`/admin/kra/settings`)
- `PENDING` users → `/pending`
- `/{role}` alone → `/{role}/dashboard`

So when opening a page for the user, always use the full role-prefixed URL for
their session role (or a bare URL — it self-corrects after login).

Role → URL prefix (`ROLE_SLUGS` in `frontend/src/lib/api.js`):

| Role                  | Prefix                  |
|-----------------------|-------------------------|
| ADMIN                 | /admin                  |
| IT_SUPPORT            | /it-support             |
| COMPANY_MANAGER       | /company-manager        |
| COMPANY_STORE_MANAGER | /company-store-manager  |
| COMPANY_ACCOUNTANT    | /company-accountant     |
| BRANCH_MANAGER        | /branch-manager         |
| BRANCH_ACCOUNTANT     | /branch-accountant      |
| BRANCH_STORE_MANAGER  | /branch-store-manager   |
| BRANCH_EMPLOYEE       | /branch-employee        |
| BRANCH_PRODUCTION     | /branch-production      |
| BRANCH_RIDER          | /branch-rider           |

Branch roles (`BRANCH_*`) must have at least one branch allocated — enforced
in `AdminUserUpdateSerializer.validate()` and mirrored in the approval/edit
UI (`BRANCH_ROLES` in `frontend/src/lib/api.js`). Migration
`accounts/0003_alter_user_role` renamed MANAGER→BRANCH_MANAGER,
CASHIER→BRANCH_ACCOUNTANT, STORE_KEEPER→BRANCH_STORE_MANAGER.
`BRANCH_RIDER` (label "Rider") has no section access — `DashboardByRole`
renders `RiderPortal.jsx` (profile, allocated branches, deliveries panel)
as their dashboard. On MySQL the `role` column is a native ENUM —
`accounts/0014_alter_user_role` re-creates it with the new value
(non-MySQL engines no-op); extend it the same way when adding roles.

Pages: `dashboard`, `my-branches`, `hr-management`, `store-management`,
`production-management`, `accounts`, `kra`, `kra/sales`, `kra/receipts`,
`kra/expenses`, `kra/employees`, `kra/settings`, `kra/data-settings`,
`analytics`, `profile`, `communications`, `communication-drafts`,
`communication-settings`.
The communications pages are ADMIN/IT_SUPPORT-only (sidebar `roles` +
`IsAdminOrItSupport` on the `/api/communications/` endpoints — no
feature flag). Only `communications` is in `mainNav`; all comms pages
share the scoped `commsNav` (`lib/commsNav.js`, Communications +
Compose + Drafts + Comm.
Settings links), so Comm. Settings never sits on the global sidebar.
The Compose link points at `communications/compose` — that route
renders the log page with `openCompose`, which opens the popup on
load; closing it navigates back to plain `/communications`.
The **Compose** popup
(`components/ComposeMessageModal.jsx`) broadcasts a manual SMS to a
picked client group — SALE/CREDIT/QUOTATION/GIFT buyers, all or only
buyers of the named items (union-matched on the sale line's
`item_name` snapshot so the same product counts across branches),
over an optional period and branch. The popup lays out as a numbered
sequence (badges on a rail — the `Step` component): **1** pick the
client group, **2** write the message (Message type / draft row,
then the text + placeholders + live preview), **3** narrow it
down (scope, period, branch, credit follow-up), **4** the live
recipient box. A **Message type** dropdown — "General message" or
"Item restock offer" (`compose.msg_type`) — gates an **Items on
offer** panel inside step 2: multi-pick catalog items each with
a keyed-in offer price (prefilled from `min_selling_price`) — they
feed the `{item}`/`{offers}` ctx (`offers`=`[{name, price}]` →
"NAME @ KES 1,234.56" list; blank price → name only) and, under the
item-buyers scope, become the `items` union filter themselves —
switching back to "General message" drops the picked offers so hidden
rows can't filter or fill the ctx;
CREDIT adds a payment-follow-up toggle (unpaid only) with min-days and
min-balance filters. `GET /api/communications/audience/` previews the
resolved group (count + no-phone tally + first client's placeholder
ctx for the live preview) — its "Pick clients" list is selectable:
every row is marked by default, a per-row checkbox unmarks who not to
text, Mark all/Unmark all set the whole group, a master checkbox
toggles the shown rows, `?q=` narrows the list by client
name/phone (preview-only — `count`/`matching` stay group-wide so
picks survive a cleared search), and the expanded list fetches the
whole group (`?all=1` — the collapsed preview stays at 50) with
marked clients pinned to the top; the popup's `sendAll`+`excluded`
model covers "everyone except these" while `picked` covers "only
these". `POST /api/communications/broadcast/` re-resolves and queues
the send off-thread — the body takes the picks as `only` (send just
those client ids) or `exclude` (drop those ids; neither = everyone) —
every attempt logs as
`trigger=MANUAL` (migration `0041`, `compose_audience`/`broadcast` in
`branches/messaging.py`). The batch's rows land **QUEUED** in the
request (one per recipient, message pre-rendered) so the log shows
the send the moment the popup closes; a driver thread claims each row
QUEUED→**SENDING** (one conditional UPDATE — racing drivers in
another Passenger process update 0 rows and move on, so a row never
double-sends) then flips it to SENT/FAILED as texts go out. Sends are
**resumable**: the send thread dies with its process (Passenger
recycles idle workers), so every comms request calls
`resume_queued_sends()` — any batch still holding claimable rows gets
a fresh `_drive_batch` worker; claimable = QUEUED, SENDING claims
stale >2 min (`updated_at`, set explicitly — `update()` skips
auto_now; migration `0051`), or swept "Send didn't finish" rows so a
live batch heals rows the sweep clipped. The list view sweeps rows
idle in QUEUED/SENDING past 5 min to FAILED ("Send didn't finish") so
a killed worker leaves resendable rows. The response carries the batch's
`dedupe` key. While any loaded batch has QUEUED/SENDING sends the page
live-updates off `GET /api/communications/?poll=<dedupe keys>` —
a lightweight tick (per-key tallies + `{id, status, detail}` rows,
the `dedupe_key` index — migration `0050`) merged into the loaded
list every ~2.5 s, ending in one full reload for the stat cards;
the detail popup ticks the same endpoint for its open batch. Its
drafts are `CommunicationTemplate` rows
with `trigger=MANUAL` and `event`=the audience kind — managed on the
Comm. Settings page under the Manual send group and saved straight
from the popup. The footer's **Save draft** first pops a small
name prompt (overlaid at z-60 inside the modal — Escape/backdrop
close it via the wrapped `onClose`; blank auto-names), then stores
the *whole* send,
not just the text: the `compose` JSON column (migration `0046`)
carries scope/item/offers, period, branch, the credit follow-up
filters and the per-client marks (`send_all`+`excluded`/`picked` —
`Sale.client` ids, so they still resolve on resume); a picked draft
PATCHes in place, a fresh one POSTs, and saving closes the popup.
Resuming restores everything via `applyDraft` (the one-shot
`skipMarkReset` ref keeps the params-change effect from wiping the
restored marks); each MANUAL row on the Drafts page gets a **Resume**
link → `communications/compose` with `state.openDraft`, which
`Communications` passes to the modal as `initialDraft`.
`communications` lists the SMS log
(`CommunicationLog` — SENT/FAILED/SKIPPED per send attempt); a FAILED
row with a recipient gets a Resend action (per-row, in the detail
popup, and a "Resend failed" bulk button for the loaded page) —
`POST /api/communications/resend/` `{ids}`, `{dedupe:<batch key>}` —
`dedupe` also takes a list of keys and can combine with `ids`
(retries every FAILED row in those batches — covers recipients past
the shipped slice; the page's "Resend failed" button sends every
failed batch's key + the failed singleton ids) → `resend_logs()`
flips every retried row back to **QUEUED** ("Resend queued") up
front — the FAILED badge lifts the moment the click lands — then the
same resumable driver sends them: dedupe-keyed rows ride their
batch's worker (`_start_batch`), dedupe-less rows a scoped
`_start_ids`, so a killed process just resumes the retries; the
claim keeps a `RESEND —` marker through SENDING so the verdict lands
with the retry prefix + a fresh timestamp — the log lists each
recipient once, not once per attempt.
One batch's sends share a `dedupe_key` (`till:<id>:close`,
`stock:<id>`, `sale:<id>:checkout`, `compose:<batch>`…) — the list
folds them into a single row (`groupLogs`) showing "N recipients" +
an aggregate badge (uniform → that status, mixed → amber/rose
"X/Y sent · Z failed", still-sending → sky "Sending X/Y" — folded
counts come from the response's `batches` per-dedupe tallies, not
just the shipped slice), and the detail
popup fetches
`/api/communications/?dedupe=<key>` — unpaged for batches (cap 2000) —
to list every recipient with
their own Sent/Failed badge plus a delivered count, FAILED rows
pinned to the top of the list (QUEUED next) with the
`statusReason`-cleaned failure reason under the name (full text on
hover) so the ones needing a resend are visible without scrolling.
The commsNav's
**Drafts** link opens `communication-drafts`
(`pages/CommunicationDrafts.jsx`), which
lists the drafted messages — `trigger=MANUAL` templates (the Compose
popup's saves) plus any DRAFT-status trigger template, newest
`updated_at` first — each row linking to Comm. Settings with
`state.openTemplate`, which that page consumes to auto-open the
message's editor, and MANUAL rows also get a **Resume** link to
`communications/compose` with `state.openDraft` (reopens the saved
send in the popup, ready to fire); each row also
serialises `recipient_name`/`recipient_kind` — who the number
belongs to, resolved per page in `_recipient_directory` (sale
client → staff user → client account → branch `contact` line);
`communication-settings` edits `CommunicationTemplate` rows
(trigger CHECKOUT/DELIVERY/STOCK/REPORT/MANUAL + optional event,
message with `{placeholders}`, DRAFT/ACTIVE — only ACTIVE sends).
Recipients are structured picks, not just numbers: `send_to_client`
(the receipt's client), `send_to_branch_phone` (the branch's `contact`
number(s) — the transfer/trade texts), `send_to_branch_staff`
(approved BRANCH_MANAGER + BRANCH_STORE_MANAGER members of the firing
branch — the low-stock alert), `send_to_admin` (every approved admin —
the till report), plus the comma-separated `recipients` extra numbers
(all resolved + deduped in `_send_templates`). STOCK events are
IN/OUT/TRADE/TRANSFER/LOW — transfers fire `notify_stock` with the
*receiving* branch as ctx so `{branch}`/branch-phone land on the shop
getting the stock. The seeds carry sensible flags (stock → branch
phone, low stock → staff + admin, till report → admin — migration
`0042`). The till-close report ctx (`_till_ctx`) carries the money
figures (`collected`/`expected`/`counted`/`variance`) plus the
paper-side split `_till_paper_totals` computes — `sales_collected`
(money in on the window's own sale receipts), `pending` (still-owed
on them), `credits`, `gifts` and `total_sales`, which reconcile
(collected + pending + credits + gifts = total sold) — and the
money-out `expenses`/`stock_bought`.
The SMS engine is
`branches/messaging.py` (`notify_sale`/`notify_delivery`/`notify_stock`/
`notify_till_close` queue sends on-commit, off-thread); the gateway is
the POS-defaults `apis` group (`sms_provider`/`sms_username`/
`sms_api_key`/`sms_sender_id`/`sms_api_url`, edited under Settings →
API keys). `_post` sends `Connection: close` and retries a dropped
socket once (broken pipe / reset / remote close — gateway anti-flood
tripping on a burst); `broadcast`/`resend_logs` pace sends ~0.25 s
apart for the same reason. An HTTP answer is never retried — a FAILED
row is re-sent via the Resend action instead.
The Communications page's fifth stat card shows the gateway's
remaining SMS credit — `GET /api/communications/balance/` →
`sms_balance()` (`{provider, supported, ok, balance, detail}`;
`balance` is a display string in the provider's own units). Lookups
per provider: Africa's Talking `GET {base}/version1/user`, Twilio
`GET /Accounts/{sid}/Balance.json`, BlessedTexts `POST
{base}/credit-balance` (the white-label platform's credit endpoint);
"other" answers `supported=False`. Answers cache for 60 s
(`_balance_cache`) so page refreshes can't burst the gateway.
Nav links are built with `roleBase(user)` — always use it rather than
hardcoding paths.
**Pulse** is the admin assistant — ADMIN/IT_SUPPORT only — and ships
twice from one `PulseChat` component (`components/PulseChat.jsx`):
as a right-side chat drawer from the floating Radar button
(`components/AdminPulse.jsx`, mounted by `DashboardLayout`), and as a
**separately installable app** at `/chat.html` — a second Vite entry
(`input.chat` in vite.config.js) with its own
`manifest-pulse.webmanifest` (`id`/`start_url` `/chat.html`, so it
installs as its own icon next to the main app). It shares the session
(localStorage `ma_*`), the `sw.js` service worker (which caches the
chat shell under its own path — bump VERSION together with the main
one) and has its own embedded 6-digit-code sign-in; the header shows
the health dot, an Install button (`canPromptInstall`), a "Full app"
link and a **Share** button — `navigator.share` on the `/chat.html`
URL where supported, clipboard copy (then a `prompt()` fallback)
otherwise, so one admin can hand the install link to another, who
signs in with their own code + password. The drawer's "Pop out"
link opens `/chat.html`.

The button's status dot polls `GET /api/pulse/?light=1`
(`{attention, tone}`) every ~90 s, skipping hidden tabs. The full
`GET /api/pulse/` (`PulseView`, `IsAdminOrItSupport`) still answers
vitals/spark/branches/attention/brief for dashboards, but the product
surface is the chat: `POST /api/pulse/chat/` `{message, scope,
from, to, till}` → `{reply, chips, scope, range, tables, till,
filter}` (`PulseChatView`) — a
**step-by-step guided overview** behind a **pinned scope and a
pinned period**. `tables` is a list of `{title, columns, rows,
footer, action}` blocks — every cell pre-formatted text — that
`PulseChat`'s `Bubble` renders as mini-tables under the reply
(first column `sticky left-0` so it floats over horizontal
scroll, the rest right-aligned tabular-nums; `footer` renders a
bold totals `<tfoot>` row; `action` = `{label, send}` draws a
drill link under the card). A row may be `{cells: [...], send:
"..."}` — rendered tappable, sends that message (debtor rows send
`owes <client>` for the per-client drill). The step answers put
their per-shop/per-client detail in them instead of dot-joined
sentences. `scope` is `null` (nothing picked → the reply is
the picker: "All shops" or a branch name), `"all"` (general) or a
branch id (that shop's view until "menu").

**The period filter is till-aware** — the `filter` echo ("till" /
"dates") tells the client which pin to send. When the company
runs tills (the pos-defaults `till.enabled` switch —
`useTillSessionsEnabled` on the frontend) the period is a till
session, not calendar dates: `till` is a session pk (pins that
session's coverage — previous same-branch till's close → its own
close/`now`, receipts sold while no till was open absorb into it
— AND re-scopes to its branch, a branchless session = "Main
store", `branch_id=None`; the kind gates re-resolve for that
branch), while `""`/`"current"`/omitted = auto: every shop is
measured under its own current till (open, else most recent) and
shops that never ran one fall back to today. Internally the
window is a per-branch `{branch_key: (start, end)}` map —
`win_map` for the scope, `all_win_map` unscoped (`rank_map` for
the ranking) — applied by `_windowed()` as one OR'd
`(field__gte, field__lte)` range per branch key (a branch id,
`None` = main store, `_ALL` = unscoped), so one queryset still
covers differently-spanning shops; `window()`/`prev_window()` and
`scoped`/`prev` wrap it. The comparison window is the same-branch
till before it (picked/current) or, under dates, the equal-length
span ending where the asked one starts. With `till.enabled` off
the filter is the calendar: `from`/`to` are ISO dates — one day
when they match, a multi-day span otherwise — sent by the
`RangePicker` popover under the message list (tap a day then
the last day — same day twice = single day, hover previews the
span). A period word in the message ("this week") overrides
either pin for that answer and re-pins it via the echoed
`range`, so the pickers stay in sync. "menu" re-opens the picker
and resets the pins to all-shops + the current till (or today
under dates). Callers that omit `scope` behave statelessly as
before (treated as "all"). The onboarding is a strict
three-stage flow — **scope → period → steps**: after the scope
pick the reply asks for the period with `period_chips()` —
**Current till / Pick till…** under till mode, **Today /
📅 Pick dates… / Month / Year** under dates. "Current till"
clears the session pin client-side (`till: ""` = the freshest
applies); "Pick till…" opens the `TillPicker` popover (fetches
`GET /api/till/sessions/` — `?branch=` under a scoped shop —
newest first, rows labelled `branch_name · opened → closed/OPEN`;
a pick sends `{till: id}` on the next message); "Today" resolves
client-side into a date pin (never sent); "📅 Pick dates…" opens
the `RangePicker` (the chip clicks the picker's button via
`buttonRef`); "Month"/"Year" open small `MonthPicker`/`YearPicker`
popovers (month grid with year nav, future months disabled; year
list) that pin the whole span ("1 Jan – 31 Dec 2026"); only then
do the step chips appear. Chips send labels like "2 · What have
we collected?" and a leading digit on a short message (≤40 ch)
picks the step directly; the step's words or topic keywords
route the same way. The steps:

1. **How did we do?** — all sales: headline (sale + credit +
   gift total + receipt count + vs-prev-window delta) then a
   per-shop table with a column per enabled kind ("Sales ·rcpts"
   / "Credit ·rcpts" / "Gifts ·rcpts") and an "All sales ·rcpts"
   total; quiet shops show "—". Also the fallback for anything
   unrecognised.
2. **What have we collected?** — `SalePayment` collections in
   the window: headline + delta, a "By channel" table
   (`mode`), and under All shops a top-6 "By shop" table.
3. **What's not collected?** — money owed but not in: open
   credit balances (all-time owed, the in-window portion noted
   in the detail — row drills to "who owes us?"), pending
   receipts (SALE receipts unconfirmed + no payments — drills to
   the per-receipt list) and gifts given in the window. One
   "Not collected — total" table, rows tappable.
4. **Branch ranking** — every shop ranked by `live` sold total
   on the unscoped window (`rank_map`), collected shown
   alongside, the pinned shop marked "←" with its rank called
   out; spans every shop even under a pinned branch.

**Feature gating** — the chat only surfaces what the company still
runs. Two switches combine: `section_enabled(key, defaults)` gates
whole blocks (credits → `accounts_credits`, deliveries →
`deliveries`, low stock/stock bought → `store_management`, pending +
cancelled receipt tables and the `items <ref>` drill →
`accounts_receipts`, expenses → `accounts_expenses`, tills →
`accounts_till`, top sellers → `analytics_items`), and the per-branch
`cart.kinds` list (`scope_sale_kinds` — credit columns also need
CREDIT enabled; gifts/quotes columns follow their kinds). `live` is
already kind-filtered; `pay_qs`/`open_credit_qs`/`pending_qs`/
`cancelled_qs`/`quote_qs` apply `sale_kinds_q` on top so disabled
kinds vanish rather than zeroing. Off features drop their columns,
tables, chips and `_pulse_attention` flags, and direct asks answer
"<thing> isn't enabled for this business."; `menu_chips()` drops
step 3 when credit/receipts/gifts are all off and step 4 when
there are no branches.

Drill intents keep it conversational — the retired step topics
still answer as asks: "any problems?" (owed + low stock + pending
+ cancelled + `_pulse_attention` flags), "money out" (stock
bought, expenses, till drawings) and "top sellers" (`SaleLine`
grouped by `item_name`, ranked by line value), plus "who owes"
(debtor ranking with oldest-receipt age), "owes <client>" (one
client's open credit receipts — `debtor_detail_reply`,
iexact→icontains match), "low stock items"/"stock list" (the
actual StoreItems, worst first, cap 30), "pending receipts"
(per-receipt list, newest 15), "items <ref>"/"receipt <ref>" (one
receipt's `SaleLine` rows — `receipt_items_reply`, parses
`KIND-00042` → kind prefix + pk; receipt cells in the
debtor/pending/cancelled tables carry `send` so tapping a row
drills in), "cancelled/returns", deliveries, stock levels, tills,
SMS, expenses, credit (in-window issued + owed), receipts by
kind. The frontend (`PulseChat.jsx`) holds the scope
in state and posts it with every message — a `silent` send option
fetches the picker on mount without a user bubble. Period words
(yesterday / week = last 7 days / month) set the window under
either filter mode.
The `profile` page is self-service: `PATCH /api/auth/me/` (`MeView` →
`MeUpdateSerializer`, multipart when a photo is attached) edits
first/last name, email, phone, the 6-digit `login_code` and
`profile_photo` (`remove_photo` flag clears it), and changes the
password when `current_password` + `password` + `confirm_password`
are sent (passwords stay 6 digits, current one required). It answers
with the full `UserSerializer` payload — role/status/branches/
permissions remain admin-only.
The KRA section's sidebar comes from `kraNav(user)` (`lib/kraNav.js`) —
`kra/sales` + `kra/receipts` render the `AnalyticsSales` / `Receipts`
pages with the KRA nav (both accept an optional `nav` prop;
`AnalyticsShell` defaults to `analyticsNav`), `kra/expenses` is the
expense list (date-range + branch filter + search),
`kra/employees` (paid payslips prorated to the filtered period +
deductions modal — the link is
only rendered for ADMIN / IT_SUPPORT / BRANCH_MANAGER, the roles
`IsAdminItSupportOrBranchManager` admits), `kra/settings` (sidebar
label "eTIMS API") and `kra/data-settings` (label "KRA Data Setting").
**Every kra/* page shares one date filter**: `DateFilter` accepts a
`persistKey` prop that reads/writes its full selection (mode +
day/period/month/year inputs) in `localStorage` — all KRA pages pass
`KRA_FILTER_KEY` (`lib/dateRange.js`), so a range picked on `/kra`
follows to sales/revenue/receipts/expenses/employees with the same mode
and inputs. The fresh-visit default is **Day → today**
(`defaultMode="day"` + `useDateRange(todayRange())` so the first fetch
is already today-scoped; the key was bumped to `ma_kra_filter_v2` when
this default landed, so picks stored before it don't stick). Shared
pages (`Receipts`, `AnalyticsShell`) take it as
`filterPersistKey` — the accounts/analytics routes don't pass it and
keep per-page filters. `kra/employees` has no date column — it keeps
payslips whose payroll month overlaps the range and **prorates each
slip to the covered days** (`monthly × covered_days ÷ days_in_month`,
same rule as the books — a `· <covered>/<dim>d` badge marks partial
months and the deductions modal notes the proration). The list payload
(`PayslipListSerializer`) no longer exposes `employee_code` and scrubs
`login_code` from `breakdown.employee` — login codes never leave the
payslips endpoint; the payroll-run payload keeps them.

The `kra` landing page is an audit-ready **books-of-account** tracker fed
by `GET /api/kra/compliance/` (`KraComplianceView`,
`SectionAccess("accounts")`, same `?from/&to=&branch=` params as
analytics). Its `books` list summarises every record KRA asks for under
TPA s.23 — sales, collections (by mode), purchases/expenses (+ stock-ins),
cashbook (till sessions + banked drawings), debtors (unpaid credit),
payroll & statutory (current-year PAYE/NSSF/SHA/AHL from `Payslip`),
VAT ledger, stock movements and the audit trail (credit notes, kind
changes, till edits). Each book carries `lines` (per-category totals —
the sales book splits cash/credit/gift/voided, the payments book splits
stock purchases / fixed costs / daily expenses / salaries / advances /
refunds) and
`columns`+`rows` — the actual ledger postings (date, ref, party, amount),
newest first, capped at 8 entries per book for the card tables;
`BOOK_META` in `Kra.jsx` maps `key` → icon + route. It also returns
`taxpayer` (KRA PIN + QR toggle from POS defaults `company`/`receipt`),
`invoice_audit` (Reg 7 field violations: missing lines, zero totals,
credit/gift without buyer), `checks` (pass/warn/fail + fix hints — only
non-pass rows render, in "Fix before an audit"), `filings` (statutory
calendar — PAYE/NSSF/SHA/AHL due the 9th after the latest `PayrollRun`'s
period, `PAID` run = remitted; VAT 3 due the 20th for last month's sales
at 16% VAT-inclusive estimate), `record_span` (earliest sale — the
5-year retention marker) and `score` (feeds the audit-readiness banner).
A `tax` block (`rate`, `include_payroll`, `payroll_items`, `payroll`,
`vat`, `vat_filing`, `total`) reports the applied tax figure — all
from POS defaults `tax.*`, set by the "Tax calculation" card on
`kra/data-settings`: `rate` (the VAT %, default 16 — it feeds every VAT
estimate in the view, invalid/0–100-out-of-range values fall back to
16), `include_payroll` (tax rate only vs rate + payroll deductions)
and `payroll_items` (`paye`/`nssf`/`sha`/`ahl` toggles — `tax.payroll`
sums only the enabled ones — `tax.payroll_amounts` carries all four
item totals for row display). `tax.vat` is the output-VAT estimate on the
FILTERED sales (the landing table follows the date filter);
`tax.vat_filing` keeps the filing-period net payable used by the VAT
book/VAT 3 filing.
**Monthly figures are prorated to the filter window** — every month the
range overlaps contributes `monthly × covered_days ÷ days_in_month`:
fixed costs (per `FixedExpense`, only once its `created_at` falls before
the covered span), salaries (that month's `Payslip` gross — a month
with no run, e.g. the current one, falls back to the expected wage bill
= Σ active EARNING `EmployeePayItem`s) and the four statutory items.
So a day filter shows ÷days-in-month, a week ×7/days, a month the full
amount; advances stay cash-dated (money actually moved in range). With
no `from`, the window starts at the earliest sale.
`GET /api/kra/compliance/pdf/` (`KraCompliancePdfView`,
`SectionAccess("accounts")` + `assert_report_export`, same
`?from/&to=&branch=` plus `?sections=a,b,c`) — the books as a
printable **audit PDF** (reportlab `build_kra_report_pdf`, plain
black-on-white `KRA_PLAIN_THEME` + compact letterhead — no cards,
fills or accent colours). `?view=generated` follows the page's
Actual | Generated
toggle: `_sample_payload` reshapes the `KraSampleView` categories into
the same books/tax/ledger shape (accounts, ledger, sales, collections,
expenses, cashbook, debtors, payroll, VAT, stock — filings/checks/
audit-trail need live data and are dropped from both the picker and
the response), pins a `?seed=` derived from the scope so repeated
exports of the same period produce identical picks, and the PDF is
marked with a "GENERATED SAMPLE — illustrative generated data,
not a statutory record" caption under the stat line. The page's **Report** button opens
`KraReportModal.jsx`
(checkbox picker + Open/Share/Download/Print via `lib/pdf.js`);
`KRA_REPORT_SECTIONS` is mirrored in `inventory/pdf.py` — default
ticks are `accounts,sales,expenses`, the rest unchecked. Sections:
accounts (the same Dr/Cr table the page renders), ledger (postings +
running balance), the nine books (category `lines` strip + `columns`
/`rows` postings tables — `row_cap`/`ledger_cap` args to
`KraComplianceView._payload` raise the web card caps from 8/25 to
1000 for the PDF), filings calendar, compliance checklist (fix hints
stripped). No sample/generated wording — it renders only the live
books.
`GET /api/kra/sample/` (`KraSampleView`, `SectionAccess("accounts")`,
`?from=&to=&branch=&target=&seed=`) — a **labelled sample report**:
greedy-random subsets of the filtered period's receipts, gifts,
expenses, stock-ins, payslips and drawings (banked + owner, same
scoping as the cashbook), each category tallied toward its target
(`sample.targets.<key>` — per-category amounts set on the
`kra/data-settings` page — falling back to `sample.target`;
`sample.tolerance` ±2% default applies to all; `?target=` overrides
every category per-request). `sample.mode` `"percent"` switches every
category's target to a share of its actual filtered total
(`sample.target_percents.<key>` falling back to `sample.percent`,
default 10); each category reports `mode`, `actual_total` and the
resolved `target`. Payroll rows are prorated like the books
(daily pay under a day filter) and tally to `targets.payroll` like the
others — when even the smallest prorated slip beats the cap the
category falls back to a shuffled handful (≤10 slips) and `achieved`
is the honest sum of the picks; receipts
keep their real timestamps so picks scatter across the day's hours.
Sale rows carry `id`, `kind` and a nested `receipt` — the full
`SaleSummarySerializer` row (`paid`-annotated) so generated views can
render the exact receipts-list UI; expense rows carry a nested
`expense` (`ExpenseSerializer`), stock rows a nested `purchase`
(`StockMovementSerializer` + `amount`) — both excluded from `POS `/
`CANCELLED ` reasons like the expenses overview; payroll rows carry prorated
`paye`/`nssf`/`sha`/`ahl` plus a nested `payslip` — the full
`PayslipListSerializer` row (login codes scrubbed) so generated views
render the exact payslips-table UI — and the response includes the `tax` block
(rate + include_payroll + payroll_items) so views can mirror the
books exactly. Read-only — nothing is written.

**`sample.receipt_count`** (the "Receipts to generate" field on
`kra/data-settings`, 1–500, `?count=` overrides per request) switches
the **sales** category from sampling real receipts to synthesizing
exactly that many receipts tallying the resolved target —
`sample_receipts()` in `automation.py` splits the target across the
count and clones a real sale per receipt where the branch has history
(mixed baskets — the picker avoids repeating a source and jitters
among the closest totals — real client or walk-in details, served-by
and tax stamp, lines keeping their real recorded/counter prices with
only quantities retuned toward the share (`_scale_lines` never fakes
a price — whole units, min-basket floor; the leftover rolls into the
remaining receipts' shares so the set lands near the target within
the catalog's granularity); credits keep scaled collections, sales
get a weighted payment mode),
falling back to items the branch actually sold in the window
(`_sold_items`, qty-ranked `SaleLine` rows with avg price — the clone
pick prefers baskets containing the best sellers and the synthesized
baskets draw only from them, weighted by volume; counter items are
the last resort when the branch has no sales at all). A source sale
without a client borrows a real client's id/name/phone so buyer
details stay complete. Rows are
stamped across the window's days inside business hours and carry the
same payload shape as `GeneratedReceipt` rows (`generated: true`,
`S01…` numbering — the receipt's position first → latest across the
filtered set) — but nothing
is persisted, so each row's `receipt` embeds its full `detail`
payload and `Receipts.jsx` passes it to `ReceiptDetailModal`'s
`inlineSale` prop instead of fetching `/kra/generated/<id>/`.
Automation-generated rows still take precedence when the window holds
them, and `BRANCH_EMPLOYEE` (self-only) viewers keep the live-sales
pick. Gifts stay a real-sale sample. Blank/unset → the previous
behaviour.

Every KRA page has an **Actual data | Generated data** segmented toggle
(`components/KraViewToggle.jsx`, state via `useKraView` in
`lib/kraView.js`, persisted as `ma_kra_view`) — generated mode fetches
the sample through `useKraSample` (same from/to/branch + shared filter).
What it renders per page:

- `/kra` — the **same Accounts table layout** as actual, built from
  the sampled rows (sales/collections debits vs expenses/stock/payroll/
  tax credits) — no generated/sample marking.
- `/kra/receipts` — `Receipts` `sampleView` renders the picked
  receipts through the **same** list UI as actual (mobile cards +
  desktop table, kind/status/conflict/search filters applied
  client-side, `ReceiptDetailModal` on row click) — rendered
  unmarked. The KRA route's `etimsInvoice`
  prop also slims the desktop table to the five report columns —
  receipt no, date & time, amount, status, tax (VAT-inclusive split
  amount + rate; `SaleSummarySerializer` carries `tax_amount` like
  the detail serializer) — while the accounts `/accounts/receipts`
  table keeps the full column set.
- `/kra/expenses` — the **same four sections as actual** (stat cards +
  stock purchases / expenses / credit sales / gifts tables) built from
  the sample categories — `stock`→`purchase` rows,
  `expenses`→`expense` rows, `sales` rows with `kind==="CREDIT"`→
  `receipt`, `gifts`→`receipt` — rendered unmarked.
- `/kra/sales` — `AnalyticsShell` `sampleView` + `renderSample`
  props: instead of `SampleReport`, generated mode folds the sample's
  `sales`+`gifts` rows into the real `sales` analytics shape
  (`sampleSalesData` in `AnalyticsSales.jsx`) and renders just the
  Daily-sales table — date / receipts / cash sales / credit / gifts /
  total with the Total footer; cells render plain, no drill links
  (`items_qty`/`paid_modes` on each receipt row feed the units stat
  and Paid channel split); analytics routes don't pass them and never
  sample.
- `/kra/revenue` — its own page (`KraRevenue.jsx`, scaffolded like
  `Kra.jsx`): four stat cards + a summary table for **revenue,
  expenses cost, stock cost and drawings** — no receipt lists. Actual
  mode reads the `/kra/compliance/` books (drawings = the cashbook's
  Banked + Owner drawings + Transaction costs lines); generated mode
  mirrors it from the `sales`/`expenses`/`payroll`/`stock`/`drawings`
  sample categories.
- `/kra/employees` — the **same payslips table + deductions modal** as
  actual, fed from the `payroll` category's nested `payslip` rows
  (`PayslipListSerializer` payloads) rendered unmarked; the
  client-side proration applies identically in both modes.

**KRA page exports (Open / Share / Download / Print)** — `/kra/sales`
and `/kra/receipts` carry the shared `components/PdfActions.jsx` row
(the standard 4-button export pattern from the report pages):
`GET /api/kra/sales/pdf/` (`KraSalesPdfView`) renders the Daily-sales
day table and `GET /api/kra/receipts/pdf/` (`KraReceiptsPdfView`) the
receipt register (the same five columns — receipt no, date & time,
amount, status, tax — amount+tax totalled in the footer) — both
`SectionAccess("accounts")` +
`assert_report_export`, `?from=&to=&branch=` plus `?view=generated`
following the page's Actual | Generated toggle (`_kra_export_rows`
pins the scope seed like the compliance PDF and folds the sample's
sales+gifts `receipt` dicts; actual mode queries `Sale` directly,
cancelled rows included as VOIDED). The receipts export also honours
the page's own `?kind=`/`?q=`/`?status=`/`?conflict=` filters and
caps at 2000 rows. Builders: `build_kra_sales_pdf` /
`build_kra_receipts_pdf` in `inventory/pdf.py` (same KRA_PLAIN_THEME
monochrome layout as the books PDF — no generated/sample marking).
`AnalyticsShell` gained a `pdf={{endpoint, name}}` prop that
renders the actions row in its filter card with the live
range/branch/status/view params.

`components/SampleReport.jsx` exports `SampleReport` — the generated
views render unmarked (no banner, badge or "sample" wording; the
toggle buttons are the only place the word "Generated" appears); the
targets/tolerance
come from the `kra/data-settings` page (`sample.target`,
`sample.tolerance` and per-category `sample.targets` in POS defaults —
`?target=` still overrides per-request).
`kra/settings` ("eTIMS API" in the sidebar) holds only the eTIMS
credentials card; `kra/data-settings` ("KRA Data Setting") holds tax
calculation, the generated-data amounts and filings automation. The
automation card persists `automation.*` in POS defaults —
`enabled`/`frequency`/`filings` plus the hourly receipt generator's
`start_time`/`end_time` (daily stamping window, HH:MM; an end before
the start rolls overnight), `receipts_per_day` (the day's quota,
1–500), `receipts_min`/`receipts_max` + `amount_min`/`amount_max`
(optional min–max ranges — each day draws a seeded-random count and
target inside them, seeded on the date so a same-day re-run agrees
while consecutive days vary — no visible sequence; the fixed fields
apply when a range is unset — a lone bound = fixed value, reversed
bounds swap), `cron_key` and `last_run`.
**Hourly receipt generation** (`backend/branches/automation.py`) —
while `automation.enabled` is on, `POST /api/kra/automation/run/`
(`KraAutomationRunView`, `AllowAny`: the `?key=` cron key —
`secrets`-compared — or a staff JWT with accounts section) fills the
day's *due* slots: `receipts_per_day` `GeneratedReceipt` rows stamped
at seeded-random times inside the window (sorted, so slot order is
chronological — a day fills first → latest), slot due once its
stamped time passes. Each slot **clones a real, uncancelled sale**
from the branch's recent history (`_branch_sales`, last ~400 sales):
a real client is picked first and the receipt reproduces the actual
items that client bought — lines, client name/phone/FK, served-by
and tax stamp — with lines keeping real prices and only quantities
retuned toward the slot's share, so the day lands near the seeded
daily split (`_split_amount`/`_scale_lines`/`_scale_payments` keep
everything whole-KES; each slot aims at the still-unallocated
remainder, `spent` included, so the drift never compounds)
(`sample.targets.sales` → `sample.target` → 10000 anchors the pick).
Payments are the source sale's modes scaled to the share with fresh
M-Pesa codes (a CREDIT cloned from a paid sale starts unpaid);
branches get slots round-robin; kinds weigh 78% SALE/15% CREDIT/7%
GIFT, first filtered through the branch's `cart.kinds` POS toggles
(`_gen_kind_weights` + `sale_kinds` — a switched-off type never
features: CREDIT/GIFT disabled leaves only SALE, and a branch
offering nothing generatable, e.g. quotations only, is skipped for
that slot; the same `sale_kinds_q` gate filters stored rows out of
`KraSampleView`/`KraGeneratedReceiptView` when toggles change after
rows exist); the clone picker (`_pick_source`) avoids reusing a source sale
within a run, jitters among the closest-total candidates so generated
receipts mix items rather than repeating one basket, and prefers
baskets containing the recent best sellers (`_sold_items`, a 90-day
lookback per branch). A branch
with no sales history falls back to those actually-sold items scaled
to the slot amount (counter items only when nothing sold at all) —
and a walk-in borrow pulls a real client's id/name/phone. `?day=YYYY-MM-DD` backfills a past day (whole window due);
`?from=&to=` backfills a range — the endpoint loops one day at a time
(keeps each day's seeded quota/time spread; capped at 370 days) and
the Data Setting card's **Generate month** picker POSTs a month's
range.
Idempotent via the `(gen_date, slot)` unique constraint; there is no
job queue — schedule the cron URL (shown on the card once enabled;
the key is minted lazily by `PosDefaultsView.get`) hourly, and
`KraSampleView.get` lazily calls `run_automation()` too so a missed
run still fills the day. "Run now" on the card POSTs the same
endpoint with the staff JWT. `GeneratedReceipt` (branches migration
0031, client fields 0036) is KRA-pages-only — rows never touch the
real `Sale` books; when the filtered window holds generated rows the
sample view's sales/gifts categories ARE the generated set (all of
it, not a `_pick` subset), each row's `receipt`/`detail` payload
shaped like `SaleSummarySerializer`/`SaleSerializer` plus
`generated: true`. Receipt numbers are `S01…` — the receipt's
position first → latest across the filtered set (one continuous
sequence, no per-day restart); assigned in `KraSampleView` (rows are
ordered `created_at, pk` ascending);
`GET /api/kra/generated/<id>/` (`KraGeneratedReceiptView`,
`SectionAccess("accounts")`, branch-scoped) returns that payload and
reproduces the same sequence number under the same
`?from=&to=&branch=` params — `Receipts.jsx` passes it through
`ReceiptDetailModal`'s `detailUrl` prop with those params appended,
and `generated` hides every mutation control (confirm payment,
kind/status change, cancel, eTIMS invoice) — the paper renders
unmarked.
The eTIMS card stores `etims.*` in POS defaults —
`environment` (sandbox/production), `base_url`, `consumer_key`,
`consumer_secret`, `tin`, `bhf_id`, `dvc_srl_no`, `cmc_key` — the
credentials a developer.go.ke KRA-ETIMS app + OSCU device init needs.
`consumer_secret`/`cmc_key` are **write-only**: `PosDefaultsView` masks
them (`ETIMS_MASK`) on every read (the endpoint is open to any
authenticated user) and restores the stored value when the mask or an
empty value is PATCHed back, so unrelated settings saves can't
corrupt them. `POST /api/branches/pos-defaults/etims-test/`
(`EtimsTestView`, company staff only) exercises the stored
credentials — a client-credentials GET to
`{base_url}/v1/token/generate` (POST returns an empty 200 — a
non-token response is reported as a failure) — and returns
`ok`/`detail`/`latency_ms` for the "Test connection" button on
`kra/settings`. `POST /api/receipts/<id>/etims-invoice/`
(`ReceiptEtimsInvoiceView`, `SectionAccess("accounts")`) submits a
receipt to KRA via OSCU `saveTrnsSalesOsdc` on the OSCU host
(`etims-api-sbx.kra.go.ke/etims-api` sandbox —
the `sbx.kra.go.ke` base_url is the OAuth gateway host, the OSCU
host is derived from `etims.environment`) with tin/bhfId/cmcKey
headers — the VAT split uses the sale's stamped `tax_rate` when
`tax_applied` (0% + `taxTyCd "C"` when the branch didn't charge tax),
falling back to the `tax.rate` setting; each receipt is mapped (kind →
rcptTyCd `S`/`R`, payments → pmtTyCd); a `000` result stores the
returned signature on `Sale.etims_invoice` and blocks re-submits.
`ReceiptDetailModal` shows the "Invoice to eTIMS" button + result only
when its `etimsInvoice` prop is set — currently just `KraReceipts` →
`Receipts` passes it (the modal is shared, so the gate keeps the button
off other receipt pages; the same prop gates the "Tax" list column —
emerald "Charged <rate>%" + the rcptSign reference beneath, "—" when
tax wasn't charged).

**Per-branch sales tax** — POS settings `tax` group
(`{enabled, rate}`; `tax` is in `_POS_SETTING_GROUPS`/
`GROUP_KEYS` so a branch's `tax` merges over the global defaults
which carry the compliance `rate`/`include_payroll`/`payroll_items`).
Edited via the "Sales tax" section in `PosSettingsModal` (Checkout
group — same modal for the dashboard defaults and each branch at
`my-branches/<id>` → POS; default `tax.enabled` is **off**).
Flipping the toggle opens a `CodePromptModal` — the 6-digit code of an
approved user must verify before the value lands in the form (branch
mode POSTs `/branches/<id>/verify-code/` with the branch token;
defaults mode uses `POST /branches/pos-defaults/verify-code/` —
`PosDefaultsVerifyCodeView`, staff JWT + non-branch roles).
`SaleCreateSerializer` stamps
`Sale.tax_applied`/`tax_rate` at creation time (synced/offline sales
take the settings at sync time) and **adds the VAT on top** —
`sale.total` = lines × (1 + rate/100), line amounts stay pre-tax; the
`payments` cap in `validate()` uses the same uplifted total. The POS
cart shows "Subtotal / VAT <rate>% / Total" rows when enabled.
`SaleSerializer.tax_amount` = `total − total÷(1+rate/100)` (the
charged VAT part) and the receipt (`ReceiptCopy` in `ReceiptModal` +
the copy inside `ReceiptDetailModal`) prints "Taxable" + "VAT
<rate>%" under the total when `tax_applied`.
PATCH `/branches/pos-defaults/` — company staff only, branch roles see
it disabled. The KRA landing page mirrors the selection: its "Taxes
owed to KRA" group lists a "VAT on sales — <rate>%" row plus one row
per enabled payroll deduction (untoggled deductions don't appear at
all; rate-only mode shows just the VAT row).

**Till usage switch** — POS settings `till` group (`{enabled}`; in
`_POS_SETTING_GROUPS`/`GROUP_KEYS` so a branch's `till` merges over the
global defaults). Edited via the "Till" section in `PosSettingsModal`
(Checkout group) — same gated `CodePromptModal` flow as the tax
toggle; default `till.enabled` is **on**. With it off the branch
sells and confirms receipts without opening a till session:
`till_required(branch)` (models.py) reads the merged setting and the
four open-till gates skip it — `SalePaymentCreateSerializer` (receipt
payments, incl. `BranchSaleDetailView` + `DeliveryDeliverView`),
`ReceiptStatusUpdateSerializer` (CONFIRMED stamp),
`ReceiptScanConfirmView` and `ExpenseCreateSerializer` (a no-branch
expense still needs the general till). The frontend reads
`tillRequired(cfg)` (lib/posSettings.js) — `ReceiptModal` /
`ReceiptDetailModal` hide the "Till closed" card and show the payment
form, and `AccountsExpenses` lets a till-free branch record expenses
(slate "Till off" hero badge). `till_open` in the receipt payloads
stays the literal session state. Tests:
`branches/test_receipt_till_gate.py::TillDisabledGateTest`.

### Client portal (public)

`Client.portal_token` (migration `0045`, nullable+unique — minted
lazily by `portal.portal_token_for`, `secrets.token_urlsafe(24)`)
backs the public client-account page linked by the `{portal}` SMS
placeholder. `portal.portal_url(client, sale)` builds
`{base}/portal/<token>/doc/<sale_id>` (bare `/portal/<token>` for the
compose/manual ctx); the base is POS defaults `company.website` →
`PORTAL_BASE_URL` env → `http://127.0.0.1:5173` under DEBUG — blank
means `{portal}` renders "". `GET /api/portal/<token>/?doc=<id>`
(`ClientPortalView`, **AllowAny**, `portal` throttle scope) returns
`portal.portal_payload` — strictly the token client's own sales:
`focus` (the doc's lines+payments when ?doc= names their sale),
`credits` (receipt-level statement — other credits are never
itemised), `gifts` (full breakdowns), `recent` (all-kinds statement
rows), `summary` + `company` (kra_pin scrubbed). Frontend routes
`/portal/:token` and `/portal/:token/doc/:docId` → `ClientPortal.jsx`
(public, fetches with `auth:false`); the checkout ctx (`_sale_ctx`),
delivery ctx and compose ctx all carry `portal` — the placeholder is
listed under CHECKOUT / DELIVERY / MANUAL in `TRIGGER_META`, and the
seeded checkout text appends "View your account: {portal}".

### Per-role section access + branch scoping

`BRANCH_ROLE_SECTIONS` (mirrored in `backend/accounts/permissions.py` and
`frontend/src/lib/api.js` as `canAccessSection()`) restricts which sections
each branch role may open; `COMPANY_ROLE_SECTIONS` (same two files) does
the same for listed company roles — unlisted roles are unrestricted:

| Role                  | Sections                                        |
|-----------------------|-------------------------------------------------|
| COMPANY_STORE_MANAGER | store-management, deliveries, analytics (items only) |
| BRANCH_MANAGER        | all                                             |
| BRANCH_STORE_MANAGER  | store-management, production-management         |
| BRANCH_ACCOUNTANT     | accounts (+kra), analytics                      |
| BRANCH_EMPLOYEE       | analytics — scoped to their own `served_by`     |
| BRANCH_PRODUCTION     | production-management                           |
| BRANCH_RIDER          | delivered (dashboard = portal, plus history)    |

`ITEMS_ONLY_ANALYTICS` (frontend `lib/api.js` + backend
`accounts/permissions.py`) marks roles whose analytics is the items
page alone — `RoleSection` bounces every `/{role}/analytics*` URL to
`/{role}/analytics/items`, `analyticsNav`/`mainNav` collapse to the
single Items link, `AnalyticsView` trims its payload to
`range`/`branches`/`items`, and `/analytics/movements/` +
`/analytics/employee-sessions/` 403 for them.

Enforced twice: `RoleSection` (guards.jsx) redirects disallowed
`/{role}/{section}` URLs to `/{role}/dashboard`, and backend views use
`SectionAccess("<section>")` (a permission factory; extra `read=(...)`
sections grant safe-method access only) — `accounts` covers
receipts/expenses/prepayments/till/drawings/daily-reports/clients,
`store`/`production` cover inventory endpoints, `analytics` is open to all.
`/api/suppliers/` allows `store` OR `accounts` (expense supplier lookup).
`store` also grants `production` READ on `/api/items/` +
`/api/stock-movements/`, and full access on `/api/store-requests/` GET|POST
(production sends requests) — approve/reject stay `store`-only.

Data scoping: `branch_scope_ids(user)` / `assert_branch_write(user, branch)`
in `branches/views.py` filter every branch-linked queryset to the user's
allocated branches (via `visible_branches()`) and 403 writes to other
branches (expenses, prepayments, drawings, till-open). Branch roles also
can't POST `/api/branches/`. `GET /api/admin/users/` additionally accepts
BRANCH_MANAGER — scoped to users sharing their branches (view-only; the
frontend hides edit/suspend/approvals for non-ADMIN/IT_SUPPORT). The
Analytics endpoint scopes BRANCH_EMPLOYEE to `served_by=self` and hides
expenses/prepayments. `mainNav(user)` (`lib/mainNav.js`) builds the
top-level sidebar links for the role — use it instead of hardcoding the
6-item nav. `StoreRequestsContext` only polls when the user can see
`store-management`.

Branch pickers: `useBranchPick(user)` (`lib/branchPick.js`) is the
`useState("")` replacement for every branch `<select>` — one allocated
branch is pre-selected; with several, the last pick (persisted per user
in `localStorage` as `ma_view_branch_<uid>`) wins and they can still
switch. Used by the receipts/till/daily-reports/analytics filters and
the expense/prepayment/drawing/till-open modals (which also hide
"General (no branch)" for `BRANCH_*` roles — `assert_branch_write`
rejects null branches for them).

**Per-branch item catalogs** — `StoreItem.branch` and
`ItemCategory.branch` are NULLable FKs (`inventory/migrations/0028`):
`NULL` = the **main store** (the company catalog), each `Branch` owns a
fully independent catalog — same item names, separate rows, separate
stock, serials, categories, combos (`ItemComponent`/`ProductionLink`
follow the item's branch). Every inventory list/detail endpoint takes
`?branch=` (`inventory/utils.py` `request_stock_branch`): absent /
`""`/`"main"` → main store for company roles; a branch id → that
branch's catalog; branch roles are **forced to allocated branches**
(no param → first allocated). `assert_stock_scope` guards detail
views/writes. New branches registered via the register modal take a
per-section `same_stock` map (`{COUNTER: bool, SHELF: bool}` —
`BranchSerializer.validate_same_stock`) → `clone_catalog_to_branch`
(`inventory/services.py`) copies categories/items/combo+production-link
mappings at qty 0 with no serials; the migration backfilled existing
branches the same way. Frontend: `useStockBranch(user)` +
`stockBranchToken` (non-React callers) + `withStockBranch(path, branch)`
(`lib/stockBranch.js`, persisted `ma_stock_branch_<uid>`; `""` = main
store) and `StockBranchPicker` ("Main store" + branch `<select>`) on
every store/production page — appending `?branch=` covers GET **and**
writes. `PdfReport` injects the param for all report pages;
`StockFeedContext` polls `/stock-version/` scoped, and
`inventory/signals.py` versions the item caches per scope
(`stock_version` bump → re-fetch). POS `/branches/<id>/items/` serves
that branch's catalog; `SaleCreateSerializer` rejects lines whose
`item.branch != sale.branch` and only `available_serials`
(non-`in_transit`) may sell. Stock writes on the serial path never
delete `in_transit` serials. KRA/accounts/daily-report movement
queries filter `item__branch_id__in=branch_scope_ids` — branch roles
only (company roles unfiltered → all scopes incl. main store);
`?branch=` on those endpoints remains the sales-branch filter and
also narrows the item side.

`GET /api/items/branch-overview/` (`StoreItemBranchOverviewView`,
`SectionAccess("store", read=("production",))`) feeds the
store-management overview page: items grouped across the scoped
catalog + every branch the user may see (matched by
`section`+`name__iexact`, the same key `find_or_create_counterpart`
uses for transfers), each row carrying `base` (the scoped catalog's
`for_sale`/`min_selling_price`/`track_stock`/`stock_qty`) and a
`branches` map `{<branch_id>: same cell | null}`. `branches` (the
column list) is the user's allocated branches when they have any —
branch roles are confined anyway — else every branch; `scope` /
`scope_name` name the base column ("main"/"Main store" for company
roles on the default scope). Groups with no active row are dropped
(suspended items stay hidden, same as `/items/`); cached under
`staff-items-branch-overview:v<cat>:<scope>:<branch ids>` on the
catalog version. `StoreManagement.jsx` renders it as Pricing | Stock
tabs (`ma_store_last_view`) over the existing Counter/Shelf split:
the scoped column ("Min price"/"Stock" + scope name) then one
right-aligned column per other visible branch — the scope branch's
own column is deduped.

**Per-branch item settings from the main catalog** — when the item
form (`ItemFormModal.jsx`) is used on the main-store scope (company
roles, `stockBranch` empty/"main"), a single **Branch settings**
card lists one sub-card per shop — sell price and low-stock alert
inputs side by side (whichever applies), each defaulting to the
item's minimum selling price / low stock level. The card renders
under the low stock level when alerts are on, else under the min
price. Saving appends a
`branch_settings` JSON list to the multipart payload;
`StoreItemSerializer` pushes each entry onto that branch's own copy
(`_apply_branch_settings` — matched by name+section like
`find_or_create_counterpart`, created when missing, renames followed
via the pre-update name so a rename never duplicates), setting
`min_selling_price`(+`for_sale`) / `low_stock_alert`+
`low_stock_level` and stamping `updated_by` with the code signer;
edits therefore still need the 6-digit code. Invalid branch ids /
non-decimal or negative values 400 under `branch_settings`.
`GET /api/items/<pk>/branch-settings/`
(`StoreItemBranchSettingsView`, `SectionAccess("store")`, main-store
items only) reports every branch with `has_item` + the copy's current
price/alert/level — the modal prefills the card from it; branches
lacking the item show a "new" chip. On a picked branch catalog the
card stays hidden — the plain price/level fields already edit that
branch's copy.

### Company feature switches (lib/sections.js)

The POS-defaults `sections` group holds company-wide on/off flags for
the parts of the app a company doesn't use (`SECTION_TREE`, all on) —
top-level nodes for My Branches, Deliveries, HR Management, Store
Management, Production Management, Accounts (+KRA) and Analytics, each
expanding into **sublink toggles** on the **"App sections"** tab of
the defaults `PosSettingsModal` (Layout group — defaults mode only;
the branch modal strips `sections` from its cfg so a branch save
can't pin a stale copy, and `sections` is deliberately NOT in backend
`_POS_SETTING_GROUPS`). The tree goes three deep where needed:
Store Management → Counter/Shelf → items/stock/suppliers/report, and
Accounts → KRA → sales/revenue/receipts/expenses/employees/eTIMS/data
settings; `DEFAULT_SECTIONS` and the `PARENT_OF` map are walked off
the tree, so a node is off when itself **or any ancestor** is false.

`useFeatureSections()` (`useSyncExternalStore` over a module cache)
fetches `/branches/pos-defaults/` once — fetch failure (e.g. a
branch-token till) resolves to all-on — and `applyFeatureSections()`
re-applies from a save response; payloads without a `sections` group
are ignored so branch saves can't wipe the flags (payloads saved
before the `store_management` umbrella existed still resolve it off
when both store halves are off). `featureEnabled()` treats only
`=== false` as off. Enforcement: `mainNav(user, feats)` drops the
section links; `DashboardLayout` filters **every nav/footer link** by
mapping `to` through `featureKeyForPath` (each route maps to its
leaf key — `counter-stock-*`/`counter-trade`/`counter-transfer`/
`counter-stock-take`/`counter-stock-settings` → `counter_stock`,
`accounts/till`+`accounts/reports` → `accounts_till`, the three
store `*-report` routes → `store_reports`, production `shelf/:id`/
`counter/:id` detail pages → `production_report`); `RoleSection`
bounces disabled `/{role}/...` URLs via `featureRedirect()` to the
nearest enabled ancestor's landing page (a dead sublink → its
section home, a dead section → `/dashboard`). `storeNav(base,
section, feats)` still falls back to the enabled store half's links
and `productionStoreActions(base, feats)` filters the StockActionSelect
menu. Redirects/pickers that remembered a store section go through
`preferredStoreSection()` (stock redirect, stock-report redirect,
requisitions, store-request bell/popup transfer target, the Store
Management tab bar). The Stock trade form hides the "Production"
reason when production is off, the shelf stock report hides its
production-detail link, and the branch register modal only offers
clone checkboxes for enabled store sections. In-page links that
aren't sidebar nav (payroll cards, production-detail eyes) aren't
filtered — the guard bounce covers them.

### Per-user permissions (sales / credit / gifts / void / payments / till edits / reprints / kind changes)

Nine per-user flags (`can_void_receipts` is from `0007`,
`can_record_payments` + `can_edit_till` from `0008`,
`can_reprint_receipts` from `0009`, `can_make_sales` from `0010`,
`can_change_receipt_kind` from `0011`, `can_give_credit` +
`can_give_gifts` from `0012`, `can_export_reports` from `0015`),
exposed on `UserSerializer` +
writable via `AdminUserUpdateSerializer` — only toggled-on users may do
the action, regardless of role. **Exception: `BRANCH_MANAGER` is always
authorised at their allocated branches** — `User.can_authorize(flag,
branch)` returns the flag, or True for a manager whose `branches` M2M
holds the branch; every gate below calls it with the sale/session/branch
being acted on (`ReceiptCancelView`, `TillSessionEditView` and
`TillDrawingEditView` fetch the row first so its branch is known), and
`verify-code` returns the effective flags so the POS signature check +
offline `rememberCode` rows match what the sale endpoint enforces. The
frontend mirrors it with `hasPerm(user, key)` in `lib/api.js` (hides the
cancel / edit-till / target buttons), and `EmployeePermissions` notes
the bypass on a manager's page. **All eight default ON** — `0013`
flipped the defaults and switched every existing user on (the later
`0015` flag follows the same all-on posture), so a new
registration loads the permissions page fully enabled and admins opt
out per user:

- `can_make_sales` / `can_give_credit` / `can_give_gifts` — **default
  ON**, one flag per transaction kind (paid sale / credit / gift).
  `SaleCreateSerializer` rejects the kind whose flag is off for the
  signature code; QUOTATION moves no stock and is not gated.
  `verify-code` returns all three → the POS caches them as
  `can_sell`/`can_credit`/`can_gift` (offline `rememberCode` rows from
  before the flags are treated as permitted) and a verified-ok false
  flag blocks checkout for that kind only (`KIND_PERM` map in
  `BranchDashboard`); offline-unknown codes still queue optimistically
  and fail at sync.
- `can_void_receipts` — `ReceiptCancelView`
  (`POST /api/receipts/<id>/cancel/`) 403s when
  `request.user.can_void_receipts` is false, `BranchSaleCancelView`
  (POS `sales/<id>/cancel/`) 403s when the authorising 6-digit code
  belongs to a user without the flag, and `ReceiptStatusChangeView`
  (`POST /api/receipts/<id>/status/`) 403s the code owner for PENDING
  and CANCELLED targets (see the status-change bullet below).
  Both cancel endpoints take an optional `items` body
  (`[{"line": id, "qty": n, "serials": [...]}]`) for partial
  returns (`_return_sale_items`): a line still holding serials
  (`SaleLine.serials`) must send the `serials` being handed back —
  each is matched against what the receipt sold and the scanned count
  IS the returned qty (no `qty` accepted for those lines); the scanned
  serials are exactly what `_restock_line` puts back in the pool.
  A bare full-cancel body 400s while serials remain on the receipt
  (`_sale_holds_serials`) — serial receipts always ride the items
  path, scanning every held serial to void the whole receipt —
  and a status → CANCELLED change is rejected for them too, so the
  serials can't be skipped via "Change type or status" (the modal
  hides that option when `hasSerialLines`). Quotations are exempt
  (their serial picks never moved stock). Both cancel cards swap the
  qty input for a scan/count button on serial lines, opening
  `SerialPickModal` (mode `out`, `zClass` for stacking over the
  receipt modals' z-[70]) seeded with the line's sold serials.
- `can_record_payments` — gates POS sale-time payments only:
  `SaleCreateSerializer` rejects `payments[]` unless the signature
  code belongs to a toggled user, and `verify-code` returns
  `can_record_payments` (offline `rememberCode` still stores it under
  the legacy `accountant` key — it now means "authorised to take
  payments at checkout"). Post-hoc confirmation of pending receipts is
  open to every accounts-section user — `ReceiptDetailView` POST
  (payment installments) and `ClientPayView
  (`POST /api/clients/<id>/pay/` — spreads one payment across the
  client's unpaid CREDIT sales oldest-first, branch-scoped) do NOT
  check the flag. Migration `0008` seeds the flag for
  ADMIN / IT_SUPPORT / COMPANY_ACCOUNTANT / BRANCH_ACCOUNTANT so
  existing behaviour is preserved.
- `can_edit_till` — `TillSessionEditView`
  (`POST /api/till/sessions/<id>/edit/`) 403s without it (the closed-till
  second-employee-code rule still applies on top). Seeded for every
  accounts-section role.
- `can_reprint_receipts` — `BranchSaleReprintView`
  (`POST /api/branches/<id>/sales/<sale_id>/reprint/`, branch token)
  verifies the authorising 6-digit code then 403s without the flag; it
  only gates the client-side reprint (returns `{name}` — the print
  itself happens in the browser). Seeded for ADMIN / IT_SUPPORT /
  COMPANY_MANAGER / COMPANY_ACCOUNTANT / BRANCH_MANAGER /
  BRANCH_ACCOUNTANT. `ReceiptModal` takes `printEndpoint`/`printToken`
  props — when set, the print button opens a `CodePromptModal` that
  POSTs the code there first (used by `BranchReceipts` for reprints;
  queued/offline receipts skip the gate — no server to verify against).
- `can_change_receipt_kind` — `ReceiptKindChangeView`
  (`POST /api/receipts/<id>/kind/`, body `{kind, code, client?}`)
  changes a receipt between SALE ↔ CREDIT ↔ GIFT; the 6-digit code of
  a toggled user authorises it (any accounts user may request). Rules:
  cancelled receipts and QUOTATIONs can't be changed (a quotation
  moved no stock — converting would corrupt stock/finances); a
  receipt with recorded payments can't become GIFT (gift payments are
  skipped by the money flow — the cash would vanish from reports);
  non-SALE targets need a client (the receipt's own or the `client`
  payload, resolved like POS client input). The `POS <kind> <no>`
  stock-out movement reasons are rewritten to the new receipt number;
  matching (here and in `_cancel_sale`) goes through
  `_sale_pos_reasons()` — every `POS <kind> <no>` candidate (all kinds
  × the OFF-… number and each `{kind4}-{pk:05d}` variant), so an
  offline number backfilled after the movements were written can't
  break the match; payment rows are untouched and
  re-bucket under the new kind in reports. Every change writes a
  `SaleKindChange` audit row (`changed_by` + `approved_by`), exposed
  as `kind_changes` on `SaleSerializer` (prefetched by
  `receipt_queryset`). Same seed roles as reprints. Frontend:
  `ReceiptDetailModal` "Change receipt" card → kind pick + optional
  client fields → `CodePromptModal` for the authorising code, and a
  "Type changes" history card when `kind_changes` exist.
- `can_export_reports` — gates report PDF exports (open / share /
  download / print). Flag ON → export directly; OFF → the
  `PdfExportGate` component (mounted in `main.jsx`, registered into
  `lib/pdf.js` via `setPdfExportGate`) opens a `CodePromptModal`
  before every export — the code must belong to a user where
  `export_allowed` holds (`accounts/permissions.py`: the flag via
  `can_authorize`, or a branch manager — unscoped reports count since
  their data is branch-limited anyway; mirrors `hasPerm`). Approving
  POSTs `/api/reports/export-authorize/`
  (`ReportExportAuthorizeView`, `IsAuthenticated` + `verify_code`
  throttle, body `{code, branch?}`) which returns `{name, grant}` — a
  5-minute signed token (`django.core.signing`, bound to the
  REQUESTER's pk). `fetchPdfBlob` attaches it as `?export_grant=` and
  `lib/pdf.js` memoises it for 4 min so one approval covers a run of
  actions. Every report-PDF endpoint calls
  `assert_report_export(request, branch)` — inventory's
  requisition/requisitions/purchases/stock-movements/suppliers/items/
  production-requirements PDFs (branch from `request_stock_branch` or
  `req.branch`) and branches' till-session + daily-report PDFs
  (session's branch / `?branch=`). Grant-less flag-off calls 403;
  declining the prompt returns `"aborted"` silently. Payroll PDFs
  (own payslip etc.) are not gated — personal documents.
- Status changes ride the same card: `ReceiptStatusChangeView`
  (`POST /api/receipts/<id>/status/`, body `{status, code}`) moves a
  receipt between CONFIRMED ↔ PENDING or to CANCELLED on
  `Sale.receipt_status` (confirmed = `is_confirmed` stamp or money on
  file; pending = neither). The flag the code needs depends on the
  target: `can_void_receipts` for PENDING/CANCELLED (collected money
  may be returned), `can_change_receipt_kind` for a bare CONFIRMED
  stamp (which also requires the branch till open, like scan-confirm).
  → PENDING refunds the payments in place — one compensating negative
  `SalePayment` per channel that still nets positive (`created_by` the
  approver) — so `amount_paid`/`balance`/`payment_status` and every
  report that sums `payments__amount` self-correct; the refund shows
  in the till flow as a negative collection in its own window (money
  out through the channel it came in). The confirmation stamp is
  cleared. → CANCELLED runs the normal `_cancel_sale` (stock restored,
  payments become returns) with `cancelled_by` = the code owner —
  rejected when the receipt still holds serials (the serials being
  returned must be scanned through the cancel flow instead).
  Quotations and cancelled receipts can't change. Every change writes
  a `SaleStatusChange` audit row (`changed_by` + `approved_by`),
  exposed as `status_changes` on `SaleSerializer` (a "Status changes"
  history card in the modal); refunded payments render as
  "Refund · <mode>" negative rows on the receipt.
- Delivery rides the same card: `ReceiptDeliveryView`
  (`POST /api/receipts/<id>/delivery/`, body `{delivery, code}` —
  `delivery: null` removes) attaches/edits/removes the receipt's
  delivery ticket; `code` needs `can_change_receipt_kind` (same flag
  as a kind swap, any accounts user may request) and is stamped as
  `created_by` on a fresh dispatch. `delivery` is the checkout-shape
  payload (`DeliveryInputSerializer` — address required, the named
  rider must ride for the branch); `ReceiptDeliveryUpdateSerializer`
  validates against the receipt — cancelled receipts can't change and
  QUOTATIONs can't take one, `delivery.enabled` off rejects a new
  dispatch, a live ticket is only editable while it's claimable
  (OPEN/ASSIGNED, or EN_ROUTE with no rider yet — a carried run is
  already out), and removal is refused once the run
  reached PENDING/DELIVERED (rider-collected money may still be
  unresolved). `_change_sale_delivery` applies it under the sale row
  lock (re-checking cancel/delivery state — a race can't reopen or
  strip a finished run): a fresh dispatch or a re-opened cancelled
  ticket lands EN_ROUTE with `started_at` stamped (the caller fires
  `notify_delivery` DISPATCHED + EN_ROUTE); naming a rider on a
  live ticket dispatches it too (EN_ROUTE text only), while clearing
  one drops back to the claimable pool; removal cancels in place
  like the board's cancel (the ticket's history survives) and fires
  `notify_delivery` CANCELLED. Frontend: the "Change receipt" card in
  `ReceiptDetailModal` gains a "Deliver this order" checkbox gated on
  the branch's `deliveryEnabled` — ticking reveals the same
  `PlaceSuggestInput` + rider `<select>` (fed by
  `GET /deliveries/riders/?branch=<id>` — `DeliveryRidersView` admits
  the accounts section for exactly this) + note field as checkout,
  with the same pin-optional-unless-suggestions-exist rule and the
  branch-pin → device-GPS route estimate; unticking a receipt that
  already has a delivery marks it for removal. A change joins
  kind/status as a pending edit on the card and the whole set still
  submits through the one `CodePromptModal`.

Frontend: `/{role}/hr-management` has a **Permissions** link →
`hr-management/permissions` lists employees →
`hr-management/permissions/:userId` is the per-employee portal with a
toggle per flag (editable only by ADMIN/IT_SUPPORT; the detail page
resolves the employee from `/api/admin/users/` since the detail GET is
admin-only). `ReceiptDetailModal` always shows the Confirm-payment
card on unpaid payable receipts (any accounts user may confirm a
pending receipt) and hides the Cancel-receipt action when
`me.can_void_receipts` is false; `AccountsTillSession` hides Edit till
when `me.can_edit_till` is false; `AccountsClientDetail` shows a **Pay**
button on each outstanding CREDIT receipt (opens the receipt's payment
form) and a **Pay all** button on the client card (`ClientPayModal` →
`clients/<id>/pay/`); the POS still prompts for a code and lets the
backend reject non-toggled users.

## Branches

`branches` Django app: `Branch` model (name, location, email, contact,
hashed login password) with CRUD at `/api/branches/` (staff JWT).
`GET /api/branches/` (and branch detail) is scoped by `visible_branches()` in
`branches/views.py`: `BRANCH_*` role users only see their allocated branches
(`members` M2M); all other roles see every branch.
`POST /api/branches/<id>/login/` verifies the branch password and returns a
branch-scoped JWT (`type="branch"`, `branch_id`), which the frontend stores in
`sessionStorage` as `ma_branch_token_<id>` / `ma_branch_info_<id>`.
`GET /api/branches/<id>/items/` accepts ONLY that branch token (custom
`IsBranchToken` permission, `authentication_classes=[]`) and lists counter
items for sale. `api()` in `lib/api.js` takes a `token` option to override
the staff bearer token. Users are assigned to branches via the
`User.branches` M2M (`branch_ids` on the admin user update endpoint).
Frontend: `/{role}/my-branches` (register + list + unlock modal) and
`/{role}/my-branches/:branchId` (branch dashboard — the POS).

**Passwordless switching between the two logins** — the sidebar's
"Branch Login" / "Employee Login" links switch an already-trusted
session without re-asking a password, gated strictly on branch
allocation (`User.branches` / `branch.members`):
- *Staff → POS*: `POST /api/branches/<id>/login/` issues the branch
  token with **no password** when `request.user` is a member of that
  branch (members who DO send a wrong password still pass — allocation
  is the check; everyone else needs the 6-digit branch password as
  before). `BranchSerializer.is_member` (SerializerMethodField, the
  request's user) drives it: `MyBranches.openBranch` posts `{password:
  ""}`-less `{}` straight through when the tile's `is_member` is true
  (multi-branch users still click the tile — that IS the branch pick)
  and falls back to `BranchLoginModal` on failure or for non-members.
  `BranchDashboard`'s locked screen applies the same rule: with a staff
  session + `branch.is_member` it auto-POSTs the passwordless login
  once instead of showing the password form.
- *POS → staff*: `POST /api/branches/<id>/employee-login/`
  (`BranchEmployeeSwitchView`, `authentication_classes=[]` +
  `IsBranchToken`, `branch_signin` throttle) takes `{login_code}`
  authenticated by the till's live branch token and returns the same
  `{tokens, user}` payload as `/auth/login/` — but only when the code
  resolves to an `APPROVED` + `is_active` user allocated to THAT
  branch (400 bad code, 403 not allocated, 403 missing/foreign branch
  token). `DashboardLayout`'s "Employee Login" entry appends
  `?from_branch=<id>` when the URL is `/branch/<id>` AND
  `ma_branch_token_<id>` exists; `Login.jsx` then renders a
  code-only switch form (normal tabs hidden, "Sign in with password
  instead" clears the param) and adopts the session via
  `AuthContext.acceptSession`.

Branches can also sign in WITHOUT a staff account: `POST /api/branches/login/`
(public, `{branch: <id>, password}` → `{token, branch}`; `GET` on the same
endpoint returns `[{id, name, location}]` for the picker) powers the "Branch" tab on
`/login`, which lands on the public route `/branch/:branchId` (same
`BranchDashboard` component; `user == null` → simplified sidebar, sign-out
returns to `/login`). Staff `logout()` also clears all `ma_branch_*`
sessionStorage keys.

**Suspension** — `Branch.suspended_at` (migration `0029`; `is_suspended`
property). PATCH `/api/branches/<id>/` with `{"suspended": bool}` —
company staff only (`BranchDetailView.perform_update` blocks
`BRANCH_*` roles; `BranchSettingsView` pops the key so a branch can't
toggle its own). A suspended branch: can't sign in (`BranchSignInView`
hides it from the public picker + the serializer rejects; staff-side
`/branches/<id>/login/` returns 403), and `IsBranchToken` checks
`suspended_at` per request so an already-issued 24h branch token dies
on its next call (the POS drops to the locked screen, which shows a
SUSPENDED badge when `branch.is_suspended`). History/reports stay
readable company-side. `MyBranches` tiles carry edit + suspend
actions for non-branch roles (`canSuspend` = the `canRegister` set)
plus the edit action for `BRANCH_MANAGER` (`canEdit` — they may
PATCH their allocated branches' name/location/email/contact and
login password; suspend stays company-only, enforced by
`BranchDetailView.perform_update`);
the edit modal PATCHes name/location/email/contact (+ optional new
6-digit password — blank keeps the current one).

### Point of sale

The branch dashboard is a POS: item picker + cart → transaction type
(SALE / CREDIT / QUOTATION / GIFT) → client details → 6-digit code →
printable receipt. The item grid live-updates — `BranchDashboard` polls
`GET /api/branches/<id>/items/` every 10 s (skipped while the tab is
hidden, refreshed on focus/visibility return) and merges the fresh items
into the cart lines + open serial picker, so stock-ins/production/sales
at other tills appear without a page refresh; non-auth errors are
swallowed (grid keeps last good data), 401/403 signs the branch out.
The `sold_qty` aggregate it returns (all-time `Sum(qty)` per item, used
to sort POS category sections) is cached 60 s per branch
(`pos-sold:<id>`) — it scanned the branch's whole sale history on every
10 s poll otherwise. The serialized item payload itself is cached
globally as `pos-items-data` (identical for every branch — only
`sold_qty` differs, stamped onto per-branch row copies) and the
branch-existence check is cached 60 s as `pos-branch-ok:<id>` — a warm
poll runs **zero DB queries** (~10 ms vs ~0.6-1.4 s before). Both are
invalidated by `inventory/signals.py`: `post_save`/`post_delete` on
`StoreItem`/`ItemSerial`/`ItemComponent` → `cache.delete_many` (every
stock mutation funnels through `item.save(update_fields=...)`), with
30 s TTL as backstop. The same signal clears `staff-items:{section}`
used by `StoreItemListCreateView.list()` (the store-management page's
~0.4 s serializer cost → ~8 ms). **Every `StoreItem` queryset that
feeds `StoreItemSerializer` must `select_related("updated_by")`** —
`updated_by_name` lazy-fetches per row otherwise (was 200 queries per
items list).
The item picker has a two-level view switcher: a top-level **Cards |
List** group toggle, then a per-group layout toggle — cards render as a
**block** grid or **horizontal** snap-scroll rows (one strip per
category), the list as a single column or **split** into two. `view`
holds the concrete style (`cards`/`horizontal`/`list`/`split`,
persisted as `ma_pos_view`, default from `pos.default_view`);
`layouts` remembers each group's last pick so toggling groups restores
it. The card tile is shared (`cardTile`) between block and horizontal.
Branch-token endpoints (all under
`/api/branches/<id>/`, same `IsBranchToken` auth as items):

- `GET clients/?q=` — live client suggestions (name icontains +
  phone matched on the local digits).
- `GET suppliers/?q=` — live supplier suggestions for the POS's
  "Register Expense" and stock-in forms (name icontains + contact
  matched on the local digits — same shape as `GET clients/`).
- `GET trade-parties/?q=` — same live suggestions for the stock
  popup's trade-out "picked by"/trader field.

**Phone numbers are stored with the country code** — `Client.phone`
(nullable — name-only clients carry `NULL`, so phone lookups/dedupe
must skip it; frontend renders fall back to `—`) and
`Supplier`/`TradeParty.contact` always read "+254" + the 9 local
digits (`inventory/utils.py`: `looks_like_phone`, `phone_digits`,
`normalize_phone`, `phone_search_q`). `ClientInputSerializer`,
`PartyInputSerializer`, `_PartySerializer` and `_resolve_client`/
`_resolve_party` normalise every incoming form (0712… / 254… / +254…),
reject wrong digit counts, and pass non-phone contacts (emails)
through unchanged; migrations branches/0032 + inventory/0031 rewrote
existing rows. Every `?q=` phone search goes through `phone_search_q`
so typed digits hit any stored form. On the frontend,
`src/lib/phone.js` mirrors the rules — `phoneDraft` keeps the field
in "+254…" form capped at 9 digits; `LiveSuggestInput`'s `phone` prop
and the `PhoneInput` component apply it (suggestions query by the
local digits).
- `POST verify-code/` — `{code}` → `{name, accountant,
  can_record_payments, can_make_sales, can_give_credit,
  can_give_gifts}` for the live signature check.
- `GET|POST sales/` — paged sale list (filters: `?kind=`, `?date=YYYY-MM-DD`,
  `?q=` client name/phone or receipt number digits, `?offset=`; page size 100)
  / complete a sale. The list returns slim `SaleSummarySerializer` rows
  (`paid` annotated, `line_count` via correlated subquery — a
  `Count("lines")` join would inflate `paid`) — no nested
  lines/payments/verification code; `BranchReceipts` fetches the full
  receipt per row-click from `GET sales/<sale_id>/`
  (`BranchSaleDetailView`, same `IsBranchToken` auth, branch-scoped).
  Body: `{kind, code, client:{id?|name,phone}|null, lines:[{item,qty,serials[]}]}`.
  `payments[]` may only be recorded when the signature code belongs to an
  accountant (`User.is_accountant` — COMPANY_ACCOUNTANT/BRANCH_ACCOUNTANT);
  `SaleCreateSerializer.validate` rejects them otherwise, and the POS
  blocks completion + tells a verified non-accountant to untick
  "Add payment" or use an accountant's code.
  Checkout gating (all silent-fail-safe now — `checkoutBlock` in
  `BranchDashboard` renders the first unmet gate under the code input as
  "Still needed: …", so a blocked signature no longer looks dead):
  non-SALE kinds need `clientFilled` (name **and** a phone that
  normalizes, `phoneOk`); a plain SALE takes either field on its own —
  a lone number becomes the account's name (`_resolve_client` fills
  `name or phone`), a lone name registers a numberless account
  (`Client.phone` is nullable since branches/0038 — unique still holds,
  and name-only accounts dedupe on `name__iexact` among `phone IS NULL`
  rows so repeats don't stack duplicates); a partial phone shows an
  inline error on the field; a 6-digit code that was never keyed
  (autofill) shows "wasn't typed in this field".
- `POST sales/<sale_id>/cancel/` — `{code}` verifies an approved user's
  6-digit code (`user_from_code`) then cancels (never deletes) the receipt
  via the shared `_cancel_sale()` helper — same stock restore as the
  staff-side `POST /api/receipts/<id>/cancel/` — recording that user as
  `cancelled_by` (`cancelled_by_name`/`cancelled_at`/`is_cancelled` on the
  serialized sale). Stock restore is gated on finding the sale's
  STOCK_OUT movements via `_sale_pos_reasons()` (kind × number
  variants — OFF-… backfills included); payments stay on the receipt
  and re-bucket as **returns** dated by `cancelled_at` in
  `_session_flow`, the daily report, the analytics revenue block and
  the KRA books — the till's expected cash deducts them. Both legs
  stay visible in the daily report and analytics: the collection
  counts as money-in on its payment date and the refund as a return
  on the cancellation date (`_session_flow` nets a same-window wash
  out of its money-in rows instead — see "Netted voids" — but flags
  both events in its transaction log). A pending receipt cancelled
  with no payments moves no money anywhere; it still features as a
  voided/cancelled receipt (till `lists.cancelled` + `cancelled_value`,
  daily-report `returns` list, `sales.cancelled` count/face value in
  analytics, "Credit notes (voided)" line + audit-trail rows in the
  KRA books). The branch sale-detail GET annotates `till_open` the same
  way as `ReceiptDetailView._data` — the POS receipts page reads it to
  gate its payment form.
  **Partial cancel** — both cancel endpoints also accept
  `{"items": [{"line": <line id>, "qty": <units>}]}` (the receipts
  modals' cancel card lists every line with a take-back qty input,
  all defaulting to full — untouched = the plain void). `_return_sale_items()`
  restocks the picked units (`RETURNED <receipt>` movements — the audit
  trail; serial-tracked items send back their trailing serials), shrinks
  or drops the lines, recomputes `sale.total`, and refunds
  over-collected money as compensating negative `SalePayment`s out of
  the channels still holding money (`_refund_overage`, same mechanism
  as the →PENDING revert). Returning every line whole routes back into
  `_cancel_sale` — a normal void. The stock-side per-line restore lives
  in `_restock_line(sale, line, qty, user, verb)`, shared by both paths.
- `POST sales/<sale_id>/` — the POS wrapper for
  `ReceiptDetailView.post`: the same `SalePaymentCreateSerializer`
  (till open, payable kind, payments may not top the balance — covering
  it stamps the receipt confirmed) — a branch session has no staff
  user, so the `code` of a user where
  `can_authorize("can_record_payments")` holds (the flag POS checkout
  enforces) authorises it and lands on the payments' `created_by` and
  `confirmed_by` via the serializer's `actor` context override.
  Response is the serialized sale + `till_open`, status 201.
- `GET target/` — live progress toward today's till target for the POS's
  floating widget: `{has_target, target, issued, pct, expected_pct,
  prev_same_time_pct, prev_days, mood, employees[]}`. `issued` is the
day's SALE+CREDIT+GIFT value — the same "Total sold" basis the till
report measures attainment on. `expected_pct` is
  the elapsed fraction of the trading day (branch's average of its last
  5 closed till durations, 12 h fallback, 4 h floor); `prev_same_time_pct`
  is the average attainment at the same clock time on the last ≤7 days
  that had a target; `employees[]` carries each seller's share of the
  target weighted by their sales — `share` = `target × sales_total ÷
  issued` so an accidental print earns a sliver instead of diluting an
  equal split, and `pct` is the seller's contribution to the whole
  target (`sales_total ÷ target`) — (`name/receipts/sales_total/
  share/pct`; the till-session detail and daily report still split the
  target equally across sellers); `mood` rolls the
  two pace checks into `smashed`/`on_track`/`steady`/`behind`. The
  floating `TargetPulse` widget on `BranchDashboard` polls it every
  30 s (skipped while the tab is hidden, refreshed on focus — same
  pattern as the items poll), shows a draggable mood-emoji + % pill
  (position persisted per branch in `localStorage`
  `ma_target_pos_<id>`) and opens an employee-performance popup on
  click. Hidden when there is no target or the session is offline.
- `POST expenses/` — the POS sidebar's "Register Expense" link (nav
  button, `nav.expense` toggle, real branch token required — hidden on
  the locked screen and offline mode) opens
  `components/BranchExpenseModal.jsx`: a list of expense rows
  (description + amount each — the modal posts them sequentially under
  one signature; a mid-batch failure drops the saved rows from the
  draft), an optional supplier block collapsed behind the
  "Supplier details" toggle (live-suggested via `GET suppliers/` —
  `Expense.supplier` is nullable since branches/0033), paid-via (the
  branch's `payment_methods`) and a masked 6-digit signature code.
  Body `{supplier?:{id?|name,contact}, description, amount, mode,
  code}` — `code` resolves through `user_from_code` (the `verify_code`
  throttle scope rate-limits guesses) and lands as the expense's
  `created_by` (`ExpenseCreateSerializer.create` honours a
  `recorded_by` context override, falling back to the authenticated
  `request.user` — anonymous on this endpoint). The branch is forced
  to `<id>` and the shared open-till validation applies — a closed
  till returns 400.
- `GET stock/` — context for the POS sidebar's "Stock" popup
  (`nav.stock` toggle, same live-token gate): `{branches: [{id, name,
  location}]}` — the non-suspended transfer destinations — plus
  `config`, the counter section's stock-field modes
  (`stock_settings(Section.COUNTER)` — supplier/buying_price/
  stock_out_reason/trade_party REQUIRED|OPTIONAL|OFF).
- `GET stock/items/?q=` — the popup's live item search: the branch's
  whole **counter** catalog (not just for-sale rows), name or
  category match, suspended excluded, first 10 as `StoreItemSerializer`
  rows (so `serials`/`available_serials` drive the picker's serial UI).
- `POST stock-movements/` — `{kind: STOCK_IN|STOCK_OUT|TRADE_OUT,
  lines: [{item, qty | serials, buying_price?}], supplier?, paid?,
  reason?, money_returned?, returned_amount?, trade_reason?,
  trade_party?, code}` — runs `StockMovementBatchSerializer` scoped
  to the branch's catalog (same `verify_code` throttle; the code →
  `recorded_by` context → `created_by` + serial-log actor).
- `POST stock-transfers/` — `{target_branch, note, lines, code}` —
  `BranchTransferSendSerializer` with the branch as source: stock
  moves out immediately, serials flag `in_transit`; the code →
  `sent_by` (the `recorded_by` context, also stamped on the
  TRANSFER-OUT `StockMovement`).
  `components/BranchStockModal.jsx` drives all four: activity tiles →
  always-visible debounced live item search that stacks line cards
  (qty or serial picker per item, per-line buying price for stock-in —
  one batch POST carries every line) → the per-action shared fields
  the config marks REQUIRED/OPTIONAL (OFF hides; the stock-in supplier
  block collapses behind a "Supplier details" toggle) → the signature
  code. Both modals stay mounted in `BranchDashboard` — closing them
  (X/backdrop/Escape) keeps the draft; the header's Clear button is
  the manual reset, and a successful save wipes it.

**POS settings**: `Branch.pos_settings` JSONField (exposed as `settings` on
`BranchSerializer`; migration `0010_branch_settings`) holds per-branch POS
preferences. `GET|PATCH /api/branches/<id>/settings/` (`BranchSettingsView`,
same `IsBranchToken` auth) returns/updates the branch — PATCH partial-updates
details + `settings` and ignores `password` (password changes stay on the
staff `PATCH /api/branches/<id>/`). **Global defaults**: the singleton
`PosDefaultSettings` (migration `0013`) is read/written via
`GET|PATCH /api/branches/pos-defaults/` (`PosDefaultsView`, staff JWT;
PATCH rejects branch-role users). `BranchSerializer.to_representation`
returns `settings` = `merged_pos_settings(branch)` — global defaults
under the branch's own `pos_settings` — and `pos_settings` stores only
the branch's real overrides: `BranchSerializer.validate_settings` runs
every submitted settings object through `clean_branch_settings()`
(models.py), which drops values matching the defaults and refuses
company-level blocks (`company`/`sections`/`apis`/`etims`/`automation`/
`sample` — the `_BRANCH_SETTING_KEYS` whitelist keeps just the POS
groups + `theme`/`payment_methods`/`payment_details`), so a dashboard
defaults change keeps reaching every key a branch hasn't customised
and setting a key back to the default value restores inheritance.
`PosDefaultsView.patch` re-cleans every branch's stored overrides after
a defaults save (a stored value equal to the new default stops being an
override; migration `0039_branch_pos_settings_overrides` reduced
existing snapshots the same way); `Branch.payment_modes` uses the
same merged view. The Settings link on `/{role}/dashboard`
(`RoleDashboard` footerNav, non-branch roles only) opens
`PosSettingsModal` with the `defaults` prop — defaults mode hides the
Branch-details section and PATCHes the defaults endpoint with the staff
JWT. Defaults + merge helper
(`posSettingsOf`), accent palettes (`POS_THEMES`) and the branch-clock
helpers live in `frontend/src/lib/posSettings.js` — keys: `theme`, `time`
(`show_clock`/`format`/`utc_offset`), `payment_methods`,
`payment_details` (per-mode pay-through details — till/paybill+account/
phone numbers; `PAYMENT_DETAIL_FIELDS` spec + `paymentDetailText()`
helper in `posSettings.js`, shown at payment entry and as
"Pay through:"/"Payment methods:" lines on every non-cancelled
receipt when `receipt.show_payment_methods` is on — all activated
channels listed via `payThroughLines(cfg)`, not just unpaid receipts;
incl. ESC/POS tickets via `printSaleTicket`'s `payThrough` arg), `pos`
(`default_view`/`default_kind`/`auto_print`/`discounts` — per-line
price overrides at checkout: the cart price becomes editable, clamped
0–list price; `SaleCreateSerializer` rejects `lines[].price` while off
and caps it at the item's selling price so a discount can only ever
lower it; the payment cap and stored `Sale.total`/`unit_price` follow
the override), `receipt` (`footer` +
show_location/contact/email/served_by + `copies` {customer/cashier/
staff — staff copy is smaller, items-only; a titled bill still
prints its total — only an unpaid "INVOICE TO PAY" slip keeps every
amount off} + `qr_enabled` +
`website` (QR on the receipt opens the company website) +
`barcode_enabled` + `show_payment_methods`), `nav` (`my_branches`/`receipts`/`expense`/`stock`),
`cart` (`show_stock`/`confirm_clear`/`show_payment`/`show_client`/
`kinds` — which SALE/CREDIT/QUOTATION/GIFT buttons the checkout
offers; the client block still shows whenever the selected kind
requires it, and `pos.default_kind` snaps to an enabled kind.
Switched-off kinds also drop out of the REPORTS entirely (absent, not
zeroed): `sale_kinds()` / `scope_sale_kinds()` / `sale_kinds_q()` in
`branches/models.py` filter every sale/payment queryset by each
sale's own branch's kinds — `_session_flow` (sales, payments,
returns, cancellations, item splits) and the analytics endpoints all
gate through them, a multi-branch scope keeps a kind while any
included branch still offers it, and the till/analytics payloads
carry `kinds` so `TillSessionBody`, `TillReportOptions`
(`TILL_SECTION_KINDS`/`visibleTillSections`), `MoneyMovementTable`
and the till PDF (`_TILL_SECTION_KINDS` in `inventory/pdf.py`) drop
the bound rows/columns/sections), `printer` (`enabled`,
`connection` usb/wifi/bluetooth — usb is the default, `printers`
per-connection saved default, `auto_connect`, `paper` 58/80/a4 — the
Paper width picker is standalone on the Printer tab (shows whether or
not "Connect to printer" is on, since it also sizes system-dialog
prints; `RECEIPT_PAPERS`/`receiptPaperClass()` in `posSettings.js`),
`company` (name/tagline/address/
phone/email/kra_pin/website — the letterhead printed on every PDF
report; edited from the defaults modal's "Company details" section —
branch mode strips `company` from `cfg` so a branch save can't pin a
stale copy over the shared one), `apis` (third-party credentials —
`sms_provider`/`sms_username`/`sms_api_key`/`sms_sender_id` for the
SMS gateway, `pay_provider`/`pay_environment`/`pay_consumer_key`/
`pay_consumer_secret`/`pay_shortcode`/`pay_passkey`/`pay_callback_url`
for the payments provider; edited from the defaults modal's
System → "API keys" section — the `*_secret`/`*_api_key`/`passkey`
fields are write-only like the eTIMS secrets: `PosDefaultsView` masks
them (`SECRET_SETTING_GROUPS`) on GET and restores the stored value
when the mask/empty is PATCHed back). `merged_pos_settings` strips
the company-private groups (`etims`, `automation`, `apis`) from every
branch `settings` payload — secrets never reach branch tokens or the
branch list. The
sidebar "POS Settings" entry
(`footerNav` on `DashboardLayout`, above Sign Out) opens
`components/PosSettingsModal.jsx` — a grouped settings modal (Branch:
details / theme / time · Checkout: payment methods / POS / sales tax /
till / delivery / printer / receipt · Layout: sidebar & cart / app
sections · System: API keys — the last two groups are defaults-mode
only) saved with the
branch token. The Printer section's "Connect to printer" enables direct
ESC/POS printing via `frontend/src/lib/printer.js`: USB/Bluetooth
printers are picked with WebUSB / Web Bluetooth
(`pickUsbPrinter`/`pickBluetoothPrinter` — Chrome-only; saved as
`{name, vendorId, productId, serialNumber}` / `{name, id}`), Wi-Fi
printers are name+IP bookkeeping only (browsers can't reach network
printers — always falls back to `window.print()`).
`autoConnectPrinters()` silently re-opens the saved device via
`navigator.usb/bluetooth.getDevices()` on POS/receipts-page mount
(timeout-bounded so a stalled connect can't wedge the probe loop);
Android Chrome has no `bluetooth.getDevices()`, so
`pickBluetoothPrinter()` also stashes each `requestDevice()` handle in a
session `pickedBle` set and every BLE lookup goes through
`findBleDevice()` (live handle → session picks → getDevices) — on Android
the printer must be re-picked once per session, then connect/print work
normally. Web Bluetooth also needs a secure context: on a till phone
`http://<LAN-IP>:5173` hides `navigator.bluetooth` entirely (the picker
button stays disabled) — use the HTTPS domain or Chrome's
`unsafely-treat-insecure-origin-as-secure` flag for that origin;
`printSaleTicket()` builds the ESC/POS ticket (`buildTicket`, honours
`receipt.*` show flags + paper width) and sends it — anything that
fails returns false so callers fall back to `window.print()`. Paper
`a4` never goes down the ESC/POS path (`printTicket` returns false) —
`#pos-receipt.receipt-a4` prints as a ~170mm document column on the
`receipt-a4` A4 page, and `printReceipt`/`printReceiptPdf` skip the
exact-height roll-PDF for it (sheet paper paginates the DOM natively).
While `printer.enabled` is on, the POS **gates selling on a reachable
printer**: `probePrinter()` (same file — USB re-opens the paired
device, Bluetooth re-connects GATT, Wi-Fi counts name+host as
connected since it can't be probed) is run on mount, every 10s and on
window focus; an amber banner sits at the top of the POS while it's
unreachable and the 6-digit signature code input stays `disabled` —
`checkoutReady`/`complete()` also check `printerBlocked` so a sale
can't slip through. The banner's single action is **"Connect to
<saved name>"**: when the saved device is still permitted
(`savedPrinterAvailable()` — a `getDevices()` match) it reattaches
silently like a forced probe; otherwise the browser picker opens for
the saved connection type (`pickUsbPrinter`/`pickBluetoothPrinter` —
the picker IS the scan) and the pick is saved as the branch's default
through `PATCH /branches/<id>/settings/` (offline/signed-out sessions
keep it locally only). Wi-Fi configs just re-probe since browsers
can't reach network printers anyway.
A drop mid-session (`gattserverdisconnected` / USB `disconnect` events,
fanned out via `onPrinterDrop()`) relocks instantly and fires the
probe as a forced reconnect — the connect button does the same even
when `auto_connect` is off (`forcePrinterConnect` ref). Leaving/reloading
the page while a transport is live triggers the browser's
beforeunload confirm (custom text is ignored by browsers) and
`pagehide` runs `disconnectPrinters()` to release the link.
`ReceiptModal` takes an `onPrint` prop for this (default
`window.print`); `BranchDashboard` + `BranchReceipts` wire it.

**Receipt copies + codes**: `receiptCopiesOf(rc)` (`lib/posSettings.js`)
returns the enabled copies (`RECEIPT_COPIES` order) — `ReceiptModal`
renders each inside `#pos-receipt` in `.receipt-copy` wrappers
separated by a dashed rule (staff copy `zoom:0.8`, amounts stripped —
a titled bill still shows its total).
Every copy's content is `font-extrabold` `text-slate-900` inside a
`border-2 border-slate-900 p-2` frame (the dashed tear rule stays
outside it), so all details print dark and bounded — the reprint
paper in `ReceiptDetailModal` carries the same frame + weights, and
`buildTicket`/`buildDeliveryTicket` draw the equivalent on ESC/POS:
the body sits inside a `+…+` / `| … |` character frame (`iw = cols-4`
content width, `fl`/`fc` emit left/centred frame lines, `+---+` rules
replace the old `-----` dividers; the double-size TOTAL uses tight
`|…|` bars and drops to normal width when the amount can't fit
`floor(cols/2) - 2` chars instead of truncating).
`printSaleTicket` sends one ticket per copy (`buildTicket`
`opts.label`/`opts.minimal`), each ending in a **full cut** so copies
detach — a 1-line feed, then `GS V 65 3` (feed to the printer's own
cutting position + full cut → the slip ends right after the last
line). No second cut command follows: on firmware that feeds before
every cut an extra `GS V 0` ejects another blank stretch of roll, and
on printers that don't know function 65 an immediate cut severs the
last lines short anyway. The ~5–10mm blank at the top of each slip is
the physical print-head-to-blade distance, not margin — it can't be
removed in software. The POS print path (`BranchDashboard` auto-print —
which mounts an off-screen `#pos-receipt` inside `h-0 overflow-hidden`
instead of opening `ReceiptModal` — and the modal's `onPrint`) falls
back to `printReceipt()` — the **PDF** path below — whose exact-height
page box is authoritative (Chrome drops `@page size` whenever the
dialog's margins/paper aren't on the defaults, centring the slip on a
full 297mm driver sheet — the "long empty roll" symptom); the POS
warms `warmReceiptPdfLibs()` on mount so the rasterize doesn't stall
the first print, and `printReceiptHtml()` stays only as the
last-resort fallback inside `printReceipt()` when rasterizing itself
fails. `BranchReceipts`
reprints and the other system-dialog callers keep `printReceipt()` —
the **PDF** path below — which holds page size authoritatively, and
that page still calls `warmReceiptPdfLibs()` on mount so the lazy
`receipt-print` chunk is already in before the first print. **`printTicket` must
return/await the fallback print promise** — the auto-print effect
clears `receipt` (unmounting the hidden `#pos-receipt`) the moment it
settles; `printReceiptHtml` is synchronous, captures the DOM at call
time (`window.print()` blocks while the dialog is open) and bails when
`#pos-receipt` is missing — never prints the whole app page. The POS sale fires on the 6th digit (the sale endpoint
verifies the code server-side — `verify-code` still runs in parallel
for the UI); it only waits for verification when a payment is pending
(accountant check). The code must be **keyed/pasted into the field** —
`codeKeyed` (set by `onKeyDown`/`onPaste`) gates the auto-submit so a
browser/password-manager autofill can never complete a sale; the input
also uses `autoComplete="new-password"` + password-manager ignore
attrs, and focusing it clears any un-keyed (autofilled) value. The slower but fidelity-safer path (`printReceipt`)
renders the receipt to a **PDF** (`lib/receiptPdf.js`, lazy
`jspdf`+`html-to-image`, in the `receipt-print` vite chunk — kept out
of `manualChunks`' vendor lump; the web-font embed CSS is computed once
via `getFontEmbedCSS` and passed as `fontEmbedCSS` so `toPng` doesn't
rescan stylesheets) — the fidelity-first system-dialog callers go
through `printReceipt()` (`ReceiptDetailModal`, `VerifyReceipt`,
`BranchReceipts`; the POS prints the live DOM directly for speed):
each `.receipt-copy`
is rasterized at 4× and becomes a PDF page
sized to exactly that copy's height, then printed through a hidden
iframe (`printUrl`). A PDF page box is authoritative — Chrome drops
`@page size` whenever the print dialog's margins aren't "Default"
(HTML→real printer = centre-on-paper scaling → receipt centred on a
driver-sized 80×297 sheet), so the PDF path is the only reliable way to
cut where the content ends; PDFs also get no browser header/footer.
The image is capped at `pageW - 8`mm — drivers on 80mm rolls typically
print only ~72mm, and a full-width raster gets its right edge clipped.
Sheet length is still the DRIVER's paper size when going through the
system dialog (a fixed "80x297" form prints a 297mm sheet no matter how
short the PDF page is) — a true cut-at-content needs either the direct
ESC/POS path ("Connect to printer" in POS Settings → raw bytes, `GS V`
cut, no dialog) or the driver paper set to roll/cut-at-document-end.
jsPDF normalizes `format:[w,h]` to the orientation (portrait swaps when
w>h) — every page is emitted portrait with its height clamped to at
least the roll width, so a short copy (staff slip) can't come out as
a rotated landscape sheet on the driver. The `@page` fallback clamps
the same way.
Callers must `return`/`await printReceipt()` — rasterization needs the
modal still mounted. The old `@page` sizing stays as fallback: it gives
each `.receipt-copy` its own named `@page` sized to its real height +
`break-before: page`, so driver printers cut between copies too. For
multi-copy prints `#pos-receipt` itself is pinned to the first copy's
page (`page: rcp-0`) with its vertical padding stripped — otherwise its
`page: receipt-80/58` (the 297mm defaults) emits a blank 297mm slip
before and after the copies — and a single-copy print clears the stale
`page: rcp-i` names so nothing lands on the driver's default sheet.
Measurement gotchas: `el.style.height = "max-content"` while measuring
(flex stretch inflates `scrollHeight`), inline `zoom` (staff copy 0.8)
is stripped for measuring AND forced `zoom: 1 !important` in print —
browsers ignore zoom during pagination, so a zoomed measure would
under-size the page and clip the copy onto a stray extra slip — and
the container's vertical padding is added into the first/last copy's
page height (that's where fragmented padding lands).
`ReceiptModal` closes itself once printing finishes (`printAndClose` —
auto-print and the Print button both). The website QR uses
`qrcode.react` (`QRCodeSVG`) on screen and native ESC/POS `GS ( k`
on thermal (`qrChunks` in `printer.js`).

**Verification barcode**: `SaleSerializer.verification_code` is a
~39-char base32 encrypted token (`branches/receipt_security.py` —
payload sale id + created epoch + served_by id, XOR keystream + HMAC
tag keyed off `SECRET_KEY`; only this system can decrypt it). When
`receipt.barcode_enabled`, the receipt shows **no** No/Date rows and
prints the code as a **QR of `{origin}/verify/<code>`** (`QRCodeSVG`
on screen, `qrChunks` on thermal — a URL can't fit a linear barcode);
`ReceiptDetailModal` does the same (Code 128 `Barcode` fallback when
no verification_code). `/verify/:code` (`pages/VerifyReceipt.jsx`,
inside `RequireAuth` → /login and back) posts the code to
`POST /api/receipts/lookup/` (`ReceiptLookupView`, `IsAuthenticated` —
any staff session, branch-scoped, **view-only**: no confirm stamp) and
renders the receipt via `ReceiptModal`. `verify_receipt_token`
normalizes scanned input — last URL path segment, query/hash stripped
— so wedge scanners typing the printed URL still hit scan-confirm:
`POST /api/receipts/scan-confirm/` (`ReceiptScanConfirmView`,
`SectionAccess("accounts")`) decrypts a scanned `{code}` and stamps
`Sale.confirmed_at`/`confirmed_by` (`is_confirmed` on the serializer,
migration `0012`). The stamp also fills automatically when a payment
settles the receipt in full — `SalePaymentCreateSerializer.create`,
`SaleCreateSerializer.create` (credits `served_by`, uses `sold_at`
for backdated syncs) and the client credit-payment spread all stamp
it — so the receipts list's "Confirmed by" column credits whoever
recorded the completing money; a later scan just reports
`already_confirmed`. The "Scan to confirm" button on
`/{role}/accounts/receipts` opens `components/ScanConfirmModal.jsx` —
a scanner acts as a keyboard (Enter submits); success opens the receipt
detail. `payment_methods` scopes every payment-channel picker: the
POS checkout select (`BranchDashboard`), the payment tiles + split rows in
`ReceiptDetailModal` (branch fetched staff-side there), the `ModeSelect`
in `ExpenseModal`/`PrepaymentModal`/`DrawingModal` and the float channels
in `TillOpenModal` — shared helpers `paymentMethodsOf(branch, fallback)` +
`modalBranch()` in `components/DrawingModal.jsx`; the entry modals call
`usePaymentMethods(branch)` which falls back to the global defaults'
`payment_methods` via `useDefaultPosSettings()` (`GET
/branches/pos-defaults/`, module-cached — all modes until it lands) so
the branchless "general" till only offers the activated channels.
`ReceiptDetailModal` uses `useDefaultPosSettings()` directly for
branchless sales. `Branch.payment_modes` is the backend mirror;
`TillSessionDetailView` scopes its `modes` to enabled ∪ used channels so
money in a disabled channel is never hidden — `used` covers the flow
rows, stored floats/counts/expected AND the rendered `paid_by_mode`
maps (`sold_win`/`credits_win`/`pending`/`credits_owed`) so a payment
recorded under a since-disabled channel still gets a column (also
drives the till flow matrix + `TillCloseModal` channels) — the branchless (general) till
follows the global defaults' `payment_methods`. The payload's
`edit_modes` (enabled ∪ channels already holding a recorded amount)
drives `TillEditModal`'s fields so disabled-but-empty channels don't
render while stored money stays correctable — `stored` is compared
numerically because `expected_amounts`/`closing_counts` hold `"0.00"`
strings for unused channels (truthy `if v` would mark every channel as
holding money on a closed till). `lists.banking` rows also carry `id`
and a nested `drawing` (`TillDrawingSerializer` payload) so the modal
can edit them: `POST /api/till/drawings/<id>/edit/`
(`TillDrawingEditView`) takes `{session, kind, splits, transaction_cost,
cost_mode, received_by, note, code}` — same `can_edit_till` gate and
open/closed rule as the session edit (open → opener/staff only, closed
→ a different employee's 6-digit code); the same-branch `session`
payload attaches the change as a `TillSessionEdit` so it lands in the
till's EDITED history. `TillEditModal` renders each banking row as an
editable card (type select, channel splits, fee + charge-to, recipient,
note) and submits the session diff plus one request per changed
drawing; `TillEditsModal` renders `field:"drawing"` changes via
`c.label`/`c.money`.

### Deliveries

The whole feature sits behind the `delivery.enabled` POS setting (on
by default — `GROUP_KEYS`/`_POS_SETTING_GROUPS`, toggled on the
"Delivery" tab in `PosSettingsModal`, branch or defaults level).
`deliveryEnabled(cfg)`/`delivery_enabled(branch)` are the front/back
readers. Off means: the checkout tick never renders,
`SaleCreateSerializer` rejects a `delivery` payload,
`BranchRidersView` returns `[]`, `DeliveryListView` drops the branch
from the staff board and from a rider's claimable pool (a rider's
own tickets stay visible so an accepted run can still finish).

A POS sale can be dispatched to a rider: the cart's **"Deliver this
order"** checkbox (`BranchDashboard.jsx`, shown for every kind except
QUOTATION while `delivery.enabled` is on) reveals a Google Places
search box (`PlaceSuggestInput`,
backed by `lib/gmaps.js` — a shared Maps JS API loader with
`loadGmaps`/`placePredictions`/`placeDetails`/`estimateRoute`/
`currentPosition`/`fmtDuration`) plus a rider `<select>` fed by `GET
/api/branches/<id>/riders/` (`BranchRidersView` — approved
`BRANCH_RIDER`s allocated to the branch). The run starts at sale —
the delivery is born **EN_ROUTE** with `started_at` stamped on the
sale's timestamp (no rider click), and the `EN_ROUTE` "on the way"
SMS fires with the checkout send (alongside the `DISPATCHED` booking
text). Leaving the rider blank leaves an **unclaimed run** — any of
the branch's riders can still take it (claiming names the carrier,
it doesn't start anything). The
checkout payload gains a `delivery` object (`{address, lat, lng,
place_id, rider, note, eta_seconds, distance_meters}` —
`DeliveryInputSerializer` inside `SaleCreateSerializer`; delivery
requires a non-empty address and the named rider must ride for the
branch). When a Maps key is configured the till makes the **pin
compulsory** — a picked suggestion, not free text — **while a pick can
exist**: `placePredictions` reports a `status` per query —
`"ok"` (pickable rows), `"empty"` (answered, nothing to pick),
`"down"` (script blocked, key without a Places product, stubbed
service). `deliveryReady` only demands `dest.lat` while the last query
said `"ok"` — `"empty"`/`"down"` (or no key) fall back to the typed
address, so a broken or match-less lookup can never deadlock checkout.
`lib/gmaps.js` tries the new `AutocompleteSuggestion`/`Place` API
first (the only Places surface keys created after March 2025 get) and
falls back to legacy `AutocompleteService`/`PlacesService`. Once the
pin lands, the cart
estimates the route in the background (`estimateRoute` from the
shop's own Maps pin — `Branch.lat`/`Branch.lng` — falling back to
`currentPosition`, this till's GPS, for an unpinned branch) and
sends `eta_seconds`/`distance_meters` with the sale so every delivery
carries its expected time/distance for the delivered-runs comparison
(checkout waits ≤4 s for a still-running estimate, then just sends
what it has; no key or no pin → free-text address and no estimate).

The shop pin lives on `Branch` itself (`place_id`/`lat`/`lng`,
migration `0043`, same shapes as `Delivery`'s destination fields —
paired + range-checked in `BranchSerializer.validate`, serialized as
`null` not DecimalField's `""`). The register/edit branch modals
(`MyBranches.jsx` `BranchLocationField`) offer it three ways through
one field: free text (no pin), a `PlaceSuggestInput` map-suggestion
pick, or a **"Use current location"** button that captures the
device's GPS — a pick retyping clears the pin, a GPS/saved pin
survives label edits (coords don't come from the text), and the
pinned chip's ✕ clears it explicitly. The modals read the Maps key
from `/branches/pos-defaults/` once (`useMapsApiKey`, module-cached);
edit always sends the pin fields so a cleared pin is deleted, and
the branch tile shows a pinned check when `lat`/`lng` are set.
`DeliverySerializer` echoes it as `branch_lat`/`branch_lng` so the
rider portal prices the accepted run from the shop, not wherever the
rider's phone happens to be.

The `Delivery` model (`branches/models.py`, migration
`branches/0027_delivery` + `0034` for the confirmation fields) is a
1:1 on the sale: `EN_ROUTE → PENDING → DELIVERED | CANCELLED` — a
delivery is **born EN_ROUTE** at sale (the journey clock
`started_at` stamps on the sale's timestamp — the rider never clicks
start); `rider` null marks an **unclaimed run** any allocated rider
can still take (`accepted_at` stamps on the claim). OPEN/ASSIGNED
only survive on rows written before instant dispatch — a claim or a
staff assign transitions them to EN_ROUTE the old way. PENDING is
only entered when the *rider* completes a run
and recorded payment rows; the run then waits until a staff member at
the selling branch signs off the collected money. `confirmed_by` +
`confirmed_at` name the employee whose 6-digit `login_code` approved
the handover (`DeliveryConfirmView` — code must belong to an approved
non-rider user allocated to that branch when a branch role, and able
to `can_authorize("can_record_payments")` there; rider runs closed
with no payment collected — pay-later, prepaid, gift — and staff-side
completions still go straight to DELIVERED). Fields: `address`/
`place_id`/`lat`/`lng`/`note`, `rider`, `eta_seconds`+`distance_meters`
(the Google estimate — priced at the till when the pin lands, then
re-priced at accept from the shop's `branch_lat`/`branch_lng` pin —
the rider's own position is only the fallback for an unpinned branch;
a missing rider estimate keeps the dispatch-time one) and the
`accepted_at`/`started_at`/`delivered_at`/`cancelled_at` stamps —
`actual_seconds`/`eta_delta_seconds` properties power the
estimated-vs-actual comparison. Cancelling a receipt cancels its
delivery (inside `_cancel_sale` — covers PENDING too, and the
deliveries board can't cancel/release a PENDING run).

A dispatched sale prints an **extra delivery note** after the receipt
copies: `sale.delivery` (`DeliverySlipSerializer` — status/address/
note/rider_name/delivered_at — on `SaleSerializer`, and on
`SaleSummarySerializer` too so the receipts lists can badge dispatched
orders without loading the full payload — the status chip renders via
`DeliveryBadge` in `components/receiptMeta.jsx`, same tones as the
Deliveries board, on both `BranchReceipts` and the accounts
`Receipts`; `finish()` in
`BranchDashboard.jsx` synthesises the same block for offline-queued
sales) drives both a `DeliveryCopy` `.receipt-copy` inside
`ReceiptCopies` (modal + hidden `#pos-receipt` — the PDF/`@page` paths
paginate it like any copy) and a `buildDeliveryTicket` ESC/POS part
appended in `printSaleTicket`. The slip carries the client + phone,
destination, rider (or "any rider"), priceless item lines, TOTAL/PAID
and a bold COLLECT row for the outstanding balance, and a
received-by/sign/date block.

Endpoints (`branches/urls.py`, all under `/api/`):

- `GET /deliveries/` (`DeliveryListView`, `IsAuthenticated`) — riders
  see their own deliveries + unclaimed tickets (OPEN, or EN_ROUTE
  with no rider) on their branches; users with
  the `deliveries` section get the branch-scoped dispatch list
  (`?status=&branch=&from=&to=`). Response carries `maps_key` — the
  Google API key from POS defaults `maps.api_key` — so rider clients
  can price the ETA without another endpoint.

- `GET /deliveries/riders/?branch=<id>` (`DeliveryRidersView`,
  `SectionAccess("deliveries", "accounts")`) — the staff assign
  dropdown's options; accounts reads it for the receipt editor's
  delivery panel.
- `POST /deliveries/<id>/accept/` — rider takes an unclaimed ticket —
  an ASSIGNED one of theirs, an OPEN one on their branch, or a
  sale-born EN_ROUTE run nobody has claimed — or no-ops on a run
  that's already theirs. Taking a pre-start ticket (legacy
  OPEN/ASSIGNED) stamps `accepted_at`=`started_at` and fires the
  EN_ROUTE text; taking a sale-born run only stamps `accepted_at`
  (its clock and "on the way" SMS went at the sale — the dedupe key
  `delivery:<id>:EN_ROUTE` also blocks a resend). Either way it
  stores the client-sent `eta_seconds`/`distance_meters`. The claim
  is a conditional `UPDATE` — two riders can't win the same ticket.
- `POST /deliveries/<id>/deliver/` — rider (or deliveries-section
  staff) completes an EN_ROUTE run. A receipt still owing must send
  `payments` (validated by `SalePaymentCreateSerializer` — the branch
  till must be open, M-Pesa modes need `mpesa_code`, partial sums are
  allowed) plus `pay_later` if a balance remains, or just
  `{pay_later: true}` to leave the whole balance outstanding. When the
  rider records payments the run lands at PENDING, not DELIVERED.
- `POST /deliveries/<id>/amend/` (`DeliveryAmendView`) — correct the
  collection on a PENDING delivery before the branch signs it off
  (rider owner or deliveries staff, branch-scoped). Delivery-collected
  `SalePayment` rows are tagged with a `delivery` FK
  (`branches/0037_salepayment_delivery`) so the amend can reverse
  exactly this run's rows — compensating negatives per channel,
  payments are never deleted — then re-validates the corrected
  `payments`/`pay_later` against the restored balance. A rider's
  corrected collection stays PENDING; dropping the collection
  (pay-later) or a staff correction closes the run DELIVERED.
  Till-recorded payments are untouched, and a correction that drops
  full coverage pulls back the receipt's `confirmed_at` stamp (only
  when the rider/an amender stamped it). `DeliverySerializer` exposes
  the awaiting-sign-off set as `pending_payments` (tagged rows netted
  per mode+ref — the staff confirm modal and the rider's edit-modal
  prefill both read it) and `paid_modes` is net-per-mode so reversed
  channels drop off.
- `POST /deliveries/<id>/confirm/` `{code}` — staff
  (`SectionAccess("deliveries")`, branch-scoped) confirm a PENDING
  delivery's rider-collected payment; `code` is the confirming
  employee's 6-digit login code — validated as approved, non-rider,
  branch-allocated for branch roles, and permitted to record payments
  — and lands on `confirmed_by`/`confirmed_at`. Conditional update so
  a second confirm can't race in.
- `POST /deliveries/<id>/release/` — hands an ASSIGNED/EN_ROUTE
  ticket back to the claimable pool (clears rider + `accepted_at`;
  a started run keeps `started_at` — its clock began at sale — and
  stays EN_ROUTE, a never-started one returns to OPEN; the estimate
  stays — it's the order's quote and the next accept re-prices it
  anyway).
- `POST /deliveries/<id>/assign/` `{rider}` — staff allocate a
  claimable ticket (OPEN/ASSIGNED, or EN_ROUTE with no rider) —
  naming a rider dispatches on the spot (EN_ROUTE + `accepted_at`,
  stamping `started_at` and firing the EN_ROUTE text when the run
  hadn't started yet); `rider: null` clears the carrier back to
  unclaimed. A run already with a rider refuses — release it first.
- `POST /deliveries/<id>/cancel/` — staff cancel a non-closed
  delivery; the sale itself is untouched.
- `POST /receipts/<id>/delivery/` (`ReceiptDeliveryView`) — attach,
  edit or remove a receipt's delivery from the detail modal's "Change
  receipt" card; the authorising `code` needs
  `can_change_receipt_kind` (see that bullet for the full rules).

The `deliveries` section lives in `BRANCH_ROLE_SECTIONS` for
`BRANCH_MANAGER` only (company roles unrestricted; riders' only
section is `delivered` — their dashboard *is* the portal and
`/{role}/delivered` → `RiderDelivered.jsx` is their completed-runs
history, reached via the roles-pinned "Delivered" link in `mainNav.js`).
Staff side:
`/{role}/deliveries` → `Deliveries.jsx` (filter pills per status —
"To confirm" covers PENDING — branch + date filters, 15 s polling,
per-row assign select, cancel, and the estimate-vs-actual journey
line). PENDING rows show the amount the rider collected and a "Confirm
payment" button that opens a modal for the confirming employee's
6-digit code; confirmed deliveries carry a "Confirmed by <name> ·
<time>" line. The rider's `/delivered` history badges pending runs
"awaiting confirmation" and confirmed ones with the confirmer's name —
pending rows also list the recorded collection (`pending_payments`)
and a **"Correct details"** button opening `AmendModal` (same payment
UI as `CompleteModal`, prefilled from the tagged rows) that POSTs
`/amend/` so the rider can fix the mode/amount/M-Pesa ref — or flip
the run to pay-later — before the branch signs it off.
`RoleDashboard` renders a
Deliveries link card when `canAccessSection(user, "deliveries")`, and
`mainNav.js` adds the sidebar link.

Rider side: `RiderPortal.jsx` polls `/deliveries/` every 10 s and
toasts on new tickets, then per ticket: **Accept & ride** (browser
geolocation → `estimateRoute` → POST accept with the ETA), an
"On the way" panel with a live elapsed-vs-ETA clock + Google Maps
navigate link, **End delivery** (`CompleteModal` — paid receipts just
confirm; owing receipts get payment rows — mode/amount/`mpesa_code` —
or "customer pays later"), **Release ticket**, and a Delivered history
showing actual vs estimate. The Maps key a branch-side `PlaceSuggestInput`
and the rider ETA both need lives in POS settings group `maps`
(`{api_key}` — `GROUP_KEYS`/`_POS_SETTING_GROUPS`,
edited via the "Delivery" tab in `PosSettingsModal` — or the
defaults modal's System → "API keys" tab, same field — which also
holds the `delivery.enabled` on/off switch).

### Item combinations (combos)

Counter items can be defined as **combinations**: `ItemComponent` rows
(combo FK → component `StoreItem` + `portions`) hang off a `StoreItem`
created with `unit_of_measure="COMBO"`, `for_sale=True` and
`track_stock=True` — the combo tracks its own stock like any tracked
item, so at `stock_qty` 0 it shows OUT OF STOCK at the POS and cannot
be sold (serial tracking is blocked on combos). `components` is a
read/write nested field on `StoreItemSerializer` (`[{item, portions}]`;
components must be same-section, non-suspended, non-serial-tracked,
non-combo). Selling a combo deducts `qty` from the combo's own stock
AND `qty × portions` from each component (`STOCK_OUT`
movements `POS …` and `POS … (combo name)`); component stock is allowed
to go 0/negative — it never blocks a sale. The recipe is snapshotted
onto `SaleLine.components`; receipt cancellation restores the combo
stock and component stock for the components that were actually
deducted (matched by the `POS … (combo name)` movement). In the
production report (`/api/production-report/`), sales summary
(`/api/branches/sales-summary/`) and the POS `sold_qty` aggregate
(`pos-sold` cache on `GET /api/branches/<id>/items/`) and the item
analytics block (`items.all`/`top_amount`/`top_qty` on
`GET /api/analytics/`), those snapshotted component portions count
toward the component item's sold tally too — otherwise a
combo-consumed item would show zero sales and its stock-out would read
as unexplained variation (the `qty` in sales-summary includes them;
`amount` stays on the combo line only). Item analytics also counts the
combo's receipts toward each component and reports the combinations
separately in `items.combos` (with their current recipe as
`components: [{name, portions}]`) — rendered as a Combinations panel
at the bottom of `/{role}/analytics/items`, excluded from the tally.
Migration
`inventory/0017` flipped existing combos to `track_stock=True` with
`stock_qty=0` — stock them in from the Stock page before they sell.
Frontend: `components/ComboFormModal.jsx`, opened from the "New
Combination" sidebar link on `/{role}/store-management/counter-items`
(the pencil on a combo row opens it for editing); combos show the same
stock-tracking toggle as other items in `ItemManagement.jsx` and are
included in the bulk `/items/track-stock/` toggle. The form also takes
an optional image (same `StoreItem.image` upload as `ItemFormModal`) —
it posts `multipart/form-data`, so `components` is sent as flattened
`components[<i>]item`/`components[<i>]portions` keys which DRF's
`parse_html_list` expands back into the nested list; `image=""` clears
a saved image (`validate_image` passes `None` through — without that
guard clearing 400s). The picture then shows on the combo's POS
card/search row (`it.image` in `BranchDashboard.jsx`) like any item
image.

Receipts: the POS sidebar "Receipts" link opens
`/{role}/my-branches/:branchId/receipts` (public variant
`/branch/:branchId/receipts`) — `BranchReceipts.jsx`, same branch-token auth.
Its filter row shows the same **till-session picker** for staff
sessions — `useTillSessionRange`'s `branchId` arg scopes
`GET /api/till/sessions/` to the page's branch via `?branch=` and the
freshest till is pre-picked (live when open); picked coverage bounds
are ISO datetimes, so the local queued/synced-receipt merge compares
each bound at its own granularity (the `inRange` helper — whole-day
for YYYY-MM-DD, sub-day for datetimes). Branch-token-only sessions (no
staff JWT) can't list tills — `enabled = false` keeps the `DateFilter`
day default.
Clicking a row opens the shared `components/ReceiptModal.jsx` (extracted from
`BranchDashboard.jsx`) with `reprinted` → prints "*** REPRINTED ***" at the
top; pass `autoPrint={false}` when viewing history (the post-sale flow still
auto-prints). The receipt also renders PAID/BALANCE when the sale has
`SalePayment` rows, and a "*** CANCELLED ***" banner + `Cancelled by:` line
when `sale.is_cancelled`. Passing `onCancelled` + `cancelToken` (branch
token) adds a "Cancel receipt" action that opens `CodePromptModal` (6-digit
code → `sales/<id>/cancel/`); `BranchReceipts` wires it, `BranchDashboard`'s
post-sale receipt does not. `onPaid` + `payToken`
adds the same "Confirm payment" card the accounts modal renders (the
shared `components/PaymentForm.jsx` — mode grid, payment-details hint,
single/split amounts, client-side M-Pesa-code validation) above the
paper, inside the same `max-h-[94dvh]` scroll-column layout — a
`till_open === false` payload swaps the form for the accounts-style
amber "Till closed" panel with a Recheck button (`onRefresh` —
`BranchReceipts` passes `() => openSale(viewing)` to refetch the
detail). Submitting opens a `CodePromptModal` that POSTs
`{code, payments}` to `sales/<sale_id>/`.

`BranchReceipts` also has a **payment-method filter row** (the branch's
enabled `payment_methods` as pills) — it sends `?mode=` to
`GET /branches/<pk>/sales/` and scopes **confirmed receipts only**: a
receipt matches when a recorded payment used the mode
(Exists-subquery filter, no join fan-out on the `paid` annotation);
unpaid payables stay under "All" — their method is chosen when
payment lands. Locally held queued/synced rows match via the same
rule client-side (`matchPayMode`). Every live (non-cancelled,
server-held) row gets a checkbox under **any** filter — ticking
several opens the bulk-action bar (`Confirm N as cash` /
`Revert N to pending` / `Cancel N`, each button carrying its
eligible count) → `BulkRunModal` (one 6-digit code authorises the
batch; `can_record_payments` for cash, `can_void_receipts` for
revert/cancel) → sequential per-receipt POSTs (`sales/<id>/` with
`{mode:CASH, amount:balance}`, `sales/<id>/status/` with
`{status:PENDING}` — the POS wrapper of `receipts/<id>/status/`,
same `ReceiptStatusUpdateSerializer` + `_change_sale_status`, the
code holder recorded as `changed_by` — and `sales/<id>/cancel/`).
The run aborts on code/session/permission (+ closed-till) errors
and collects per-receipt ones — serial-held receipts refuse a bare
cancel and land in the failure list. Reference modes stay
one-at-a-time through the receipt modal. Company side: `/{role}/accounts/receipts` (`Receipts.jsx`)
lists ALL receipts by default — kind tab starts on "All Receipts" and
the branch filter on "All branches" (no `useBranchPick` pre-pin on this
page; `branch_scope_ids` still scope-limits BRANCH_* roles server-side).
The range control is the **till-session picker** (same
`useTillSessionRange` + `TillSessionSelect` + `SessionCoverageNote` as
the analytics pages — picking a session scopes `?from=`/`?to=` to its
coverage window and locks the branch select to the session's branch;
the freshest session (live till when open, else the most recent) is
pre-picked unless the URL carries `?day=`/`?from=`/
`?to=` — deep links keep their range with "All sessions" selected via
the hook's `autoPick` arg; an empty/denied sessions fetch falls
back to `DateFilter`; `/kra/receipts` passes `filterPersistKey` and
keeps the shared KRA calendar). A live search box debounces 250ms into
`?q=` — matched server-side
against receipt-number digits, client name/phone, serving employee,
branch, kind, total and payment M-Pesa codes (the code match uses
`Exists()` — a join would corrupt the `paid` annotation on summary
rows). It opens `components/ReceiptDetailModal.jsx` — a paper-style popup (zigzag edges,
status stamp, barcode footer, `#pos-receipt` print CSS) that fetches
`GET /api/receipts/<id>/` (staff JWT), records payments via
`POST /api/receipts/<id>/` and cancels via `POST /api/receipts/<id>/cancel/`.
`/{role}/accounts/receipts/:id` (`ReceiptDetail.jsx`) is a thin wrapper
rendering the same modal for deep links. Shared kind/status badges live in
`components/receiptMeta.jsx` (re-exported from `Receipts.jsx`).

### Production store

`productionNav` (`lib/storeNav.js`) order: Production Management →
Production Store → Production Requisition → Production Analytics →
Production Report → Production Settings. The store request/return pages
are NOT sidebar links — they live inside the Production Store page.

`/{role}/production-management/store` (`ProductionStore.jsx`) is the
store-facing hub for production — a read-only stock matrix identical in
shape to the store stock page (`StockOverview.jsx`): a
`StockActionSelect` dropdown in the card header routes to
`production-management/requests` ("Request from Store") and
`production-management/returns` ("Return to Store") via its `actions`
prop override — the same dropdown sits on the request/return pages too
(`value="requests"`/`"returns"` marks the current one, the other entry
switches over; the shared entries come from `productionStoreActions(base)`
in `lib/storeNav.js`), and the table lists items merged by name across every
stock scope — Item | Unit | one qty column per branch (main store +
each branch, scopes that fail are dropped), qty coloured by status via
the same `qtyTone` helper (no badge column, no prices — production
views strip money). Shelf/Counter tabs + search in the header;
live-refreshes via `useStockFeed`.

### Store requests (production → store)

`StoreRequest` + `StoreRequestLine` in `inventory/models.py` let production
request stock from the store. `GET|POST /api/store-requests/` (any staff JWT;
`?status=` filter), `POST /api/store-requests/<id>/approve/` and `.../reject/`.
Approving validates stock, deducts `stock_qty`, and logs a `TRADE_OUT`
`StockMovement` with `trade_reason=PRODUCTION` (reason `STORE REQUEST
STR-####`) — so it appears as "USED" in Production Management activity.
Only serial-tracked items can't be requested/issued; the insufficient
stock check applies to stock-tracked items only (untracked go
negative).
Frontend: `/{role}/production-management/requests` (`ProductionRequests`,
send form + history — linked from the Production Store page, not the
sidebar) and
`/{role}/store-management/requests` (`StoreRequests`, approve/reject +
decisions, link in `storeNav`).

Notifications: `context/StoreRequestsContext.jsx` (mounted in `main.jsx`
inside `ToastProvider`) polls `GET /api/store-requests/?status=PENDING`
every 15s while a staff user is logged in. New pending ids → bell ring
(`animate-bell-ring` keyframe in `index.css`) + chime (WebAudio, guarded) +
toast; opening any `/store-management/*` page (except the requests page
itself) with pending requests auto-opens `components/StoreRequestPopup.jsx`
(also on a new arrival while inside the store section). The header bell is
`components/StoreRequestBell.jsx` in `DashboardLayout` — live count badge,
click → `/{role}/store-management/requests`. `NavEntries` in
`DashboardLayout` auto-renders the same live count pill on ANY sidebar link
whose `to` ends with `/store-management` or `/store-management/requests`
(storeNav's "Store Requests", the "Store Management" links in
`MyBranches`/`RoleDashboard`, etc.) — no per-page wiring needed.
`StoreRequests.jsx` refetches
when the context's pending id-set changes and calls `ctx.refresh()` after
approve/reject.

### Store returns (production → store)

`StoreReturn` + `StoreReturnLine` in `inventory/models.py` — the mirror of
`StoreRequest`: production sends stock back. `GET|POST /api/store-returns/`
(same access + `?status=` filter as store-requests),
`POST /api/store-returns/<id>/receive/` and `.../reject/`. Receiving adds
`stock_qty` back (no availability check — the goods physically arrived)
and logs a `TRADE_IN` `StockMovement` with `trade_reason=PRODUCTION`,
reason `STORE RETURN RTN-####` — a system reason prefix, so the row is
`is_system` and locked from editing. Statuses are PENDING / RECEIVED /
REJECTED; only serial-tracked items can't be returned (suspended items
can). `TRADE_IN` counts as "Traded In" in `stock_report_rows`, shrinks
the unaccounted-trade pool in `ProductionUsageView` (`returned` field,
netted into `suggested`), and shows as "RETURNED" in the production
activity feeds (where it also nets the "used" figure).
Frontend: `/{role}/production-management/returns` (`ProductionReturns`,
send form + history — linked from the Production Store page, not the
sidebar) and
`/{role}/store-management/returns` (`StoreReturns`, receive/reject +
decisions, link in `storeNav`). `StoreRequestsContext` polls
`/store-returns/?status=PENDING` alongside requests — same chime/toast/
popup (`returns` prop on `StoreRequestPopup`, per-group review buttons),
and `NavEntries` badges the returns link with the pending-returns count.
`StoreRequestItemsModal` is reused with `refNo`/`byLabel`/`byName`/
`highlightOver` props.

### Requisitions

`Requisition` + `RequisitionLine` (`inventory/models.py`) are signed item
requests from a department, created from the New Requisition popup
(`components/RequisitionModal.jsx`, opened from the `Requisitions.jsx`
sidebar). The same page serves both `/store-management/requisitions`
(section = last-used store section) and
`/production-management/requisitions` (`<Requisitions production />` —
section forced to SHELF, since production requisitions draw on
raw-material items; page title becomes "Production Requisition").
`production` is passed through to `RequisitionModal`, which then hides
the buying-price/total columns, the grand total and the "LAST price"
search hint — production staff enter only the qty. Creating from that
page also sets `Requisition.is_production` (migration `0026`; fixed at
creation — the serializer ignores it on update so a store-page edit
can't flip it), and the flag strips money everywhere: the list's
Amount column, the detail table's Price/Total columns + grand total,
the mobile `qty × price` line, the share text's "Total", and the PDF
(`_story` drops UNIT PRICE/AMOUNT columns and the ESTIMATED VALUE
summary cell; heading reads "PRODUCTION REQUISITION"). The production
page also requests PDFs as `/requisitions/<id>/pdf/?production=1` —
`RequisitionPdfView` forces the qty-only layout for older requisitions
created before the flag existed. Each line still
submits the item's `last_buying_price` silently (0 for custom items)
so store-side reports keep their value estimates.

Both pages list every branch requisition — a production submission lands
in the store list for the store to approve. On the store page each row
follows its own `is_production` flag (`isProdReq`), not the page prop: a
`PRODUCTION`/`STORE` badge (violet/sky) marks the kind in the list and
the Requisitions Report, flagged rows keep their qty-only layout
(Amount shows "—", detail header reads "PRODUCTION REQUISITION", the
edit popup re-opens the shelf/qty-only form via `editing.is_production`
→ `section=SHELF` + `production`), and the same stripping applies to
the report's Amount column and share text.

Statuses: DRAFT → PENDING → APPROVED (REJECTED exists
in choices; approval is the final authorised state — an approved
requisition is authorised to be issued, so there is no separate
ISSUED step. Migration `0025` folded old ISSUED rows into APPROVED
and dropped `issued_by`/`issued_at`). The popup footer has three actions: **Clear requisition**
(wipes the form + the local draft), **Save draft** (POST/PATCH with
`status:"DRAFT"` — needs lines + the 6-digit code only; department and
supply date stay optional until submit) and **Submit requisition**
(`status:"PENDING"` — full validation: department, supply date, code).
`status` is a writable serializer field restricted to DRAFT/PENDING —
`validate_status` blocks PENDING→DRAFT, and `validate()` requires a
department for anything submitted. PATCH (`RequisitionDetailView`)
accepts DRAFT and PENDING requisitions, so a draft can be edited then
submitted (DRAFT→PENDING). Drafts are excluded from the requisitions
report PDF and the stock report's "requested" totals, and can't be
approved (approve still requires PENDING).

The popup opens EMPTY — low-stock items are only added when the user
clicks the **Prefill low stock (n)** button in the Requisition items
header (`prefillLowStock` — out-of-stock first, alphabetical within,
suggested qty = low-stock level − on-hand, min 1; only items not already
in the lines are added). Restored/edited lines have their stock figures
re-fetched on open.

Unsaved form state survives the popup closing: for a NEW requisition the
modal persists `{lines, department, supplyDate, signCode, notes}` to
`localStorage` as `ma_req_draft_<section>` on every change — closing via
X/Escape/backdrop loses nothing, and reopening restores it. The key is
only removed on a successful save/submit, via Clear requisition, or when
the form is fully emptied. Editing an existing requisition never touches
the draft key.

### Product stock in (production → counter)

Two endpoints feed produced portions into counter stock, and both wrap
each submission in a `ProductionBatch` (`inventory/models.py`, migration
`0021`) that groups its movements via `StockMovement.batch` and records
the utilisation maths — `qty_used`, `accounted_qty` (shelf-unit
equivalent of the declared output, Σ produced ÷ link `yield_qty`),
`waste_qty` (`qty_used − accounted_qty`; negative = over-yield,
allowed), `deducted_qty` (how much of `qty_used` was actually taken
from shelf stock now — see the `deduct` line param), `waste_reason`,
`note`, `created_by`:

- `POST /api/production-runs/` (`ProductionRunView`) — deducts a shelf
  item and credits counter items. Line
  `{shelf_item, qty, deduct?, produces?, waste_reason?}`: `produces` is
  an optional explicit allocation `[{item, qty}]` restricted to that
  shelf item's `ProductionLink`s (a subset is allowed → partial
  utilisation, over-yield allowed freely); when absent the run keeps
  the legacy behaviour of producing `qty × yield_qty` into EVERY
  linked item. `deduct` (0…qty, default `qty`) is how much to take from
  shelf stock NOW — when an earlier trade (approved store request,
  pre-batch run) already issued the stock, the covered part isn't
  deducted again; it's recorded as `batch.deducted_qty` so
  `qty_used − deducted_qty` counts as consumed prior trades. An
  optional top-level `code` records the run under that 6-digit-code
  user instead of the session user. Response `{movements, batches}`.
- `GET /api/production-usage/?shelf_item=<id>[&from=&to=]`
  (`ProductionUsageView`) — unaccounted shelf trades for the stock-in
  suggestion: TRADE_OUT(PRODUCTION) movements with `batch IS NULL`
  (store-request issues, pre-batch runs) minus each batch's
  `qty_used − deducted_qty`. Returns
  `{traded_out, covered, suggested=max(0, traded−covered), in_stock}`.
- `POST /api/production-stock-in/` (`ProductionStockInView`) — the
  manual counterpart: `{code, note?, lines:[{item, qty}]}`, no shelf
  consumed; `code` is required (`user_from_code` → `created_by`), each
  line's item must be a non-serial, non-suspended `COUNTER` item.
  `stock_qty` is incremented and a `PRODUCED` `StockMovement` is logged
  with reason `PRODUCTION STOCK IN[ — NOTE]`; all lines share one
  source-less batch (shelf_item/qty_used NULL).

Frontend: `/{role}/production-management/analytics`
(`ProductionAnalytics.jsx`, "Production Analytics" link in
`productionNav`; the legacy `/product-stock-in` URL redirects here) —
a **read-only generated view** of production activity (the stock-in
inputs were removed: figures come from recorded `kind=PRODUCED`
movements, nothing is entered). Four `StatCard`s summarise the
filtered period — production runs (distinct batches), portions
produced (Σ movement qty), stock-in lines and runs with wastage.

Below them, the **Shelf items card** gives the shelf→portion
variance per shelf item, four columns: **Portions sold** (Σ counter
portions sold in the range), **Est. used** (Σ portions
sold in the range ÷ link `yield_qty`, from
`GET /api/branches/sales-summary/` — the shelf stock sales imply
were consumed), **Traded** (the outstanding store-requested pool:
TRADE_OUT PRODUCTION minus batch `accounted_qty`+`waste_qty` minus
TRADE_IN PRODUCTION returns — same maths as
`ProductionUsageView.suggested`) and **Variance** (traded − est.;
amber positive = stock out but unaccounted by sales, rose negative =
sales exceeding the pool). Rows link to the shelf detail page; the
card header carries the page's filters — a **till-session select**
(labels are `branch · opened → closed|OPEN`, no user name) and a
search box (also filters the records card).
The shared pieces live in `components/TillSessionFilter.jsx`
(`useTillSessionRange` + `TillSessionSelect` + `SessionCoverageNote`).
Picking a session sets the range to its **coverage window** —
the previous same-branch till's `closed_at` → this till's
`closed_at` (the `coverage_start` field stamped on each
`/till/sessions/` row; receipts sold while no till was open are
absorbed, matching `_session_window_start`) — and restricts the
sales call to the session's branch via `?branch=`
(`SalesSummaryView` accepts it; a `branch=None` "general" till
leaves sales unscoped, matching `_session_flow`). `?from=/to=`
accept ISO datetimes; open sessions get an open `to` = live; the
"All sessions" pick resets the range to all-time. Once the
sessions list loads the pick **defaults to the freshest
session** — the live (open) till when one is open, else the
most recent (the API lists newest first). An optional `persistKey`
arg stores the pick in localStorage so pages sharing the key restore
it ("" = "All sessions"); only the analytics shell passes one today
(`SESSION_FILTER_KEY`).
`GET /api/till/sessions/` is
`SectionAccess("accounts", read=("production",))` so production roles
can list (not open) sessions.

Under it the batch-grouped **Production records** card lists the
generated stock-in movements (a run block shows the source item,
used/accounted/waste figures, "deducted X now" when the batch only
partially deducted, and signer; plain stock-ins show the note;
legacy unbatched rows render flat).

### Production detail pages

`/{role}/production-management/shelf/:itemId` and
`/{role}/production-management/counter/:itemId` share
`ProductionDetail.jsx` (`section` prop decides which side of the
`ProductionLink`s is shown). Both pages are read-only — no production
is recorded from them (`POST /api/production-runs/` is API-only; see
Product stock in). Both carry the same **till-session select** as the
analytics page (`useTillSessionRange` / `TillSessionSelect` /
`SessionCoverageNote` from `components/TillSessionFilter.jsx`;
default = the freshest session — live till when open, else the
most recent; "All sessions" = all-time):
every figure — sold,
stocked-in, issued, trades, the activity feed — is scoped to the
picked session's coverage window, and sales are branch-scoped to the
session's till (`sales-summary?branch=`).
Shelf pages show each linked counter item's stock, stocked-in
(`produced` from `/production-report/?from=&to=`), sold and the
shelf units the sales imply (sold ÷ yield = the analytics card's
"Est. used" for the same window); the footer sets `issued` (Σ
TRADE_OUT PRODUCTION), `returned`, the **outstanding pool** (the
analytics card's "Traded" — unbatched trades − batch-covered −
returns) and the generated equivalent (Σ stocked-in ÷ link yield).
Counter pages list EVERY shelf item that produced the item —
`ProductionLink` sources plus any other `shelf_item` on
`/production-batches/` whose `produced` lines include it (unlinked
sources are tagged "not linked"). Each row shows the link yield,
current shelf stock, `+N` portions produced for this item, Σ
`qty_used` across its runs and **Made ≈** (this item's produced
portions ÷ link yield — its share of the batch's shelf usage);
the footer totals stocked-in vs sold for the window. The hero
suffix ("sold today"/"in session"/"in range"/"all-time") tracks
the filter. The activity feed's PRODUCED detail
appends "· from {shelf_item}" via `movement.batch.shelf_item_name`.

### Production report

`/{role}/production-management/report` (`ProductionReport.jsx`) has
two top-level tabs — **Shelf items** and **Counter items** — and
carries the same **till-session select** as
the analytics page (`useTillSessionRange` / `TillSessionSelect` /
`SessionCoverageNote` — a pick scopes every figure to the session's
coverage window, default = the freshest session — live till when
open, else the most recent; "All sessions" =
all-time; sales stay all-branches
since `variation` compares them against global stock movements).
All figures come from `GET /api/production-report/`, with per-table
totals. Headers use plain language: Received (traded in), To
production (issued), Sold (est) (sold ≈ via links), Made (produced),
Used (usage), Shelf stock used (shelf equiv), Difference (variance),
Stock difference (variation), Opening stock, Stock left (closing).
All desktop tables on the page keep the **item column sticky**
(name only — `sticky left-0` + opaque bg, `w-40 truncate`) so it stays
visible during horizontal scroll; numeric cells are `whitespace-nowrap`.
The Unit column renders `unit_of_measure` as raw text (`—` when
empty) — `ItemTable` cols flagged `right: false` bypass the numeric
format/em-dash path.
**Counter items** shows the counter table (sorted
most-sold first) with stat cards and a "Counter items with no linked
shelf item" card for rows no `ProductionLink` points at. **Shelf items**
is the two-level drill-down: level 1 lists shelf items (received /
to production / sold est via links / difference / batch count) plus a
"With difference" stat card counting items where issued ≠
sales-implied usage, and a "Deliveries with no linked item" card for
source-less batches; tapping a row opens level 2 — four stat cards
(Sent to production / Made est / Sold est / Difference, all in the
shelf item's own
unit) then a per-linked-counter-item table: opening stock, made,
Made est. (produced ÷ yield), sold, Sold est. (sold ÷ yield), stock
left, totals row,
and a footer with "sent but not yet made" (`issued` − Σ
produced ÷ yield) plus the sent-vs-sold difference badge.

Each `/production-report/` row now also carries `issued` (Σ TRADE_OUT
with `trade_reason=PRODUCTION` in the window — the "requested from
store" figure) and `returned` (Σ TRADE_IN PRODUCTION — store returns);
both still feed the `usage`/`traded_in` ledgers as before. The
**shelf→counter analytics** the report is built around:
`variance = issued − sold_equiv` (sold_equiv = Σ sold portions ÷ link
yield, already on each row) — positive = stock went to production but
hasn't come back through the till (unsold portions, unrecorded
production or waste), negative = sold more than issued stock implies.
Counter rows get a computed `shelf_equiv`/`shelf_name` in the page
(`decorateCounter`, sold ÷ the counter item's first link yield — mixed
shelf units, so the column is never totalled).
Batch rows come from `GET /api/production-batches/[?from=&to=]`
(`ProductionBatchListView`) — the `ProductionBatchSerializer` fields
plus a nested `produced` array of the batch's PRODUCED movements
`[{item, item_name, unit_of_measure, qty}]`; per-item sold figures are
joined from `/production-report/` by item id (sold can exceed produced
since stocked portions are fungible).

### Stock movements

`track_stock` on `StoreItem` is an enforcement toggle, not a counting
one: **every** item keeps a running `stock_qty` (sales, movements,
production runs, stock-ins and receipt cancellations all update it, and
untracked items are allowed to go negative) — the flag only controls
whether selling/issuing/using is blocked when the balance isn't enough.
Reports compute opening/closing/variation for all items; untracked rows
are badged TRACKING OFF. Toggling tracking off keeps `stock_qty` (it
still clears `track_serials`/low-stock alerts and deletes serial rows).

**Quantities are 6-decimal** — every stock quantity column
(`stock_qty`, `low_stock_level`, `ItemComponent.portions`, all
`ProductionBatch` qty fields, `StockMovement.qty`,
`ProductionLink.yield_qty`, `RequisitionLine.qty`,
`StoreRequestLine.qty`, `StoreReturnLine.qty`, `StockTake.*_qty` and
`SaleLine.qty`) is `DecimalField(max_digits=12, decimal_places=6)`;
money stays at 2dp. Serializers mirror it (`decimal_places=6`,
`min_value=Decimal("0.000001")` where a qty is required) and
production math quantizes to `0.000001`. Frontend qty inputs are
`type="text" inputMode="decimal"` wired through `cleanQty()`
(`lib/num.js`) — digits plus a single "." only, so a decimal can
only appear when the user presses the fullstop key (blocks the
`type="number"` exponent hole where `1e-6` stored qty `0.000001`
and printed `0.00` receipts); money inputs keep `type="number"
step="0.01"`. `qtyInput()` (`lib/num.js`) strips padded zeros when
prefilling inputs ("10.000000" → "10") — decimals only display
when they exist.
`fmtNum`/`_fmt_num` format up to 6 fraction digits (money keeps its
2-decimal baseline) so stored precision is never silently rounded
away.

`GET|POST /api/stock-movements/` (list + batch create via
`StockMovementBatchSerializer`) feeds the Stock Movement Report
(`/{role}/store-management/stock-movement-report`, `StockMovementReport.jsx`
on top of the shared `PdfReport` table). `GET|PATCH
/api/stock-movements/<id>/` (`StockMovementDetailView` +
`StockMovementUpdateSerializer`) edits a movement's details — PATCH
requires `code` (6-digit code of an approved user via `user_from_code`,
stamped on `edited_by`/`edited_at` → `is_edited`/`edited_by_name` on the
serializer). Editable per kind: `qty` (re-balances `item.stock_qty` by the
delta; out-kinds cap the increase at available stock for stock-tracked
items; serial-tracked items reject qty edits), `buying_price`/`supplier`/`paid` (STOCK_IN — a buying
price change updates `item.last_buying_price` when it's still the latest
priced stock-in; supplier/trade-party go through `PartyInputSerializer` +
`_resolve_party`, so an id keeps the account & updates its contact while a
bare name find-or-creates), `reason`/`money_returned`/`returned_amount`
(STOCK_OUT), `trade_reason`/`trade_party` (TRADE_OUT), `reason`
(TRANSFER/PRODUCED). Frontend: clicking a report row opens
`components/MovementEditModal.jsx` (kind-specific fields + supplier/trade
party `LiveSuggestInput` + code field); `PdfReport` gained `onRowClick`
and `refreshKey` props (bump to reload rows). `PdfReport` shows the
generic mobile pattern on phones — a `sm:hidden` stacked card list
(labelled columns become label/value cells, unlabeled ones drop,
`onRowClick` rows get a chevron, totals become a labeled summary) while
`sm:`+ keeps the overflow-x table. `PurchaseReport` and
`StockMovementReport` both default the filter to today
(`defaultDateMode="day"`) and pass `groupByDay` + `groupSummary` —
`PdfReport` buckets rows by their `created_at` date under a
`dayLabel` badge header (Today / Yesterday / `DD MMM YYYY`) followed by
a per-group summary line (`groupSummary(g.rows)` → "Total KSh …" /
"In … · Out …"), in both the mobile card list and the desktop table;
inside a day the first column is a "Time" column rather than the full
datetime.

**Supplier payments on stock-in** — a STOCK_IN batch may carry
`paid` plus `payment_mode` (`SalePayment.Mode` choices),
`paid_from_till` and `payment_amount` (defaults to the batch's
purchase value — entered buying prices, falling back to each item's
`last_buying_price`). `paid` requires `payment_mode`; `paid_from_till`
coerces `paid` true and — when the scope's `till_required` — demands
an open `TillSession` for `stock_branch` (None = general till), then
`create()` writes an `Expense` ("STOCK PURCHASE — <items>", supplier +
branch + mode + amount) which is what deducts the money from the till's
expected balance; the movement rows link it via `expense` FK and carry
`paid_from_till`/`payment_amount` themselves. On the till-session
report those expenses break out of "Expenses paid" into their own
"Stock purchases" Money-out row (still deducted per payment channel)
and a `lists.stock_purchases` section itemises each batch — supplier,
the bought lines (name ×qty @price), paid-via mode, recorder and
amount — on the page, the printout and the PDF (picker key
`stock_purchases`). Out-kinds strip all four
fields. A till-paid delivery can't be flipped back to unpaid by
`StockMovementUpdateSerializer` (the expense would drift); the
mark-paid-later endpoint (`/api/stock-movements/pay/`) still only sets
`paid` — no mode/till picks there. Frontend: the stock-in forms
(`Stock.jsx`, `BranchStockModal.jsx`'s `SupplierDetails`) add
"Paid from the till?" + "Paid via" (filtered to the scope's enabled
`payment_methods`) + "Amount paid" (defaults to the stock-in value) and
open `components/SupplierReceiptModal.jsx` on success — a paid batch
prints a SUPPLIER PAYMENT RECEIPT (mode + "(Deducted from the till)" +
balance), a credit one a GOODS RECEIVED NOTE stamped PAYMENT PENDING,
both through `#pos-receipt` so `printReceipt`/receiptPdf handle them;
`buildSupplierTicket`/`printSupplierTicket` in `lib/printer.js` render
the same document as an ESC/POS ticket for the till's thermal printer
(auto-print tries thermal first, falls back to the system dialog).

**Serial-tracked items move by scanning serials** — a batch-movement
line may carry `serials: []` instead of `qty` (the serial count becomes
the qty, same rule as transfers/sales). `StockMovementBatchSerializer`
requires them deduped; STOCK_IN rejects serials already registered on
the item and bulk-creates `ItemSerial` rows, STOCK_OUT/TRADE_OUT
require the serials available (`in_transit=False`), delete their rows
and log `SerialEvent` STOCK_OUTs (note = the stock-out reason or
"TRADE OUT <party>"). `stock_qty` is re-derived as the remaining
available count. On `Stock.jsx` (counter/shelf stock-in, stock-out,
trade) a serial row's Qty cell is a "N serials" button that opens
`SerialPickModal.jsx` — scan/type serials (comma/newline paste allowed;
out-kinds also show the item's available serials as tap-to-add chips),
a numbered picked list with X per row + clear-all and a qty footer; it
only edits the picked list, never the item's stock. Picked serials
persist in `localStorage` —
`ma_stock_serials_<section>_<branch>_<tab>` on stock pages and
`ma_transfer_serials_<section>_<branch>` in `StockTransferPanel`
(`{itemId: {branchId: [serials]}}` — Sets serialized as arrays) — so a
reload or tab/branch switch restores them; only submitting the
movement or the user's clear removes them.

Models: `Client` (unique phone, auto-registered on sale), `Sale`,
`SaleLine` (snapshot name/uom/price + `serials` JSON list).
Stock rules in `SaleCreateSerializer`: serial-tracked items must list
existing serials (qty = serial count; serials deleted on non-quotation),
every other line decrements `stock_qty` and logs a `STOCK_OUT`
`StockMovement` — `track_stock` only decides whether insufficient stock
blocks the sale, so untracked items can go negative. QUOTATION never
moves stock. Client is optional for SALE, required otherwise.

Payments are `SalePayment` rows against a sale (split payments allowed) —
modes CASH, MPESA, MPESA_TILL, MPESA_PAYBILL, MPESA_POCHI, MPESA_PHONE,
VISA. `mpesa_code` is required for every mode in
`SalePayment.MOBILE_MODES` (all five M-Pesa-rail modes; for MPESA_PHONE it
holds the phone number paid from), enforced by `SalePaymentLineSerializer`
— shared by POS checkout `payments` and `POST /api/receipts/<id>/`.
`POST /api/receipts/<id>/` records payment(s);
`POST /api/receipts/<id>/cancel/` cancels a receipt: restores stock per
line only when the sale actually deducted it (matched by the `POS
<kind> <receipt>` `STOCK_OUT` movement — recreates serials / adds qty
back + `STOCK_IN` movement `CANCELLED
<receipt>`) and any amount already paid counts as a return in the day's
money flow. Pending receipts deduct nothing when cancelled.

Suspended items (`StoreItem.is_suspended`) only appear on the two
item-management pages: `GET /api/items/` filters them out by default —
`StoreItemListCreateView` only returns them with `?include_suspended=1`,
which `ItemManagement.jsx` passes (`staff_items_cache_key` takes the
flag, so both variants cache separately). Every other consumer — the
store-management overview, stock in/out/trade/take pickers,
requisitions, store/production requests, production settings/detail —
sees active items only. The same rule is applied inside the per-item
reports (`stock_report_rows`, `ProductionReportView`) and
`/api/production-links/` (links touching a suspended item are hidden,
and `ProductionRunView` ignores them when resolving `produces` — a run
produces into the remaining active links instead of erroring on an item
the user can no longer see). Transaction ledgers keep suspended item
names: stock movements, receipts, requisitions, store requests, stock
takes, supplier history and sales/item analytics are records of what
happened, not item listings. The items-report PDF
(`ItemsReportPdfView`) is the printout of the item-management page, so
it keeps suspended rows marked SUSPENDED.

Item images also bulk-apply per category: each category header on the
item-management pages carries an "Image" button opening
`components/CategoryImageModal.jsx`, which POSTs
`multipart/form-data` to `POST /api/item-categories/<id>/image/`
(`ItemCategoryImageView`, `SectionAccess("store")`, branch-scoped) —
an `image` file is stored once and every item in the category (suspended
included) points at the same path; `image=""` clears them all. Like the
item edit it requires the 6-digit code of an approved user, stamped on
each item's `updated_by`; the bulk `.update()` calls
`drop_item_caches()` directly since it fires no save signals. Per-item
exceptions are then changed or removed in the normal item edit popup.

`fifo_issued_costs(start, end)` (`inventory/views.py`) replays every
item's movement ledger and prices outflows FIFO: STOCK_IN / TRADE_IN /
PRODUCED stack cost layers (buying price — unpriced rows fall back to
`last_buying_price` — plus supplier and paid flag) and STOCK_OUT /
TRADE_OUT / TRANSFER drain the oldest layers first. It returns
`{item_id: {value, payable, suppliers, allocations}}` — `value` is the
FIFO cost of units issued inside the window; `payable`/`suppliers` keep
only the share drawn from supplier deliveries on credit (`paid` false —
same "owed" convention as the suppliers report PDF, so payable ⊆
balance) and `allocations` breaks that payable down per delivery
(`{movement_id: [qty, cost]}`).
`fifo_issued_costs` keeps a per-item "production pool" alongside the
shelf FIFO stack: PRODUCTION trade-outs move their drained cost layers
into the pool, PRODUCTION trade-ins drain it back to the shelf stack,
and counter-item sales (portions ÷ yield, combo-decomposed like the
production report — global, no branch scoping) drain it as estimated
shelf units sold; pool-shortfall units price at `last_buying_price`.
It returns `prod_qty` (the estimated units sold — the production
report's "Sold ≈" figure), `prod_value` (their FIFO cost) and
`prod_payable` (the unpaid-supplier share) per item.
`stock_report_rows` adds `issued_value` + `supplier_payable` +
`production_cost` + `production_payable` + `production_qty` per item —
`supplier_payable` is the FIFO cost of the issued (traded-out) qty in
the window (the unpaid-delivery-share figures stay internal to
`/api/supplier-payables/`); `production_qty` is shown as a
"Sold" column between "Trade Out (Issue)" and
"Trade In (Return)" (the units whose FIFO cost is the Production
Payable). The page's DateFilter defaults to `defaultMode="day"`
(today). The SHELF report (`StockReport.jsx`) shows `production_cost`
as a "Production Payable"
column (the FIFO cost of shelf stock issued to production in the range —
what production owes the store — with the unpaid-supplier share as an
"owed" sub-line when nonzero; its eye icon deep-links to
`{base}/production-management/shelf/<id>`) followed by the last
"Supplier Payable" column showing `supplier_payable`, whose eye icon
deep-links to
`{base}/store-management/shelf-suppliers?item=<id>&name=<name>` (the
`?item=` param auto-opens that item's supplier-account view).
`GET /api/stock-report/?per_day=1` (`stock_report_days` in
`inventory/views.py`) replays the same ledger one day at a time and
returns `[{date, rows}]` newest-first — `fifo_issued_costs` accepts a
`per_day=True` flag that buckets the FIFO window per UTC day (same
`day_start`/`day_end` bounds as `filter_date_range`), so each day's
`opening`/`closing` chain reconciles with the flat report. Days with
no movement/request/issued rows are dropped unless the range is a
single day. `StockReport.jsx` (both counter and shelf reports) always
fetches `per_day=1` and renders one `MovementTable` card per active
day (header = `dayLabel` badge + "N items moved"); the stat cards read
the latest day's rows — those carry the end-of-range balances.
`GET /api/supplier-payables/` (`SupplierPayablesView`,
`SectionAccess("store", "accounts")`, `?from=&to=&section=`) aggregates
it per supplier: `{suppliers: {id: {payable, balance, unpaid}},
items: {id: {balance, suppliers: {id: amt}}}, allocations: {movement_id:
{qty, cost}}}` — `balance`/`unpaid` are the unsettled-delivery totals
(Sum qty×buying_price over `paid=False` STOCK_INs); `allocations` is the
per-delivery share of the payable (issued units drawn from each unpaid
delivery + their FIFO cost). `Suppliers.jsx` renders both figures
("Balance" + "To pay — issued") on the supplier and item lists and
inside both account detail views, and `DeliveryLines` adds per-row
"Issued" + "To pay" columns from `allocations` so each unpaid delivery
shows what the supplier should be paid for its issued units.

### Branch stock transfers

`BranchTransfer` + `BranchTransferLine` (`inventory/models.py`) move
stock between catalogs — the sender may be the main store
(`source_branch=NULL`) or a branch; the target is always a `Branch`.
Endpoints (`/api/transfers/…`, `SectionAccess("store", read=("production",))`,
scoped by `?branch=`): list/create `?direction=in|out&status=`,
detail, `<id>/receive/`, `<id>/cancel/`, `<id>/ack/`, `summary/`.
**Send** (`BranchTransferSendSerializer`, atomic): validates target ≠
source, items belong to the scope, serial-tracked items need their
serials listed (deduped, `in_transit=False`, qty = serial count),
non-serial qty ≤ stock; creates lines, flags serials `in_transit`
(unsellable until resolution), deducts `stock_qty` and lands a
`TRANSFER`-kind `StockMovement` (reason `TRANSFER OUT <ref>`,
`movement.transfer` FK, ref auto-`TRF-####`).
**Receive** is **strict-match per line** and **partial**: the request
may carry any subset of pending lines (a line is pending while its
`qty_received` is NULL — no schema flag needed), and each submitted
line's `qty_received`/`serials_received` must equal what was
dispatched, else `400 {mismatch, lines:[ids]}`. On match it calls
`find_or_create_counterpart` (`inventory/services.py` — auto-creates
the item in the target catalog when absent), moves/reactivates serials
onto the target item, and lands `TRANSFER_IN` movements per line; the
transfer only flips to RECEIVED once every line has landed (partial
receives leave it IN_TRANSIT). **Cancel** (either side, note required)
restores source stock + unlocks serials with a `TRADE_IN` reversal
movement — for the still-pending lines only; already-received lines
stay on the target's books. **Ack** clears the closed outcome on the
source side (`source_acknowledged`). `summary/` returns `{incoming,
outcomes}` counts polled by `StoreRequestsContext` (15s, scoped to the
active stock scope — chime + toast + bell badge; `StoreRequestPopup`
lists incoming transfers and the bell navigates to the transfer page).
Frontend: `components/StockTransferPanel.jsx` replaces the old
"coming soon" card on the `{counter|shelf}-transfer` routes — incoming
card rows are compact (ref, route, item names, "x of y received"
badge) with a **Review & receive** button that opens a ModalShell
popup listing the lines: per-line qty input / serial chips, a
per-line **Receive** button (one item at a time) and **Receive all**
in the footer, plus **Reject consignment** (opens the cancel-note
modal); already-received lines render a green received badge and the
popup auto-closes when the last line lands. Send card (target branch
select + item qtys + serial chip/scan picker,
`item.available_serials`) and a sent/outcomes card (Recall for
in-transit, "Got it" ack for closed).

`GET /api/stock-version/` (`StockVersionView`, `IsAuthenticated`) returns
`{version}` = `latest_movement_id-count-max(edited_at)` — a cheap marker
that bumps on any stock submission, sale, cancellation, movement edit or
pay-mark. `context/StockFeedContext.jsx` (mounted in `main.jsx`) polls it
every 10s while a staff user is logged in (skips hidden tabs, refreshes on
visibilitychange); first poll is the baseline. `useStockFeed()` gives
`{version, refresh}` — pages watch `version` and call their loader with
`{silent:true}` (no spinner/toast on background refetch); after a local
submission they also call `feed.refresh()` to re-baseline. Wired into
Stock, StoreManagement, ItemManagement, ProductionManagement,
ProductionDetail, ProductionAnalytics, ProductionReport, StockReport,
StockTake, and StockMovementReport (bumps `PdfReport`'s `refreshKey`).
BranchDashboard is excluded — it already polls `/branches/<id>/items/`.

### Serial tracking

The `/{counter|shelf}-serial-tracking` routes (`SerialTracking.jsx`,
linked from `reportNav(base, section)` as "Counter/Shelf Serial
Tracking") drill into serial-tracked stock: the list shows items with
`track_serials` for the picked stock scope (serials count + in-transit
count), an item row opens its serial list (`serials` vs
`available_serials` = in-transit), and a serial opens its movement
timeline. `GET /api/items/<id>/serial-history/?serial=`
(`ItemSerialHistoryView`, `SectionAccess("store")`, branch roles limited
to allocated branches) rebuilds the journey across the whole item
family (same name+section in every scope — the key transfers use) from
the documents that already name serials: `ItemSerial.created_at`
(STOCK_IN "Serial registered"), `SaleLine.serials` (kind →
SALE/CREDIT/GIFT/QUOTATION + receipt ref; a cancelled receipt adds a
RETURN "back in stock" row), `BranchTransferLine.serials_sent`
(TRANSFER_OUT) / `serials_received` (TRANSFER_IN) with a RETURN row
when the consignment was cancelled un-received, and `SerialEvent` rows.
`SerialEvent` (`inventory/models.py`, migration `0030`) exists because
dropping a serial from an item's list (`_sync_serials` — or switching
`track_serials` off, which logs with note "SERIAL TRACKING DISABLED")
deletes its row leaving no trace; those removals are logged as
STOCK_OUT events so the timeline stays complete. Serial items can
never move through store requests / store returns / combos — stock
movements, sales, transfers and serial edits are the only paths.
Every `StockMovement` also records the serial numbers it moved in
`serials` (`inventory/models.py`, migration `0033`; populated by the
movement batch, POS sale/cancel, and transfer send/receive/cancel
paths — rows recorded before it carry `[]`). The movement payload
exposes `serials` + `track_serials`; `MovementEditModal` renders them
as a read-only serial list and locks the qty (a serial-tracked
movement's qty is its serial count — `StockMovementUpdateSerializer`
rejects qty changes on it). The same serial chip pattern marks
serial-tracked rows on `StockOverview.jsx` — the qty renders as a
clickable indigo chip opening a `ModalShell` serial list per scope.

### Stock settings (per-section)

The singleton `StockSettings` (`inventory/models.py`, migration `0019`)
holds a JSON `data` keyed by section (`COUNTER`/`SHELF`) controlling
which optional details the stock forms collect. Four fields, each
tri-state — `REQUIRED` (collected, compulsory), `OPTIONAL` (shown, not
compulsory), `OFF` (hidden entirely): `supplier` (stock-in supplier
name/contact/paid), `buying_price` (stock-in per-line price; when set it
also updates `StoreItem.last_buying_price`), `stock_out_reason`
(stock-out reason input; the money-returned questions are unaffected),
`trade_party` ("Picked up by" on Trade — additionally required for
`OTHER` trades unless OFF). Defaults preserve the old behaviour:
supplier/buying_price/stock_out_reason REQUIRED, trade_party OPTIONAL.
On the Trade form an `OTHER` reason swaps the optional "Picked up by"
pair for required **Trader's name** + **Trader's phone number**
`LiveSuggestInput`s (both live-search `/trade-parties/` by name or
contact, `pickValue` fills the contact) and the backend rejects OTHER
trades without a phone (stored party contact counts); each party is a
trader account tracked under Accounts → Traders (`GET
/api/trade-accounts/` + `/api/trade-accounts/<id>/` mirror the
supplier-account views — trades/returns counts, units and
`traded_value` priced at `buying_price ?? item.last_buying_price`;
`SectionAccess("accounts")`).
`stock_settings(section)` merges stored values over
`STOCK_SETTINGS_DEFAULTS`. `GET|PATCH /api/stock-settings/`
(`StockSettingsView`, `SectionAccess("store")`; PATCH merges per-key and
rejects branch roles other than `BRANCH_MANAGER`).
`StockMovementBatchSerializer` +
`StockMovementUpdateSerializer` enforce the modes per line item's
section (batch-level fields require when ANY submitted section does).

Frontend: `lib/stockSettings.js` (`STOCK_SETTINGS_DEFAULTS`,
`STOCK_SETTING_FIELDS`, `stockSettingsOf`, `canEditStockSettings` —
true for non-branch roles + `BRANCH_MANAGER`). `StockSettingsCard` is
the Required/Optional/Off segmented control, saved with PATCH
(`readOnly` prop disables editing — every entry point passes
`!canEditStockSettings(user)`). It renders at the bottom of
`/{role}/store-management/{counter|shelf}-items` (hidden for branch
roles) and on its own pages —
`/{role}/store-management/{counter|shelf}-stock-settings`
(`pages/StockSettings.jsx`, read-only for non-manager branch roles),
linked as
`{Section} Stock Settings` at the end of `storeNav()` and the Stock
pages' sidebar in `Stock.jsx`. `Stock.jsx` fetches `/stock-settings/`
with the items and gates each field (`show*`/`required`);
`MovementEditModal` does the same when editing a movement.

### PDF reports — share / download / print / open

Every PDF is built by reportlab in `inventory/pdf.py` (the till-session
report included — `build_till_session_pdf`, `PLAIN_THEME` chrome but
laid out like the printable till-session page, fed by
`branches/views.py`'s `_till_session_payload`). Reports share a
theme engine (`THEMES` + `_mk_theme`) — each report family has its own
colour identity + monogram mark (requisition doc = indigo "RQ",
requisitions list = violet, purchases = amber/procurement "PU",
suppliers = blue "SA", stock movements = cyan "SM", daily = emerald/
finance "DR"). Page chrome is drawn on the canvas, not in the story:
`_draw_masthead` paints a full-bleed dark-ink band (monogram tile, big
title, tinted subtitle, theme accent strip, white REPORT/status pill —
`right={"big", "pill", "pill_color"}` for the REQ number + status),
`_draw_running_header` paints the slim page-2+ header, and `_draw_edge`
the left page-edge spine; `_draw_footer` adds the chip + page numbers.
Under the page-1 masthead, `_draw_letterhead` prints the company
letterhead strip (name + tagline/address left, phone · email · PIN ·
website right) from `pos_defaults().company` — the global `company`
group in `PosDefaultSettings.data` (edited in `PosSettingsModal`
defaults mode); `_frames_and_chrome` fetches it once, lowers the
first-page frame past the strip, and `_draw_footer` centres the company
name.
`_themed_doc` (BaseDocTemplate + two PageTemplates, `chrome=` off for
the signed requisition whose canvas draws it all) wires this up; stories
start with `NextPageTemplate("later")`. `compact=True` (threaded through
`_frames_and_chrome`) swaps the dark masthead for
`_draw_masthead_compact` — a thin accent bar + one light band carrying
monogram/title left and the company letterhead right — used by the
daily report to save page-1 space and ink. `_meta_strip` renders rounded
KPI stat cards, `_report_table` the themed data table (deep header,
Paragraph headers so long labels wrap), `_section_heading` the accent-
bar section titles; `_meta_strip`/`_section_heading`/`_list_table` all
take `compact=` — the compact forms are deliberately minimal:
`_meta_strip` becomes one dotted "LABEL value" stat line over a
hairline, `_section_heading` a single line (bold title + grey
"count · desc" tail, total right, hairline under), `_li_para` puts the
grey meta tail on the SAME line as the bold title (rows only grow a
second line when the tail wraps or carries its own `<br/>`), and
`_signoff_row()` is the shared PREPARED/VERIFIED/DATE signature strip
used by both finance reports. To add a report: pick a
theme key (or add one to `THEMES`) and call `_generate_report(...,
theme)`; the daily report builds its own `section()` helper over
`_list_table` — empty sections fold into a trailing "No activity
recorded this day: …" line instead of heading + note.

The signed requisition (`build_requisition_pdf`, indigo "RQ") layers
more doc furniture on top. The items table leads with a title row
("Requested items · N lines" + grand total right) and a two-level
grouped header — ITEM / STOCK POSITION / COSTING band (theme.deep)
over light per-column labels — repeated on every page. Columns run
CURRENT STOCK (`_stock_cell` — green "AVAILABLE" when stock covers
the qty, rose "SHORT n" when it doesn't, "—" for custom/untracked
lines) then REQUESTED, so stock on hand reads before the ask;
under-stocked rows get a rose tint + left accent bar. Totals live in
a full-width summary strip (lines / total units / lines short /
ESTIMATED VALUE on theme.deep). A rose STOCK SHORTFALL callout
lists each under-stocked line when any exist. The canvas stamps a
round tilted status seal (`_draw_status_stamp` — double ring, company
name + status + date, STATUS_COLORS ink) top-right of page 1, and
draws the signature area as a rounded zebra card
holding two rubber-stamp marks (`stamp()` —
double-bordered, tinted-ink, slightly rotated): REQUESTED BY in indigo
and APPROVED BY in emerald (no login codes anywhere; pending slots are
dashed "PENDING SIGNATURE" outlines; the web `SigBlock`
mirrors them via `border-double` + `STAMP_TONES`). `RequisitionLineSerializer` exposes `in_stock`
(`item.stock_qty`) — the Requisitions detail table + the modal's line
rows show it (rose when qty > stock); custom/non-tracked items get
"—" / nothing.

`lib/pdf.js` (`openPdf`/`downloadPdf`/`printPdf`/`sharePdf`, all on
`apiBlob`) backs the Open/Share/Download/Print buttons on `PdfReport`
(Stock Movement + Purchase reports — both PDFs are **day-categorised**
like the on-screen table: `_generate_report`'s `groups=` mode renders
one `_section_heading` ("Tue, 22 Dec 2025" + count + day total/desc) +
`_report_table` per UTC day (`timezone.localtime(created_at).date()`),
newest first, with the `footers` band as the grand total and a TIME
column in place of DATE), `RequisitionsReport`,
`Requisitions`, `Suppliers` and `ItemManagement` — the item catalogue
report is `GET /api/reports/items/pdf/?section=&q=` (`ItemsReportPdfView`
+ `build_items_report_pdf`, teal "IT" theme, grouped by category with
tracking/status flags; `?q=` mirrors the page search box). The
production data-collection form is `GET
/api/reports/production-requirements/pdf/`
(`ProductionRequirementsPdfView` +
`build_production_requirements_pdf`, orange "PR" theme, buttons on
`ProductionSettings.jsx`) — a fill-in worksheet listing every counter
item's shelf requirements (Part A) and every shelf item's counter
contributions (Part B), pre-printed with existing `ProductionLink`s +
blank write-in rows, so staff can fill it by hand and key the results
back under Production Settings. Its `_form_table` keeps each item's
name in a column-0 SPAN (blocks are chunked at 20 rows — reportlab
can't split a rowspan) and the part titles are table rows repeated via
`repeatRows=2`, so headings never orphan at a page bottom — do NOT
rebuild it as heading + `_report_table` per item (a `keepWithNext`
heading glued to a >page table jumps to a fresh page and strands a
mostly-empty page). They return a result code (`opened`/`downloaded`/
`printed`/`shared`/`copied`/`aborted`) that callers map to toasts via a
`messages` arg. Gotchas the implementation works around: `window.open`
must run synchronously inside the click handler (`openPdf` pre-opens a
"Preparing report…" tab, then navigates it) because a slow hosted fetch
outlives transient user activation and the popup gets silently blocked —
popup-blocked falls back to downloading; `navigator.share`/`clipboard`
are HTTPS-only and share also needs activation, so `sharePdf` cascades
file-share → text-share → clipboard (with an `execCommand` fallback) →
download; `printPdf` prints through a hidden iframe (`afterprint` or a
120 s timeout cleans it up) and uses the native share sheet on
iOS/Android. Pass a `filename` to `openPdf`/`printPdf` so the download
fallback has a name. Backend `_pdf_response` must stay a plain
`HttpResponse` — NOT `FileResponse`: LiteSpeed's `wsgi.file_wrapper`
calls `fileno()` on the stream, `BytesIO` has none, and the connection
dies mid-response → the browser reports "Cannot reach the server".

### Accounts — expenses, prepayments, till, daily reports

`branches` app also holds `Expense` (supplier FK, optional branch FK,
description, amount, `mode`) and `CustomerPrepayment` (client FK, optional
branch FK, note, amount, `mode`). Staff endpoints:
`GET|POST /api/expenses/` (GET takes `?from=`/`?to=` + `?branch=`, first
200 rows — feeds `/{role}/kra/expenses`), `GET|POST /api/prepayments/`
(supplier/client
resolved by name like `_resolve_party` / POS client logic — new accounts
auto-created), and `GET /api/clients/?q=` for staff-side client
suggestions (the branch-token one is under `/api/branches/<id>/clients/`).
POST `/api/expenses/` requires an open till for the expense's branch
(the general till when `branch` is null) — `ExpenseCreateSerializer`
400s otherwise. `/{role}/accounts/expenses` (`AccountsExpenses.jsx`)
is the expenses workspace: a "Fixed expenses" settings card backed by
`FixedExpense` (name, optional supplier/payee, optional branch, amount,
`due_day` 1–31, note, `active`; serializer `next_due` clamps to the
month's last day) with add/edit/delete, and an "Other expenses"
breakdown of `Expense` rows — Record expense is enabled only when a
matching till is open (`GET /api/till/sessions/?open=1`; the backend
gate re-checks regardless). Fixed-expense endpoints:
`GET|POST /api/fixed-expenses/` (scoped + `?branch=` like expenses)
and `PATCH|DELETE /api/fixed-expenses/<id>/` — both
`SectionAccess("accounts")`.

Till: `TillSession` (branch FK nullable, `floats` JSON `{MODE: amount}`,
`opening_float` property = total, `expected_amounts` + `closing_counts`
JSON captured at close, `variance` property = counted − expected (the
session report's Difference row instead recomputes counted − **live**
expected per channel — an uncounted channel reads as 0 — so post-close
corrections can't leave the row disagreeing with the matrix; the
frozen figure survives as the total's "Recorded at close" tooltip),
`is_open`, opened/closed by+at — one open session per branch incl.
NULL/general, enforced at the DB level by `open_branch_key`: a unique
nullable column set to `branch_id or 0` while `is_open` and NULL when
closed — maintained in `TillSession.save()` (appended to
`update_fields` automatically), populated for existing open tills by
migration `0019`; a concurrent second open hits the unique index and
`TillSessionOpenSerializer.create()` turns the IntegrityError into the
same `branch` validation error the `validate()` pre-check raises) and
`TillDrawing` (kind BANKING/OWNER_DRAWING, `mode`, `splits` JSON
`{MODE: amount}` spreading the drawing across channels — empty on
unsplit rows, `amount`, `transaction_cost`, `cost_mode` = channel the
fee left; `total_deducted` = amount + cost, `channel_amounts` =
per-channel totals incl. the fee — the banking row in till/report
money flow iterates it, so a split drawing shows one transaction per
channel; `received_by` — migration `0020` — is the required name of
who physically received the withdrawal, surfaced on the banking
list/report/PDF and as the DRAWING transaction `ref`). The
`DrawingModal` always shows the per-channel amount grid for every
activated channel (total must equal the amount — at least one channel
> 0; when a transaction cost is set and several channels are enabled a
"Charge fee to" select picks its channel) plus a required "Received
by" name input. Endpoints:
`GET|POST /api/till/sessions/` (`?branch=`, `?open=1`; list rows carry
`opening_variance` = the session's opening float minus the previous
same-branch till's closing balance — counted amounts when recorded,
else expected — via `_previous_session()`/`_closing_balance()`);
`?live_variance=1` additionally recomputes each closed session's
Difference live (`_session_flow` at `closed_at`, `rows_only`, one
shared `_till_map`) — rows get `live_variance` (counted − live
expected; null for open/uncounted sessions) + `variance_modes`
(non-zero per-channel diffs; uncounted channels read as 0). Opt-in
because the same endpoint feeds the analytics/receipts session
pickers, which don't need per-session flows — `AccountsTill` is the
only caller. `variance` stays the frozen-at-close figure
(frontend shows it as a "Recorded at close" tooltip when the live
number differs),
`POST` accepts optional `variance_reason` (audit note stored on the
session when the open float doesn't match the last close),
`GET /api/till/last/` (`?branch=`, omit for the general till) returns
`{found, closed_at, closing_balance, variance}` for the most recent
closed till — the open modal's starting-variance check,
`POST /api/till/sessions/<id>/close/` (optional `{counts:{MODE: amt}}`),
`POST /api/till/sessions/<id>/edit/` — till edits: `{floats, note,
variance_reason}` on an open till; closed tills additionally take
`{closing_counts}` and require `code` = a DIFFERENT approved user's
6-digit code (self-code rejected). Open tills may only be edited by
`opened_by` (or staff); floats edits on closed tills shift
`expected_amounts` by the per-channel delta so variance stays honest,
and post-close drawing edits (`PATCH /api/till/drawings/<id>/`)
re-freeze `expected_amounts` by recomputing the flow at `closed_at`
(audited as `{field: "expected", channel, from, to}` changes) for the
same reason.
Every save writes a `TillSessionEdit` (migration `0018`) — session FK
(`edits`), `edited_by`, `verified_by` (null for open-till self-edits),
`changes` = `[{field, channel?, from, to}]` — exposed nested on
`TillSessionSerializer` (which also exposes `opened_by` for the
frontend's opener check),
`GET|POST /api/till/drawings/`,
`GET /api/till/sessions/<id>/` — session detail: its money-flow `rows`
(`_session_flow()` helper — opening_float / sales [payments on receipts
issued inside this till's coverage — own + floating] /
pending_collected [payments on SALE receipts issued OUTSIDE the
window — under another open till, or floating before it — the
"Pending receipts paid" row] / credits_collected [same but on CREDIT
receipts — the "Credit receipts paid" row] / credits /
prepayments / returns / expenses / stock_purchases [stock-ins paid
from the till — their Expense rows are split out of `expenses` so the
Money out row shows the deduction per payment channel] / banking,
plus the derived bottom
lines `collected` [= the four money-in rows], `revenue` [= collected −
returns − expenses − stock_purchases — banking is a transfer, not a
cost] and `expected`
[= float + revenue − banking]), `info` (no-money issued values —
the paper side reads Confirmed + Pending + Credits + Gifts = Total
sold: confirmed_win / pending_win_total [window SALE receipts split
fully-paid vs still-owed], credits_sold, gifts, sales_all
[SALE+CREDIT+GIFT]; plus pending_receipts / credits_balance
[outstanding, all-time — only the "sold = collected + owed" check row
reads them; the money-flow rows show no still-owed cells — a still-owed
balance isn't money that moved],
pending_win / credits_owed_win [THIS window's unpaid slices — the
paper rows' amber cells], `cancelled_value` [face value of receipts
voided in-window — the "Voided receipts" paper row under Total sold;
its per-channel `paid_by_mode.cancelled_win` = the same payment set
the Returns row subtracts, which is also why money-in rows can exceed
the paper side], `paid_later_total` [payments on this window's
receipts recorded AFTER `end` — settled on other days / under other
tills; the memo "Paid later (other days)" paper row and the
`lists.paid_later` section], and `paid_by_mode` per-channel paid maps:
sold [all-time], sold_win / confirmed_win / pending_win_paid /
credits_win [window sets], pending / credits_owed [all-time owed
sets], paid_later [the paid-later set]), plus a chronological
`transactions` list (type/ref/detail/mode/signed amount), plus
`opening_variance` vs the previous same-branch close.
`lists.collected_credits` / `lists.collected_pending` /
`lists.paid_later` rows carry the
full provenance: `ref`, `client`, `sale_created_at`, `sold_by`
(served_by), `sold_till`, `cleared_by` (payment.created_by),
`cleared_till` — till tags are `{id, by, at}`. `sold_till` is the
session actually OPEN when the receipt was issued (`_open_till()`);
`cleared_till` + `collections[].till` use `_covering_till()` (first
session to close after the event; floating activity belongs to the
next till). A payment lands in `pending_collected` (SALE receipts) /
`credits_collected` (CREDIT receipts) / the
"Collected here for other tills" lists whenever the receipt was issued
outside the till's coverage window — `sold_till` a DIFFERENT session
(a pending receipt left in a till that closed unconfirmed, labelled
"Pending/Credit receipt paid — other till") or a floating receipt
predating
the window (`sold_till` None, labelled "Pending/Credit receipt paid"). A
floating receipt issued inside the window still counts as the
collecting till's own `sales`/`credits`. `paid_later` is the mirror:
payments on THIS window's SALE/CREDIT receipts with
`created_at > end` — money belonging to the till's paper side that
never touched its drawer (it stays out of the flow rows).
Issued-receipt rows (`lists.pending` / `lists.credits`) carry
`sold_by` + `collections` — every payment ever recorded against the
receipt (`{amount, mode, created_at, by, till}`) so a till can see
which of its receipts were cleared later and under whose till. On the
session page the issued-receipt sections ("Pending receipts (this
till's)" / "Credit receipts (this till's)") highlight collections
tagged to a different till in amber and total them in a footer
("Collected under this till" / "Collected under other tills" /
"Still owed"); the "Collected here for other tills (...)" sections
show a "Money in — collected under this till" total.

**Floating receipts**: a session's coverage window starts where the
previous till for the same branch closed (`_session_window_start()`) —
or is unbounded for the branch's very first till — NOT at `opened_at`.
So receipts/payments/expenses/etc. recorded while no till was open stay
"floating" only until the next till opens, which absorbs them (none
remains floating). Transactions pre-dating `opened_at` carry
`carried: true`; the detail response includes `window_start`; the
session-open response includes `carried_receipts` (count absorbed).

**As-at-`end` snapshot**: every receipt set in the report (the issued
lists, the owed/paid maps, the items tally) treats `cancelled_at > end`
as still live — a receipt voided AFTER the till closed stays billed and
collected on this till's report (its void and refund are the covering
till's event: `ret_qs`/`cxl_qs` only catch `cancelled_at` inside the
window). Without this the paper side retro-mutates on post-close voids
while `pay_qs` keeps the payments — an unexplained gap between Total
sold and This till's receipts.

**Netted voids**: payments on receipts voided INSIDE the window net out
of the money-in rows (the money came in and went back under this same
till — the events stay in the transaction log flagged `voided`/`—
netted`); `returns` then only carries the part of the refund covering
money paid BEFORE the window (`p.created_at < start`), so a receipt
paid and voided in the same window shows Returns 0 and the Voided row
carries the collected total. Revenue/expected are unchanged either way
— this is presentation, the drawer math nets identically.

**Daily target**: `TillSession.target` (nullable Decimal, migration
`branches/0021`) — the sales amount the till is expected to issue that
day. Set optionally at open (`TillSessionOpenSerializer.target`, the
"Daily sales target" field in `TillOpenModal`, pre-filled from the
previous closed till's `target` — `TillSessionLastView` returns it);
every later change goes
through `POST /till/sessions/<id>/edit/` and ALWAYS needs a second
employee's `code` who has `can_edit_till` (open or closed — a
target-only payload is also the one edit a non-opener may make on an
open till). Audited as `{"field": "target"}` `TillSessionEdit` rows.
Attainment is measured on `info.sales_all` (Total sold — issued
SALE+CREDIT+GIFT receipt value; quotations excluded) and follows the
session page's date filter; the `AccountsTillSession` "Daily target" card shows
amount/percent + progress bar and opens `TillTargetModal` (amount +
authorising code) for `can_edit_till` users. The till list
(`AccountsTill`) shows the target per session. The daily report sums
the day's till targets per branch into `target` and splits each
branch's target evenly across the employees who sold under it —
`employees[]` gain `target_share` / `target_pct` (null when no target);
`AccountsReportDetail` adds Target share / % of target columns + an
attained-% footer, and `build_daily_report_pdf` prints the target +
attained % in Money flow, `target …` in till-session meta, and
`share …% of target` per employee. Tests: `branches/test_till_target.py`.
The live POS widget polls `GET /api/branches/<id>/target/` (branch-token
auth — see the branch-token endpoints list above); tests:
`branches/test_branch_target.py`.

Daily reports: `GET /api/reports/daily/` lists every date with activity
(incl. till/payment/cancel-only days); `GET /api/reports/daily/<YYYY-MM-DD>/`
returns the **money flow** — `rows` keyed opening_float / sales / credits /
prepayments / returns / expenses / banking / expected, each split by payment
mode — plus `pending_receipts` (outstanding balance of the day's SALE
receipts) and `credit_balance` (same for CREDIT receipts — both render in
their own itemized sections, not inside the Money in rows), and itemized
lists: `items_sold`, `sale_payments`, `pending_sale_receipts`,
`credit_payments`, `credit_receipts`, `returns` (cancelled receipts),
`expenses`, `prepayments`, `drawings`, `till_sessions`, `employees`
(per-`served_by` receipts/items/value). Collections are grouped by the day
the *payment* was made, so paying an old receipt shows on today.
`?branch=<id>` scopes everything.
`GET /api/reports/daily/<YYYY-MM-DD>/pdf/` (`DailyReportPdfView`, same
`SectionAccess("accounts")` + `?branch=` scoping) renders the same data
as a PDF via `build_daily_report_pdf` in `inventory/pdf.py` — the
payload assembly is shared through `_daily_report_payload(request, day)`
in `branches/views.py`, and `_pdf_response` is imported from
`inventory.views`.

Party portals: `GET /api/clients/?all=1` lists every client with
`receipts`/`billed`/`paid`/`balance`/`prepaid` totals (without it, the
endpoint still returns ≤8 name/phone suggestions). `GET /api/clients/<id>/`
is the client portal — `{client(+billed/paid/balance), sales, prepayments}`.
`GET /api/supplier-accounts/` lists suppliers with
`expenses_total`/`expenses_count`/`deliveries`/`deliveries_value`/
`credit_deliveries`; `GET /api/supplier-accounts/<id>/` returns
`{supplier(+totals), expenses, deliveries}` (deliveries = STOCK_IN
StockMovements). All four are `SectionAccess("accounts")` and
branch-scoped via `branch_scope_ids()` where the data has a branch FK.
Credits reuse `GET /api/receipts/?kind=CREDIT` (grouped by client
frontend-side).

Frontend: `/{role}/accounts` is a hub — its hero carries a "Record
prepayment" button that opens `PrepaymentModal` (no open till required —
unlike expenses) — the sidebar splits the section into "Till" →
`/{role}/accounts/till` (`AccountsTill` — two tabs: "Till sessions"
and "Daily reports", switched via `?tab=reports`; the reports tab
embeds `components/ReportsList.jsx`, the shared day list also used by
the standalone reports page) and "Reports" →
`/{role}/accounts/reports` (a thin `AccountsReports` wrapper around
the same `ReportsList`) → `/{role}/accounts/reports/:date` (money-flow
matrix + itemized sections). The matrix carries a rightmost **Total**
column per flow row plus **Total money in** / **Total money out**
subtotal rows after each group and a grand-total cell on **Expected in
till** (`FLOW_GROUPS` in `AccountsReportDetail.jsx` — each labelled
group's `keys` drive its subtotal, same convention as the till-session
matrix's Total collected / Revenue). Under Expected in
till, the matrix adds **Money counted at close** + **Variance** rows
(`countedSessions` = the day's sessions with `closing_counts`) —
per-channel and total, counted vs each session's recomputed
`live_expected` (close-time `expected_amounts` fallback; an uncounted
channel counts as 0, same rule as the till-session Difference row).
Its till-sessions section shows the same closing figures per till:
`opened → closed` times, a **Counted** column (Σ `closing_counts`,
per-channel tooltip) and a **Variance** pill — the same live
convention as `AccountsTill`, with the close-time `variance` +
`variance_reason` as the pill tooltip when post-close edits drifted it. The till tab shows the sessions table:
branch/opened/closed/employee/
opening-variance/variance/status — the Variance column is the LIVE
figure (`?live_variance=1` → `live_variance`, counted − recomputed
expected like the session report's Difference row) with per-channel
chips under it (`variance_modes`) and the frozen `variance` on a
"Recorded at close" tooltip when they differ; the Net variance stat
card sums the live figures too; clicking a row goes to `/{role}/accounts/till/<id>`
(`AccountsTillSession`: session's money flow + counted/variance rows +
transactions). The session page's DateFilter defaults to ALL TIME —
that IS the coverage window (`_session_flow` already bounds
everything to prev-close → close itself), and a date selection can
only clamp inward (the filter's local calendar days are read as UTC
days by `day_start`/`day_end`, so e.g. "day 16 Dec" drops activity
between local midnight and 03:00 EAT — carried overnight payments
stop reaching `expected`). When a filter IS active the payload adds
`coverage_variance` — counted − expected over the full coverage
window, the same figure the list's `live_variance` computes — and
the Difference row surfaces it under its total ("whole session ±X"
+ tooltip) so the two pages never silently disagree; a till's
Difference row matches `live_variance` whenever the filter is "all".
"Open new till" → `TillOpenModal` (per-channel floats; when a previous
close exists for the branch it live-shows the starting variance and
blocks submit behind a confirm step — proceed/go-back + optional
variance reason saved on the session; it also fetches
`/till/sessions/?open=1` on open and replaces the form with an
"already open" notice — who/when — when the picked branch, or the
general till, already has one). The sessions table shows the
per-row `opening_variance` column, and `AccountsTillSession` shows the
opening variance + reason in its header meta.
"Close till" → `TillCloseModal` (per-channel counted amounts prefilled
with expected → variance). On a successful close the modal stays open on
a success step (recorded variance + a "Print daily report" button that
`printPdf`s `/api/reports/daily/<closed-day>/pdf/` scoped to the till's
branch). The `AccountsTillSession` header's Open/Share/Download/Print
buttons no longer hit the daily-report endpoint — they deep-link to the
**till-session report view** `/{role}/accounts/till/:id/report`
(`AccountsTillSessionReport`), a preview page that reuses the page's
own components so the on-screen view matches the data behind the PDF
(letterhead from `pos-defaults` `company`, honours the page's active
`?from`/`?to` filter, forced light theme while mounted, responsive on
any device). `?act=print|pdf|share` auto-runs an action once data loads
(the param is then stripped). Every report action first opens
`components/TillReportOptions.jsx` — a checkbox picker of the report's
sections (`TILL_REPORT_SECTIONS`: target/flow/pending/credits/gifts/
cancelled/banking/items/collected_credits/collected_pending/
paid_later/store —
all ticked by default, ≥1 required; "store" hidden when the viewer
can't see it) that becomes `?sections=a,b,c` on the report URL, and for
print a paper picker (`?paper=80|58`; A4 is the default and omits the
param). The report page honours both: `TillSessionBody` takes a
`sections` Set prop gating each block, the PDF endpoint forwards
`sections` (`build_till_session_pdf(..., sections=)` wraps the
target/flow blocks in `if "<key>" in show:` and `section()` early-returns
on its `skey`), and `?paper=80|58` narrows the `.till-report` preview
(`tr-narrow` CSS flips Tailwind's sm:/md: variants to the mobile layout
— in print the roll-width page box does the same on its own) and
injects `@page till-report { size: <W>mm <measured>mm; margin: 0 }` so
window.print() emits one continuous slip sized like the POS receipts.
The report toolbar's Sections/Print/Share/Download buttons re-open the
same modal (action "view" only updates the URL/preview); confirmed
choices persist in `?sections`/`?paper` so later actions reuse them.
Print runs `window.print()` on the
`.till-report` DOM (`@page till-report` + `@media print` rules in
index.css); Share/Download fetch
`GET /api/till/sessions/<id>/pdf/` (`TillSessionPdfView`, same
`SectionAccess("accounts")` + `?from`/`?to` + branch scoping as the
detail view) via `lib/pdf.js` — `build_till_session_pdf()` in
`inventory/pdf.py` renders the session payload (`_till_session_payload()`
shared with `TillSessionDetailView`) in the **same format the page
prints**: session title + status/edited badges + meta line, the Daily
target block (progress bar + employee performance), the money-flow
matrix (one column per channel + still-to-collect/gifts/total — the
paper side first: Confirmed / Pending / Credit receipts / Gifts =
Total sold + the sold=collected+owed check, then the actual money
movement: float, money-in rows → Total collected, returns/expenses →
Revenue, banking, expected-in-till and counted/difference rows),
then the itemized light-header tables with
the page's exact columns (pending/credit receipts incl. Money +
Collections cells and per-till footers, gifts, cancelled, banking,
items sold + combos, collected-for-other-tills, shelf stock when
`section_allowed(user, "store")` — reuses `stock_report_rows()`, the
extracted `StockReportView` core) — plus the shared `_signoff_row`.
Helper: `_till_table()` + `_TT_*` styles + `_badge()`; empty sections
print their "No … in this window." note like the page. Earlier versions
rasterized the page DOM into a screenshot-style PDF — don't bring that
back. The shared
view pieces (SectionCard/ListSection/TillSessionTitle/TillSessionBody,
fmt helpers, MONEY_IN/OUT, PAPER_ROWS/PAPER_TOTAL) live in
`components/TillSession.jsx`. Editing: an "Edit till" header button opens
`TillEditModal` — shown to `opened_by` while the till is open (floats /
note / variance reason) and to everyone once closed (adds counted-amount
fields + a verifying employee's 6-digit code). Edited tills show an
amber "EDITED" pill (`FileDiff` icon) next to the status badge on both
the sessions table and the session header — clicking it opens
`TillEditsModal`, which lists every edit's editor, verifier and
per-field from → to diff. The daily report's "Till sessions opened"
section offers the same per-row Edit link (fetches the session detail
for `edit_modes`) and EDITED pill. The entry modals (`ExpenseModal` /
`PrepaymentModal` / `DrawingModal`) open from the till
session page sidebar — `tillActionsNav({onExpense, onPrepayment,
onDrawing, locked})` (`locked` greys + disables them with a lock icon on
closed tills; `lockedBranch` pins each modal's branch to the till's) —
and `ExpenseModal` also opens from `/{role}/accounts/expenses`, which
gates its Record-expense button on an open till for the picked branch.
"Clients" → `/{role}/accounts/clients` (`AccountsClients` — full client
list w/ totals, DateFilter defaults to Day → today) → `accounts/clients/:id` (`AccountsClientDetail` — portal:
stat header, receipts [click → `ReceiptDetailModal`], payments,
prepayments). "Suppliers" → `accounts/suppliers` (`AccountsSuppliers`)
→ `accounts/suppliers/:id` (`AccountsSupplierDetail` — deliveries +
expenses). "Traders" → `accounts/traders` (`AccountsTraders`)
→ `accounts/traders/:id` (`AccountsTraderDetail` — the party's
TRADE_OUT/TRADE_IN movements valued at cost). "Credits" → `accounts/credits` (`AccountsCredits` — credit
receipts grouped per client, Outstanding/All filter) → rows open the
client portal. All are wired in `accountsNav(base)`.

Everywhere else uses `accountsNav(base)` — navigation links only.

### Analytics

`GET /api/analytics/` (staff JWT; `?from=`/`?to=YYYY-MM-DD`, `?branch=` —
`to` defaults to today, omitting `from` means all time; `BRANCH_*` users
are scoped to their allocated branches) returns seven blocks —
`sales` (receipts/total/avg basket/items qty, by-kind, cancelled —
windowed on `cancelled_at`, so a receipt issued before the range
still counts when it was voided inside it —
payment-status split, daily series — each day also carries
fully-paid/partially-paid/unpaid sales and credit values plus gifts,
plus `collected`/`collected_other`/`collected_later`: the day's
payments split into money on that day's own receipts vs other days'
receipts (earlier pending sales and credits being settled; a
collection-only day still gets a row) — `collected_later` is booked
on the receipt's issue day for money that arrived on another day, so
a day's fully-paid value reconciles as collected + collected_later —
each day also carries `sale_collected_modes` (channel split of
`sale_collected` — identical to revenue.daily's `sales`/`sales_modes`).
The sales daily tables use them for a settlement split: "Paid" =
`sale_collected` (the day's collected money on its own sale receipts —
same figure as the revenue side's "Collected that day"), "Part-paid" =
`partial_due` (still owed on part-paid receipts), "Pending" = unpaid
value — collected + owed = issued cash-sales value —
the sales page's raw table renders only that day's own sales story
(Total issued → "Collected that day" = `collected` → "Paid later" =
`collected_later`; `collected_other` — other days' money collected
that day — lives on the revenue page's "Pending receipts
paid"/"Credits paid" columns instead) — by-branch), `revenue` (payments
received in range by mode + daily — payments on receipts later
voided still count as money-in on their payment date; the refund
leaves under `returns` on the cancellation date (only payments
recorded by the window end count in `returns`), so a
confirmed-then-cancelled receipt shows both legs and nets to 0 —
each day split into `sales`
money on non-credit receipts issued that same day, `previous` money
on earlier days' receipts (other sessions' pending receipts being
settled — day-granularity, so receipts sold earlier the same
calendar day stay in `sales`, matching the till's "earlier receipt
collected" row) and `credits` payments on
credit sales,
plus a per-channel `modes` map, all summing to `total`;
the revenue page's raw table renders one row per day with one
column per used channel (hidden when `modes` is absent, e.g. a
stale backend) then the follow-the-money order — `sales` as
"Collected that day", the day's own issued split merged from
`sales.daily` ("Pending" = pending + part-paid sale value,
"Credit sales" = all credit-kind issued, "Gifts"), a
violet/bold "Total collected", "Pending receipts paid" (`previous`),
"Credits paid" (`credits`) — issued, outstanding,
expenses, prepayments, returns, drawings, revenue), `items` (top 15 by amount/qty + by-category;
each `all`/`combos` row also carries a `movement` ledger — `opening`,
`stock_in` (incl. PRODUCED), `transfer_in`, `transfer_out`, `trade_in`,
`trade_out`, `stock_out` (STOCK_OUT minus the row's `sold` qty — POS
outs count as sold; manual outs plus outs of status-filtered or
cancelled-in-window receipts land here, their reversal stock-ins in
`stock_in`, so the columns always net to `closing`), `sold` and
`closing`, worked back from live `stock_qty` like `stock_report_rows`;
absent for BRANCH_EMPLOYEE — their sold qty is self-scoped, so a
branch-wide ledger would mislead),
`employees` (per-`served_by` receipts/items/value/collected/avg —
each row also splits its receipts by kind: `sales`/`credits`/`gifts`
value + `*_count`, `pending_count`/`pending_value` = unpaid
money-kind receipts and what they owe (state positioned at `end_dt`,
`owed` = still-owed on part-paid receipts), `items` = the per-item
drilldown, and `target_share`/`target_pct` — the range's till-session
targets (sessions OPENED in the window) split per session across the
employees who sold under it, like the daily report's per-day split
but per session so the dropdown rows sum to the share; sellers count
across the unfiltered scope so a branch employee's self view doesn't
absorb colleagues' shares), and
`time` (weekday + hour buckets + 7×24 heatmap matrix), `credits`
(debt tracking — `issued`/`issued_count` credit-sale value in range,
`owed` + `pending_issued` still-owed at `end_dt` on the range's credit
and sale receipts, `collected`/`pending_collected` payments in range on
credit receipts and on earlier days' pending sale receipts,
`debts_collected` = their sum, and `sessions` — per-till-session rows
`{id, branch, opened_at, closed_at, by, credits, pending, total}`:
each in-window debt payment booked to its covering till via
`_covering_till` — `credits` = payments on CREDIT receipts, `pending`
= payments on earlier-day SALE receipts, the same buckets as
`revenue.daily`'s `credits`/`previous` so the rows sum to those totals;
money no till covers yet collects under an `id: null` "floating" row),
`expenses` (money-out analytics on the same windowed + scoped
`Expense` set the revenue block books — `count`/`total`, `by_mode`,
`by_branch`, `by_supplier` and `by_description` top-15s, and `daily`
rows `{date, count, total, modes}` carrying each day's channel split;
empty for BRANCH_EMPLOYEE)
— plus `branches` for the filter dropdown. Each `revenue.daily` row also carries
`expenses`/`prepayments`/`returns` (returns dated by the receipt's
cancellation day) plus a `revenue` bottom line = `total` collected +
prepayments − returns − expenses — the overview's
"Sales & revenue per day" table leads with the issued-sales split
(confirmed receipts, pending receipts = partial + unpaid, credits,
gifts → **Total sales**) then the collections split
(from confirmed receipts, from earlier pending, from paid credits →
**Total collected** + per-channel columns), then prepayments, returns,
expenses and the **Revenue** column; the revenue page's
"Daily collections" raw table renders the same money-side columns
(days with movement but no collections still get a row). The receipt
book is positioned **at the window end** like the till-session
report: issued/status/outstanding figures treat receipts voided
after `end` as still live and count only payments recorded by `end`
— picking a till session in the filter therefore reproduces the
till page's owed balances instead of today's. Prepayments sit next to
expenses/returns plus **banked & drawings** (till drawings incl.
transaction costs — informational, not part of the revenue formula)
via the shared `MoneyMovementPanel` (Visual tabs) / `MoneyMovementTable`
(Raw tabs — prepayments, expenses, returns, drawings + a revenue row) in
`components/analytics.jsx` — rendered on the overview (`Analytics.jsx`)
and revenue (`AnalyticsRevenue.jsx`) pages; the Prepayments/Expenses
figures link to `/{role}/accounts/clients` (prepaid balances) and
`/{role}/accounts/expenses` (drawings to `/{role}/accounts/till`) —
hidden for roles without `accounts`
section access (BRANCH_EMPLOYEE).
**Day-column drill-down**: every day column — `ColChart` bars and
`RawTable` cells — links to the page its figure derives from.
Receipts-issued figures → `/{role}/accounts/receipts?day=<date>`
(`&kind=`/`&status=`/`&branch=` pre-pick those filters); money-received
figures (collections, channel splits, prepayments, returns, expenses,
revenue, and the Date cell) → `/{role}/accounts/reports/<date>`
(`?branch=` passes the picked branch — the daily report reads it).
`useDayDrill(branch)` (`components/analytics.jsx`) builds the URLs —
null for roles without `accounts` access, leaving plain cells; `byDay(fn)`
wraps them for `RawTable` column `to` props so the floating total row
never links. `AnalyticsShell` creates the drill and passes it as the
second arg to the `visual`/`raw` render props. `DateFilter` seeds its
selection from `?day=`/`?from=`/`&to=` URL params — they beat any
persisted selection, so drill-down links land already filtered (and the
receipts page seeds branch/kind/status the same way). Frontend: `/{role}/analytics` (`Analytics.jsx`)
is a hub (cards, like `/accounts`); each block is its own page —
`analytics/sales`, `analytics/revenue`, `analytics/credits`,
`analytics/gifts`, `analytics/expenses`, `analytics/items`,
`analytics/employees`, `analytics/time`
(`Analytics{Sales,Revenue,Credits,Gifts,Expenses,Items,Employees,Time}.jsx`) — sidebar
links come from `analyticsNav(base)` in `lib/analyticsNav.js` (the
Expenses link is skipped for BRANCH_EMPLOYEE — expenses are hidden
from their analytics). The expenses page renders spent/records/avg/
top-day cards, a daily ColChart and channel/branch/supplier/
description splits; its raw tab is the per-day table (eye → channel
split) plus one records·spent table per split. The
credits page tracks debts: a per-day table (credit sales issued with a
paid/part-paid/unpaid split, pending issued = unpaid + part-paid-owed
sale value, credits paid, pending receipts paid — both collected
columns with eye channel splits — **Total debts paid**, still owed at
the window's end) plus a per-till-session debts table from the
`credits.sessions` block (session rows link to `accounts/till/<id>`).
The employees page (`AnalyticsEmployees.jsx`) renders a custom
expandable table (not `RawTable`): columns # / Employee / Receipts /
Sales done / Credits done / Pending (count + owed) / Gifts done /
Collected / Target met — each kind cell shows value + receipt count,
the % is colour-banded (≥100 emerald, ≥50 amber, else rose, "—" when
the range has no targeted tills). Tapping an employee row opens a
dropdown with a **Till sessions** sub-table — lazily fetched from
`GET /api/analytics/employee-sessions/?employee=<id|none>` (same
`?from=&to=&branch=&status=` params; `SectionAccess("analytics")`,
branch employees are pinned to themselves) which groups the
employee's receipts by the till they were SOLD under (`_open_till`)
with the same metric columns + the session's target share
(`target ÷ its sellers`) — receipts sold while no till was open land
in a "No till session" row — followed by an **Items sold** table from
the row's `items` list. Every page is wrapped in `AnalyticsShell`
(`components/analytics.jsx`): the range control is the **till-session
picker** (`useTillSessionRange` + `TillSessionSelect` +
`SessionCoverageNote` from `components/TillSessionFilter.jsx`, same as
the production pages) — a pick scopes `?from=`/`?to=` to the session's
coverage window (the previous same-branch till's close → this till's
close, so floating receipts are absorbed), the branch select locks to
the session's branch (branch-less "general" tills = all branches), the
freshest session is pre-picked (live till when open, else the most
recent), and "All sessions" resets to
all-time. **The pick is shared across every analytics page** —
`AnalyticsShell` passes `SESSION_FILTER_KEY` (`"ma_session_filter"`,
`lib/dateRange.js`) as `useTillSessionRange`'s `persistKey`, so a
session selected on one analytics page is restored on the others
instead of the freshest default, and a persisted "All sessions" stays
all-time; a stored id missing from the fetched list self-cleans and
falls back to the freshest. Every page using the picker holds its first `load()` until
`sessionsReady` — the mount-time unfiltered query otherwise races the
auto-pick's filtered one and the heavier response lands last, leaving
whole-dataset data on screen; each `load()` also runs through
`useRequestGate()` (`lib/requestGate.js`) so a stale in-flight
response can never overwrite the newest filter's data. When the `/till/sessions/` fetch settles empty — e.g.
BRANCH_EMPLOYEE, whose only section is `analytics` and gets a 403 —
the shell falls back to the `DateFilter` (`ready` flag on the hook) —
that fallback also shares one selection across the analytics pages
via `ANALYTICS_FILTER_KEY` (`"ma_analytics_filter"`). When the company
switches till sessions off entirely (pos-defaults `till.enabled`,
read via `useTillSessionsEnabled()` in `lib/sections.js` — cached off
the same `/branches/pos-defaults/` payload as the section flags, so
`null` until it lands) the sessions fetch is skipped and the shell
uses the `DateFilter` with a **today** fresh-visit default instead of
the trailing-30-day period (a stored `ANALYTICS_FILTER_KEY` pick still
wins — it's only the default that changes). A
**"Till sessions | Dates"** pill sits next to the picker so arbitrary
days/periods/months/years are reachable too — the mode persists across
the analytics pages via `ANALYTICS_MODE_KEY`
(`"ma_analytics_filter_mode"`), **dates is the fresh-visit default**
(every analytics page opens on Day→today), the session list loads
lazily on the first flip to Till sessions, and flipping back
re-applies the stored/freshest session.
KRA pages pass `filterPersistKey` to `AnalyticsShell` (only
`kra/sales`) and keep the shared calendar; `useTillSessionRange`'s
`enabled` arg skips the fetch for them — + branch filter +
status filter + a **Raw data / Visual** tab switch — Raw data is the
default, `?tab=visual` switches to charts); `visual`/`raw` are render
props receiving the payload. `AnalyticsShell.defaultRangeDays` seeds the
initial range with a trailing-N-day period (the DateFilter default
too) — defaults to 30 on every analytics page; per-day tables sort newest
date first while charts stay chronological (`analytics/sales`' raw tab is a
single per-day table: date, receipts,
sales fully/partially paid/unpaid, credits fully/partially
paid/unpaid, gifts → total issued, then the day's takings —
same-day sales + earlier receipts → total collected, and a trailing
"Paid later" memo column (that day's own sales settled on other
days, reconciling the paid-sales value with same-day takings) +
a totals row). Money columns are
color-coded by collection status via `CLS_COLLECTED`/`CLS_PARTIAL`/
`CLS_UNPAID` in `components/analytics.jsx` — green for collected
(fully-paid sales/credits, channel splits, collected/prepayments),
orange for partially paid, red for unpaid (and money-out expenses).
The
same file holds the shared chart primitives (`Panel`, `ColChart`,
`TrendChart`, `HBar`,
`Heatmap`, `Empty`, `fmtNum`/`fmtDay`, `RawTable` for raw tabs); charts
are hand-rolled Tailwind/SVG (no chart lib).

The gifts page (`AnalyticsGifts.jsx`) is the shell's custom-tab variant
— `AnalyticsShell` accepts `tabs` + `renderTab(tabKey, data, drill,
query)` in place of `visual`/`raw` (first tab is the default and keeps
the bare URL, others persist `?tab=<key>`), `endpoint` swaps the fetch
URL, and `statusFilter={false}` hides the payment-status select (gifts
can't hold payments). Its endpoint is `GET /api/analytics/gifts/`
(`AnalyticsGiftsView`, `SectionAccess("analytics")`, same
`?from=`/`?to=`/`?branch=` scoping + kinds gate; items-only analytics
roles are denied, branch employees are self-scoped) returning
`{range, kinds, branches, receipts}` — flat gift receipts with client,
branch, server, `is_cancelled` (voided vouchers stay listed, flagged)
and nested `lines`. The page groups that list client-side: the
**Clients** tab (default) is a searchable recipient list → a client
portal table of all their gift receipts (receipt no. links to
`accounts/receipts/<id>` for accounts-capable roles); the **Items**
tab lists gifted items → an item portal of every (receipt, line) pair
showing who it was given to. Totals count live receipts only.

`/{role}/dashboard` (`RoleDashboard.jsx`) renders `CompanyTrends.jsx`
(`pages/dashboard/`) for every role with `analytics` section access —
except `COMPANY_STORE_MANAGER`, whose dashboard is store-scoped:
link cards for Store Management + Deliveries, then
`StoreItemAnalytics.jsx` (a DateFilter + the `CategoryVisual` and
`ItemsPanel` panels exported from `AnalyticsItems.jsx`, fed by the
items-trimmed `/analytics/` payload — no sales/revenue/credits/
employee/time figures). Other roles get `CompanyTrends` —
a card per metric, one line per branch: sales, collections, expenses,
credits (+ outstanding), stock in/out (direction toggle), sales value
by hour, and top-employee bars per branch. It reads
`GET /api/branches/company-trends/` (`CompanyTrendsView`,
`SectionAccess("analytics")`, same `?from=`/`?to=` bounds) which returns
a contiguous `days` axis plus `sales`/`receipts`/`revenue`/`expenses`/
`credits`/`stock_in`/`stock_out` series keyed by branch id (zero-filled
per day; unbranched expenses/main-store stock collect under the
`"general"` pseudo-branch), a per-branch `hours` array, top-6
`employees` per branch and `totals`. `TrendChart`
(`components/analytics.jsx`) is the multi-line SVG primitive —
`{labels, series[{key,label,color,values}]}` with hover dots up to 62
points. The DateFilter defaults to the trailing 30 days (same as the
analytics pages).

## Offline POS

The POS keeps working with no connection — reads fall back to an
IndexedDB snapshot and sales queue locally, then replay in order when
the network returns.

**Client side** (`frontend/src/lib/`):

- `offlineDb.js` — tiny promise wrapper over IndexedDB (`ma_offline`
  db, stores `cache`/`outbox`/`codes`, all keyPath `key`); falls back
  to an in-memory map when IDB is unavailable.
- `offline.js` — `cachedGet(key, path, opts)` (live GET → refreshes
  snapshot; network failure → last snapshot), `cacheRead`/`cacheWrite`,
  `rememberCode`/`lookupCode` (verified 6-digit codes cached per till so
  the signature check resolves offline; unknown codes are accepted
  "unverified" and the server re-checks at sync — payments stay blocked
  without a verified accountant), `enqueueSale`/`queuedReceipts`/
  `retrySale`/`discardSale`, `flushOutbox()` (FIFO replay, stops on
  network err or 401/403, parks server rejections as `failed`),
  `buildOfflineReceipt` (SaleSerializer-shaped provisional receipt —
  `OFF-<till>-<seq>`: a persisted per-device till tag + device-global
  counter so numbers are unique across tills/branches,
  `pending_sync: true`, no `verification_code`) and `applySaleToItems`
  (decrements the cached item snapshot so the next offline sale sees
  consumed stock/serials). The printed OFF-… number is uploaded as
  `offline_receipt_no` at flush — the sale keeps its generated
  `receipt_no` and the OFF-… number rides on it as an annotation:
  `receipt_label`/`receiptLabel()` render "SALE-00123 (OFF-AB12-0001)"
  on lists, reprints and tickets, and `?q=` search matches either
  number so the slip a customer holds still resolves to the sale.
  `useSyncStatus()` exposes `{online, pending, failed, syncing,
  syncedAt, syncedCount}` via `useSyncExternalStore`; every outbox
  mutation also fires the `ma:outbox` window event (BranchReceipts
  reloads on it). `isNetworkErr(err)` = `err.network || status === 0`;
  `markOffline()` updates the flag. Flush triggers: `online` event,
  20 s interval, visibility return, after each enqueue. `api.js`
  dispatches `ma:net-ok` on every successful fetch → marks online
  (kept event-based to avoid an import cycle).
- `components/SyncStatus.jsx` (mounted in `main.jsx`) — always-visible
  status icon bottom-left: green Wi-Fi badge when online & synced,
  amber "Offline — N queued", indigo "sync now"/"Syncing…", rose
  "N failed — retry"; toasts on successful sync.
- **Offline session restore**: `/auth/me`, `login` and `refreshUser`
  cache the profile in `localStorage` (`ma_user`, cleared by
  `tokens.clear()`); a network error on the boot `/auth/me` restores
  it instead of logging out — the app keeps its role-scoped nav
  offline and the POS stays reachable. A real 401 still clears
  everything. Fresh logins still need the server (JWTs are
  server-issued).
- **Login page offline affordances** (`Login.jsx`): the Employee tab
  shows "Continue as {name} ({role})" whenever a session is present
  (restored or live); when the branch list can't be fetched, the
  Branch tab lists `offlineBranches()` — tills with a `pos-items:*`
  IndexedDB snapshot — each navigating to `/branch/<id>` with
  `{state:{offline:true}}` so the POS boots straight into offline
  mode. BranchDashboard persists branch info as `pos-branch:<id>` in
  the cache store for the names (sessionStorage `ma_branch_info_*`
  dies with the tab).
- `BranchDashboard`: `session = token ?? (offlineMode ? "offline" :
  null)` — locked screen offers **Work offline** when cached items
  exist (`canOffline`); an "offline" session reads items from cache
  only and never hits the network (a real request would just 401).
  `complete()` sends `client_ref` on the LIVE POST too (a 15 s
  `AbortSignal.timeout` covers dead-but-up interfaces) — a timed-out
  request that still lands server-side dedupes against the queued
  replay; on `isNetworkErr` the sale is queued, local stock
  decremented, and the provisional receipt prints normally.
- `BranchReceipts`: merges queued entries (`OFF-…`, Queued /
  Sync-failed badge + row-level retry for failures) over the cached or
  live list; queued rows open their stored provisional receipt (no
  cancel action — nothing on the server yet). The merge (`mergeRows`)
  dedupes local rows against the server page — a queued sale whose
  live POST already landed folds into that row (matched on
  `client_ref`, lending it the printed OFF-… number until the sync
  stamps it) and a synced-lookup row already listed drops out — so a
  receipt never shows twice. Offline session reads
  cache + queue directly. Searching a printed `OFF-…` resolves on the
  server too (`?q=` matches `offline_receipt_no`); the
  `pos-synced:<branch>:<client_ref>` map written at flush additionally
  opens the cached full receipt offline (`__local`).
- `ReceiptModal` prints "*** PENDING SYNC ***" for `sale.pending_sync`;
  `buildTicket` prints a `* PENDING SYNC - uploads later *` line on
  thermal.
- `Receipts.jsx` (staff list) badges `stock_conflict` rows
  "Review stock" and has an amber **Review stock** filter chip —
  `GET /api/receipts/?conflict=1` returns only flagged sales.
- **Cart persistence**: the POS cart lives in sessionStorage
  (`ma_cart_<branchId>`) — a mid-sale refresh keeps the lines; the
  items-merge effect reconciles them against fresh data.
- **Client suggestions offline**: `LiveSuggestInput` takes `onResults`
  (merges hits into a capped `pos-clients:<id>` rolling cache via
  `rememberClients`) + `fallback` (offline lookup via `lookupClients`).
- `navigator.storage.persist()` is requested at boot — the outbox is
  the only copy of unsynced sales.
- **Request resilience** (`api.js`): every request carries a 20 s
  `AbortSignal.timeout` (merged with the caller's signal via
  `AbortSignal.any`; `timeoutMs` opt overrides) so a hung connection
  fails fast into cache/queue fallbacks; **GETs retry once** on a
  network error (mutations never retry blindly — sales dedupe via
  `client_ref`); the fetch-failure message detects the
  app-on-LAN-IP-but-API-on-localhost misconfig and says how to fix it
  (`VITE_API_URL`). While marked offline, a 20 s probe of
  `GET /branches/login/` (public, cheap) restores `online` + flushes —
  `online` events are unreliable on captive portals/VPNs.

**Server side**: `Sale` gained `client_ref` (UUID, unique, nullable —
idempotency key; sent on every POS POST), `synced_at` (upload arrival
time), `stock_conflict` (migration `0017`) and `offline_receipt_no`
(migration `0028` — the number the till printed; `Sale.receipt_no`
stays the generated `{kind[:4]}-{pk:05d}` and `Sale.receipt_label`
renders "SALE-00123 (OFF-AB12-0001)" — `offline_receipt_no` is exposed
on the sale serializers so UIs show the bracket).
`SaleCreateSerializer` accepts `client_ref` + `offline` + `sold_at` +
`offline_receipt_no`: an existing `client_ref`
returns the stored sale (idempotent replay, also covers a live request
that timed out but landed — a missing `offline_receipt_no` is
backfilled then, so the slip printed during the outage is stamped).
The dedup runs BEFORE anything else that could fail —
`BranchSalesView.post` resolves a known `client_ref` ahead of
`is_valid()` and `validate()`/`create()` short-circuit the same way —
so a replay can never be parked `failed` over moved world state
(revoked code, changed prices, trimmed catalog) while its sale sits
recorded, which is what left duplicate OFF-… + SALE-… rows;
`POST /branches/<id>/sales/offline-numbers/` backfills sales synced
BEFORE the field existed — each till reports its `pos-synced`
client_ref → OFF-… pairs during `flushOutbox`, and only still-empty
`offline_receipt_no`s are stamped (OFF- prefix enforced, never renames);
`offline:true` replays skip
for-sale/suspended/stock/serial availability checks — the sale already
happened physically — and instead flag `stock_conflict` when stock
goes short or serials are already gone (stock is still deducted;
whatever serials remain are consumed). `sold_at` is only honoured for
offline replays and is clamped to now — `created_at` on the sale, its
payments and its stock movements are backdated to it so daily reports,
till windows and stock reports keep the real timeline.
`branch_token()` now mints a **24 h** `AccessToken` (was the staff
1 h default) so a till session + queue survives a trading day and
overnight outages.

Limits: branch unlock still needs the server (password isn't cached —
offline mode works because items were cached while online); queued
sales only flush once the branch signs in on that device again
(`ma_branch_token_*` lives in sessionStorage); an unverified-offline
code sale queues fine but a bad code fails at sync → parked `failed`
with the error on the Receipts row.

## PWA (installable app)

The app is a PWA: `public/manifest.webmanifest` (name/theme/icons),
`public/sw.js` (service worker — precaches the app shell, SPA
navigations are network-first with offline fallback to
`/index.html`, static assets cache-first, `/api/*` always network).
Icons are generated from the favicon design — regenerate with
`node scripts/gen-pwa-icons.mjs` (no deps; writes `public/icons/` +
`public/apple-touch-icon.png`). `initPwa()` in `main.jsx` registers
the SW and captures `beforeinstallprompt`. `lib/pwa.js` exposes
`isInstalled()` / `isIos()` / `canPromptInstall()` / `promptInstall()`
/ `onInstallStateChange(cb)` / `requestInstallBanner()` (clears the
3-day snooze and re-shows the banner via `INSTALL_BANNER_EVENT`).
`components/InstallAppPrompt.jsx` is the global "Install My
Accountant" bottom banner (mounted in `main.jsx`): native
`beforeinstallprompt`/`navigator.install()` on Chromium ("Install
now"), Share → Add to Home Screen instructions on iOS, File → Add to
Dock on macOS Safari, a "use Chrome/Edge" note on Firefox (no install
support), generic menu instructions elsewhere; dismissing snoozes for
3 days
(`ma_install_snooze_until`). `DashboardLayout` adds an "Install App"
sidebar entry (above Sign Out) while the app isn't installed.
Bump the `VERSION` const in `sw.js` when changing precached assets.

## Running the app

- `start.ps1` (or `start.bat`) boots MariaDB (XAMPP) if needed, runs
  migrations, then starts the API on :8000 and Vite on :5173.
- Backend: `backend/venv/Scripts/python.exe serve.py` — waitress with a
  thread pool (`BIND_HOST`/`PORT`/`WAITRESS_THREADS` envs, defaults
  `0.0.0.0:8000` × 8 threads). This REPLACED
  `runserver --nothreading`: nothreading serialised every request so
  one slow report blocked all tills, while threaded runserver pays a
  fresh ~3-8s MySQL handshake per TCP connection (Django connections
  are thread-local). Waitress threads persist → `CONN_MAX_AGE` keeps
  each worker's connection warm → concurrent tills get real parallelism
  at warm-connection speed. `0.0.0.0` bind + Vite `--host` make the app
  reachable from other LAN devices; `api.js` defaults the API base to
  `http://<app-host>:8000/api` when `VITE_API_URL` is unset, so tills
  on the LAN IP hit the right backend automatically. **Waitress does
  NOT auto-reload** — restart `serve.py` after backend edits or the API
  keeps serving the old code.
- Frontend: `npm run dev -- --host` in `frontend/` (`--host` binds
  0.0.0.0 for LAN tills; `--host 127.0.0.1` for same-machine only)
- Verify: `npx vite build` in `frontend/`
- Verify: `npx vite build` in `frontend/`
- **Importing a deployed DB dump locally**: the deployed server runs
  MariaDB ≥10.7, where `branches_sale.client_ref` is a native `uuid`
  column and exports as dashed 36-char values; local XAMPP MariaDB 10.4
  has no `uuid` type (import dies with "Unrecognized data type").
  Run `python backend/localize_dump.py <dump.sql>` — it emits
  `<dump>-local.sql` with `char(32)` + 32-hex values (Django's local
  storage format). phpMyAdmin exports lack `DROP TABLE` unless "Add
  DROP TABLE" is ticked at export — without it, import into an EMPTY
  database only.

## Performance / concurrency notes (Dec 2025 pass)

- **Date filters**: `filter_date_range()` (`accounts/utils.py`) and the
  analytics `window()` apply `field__gte day_start`/`__lte day_end`
  datetime bounds — NEVER revert to `field__date` lookups: they wrap the
  column in DATE() and defeat the `created_at` indexes.
- **Indexes**: `created_at`/`opened_at`/`closed_at` + a few composites
  (`Sale(branch,-created_at)`, `StockMovement(item,kind)`,
  `StoreItem(section,for_sale,is_suspended)`,
  `StoreRequest(status,-created_at)`) — migrations
  `branches/0016` + `inventory/0020`.
- **Receipts list**: `GET /api/receipts/?summary=1` returns
  `{"rows": [...], "payment_totals": {...}}` — slim rows
  (`SaleSummarySerializer`, `paid` annotated — no nested
  lines/payments/verification code) plus per-mode money-in totals over
  the filtered payable receipts (SALE/CREDIT, non-cancelled). Each row
  also carries `till` — injected post-serialisation:
  `{id, owner, open}` for the covering till
  (`_covering_till` — the session whose books the receipt lands in,
  sold-while-closed receipts carried into the next till; `owner` is
  `opened_by`, falling back to the receipt's `served_by` when the
  session opener wasn't recorded),
  `{floating: true}` when no till ever covers it, or `null` for
  GIFT/QUOTATION rows and branches with `till.enabled` off
  (`till_required`) — the receipts table's Till column renders it as
  `owner + Till #id · Open/Closed`, an amber "No till" badge for
  floating, "—" for null — every
  recorded payment counts: confirmed contributes fully, partial its
  portion, pending nothing; gifts/quotations can't hold payments so
  they never add. All `SalePayment.Mode` keys are zero-filled and
  `confirmed`/`partial`/`pending` counts ride along, feeding the
  `MoneyInCard` at the top of `Receipts.jsx` — one strip (per-mode
  `session` totals = money collected inside the window under the
  receipt's own till) plus a footer carrying the reference figures
  (Other sessions breakdown, Expected collection). Payments on the
  filtered receipts
  split into disjoint buckets by when they were recorded against the
  range (`session` + `outside` + `late` = `total`):
  `session_modes`/`session_total` = collected inside the window under
  the receipt's own till (the `_open_till`/`_covering_till` helpers
  shared with `_session_flow`; floating receipts have no owner till so
  they always count as session);
  `outside_modes`/`outside_total` = collected inside the window under
  a different covering till — issued under one open till but collected
  under another (or none); `late` `{total, receipts, modes}` =
  payments on these receipts recorded after the range (issued this
  period, confirmed another day). `prior`
  `{total, receipts, modes}` = payments recorded inside the range on
  same-scoped receipts issued before it — money collected for earlier
  days, NOT in `total` (totals key on the receipt's issue date). The
  footer's "Other sessions" figure sums outside + prior + late.
  `expected` mirrors the till report's paper rows for reference:
  `{total, confirmed, pending, credits, owed_end, owed}` = face value
  of the window's payable receipts split Confirmed (SALE fully paid AT
  the window's end — `paid_end`, matching `confirmed_win`), Pending
  (SALE not fully paid — `pending_win_total`) and Credits (CREDIT face
  value), plus owed_end (unpaid at window end) and owed (unpaid
  all-time).
  `?offset=` pages past the 300 cap (`has_more` flags another page;
  `payment_totals` ships on page 1 only — it's filter-scoped).
  `Receipts.jsx` and `AccountsCredits.jsx` loop `offset` until
  `has_more` clears so the whole filtered set lists;
  `?q=` searches receipt details (never join `payments` for it — see
  the `Exists()` note in `ReceiptListView`).
  `ReceiptDetailModal` refetches `/receipts/<id>/` on open, so rows
  don't need the full payload.
- **Concurrent POS sales**: `SaleCreateSerializer.create()` locks the
  line items with `select_for_update().order_by("pk")` and re-validates
  stock/serials under the lock (validate() reads are unlocked).
  `_cancel_sale()` is `@transaction.atomic` itself and re-checks
  `is_cancelled` under a row lock — retries need a fresh txn, so don't
  move atomicity back to the views. `retry_on_db_lock()` wraps
  save/cancel calls: sqlite deployments serialise writers and can raise
  "database is locked" on txn upgrades — retried with backoff; a no-op
  on MySQL. Verified: 15 concurrent sales on stock=10 → 10×201 + 5×400,
  stock ends exactly 0.
- **Throttling**: `ScopedRateThrottle` via `throttle_scope` on
  `LoginView`/`SignupView` (`login`/`signup` 20/10 per min),
  `BranchSignInView`/`BranchLoginView` (`branch_signin` 60/min),
  `BranchVerifyCodeView` (`verify_code` 600/min). Rates in
  `REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]`; locmem cache = per-process.
  Branch-scope idents are per-IP — every till behind the shop's LAN
  shares one public IP, so budgets cover ALL tills combined (a 429 on
  verify-code used to mark a code "bad" and block checkout; the POS now
  treats 429 like a network blip — cached-code fallback, else
  "unverified", and the sale endpoint still verifies the code anyway).
- **Gzip**: `GZipMiddleware` is first in MIDDLEWARE — big JSON lists
  (receipts, analytics) compress ~10x.
- **Migrations must stay portable**: `accounts/0006` converts to MySQL
  ENUM via `RunPython` that no-ops off MySQL — don't use raw `RunSQL`
  with MySQL-only syntax or sqlite test/dev DBs break.
- **Stress harness**: `backend/stress_seed.py` + `backend/stress_test.py`
  — seed a scratch DB (`SQLITE_PATH=...db_stress.sqlite3 migrate`,
  `stress_seed.py`), serve with waitress on :8010, then
  `stress_test.py --sessions N --duration S`.
- **Frontend**: `App.jsx` lazy-loads every page except Login /
  DashboardRedirect / RoleDashboard (entry path) — keep new pages lazy
  the same way (`React.lazy` + the `<Suspense>` wrapper around Routes).
  `vite.config.js` manualChunks splits `node_modules` into `vendor.js`.
  First paint ≈130KB gz (was ~1MB eager bundle). Polls: POS items every
  10s and store-requests every 15s both skip while `document.hidden` and
  never overlap (in-flight guard) — keep that pattern for new pollers.
  `api()`/`apiBlob()` share a single in-flight token refresh.
- **POS render pass**: the header clock owns its own `PosClock`
  component (one span re-render per second instead of the whole items
  grid + cart), the 10s items poll skips `setItems` when the fetched
  JSON is unchanged (the re-render + cart-merge effect was a visible
  scroll hitch on low-end tills), category sections render
  `content-visibility:auto` with a `contain-intrinsic-size`
  placeholder, and the POS grid columns carry `min-w-0` so wide grids
  stop overflowing.
- **Prod ceiling**: one Python worker ≈10 req/s (GIL + serializer CPU
  cost) — deploy with `--workers 4`+ on MySQL; see DEPLOYMENT.md.

## Payroll (Dec 2026)

`payroll` Django app — full payroll module under the HR section.
Sidebar: only `/{role}/hr-management/payroll/portal` carries the
payroll links — **Register employee** (managers; opens
`PayrollEmployeeModal.jsx`), **Payroll** (the portal itself),
**Payslip Report** (→ `hr-management/payroll/payslip-report`) and
**Payroll Settings** (→ `hr-management/payroll`, the hub,
`PayrollSettings.jsx`). All payroll routes live under
`hr-management/payroll/…`:

- `portal` + `portal/:userId` → `PayrollPortal.jsx` /
  `EmployeePayroll.jsx` — per-employee payroll portal: read-only
  profile snapshot, pay items and payslip history with PDF downloads
  (`EmployeePayroll` links back to Employee setup for managers).
  **Both pages sit behind a code gate** (`PayrollCodeGate.jsx`): the
  visitor must enter the 6-digit `login_code` of an approved ADMIN /
  COMPANY_ACCOUNTANT / IT_SUPPORT user (staff also pass) — verified by
  `POST /api/payroll/verify-code/` (`PayrollPortalVerifyCodeView`,
  `verify_code` throttle); any other role's code is rejected. A
  successful unlock is kept in `sessionStorage` (`payrollUnlock.js`
  `ma_payroll_unlocked`) so the whole portal area stays open for the
  tab session; until unlocked the pages don't call the payroll API and
  manager sidebar actions are hidden.
  The portal lists **registered payslip employees** (users with an
  `EmployeeProfile`) from `GET /api/payroll/employees/`, and managers
  get a "Register employee" popup (`PayrollEmployeeModal.jsx`) →
  `POST /api/payroll/employees/` — registers a **payslip-only**
  employee: a login-disabled `User` (`is_active=False`, unusable
  password, status APPROVED, role BRANCH_EMPLOYEE → "Employee" on
  payslips) plus their `EmployeeProfile` atomically. The form takes
  name / ID number / phone / optional email + statutory numbers (all
  optional) + contract (end optional) + a `payment_method` dropdown
  that shows the matching inputs (bank fields / M-Pesa phone / none
  for cash-cheque). `login_code` doubles as the employee code —
  auto-generated unique 6-digit, not asked for in the form; a blank
  email gets a `<code>@payroll.local` placeholder (`User.email` is
  unique). The run's EFT/B2C CSV split honors `payment_method`
  (BANK→EFT, MPESA→B2C, cash/cheque→neither; blank = filled-details
  fallback). `GET /api/payroll/employees/?all=1`
  widens the directory to every payroll-eligible account (profiled
  OR active) — the Employee Setup picker uses it so payslip-only
  employees can be assigned pay items. `AdminUserListView`
  (`/api/admin/users/`) filters `is_active=True`, so payslip-only
  records never appear in account admin / permission pages; rows
  with `is_active=false` get a "Payslip only" badge in payroll lists.
- `employees` → `PayrollEmployees.jsx` — two-pane per-employee setup.
  The picker lists **registered employees only** (users with a
  payroll profile); unregistered accounts sit in a collapsed
  "Register an employee" section — selecting one and saving the
  profile registers them. The profile form: **Gross pay**
  (`basic_salary` — the amount before deductions) and **Pay date**
  (`pay_date` — the date the employee is to be paid), ID number /
  KRA PIN / NSSF / SHA (optional) / contract status + start/end
  dates / `payment_method` dropdown that switches the visible
  fields — bank for EFT, M-Pesa for B2C, nothing for cash/cheque;
  blank falls back to whichever details are filled.
- `pay-items` → `PayrollPayItems.jsx` — reusable pay-item catalogue
  (kind EARNING/DEDUCTION × category BASIC/ALLOWANCE/OVERTIME/LOAN/SACCO/
  OTHER, `taxable` flag on earnings).
- `tax` → `PayrollTax.jsx` — PAYE bands table + statutory params editor
  (PERSONAL_RELIEF, NSSF `{rate,lel,uel}`, SHA `{rate,min}`, AHL
  `{employee_rate,employer_rate}`); PUT saves a new `effective_from`
  revision.
- `runs` + `runs/:runId` → `PayrollRuns.jsx` / `PayrollRunDetail.jsx` —
  Draft → Approved → Paid workflow; payslips table with per-slip PDF,
  recalculate/delete while DRAFT, and 4 CSV exports (EFT bulk, M-Pesa
  B2C, KRA P10, P9).
- `payslip-report` → `PayslipReport.jsx` — **one row per employee**
  with gross, per-type deduction columns (PAYE / NSSF / SHA / AHL /
  other), total deductions and net paid, summed across their slips in
  the filter (`GET /api/payroll/payslips/?status=` — Paid default,
  Approved/Draft/All tabs); expanding a row lists that employee's
  payslips (per-slip PDF + deductions modal), and the footer totals
  every column. **Ad-hoc payments join the rollup** — `GET
  /api/payroll/payments/` (`PaymentListView`) folds slip-less receipts
  in as `AD-HOC` rows keyed by `employee`: gross = amount +
  advance/deduction recoveries so gross − deductions = net stays
  true; clicking one downloads its receipt PDF instead of opening the
  deductions modal. DateFilter keeps slips whose payroll month overlaps
  the range, name/PIN/number search; code-gated like the portal.

Backend (`backend/payroll/`): `EmployeeProfile` (1:1 User — the opt-in to
payroll; only profiled employees get payslips; `basic_salary` is the
monthly gross — `compute_employee` injects it as a taxable BASIC
earning so it prorates for mid-month hires/exits), `PayItem` +
`EmployeePayItem` (per-employee amount), `PayeBand` + `StatutoryRate`
(versioned by `effective_from` — rates are DB-driven, never hardcoded;
`0002` seeds PAYE bands Jul-2023, personal relief 2,400, NSSF y3
`{6%, LEL 8000, UEL 72000}` Feb-2025, SHA `{2.75%, min 300}` Oct-2024,
AHL `{1.5%/1.5%}` Mar-2024), `PayrollRun` (unique per year+month) and
`Payslip` (`PS-YYYYMM-NNNN` numbers locked on approval; `breakdown` JSON
holds the full computation snapshot so later edits never alter history).
`engine.py`: NSSF Tier I/II, taxable = taxable earnings − NSSF, PAYE
marginal bands − personal relief, SHA/AHL on gross; contract
start/end prorates BASIC+ALLOWANCE items for mid-month hires/exits
(`recalculate` in DRAFT keeps existing payslip numbers). `pdf.py` renders
payslips via the `inventory.pdf` chrome (`_themed_doc`/`_report_table`,
emerald theme "PS"). Permission: `PayrollAccess` — safe methods for
anyone with the `hr` section (incl. BRANCH_MANAGER read-only), writes
need ADMIN/IT_SUPPORT/COMPANY_MANAGER/COMPANY_ACCOUNTANT; the frontend
gates editing controls with the same role list. Endpoints under
`/api/payroll/`: `employees/<uid>/` (GET/PATCH profile+items),
`employees/<uid>/items/`, `employee-items/<id>/`, `pay-items/`,
`tax-config/` (GET/PUT), `runs/` + `runs/<id>/` (DELETE draft-only),
`runs/<id>/{approve,pay,recalculate}/`, `runs/<id>/export/<eft|mpesa|p10|p9>/`,
`payslips/<id>/pdf/` (the employee themselves may fetch their own
slip — `PayslipPdfView` checks `slip.employee_id` before PayrollAccess).
`employees/<uid>/` payload also carries a `payslips` summary list
(`PayslipSummarySerializer` — `paid`/`balance` annotated from payments),
plus `payments` and `advances` lists. Run creates → `generate_payslips()`
at save.

Payments & advances (migration `0003`): `PayrollPayment` (receipt
`PAY-NNNNN`, FK payslip nullable — partial payments allowed, capped at
the slip's outstanding balance; `employees/<uid>/payments/` POST stamps
`paid_by`; `payments/<id>/pdf/` receipt) and `SalaryAdvance` (`ADV-NNNNN`,
`employees/<uid>/advances/` POST stamps `issued_by`; `monthly_recovery`
caps the per-run installment, 0 = recover in full; `advances/<id>/pdf/`
voucher). The engine auto-recovers advances issued on/before the period
end, oldest first, as `category: "ADVANCE"` deduction lines capped so net
never goes below zero; `AdvanceRecovery` rows are rebuilt on every DRAFT
recalculate and `resync_advance_recoveries()` (engine.py) rewrites
`recovered` after recalcs and draft-run deletes. Receipt/voucher PDFs
share the payslip access rule (employee self or PayrollAccess). The
portal page shows a Pay button per approved/paid payslip with a balance
(records the payment and auto-downloads its receipt), a Payments history
card and a Salary advances card with an Issue-advance modal.
The `portal/:userId` sidebar also carries action links for managers:
**Payslip** (opens the Pay-slip modal), **Issue advance** and
**Log deduction** — a popup (`DeductionModal` in `EmployeePayroll.jsx`)
that logs a one-off incident deduction to the employee's own deduction
log (`DeductionEntry`, migration `0007`): **category** first, then
**type**, the **incident date**, the **activity amount** (what the
incident cost) and the **amount to deduct** (defaults to the activity
amount), plus an optional detail. Categories and types come from two
name-only catalogs — `DeductionCategory` / `DeductionKind` (seeded by
migration `0008` with Stock & items / Cash & till / Equipment & assets /
Other and Breakage / Loss / Deficit / Other, listed/created via
`GET|POST /api/payroll/deduction-categories/` and
`/api/payroll/deduction-kinds/`); each select ends with "+ Add new…"
which POSTs the option then selects it. Entries store the **name**
(denormalized — history survives option renames/deletes) and the
serializer validates it against the catalog case-insensitively.
The page's **Deductions** card lists that employee's entries with
date/category/type/detail/activity/to-deduct/status — tick pending rows
and **Apply selected** (`POST employees/<uid>/deductions/apply/ {ids}`)
to queue them; applied rows show **Queued** until a payroll run
consumes them, then **Applied · <period>**. Pending rows can be edited
or deleted (`payroll/deductions/<id>/`); applied-but-unstamped rows can
be unapplied (PATCH `{applied:false}`), stamped ones are locked.
`compute_employee()` picks up entries that are `applied_at != null` and
either unstamped or stamped to the slip being recomputed — each lands
as a deduction line (`name` = "<Kind> · <detail>", `category` = the
incident category label) inside `other_deductions`, and
`generate_payslips()` stamps `entry.payslip` on the ones it deducted
(releasing links for entries since unapplied). A deleted run releases
its entries back to applied-but-unstamped via SET_NULL. The payload of
`employees/<uid>/` carries them under `deductions`.
**Pay-time deduction recovery** (migration `0009`,
`DeductionEntry.payment` FK → `PayrollPayment`): the Pay-slip modal on
`portal/:userId` lists every unrecovered log entry (pending AND queued)
as a "Recover logged deductions" checklist — ticked amounts come off the
payment amount and `recover_deductions: [ids]` in the payments POST
stamps each entry `payslip=slip` + `payment=payment` (applying it first
if still pending). The engine's `log_entries` query excludes
`payment__isnull=False`, so a draft-run recalculate never double-deducts
a pay-time recovery (it releases the `payslip` stamp; the `payment`
link keeps it settled — badge shows "Recovered · PAY-NNNNN" via
`receipt_number`). Recovered entries can't be unapplied or deleted.
`PayrollPaymentSerializer.deduction_recovery` reports
`{count, amount}` for the receipt. The portal's bottom **Payslips &
payments** card merges what used to be separate Payments and Payslips
cards: every slip row (gross/deductions/net/paid/balance/status —
PAID · PART PAID · DRAFT · DUE) expands in place to show that slip's
payment receipts, with a `PdfPreviewModal` PDF button and a per-row Pay
action pre-selecting the slip; an informational due banner sits under
its header and ad-hoc (non-slip) payments list under the table. The
page itself has no action buttons — Pay slip / Issue advance /
Log deduction live only in the sidebar nav.
`EmployeePayItem.after_advances` (migration `0006`) holds a DEDUCTION
line off payslips while the employee has any
outstanding salary advance (`issued_on <= period_end,
recovered < amount`) — the engine skips it in `compute_employee()` and
it resumes automatically the run after the last advance clears.
The dev API runs under **waitress** (`serve.py`) — it does NOT
auto-reload; restart it after backend changes.

## Deploying (cPanel shared host)

- `branches/0049_convert_utf8mb4` converts the MySQL schema + every
  table to utf8mb4 — a db created with the server's default charset
  (utf8mb3/latin1) throws "Incorrect string value" (HTTP 500) on any
  4-byte char (e.g. an emoji in a broadcast message or client name).
- Local: `deploy.bat` builds the frontend, refreshes `frontend/dist.zip`
  via `frontend/scripts/make_dist_zip.py` (skips `dist/`'s `site-dist`
  worktree `.git` — never zip it), commits and pushes.
- Server (`~/my-accountant` on the baunilaw cPanel account): `bash deploy.sh`
  pulls, installs deps, migrates, unzips `dist.zip` into the docroot(s)
  and touches `tmp/restart.txt`. Targets resolve from
  `~/my-accountant/.deploy-docroots` (one per line, `~` ok) if present,
  else every docroot whose `.htaccess` Passenger block names the repo —
  docroots wired to a DIFFERENT `PassengerAppRoot` are always skipped,
  and heuristic guesses never touch `~/public_html`.
- This account's userdata lists **doubled docroots**
  (`/home3/baunilaw/home3/baunilaw/<domain>` — cPanel serves those, not
  the `~/<domain>` dirs). The app's domains: `raya-hotel.baunilawgroup.com`
  (SPA statics) → API at `raya-api.baunilawgroup.com` (Passenger → this
  repo, `HOST_APIS` in `frontend/src/lib/api.js`); the same app also runs
  on `raya-hotel.gngrestaurant.com` ↔ `api.raya-hotel.gngrestaurant.com`
  (different account). `bookings.baunilawgroup.com` is a separate app —
  do not deploy here.
- Second deployment: **pos.alfatech.africa** on the alfatech cPanel
  account (rs9.rcnoc.com, `/home2/alfatech`) — app root
  `~/MY_ACCOUNTANT_HARDWARE` (a clone of this same repo), venv
  `~/virtualenv/MY_ACCOUNTANT_HARDWARE/3.13`, MySQL
  `alfatech_my_accountant_hardware`. SPA and API share the one domain
  (same-origin `/api` fallback — no `HOST_APIS` entry needed).
- The docroot `.htaccess` holds the domain's `CLOUDLINUX PASSENGER`
  block; deploy.sh saves and re-attaches it around the unzip — deleting
  a docroot deletes the Passenger wiring with it.

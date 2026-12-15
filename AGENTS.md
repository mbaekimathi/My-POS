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

Branch roles (`BRANCH_*`) must have at least one branch allocated — enforced
in `AdminUserUpdateSerializer.validate()` and mirrored in the approval/edit
UI (`BRANCH_ROLES` in `frontend/src/lib/api.js`). Migration
`accounts/0003_alter_user_role` renamed MANAGER→BRANCH_MANAGER,
CASHIER→BRANCH_ACCOUNTANT, STORE_KEEPER→BRANCH_STORE_MANAGER.

Pages: `dashboard`, `my-branches`, `hr-management`, `store-management`,
`production-management`, `accounts`, `kra`, `kra/settings`, `analytics`,
`profile`. Nav links are built with `roleBase(user)` — always use it rather
than hardcoding paths.

### Per-role section access + branch scoping

`BRANCH_ROLE_SECTIONS` (mirrored in `backend/accounts/permissions.py` and
`frontend/src/lib/api.js` as `canAccessSection()`) restricts which sections
each branch role may open — non-branch roles are unrestricted:

| Role                 | Sections                                        |
|----------------------|-------------------------------------------------|
| BRANCH_MANAGER       | all                                             |
| BRANCH_STORE_MANAGER | store-management, production-management         |
| BRANCH_ACCOUNTANT    | accounts (+kra), analytics                      |
| BRANCH_EMPLOYEE      | analytics — scoped to their own `served_by`     |
| BRANCH_PRODUCTION    | production-management                           |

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

### Per-user permissions (void receipts)

`User.can_void_receipts` (migration `accounts/0007`, exposed on
`UserSerializer` + writable via `AdminUserUpdateSerializer`) gates
receipt cancellation — only toggled-on users may void, regardless of
role: `ReceiptCancelView` (`POST /api/receipts/<id>/cancel/`) 403s when
`request.user.can_void_receipts` is false, and `BranchSaleCancelView`
(POS `sales/<id>/cancel/`) 403s when the authorising 6-digit code
belongs to a user without the flag. Frontend: `/{role}/hr-management`
has a **Permissions** link → `hr-management/permissions` lists
employees → `hr-management/permissions/:userId` is the per-employee
portal with the toggle (editable only by ADMIN/IT_SUPPORT; the detail
page resolves the employee from `/api/admin/users/` since the
detail GET is admin-only). `ReceiptDetailModal` hides its
Cancel-receipt action when `me.can_void_receipts` is false; the POS
still prompts for a code and lets the backend reject non-toggled users.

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

Branches can also sign in WITHOUT a staff account: `POST /api/branches/login/`
(public, `{branch: <id>, password}` → `{token, branch}`; `GET` on the same
endpoint returns `[{id, name, location}]` for the picker) powers the "Branch" tab on
`/login`, which lands on the public route `/branch/:branchId` (same
`BranchDashboard` component; `user == null` → simplified sidebar, sign-out
returns to `/login`). Staff `logout()` also clears all `ma_branch_*`
sessionStorage keys.

### Point of sale

The branch dashboard is a POS: item grid + cart → transaction type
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
10 s poll otherwise.
Branch-token endpoints (all under
`/api/branches/<id>/`, same `IsBranchToken` auth as items):

- `GET clients/?q=` — live client suggestions (name/phone icontains).
- `POST verify-code/` — `{code}` → `{name, accountant}` for the live
  signature check.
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
- `POST sales/<sale_id>/cancel/` — `{code}` verifies an approved user's
  6-digit code (`user_from_code`) then cancels (never deletes) the receipt
  via the shared `_cancel_sale()` helper — same stock restore as the
  staff-side `POST /api/receipts/<id>/cancel/` — recording that user as
  `cancelled_by` (`cancelled_by_name`/`cancelled_at`/`is_cancelled` on the
  serialized sale).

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
under the branch's own `pos_settings` — so a branch uses the dashboard
defaults until it saves custom settings; `Branch.payment_modes` uses the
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
(`default_view`/`default_kind`/`auto_print`), `receipt` (`footer` +
show_location/contact/email/served_by + `copies` {customer/cashier/
staff — staff copy is smaller, items-only, no amounts} + `qr_enabled` +
`website` (QR on the receipt opens the company website) +
`barcode_enabled` + `show_payment_methods`), `nav` (`my_branches`/`receipts`),
`cart` (`show_stock`/`confirm_clear`/`show_payment`/`show_client`/
`kinds` — which SALE/CREDIT/QUOTATION/GIFT buttons the checkout
offers; the client block still shows whenever the selected kind
requires it, and `pos.default_kind` snaps to an enabled kind), `printer` (`enabled`,
`connection` usb/wifi/bluetooth — usb is the default, `printers`
per-connection saved default, `auto_connect`, `paper` 58/80), `company` (name/tagline/address/
phone/email/kra_pin/website — the letterhead printed on every PDF
report; edited from the defaults modal's "Company details" section —
branch mode strips `company` from `cfg` so a branch save can't pin a
stale copy over the shared one). The
sidebar "POS Settings" entry
(`footerNav` on `DashboardLayout`, above Sign Out) opens
`components/PosSettingsModal.jsx` — an 8-section grouped modal (Branch:
details / theme / time · Checkout: payment methods / POS / printer /
receipt · Layout: sidebar & cart) saved with the
branch token. The Printer section's "Connect to printer" enables direct
ESC/POS printing via `frontend/src/lib/printer.js`: USB/Bluetooth
printers are picked with WebUSB / Web Bluetooth
(`pickUsbPrinter`/`pickBluetoothPrinter` — Chrome-only; saved as
`{name, vendorId, productId, serialNumber}` / `{name, id}`), Wi-Fi
printers are name+IP bookkeeping only (browsers can't reach network
printers — always falls back to `window.print()`).
`autoConnectPrinters()` silently re-opens the saved device via
`navigator.usb/bluetooth.getDevices()` on POS/receipts-page mount;
`printSaleTicket()` builds the ESC/POS ticket (`buildTicket`, honours
`receipt.*` show flags + paper width) and sends it — anything that
fails returns false so callers fall back to `window.print()`.
`ReceiptModal` takes an `onPrint` prop for this (default
`window.print`); `BranchDashboard` + `BranchReceipts` wire it.

**Receipt copies + codes**: `receiptCopiesOf(rc)` (`lib/posSettings.js`)
returns the enabled copies (`RECEIPT_COPIES` order) — `ReceiptModal`
renders each inside `#pos-receipt` in `.receipt-copy` wrappers
separated by a dashed rule (staff copy `zoom:0.8`, amounts stripped);
`printSaleTicket` sends one ticket per copy (`buildTicket`
`opts.label`/`opts.minimal`), each ending in a **full cut** so copies
detach — a 2-line feed, then `GS V 65 3` (feed to the printer's own
cutting position + full cut → the slip ends right after the last
line), then `GS V 0` as the plain full-cut fallback for printers that
don't know function 65. The ~5–10mm blank at the top of each slip is
the physical print-head-to-blade distance, not margin — it can't be
removed in software. The POS paths (`BranchDashboard` auto-print —
which mounts an off-screen `#pos-receipt` inside `h-0 overflow-hidden`
instead of opening `ReceiptModal` — and `BranchReceipts` reprints) use
`printReceiptHtml()` (`lib/printer.js`): per-copy `@page` injection +
`window.print()` straight on the live DOM, so the system dialog opens
instantly. The POS sale fires on the 6th digit (the sale endpoint
verifies the code server-side — `verify-code` still runs in parallel
for the UI); it only waits for verification when a payment is pending
(accountant check). The slower but fidelity-safer path (`printReceipt`)
renders the receipt to a **PDF** (`lib/receiptPdf.js`, lazy
`jspdf`+`html-to-image`, in the `receipt-print` vite chunk — kept out
of `manualChunks`' vendor lump; the web-font embed CSS is computed once
via `getFontEmbedCSS` and passed as `fontEmbedCSS` so `toPng` doesn't
rescan stylesheets) and is used by `ReceiptDetailModal` +
`VerifyReceipt` and as `printReceipt()`'s fallback: each `.receipt-copy`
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
w>h) — pick `orientation` per page so short copies don't get rotated.
Callers must `return`/`await printReceipt()` — rasterization needs the
modal still mounted. The old `@page` sizing stays as fallback: it gives
each `.receipt-copy` its own named `@page` sized to its real height +
`break-before: page`, so driver printers cut between copies too.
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
migration `0012`); the "Scan to confirm" button on
`/{role}/accounts/receipts` opens `components/ScanConfirmModal.jsx` —
a scanner acts as a keyboard (Enter submits); success opens the receipt
detail. `payment_methods` scopes every payment-channel picker: the
POS checkout select (`BranchDashboard`), the payment tiles + split rows in
`ReceiptDetailModal` (branch fetched staff-side there), the `ModeSelect`
in `ExpenseModal`/`PrepaymentModal`/`DrawingModal` and the float channels
in `TillOpenModal` — shared helper `paymentMethodsOf(branch)` +
`modalBranch()` in `components/DrawingModal.jsx` (empty/unconfigured →
all modes). `Branch.payment_modes` is the backend mirror;
`TillSessionDetailView` scopes its `modes` to enabled ∪ used channels so
money in a disabled channel is never hidden (also drives the till flow
matrix + `TillCloseModal` channels).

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
included in the bulk `/items/track-stock/` toggle.

Receipts: the POS sidebar "Receipts" link opens
`/{role}/my-branches/:branchId/receipts` (public variant
`/branch/:branchId/receipts`) — `BranchReceipts.jsx`, same branch-token auth.
Clicking a row opens the shared `components/ReceiptModal.jsx` (extracted from
`BranchDashboard.jsx`) with `reprinted` → prints "*** REPRINTED ***" at the
top; pass `autoPrint={false}` when viewing history (the post-sale flow still
auto-prints). The receipt also renders PAID/BALANCE when the sale has
`SalePayment` rows, and a "*** CANCELLED ***" banner + `Cancelled by:` line
when `sale.is_cancelled`. Passing `onCancelled` + `cancelToken` (branch
token) adds a "Cancel receipt" action that opens `CodePromptModal` (6-digit
code → `sales/<id>/cancel/`); `BranchReceipts` wires it, `BranchDashboard`'s
post-sale receipt does not. Company side: `/{role}/accounts/receipts` (`Receipts.jsx`)
opens `components/ReceiptDetailModal.jsx` — a paper-style popup (zigzag edges,
status stamp, barcode footer, `#pos-receipt` print CSS) that fetches
`GET /api/receipts/<id>/` (staff JWT), records payments via
`POST /api/receipts/<id>/` and cancels via `POST /api/receipts/<id>/cancel/`.
`/{role}/accounts/receipts/:id` (`ReceiptDetail.jsx`) is a thin wrapper
rendering the same modal for deep links. Shared kind/status badges live in
`components/receiptMeta.jsx` (re-exported from `Receipts.jsx`).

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
send form + history, link in `productionNav`) and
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

### Product stock in (production → counter)

`POST /api/production-stock-in/` (`ProductionStockInView`,
`SectionAccess("production")`) is the manual counterpart of a production
run — it stocks produced portions straight into counter items without
consuming shelf stock. Body `{code, note?, lines:[{item, qty}]}`: `code`
is verified by `user_from_code` (recorded as `created_by`), each line's
item must be a non-serial, non-suspended `COUNTER` item;
`stock_qty` is incremented and a `PRODUCED`
`StockMovement` is logged with reason `PRODUCTION STOCK IN[ — NOTE]`.
Frontend: `/{role}/production-management/product-stock-in`
(`ProductionStockIn.jsx`, link in `productionNav`) — counter item grid +
qty inputs → `CodePromptModal` for the code; the history table lists
`/stock-movements/?kind=PRODUCED` filtered by the reason prefix.

### Production detail pages

`/{role}/production-management/shelf/:itemId` and
`/{role}/production-management/counter/:itemId` share
`ProductionDetail.jsx` (`section` prop decides which side of the
`ProductionLink`s is shown). Shelf pages keep a manual "Use" input (1
shelf unit → `yield_qty` portions of every linked counter item) and show
each linked counter item's stock, all-time stocked-in (`produced` from
`/production-report/`) and all-time sold. Counter pages have NO qty
inputs — the portions to produce are derived: `max(0, sold today −
stock_qty)`, split evenly across the linked shelf items and converted to
shelf units via `÷ yield_qty`, so a run produces exactly the needed
portions. "Sold today" comes from `GET /api/branches/sales-summary/`,
which accepts optional `?from=&to=` (YYYY-MM-DD) date filtering.

### Stock movements

`track_stock` on `StoreItem` is an enforcement toggle, not a counting
one: **every** item keeps a running `stock_qty` (sales, movements,
production runs, stock-ins and receipt cancellations all update it, and
untracked items are allowed to go negative) — the flag only controls
whether selling/issuing/using is blocked when the balance isn't enough.
Reports compute opening/closing/variation for all items; untracked rows
are badged TRACKING OFF. Toggling tracking off keeps `stock_qty` (it
still clears `track_serials`/low-stock alerts and deletes serial rows).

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
`sm:`+ keeps the overflow-x table.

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
`stock_settings(section)` merges stored values over
`STOCK_SETTINGS_DEFAULTS`. `GET|PATCH /api/stock-settings/`
(`StockSettingsView`, `SectionAccess("store")`; PATCH merges per-key and
rejects branch roles). `StockMovementBatchSerializer` +
`StockMovementUpdateSerializer` enforce the modes per line item's
section (batch-level fields require when ANY submitted section does).

Frontend: `lib/stockSettings.js` (`STOCK_SETTINGS_DEFAULTS`,
`STOCK_SETTING_FIELDS`, `stockSettingsOf`). `StockSettingsCard` is the
Required/Optional/Off segmented control, saved with PATCH (`readOnly`
prop disables editing). It renders at the bottom of
`/{role}/store-management/{counter|shelf}-items` (hidden for branch
roles) and on its own pages —
`/{role}/store-management/{counter|shelf}-stock-settings`
(`pages/StockSettings.jsx`, read-only for branch roles), linked as
`{Section} Stock Settings` at the end of `storeNav()` and the Stock
pages' sidebar in `Stock.jsx`. `Stock.jsx` fetches `/stock-settings/`
with the items and gates each field (`show*`/`required`);
`MovementEditModal` does the same when editing a movement.

### PDF reports — share / download / print / open

Every PDF is built by reportlab in `inventory/pdf.py`. Reports share a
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
start with `NextPageTemplate("later")`. `_meta_strip` renders rounded
KPI stat cards, `_report_table` the themed data table (deep header,
Paragraph headers so long labels wrap), `_section_heading` the accent-
bar section titles. To add a report: pick a theme key (or add one to
`THEMES`) and call `_generate_report(..., theme)`; the daily report
passes its theme through `section()`/`_report_table` calls.

`lib/pdf.js` (`openPdf`/`downloadPdf`/`printPdf`/`sharePdf`, all on
`apiBlob`) backs the Open/Share/Download/Print buttons on `PdfReport`
(Stock Movement + Purchase reports), `RequisitionsReport`,
`Requisitions`, `Suppliers` and `ItemManagement` — the item catalogue
report is `GET /api/reports/items/pdf/?section=&q=` (`ItemsReportPdfView`
+ `build_items_report_pdf`, teal "IT" theme, grouped by category with
tracking/status flags; `?q=` mirrors the page search box). They return a result code (`opened`/`downloaded`/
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
`GET|POST /api/expenses/`, `GET|POST /api/prepayments/` (supplier/client
resolved by name like `_resolve_party` / POS client logic — new accounts
auto-created), and `GET /api/clients/?q=` for staff-side client
suggestions (the branch-token one is under `/api/branches/<id>/clients/`).

Till: `TillSession` (branch FK nullable, `floats` JSON `{MODE: amount}`,
`opening_float` property = total, `expected_amounts` + `closing_counts`
JSON captured at close, `variance` property = counted − expected,
`is_open`, opened/closed by+at — one open session per branch incl.
NULL/general) and
`TillDrawing` (kind BANKING/OWNER_DRAWING, `mode`, `splits` JSON
`{MODE: amount}` spreading the drawing across channels — empty on
unsplit rows, `amount`, `transaction_cost`, `cost_mode` = channel the
fee left; `total_deducted` = amount + cost, `channel_amounts` =
per-channel totals incl. the fee — the banking row in till/report
money flow iterates it, so a split drawing shows one transaction per
channel). The `DrawingModal` Channel select offers "Multiple
channels" → per-channel amount grid (must total the amount; when a
transaction cost is set a "Charge fee to" select picks its channel). Endpoints:
`GET|POST /api/till/sessions/` (`?branch=`, `?open=1`; list rows carry
`opening_variance` = the session's opening float minus the previous
same-branch till's closing balance — counted amounts when recorded,
else expected — via `_previous_session()`/`_closing_balance()`),
`POST` accepts optional `variance_reason` (audit note stored on the
session when the open float doesn't match the last close),
`GET /api/till/last/` (`?branch=`, omit for the general till) returns
`{found, closed_at, closing_balance, variance}` for the most recent
closed till — the open modal's starting-variance check,
`POST /api/till/sessions/<id>/close/` (optional `{counts:{MODE: amt}}`),
`GET|POST /api/till/drawings/`,
`GET /api/till/sessions/<id>/` — session detail: its money-flow `rows`
(`_session_flow()` helper — opening_float / sales [payments on receipts
issued in-window] / pending_collected [payments on older pending
receipts] / credits / prepayments / returns / expenses / banking /
expected), `info` (no-money issued values: sales_all [SALE+CREDIT+GIFT],
credits_sold, pending_receipts [outstanding], gifts), plus a
chronological `transactions` list (type/ref/detail/mode/signed amount),
plus `opening_variance` vs the previous same-branch close.

**Floating receipts**: a session's coverage window starts where the
previous till for the same branch closed (`_session_window_start()`) —
or is unbounded for the branch's very first till — NOT at `opened_at`.
So receipts/payments/expenses/etc. recorded while no till was open stay
"floating" only until the next till opens, which absorbs them (none
remains floating). Transactions pre-dating `opened_at` carry
`carried: true`; the detail response includes `window_start`; the
session-open response includes `carried_receipts` (count absorbed).

Daily reports: `GET /api/reports/daily/` lists every date with activity
(incl. till/payment/cancel-only days); `GET /api/reports/daily/<YYYY-MM-DD>/`
returns the **money flow** — `rows` keyed opening_float / sales / credits /
prepayments / returns / expenses / banking / expected, each split by payment
mode — plus `pending_receipts` (outstanding balance of the day's SALE
receipts) and `credit_balance` (same for CREDIT receipts), and itemized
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

Frontend: `/{role}/accounts` is a hub — "Daily Reports" →
`/{role}/accounts/reports` → `/{role}/accounts/reports/:date` (money-flow
matrix + itemized sections). "Till" → `/{role}/accounts/till`
(`AccountsTill` — sessions table: branch/opened/closed/employee/
variance/status; clicking a row goes to `/{role}/accounts/till/<id>`
(`AccountsTillSession`: session's money flow + counted/variance rows +
transactions). "Open new till" → `TillOpenModal` (per-channel floats; when a previous
close exists for the branch it live-shows the starting variance and
blocks submit behind a confirm step — proceed/go-back + optional
variance reason saved on the session). The sessions table shows the
per-row `opening_variance` column, and `AccountsTillSession` shows the
opening variance + reason in its header meta.
"Close till" → `TillCloseModal` (per-channel counted amounts prefilled
with expected → variance). On a successful close the modal stays open on
a success step (recorded variance + a "Print daily report" button that
`printPdf`s `/api/reports/daily/<closed-day>/pdf/` scoped to the till's
branch); closed sessions also get a persistent "Print report" header
button on `AccountsTillSession` targeting the same endpoint for the
`closed_at` day. The entry modals (`ExpenseModal` /
`PrepaymentModal` / `DrawingModal`) are reachable ONLY from the till
session page sidebar — `tillActionsNav({onExpense, onPrepayment,
onDrawing, locked})` (`locked` greys + disables them with a lock icon on
closed tills; `lockedBranch` pins each modal's branch to the till's).
"Clients" → `/{role}/accounts/clients` (`AccountsClients` — full client
list w/ totals) → `accounts/clients/:id` (`AccountsClientDetail` — portal:
stat header, receipts [click → `ReceiptDetailModal`], payments,
prepayments). "Suppliers" → `accounts/suppliers` (`AccountsSuppliers`)
→ `accounts/suppliers/:id` (`AccountsSupplierDetail` — deliveries +
expenses). "Credits" → `accounts/credits` (`AccountsCredits` — credit
receipts grouped per client, Outstanding/All filter) → rows open the
client portal. All are wired in `accountsNav(base)`.

Everywhere else uses `accountsNav(base)` — navigation links only.

### Analytics

`GET /api/analytics/` (staff JWT; `?from=`/`?to=YYYY-MM-DD`, `?branch=` —
`to` defaults to today, omitting `from` means all time; `BRANCH_*` users
are scoped to their allocated branches) returns five blocks —
`sales` (receipts/total/avg basket/items qty, by-kind, cancelled,
payment-status split, daily series, by-branch), `revenue` (payments
received in range by mode + daily, issued, outstanding, expenses,
prepayments, returns, net), `items` (top 15 by amount/qty + by-category),
`employees` (per-`served_by` receipts/items/value/collected/avg), and
`time` (weekday + hour buckets + 7×24 heatmap matrix) — plus `branches`
for the filter dropdown. Frontend: `/{role}/analytics` (`Analytics.jsx`)
is a hub (cards, like `/accounts`); each block is its own page —
`analytics/sales`, `analytics/revenue`, `analytics/items`,
`analytics/employees`, `analytics/time` (`Analytics{Sales,Revenue,Items,
Employees,Time}.jsx`) — sidebar links come from `analyticsNav(base)` in
`lib/analyticsNav.js`. Every page is wrapped in `AnalyticsShell`
(`components/analytics.jsx`): range presets 7D/30D/90D/All + custom dates
+ branch filter + a **Visual / Raw data** tab switch (persisted as
`?tab=raw`); `visual`/`raw` are render props receiving the payload. The
same file holds the shared chart primitives (`Panel`, `ColChart`, `HBar`,
`Heatmap`, `Empty`, `fmtNum`/`fmtDay`, `RawTable` for raw tabs); charts
are hand-rolled Tailwind (no chart lib).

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
  migrations, then starts Django on :8000 and Vite on :5173.
- Backend: `backend/venv/Scripts/python.exe manage.py runserver 127.0.0.1:8000 --nothreading`
  (`--nothreading` is required: `runserver` spawns a thread per TCP
  connection and Django DB connections are thread-local, so without it
  every new connection re-opens MySQL — which takes ~3-8s on this host.
  `CONN_MAX_AGE`/`CONN_HEALTH_CHECKS` in `config/settings.py` keep the
  single worker's connection alive; `DB_CONN_MAX_AGE` env overrides it.)
- Frontend: `npm run dev -- --host 127.0.0.1` in `frontend/`
- Verify: `npx vite build` in `frontend/`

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
- **Receipts list**: `GET /api/receipts/?summary=1` returns slim rows
  (`SaleSummarySerializer`, `paid` annotated — no nested
  lines/payments/verification code). `?offset=` pages past the 300 cap.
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
  `LoginView`/`SignupView` (`login`/`signup` 10/min),
  `BranchSignInView`/`BranchLoginView` (`branch_signin` 20/min),
  `BranchVerifyCodeView` (`verify_code` 60/min). Rates in
  `REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]`; locmem cache = per-process.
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
- **Prod ceiling**: one Python worker ≈10 req/s (GIL + serializer CPU
  cost) — deploy with `--workers 4`+ on MySQL; see DEPLOYMENT.md.

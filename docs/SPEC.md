# PN Pickleball Club — Booking System Specification

Status: **draft v0.1** (2026-12-08) · Owner: Ken · Business owner: Panupun

This document is the single source of truth for *what* we build. When a
decision changes, update it here first.

---

## 1. Goals

1. Customers book and pay for one of **3 courts** from LINE in under a minute, on a phone.
2. Staff run the day from their phones: see today's schedule, check people in, take walk-ins.
3. Everything a business owner might want to change (prices, hours, promotions, texts,
   rules, API keys) is changed **in the admin page**, never by editing files on the server.
4. The system keeps itself running (auto-restart, auto-backup) and an update can never
   silently break production.

Out of scope for v1: tournaments, recurring bookings, packages / credits, coupon codes,
memberships, activities sign-up (the "Activities" rich-menu button is an external link for now).

---

## 2. Channels & entry points

### LINE Official Account rich menu (2×3)

| Book a court | Activities | Merchandise |
|---|---|---|
| **Rules** | **Map** | **Social media** |

| Button | Destination |
|---|---|
| Book a court | LIFF URL → `pnpickleballclub.com/book` (auto-login inside LINE) |
| Activities | External link (TBD) |
| Merchandise | Shopee / Lazada shop link |
| Rules | `pnpickleballclub.com/rules` (editable page, 3 languages) |
| Map | Google Maps link |
| Social media | Facebook / Instagram / TikTok link |

The website also works in any normal browser (people who get the link from a friend,
Google, etc.).

---

## 3. Environments & domains

| URL | What | Hosted on |
|---|---|---|
| `pnpickleballclub.com` | Production web app (customer + staff + admin UI) | Cloudflare Workers, static files (`main` branch) |
| `api.pnpickleballclub.com` | Production API | Proxmox VM via Cloudflare Tunnel |
| `staging.pnpickleballclub.com` | Staging web app | Cloudflare Workers, static files (`staging` branch) |
| `api-staging.pnpickleballclub.com` | Staging API (own database) | Proxmox VM via Cloudflare Tunnel |

Notes
- One level of subdomain only (`api-staging`, not `api.staging`) — Cloudflare's free
  certificate only covers `*.pnpickleballclub.com`.
- The web app works out which API to call from its own hostname, so no per-branch
  build configuration is needed.
- Staging uses Stripe **test mode** and a separate LINE Login channel/LIFF app, so
  testing never touches real money or real customers.

---

## 4. Architecture

```
 Customer phone (LINE in-app browser / any browser)
        │  static files (HTML/JS/CSS) from the nearest Cloudflare edge (Bangkok)
        ▼
 Cloudflare Workers (static) ── pnpickleballclub.com
        │  fetch() JSON API calls, cookie session
        ▼
 Cloudflare Tunnel ── api.pnpickleballclub.com
        │  (outbound-only connection from the VM; no open ports at home)
        ▼
 Proxmox VM (Debian 13) ─ Docker
   ├─ pnpb-edge     : cloudflared
   ├─ pnpb-prod     : api · worker · postgres
   └─ pnpb-staging  : api · worker · postgres
        │
        ├─ Stripe (PromptPay)       webhooks → api
        ├─ LINE Login / Messaging API
        ├─ Resend (email)
        └─ Cloudflare R2 (off-site backups)
```

| Layer | Choice | Why |
|---|---|---|
| Web | React + Vite + TanStack Router/Query + Tailwind | Static build → free CDN hosting; mobile-first |
| API | Node 26 (LTS until Apr 2029) + Hono + Prisma + PostgreSQL 17 | Familiar (Postgres/Prisma); Hono is small and Express-like |
| Auth | Better Auth | Email, LINE, Facebook, TOTP 2FA, sessions in one library |
| Jobs | `worker` container (same image as API) | Expire unpaid holds, reminders, backups |
| Payments | Stripe PromptPay (behind a provider interface) | Can swap to Opn/Omise if Stripe TH is not possible |
| Email | Resend | Used before, works |
| Runtime | Docker Compose, `restart: unless-stopped`, health checks | Auto-restart; reproducible updates |

---

## 5. Roles & permissions

Every account has exactly one role. Staff roles are assigned by an Administrator.

| Capability | Customer | Operator | Office | Administrator |
|---|:-:|:-:|:-:|:-:|
| Book / pay / cancel own bookings | ✅ | ✅ | ✅ | ✅ |
| Edit own profile | ✅ | ✅ | ✅ | ✅ |
| See schedule (all courts, day/week view) | — | ✅ | ✅ | ✅ |
| See customer name + phone **of bookings on the schedule** | — | ✅ | ✅ | ✅ |
| Check-in, mark no-show | — | ✅ | ✅ | ✅ |
| Create walk-in booking, mark paid in cash | — | ✅ | ✅ | ✅ |
| Block a court (maintenance) for today | — | ✅ | ✅ | ✅ |
| Browse / search all customers, view history | — | — | ✅ | ✅ |
| Edit customer details, book on behalf of a customer | — | — | ✅ | ✅ |
| Cancel any booking, issue refunds | — | — | ✅ | ✅ |
| Opening hours, schedule templates, court blocks (any date) | — | — | ✅ | ✅ |
| Prices, promotions | — | — | ✅ | ✅ |
| Page content (rules), all UI texts / translations | — | — | ✅ | ✅ |
| View audit log | — | — | ✅ (read) | ✅ |
| Manage staff accounts & roles | — | — | — | ✅ |
| Reset another user's 2FA | — | — | — | ✅ |
| API keys & integrations (Stripe, LINE, Resend, R2) | — | — | — | ✅ |
| Backups: download, restore | — | — | — | ✅ |
| Deactivate / anonymise accounts | — | — | — | ✅ |

2FA (authenticator app + one-time recovery codes):
- **Required** for Office and Administrator (they cannot open staff pages until enrolled).
- **Optional** for Operator (configurable to required).
- Not offered to Customers.

### Guard-rails against "one admin breaks everything"
- **Owner**: the first administrator (created by `setup.sh`) is flagged *owner*. Other
  administrators cannot demote, deactivate or reset the 2FA of the owner.
- The system refuses to remove the last active administrator.
- Dangerous actions (change API keys, restore backup, change roles, reset 2FA) require
  **re-entering the password + 2FA code** even inside an active session.
- Every write by staff goes to the **audit log** (who, what, before → after, when, IP).
  Secret values are never written to the log — only "Stripe secret key changed".
- Settings are versioned: any settings change can be reverted from its audit entry.
- Restoring a backup first takes an automatic snapshot of the current state.
- Deletions are soft (deactivate / anonymise); nothing is hard-deleted from the UI.

---

## 6. Booking rules (all adjustable in admin; defaults shown)

Agreed with Panupun on 2026-12-09.

| Setting | Default |
|---|---|
| Courts | Court 1, Court 2, Court 3: customers **choose their court** (add / rename / deactivate; never hard-delete) |
| Time zone | Asia/Bangkok |
| Slot length | 60 min, starting on the hour |
| Opening hours (weekly template) | Every day 07:00 – 22:00 |
| Booking length | **No limit** (min 1 slot); several courts in one booking allowed |
| How far ahead | **15 days** |
| Payment hold | 10 min; unpaid selections are released automatically; one unpaid hold per customer |
| Cancellation | **Not possible once paid. No refunds, whatever the reason.** |
| Change date/time | Customer does it themselves, **more than 24 h before** the start. Any free date, time **and court**, any number of hours. Max **2 changes** per booking (adjustable). New time costs more → customer **pays the difference** (PromptPay); costs less → **no money back**. The old time stays booked until the change is paid/confirmed ✅ built (staging) |
| Can't come | The customer may let other people play instead (nothing to do in the system) |
| Ticket (play later) | A paid booking can be turned into a **ticket worth its court-hours** (e.g. "2 hr", worth what was paid), usable for any free time later; the courts are released at once. Default rules (Ken 2026-12-12, to confirm with Panupun): the **customer** converts it themselves, until **24 h before** the start (adjustable, can be switched off); tickets can be used **partly** (1 of 2 hours now, 1 later); a dearer time costs **the difference**, a cheaper one gives **no money back**. **No expiry** by default (adjustable). **Given to a friend** with a one-time link (first to accept gets it). Not after a no-show ✅ built (staging) |
| No-show | No refund and no ticket |
| Club closes a court (maintenance) | Staff turn the affected bookings into **tickets worth what was paid** (Staff area → Bookings → a booking → *Turn into ticket*, with a reason the customer sees in LINE / email), whatever the ticket deadline or settings. Never a refund (Ken 2026-12-28) |
| Booking an hour that has already started | Not online; staff handle it as a walk-in |
| Walk-ins | Allowed if the court is free; staff record them and take cash. Online bookings always have priority |
| Equipment rental | 50 THB per booking: handled at the counter, **not** in the system |

### Schedule model (lesson from Holbaek round 2)
1. **Weekly template**: open/close time per weekday.
2. **Date overrides**: "closed on 13 Apr" or "open 12:00–18:00 on 31 Dec".
3. **Court blocks**: one court (or all) unavailable for a time range (maintenance, private
   event), with an internal note.

Availability = template ∩ overrides − blocks − existing bookings.

### Double-booking protection
A PostgreSQL exclusion constraint (`btree_gist`, court + time range, active bookings only)
makes it **impossible at the database level** for two bookings to overlap, even if two
people press "Pay" in the same millisecond.

---

## 7. Pricing & promotions

### Price rules
Price per court per hour comes from **time bands**, optionally per weekday:

| Band | Normal price |
|---|---|
| 07:00 – 17:00 | **350 THB / hour** |
| 17:00 – 22:00 | **400 THB / hour** |

A booking that crosses bands is priced hour by hour.

### Promotions
- Date range (from – to), optional weekdays, optional time range, optional courts.
- Effect: **THB off per hour**, **fixed price per hour**, or **percent off**.
- Name + description shown to customers in all languages ("Opening promotion").
- If several promotions match an hour, the one giving the lowest price wins.
- The price shown in the grid = the price the customer pays.

Launch promotion **until 31 Jan 2027**: −50 THB/hour → 07–17 **300**, 17–22 **350**.
Example: 16:00–18:00 = 300 + 350 = **650 THB**.

Price changes never alter bookings that are already paid.

---

## 8. Payments

- **PromptPay QR via Stripe** (THB). Customer selects slots → checkout → QR shown
  (or opens their banking app on mobile) → Stripe webhook confirms → booking confirmed.
- The slot is **held** for 10 minutes while waiting. The customer can cancel the hold
  themselves (Holbaek round 6). Expired holds are released by the worker.
- **Refunds** are issued from the admin page via the Stripe API (staff never needs to
  log into Stripe for normal work). The booking shows the refund status.
- **Cash / bank transfer** for walk-ins: staff marks the booking paid with method + note.
- The payment provider sits behind an interface so Opn (Omise) can replace Stripe if
  a Stripe Thailand account is not possible.
- No VAT (business not VAT-registered). Receipt = simple receipt page/PDF (see §9).

---

## 9. Notifications & receipts

| Event | LINE message | Email |
|---|:-:|:-:|
| Booking confirmed (+ receipt link) | ✅ | ✅ if user has email |
| Booking cancelled (by customer or staff, with reason) | ✅ | ✅ |
| Booking rescheduled | ✅ | ✅ |
| Refund issued | ✅ | ✅ |
| Reminder (default 2 h before, toggle) | ✅ | — |
| New login to a **staff** account (device, IP, location) | — | ✅ |
| Email verification / password reset | — | ✅ |

- LINE messages are sent from the Official Account (Flex message card with a
  "View receipt" button). Requires the LINE Login channel to be linked to the OA.
- Each event type can be switched on/off per channel in admin (LINE push messages
  count against the OA's monthly quota).
- The confirmation is also shown on screen immediately after payment (costs nothing).
- Receipt page: club name, receipt no., customer, courts/times, amount, payment method,
  date — printable / "save as PDF". Available forever in **My bookings**.

---

## 10. Accounts & login

| Method | Notes |
|---|---|
| LINE | Primary. Inside LINE (via LIFF) login is automatic. Request email permission from LINE (optional for user). |
| Email + password | Email verification required. Separate, clearly different Login and Sign-up screens (Holbaek round 1). |
| Facebook | Phase 2 — needs Meta app review. |

- A person can link LINE + email to the same account.
- **Phone number** required before the first booking (staff need to call no-shows).
- Every user has a permanent short ID (e.g. `PN-000123`) shown in admin, so a user can
  be tracked even if their name/email changes (Holbaek round 3).
- **Login activity log** per user: time, method, device, browser, IP, approximate location
  (Holbaek round 11). Staff see a "new login" email.
- Account deletion: customer can request it from Profile → staff/admin processes it.
  Account is anonymised (bookings kept for accounting, personal data removed).
  If they register again later, it is a new account.
- Sessions: 30 days customers, 12 h staff (configurable).

---

## 11. Languages & editable texts

- Languages: **Thai (default)**, English, Simplified Chinese. Admin can disable a language.
- Language switcher always visible; unselected options have a visible border (Holbaek round 5).
- Every UI string has a key (`booking.confirm.title`). Default texts live in the repo;
  **Office/Admin can override any text in any language** from Admin → Texts, with search,
  "missing translation" filter, and "reset to default".
- Content pages (Rules, maybe About) are rich-text, edited per language in admin.
- Staff UI is also translated (Thai default for staff too).

---

## 12. Screens

### Customer (mobile-first, works with large system font)
1. **Landing / Book** — date strip (next 30 days, swipe) → grid: rows = time, columns =
   courts. Each cell shows price; taken/closed cells greyed. Tap to select.
2. **Checkout** — summary, price breakdown, promotion applied, rules checkbox, pay.
3. **Payment** — PromptPay QR, countdown timer, "cancel" button, auto-advance when paid.
4. **Success** — booking details, add-to-calendar, receipt link.
5. **My bookings** — upcoming / past / cancelled (with reason), cancel / reschedule.
6. **Profile** — name, phone, email, language, linked logins, request deletion.
7. **Login** / **Sign up** — visibly different pages.
8. **Rules** page.

### Staff (Operator)
- **Today** — Google-Calendar-style day view, courts side by side, one scroll area only
  (Holbaek rounds 10–11). Tap a booking → name, phone, paid status, check-in, no-show.
  Attendance is kept per day (a booking can span several) and can be undone. "Did not come"
  appears only after the start; the court stays booked, as it is paid for.
- **Walk-in** — tap free hours today (also the one already running, at the normal price), choose
  cash or bank transfer, name/phone optional. Confirmed at once, with a receipt number. A mistake
  can be undone by the same person for 15 min, by office/admin any time; all of it is logged.
- **Taken at the counter**: cash and transfer totals of the day, for counting the till.
- **Week view** — Monday to Sunday, one cell per hour and day: how many courts are taken ("2/3", "Full"), a small bar per court (booked / free / blocked), past hours in grey. Tap an hour or a day to open that day. Below it, day by day: court hours booked of those open, and bookings still to be paid at the counter.

### Admin (Office / Administrator)
- Dashboard (today's occupancy, revenue this week/month, upcoming no-show risk)
- Bookings (search, filter, detail, cancel/refund, book on behalf of customer)
- Customers (search by name/phone/ID, detail with booking history + login log, edit)
- Schedule (weekly template, date overrides, court blocks)
- Courts
- Prices & promotions
- Texts & translations · Pages (Rules)
- Notifications (which events send LINE/email)
- Staff & roles (admin)
- Integrations: Stripe, LINE, Resend, R2 — with "Test connection" buttons (admin)
- Backups: list, download, "back up now", restore (admin)
- Audit log
- System: version, health of each service, environment banner (STAGING in orange)

Admin navigation: on phones a bottom bar + "More" sheet that scrolls (Holbaek round 5);
on desktop a left sidebar. Links that leave the admin area are separated at the bottom.

---

## 13. Data model (first draft)

```
User(id, shortId, name, phone, email?, emailVerified, role, isOwner, locale,
     twoFactorEnabled, status[active|deactivated|anonymised], createdAt)
Account(userId, provider[line|facebook|credential], providerAccountId, ...)   -- Better Auth
Session(userId, expiresAt, ip, userAgent, ...)                                 -- Better Auth
TwoFactor(userId, secret(enc), backupCodes(enc))                               -- Better Auth
LoginEvent(userId, at, method, ip, userAgent, device, browser, country, city, success)

Court(id, name{th,en,zh}, sortOrder, active)
WeeklyHours(weekday, openTime, closeTime)            -- per weekday, null = closed
DateOverride(date, openTime?, closeTime?, closed, priceBandSetId?, note)
CourtBlock(courtId, startsAt, endsAt, reason, createdBy)

PriceBandSet(id, name)
PriceBand(setId, weekday?, startTime, endTime, pricePerSlot)
Promotion(id, name{..}, description{..}, startDate, endDate, weekdays[], startTime?, endTime?,
          courtIds[], type[fixed|percent], value, active)

Booking(id, code, userId, createdBy, source[online|walkin|staff], status
        [held|confirmed|cancelled|completed|no_show], holdExpiresAt, totalAmount,
        cancelledAt, cancelledBy, cancelReason, checkedInAt, note)
BookingItem(bookingId, courtId, startsAt, endsAt, price, promotionId?)
        -- EXCLUDE USING gist (courtId WITH =, tstzrange(startsAt, endsAt) WITH &&)
        -- WHERE status in (held, confirmed)
Payment(bookingId, provider[stripe|cash|transfer], providerRef, amount, status, paidAt, recordedBy?)
Refund(paymentId, amount, providerRef, status, reason, createdBy)

TextOverride(key, locale, value, updatedBy, updatedAt)
ContentPage(slug, locale, body, updatedBy, updatedAt)
Setting(key, value(json), isSecret, valueEncrypted?, updatedBy, updatedAt)
NotificationLog(userId, channel, event, status, error, at)
AuditLog(id, at, actorId, action, entity, entityId, before(json), after(json), ip)
Backup(id, at, kind[scheduled|manual|pre-deploy|pre-restore], file, size, uploadedToR2)
```

Secrets (`Setting.isSecret`) are encrypted with AES-256-GCM using the single
`APP_MASTER_KEY` in the server's env file; the API never returns them to the browser
(only "set ✓ / last changed by X on date").

---

## 14. Operations

### Install (new machine)
```
git clone https://github.com/Ken19149/pn-pickleball.git && cd pn-pickleball && ./setup.sh
```
`setup.sh` (idempotent — safe to run again):
1. Installs Docker if missing.
2. Creates env files with random secrets (never committed).
3. Asks for (or re-uses) the Cloudflare Tunnel token; moves cloudflared into Docker.
4. Builds & starts production (`main`) and staging (`staging`), runs DB migrations.
5. Creates the owner administrator account (later phase).
6. Prints the Cloudflare hostnames to add (or adds them via the Cloudflare API).

### Update
`./pnpb deploy staging` / `./pnpb deploy prod`:
fetch branch → build image tagged with the git commit → **backup database** → run
migrations → start new containers → wait for health check → if unhealthy, **roll back**
to the previous image automatically. `./pnpb rollback prod` is available manually.

### Uptime
- `restart: unless-stopped` on every container; Docker starts on boot; VM starts on boot;
  mini PC powers on after power loss (BIOS); UPS recommended for mini PC + both routers.
- External uptime monitor (outside the house — e.g. UptimeRobot free) pings
  `api.pnpickleballclub.com/health` and alerts by email/LINE.
- If the API is unreachable, the web app (served by Cloudflare) shows a friendly
  "booking temporarily unavailable — call 0xx-xxx-xxxx" message instead of breaking.

### Backups
- Nightly 03:00 `pg_dump` per environment, keep 14 daily + 8 weekly on the VM.
- Copy off-site to Cloudflare R2 once configured in admin: the worker copies every backup not in R2 yet each hour (and right after the nightly one); R2 keeps 14 nightly + 8 weekly on its own (deleting on the VM does not delete there).
- Automatic backup before every deploy and before every restore.
- Restore from admin page (admin + re-auth) or `./pnpb restore <env> <file>`.

---

## 15. Holbaek lessons → design decisions

| Holbaek feedback | Decision here |
|---|---|
| Text too small; phone with big text can't reach menu | Mobile-first, test at 200 % font size, scrollable menus, no fixed-height scroll traps |
| Login vs sign-up look the same | Different titles, colours, and layouts; LINE login avoids it altogether |
| Operator could see all users | Operator sees only customers attached to bookings on the schedule |
| Admin language switch | Staff UI fully translated |
| Can't edit own profile | Profile page from day 1 |
| History log | Audit log + login activity log |
| Custom prices | Price bands + promotions in admin |
| Remove account | Soft deactivate / anonymise; re-register = new account |
| Weekly template + day exceptions | §6 schedule model |
| Booking confirmation | LINE + email on every booking state change |
| Admin edit users; show user ID | Customers page with `PN-xxxxxx` ID |
| Cancel didn't notify / show | Cancelled bookings visible to customer with reason + notification |
| Cancel during payment wait | Customer can cancel their hold |
| Who refunds? | Refund button in admin calls Stripe; status tracked |
| "Already booked" unclear | Error names the court and time: "Court 2, 18:00–19:00 was just booked" |
| Confusing greyed text | Only show what matters; past/unavailable clearly styled |
| Grey borders too light | Contrast checked (WCAG AA) |
| Day view double scroll | One scroll container per page |
| Admin can add but not remove | Every list supports deactivate |
| All texts adjustable | §11 |
| One-click setup, API keys in admin | §14 + Integrations page |
| One admin can ruin everything | §5 guard-rails |
| Easy backup restore | §14 |
| Admin can reset 2FA | §5 |

---

## 16. Open items

| # | Item | Who |
|---|---|---|
| 1 | Stripe Thailand account (PromptPay enabled) — or fall back to Opn/Omise | Dad |
| 2 | LINE Login channel under the same provider as the OA + LIFF app (prod + staging) | Ken (guide will be provided) |
| 3 | Activities button destination | Dad |
| 4 | Shopee/Lazada, Google Maps, social media links | Dad |
| 5 | Logo, brand colours, court photos | Dad / Ken |
| 6 | Contact phone shown in the app; LINE OA ID | Dad |
| 7b | Rules page: draft at `/rules` (club rules such as shoes are a guess) — check and save in Staff area → Pages | Dad |
| 7 | Confirm with Panupun the defaults now built (§6): customer converts to ticket until 24 h before; ticket = hours worth what was paid, difference paid on dearer times, no money back on cheaper; partial use; one-time gift link | Dad |
| 8 | Resend: verify `pnpickleballclub.com` for sending email | Ken |
| 9 | Privacy policy + terms pages (needed for LINE email permission and Facebook login): drafts are at `/privacy` and `/terms` — check, edit in Staff area → Pages, save | Ken / Dad |
| 10 | Cloudflare → Rules → Managed Transforms → "Add visitor location headers" (city in login history) | Ken |

---

## 17. Milestones

| # | Milestone | Result |
|---|---|---|
| M0 ✅ | Spec (this document) | Agreed scope |
| M1 ✅ | Infrastructure skeleton | `setup.sh`, prod + staging live on all 4 subdomains, backups, deploy/rollback |
| M2 ✅ | Auth & roles | LINE (LIFF) + email login, roles, 2FA, audit + login log |
| M3 ✅ | Booking core | Courts, schedule, prices/promotions, availability grid, holds (staging; test payment only) |
| M4 ✅ | Payments & notifications | PromptPay (Stripe), webhooks, receipts, LINE + email confirmation, LINE reminder (staging; needs Stripe keys) |
| M4b ✅ | Changes & tickets | Customer changes date/time (pays difference), "play later" tickets, gift to a friend (staging) |
| M5 ✅ | Staff tools | Today view, check-in, no-show, walk-in (built 2026-12-20); week view (2026-12-21) |
| M6 ✅ | Admin | Texts, pages, integrations, backups, staff management, dashboard (on staging 2026-12-21): Bookings — search, cancel with reason, refunds (Stripe or by hand), member booking history; Texts (any UI / LINE / email text, per language); Pages — Rules, Privacy, Terms (`/rules`, `/privacy`, `/terms`, drafts shipped, booking settings filled in); Dashboard — today's courts and check-ins, money this/last week and month (test payments apart), next 7 days, money per day, busiest hours, members who did not come before, things that need a person; Backups — list, back up now, download, restore (admin, fresh 2FA code, type the environment's name; safety backup first, put back if loading fails; old backups are migrated forward); Off-site copies to Cloudflare R2 — keys in Integrations (with a connection test), every backup copied within the hour ("Back up now" at once), incomplete copies re-sent, own 14 + 8 retention in R2, list shows which are in R2, a backup only in R2 can be copied back and restored, System status warns when not set up or failing; System status (office, admin) — website/server versions, memory, database, background jobs (heartbeats from the worker), backups, LINE / email messages sent and failed, Stripe key mode and webhook; Book for a member (office, admin) — from Bookings or the member's page, any free hours up to a year ahead, paid now in cash / by transfer or at the counter when they come (the counter sees "Not paid" and takes the money; until then the member cannot change it or turn it into a ticket); the member gets the usual confirmation |
| M7 🚧 | Polish & launch | Rich menu, translations, large-font testing, UAT with Dad, go-live. Done: translations complete in th / en / zh (806 texts, same placeholders); large-text sweep (`e2e/sweep.mjs`: 210 page views — every page as visitor / member / admin, 3 languages, phone at 100 % and 200 % text — no sideways overflow, errors or raw text keys); UAT script for Dad (`docs/UAT.md`, Thai). Live Stripe test on staging passed (2026-12-28). Only the `main` build is indexed (`scripts/build-web.sh`), robots.txt + sitemap. Open: UAT with Dad, go-live (`docs/GO-LIVE.md`), rich menu switch |

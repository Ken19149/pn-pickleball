# Feedback rounds

Lessons from testing, in the same style as the Holbaek project. Add new items at the
bottom of the current round; mark items `(done)` when shipped.

## Round 1 — staging, M2 (2026-12-09)

- Logout button location — hard to find (currently at the bottom of "My account");
  consider the header / account menu and the staff sidebar (done: header account menu,
  top of "My account", bottom of staff sidebar)
- Change password needs a **confirm password** field (also apply to sign-up and
  reset password for consistency) (done)
- Theme should follow the logo/banner style: royal blue, lime, ball yellow (done: first
  version; colours live in apps/web/src/index.css so they are easy to change)
- Add `www.pnpickleballclub.com` → redirect to the main domain (Cloudflare redirect rule)

## Round 2 (2026-12-10)

| # | Feedback | Done |
|---|---|---|
| 1 | Log out at the top of My account looks odd on a phone | ✅ moved to the bottom (still in the header menu) |
| 2 | Emojis → simple icons (too colourful / inconsistent) | ✅ Lucide line icons everywhere |
| 3 | Profile picture instead of the head emoji | ✅ LINE picture (or first letter) in the header menu and My account |
| 4 | Designer: borders a shade darker than the surface they sit on; lighter blue | ✅ tone-on-tone borders; outlines #a3bff7; inputs #6f93e0 (kept at 3:1 contrast for readability) |


## Round 3 (2026-12-12)

| # | Feedback | Done |
|---|---|---|
| 1 | LINE message "View booking & receipt" opens the home page | ✅ signed-in users now go straight to the booking (`liff.state` is followed) |
| 2 | Designer: header feels cluttered | ✅ languages joined into one switch (left), log in / account on the far right, name centred below with the stylized **PN** logo (one row on wide screens) |
| 3 | Green too dark | ✅ lime #70ea58 (border #5fd34b); dark text on it is now ~10:1 |
| 4 | Lighter border for other boxes too (inputs) | ✅ inputs use #a3bff7 like everything else (darker on hover/focus) |
| 5 | Box shadows lighter and more blue | ✅ all shadows are light blue (#a3bff7) instead of grey |
| 6 | Palette | ✅ darkest blue #071e64, medium blue #1255bd; other hexes noted in `index.css` |

## Round 4 (2026-12-13): phones with large text

| # | Feedback | Done |
|---|---|---|
| 1 | Booking grid: cells clipped while scrolling sideways | ✅ frozen time column now covers what scrolls under it; 3 courts fit without scrolling up to ~125% text |
| 2 | Court columns not equal (Court 3 narrowest) | ✅ fixed-width columns; the right-edge space has its own column |
| 3 | Selection bar too tall once a slot is picked | ✅ count + total on one line, Clear is a ✕ on phones, "Next" stays on one line |
| 4 | Language + account row on top of the club name looks odd | ✅ phones: one slim row, PN logo + name left, account right; languages move into the account menu (logged out: globe button). Wide screens unchanged. Name hides when text is so large it would collide |
| 5 | My bookings hard to read | ✅ cards lead with a date tile, time and court chips; "Tomorrow / In 6 days / Playing now"; status top right; ref + price at the bottom; past bookings greyed |
| 6 | Two bookings at the same time on different courts: combine them? | ✅ kept as separate bookings (each has its own payment, receipt, change/ticket rights) but My bookings shows one card per day with each booking as a row |
| 7 | Receipt broken with large text | ✅ phones: title on top, label/value rows that wrap under the label, items as two-line rows; wide screens unchanged |

## Round 5 (2026-12-14): booking page compared with SPIN

| # | Feedback | Done |
|---|---|---|
| 1 | Rich menu "Book a court" opens the home page | ✅ link the tile to `https://liff.line.me/<LIFF ID>/book` (copy it from Admin → Integrations → LINE); opens the booking page already signed in |
| 2 | Booking page wastes space; the grid is far below the fold | ✅ no page title or numbered steps (kept for screen readers), one-line promotion, legend moved under the grid, past hours hidden today; grid starts ~380 px down on a normal phone (was ~800) |
| 3 | Day tiles not the same width ("Tomorrow" wider) | ✅ every tile 3.75rem: weekday, date, month ("Today" in place of the month) |

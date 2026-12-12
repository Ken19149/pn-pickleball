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

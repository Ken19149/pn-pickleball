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

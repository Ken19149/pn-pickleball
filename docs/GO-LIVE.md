# Go-live checklist (production)

Production (`main` → pnpickleballclub.com + api.pnpickleballclub.com) has run M2
(login only) since 2026-12-14. Go-live brings it up to what staging has. Staging stays
the test site. Steps marked **(Ken)** are done in a browser; the rest on the VM.

## Before

- [ ] Real-money test on staging passed (SETUP §3b) ✅ 2026-12-28
- [ ] Staging afterwards: "Payment test" promotion deleted, **test** Stripe key + test
      `whsec_…` back in Integrations (*Test connection* says TEST mode)
- [ ] Stripe **live** webhook URL changed to
      `https://api.pnpickleballclub.com/api/webhooks/stripe` (same 5 events) **(Ken)**
- [ ] Dad went through `docs/UAT.md` on staging and signed it off
- [ ] Dad agreed on prices, opening hours, the opening promotion (below) and the wording
      of Rules, Privacy and Terms (staging's Pages are only a draft to copy from)
- [ ] LINE Developers → production **LINE Login** channel status is **Published**
      (in "Developing" only listed testers can log in) **(Ken)**

## Deploy

1. Merge `staging` into `main` and push (Cloudflare builds the website; the build log
   says `Search engines: allowed`).
2. `./pnpb deploy prod` — backs up the database, runs the 7 new migrations, starts the
   new version; if it is not healthy within 2 minutes the old one comes back.
3. Check: `curl https://api.pnpickleballclub.com/health` shows the new version;
   `curl -sI https://pnpickleballclub.com/` has **no** `x-robots-tag`;
   `https://pnpickleballclub.com/robots.txt` and `/sitemap.xml` open;
   `curl -sI https://staging.pnpickleballclub.com/` **still** has `x-robots-tag: noindex`.

If anything goes wrong: `./pnpb rollback prod` (website: Cloudflare → Workers →
pn-pickleball → Deployments → roll back).

## Production admin (pnpickleballclub.com/admin) **(Ken)**

Production has its own database: nothing typed into staging's admin carries over.
The migrations add 3 courts, 07:00–22:00 every day, 350 THB (07–17) / 400 THB (17–22)
and an **opening promotion: 50 THB off every hour until 31 Jan 2027** — change or
delete it in Prices & promotions if Dad does not want it.

- [ ] **Integrations → Payments:** live Stripe key (`rk_live_…`) + live `whsec_…` →
      *Test connection* says `LIVE mode · … · PromptPay: active`
- [ ] **Integrations → LINE:** channel ID, secret, LIFF ID (production's), Messaging API
      token → *Test LINE messaging*
- [ ] **Integrations → Email:** Resend key + sender → test
- [ ] **Integrations → Backups:** R2 keys (bucket can be shared with staging: copies go
      under `prod/`) → *Test connection*; then Backups → *Back up now* shows "Copy in R2"
- [ ] **Courts & hours, Prices & promotions:** as agreed with Dad (holidays / closed days as date
      overrides)
- [ ] **Pages:** Rules, Privacy, Terms in th / en / zh (copy from staging, then edit)
- [ ] **Staff:** counter staff sign up on the live site, then Members → their page → role
      *operator* (or *office*); each sets up 2FA on first login
- [ ] **System status:** everything green (no "things to check")

## First real booking

- [ ] Book one hour on production through LINE (rich menu link below, or the LIFF URL),
      pay with a Thai bank app → "Confirmed", LINE message, receipt
- [ ] Staff area → Today: the booking is there; check it in
- [ ] Refund it from Bookings (or keep it as a real booking)

## Then

- [ ] **LINE rich menu** (LINE Official Account Manager → Rich menus) **(Ken)**:
      *Book a court* → `https://liff.line.me/<production LIFF ID>/book`,
      *Rules* → `https://pnpickleballclub.com/rules`. Activities, Merchandise, Map and
      Social media stay as they are.
- [ ] UptimeRobot (or similar) on `https://api.pnpickleballclub.com/health` and
      `https://pnpickleballclub.com/`, alerts by email (SETUP §5) **(Ken)**
- [ ] Google Search Console: add `pnpickleballclub.com`, submit `sitemap.xml`;
      Google Business Profile for the club with the website link **(Ken)**
- [ ] GitHub repo back to private if it was made public for the exam **(Ken)**

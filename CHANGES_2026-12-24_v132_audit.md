# v132: full audit (24 Dec 2026)

## Do this once
1. Supabase SQL editor, project `ynkztwyucjkkgtjkzuix` (Scholarly, not Paperly): run `0065_crossref_deposits.sql`, then `0066_audit_hardening.sql`. On 24 Dec 2026, 0065 was not applied there yet.
2. Set up the 5-minute scheduler (docs/AUTO_PUBLISH_SCHEDULER.md) if it is not running; Crossref results are read by it.
3. Supabase > Authentication: turn on leaked-password protection.

## Money
- A Razorpay retry that succeeded after a failed attempt in the same order (or a cancelled order that was paid after all) was captured but never recorded: the author paid and stayed unpaid. It is now recorded and the paper moves on. The sweep also checks failed and cancelled orders for three days.
- The sweep read the oldest 20 open orders first, so abandoned checkouts could hide a new payment for weeks. Newest first now.
- Two captured payments for one paper are reported to administrators.

## Crossref and Zenodo (permanent DOIs)
- Test, restricted and removed articles can no longer receive a real DOI (Zenodo production included).
- Articles registered in Crossref test mode were stuck there after switching to production. They now start again in production (needs 0066).
- A correction made while a deposit was on its way was lost; the DOI is now sent again. Title, author-name, added-author and corrected-version changes also update Crossref (before: only notices).
- Retracted articles are registered as "RETRACTED: ..." / "WITHDRAWN: ...".
- The 5-minute scheduler now sends deposits and reads results; before, only the daily cron did.
- "Unsuccessful" in Crossref's answer was read as success. Counts above 300 articles were wrong.
- docs/CROSSREF_SETUP.md told you to run the migration on Paperly's database. Corrected.

## Google Scholar and public pages
- Only the LAST author (and last keyword) of an article was in the page metadata. All are there now, in order, with their institutions.
- The licence was missing from the structured data. Article addresses, sitemap and robots.txt always use PUBLIC_SITE_URL.
- The article heading showed a literal "\u00b7". Explore threw away the server's list and flashed a skeleton on every load.
- PDFs over 4.5 MB: now streamed, because Vercel refuses larger buffered answers.
- Test articles are left out of Explore, the sitemap and Google.

## Security
- Giving a role by e-mail treated "_" as a wildcard, so another account could match. Now exact. Fee waivers for addresses containing "_" always failed; fixed.
- Security headers added in vercel.json (framing, HSTS, nosniff, referrer, permissions).
- Part of the ORCID secret was written to the logs. Removed.
- 0066 removes unneeded browser privileges on three tables and for future tables, and fixes the Supabase advisor's function warnings.

## Reliability
- If the uploader's certificate failed once at publication, nothing retried it and co-authors got none. Now it continues, and the daily sweep completes it.
- Zenodo "finish publication" only ever looked at the first few articles. Two tabs at first sign-in could break the new account.
- bun.lock pointed 170 packages at Lovable's private mirror; now the public npm registry, same checksums. package-lock.json is in sync again.

## Checked
Type-check clean (16 errors before), 535 unit tests, all SQL tests on a fresh Postgres 16 replay of every migration, Vercel build, 8 public pages at 390 and 1280 px without overflow or script errors.
Not checked: real Razorpay, Crossref, Zenodo or Gmail calls; signed-in screens; the deposit XML against Crossref's schema file (use Preview XML and Crossref's own check first).

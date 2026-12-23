# Crossref DOIs for Scholarly

Crossref approved Paperly as a member on 21 December 2026.

- Member name: `paperly`
- DOI prefix: `10.84199`
- Role (the username for deposits): the role named in Crossref's welcome mail
- Fees: Paperly is in Crossref's GEM programme, so membership and content registration are free. Extra services (for example Similarity Check) are paid.
- Crossref's advice (Nova, 21 Dec 2026): register Crossref DOIs for **all** content on the website, including articles that already have Zenodo DOIs.

## What the code does

| Step | Where |
| --- | --- |
| DOI naming: `VLN-2026-000017` → `10.84199/scholarly.2026.000017` (fixed forever, lowercase) | `src/lib/domain/crossref.ts` `doiForArticle` |
| Deposit XML, schema 5.4.0: journal, title, authors (+ verified ORCID, affiliation), abstract, online date, article number, CC licence, references, and for older articles an `isIdenticalTo` link to the Zenodo DOI | `buildDepositXml` |
| HTTPS POST to `https://doi.crossref.org/servlet/deposit` (`test.crossref.org` in test) | `src/lib/server/crossref.server.ts` |
| Reads the submission log (`/servlet/submissionDownload?type=result`) until Crossref says Success or Failure | `checkLog` |
| Table `crossref_deposits`, one row per article; DOI can never change | `drizzle/migrations/0065_crossref_deposits.sql` |
| New article: DOI fixed at publication; deposit sent right away; cron finishes it | `pipeline.server.ts` `publishPaper` |
| Existing articles: Admin → Journal → DOI → **Queue all published articles**, then **Send due deposits now** (or wait for the cron) | `crossref-admin.tsx` |
| Article page and PDF show the Crossref DOI once registered, with "Also archived on Zenodo: …" for older articles | `app.functions.ts`, `article-download.server.ts`, `doi-link.tsx` |
| Corrections and other notices re-send the same DOI with the new metadata | `scholarly.server.ts` `issueNotice` |

Nothing runs until the environment variables below are set. Credentials live only in Vercel environment variables, never in code or the database.

## Environment variables (Vercel → the Scholarly project → Settings → Environment Variables)

| Name | Value |
| --- | --- |
| `CROSSREF_ENVIRONMENT` | `production` (or `test` if Crossref sets up a test account for you) |
| `CROSSREF_USERNAME` | the role from the welcome mail |
| `CROSSREF_PASSWORD` | the password Ritesh sets from Crossref's "Your Crossref password" mail |
| `CROSSREF_DOI_PREFIX` | `10.84199` |
| `CROSSREF_DEPOSITOR_EMAIL` | the address that should get Crossref's deposit results |
| `CROSSREF_DEPOSITOR_NAME` | optional, default `Scholarly` |
| `CROSSREF_REGISTRANT` | optional, default `Scholarly` |
| `CROSSREF_DOI_SUFFIX_NAMESPACE` | optional, default `scholarly`. Must stay different from Paperly's `paperly`, and must not change after the first deposit. |
| `CROSSREF_JOURNAL_TITLE` | optional; default is the journal title in Admin → Identity |
| `CROSSREF_JOURNAL_ABBREV` | optional |
| `CROSSREF_JOURNAL_DOI` and `CROSSREF_JOURNAL_URL` | optional journal-level DOI, e.g. `10.84199/scholarly` and `https://www.scholarly-publications.com`. Crossref strongly recommends one when there is no ISSN. |

ISSNs are sent automatically once they are confirmed in Admin → Identity.

## Order of work

1. Apply `drizzle/migrations/0065_crossref_deposits.sql`, then `0066_audit_hardening.sql`, to the **Scholarly** Supabase database (project `ynkztwyucjkkgtjkzuix`), not to Paperly's.
2. Set the variables above and redeploy.
3. Admin → Journal → DOI → **Test login**.
4. Press **Preview XML** on one article and read it.
5. **Queue all published articles**, then **Send due deposits now** for a first small batch, and check the result mails from Crossref.
6. Decide whether new articles should still go to Zenodo (see below). To stop Zenodo for new articles, remove `ZENODO_ENVIRONMENT` and redeploy.

## Zenodo for new articles

While `ZENODO_ENVIRONMENT` is set, every new article still gets a Zenodo DOI first, then a Crossref DOI. That gives each new article two DOIs, which Crossref discourages. Turning Zenodo off makes Crossref the only DOI for new articles; the Zenodo archive copy is then no longer made.

## Sharing Crossref with Paperly

Scholarly uses Paperly's Crossref membership (member `paperly`, prefix `10.84199`) and the same role and password.

- DOIs cannot clash: Scholarly's are `10.84199/scholarly.…`, Paperly's are `10.84199/paperly.…`.
- One prefix may carry several journals, but only journals the member itself publishes. If Scholarly is run by another person or organisation, it needs its own Crossref membership.
- An article must have one DOI only. Never deposit the same article from both sites.
- The two journal titles are very close ("International Journal of Medical Innovation" and "Scholarly International Journal of Medical Innovation"). Tell Crossref support that the member publishes both, and keep each title spelled the same in every deposit (set `CROSSREF_JOURNAL_TITLE`).
- Articles with `doi_eligible` off, test articles, and restricted or removed articles are never deposited.
- Articles tried out with `CROSSREF_ENVIRONMENT=test` start again by themselves as production deposits after you switch to `production`.
- Results arrive within minutes only if the 5-minute scheduler is set up (docs/AUTO_PUBLISH_SCHEDULER.md); with the daily Vercel cron alone they are read once a day, or when you press **Send due deposits now**.

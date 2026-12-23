# DOI for every article, including published ones

## Cause
The DOI was a paid add-on. Articles without it were published with no DOI, so certificates and article pages had no DOI number or DOI QR.

## Change
- Every article now gets a DOI. The paid add-on is no longer offered.
- A backfill (production Zenodo only) registers DOIs for published articles, replaces their certificates (new certificate IDs; old ones show as replaced) and e-mails the uploader and every author with an address. Test papers are skipped.
- It runs from /api/public/publish/process (daily cron, or the 5-minute scheduler) and when an administrator opens Admin > Editorial > Review queue.
- A registration that fails permanently is not retried automatically: use Admin > DOI > Retry.

## Database
drizzle/migrations/0060_doi_for_published.sql (applied to project ynkztwyucjkkgtjkzuix on 2026-12-13).

## Deploy
Needs PUBLIC_SITE_URL, ZENODO_ENVIRONMENT=production, CRON_SECRET and the Gmail sender settings on the host.

## Fix: certificates were not e-mailed
Runs were cut off by the host before the e-mail step. Keep Admin > Editorial > Review queue open until the progress line disappears. Each request now does one job, and unfinished PDFs are completed on the next one.

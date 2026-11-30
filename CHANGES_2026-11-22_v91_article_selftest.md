# v91 - admin article self-test (Admin > Journal > Test tools)
One button runs a dummy article through the whole pipeline and reports every problem with what happened and what to do.

Stages (17): environment + migrations/columns/buckets/fee/AI/mail/DOI config; safety rules (bad file, missing consent, illegal status jump); dummy PDF (+ anonymized copy) scanned and read back; synthetic author; submission (DB rows, stored file hash, anonymized copy, notification); double-submit idempotency; paywall before screening; test payment; screening (file checks, AI or its fallback, machine recommendation); author refused when deciding own paper; peer review (reviewers invited, accept, open anonymized copy, submit; reviewer certificates) or administrator approval; editorial decision; publication/DOI (Zenodo sandbox is driven; production stops before minting a real DOI); certificates (one per author, Test flag, real PDF, hash matches); public pages (article, PDF, stamped download, verify, sitemap); notifications/audit/status chain/mail queue; cleanup (erase article + files + accounts unless "Keep").

Options: full peer review or administrator approval; keep the test article.
Output: live stage list, Issues list (what happened / what to do), Copy report, last 10 runs (audit_logs action article_selftest_run). No migration needed.

Safety: synthetic author and reviewers use @selftest.invalid; every step re-checks the paper is is_test, titled "[Test] ..." and owned by such an account (assertTestPaper). mail.server.ts deliver() never sends to .invalid addresses. Test payment is flagged is_test (adminRunTestPayment did not). Needs SYSTEM_ADMIN and ADMIN_TEST_TOOLS not off. Runs step by step from the browser so no request outlives the hosting limit.

Files: src/lib/domain/article-selftest.ts, article-selftest-pdf.ts (+ .test.ts), src/lib/server/article-selftest.server.ts, src/lib/article-selftest.functions.ts, src/components/article-selftest-admin.tsx, admin.tsx (tools tab), mail.server.ts (skip .invalid).
Checked: tsc clean; vitest 498 pass. NOT checked: a live run against Supabase (no credentials here), Android build. Expect to tune a few expectations on the first real run (the report names them).

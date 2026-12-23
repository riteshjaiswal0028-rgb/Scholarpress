# 2026-12-22 Crossref DOI registration

- Crossref deposits under Paperly's prefix 10.84199 (schema 5.4.0): one permanent DOI per article, `10.84199/scholarly.YYYY.NNNNNN`.
- Migration 0065 (`crossref_deposits`), admin panel under Journal → DOI, cron sweep, publication hook, article page and PDF show the Crossref DOI once registered with the Zenodo DOI as "Also archived on Zenodo".
- Older articles' Crossref records declare `isIdenticalTo` their Zenodo DOI. Articles with doi_eligible off are skipped.
- Off until the CROSSREF_* variables are set. See docs/CROSSREF_SETUP.md.

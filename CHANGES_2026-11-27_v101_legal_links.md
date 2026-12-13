# v101 — Privacy policy and Terms of use for the app
- New pages https://scholarly-publications.com/privacy and /terms (src/routes/privacy.tsx, terms.tsx; same text as /policies/privacy and /policies/terms; canonical links set). routeTree.gen.ts updated by hand to match; the router plugin will regenerate it identically on the next build.
- src/lib/legal.ts holds SITE_URL / PRIVACY_URL / TERMS_URL (use these exact URLs in Play Console and the Google sign-in consent screen).
- /privacy and /terms are allowed inside the Android app (native.ts APP_PATHS + test).
- Links added: site footer, mobile menu ("Legal"), sign-in/sign-up screen ("By continuing you agree..."), Profile page (shown in the app).
- Footer trust strip no longer shows the "Review: Peer reviewed journal" and "DOI: Registered" badges (TrustStrip `hide` prop; About page unchanged).

# v103 — Scholarly download
- Every "Download PDF" button (article page, Full text bar) now gives the Scholarly version: new front page + ID stamped on every page. File name: Scholarly-<year>-<number>-v<version>.pdf (no "VLN").
- New front page (STAMP_LAYOUT_VERSION 9): Scholarly seal/wordmark masthead, oxblood band + footer bar, left-aligned serif title, authors numbered 1, 2, 3 one per line, record details beside the QR code, abstract, keywords, certificates, SHA-256, ORCID, cite-as. No field is dropped (shrinks type instead).
- The public /article/<id>/pdf link is unchanged (original file; used by Google Scholar and the in-page viewer).

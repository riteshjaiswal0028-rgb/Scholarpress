# v94 - redesign: load/error/empty states on dues, submission, manuscript, founder
Continues the UI redesign (REDESIGN_HANDOFF.md). Presentation only; no data, payment or permission logic changed.

- dues.tsx: failed load is now an alert row with "Try again" (was: "Refresh to try again" text). "No dues" uses the shared EmptyState (check icon). Due and hold cards use rounded-lg, card background and the critical-soft tone for overdue/hold. Razorpay flow untouched.
- my-research.$id.tsx: error state now separates "could not be found" (404-style, no retry) from "could not be loaded" (alert + "Try again"); back link kept.
- manuscript.$paperId.tsx: "not available to your account" stays a plain alert; any other failure gets "Try again".
- founder.tsx: generic load failure gets "Try again" (dues-pending and forbidden messages unchanged, no retry); the dues-hold block uses rounded-lg + critical-soft.
- components/empty-state.tsx: rounded-2xl -> rounded-lg (flatten rule), applies to certificates, reviews and dues.
- dashboard.tsx: skeleton tiles rounded-2xl -> rounded-lg, new-author prompt rounded-xl -> rounded-lg (leftovers noted in v75).

Checked: npm install (lockfile in the zip is out of sync with package.json: `npm ci` fails; shipped lockfile left unchanged, run `npm install` once), tsc clean, vitest 498 pass, vite build passes. NOT checked: nothing opened in a browser, no 390px pass, no Android build.
Next: view /dues, /my-research/:id, /manuscript/:id, /founder at 390px and 1280px (light and dark), block each request once to see the retry state; then reviews.tsx and admin.tsx card lists; then fix package-lock.json.

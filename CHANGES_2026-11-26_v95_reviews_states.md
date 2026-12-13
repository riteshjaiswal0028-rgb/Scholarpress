# v95 - redesign: reviews screen states and flatten
Continues REDESIGN_HANDOFF.md. Presentation only; invitation, claim, COI, recommendation and submit logic untouched.

- reviews.tsx: if the invitations or open-papers request fails, an alert row with "Try again" shows (before: nothing). The manuscript request inside an open review also gets an alert + "Try again" (before: silently blank).
- Skeleton cards rounded-xl -> rounded-lg, skeleton button rounded-full -> rounded-md. Gold rule beside group headings (pm-gold-rule) replaced by a neutral border rule. Status text on each row is now mono uppercase muted (was bold sans). Unused `select` constant removed.

Checked: brace/paren/bracket balance; `Button` supports `loading`. NOT run: tsc, vitest, vite build (no node_modules, no network in this sandbox; npm install hangs). NOT viewed in a browser.
Next: run `npm install && npm run build && npm run typecheck`; 390px/1280px pass of /reviews with each request blocked once; then admin.tsx card lists; then regenerate package-lock.json (npm ci fails).

## Database (Supabase project ynkztwyucjkkgtjkzuix), 2026-11-26
- Migrations: all of 0000-0055 already applied; the zip has nothing newer, so nothing to apply. (Journal shows 0050-0055 twice, once combined and once split; harmless.)
- Admin: `aradhyachavan.n@gmail.com` (signed in today, was `researcher`) granted `admin`. `riteshjaiswal0028@gmail.com` is already `super_admin`. A DB trigger allows at most two administrators, so both slots are now used.
- Still open: DB column is still `scholarpress_id` (code uses the same name, so it works).

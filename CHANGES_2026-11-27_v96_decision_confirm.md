# v96 - redesign: confirm before an editorial decision
- admin.tsx `Review`: Approve, Minor revision, Major revision and Disapprove now open a confirm dialog (AlertDialog) first. It says the author will see the decision and shows the reason (first 160 chars) or "No reason is written". Confirming runs the same `decide()` as before; nothing else in the decision flow changed.
- Reviewed the admin lists (queue, payments): already ruled rows with a stacked phone layout, so no restyle was needed.
Checked: bracket balance, AlertDialog exports exist. NOT run: tsc, vitest, build, browser (no node_modules/network here).
Next: npm install && build && typecheck; view /admin at 390px (confirm dialog, queue rows); then notification-centre scope decision, certificate PDF samples, accessibility sweep, package-lock fix.

## Bottom navigation removed
- Deleted `components/mobile-nav.tsx`, its `<MobileNav />` in `__root.tsx`, its CSS (`.pm-mobile-nav`, `nav-pill-in`) and the bottom padding reserved for it on `<main>`.
- Destinations stay reachable from the header menu: added a "Notifications" account link; in the Android app the menu now also shows My research and Notifications (was Admin, Payments, Dues, Profile only). Unread-count badge from the old tab bar is gone.
- Not built or viewed (no node_modules/network here).

## Heavier fonts (src/styles.css only)
- Tailwind weight scale raised in @theme: font-normal 400->450, font-medium 500->560, font-semibold 600->700, font-bold 700->800. Applies to every existing utility (Inter/Source Serif are variable fonts, so no new font files).
- Body text 450. Headings (h1-h4, .pm-display, wordmark, step numbers, article/reader headings, table headers) 600/500 -> 700 (reader h4 800). Mono eyebrows 400 -> 500; nav links and kickers -> 600.
- Secondary (muted) text darker: light #5f5b52 -> #4a463e, dark #a8a296 -> #c2bcaf.
- No font-light/thin classes existed. Not built or viewed. To tone it down, change the four --font-weight-* values in @theme (one place).

## Broader headings
- Headings (h1-h4, .pm-display, wordmark, reader/fulltext headings) now weight 800 with Source Serif's optical size fixed at 20 (the variable font's sturdier, wider cut, instead of the narrow high-contrast display cut it picked at large sizes) and letter-spacing 0 or slightly positive (was -0.01 to -0.025em). `tracking-tight` utilities replaced by `tracking-normal`.
- Source Serif has no width axis, so this is as broad as the current font gets. A truly wide face would need a new font file (e.g. a wide sans for headings); say if you want that. Not built or viewed.

## Journal-name text bigger and bolder
- Header tagline (under "Scholarly"): 11/12.5px bold uppercase, darker colour (was 10.5/11.5px medium, grey). Footer copyright line and maintenance-screen journal name: bold and larger. Wording unchanged. On phones the header line still truncates with an ellipsis; the full "· International Journal of Medical Innovation" part shows from lg screens up. Not built or viewed.

## Journal name only on the home page
- Header tagline removed on every page (header is now seal + "Scholarly"). The full name shows only on the home page, as the line above the main heading: bold capitals, 13px on phones / 15px larger, in the primary colour (was the small `rule-label`). Typed with plain Latin letters (the text you sent had Greek lookalike M, o and N). Footer, maintenance screen and the seal's alt text still carry the name. Not built or viewed.

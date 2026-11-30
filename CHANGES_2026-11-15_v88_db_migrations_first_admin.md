# v88 - database migrations 0050-0055 applied, first admin set

- Supabase project `ynkztwyucjkkgtjkzuix`: migrations 0050-0055 applied (0050 stuck-paper repair + papers_queue_idx, 0051 founder_shared_payments, 0052 founder_dues_holds, 0053 payment_deferrals, 0054 payments.recorded_by/recorded_note, 0055 profiles.phone/phone_country). Applied as two Supabase migrations (0050; 0051_to_0055).
- First administrator: the only signed-in account (Google) got a profile row and `claim_bootstrap_admin()` granted it `super_admin`.
- Note: `supabase/config.toml` still has project_id `odrskjcvrjzcscqgjber`, which differs from the connected project above. Not changed.

# v89 - submission screen redesign (presentation only)
- Files: src/routes/_authenticated/submit.tsx, src/components/ui/checkbox.tsx. No logic, validation, queries or copy of errors changed; only existing colour tokens.
- Progress: segmented rail (done / current gold / upcoming) replaces numbered circles; each step has a title and one-line intro.
- Fields: filled tiles with the label inside and a bottom accent line (primary on focus, red on error); one dropdown arrow.
- Checkboxes and confirmations: tappable cards that tint when ticked. Authors: cards with an initial and a "Corresponding" badge. Upload: page-with-folded-corner drop area.
- Desktop: live "Your record so far" panel beside the form (title, authors, file, four done/not-done checks).
- Final step: cover-sheet summary with an Edit link per row that jumps to that step.
- Checkbox fix: the global 44px button rule stretched checkboxes into slivers; the shared Checkbox now opts out (tap area is the whole card).
- Checked: tsc clean; walked all five steps at 390px and 1280px, light and dark, in a stubbed browser harness (not in the zip), no console errors. Not checked: real upload, payment redirect, Android build.

# v90 - submission flow rebuilt as a sections hub (replaces the v89 stepper)
Research behind it: Elsevier's new Editorial Manager submission (extract metadata from the file; ~88 -> ~30 min), GOV.UK/NHS/Scottish Government "one thing per page" + "check your answers" patterns, PeerJ usability guidelines for manuscript systems (status visibility, user control), author-survey findings (autosave, immediate error feedback).
- src/routes/_authenticated/submit.tsx: five fixed steps -> seven sections the author can fill in any order: Manuscript file; Title and abstract; Keywords and references; Type, field and licence; Authors; Rights and permissions; AI use and screening. Hub rows show done/not done and a preview of what was entered. Desktop: section list stays beside the form. Phone: hub screen, then one focused screen per section.
- "Save and continue" validates only that section, then jumps to the next unfinished one; when all seven are complete it opens "Check your answers" (one Change link per row), then "Upload and continue to payment".
- Messages after a failed save update live as the author fixes things (focus is not moved while typing).
- Draft autosave on this device (localStorage key scholarly:submit-draft:v1): title, abstract, keywords, references, type, field, licence, copyright holder, authors, AI tools, publication history. NOT saved: the file(s), rights confirmations, AI-screening consent. Cleared on successful submit or with "Clear saved draft". Note: anyone using the same browser profile can see a saved draft.
- Unchanged: all validation rules, the upload/stage logic, the submit payload, the idempotency key, the suggest-from-file feature (still founder/admin only) and the payment hand-off.
- Checked: tsc clean; in a stubbed browser harness (not in the zip) walked hub -> every section -> review at 320, 390 and 1280px, with errors, live clearing, draft restore after reload, no console errors, no horizontal overflow. Not checked: real upload/payment, Android build.

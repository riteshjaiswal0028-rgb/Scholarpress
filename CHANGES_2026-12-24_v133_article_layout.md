# v133: article layout, title extraction, type and alignment

No database migration and no new environment variable. Deploy as usual.

## Title extraction (new)
- When an author chooses a PDF or Word file on the submit form, the title is read from its first page and fills the Title field.
- It runs on the author's own device: no AI, no cost, nothing sent anywhere. It works for every author, not only admins.
- It never replaces a title the author typed. The title in the file is shown beside a "Use this title" button instead.
- It skips institutions, journal names, author lists and labels such as "Original Article". If nothing looks like a title it says so. Scanned PDFs have no text to read.
- Code: `src/lib/domain/title-extract.ts`.

## Uploaded articles
- The manuscript's own title block (institution, title, authors) is no longer repeated under the page's title. Its abstract and keywords are left out only when they match the recorded ones; if they differ they stay (`src/lib/domain/article-front.ts`). The original file is untouched.
- Word "List Bullet" and "List Number" styles, and PDF bullets that showed as empty boxes, are real lists.
- PDF tables: words cut by narrow columns are joined, and a row cut by a page break stays one row. "broad-spectrum" split at a line end keeps its hyphen.
- Wide tables become one card per row when there is no room. Nothing scrolls sideways.
- Contents list: in reading order with subsections indented; beside the text on wide screens with the current section marked, folded into one line on phones.
- One set of buttons at the top (Download PDF is now there for Word articles too) and one download at the end.
- Fixed: readers who had never chosen a text size were given the smallest one.

## Type
- Same typefaces. Source Serif 4 is now drawn for the size it is shown at, with one weight scale; small labels are Inter; Geist Mono is kept for codes.
- The reader's rules were spread over four overlapping blocks in `src/styles.css`; they are one block now.

## Alignment
- Filter chips wrap (Explore, My Research). Article tabs fit a 320 px screen.
- Status labels sit above or below titles on phones (My Research, Reviews, Admin), so words no longer break in the middle.
- Buttons share one shape; file inputs, certificate QR caption, page titles, double rules and the submission progress labels are aligned.

## Database (24 December 2026)
- 0065 and 0066 were applied to the live Scholarly database (`ynkztwyucjkkgtjkzuix`). It now has everything up to 0066.
- `0059_admin_add_author.sql` used the wrong setting name (`paperly.via_correction`), so on a new database an administrator could not add an author to a published paper. The live database already had the right one; the file now matches it. Do not run it again.

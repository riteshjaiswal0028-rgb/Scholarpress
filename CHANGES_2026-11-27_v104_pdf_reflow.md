# v104 — Downloaded PDF set like the article page (spacing, tables, figures)
Problem: for a PDF manuscript the Scholarly download copied the author's own pages (stretched word gaps, clipped labels stayed), and the reading view lost figures, split tables, mangled the contents list and glued words ("TuePlain", "approximate% of").

- Extraction (src/lib/domain/pdf-structure.ts): explicit space items no longer count as ink (fixes glued words); tables found from their caption, followed across page breaks, columns from the header row, rows from vertical gaps; wrapped heading and numbered references kept whole; dot-leader contents list, author cover sheet and false two-column detection on tables removed; abstract labels start paragraphs. New structurePdfBlocks, pdfBlocksToDocx; structurePdf now emits figures and <th> headers.
- Pictures (new src/lib/domain/pdf-images.ts + src/lib/server/pdf-extract.server.ts): raster figures read from each page with their place, PNG-encoded (max side 1600 px, 5 MB per document), put beside their caption. Vector-drawn charts keep the "view original PDF" box.
- Download (article-download.server.ts, article-stamp.ts): a PDF manuscript is set again with the same typesetter as Word files (captions, tables with header shading, figures kept with captions). Falls back to copying the author's pages when text <80 words, a figure/table caption has nothing found beside it, >150 pages, or any error. STAMP_LAYOUT_VERSION 10 (cached downloads regenerate).
- article-normalize.ts: "(approximate % of" no longer loses the space before %.
- Tests added: pdf-structure.test.ts (3), pdf-images.test.ts (2).

Checked: extraction run on the sample article PDF with real pdf.js: 9/9 tables, 7/7 figures, 0 orphan captions, references one per entry; typeset to 17 pages and viewed (with stand-in fonts). Existing + new PDF tests pass under a stand-in runner.
NOT checked: vitest/tsc/vite build (no node_modules or network here), the real Lora/DejaVu fonts, unpdf's pdf.js build on the server (image data format), Android build.
Known: figure text clipped inside the author's own picture (e.g. pyramid top label) is part of the image and stays.

Follow-up (same v104): table cells get 7 pt padding and every column is at least as wide as its longest word (no mid-word breaks like "Hyperandrogenis/m"); a little more space after the "Table 2." / "Figure 1." label.

Follow-up 2 (v104): body text in the typeset PDF now has letter spacing (1.4% of size) and 18% wider word gaps, drawn word by word (an embedded font ignores PDF word-spacing); wrap measuring uses the same widths. Justify allowed up to 2.3x the normal gap.

Follow-up 3 (v104): letter spacing raised to 4% of the font size and word gaps to 1.4x in the typeset PDF (constants TRACK, WORD_GAP in article-stamp.ts); reading view paragraphs get letter-spacing 0.016em and word-spacing 0.1em (styles.css, .reader p).

Follow-up 4 (v104): spacing raised again: PDF TRACK 0.08, WORD_GAP 1.7; reading view word-spacing 0.2em, letter-spacing 0.04em.

Follow-up 5 (v104, spacing reset): the earlier raises (8% letter spacing, 1.7x word gaps) made body text airy but left tables, captions, headings and keywords drawn with no spacing, so those looked cramped beside it. Now every line of the typeset PDF goes through one routine (`put` / `drawLine`) with the same quiet rhythm: TRACK 0.012, WORD_GAP 1.12. Paragraphs are broken with `wrapEven` (whole-paragraph line breaking, cubic cost on gap stretch, gaps may tighten 8% / stretch to 2x) so justified lines have even gaps and no stray one-word lines. Body 10.5 pt on a 17.5 pt line, 9 pt between paragraphs, side margins 78 pt, table cell padding 8 pt on a 1.55 line, caption label gap wider. STAMP_LAYOUT_VERSION 11 (cached downloads regenerate). Reading view (styles.css .reader p/li): word-spacing 0.04em, letter-spacing 0.008em, text-wrap: pretty.
Checked: rendered a test page with the real pdf-lib and Lora fonts and viewed it. NOT checked: vitest/tsc over the whole repo, Android build.

Follow-up 6 (v105, one signature style for PDF and website): the website reader already had the Scholarly signature (gold rule on section headings, gold-edged captions, tinted keyword panel, shaded table header); the typeset PDF now matches it. Section headings get a hairline with a short gold segment (none at the top of a page or under another heading); figure/table captions sit beside a gold bar; Keywords is a tinted panel with a gold edge; table headers are tinted with a gold rule under them, soft cell borders and alternate-row tint. Reader table header rule is now gold (styles.css). STAMP_LAYOUT_VERSION 12. Known difference: the PDF text is justified, the reader stays left-aligned because Android WebView has no hyphenation (v100). Fonts differ by medium (Lora in the PDF, Source Serif 4 on screen).

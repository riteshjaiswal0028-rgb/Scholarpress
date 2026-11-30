# v100 — PDF reading view alignment, paragraph spacing, button sizing

## Reading view (text extracted from PDFs)
- `src/lib/domain/pdf-structure.ts`: two-column pages are detected (empty vertical gutter) and read left column then right column, instead of interleaving words from both columns into one garbled line. Indents and "short last line" paragraph breaks are judged per column. Ligature glyphs (ﬁ ﬂ ﬀ …) become plain letters, zero-width characters are removed.
- `src/styles.css`: `.reader p { margin: 0 }` was removing every gap between paragraphs; `.reader p + p` now restores a proper paragraph gap. Text is left-aligned (not justified/auto-hyphenated, which Android WebView renders with wide word gaps). `overflow-wrap: anywhere` replaced with `break-word` so words are no longer split mid-word.

## Buttons
- `src/styles.css`: removed the global `button { min-height: 2.75rem }` that overrode every `h-9`/`size="sm"` button and made small buttons oversized.
- `Button`: `max-w-full`, tighter horizontal padding on phones for lg/xl, icon buttons never shrink.
- Submit page: h-14 / py-6 / size-5 oversized buttons brought to the standard sizes; article page "Download PDF" link min-h-12 → min-h-11.

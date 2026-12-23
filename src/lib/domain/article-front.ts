import { plainText, splitBlocks } from "./article-normalize";

/**
 * Trims what the article page already shows from the start of the reading view: the manuscript's own title block (institution, title, authors,
 * affiliations) and an abstract and keywords that match the recorded ones. Anything that differs from the record is kept, so no text is lost,
 * and the original file and its PDF are untouched. Works on the output of normalizeArticleHtml().
 */
const key = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
const tagOf = (b: string) => /^<([a-z0-9]+)/i.exec(b)?.[1]?.toLowerCase() ?? "";
const isHeading = (b: string) => /^h[3-6]$/.test(tagOf(b));
const bare = (t: string) => t.replace(/^\s*(?:\d{1,2}\.?|[IVX]{1,4}\.)\s+/, "").replace(/\s*[:.]\s*$/, "").trim();
const ABSTRACT_RE = /^(?:structured\s+)?(?:abstract|summary)$/i;
const KEYWORDS_RE = /^key\s?words?$/i;
const START_RE = /^(?:(?:structured\s+)?abstract|summary|introduction|background(?: and .{3,40})?|key\s?words?|methods?|materials? and methods?|literature review)$/i;
const PART_RE = /^(?:background|introduction|objectives?|aims?|purpose|design|setting|participants|interventions?|(?:materials? and )?methods?|methodology|findings|results|discussion|conclusions?|significance|implications|limitations|context|importance)$/i;

export interface FrontRecord { title: string; authors: string[]; abstract: string; keywords: string[] }

export function trimFrontMatter(html: string, rec: FrontRecord): string {
  let blocks = splitBlocks(html);
  const title = key(rec.title); const abs = key(rec.abstract); const names = rec.authors.map(key).filter((n) => n.length >= 5);

  // 1. The title block: short lines above the first real section, dropped only when one of them is this record's title or an author.
  const inAbstractLead = (b: string) => /^<p[^>]*><strong\b[^>]*>\s*(?:abstract|summary)\b/i.test(b) || /^(?:abstract|summary)\s*[:.–—-]\s*\S/i.test(plainText(b));
  const start = blocks.slice(0, 40).findIndex((b) => (isHeading(b) && START_RE.test(bare(plainText(b)))) || /ft-kw/.test(b.slice(0, 30)) || inAbstractLead(b));
  if (start > 0) {
    const front = blocks.slice(0, start);
    const texts = front.map((b) => key(plainText(b))).filter(Boolean);
    const known = texts.some((t) => (title.length >= 8 && (t.includes(title) || (t.length >= 12 && title.includes(t)))) || names.some((n) => t.includes(n)));
    const plainLines = front.every((b) => (isHeading(b) || tagOf(b) === "p") && plainText(b).split(" ").length <= 70);
    if (known && plainLines && texts.join("").length <= 2400) blocks = blocks.slice(start);
  } else if (start < 0) {
    // No section to anchor on: only lines that are the title or the author list themselves go.
    while (blocks.length > 1) {
      const t = key(plainText(blocks[0]!));
      const isTitle = title.length >= 8 && (t === title || (t.length >= 12 && title.includes(t)));
      if (isTitle || (names.length > 0 && names.every((n) => t.includes(n)) && t.length <= names.join("").length * 1.6 + 20)) blocks = blocks.slice(1); else break;
    }
  }

  // 2. The abstract, when every line of it is in the recorded abstract; then the keywords, when they are the recorded ones.
  const matches = (t: string) => { const k = key(t); if (!k) return true; if (abs.includes(k)) return true; const m = /^([A-Za-z ]{3,40}?)\s*[:.–—]\s*(.+)$/s.exec(t); return !!m && PART_RE.test(m[1]!.trim()) && abs.includes(key(m[2]!)); };
  if (blocks[0] && abs.length >= 40) {
    let i = 0; let hit = 0; let ok = false;
    const headed = isHeading(blocks[0]) && ABSTRACT_RE.test(bare(plainText(blocks[0])));
    if (headed || inAbstractLead(blocks[0])) {
      if (headed) i = 1;
      for (; i < blocks.length; i++) {
        const b = blocks[i]!; const t = plainText(b);
        if (/ft-kw/.test(b.slice(0, 30)) || (isHeading(b) && KEYWORDS_RE.test(bare(t)))) { ok = true; break; }
        if (isHeading(b)) {
          // "Methods" inside the abstract and "Methods" of the paper look alike: it belongs to the abstract only when the text under it does.
          const next = blocks[i + 1];
          if (PART_RE.test(bare(t)) && next && tagOf(next) === "p" && plainText(next).length > 20 && matches(plainText(next))) continue;
          ok = true; break;
        }
        if (tagOf(b) !== "p" || !matches(i === 0 ? t.replace(/^(?:abstract|summary)\s*[:.–—-]?\s*/i, "") : t)) break;
        hit += key(t).length;
      }
      if (ok && hit >= abs.length * 0.5) blocks = blocks.slice(i);
    }
  }
  const kws = rec.keywords.map(key).filter(Boolean);
  if (blocks[0] && kws.length) {
    const headed = isHeading(blocks[0]) && KEYWORDS_RE.test(bare(plainText(blocks[0])));
    const line = headed ? blocks[1] : /ft-kw/.test(blocks[0].slice(0, 30)) ? blocks[0] : undefined;
    if (line && !isHeading(line)) { const t = key(plainText(line)); if (kws.filter((k) => t.includes(k)).length >= Math.ceil(kws.length * 0.7)) blocks = blocks.slice(headed ? 2 : 1); }
  }
  return relevel(blocks).join("");
}

/** Headings on one unbroken scale from h3 again, since the title that sat above the sections may be gone. */
function relevel(blocks: string[]): string[] {
  const levels = [...new Set(blocks.filter(isHeading).map((b) => Number(tagOf(b)[1])))].sort();
  const to = new Map(levels.map((l, i) => [l, Math.min(3 + i, 6)]));
  return blocks.map((b) => { if (!isHeading(b)) return b; const l = Number(tagOf(b)[1]); const n = to.get(l) ?? l; return n === l ? b : b.replace(/^<h[3-6]/, `<h${n}`).replace(/<\/h[3-6]>$/, `</h${n}>`); });
}

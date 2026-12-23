import { looksLikeSection, KEYWORDS_INLINE_RE } from "./journal";
import { normalizeArticleHtml, CAPTION_RE } from "./article-normalize";
import type { DocxBlock } from "./docx-html";

/**
 * PDF text to organised reading HTML for the public article page.
 * Works from the positioned text items a PDF reader reports (text, x, y, font size), so it needs no DOM and no model:
 * lines are rebuilt from the items, running headers, footers and page numbers are dropped, hyphenated line ends are repaired,
 * and the lines are grouped into headings, paragraphs and lists by their size and spacing.
 * Output is escaped text in the same small tag set the Word converter uses (h3 to h6, p, ul, ol), styled by the same `.fulltext` rules.
 * Tables are rebuilt from the positions of their cells (a captioned table is followed down the page and across a page break), and the raster pictures
 * of a page are put where they sit among the lines, with their captions. A chart drawn with vector lines is not a picture, so its caption keeps a
 * "view it in the original PDF" box. The page keeps the original pages one tab away.
 */

export interface PdfTextItem { str: string; x: number; y: number; w: number; size: number }
/** A raster picture on the page: lower-left corner and size in PDF points, plus the PNG file. */
export interface PdfPageImage { x: number; y: number; w: number; h: number; png: Uint8Array }
export interface PdfPageText { width: number; height: number; items: PdfTextItem[]; images?: PdfPageImage[] }
export interface PdfStructured { html: string; words: number; headings: number }
export type PdfBlock =
  | { kind: "h"; level: number; text: string }
  | { kind: "p"; text: string; ref?: boolean; page?: number }
  | { kind: "table"; rows: string[][]; header: boolean }
  | { kind: "li"; ordered: boolean; text: string }
  | { kind: "kw"; text: string }
  | { kind: "fig"; page: number; png: Uint8Array };
export interface PdfBlocks { blocks: PdfBlock[]; words: number; headings: number; /** Captions of figures or tables for which no picture or table was found next to them. */ orphanCaptions: number }

interface Cell { text: string; x: number; x1: number }
/** One piece of text on a line; `sp` is true when the PDF put an explicit space before it. */
interface LItem { str: string; x: number; x1: number; size: number; sp: boolean }
interface Line { items: LItem[]; cells: Cell[]; text: string; x: number; x1: number; y: number; size: number; page: number; top: boolean; bottom: boolean; col: 0 | 1 | 2; cx: number; cw: number }
type Block = PdfBlock;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const LIGATURES: Record<string, string> = { "\uFB00": "ff", "\uFB01": "fi", "\uFB02": "fl", "\uFB03": "ffi", "\uFB04": "ffl", "\uFB05": "st", "\uFB06": "st" };
/** Word's Symbol and Wingdings fonts come out of a PDF as private-use characters, which show as empty boxes: the common ones become the real character. */
const SYMBOLS: Record<number, string> = { 0xb7: "•", 0xa7: "•", 0xa8: "•", 0x76: "•", 0xd8: "•", 0xfc: "•", 0xb1: "±", 0xa3: "≤", 0xb3: "≥", 0xb4: "×", 0xb0: "°", 0xb9: "≠", 0xbb: "≈", 0xae: "→", 0x61: "α", 0x62: "β", 0x67: "γ", 0x64: "δ", 0x6d: "μ", 0x70: "π", 0x73: "σ", 0x63: "χ", 0x44: "Δ", 0x2d: "−" };
const unligature = (s: string) => s.replace(/[\uFB00-\uFB06]/g, (c) => LIGATURES[c] ?? c).replace(/[\uF020-\uF0FF]/g, (c) => SYMBOLS[c.charCodeAt(0) - 0xf000] ?? c);
const median = (a: number[]) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]!; };
export const MAX_PDF_HTML_CHARS = 2_500_000;

const BULLET_RE = /^[•▪◦●■‣·⁃∙*-]\s+(?=\S)/;
const ORDERED_RE = /^(?:\(?\d{1,2}[.)]|\(?[a-z][.)])\s+(?=\S)/;
const NUMBERED_HEADING_RE = /^(\d{1,2}(?:\.\d{1,2}){0,2})\.?\s+(?=[A-Z])/;
const REF_START_RE = /^(?:\[\d{1,3}\]|\d{1,3}\.)\s+\S/;
const PAGE_NUMBER_RE = /^(?:page\s+)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;
const TERMINAL_RE = /[.!?:;)\]"”]$/;

/** The x position of an empty vertical band in the middle of a page with text on both sides: a two-column layout. Null for a single column. */
function findGutter(items: PdfTextItem[], width: number): number | null {
  const body = items.filter((i) => i.str.trim() && i.w > 0);
  if (body.length < 40 || width <= 0) return null;
  const lo = Math.floor(width * 0.3); const hi = Math.ceil(width * 0.7);
  const cover = new Array<number>(hi - lo + 1).fill(0);
  for (const i of body) { const a = Math.max(lo, Math.floor(i.x)); const b = Math.min(hi, Math.ceil(i.x + i.w)); for (let x = a; x <= b; x++) cover[x - lo]!++; }
  const limit = Math.max(1, Math.floor(body.length * 0.05));
  let best: [number, number] | null = null; let start = -1;
  for (let k = 0; k <= cover.length; k++) {
    const empty = k < cover.length && cover[k]! <= limit;
    if (empty && start < 0) start = k;
    if (!empty && start >= 0) { if (k - start >= 10 && (!best || k - start > best[1] - best[0])) best = [start, k]; start = -1; }
  }
  if (!best) return null;
  const g = lo + (best[0] + best[1]) / 2;
  const left = body.filter((i) => i.x + i.w / 2 < g).length; const right = body.filter((i) => i.x + i.w / 2 >= g).length;
  if (!(left >= body.length * 0.25 && right >= body.length * 0.25)) return null;
  // The columns of a table also leave an empty band, but their rows are made of separate cells; a column of prose is unbroken text.
  const byRow = new Map<number, PdfTextItem[]>();
  for (const i of body) { const k = Math.round(i.y / 2); (byRow.get(k) ?? byRow.set(k, []).get(k)!).push(i); }
  let rowsSeen = 0; let cellRows = 0;
  for (const r of byRow.values()) {
    for (const side of [r.filter((i) => i.x + i.w / 2 < g), r.filter((i) => i.x + i.w / 2 >= g)]) {
      if (side.length < 2) continue;
      side.sort((a, b) => a.x - b.x); rowsSeen++;
      if (side.some((it, k) => k > 0 && it.x - (side[k - 1]!.x + side[k - 1]!.w) > it.size * 1.2)) cellRows++;
    }
  }
  return rowsSeen > 0 && cellRows / rowsSeen > 0.25 ? null : g;
}

/** Rebuild reading lines from a page's positioned items: same baseline means same line; a gap means a space. */
function pageLines(p: PdfPageText, page: number): Line[] {
  const items = p.items.filter((i) => i.str.length > 0 && Number.isFinite(i.x) && Number.isFinite(i.y));
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfTextItem[][] = [];
  for (const it of items) {
    const row = rows[rows.length - 1];
    const ref = row?.[0];
    if (row && ref && Math.abs(ref.y - it.y) <= Math.max(2, Math.min(ref.size, it.size || ref.size) * 0.45)) row.push(it);
    else rows.push([it]);
  }
  const gutter = findGutter(items, p.width);
  const out: Line[] = [];
  let colL: Line[] = []; let colR: Line[] = [];
  const flushCols = () => { out.push(...colL, ...colR); colL = []; colR = []; };
  const build = (row: PdfTextItem[], col: 0 | 1 | 2): Line | null => {
    row.sort((a, b) => a.x - b.x);
    let text = ""; let end = Number.NaN; let size = 0; let chars = 0; let space = false;
    let firstX = Number.NaN;
    const cells: Cell[] = [];
    const litems: LItem[] = [];
    for (const it of row) {
      // A PDF often reports a space as an item of its own with a width. It marks a word gap, but it must not count as ink, or two columns
      // separated by one would measure as touching and their words would run together.
      if (!it.str.trim()) { space = text !== ""; continue; }
      if (Number.isNaN(firstX)) firstX = it.x;
      litems.push({ str: it.str.trim(), x: it.x, x1: it.x + it.w, size: it.size, sp: space });
      const gap = Number.isNaN(end) ? 0 : it.x - end;
      const last = cells[cells.length - 1];
      const wordGap = (gap > it.size * 0.18 || space) && !text.endsWith(" ") && !it.str.startsWith(" ");
      if (!last || gap > Math.max(it.size * 1.6, 9)) cells.push({ text: it.str.trim(), x: it.x, x1: it.x + it.w });
      else { last.text += (wordGap && !last.text.endsWith(" ") ? " " : "") + it.str.trim(); last.x1 = it.x + it.w; }
      if (text && wordGap) text += " ";
      text += it.str; end = it.x + it.w; size += it.size * it.str.length; chars += it.str.length; space = false;
    }
    const t = unligature(text).replace(/[\u0000-\u0008\u000B-\u001F­\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim().replace(/^[\uE000-\uF8FF]\s*(?=\S)/, "• ").replace(/^([•▪◦●■‣])(?=\p{L})/u, "$1 ");
    if (!t) return null;
    const y = row[0]!.y;
    return { items: litems, cells: cells.filter((c) => c.text).map((c) => ({ ...c, text: unligature(c.text) })), text: t, x: firstX, x1: end, y, size: chars ? size / chars : 0, page, top: y > p.height * 0.92, bottom: y < p.height * 0.08, col, cx: 0, cw: 0 };
  };
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const crosses = gutter !== null && row.some((it) => it.x < gutter - 1 && it.x + it.w > gutter + 1);
    if (gutter === null || crosses) {
      // A line across the whole page (title, abstract, wide table) ends the columns above it.
      const ln = build(row, 2);
      if (ln) { if (gutter !== null) flushCols(); out.push(ln); }
      continue;
    }
    const l = row.filter((it) => it.x + it.w / 2 < gutter); const r = row.filter((it) => it.x + it.w / 2 >= gutter);
    const a = l.length ? build(l, 0) : null; const b = r.length ? build(r, 1) : null;
    if (a) colL.push(a);
    if (b) colR.push(b);
  }
  if (gutter !== null) flushCols();
  return out;
}

/** The reading lines of one page, for callers that only need the text with its size and place (finding the title). */
export const structurePdfLines = (page: PdfPageText): Array<{ text: string; x: number; x1: number; y: number; size: number }> => pageLines(page, 1).map(({ text, x, x1, y, size }) => ({ text, x, x1, y, size }));

/** Lines that repeat across pages in the top or bottom margin (journal name, author running head, page numbers). */
function dropRunning(pages: Line[][]): Line[][] {
  const seen = new Map<string, Set<number>>();
  for (const lines of pages) for (const l of lines) if (l.top || l.bottom) {
    const k = norm(l.text.replace(/\d+/g, "#"));
    if (k) { if (!seen.has(k)) seen.set(k, new Set()); seen.get(k)!.add(l.page); }
  }
  const need = Math.max(2, Math.ceil(pages.length * 0.4));
  return pages.map((lines) => lines.filter((l) => {
    if (!(l.top || l.bottom)) return true;
    if (PAGE_NUMBER_RE.test(l.text)) return false;
    return pages.length < 2 || (seen.get(norm(l.text.replace(/\d+/g, "#")))?.size ?? 0) < need;
  }));
}

const NUMERICISH = /^[−\-–+]?\(?\d[\d,.\s]*\)?%?(?:\s*[±(][\d.,\s)–\-]*)?(?:\s*[*†‡§]+)?$/;
const LEADER_RE = /[.…](?:\s?[.…]){4,}/;
const ABSTRACT_LEAD_RE = /^(?:Background|Aims?|Objectives?|Methods?|Findings|Results|Conclusions?|Purpose|Design|Setting)\.\s+\S/;

/**
 * The cells of a line that belongs to a table. A table column is narrower than a gap between words only when the text nearly fills it, so inside a
 * table (where a caption has told us so) a gap of about one em or more starts a new cell; the looser rule used for ordinary lines would run
 * neighbouring columns together whenever their text almost touches.
 */
const tableCellCache = new WeakMap<Line, Cell[]>();
function tableCells(l: Line): Cell[] {
  const hit = tableCellCache.get(l); if (hit) return hit;
  const cells: Cell[] = [];
  let end = Number.NaN;
  for (const it of l.items) {
    const gap = Number.isNaN(end) ? 0 : it.x - end;
    const last = cells[cells.length - 1];
    if (!last || gap > Math.max(it.size * 0.85, 5.5)) cells.push({ text: unligature(it.str), x: it.x, x1: it.x1 });
    else { last.text += (gap > it.size * 0.18 || it.sp ? " " : "") + unligature(it.str); last.x1 = it.x1; }
    end = it.x1;
  }
  tableCellCache.set(l, cells);
  return cells;
}

/** Runs of three or more lines in a page that read as columns of short cells (not two-column prose): they are tables. Used for tables that have no caption. */
function findTables(pages: Line[][], body: number, lh: number, skip: Set<Line>): { starts: Map<Line, Line[]>; inside: Set<Line> } {
  const starts = new Map<Line, Line[]>(); const inside = new Set<Line>();
  for (const lines of pages) {
    const tab = (l: Line) => !skip.has(l) && l.cells.length >= 2 && l.cells.every((c) => c.text.length <= 40) && l.size < body * 1.18 && !BULLET_RE.test(l.text);
    let run: Line[] = [];
    const close = () => {
      if (run.length >= 3) {
        const counts = new Map<number, number>();
        for (const r of run) counts.set(r.cells.length, (counts.get(r.cells.length) ?? 0) + 1);
        const modal = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]![0];
        const cells = run.flatMap((r) => r.cells);
        const numeric = cells.filter((c) => NUMERICISH.test(c.text)).length / Math.max(1, cells.length);
        if (numeric >= 0.25 || modal >= 3) { starts.set(run[0]!, run); for (const r of run) inside.add(r); }
      }
      run = [];
    };
    for (const l of lines) {
      if (tab(l) && (!run.length || run[run.length - 1]!.y - l.y < lh * 2.4)) run.push(l);
      else { close(); if (tab(l)) run.push(l); }
    }
    close();
  }
  return { starts, inside };
}

/** Endings a narrow column cuts off a word ("Departm" / "ent"). Only pieces that are not words, units or symbols of their own. */
const WORD_TAIL_RE = /^(?:e|y|nt|ent|ment|tion|ation|ion|sion|ing|ng|ed|er|ers|al|ial|ic|ics|ism|ity|ty|ness|ance|ence|ces|ies|ous|ive|ble|ology|logy|gy|ture|ure|cy|ly|ts|es|te|tes|ia|cs)$/;

/** Text of the lines of one cell, joined. A word that was cut at the end of a line is mended; a long word followed by a short lower-case tail ("Hyperandrogen" / "ism") is one word. */
function joinParts(parts: string[]): string {
  let out = "";
  for (const p of parts) {
    if (!out) { out = p; continue; }
    if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(p)) out = out.slice(0, -1) + p;
    else if (/[A-Za-z]{10,}$/.test(out) && /^[a-z]{1,4}$/.test(p)) out += p;
    else if (/[A-Za-z]{4,}$/.test(out) && WORD_TAIL_RE.test(p.split(" ")[0]!)) out += p;
    else if (/[a-z](?:tio|sio)$/.test(out) && /^ns?\b/.test(p) || /gram$/i.test(out) && /^me\b/.test(p)) out += p;
    else if (/(?:^|\s)[-−–]$/.test(out) && /^\d/.test(p)) out += p; // a minus sign left at the end of a line
    else out += " " + p;
  }
  return out.replace(/\s+([,.;:!?])/g, "$1");
}

/** The grid of a table from its lines: columns come from the header row (and from any column most rows share), rows from the vertical gaps. */
function buildTable(region: Line[], ts: number): string[][] | null {
  const first = region[0]!;
  const cols = tableCells(first).map((c) => c.x);
  const multi = region.filter((r) => tableCells(r).length >= 2);
  const extra = new Map<number, number>();
  for (const r of multi) for (const c of tableCells(r)) if (!cols.some((x) => Math.abs(x - c.x) <= 6)) { const k = Math.round(c.x / 4); extra.set(k, (extra.get(k) ?? 0) + 1); }
  for (const [k, n] of extra) { const x = k * 4; if (n >= Math.max(2, multi.length * 0.3) && !cols.some((cx) => Math.abs(cx - x) <= 8)) cols.push(x); }
  cols.sort((a, b) => a - b);
  if (cols.length < 2) return null;
  const colOf = (x: number) => { let ci = 0; cols.forEach((cx, i) => { if (x >= cx - 3) ci = i; }); return ci; };
  const gapTo = (i: number) => (region[i - 1]!.page === region[i]!.page ? region[i - 1]!.y - region[i]!.y : Number.POSITIVE_INFINITY);
  // Padded cells leave a visible gap between rows; a table without padding starts a row wherever the first column has text.
  const padded = region.some((_l, i) => i > 0 && Number.isFinite(gapTo(i)) && gapTo(i) > ts * 1.9);
  const rowLines: Line[][] = [];
  region.forEach((l, i) => {
    if (i === 0) { rowLines.push([l]); return; }
    const g = gapTo(i);
    const startsFirstColumn = colOf(tableCells(l)[0]!.x) === 0;
    // A row cut by the page break goes on at the top of the next page: few cells, and the first one starts in the middle of a word or phrase.
    const goesOn = !Number.isFinite(g) && tableCells(l).length <= cols.length / 2 && /^[a-z]/.test(tableCells(l)[0]!.text);
    const fresh = !Number.isFinite(g) ? startsFirstColumn && !goesOn : padded ? g > ts * 1.7 : startsFirstColumn;
    if (fresh) rowLines.push([l]); else rowLines[rowLines.length - 1]!.push(l);
  });
  const grid = rowLines.map((ls) => {
    const parts = cols.map(() => [] as string[]);
    for (const l of ls) for (const c of tableCells(l)) parts[colOf(c.x)]!.push(c.text);
    return parts.map(joinParts);
  });
  const keep = cols.map((_c, i) => grid.some((r) => r[i]));
  const out = grid.map((r) => r.filter((_c, i) => keep[i])).filter((r) => r.some(Boolean));
  return out.length >= 2 && out[0]!.length >= 2 ? out : null;
}

interface CaptionTable { cap: Line[]; caption: string; rows: string[][]; lines: Line[] }

/**
 * A table that has a caption ("Table 2. ..."): the lines after the caption belong to it while they keep the table's type size, stay inside the
 * columns and are not far apart. It may continue on the next page. Lines that are not part of a table (the next heading or paragraph) end it.
 */
function findCaptionTables(pages: Line[][], skip: Set<Line>): Map<Line, CaptionTable> {
  const flat = pages.flat();
  const found = new Map<Line, CaptionTable>();
  for (let i = 0; i < flat.length; i++) {
    const l = flat[i]!;
    if (skip.has(l) || l.col !== 2 || l.text.length > 400) continue;
    const m = CAPTION_RE.exec(l.text);
    if (!m || !/^table/i.test(m[1]!)) continue;
    const cap = [l]; let j = i + 1;
    while (j < flat.length && cap.length < 4) {
      const n = flat[j]!; const p = cap[cap.length - 1]!;
      if (skip.has(n) || n.page !== p.page || tableCells(n).length !== 1 || Math.abs(n.size - l.size) > 0.8 || p.y - n.y > l.size * 1.7 || Math.abs(n.x - l.x) > 4) break;
      cap.push(n); j++;
    }
    const first = flat[j];
    if (!first || skip.has(first) || tableCells(first).length < 2 || first.col !== 2 || first.page - l.page > 1) continue;
    const ts = first.size;
    const starts = tableCells(first).map((c) => c.x);
    const region = [first];
    for (let k = j + 1; k < flat.length; k++) {
      const n = flat[k]!; const p = region[region.length - 1]!;
      if (skip.has(n) || n.col !== 2 || Math.abs(n.size - ts) > 1 || CAPTION_RE.test(n.text)) break;
      if (n.page === p.page ? p.y - n.y > ts * 3.4 : n.page !== p.page + 1) break;
      if (tableCells(n).length < 2) {
        // A single cell is a wrapped line of one column: it starts in a column and does not run into the next one.
        let ci = 0; starts.forEach((cx, idx) => { if (n.x >= cx - 3) ci = idx; });
        const nextStart = starts[ci + 1] ?? Number.POSITIVE_INFINITY;
        if (n.x < starts[0]! - 3 || n.x1 > nextStart - 3) break;
      }
      region.push(n);
    }
    const rows = buildTable(region, ts);
    if (!rows) continue;
    const t: CaptionTable = { cap, caption: cap.map((c) => c.text).join(" "), rows, lines: region };
    found.set(l, t);
    for (const c of cap) skip.add(c);
    for (const r of region) skip.add(r);
  }
  return found;
}

function tableGrid(rows: Line[]): string[][] {
  const widest = rows.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
  const cols = widest.cells.map((c) => ({ x: c.x, x1: c.x1 }));
  const grid = rows.map((r) => {
    const row = cols.map(() => "");
    for (const c of r.cells) {
      let best = 0; let bestScore = -Infinity;
      cols.forEach((col, i) => {
        const overlap = Math.min(c.x1, col.x1) - Math.max(c.x, col.x);
        const score = overlap > 0 ? overlap : -Math.abs((c.x + c.x1) / 2 - (col.x + col.x1) / 2);
        if (score > bestScore) { bestScore = score; best = i; }
      });
      row[best] = row[best] ? `${row[best]} ${c.text}` : c.text;
    }
    return row;
  });
  const keep = cols.map((_c, i) => grid.some((r) => r[i]));
  return grid.map((r) => r.filter((_c, i) => keep[i]));
}

export function structurePdfBlocks(pagesIn: PdfPageText[], opts: { title?: string } = {}): PdfBlocks {
  let pages = dropRunning(pagesIn.map((p, i) => pageLines(p, i + 1)));
  const titleKey = opts.title ? norm(opts.title) : "";
  const wordsOf = (ls: Line[]) => ls.reduce((a, l) => a + l.text.split(/\s+/).length, 0);
  // A front sheet made by the author (institution, title, names) is replaced by the Scholarly front page; a contents list with dot leaders is page furniture.
  const coverDropped = pages.length > 1 && !!titleKey && wordsOf(pages[0]!) < 70 && pages[0]!.some((l) => { const k = norm(l.text); return k.length >= 12 && titleKey.includes(k); });
  if (coverDropped) pages[0] = [];
  pages = pages.map((lines) => {
    const leader = lines.map((l) => LEADER_RE.test(l.text) || l.items.filter((it) => /^[.…·]+$/.test(it.str)).length >= 3);
    const drop = new Set<number>();
    lines.forEach((l, i) => {
      if (leader[i]) drop.add(i);
      // "Contents" and the short entries under it (a wrapped entry has no dots of its own) go; the first long line is real text and stops the list.
      if (/^(table of )?contents$/i.test(l.text.trim()) && leader.slice(i + 1, i + 8).filter(Boolean).length >= 2) {
        drop.add(i);
        for (let k = i + 1; k < lines.length && lines[k]!.text.split(/\s+/).length < 14; k++) drop.add(k);
      }
    });
    return lines.filter((_l, i) => !drop.has(i));
  });
  const all = pages.flat();
  if (all.length === 0) return { blocks: [], words: 0, headings: 0, orphanCaptions: 0 };

  // Body size: the size most characters are set in.
  const weight = new Map<number, number>();
  for (const l of all) { const k = Math.round(l.size * 2) / 2; weight.set(k, (weight.get(k) ?? 0) + l.text.length); }
  const body = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]![0] || 10;
  const bigSizes = [...new Set(all.filter((l) => l.size >= body * 1.18).map((l) => Math.round(l.size * 2) / 2))].sort((a, b) => b - a);
  const levelFor = (size: number) => { const r = bigSizes.indexOf(Math.round(size * 2) / 2); return Math.min(3 + Math.max(0, r), 5); };

  const gaps: number[] = [];
  for (const lines of pages) for (let i = 1; i < lines.length; i++) { const g = lines[i - 1]!.y - lines[i]!.y; if (g > 0 && g < body * 2.2) gaps.push(g); }
  const lh = median(gaps) || body * 1.25;
  // Each column (or the full-width text) has its own left edge and width, so indents and short last lines are judged inside it.
  const groups = new Map<string, Line[]>();
  for (const l of all) { const k = l.col === 2 ? "full" : `${l.page}:${l.col}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(l); }
  for (const g of groups.values()) { const cx = median(g.map((l) => l.x)); const cw = Math.max(...g.map((l) => l.x1 - l.x)); for (const l of g) { l.cx = cx; l.cw = cw; } }

  // Drop the title block at the very top of page one: the page already shows the title above the text.
  const skipLines = new Set<Line>();
  if (titleKey) for (const l of (pages.find((x) => x.length) ?? []).slice(0, 8)) if (l.size >= body * 1.18 && norm(l.text) && titleKey.includes(norm(l.text))) skipLines.add(l);

  const capTables = findCaptionTables(pages, new Set<Line>(skipLines));
  const taken = new Set<Line>(); for (const t of capTables.values()) { for (const c of t.cap) taken.add(c); for (const r of t.lines) taken.add(r); }
  const { starts: tableStarts, inside: tableInside } = findTables(pages, body, lh, new Set<Line>([...skipLines, ...taken]));
  // A word broken at a line end loses its hyphen ("exam-/ple"), unless the text writes it with one elsewhere ("broad-spectrum").
  const compounds = new Set<string>();
  for (const l of all) for (const m of l.text.matchAll(/(?<![\p{L}-])(\p{L}{2,}-\p{Ll}{2,})(?![\p{L}-])/gu)) compounds.add(m[1]!.toLowerCase());
  const blocks: Block[] = [];
  let para: Line[] = [];
  let inRefs = false;
  let refNumbered: boolean | null = null;
  const flush = () => {
    if (!para.length) return;
    const first = para[0]!;
    let text = "";
    for (const l of para) {
      if (!text) { text = l.text; continue; }
      if (/[A-Za-z]-$/.test(text) && /^[a-z]/.test(l.text)) text = (compounds.has(`${/[A-Za-z]+-$/.exec(text)![0]}${/^[a-z]+/.exec(l.text)![0]}`.toLowerCase()) ? text : text.slice(0, -1)) + l.text;
      else text += " " + l.text;
    }
    text = text.replace(/\s+([,.;:!?])/g, "$1").trim();
    para = [];
    if (!text) return;
    const kw = KEYWORDS_INLINE_RE.exec(text);
    if (kw) { blocks.push({ kind: "kw", text: kw[1]!.replace(/\s*[\n|;]+\s*/g, ", ") }); return; }
    const bullet = BULLET_RE.exec(text);
    if (bullet) { blocks.push({ kind: "li", ordered: false, text: text.slice(bullet[0].length) }); return; }
    const ord = ORDERED_RE.exec(text);
    if (ord && !inRefs && text.length > 0) { blocks.push({ kind: "li", ordered: true, text: text.slice(ord[0].length) }); return; }
    blocks.push({ kind: "p", text, ref: inRefs, page: first.page });
  };

  let prev: Line | null = null;
  pages.forEach((lines, pi) => {
    const imgs = coverDropped && pi === 0 ? [] : [...(pagesIn[pi]?.images ?? [])].sort((a, b) => b.y + b.h - (a.y + a.h));
    let ii = 0;
    // A picture goes in before the first line that sits below its middle.
    const placeImages = (y: number) => { while (ii < imgs.length && imgs[ii]!.y + imgs[ii]!.h / 2 > y) { flush(); blocks.push({ kind: "fig", page: pi + 1, png: imgs[ii]!.png }); ii++; prev = null; } };
    lines.forEach((l) => {
      placeImages(l.y);
      if (skipLines.has(l)) return;
      const ct = capTables.get(l);
      if (ct) { flush(); blocks.push({ kind: "p", text: ct.caption, page: l.page }, { kind: "table", rows: ct.rows, header: true }); prev = ct.lines[ct.lines.length - 1]!; return; }
      if (taken.has(l)) return;
      const tbl = tableStarts.get(l);
      if (tbl) { flush(); blocks.push({ kind: "table", rows: tableGrid(tbl), header: false }); prev = tbl[tbl.length - 1]!; return; }
      if (tableInside.has(l)) return;
      const bigger = l.size >= body * 1.18;
      const sectionish = looksLikeSection(l.text) && l.size >= body * 0.95;
      const numbered = NUMBERED_HEADING_RE.test(l.text) && l.text.length <= 80 && !/[.,;:]$/.test(l.text) && (!prev || prev.page !== l.page || prev.y - l.y > lh * 1.3 || TERMINAL_RE.test(prev.text));
      const heading = (bigger && l.text.length <= 160) || sectionish || numbered;
      if (heading) {
        // A heading set over several lines of the same size is one heading.
        const last = blocks[blocks.length - 1];
        if (!para.length && last?.kind === "h" && prev && prev.size === l.size && prev.page === l.page && prev.y - l.y < Math.max(lh * 1.3, l.size * 1.6) && bigger) { last.text += " " + l.text; prev = l; return; }
        flush();
        const depth = numbered && !bigger ? Math.min(4 + (NUMBERED_HEADING_RE.exec(l.text)![1]!.split(".").length - 1), 6) : bigger ? levelFor(l.size) : 4;
        inRefs = /^(references?|bibliography)\b/i.test(l.text);
        refNumbered = null;
        blocks.push({ kind: "h", level: depth, text: l.text.replace(/\s*[:.]$/, "") });
        prev = l; return;
      }
      if (inRefs && refNumbered === null) refNumbered = REF_START_RE.test(l.text);
      const numberedRefs = inRefs && refNumbered === true;
      const startsItem = BULLET_RE.test(l.text) || KEYWORDS_INLINE_RE.test(l.text) || (inRefs && REF_START_RE.test(l.text)) || (!inRefs && ORDERED_RE.test(l.text)) || (!inRefs && CAPTION_RE.test(l.text)) || (!inRefs && ABSTRACT_LEAD_RE.test(l.text));
      const newPage = prev && prev.page !== l.page;
      const gap = prev && !newPage && prev.col === l.col ? prev.y - l.y : 0;
      const bodySized = l.size >= body * 0.95;
      const indented = bodySized && !!prev && l.x - l.cx > body * 1.1 && TERMINAL_RE.test(prev.text);
      const shortPrev = bodySized && !!prev && !newPage && prev.col === l.col && prev.x1 - prev.x < prev.cw * 0.62 && TERMINAL_RE.test(prev.text) && l.x - l.cx < body * 3;
      const sizeChange = !!prev && !newPage && Math.abs(l.size - prev.size) > 0.9;
      // In a numbered reference list an entry ends only where the next number begins, however short or wrapped its lines.
      if (para.length && (numberedRefs ? startsItem : startsItem || gap > lh * 1.45 || indented || shortPrev || sizeChange)) flush();
      else if (!para.length && prev && newPage) { /* a paragraph may continue across the page break */ }
      para.push(l);
      prev = l;
    });
    placeImages(Number.NEGATIVE_INFINITY);
    // A page break does not end a paragraph unless the last line ends a sentence and is short.
    const lastLine = lines[lines.length - 1];
    if (lastLine && para.length && !inRefs && TERMINAL_RE.test(lastLine.text) && lastLine.x1 - lastLine.x < lastLine.cw * 0.7) flush();
  });
  flush();

  let words = 0; let headings = 0; let orphanCaptions = 0;
  blocks.forEach((b, i) => {
    if (b.kind === "h") headings++;
    if (b.kind === "li" || b.kind === "p" || b.kind === "kw") words += b.text.split(/\s+/).filter(Boolean).length;
    if (b.kind === "table") words += b.rows.flat().join(" ").split(/\s+/).filter(Boolean).length;
    if (b.kind === "p" && !b.ref && b.text.length <= 600) {
      const cap = CAPTION_RE.exec(b.text);
      if (cap) {
        const before = blocks[i - 1]?.kind; const after = blocks[i + 1]?.kind;
        const ok = /^table/i.test(cap[1]!) ? after === "table" : before === "fig" || after === "fig";
        if (!ok) orphanCaptions++;
      }
    }
  });
  return { blocks, words, headings, orphanCaptions };
}

const b64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export function structurePdf(pagesIn: PdfPageText[], opts: { title?: string } = {}): PdfStructured {
  const { blocks, words: _w, headings: _h } = structurePdfBlocks(pagesIn, opts); void _w; void _h;
  if (blocks.length === 0) return { html: "", words: 0, headings: 0 };
  let html = ""; let textChars = 0; let words = 0; let headings = 0;
  let list: "ul" | "ol" | null = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  const add = (h: string) => { html += h; textChars += h.length; };
  blocks.forEach((b, i) => {
    if (textChars > MAX_PDF_HTML_CHARS) return;
    if (b.kind === "li") {
      const tag = b.ordered ? "ol" : "ul";
      if (list !== tag) { close(); add(`<${tag}>`); list = tag; }
      add(`<li>${esc(b.text)}</li>`); words += b.text.split(/\s+/).length; return;
    }
    close();
    if (b.kind === "fig") { html += `<p><img src="data:image/png;base64,${b64(b.png)}" alt=""></p>`; return; }
    if (b.kind === "table") {
      const rows = b.rows.filter((r) => r.some(Boolean));
      if (rows.length) {
        const cell = (c: string, ri: number) => (b.header && ri === 0 ? `<th scope="col">${esc(c)}</th>` : `<td>${esc(c)}</td>`);
        add(`<div class="ft-table"><table><tbody>${rows.map((r, ri) => `<tr>${r.map((c) => cell(c, ri)).join("")}</tr>`).join("")}</tbody></table></div>`);
        words += rows.flat().join(" ").split(/\s+/).filter(Boolean).length;
      }
      return;
    }
    if (b.kind === "h") { add(`<h${b.level}>${esc(b.text)}</h${b.level}>`); headings++; }
    else if (b.kind === "kw") add(`<p class="ft-kw"><strong>Keywords:</strong> ${esc(b.text)}</p>`);
    else {
      const cap = !b.ref && b.page ? CAPTION_RE.exec(b.text) : null;
      const pictured = blocks[i - 1]?.kind === "fig" || blocks[i + 1]?.kind === "fig";
      if (cap && !/^table/i.test(cap[1]!) && b.text.length <= 600 && !pictured) {
        add(`<figure class="ft-fig ft-fig-ref" data-page="${b.page}"><a class="ft-fig-ph" href="#original-pdf" data-goto-pdf="${b.page}">Figure on page ${b.page}: view it in the original PDF</a><figcaption><span class="ft-cap-label">Figure ${esc(cap[2]!)}</span> ${esc(cap[3]!.trim())}</figcaption></figure>`);
      } else add(`<p${b.ref ? ' class="ft-ref"' : ""}>${esc(b.text)}</p>`);
      words += b.text.split(/\s+/).length;
    }
  });
  close();
  return { html: normalizeArticleHtml(html), words, headings };
}

/**
 * The same structure as blocks for the PDF typesetter (the one that sets Word manuscripts): headings on one contiguous scale,
 * a table as caption then rows, a picture as an image block.
 */
export function pdfBlocksToDocx(blocks: PdfBlock[]): DocxBlock[] {
  const levels = [...new Set(blocks.filter((b): b is Extract<PdfBlock, { kind: "h" }> => b.kind === "h").map((b) => b.level))].sort((a, b) => a - b);
  const remap = new Map(levels.map((l, i) => [l, Math.min(3 + i, 6)]));
  const out: DocxBlock[] = [];
  for (const b of blocks) {
    if (b.kind === "h") out.push({ kind: "h", level: remap.get(b.level) ?? b.level, text: b.text });
    else if (b.kind === "p") out.push({ kind: "p", level: 0, text: b.text });
    else if (b.kind === "kw") out.push({ kind: "p", level: -1, text: b.text });
    else if (b.kind === "li") out.push({ kind: "li", level: 0, text: b.text });
    else if (b.kind === "fig") out.push({ kind: "img", level: 0, text: "", src: `data:image/png;base64,${b64(b.png)}` });
    else for (const r of b.rows) out.push({ kind: "row", level: 0, text: r.join("  |  ").replace(/\s*\n\s*/g, " ") });
  }
  return out;
}

/** Positioned items from a pdf.js text-content result. Transform is [a, b, c, d, e, f]; e and f are the origin. */
export function toPdfItems(content: { items: Array<unknown> }): PdfTextItem[] {
  const out: PdfTextItem[] = [];
  for (const raw of content.items) {
    const it = raw as { str?: string; transform?: number[]; width?: number; height?: number };
    if (typeof it.str !== "string" || !it.transform) continue;
    const t = it.transform;
    const size = Math.hypot(t[2] ?? 0, t[3] ?? 0) || it.height || 0;
    out.push({ str: it.str, x: t[4] ?? 0, y: t[5] ?? 0, w: it.width ?? 0, size });
  }
  return out;
}

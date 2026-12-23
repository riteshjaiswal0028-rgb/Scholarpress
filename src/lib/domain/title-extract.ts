import { parseXml } from "./docx-html";
import { listZip, readZipEntry } from "./file-security";
import { toPdfItems, structurePdfLines, type PdfTextItem } from "./pdf-structure";
import { CAPTION_RE } from "./article-normalize";

/**
 * Finds the manuscript's own title on its first page. No AI and no network: a title is the largest or boldest line above the abstract that does not
 * read like an institution, an author list, a journal heading or an article-type label. The text is always copied from the file, never written.
 * Runs in the author's browser as soon as a file is chosen, so it only ever offers a suggestion the author can edit.
 */
export interface TitleLine { text: string; /** Type size in points. */ size: number; bold: boolean; center: boolean; /** Set in the word processor's own Title style. */ titled?: boolean; heading?: boolean }

const STOP_RE = /^(?:\d{1,2}\.?\s*)?(?:abstract|summary|key\s?words?|introduction|background|contents|table of contents|highlights|аннотация|резюме|введение)\b\s*(?:$|[:.\-–—])/i;
const ORG_RE = /\b(universit(?:y|ies|é|à|ät|ad)|universidad|college|institute?|instituto|hospital|faculty|department|dept|school of|academy|ministry|laborator(?:y|ies)|centre|clinic|council|corporation|ltd|inc\.)\b/i;
const FURNITURE_RE = /^(?:(?:original|research|review|short|brief|case|systematic|special|invited)\s+(?:research\s+)?(?:article|paper|report|communication|review|series|study)|article|research|review|letter to the editor|editorial|commentary|preprint|open access|manuscript|title page|full title|running (?:title|head)|draft|confidential|dissertation|thesis|(?:a\s+)?(?:thesis|dissertation|project|report) submitted\b.*|submitted (?:to|by|in)\b.*|supervis(?:or|ed)\b.*|guide[ds]?\b.*|corresponding author\b.*|authors?\b\s*[:.].*|received\b.*|accepted\b.*|published\b.*|copyright\b.*|©.*|(?:vol(?:ume)?|issue|issn|doi|page)\b.*)$/i;
const JOURNAL_RE = /^(?:the\s+)?(?:[\w&]+\s+){0,3}journal of\b.*$|\bISSN\b|\bVol(?:ume)?\.?\s*\d|\bdoi\.org\b|https?:\/\/|www\.|\S@\S+\.\S/i;
const DEGREE_RE = /\b(?:MBBS|MD|PhD|M\.?Sc|B\.?Sc|MPH|FRCS|FRCP|Dr\.|Prof\.?)(?=$|[\s,.;)])/;
const MONTH_RE = /^(?:\d{1,2}\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b[\s,\d]*$/i;
/** Words a list of names never contains, so "Sleep, Stress and Diet in Students" is not mistaken for authors. */
const JOINERS = new Set("of in on for with to from by at the a an among between during after using versus vs is are as its their under within via through based".split(" "));

const words = (s: string) => s.split(/\s+/).filter(Boolean);
export const tidyTitle = (raw: string) => raw.replace(/[\u00AD\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").replace(/^\s*(?:full\s+)?title\s*[:\-–—]\s*/i, "").trim().replace(/\s*[*†‡§]+$/, "").replace(/^["“]([^"“”]+)["”]$/, "$1").replace(/(?<!\b[A-Z])\.$/, "").trim();

/** Two or more names in a row ("Amina Karimova1, Ravi Patel2 and John Smith"). */
function looksLikeAuthors(t: string): boolean {
  if (DEGREE_RE.test(t) && words(t).length <= 40) return true;
  const w = words(t.replace(/[\d*†‡§¹²³⁴⁵⁶⁷⁸⁹,;&]+/g, " "));
  if (w.length < 2) return true;
  if (w.some((x) => JOINERS.has(x.toLowerCase()))) return false;
  const names = w.filter((x) => /^(?:\p{Lu}[\p{Ll}'’-]+(?:-\p{Lu}\p{Ll}+)?|\p{Lu}\.?(?:\p{Lu}\.?)?)$/u.test(x)).length;
  const marks = /\p{L}[\d*†‡¹²³⁴-⁹](?:\s*,|\s|$)/u.test(t);
  if (marks && names / w.length > 0.7) return true;
  const parts = t.split(/\s*[,;&]\s*|\s+and\s+/).filter(Boolean);
  return parts.length >= 2 && !t.includes(":") && parts.every((p) => { const n = words(p).length; return n >= 2 && n <= 4; }) && names >= w.filter((x) => x.toLowerCase() !== "and").length * 0.9;
}

function usable(t: string): boolean {
  const n = words(t).length;
  return t.length >= 8 && t.length <= 400 && n >= 2 && n <= 60 && /\p{L}{3}/u.test(t) && !FURNITURE_RE.test(t) && !JOURNAL_RE.test(t) && !MONTH_RE.test(t) && !CAPTION_RE.test(t) && !/^[\d\s./-]+$/.test(t);
}

/** The best title among the lines above the abstract, or null when nothing is convincing. */
export function titleFromLines(lines: TitleLine[]): string | null {
  const stop = lines.findIndex((l) => STOP_RE.test(l.text.trim()));
  const top = lines.slice(0, stop > 0 ? stop : 14).filter((l) => l.text.trim()).slice(0, 24);
  if (!top.length) return null;
  // "Title: ..." written out by the author settles it.
  const said = top.find((l) => /^\s*(?:full\s+)?title\s*[:\-–—]\s*\S/i.test(l.text));
  if (said) { const t = tidyTitle(said.text); if (t.length >= 5 && t.length <= 400) return t; }
  // Lines of one title share a size and weight; joined, a title broken over several lines is judged as one.
  const groups: Array<TitleLine & { at: number }> = [];
  top.forEach((l, i) => {
    const g = groups[groups.length - 1];
    const same = g && Math.abs(g.size - l.size) < 0.6 && g.bold === l.bold && g.center === l.center && !!g.titled === !!l.titled && (g.titled || l.size >= bodySize(lines) * 1.12 || (l.bold && l.center));
    const apart = g && (FURNITURE_RE.test(l.text.trim()) || FURNITURE_RE.test(g.text) || JOURNAL_RE.test(l.text) || ORG_RE.test(l.text) !== ORG_RE.test(g.text) || looksLikeAuthors(l.text.trim()) && words(l.text).length > 3);
    if (same && !apart) g.text = /\p{L}-$/u.test(g.text) && /^\p{Ll}/u.test(l.text.trim()) ? g.text.slice(0, -1) + l.text.trim() : `${g.text} ${l.text.trim()}`;
    else groups.push({ ...l, text: l.text.trim(), at: i });
  });
  const body = bodySize(lines);
  const largest = Math.max(...groups.map((g) => g.size));
  let best: { t: string; score: number } | null = null;
  for (const g of groups) {
    const t = tidyTitle(g.text);
    if (!usable(t)) continue;
    const n = words(t).length;
    let s = 0;
    if (g.titled) s += 6;
    if (g.size >= body * 1.12) s += 2 + Math.min(2, (g.size / body - 1) * 3);
    if (g.size >= largest - 0.3 && largest > body * 1.12) s += 1.5;
    if (g.bold) s += 1.5;
    if (g.heading) s += 1;
    if (g.center) s += 0.75;
    if (n >= 5 && n <= 35) s += 1.5; else if (n < 4) s -= 1;
    if (/[:?]/.test(t)) s += 0.5;
    if (words(t).some((x) => JOINERS.has(x.toLowerCase()))) s += 0.75;
    if (ORG_RE.test(t)) s -= n <= 12 ? 5 : 2;
    if (looksLikeAuthors(t)) s -= 6;
    if (/[.;]\s+\p{Lu}/u.test(t) && n > 25) s -= 3;
    s -= g.at * 0.05;
    if (!best || s > best.score) best = { t, score: s };
  }
  return best && best.score >= 3 ? best.t : null;
}

/** The size most of the text is set in. */
function bodySize(lines: TitleLine[]): number {
  const w = new Map<number, number>();
  for (const l of lines) { const k = Math.round(l.size * 2) / 2; w.set(k, (w.get(k) ?? 0) + l.text.length); }
  return [...w.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 11;
}

type X = ReturnType<typeof parseXml>;
const kid = (n: X | undefined, name: string) => n?.children.find((c) => c.name === name);
const val = (n: X | undefined) => n?.attrs["w:val"];
const on = (n: X | undefined): boolean | undefined => (n ? !["0", "false", "off"].includes((val(n) ?? "").toLowerCase()) : undefined);
function text(n: X): string {
  if (n.name === "#text") return n.text;
  if (n.name === "w:br" || n.name === "w:tab") return " ";
  if (["w:del", "w:instrText", "w:pPr", "w:rPr", "w:drawing", "w:pict", "mc:AlternateContent"].includes(n.name)) return "";
  return n.children.map(text).join("");
}
function runs(n: X, out: X[] = []): X[] {
  for (const c of n.children) { if (c.name === "w:r") out.push(c); else if (["w:hyperlink", "w:ins", "w:smartTag", "w:sdt", "w:sdtContent"].includes(c.name)) runs(c, out); }
  return out;
}

/** The first paragraphs of a Word file with the size and weight they are really shown in (run, then paragraph style, then its parents, then the defaults). */
export async function docxLines(bytes: Uint8Array, max = 60): Promise<TitleLine[]> {
  const byName = new Map(listZip(bytes).map((e) => [e.name, e]));
  const read = async (n: string) => { const e = byName.get(n); return e ? parseXml(new TextDecoder().decode(await readZipEntry(bytes, e))) : null; };
  const doc = await read("word/document.xml");
  const body = kid(kid(doc ?? undefined, "w:document"), "w:body");
  if (!body) return [];
  const st = kid((await read("word/styles.xml")) ?? undefined, "w:styles");
  type S = { name: string; based: string | undefined; size: number | undefined; bold: boolean | undefined; jc: string | undefined };
  const styles = new Map<string, S>(); let normal: string | undefined;
  const sz = (rPr: X | undefined) => { const v = Number(val(kid(rPr, "w:sz"))); return v > 0 ? v / 2 : undefined; };
  for (const s of st?.children ?? []) {
    const id = s.attrs["w:styleId"];
    if (s.name !== "w:style" || !id || s.attrs["w:type"] !== "paragraph") continue;
    if (s.attrs["w:default"] === "1") normal = id;
    const rPr = kid(s, "w:rPr");
    styles.set(id, { name: (val(kid(s, "w:name")) ?? "").toLowerCase(), based: val(kid(s, "w:basedOn")), size: sz(rPr), bold: on(kid(rPr, "w:b")), jc: val(kid(kid(s, "w:pPr"), "w:jc")) });
  }
  const base = sz(kid(kid(kid(st, "w:docDefaults"), "w:rPrDefault"), "w:rPr")) ?? 10;
  const look = <K extends "size" | "bold" | "jc">(id: string | undefined, k: K): S[K] | undefined => {
    for (let i = 0, cur = id; cur && i < 12; i++) { const s = styles.get(cur); if (!s) return undefined; if (s[k] !== undefined) return s[k]; cur = s.based; }
    return undefined;
  };
  const out: TitleLine[] = [];
  const walk = (nodes: X[]) => {
    for (const p of nodes) {
      if (out.length >= max) return;
      if (p.name === "w:sdt") { walk(kid(p, "w:sdtContent")?.children ?? []); continue; }
      if (p.name === "w:tbl") { for (const tr of p.children) for (const tc of tr.children) if (tc.name === "w:tc") walk(tc.children); continue; }
      if (p.name !== "w:p") continue;
      const pPr = kid(p, "w:pPr"); const id = val(kid(pPr, "w:pStyle")) ?? normal;
      let t = ""; let size = 0; let bold = 0; let chars = 0;
      for (const r of runs(p)) {
        const s = text(r); if (!s) continue; t += s;
        const n = s.trim().length; const rPr = kid(r, "w:rPr"); chars += n;
        size = Math.max(size, n ? sz(rPr) ?? look(id, "size") ?? base : 0);
        if (on(kid(rPr, "w:b")) ?? look(id, "bold")) bold += n;
      }
      t = t.replace(/\s+/g, " ").trim();
      if (!t) continue;
      const name = styles.get(id ?? "")?.name ?? "";
      const jc = val(kid(pPr, "w:jc")) ?? look(id, "jc");
      out.push({ text: t, size, bold: bold > chars * 0.6, center: jc === "center", titled: name === "title", heading: /^heading [12]$/.test(name) });
    }
  };
  walk(body.children);
  return out;
}

/** The lines of a PDF's first page. `bold` holds the items drawn in a bold font. */
export function pdfLines(page: { width: number; height: number; items: PdfTextItem[] }, bold: ReadonlySet<PdfTextItem> = new Set()): TitleLine[] {
  return structurePdfLines(page).map((l) => {
    const mid = (l.x + l.x1) / 2;
    let heavy = 0; let all = 0;
    for (const i of page.items) if (i.str.trim() && Math.abs(i.y - l.y) < 2 && i.x >= l.x - 1 && i.x <= l.x1 + 1) { all += i.str.length; if (bold.has(i)) heavy += i.str.length; }
    return { text: l.text, size: l.size, bold: all > 0 && heavy > all * 0.6, center: Math.abs(mid - page.width / 2) < page.width * 0.03 && l.x > page.width * 0.15 };
  });
}

type PdfPageLike = { getViewport(o: { scale: number }): { width: number; height: number }; getTextContent(): Promise<{ items: unknown[] }>; getOperatorList(): Promise<unknown>; commonObjs: { has(id: string): boolean; get(id: string): unknown } };
/** One PDF page as title lines. A PDF names its fonts only once the page's drawing list is read, which is how a bold title at body size is told apart. */
export async function readPdfTitleLines(pg: PdfPageLike): Promise<TitleLine[]> {
  const vp = pg.getViewport({ scale: 1 }); const content = await pg.getTextContent();
  const bold = new Set<PdfTextItem>(); const items: PdfTextItem[] = [];
  try { await pg.getOperatorList(); } catch { /* weight stays unknown */ }
  const heavy = new Map<string, boolean>();
  for (const raw of content.items) {
    const [it] = toPdfItems({ items: [raw] }); if (!it) continue;
    items.push(it);
    const f = (raw as { fontName?: string }).fontName ?? "";
    if (!heavy.has(f)) { let n = ""; try { if (f && pg.commonObjs.has(f)) n = String((pg.commonObjs.get(f) as { name?: string } | null)?.name ?? ""); } catch { /* font not loaded */ } heavy.set(f, /bold|black|heavy|semibold|demi|CMBX|,B/i.test(n)); }
    if (heavy.get(f)) bold.add(it);
  }
  return pdfLines({ width: vp.width, height: vp.height, items }, bold);
}

/** Reads a chosen file and returns its title, or null. Never throws: a file it cannot read simply gives no suggestion. */
export async function extractTitle(file: Blob & { name: string }): Promise<string | null> {
  try {
    if (/\.docx$/i.test(file.name)) return titleFromLines(await docxLines(new Uint8Array(await file.arrayBuffer())));
    if (!/\.pdf$/i.test(file.name)) return null;
    const pdfjs = await import("pdfjs-dist");
    if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false });
    const doc = await task.promise;
    try {
      // A cover sheet can come first, so the second page is tried when the first gives nothing.
      for (let n = 1; n <= Math.min(2, doc.numPages); n++) {
        const t = titleFromLines(await readPdfTitleLines((await doc.getPage(n)) as unknown as PdfPageLike));
        if (t) return t;
      }
      return null;
    } finally { void doc.destroy(); }
  } catch { return null; }
}

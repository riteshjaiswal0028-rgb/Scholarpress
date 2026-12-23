/** Prepares converted full-text HTML (from Word or PDF) for the reading view: anchors on headings, a contents list, and a reading time. Pure string work, so it runs on the server and in the browser. */
export interface ReaderToc { id: string; text: string; level: number }
export interface ReaderDoc { html: string; toc: ReaderToc[]; words: number; minutes: number }

const stripTags = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&nbsp;|&emsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

/**
 * Gives a plain grid (one header row, no merged cells) what a narrow screen needs to show it without sideways scrolling: each cell carries its column's
 * heading, and the wrapper says how many columns there are, so the stylesheet can set a wide table as one card per row on a phone.
 */
function labelCells(div: string): string {
  if (/ft-(?:grid|dense)/.test(div.slice(0, 60))) return div;
  const rows = div.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  if (/\b(?:col|row)span=|<table[\s\S]*<table/.test(div)) {
    const across = Math.max(0, ...rows.map((r) => [...r.matchAll(/<t[dh]\b([^>]*)>/g)].reduce((a, m) => a + Number(/colspan="(\d+)"/.exec(m[1]!)?.[1] ?? 1), 0)));
    return across >= 7 ? div.replace(/^<div class="ft-table/, '<div class="ft-table ft-dense') : div;
  }
  if (rows.length < 2 || /<td\b/.test(rows[0]!)) return div;
  const heads = [...rows[0]!.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => stripTags(m[1]!));
  const n = heads.length;
  if (n < 2 || rows.slice(1).some((r) => (r.match(/<t[dh]\b/g) ?? []).length !== n)) return div;
  // How narrow the column of text may get before the table turns into cards (rem, matching the @container rules): by its number of columns, or sooner when its longest words need more.
  const longest = heads.map((_h, i) => Math.max(...rows.map((r) => Math.max(0, ...stripTags([...r.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)][i]?.[1] ?? "").split(/[\s-]+/).map((w) => w.length)))));
  const need = longest.reduce((a, b) => a + b, 0) * 0.55 + n * 0.9;
  const steps = [["sm", 15, 0.92, 3], ["md", 24, 0.92, 4], ["lg", 33, 0.88, 7], ["xl", 38, 0.81, 9]] as const;
  const size = steps.find(([, rem, em, cols]) => n <= cols && need * em <= rem)?.[0] ?? "all";
  const attr = (s: string) => s.slice(0, 80).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // A heading sits over its numbers: right-aligned when every filled cell under it is.
  const numeric = heads.map((_h, i) => { const col = rows.slice(1).map((r) => [...r.matchAll(/<td\b([^>]*)>([\s\S]*?)<\/td>/g)][i]).filter((m) => m && stripTags(m[2]!)); return col.length > 0 && col.every((m) => /class="num"/.test(m![1]!)); });
  let ri = 0;
  return div.replace(/^<div class="ft-table/, `<div class="ft-table ft-grid ft-grid-${size}`).replace(/<tr>[\s\S]*?<\/tr>/g, (row) => {
    if (ri++ === 0) { let h = 0; return row.replace(/<th(?![^>]*class=)((?:\s[^>]*)?)>/g, (_m, a: string) => `<th${numeric[h++] ? ' class="num"' : ""}${a}>`); }
    let c = 0;
    return row.replace(/<td((?:\s[^>]*)?)>/g, (_m, a: string) => { const h = heads[c++] ?? ""; return `<td${a}${h ? ` data-label="${attr(h)}"` : ""}>`; });
  });
}

export function prepareReader(html: string): ReaderDoc {
  const toc: ReaderToc[] = [];
  const out = html.replace(/<div class="ft-table\b[\s\S]*?<\/table><\/div>/g, labelCells).replace(/<h([3-6])>([\s\S]*?)<\/h\1>/g, (_m, lvl: string, inner: string) => {
    const text = stripTags(inner);
    if (!text) return "";
    const id = `sec-${toc.length + 1}-${slug(text)}`;
    toc.push({ id, text, level: Number(lvl) });
    return `<h${lvl} id="${id}">${inner}</h${lvl}>`;
  });
  const words = stripTags(out).split(" ").filter(Boolean).length;
  return { html: out, toc, words, minutes: Math.max(1, Math.round(words / 220)) };
}

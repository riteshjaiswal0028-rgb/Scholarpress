import { PDFDocument, PDFName, PDFString, degrees, rgb, setCharacterSpacing, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import qrcode from "qrcode-generator";
import { fontBase64, loraRegularBase64, loraBoldBase64 } from "@/assets/certificate-resources";
import { PLATFORM_NAME } from "./constants";
import { logoPngBase64, LOGO_ASPECT } from "@/assets/logo-resources";
import { JOURNAL_SUBTITLE, journalIssueLine, orderTeacherFirst, numberAffiliations, looksLikeSection, KEYWORDS_INLINE_RE } from "./journal";
import { CAPTION_RE } from "./article-normalize";
import type { DocxBlock } from "./docx-html";

/**
 * The author's download of a published record: one Scholarly front page (journal cover and record details together) is put in front of the file and a one-line stamp runs up the left margin
 * of every page. The author's own pages are not changed in any other way (a PDF keeps its pages, text, images and links).
 *
 * Design follows common practice: arXiv stamps "identifier, version, date" in the left margin of each page; SSRN stamps a link back to the
 * record on each page; Crossref asks that a DOI is shown as a full https://doi.org/ link, never as "doi:" text.
 * Scholarly's own identifiers are never presented as DOIs, and the sheet says only what the record truthfully is (review status comes from the record).
 */

/** Bump when the sheet layout changes, so cached downloads are regenerated. */
export const STAMP_LAYOUT_VERSION = 13;

export interface StampCertificate { id: string; type: string; recipient: string; status: string; url: string }
export interface StampData {
  scholarpressId: string;
  legacyId: string | null;
  title: string;
  authors: Array<{ name: string; orcid: string | null; affiliation?: string | null; supervisor?: boolean; description?: string | null }>;
  abstract?: string;
  keywords?: string[];
  doi: string | null;
  version: string;
  versionIdentifier: string | null;
  fileSha256: string;
  publishedAt: string | null;
  status: string;
  recordType: string;
  reviewStatement: string;
  license: string | null;
  articleUrl: string;
  citation: string | null;
  certificates: StampCertificate[];
  /** ISO time the sheet was made. Not part of the cache key. */
  generatedAt: string;
  sourceKind: "pdf" | "docx";
}

const A4: [number, number] = [595.28, 841.89];
const M = 42;
const INK = rgb(0.13, 0.13, 0.15), MUTED = rgb(0.4, 0.4, 0.44), RULE = rgb(0.75, 0.75, 0.78), ACCENT = rgb(0.35, 0.05, 0.07), RED = rgb(0.6, 0.1, 0.1);
const WASH = rgb(0.968, 0.958, 0.938), WASH2 = rgb(0.985, 0.979, 0.966), CELL = rgb(0.82, 0.8, 0.77);
const OX = rgb(0.478, 0.122, 0.169), GOLD = rgb(0.604, 0.482, 0.31), GOLD_INK = rgb(0.435, 0.353, 0.169);
const bytes = (v: string) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));

const fmtDate = (iso: string | null) => {
  if (!iso) return "Not recorded";
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "Not recorded";
};
const STATUS_LABEL: Record<string, string> = { PUBLISHED: "Published", CORRECTED: "Published, corrected", RETRACTED: "Retracted" };
const CERT_LABEL: Record<string, string> = { SUBMISSION: "Submission", PUBLICATION: "Publication", SUPERVISOR: "Scientific Supervisor", AUTHOR_RECORD: "Author record" };

interface Fonts { regular: PDFFont; bold: PDFFont; fallback: PDFFont; covered: { regular: Set<number>; bold: Set<number> } }
type W = "regular" | "bold";

async function loadFonts(doc: PDFDocument): Promise<Fonts> {
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(bytes(loraRegularBase64), { subset: true });
  const bold = await doc.embedFont(bytes(loraBoldBase64), { subset: true });
  const fallback = await doc.embedFont(bytes(fontBase64), { subset: true });
  return { regular, bold, fallback, covered: { regular: new Set(regular.getCharacterSet()), bold: new Set(bold.getCharacterSet()) } };
}
const pick = (f: Fonts, text: string, w: W) => [...text].every((ch) => f.covered[w].has(ch.codePointAt(0)!) || /\s/.test(ch)) ? f[w] : f.fallback;
/** Every line of text is set with the same quiet letter spacing (1.2% of the size) and a word gap a little wider than the font's own (1.12x), so letters and words
 *  neither crowd nor drift apart; body, tables, captions and headings all use it, so no part of a page looks tighter than another. */
const TRACK = 0.012, WORD_GAP = 1.12;
/** Most a justified line may stretch its word gaps (relative to the natural gap); beyond that the line stays at the natural gap, never into rivers. */
const MAX_STRETCH = 2.0;
const width = (f: Fonts, t: string, size: number, w: W) => {
  const font = pick(f, t, w);
  const spaces = (t.match(/ /g) ?? []).length;
  return font.widthOfTextAtSize(t, size) + [...t].length * size * TRACK + spaces * font.widthOfTextAtSize(" ", size) * (WORD_GAP - 1);
};

/** Greedy word wrap; a single word wider than the column (a hash, a long URL) is broken by character. */
function wrap(f: Fonts, text: string, size: number, w: W, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let piece = word;
      while (width(f, piece, size, w) > maxW) {
        let cut = piece.length;
        while (cut > 1 && width(f, piece.slice(0, cut), size, w) > maxW) cut--;
        if (cur) { lines.push(cur); cur = ""; }
        lines.push(piece.slice(0, cut)); piece = piece.slice(cut);
      }
      const next = cur ? `${cur} ${piece}` : piece;
      if (width(f, next, size, w) <= maxW) cur = next; else { if (cur) lines.push(cur); cur = piece; }
    }
    lines.push(cur);
  }
  return lines.length ? lines : [""];
}

/**
 * Paragraph line breaking that looks at the whole paragraph (not word by word): it picks the breaks that keep every line's gaps closest to even, so
 * justified text has no tight line beside a loose one. Falls back to the greedy wrap when a single word is wider than the column.
 */
function wrapEven(f: Fonts, text: string, size: number, w: W, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length < 3) { out.push(...wrap(f, para, size, w, maxW)); continue; }
    const ww = words.map((x) => width(f, x, size, w));
    if (ww.some((x) => x > maxW)) { out.push(...wrap(f, para, size, w, maxW)); continue; }
    const gap = pick(f, "a", w).widthOfTextAtSize(" ", size) * WORD_GAP;
    const n = words.length;
    const best: number[] = Array(n + 1).fill(Infinity), from: number[] = Array(n + 1).fill(0);
    best[0] = 0;
    for (let j = 1; j <= n; j++) {
      let lineW = 0;
      for (let i = j - 1; i >= 0; i--) {
        lineW += ww[i]! + (i < j - 1 ? gap : 0);
        const last = j === n, gaps = j - i - 1;
        if (lineW - gaps * gap * 0.08 > maxW) break; // a line may tighten its gaps by up to 8%; stretch cost grows with the cube so the gaps come out even
        const slack = maxW - lineW;
        if (last && slack < 0) continue; // the last line is never squeezed
        let cost: number;
        if (last) cost = 0;
        else if (gaps === 0) cost = 6e4; // one word alone on a line
        else { const stretch = slack / gaps / gap; cost = Math.abs(stretch) ** 3 * 1000 + (stretch > MAX_STRETCH - 1 ? 2e4 : 0); }
        if (best[i]! + cost < best[j]!) { best[j] = best[i]! + cost; from[j] = i; }
      }
    }
    if (!Number.isFinite(best[n]!)) { out.push(...wrap(f, para, size, w, maxW)); continue; }
    const lines: string[] = []; let j = n;
    while (j > 0) { const i = from[j]!; lines.unshift(words.slice(i, j).join(" ")); j = i; }
    out.push(...lines);
  }
  return out.length ? out : [""];
}

function link(doc: PDFDocument, page: PDFPage, x: number, y: number, w: number, h: number, url: string) {
  const a = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [x, y, x + w, y + h], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: PDFString.of(url) } }));
  const prev = page.node.get(PDFName.of("Annots"));
  const list = prev ? (doc.context.lookup(prev) as unknown as { push: (r: unknown) => void } | undefined) : undefined;
  if (list && typeof list.push === "function") list.push(a); else page.node.set(PDFName.of("Annots"), doc.context.obj([a]));
}

/**
 * The single Scholarly front page: masthead, journal title block (title, numbered authors, affiliations, keywords; the abstract is left to the author's own PDF) and the record details
 * (identifiers, version, status, review, licence, certificates, checksum, ORCID iDs, how to cite, QR and the statement of what was added).
 * It carries everything the former cover and record sheet carried, on one page. The type scale is chosen so the whole page fits; only if the
 * record details cannot fit even at the smallest readable size does the remainder continue on a second page, so nothing is ever cut.
 */
async function drawFront(doc: PDFDocument, f: Fonts, d: StampData) {
  const [PW, PH] = A4;
  const MX = 44, TW = PW - 2 * MX, BOT = 38, TOP = PH - 30;
  const logo = await doc.embedPng(bytes(logoPngBase64));
  const ordered = orderTeacherFirst(d.authors, (a) => a.affiliation);
  const affs = numberAffiliations(ordered, (a) => a.affiliation);
  const issue = journalIssueLine(d.publishedAt ?? d.generatedAt);
  const host = d.articleUrl.replace(/^https?:\/\//, "").split("/")[0] ?? "";
  const COLS = 3, GAP = 14, CW = (TW - GAP * (COLS - 1)) / COLS;

  const pass = (k: number, dry: boolean): boolean => {
    let page: PDFPage | null = dry ? null : doc.addPage(A4);
    let y = TOP; let spilled = false;
    const S = (n: number) => n * k;
    const text = (t: string, x: number, yy: number, size: number, w: W = "regular", color = INK) => { if (page) page.drawText(t, { x, y: yy, size, font: pick(f, t, w), color }); };
    const center = (t: string, yy: number, size: number, w: W = "regular", color = INK) => text(t, (PW - width(f, t, size, w)) / 2, yy, size, w, color);
    const rule = (yy: number, thickness: number, color = INK) => { if (page) page.drawLine({ start: { x: MX, y: yy }, end: { x: PW - MX, y: yy }, thickness, color }); };
    const lnk = (x: number, yy: number, w: number, h: number, url: string) => { if (page) link(doc, page, x, yy, w, h, url); };
    const room = (h: number) => { if (y - h < BOT) { spilled = true; if (!dry) page = doc.addPage(A4); y = PH - 48; } };

    // Band, then masthead: seal, wordmark, journal subtitle on a gold rule; the site address on the right.
    if (page) page.drawRectangle({ x: 0, y: PH - 9, width: PW, height: 9, color: OX });
    const seal = 46, tx = MX + seal + 12;
    if (page) page.drawImage(logo, { x: MX, y: y - seal, width: seal, height: seal / LOGO_ASPECT });
    text(PLATFORM_NAME, tx, y - 24, 25, "bold", INK);
    let sub = 8.5; while (sub > 5.5 && width(f, JOURNAL_SUBTITLE.toUpperCase(), sub, "bold") > TW - seal - 12 - 130) sub -= 0.25;
    text(JOURNAL_SUBTITLE.toUpperCase(), tx, y - 38, sub, "bold", GOLD_INK);
    text(host, PW - MX - width(f, host, 9, "bold"), y - 16, 9, "bold", MUTED);
    text(issue, PW - MX - width(f, issue, 8, "regular"), y - 29, 8, "regular", MUTED);
    y -= seal + 8; rule(y, 0.9, GOLD); y -= 12;

    if (d.status === "RETRACTED") {
      if (page) page.drawRectangle({ x: MX, y: y - 18, width: TW, height: 18, color: rgb(0.99, 0.92, 0.92) });
      text("THIS RECORD HAS BEEN RETRACTED. It remains public so readers can see what was withdrawn and why.", MX + 6, y - 12.5, 8, "bold", RED);
      y -= 26;
    } else if (d.status === "CORRECTED") {
      text("This record has been corrected after publication. See the notices on its Scholarly page.", MX, y - 9, 8, "bold", MUTED);
      y -= 18;
    }
    y -= S(8);

    // Eyebrow and title: left-aligned, bold serif, sentence case as submitted.
    text(`${d.recordType.toUpperCase()}  \u00B7  PUBLISHED ARTICLE`, MX, y - 8, 8, "bold", OX); y -= S(22);
    const tsz = S(d.title.length > 160 ? 15 : d.title.length > 90 ? 18 : 21);
    for (const ln of wrap(f, d.title, tsz, "bold", TW).slice(0, 7)) { room(tsz * 1.25); text(ln, MX, y - tsz, tsz, "bold"); y -= tsz * 1.25; }
    y -= S(8);
    if (page) page.drawRectangle({ x: MX, y: y - 2.5, width: 44, height: 2.5, color: GOLD });
    y -= S(16);

    // Authors: teacher first, one per line, numbered 1, 2, 3.
    const SZ = S(11.5);
    ordered.forEach((a, i) => {
      room(SZ * 1.55);
      const num = `${i + 1}`;
      text(num, MX, y - SZ, SZ, "bold", OX);
      text(a.name, MX + 18, y - SZ, SZ, "bold");
      if (a.supervisor) text("Scientific Supervisor", MX + 18 + width(f, a.name, SZ, "bold") + 8, y - SZ, S(8), "regular", MUTED);
      y -= SZ * 1.55;
    });
    y -= S(3);
    const AS = S(8.5);
    for (const g of affs) {
      const label = g.numbers.join(",");
      const lw = Math.max(18, width(f, label, S(7), "bold") + 4);
      const lines = wrap(f, g.text, AS, "regular", TW - lw);
      room(AS * 1.35 * lines.length);
      text(label, MX, y - AS, S(7), "bold", OX);
      for (const ln of lines) { text(ln, MX + lw, y - AS, AS, "regular", MUTED); y -= AS * 1.35; }
    }
    const described = ordered.filter((a) => a.description?.trim());
    if (described.length) {
      const ds = S(8.5);
      y -= S(11); room(S(14) + ds * 3); text("ABOUT THE AUTHORS", MX, y - S(6), S(6.2), "bold", OX); y -= S(12);
      for (const a of described) {
        room(ds * 2.8); text(a.name, MX, y - ds, ds, "bold"); y -= ds * 1.4;
        for (const para of a.description!.trim().split(/\n+/))
          for (const ln of wrap(f, para, ds, "regular", TW)) { room(ds * 1.35); text(ln, MX, y - ds, ds, "regular", MUTED); y -= ds * 1.35; }
        y -= S(4);
      }
    }
    y -= S(4); rule(y, 0.5, RULE); y -= S(12);

    // Record details (left, two columns) beside the QR code (right).
    const QS = 92, CWL = (TW - QS - 24 - GAP) / 2;
    type Cell = { label: string; value: string; size?: number; url?: string; w?: W };
    const cellH = (c: Cell, cw = CWL) => { const size = S(c.size ?? 8.5); return S(11) + wrap(f, c.value, size, c.w ?? "regular", cw).length * (size + S(2.5)) + S(5); };
    const drawCell = (c: Cell, x: number, top: number, cw = CWL) => {
      const size = S(c.size ?? 8.5); let cy = top;
      text(c.label.toUpperCase(), x, cy - S(6), S(6.2), "bold", MUTED); cy -= S(11);
      for (const ln of wrap(f, c.value, size, c.w ?? "regular", cw)) {
        text(ln, x, cy - size + S(1.5), size, c.w ?? "regular", c.url ? OX : INK);
        if (c.url) lnk(x, cy - size, Math.min(width(f, ln, size, c.w ?? "regular"), cw), size + 3, c.url);
        cy -= size + S(2.5);
      }
    };
    const cells: Cell[] = [
      { label: "Scholarly ID", value: d.scholarpressId, size: 12, w: "bold", url: d.articleUrl },
      { label: "Version", value: d.versionIdentifier ? `${d.version}  \u00B7  ${d.versionIdentifier}` : d.version },
      { label: "Published", value: fmtDate(d.publishedAt) },
      { label: "Status", value: STATUS_LABEL[d.status] ?? d.status },
      ...(d.legacyId ? [{ label: "Previous ID", value: d.legacyId }] : []),
      { label: "DOI", value: d.doi ? `https://doi.org/${d.doi}` : "Not registered", ...(d.doi ? { url: `https://doi.org/${d.doi}` } : {}) },
      { label: "Record type", value: d.recordType },
      { label: "Review", value: d.reviewStatement },
      ...(d.license ? [{ label: "Licence", value: d.license }] : []),
    ];
    const rowsH: number[] = [];
    for (let i = 0; i < cells.length; i += 2) rowsH.push(Math.max(...cells.slice(i, i + 2).map((c) => cellH(c))));
    const gridH = rowsH.reduce((a, h) => a + h, 0);
    room(Math.max(gridH, QS + 22));
    const top0 = y;
    let gy = y;
    for (let i = 0, r = 0; i < cells.length; i += 2, r++) {
      cells.slice(i, i + 2).forEach((c, j) => drawCell(c, MX + j * (CWL + GAP), gy));
      gy -= rowsH[r]!;
    }
    const qx = PW - MX - QS;
    if (page) {
      if (page) page.drawRectangle({ x: qx - 4, y: top0 - QS - 8, width: QS + 8, height: QS + 8, borderColor: RULE, borderWidth: 0.6, color: rgb(1, 1, 1) });
      const qr = qrcode(0, "M"); qr.addData(d.articleUrl); qr.make();
      const n = qr.getModuleCount(), cell = QS / n;
      for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) page.drawRectangle({ x: qx + c * cell, y: top0 - 4 - QS + (n - 1 - r) * cell, width: cell, height: cell, color: INK });
    }
    lnk(qx, top0 - QS - 4, QS, QS, d.articleUrl);
    const qcap = wrap(f, `Scan to verify this record on ${host}`, S(7), "regular", QS + 8);
    qcap.forEach((ln, i) => text(ln, qx - 4, top0 - QS - 18 - i * S(9), S(7), "regular", MUTED));
    y -= Math.max(gridH, QS + 34) + S(4); rule(y, 0.5, RULE); y -= S(12);

    // Keywords only. The abstract is deliberately not repeated here: the author's own PDF that follows this page already carries it,
    // and printing it on both pages made every download show two abstracts.
    const BS = S(9.3);
    if (d.keywords && d.keywords.length) {
      const label = "Keywords:", lw = width(f, label, BS, "bold") + 5;
      const kl = wrap(f, d.keywords.join(", "), BS, "regular", TW - lw);
      room(BS * 1.4 * Math.min(kl.length, 2));
      text(label, MX, y - BS, BS, "bold", OX);
      for (const ln of kl) { room(BS * 1.4); text(ln, MX + lw, y - BS, BS, "regular"); y -= BS * 1.4; }
    }
    y -= S(8);

    // Certificates, checksum, ORCID iDs, citation: nothing is dropped.
    const certs = d.certificates.slice(0, 10);
    const certText = (c: StampCertificate) => `${CERT_LABEL[c.type] ?? c.type}, ${c.recipient}${c.status !== "VALID" ? ` (${c.status.toLowerCase()})` : ""}`;
    if (certs.length === 0) { room(cellH({ label: "Certificates", value: "None issued for this record" }, TW)); drawCell({ label: "Certificates", value: "None issued for this record" }, MX, y, TW); y -= cellH({ label: "Certificates", value: "None issued for this record" }, TW); }
    else {
      room(S(14)); text("CERTIFICATES", MX, y - S(6), S(6.2), "bold", MUTED); y -= S(11);
      const ch = (c: StampCertificate) => S(11) + wrap(f, certText(c), S(7), "regular", CW).length * S(9) + S(4);
      for (let i = 0; i < certs.length; i += COLS) {
        const rc = certs.slice(i, i + COLS), h = Math.max(...rc.map(ch));
        room(h);
        rc.forEach((c, j) => {
          const x = MX + j * (CW + GAP);
          text(c.id, x, y - S(8.5), S(8.5), "bold", OX); lnk(x, y - S(10.5), Math.min(width(f, c.id, S(8.5), "bold"), CW), S(12), c.url);
          let cy = y - S(11);
          for (const ln of wrap(f, certText(c), S(7), "regular", CW)) { text(ln, x, cy - S(7), S(7), "regular", MUTED); cy -= S(9); }
        });
        y -= h;
      }
      if (d.certificates.length > 10) { room(S(10)); text(`and ${d.certificates.length - 10} more, listed on the Scholarly page`, MX, y - S(7), S(7), "regular", MUTED); y -= S(11); }
    }
    y -= S(5);
    const shaSize = S(6.8);
    room(S(11) + shaSize + 4);
    text("FILE SHA-256 (ORIGINAL FILE)", MX, y - S(6), S(6.2), "bold", MUTED); y -= S(11);
    for (const ln of wrap(f, d.fileSha256, shaSize, "regular", TW)) { text(ln, MX, y - shaSize + 1.5, shaSize, "regular"); y -= shaSize + S(2.5); }
    y -= S(3);

    const orc = d.authors.filter((a) => a.orcid);
    if (orc.length) {
      const os = S(7);
      for (const a of orc.slice(0, 12)) {
        const t = `${a.name}: https://orcid.org/${a.orcid}`;
        for (const ln of wrap(f, t, os, "regular", TW)) { room(os + 3); text(ln, MX, y - os, os, "regular", MUTED); lnk(MX, y - os - 1, Math.min(width(f, ln, os, "regular"), TW), os + 3, `https://orcid.org/${a.orcid}`); y -= os + S(2.5); }
      }
      room(os + 3); text("ORCID iDs shown here were verified through ORCID sign-in.", MX, y - os, os, "regular", MUTED); y -= os + S(5);
    }
    if (d.citation) {
      y -= S(3);
      const cs = S(8);
      room(S(11) + cs * 1.4); text("CITE AS", MX, y - S(6), S(6.2), "bold", OX); y -= S(11);
      for (const ln of wrap(f, d.citation, cs, "regular", TW)) { room(cs * 1.4); text(ln, MX, y - cs, cs, "regular"); y -= cs * 1.35; }
      y -= S(5);
    }
    const note = [
      d.sourceKind === "docx"
        ? "The manuscript was uploaded as a Word file. The pages after this one are a text rendering of it (pictures are included; complex layout is simplified); the original Word file is kept unchanged on the Scholarly page."
        : "The pages after this one are the author\u2019s PDF, unchanged except for the one-line stamp in the left margin.",
      "This page and the margin stamp were added by Scholarly. They are not part of the manuscript. A certificate ID can be checked at the verification address behind it. Prepared " + fmtDate(d.generatedAt) + ".",
    ].join(" ");
    const ns = S(7.2);
    const noteLines = wrap(f, note, ns, "regular", TW);
    room(noteLines.length * (ns + 2.2) + 4); rule(y, 0.5, RULE); y -= 6;
    for (const ln of noteLines) { text(ln, MX, y - ns, ns, "regular", MUTED); y -= ns + 2.2; }
    if (page) {
      page.drawRectangle({ x: 0, y: 0, width: PW, height: 24, color: OX });
      const l = d.articleUrl.replace(/^https?:\/\//, ""), r = "Downloaded copy  \u00B7  ID stamped on every page";
      page.drawText(l, { x: MX, y: 8.5, size: 8, font: pick(f, l, "bold"), color: rgb(1, 1, 1) });
      page.drawText(r, { x: PW - MX - width(f, r, 8, "regular"), y: 8.5, size: 8, font: pick(f, r, "regular"), color: rgb(1, 1, 1) });
    }
    return spilled;
  };

  for (const k of [1, 0.96, 0.92, 0.88, 0.84, 0.8, 0.76]) if (!pass(k, true)) { pass(k, false); return; }
  pass(0.76, false);
}

/** One line up the left margin of a page, in the manner of arXiv. Pages that are rotated are left alone. */
function stampMargin(page: PDFPage, f: Fonts, d: StampData) {
  if (page.getRotation().angle % 360 !== 0) return;
  const t = `${PLATFORM_NAME}:${d.scholarpressId}  v${d.version}  ${fmtDate(d.publishedAt)}  ${d.articleUrl.replace(/^https?:\/\//, "")}`;
  const { x, y } = page.getCropBox();
  page.drawText(t, { x: x + 20, y: y + 36, size: 7, font: pick(f, t, "regular"), color: rgb(0.45, 0.45, 0.5), rotate: degrees(90) });
}

/** Make the section structure of a Word manuscript visible: Abstract, Introduction and the other main headings become bold headings,
 *  and Keywords (a line, or a heading followed by one keyword per line) become one horizontal comma-separated line. level -1 marks that line. */
function normalizeBlocks(blocks: DocxBlock[]): DocxBlock[] {
  const out: DocxBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.kind === "img") { out.push(b); continue; }
    const inline = b.kind !== "h" ? KEYWORDS_INLINE_RE.exec(b.text.trim()) : null;
    if (inline) { out.push({ kind: "p", level: -1, text: inline[1]!.replace(/\s*[\n|]+\s*/g, ", ").replace(/[.,;\s]+$/, "") }); continue; }
    if (/^keywords?\s*[:.]?$/i.test(b.text.trim()) && b.kind !== "row") {
      const items: string[] = [];
      while (i + 1 < blocks.length && (blocks[i + 1]!.kind === "li" || blocks[i + 1]!.kind === "p") && blocks[i + 1]!.text.length <= 120 && !looksLikeSection(blocks[i + 1]!.text) && items.length < 40) { i++; items.push(blocks[i]!.text.replace(/^[\u2022\-–•\s]+/, "").replace(/[,;\s]+$/, "")); if (items.join(", ").length > 160 || /[.]$/.test(blocks[i]!.text.trim())) break; }
      if (items.length) { out.push({ kind: "p", level: -1, text: items.join(", ") }); continue; }
    }
    if (b.kind === "p" && looksLikeSection(b.text)) { out.push({ kind: "h", level: 3, text: b.text.trim().replace(/[:.]$/, "") }); continue; }
    out.push(b);
  }
  return out;
}

/** Draw one wrapped line word by word (a word space cannot be widened inside an embedded font), with letter spacing; non-final lines of a paragraph are justified when that keeps word gaps natural (never stretched into rivers). Also used, unjustified, for table cells, captions, headings and keywords so every line shares one rhythm. */
const put = (page: PDFPage, f: Fonts, t: string, x: number, y: number, size: number, w: W = "regular", color = INK) => drawLine(page, f, t, x, y, size, w, 0, false, color);
function drawLine(page: PDFPage, f: Fonts, t: string, x: number, y: number, size: number, w: W, maxW: number, justify: boolean, color = INK) {
  const font = pick(f, t, w);
  const words = t.split(" ").filter(Boolean);
  const track = size * TRACK;
  const space = font.widthOfTextAtSize(" ", size) * WORD_GAP;
  const ww = words.map((x2) => font.widthOfTextAtSize(x2, size) + [...x2].length * track);
  let gap = space;
  if (justify && words.length > 1) {
    const g = (maxW - ww.reduce((a, b2) => a + b2, 0)) / (words.length - 1);
    if (g >= space * 0.92 && g <= space * MAX_STRETCH) gap = g;
  }
  page.pushOperators(setCharacterSpacing(track));
  let cx = x;
  words.forEach((word, i) => { page.drawText(word, { x: cx, y, size, font, color }); cx += ww[i]! + gap; });
  page.pushOperators(setCharacterSpacing(0));
}

/** Text rendering of a Word manuscript set like a journal page: 1-inch margins, 10.5 pt body on a 16 pt line, justified paragraphs, a heading
 *  hierarchy that never strands a heading at the foot of a page, no single-line widows or orphans, hanging indents for lists and references,
 *  and a running head. */
async function drawText(doc: PDFDocument, f: Fonts, d: StampData, blocks: DocxBlock[]) {
  const [PW, PH] = A4;
  const MX = 78, TOP = PH - 80, BOT = 78, TW = PW - 2 * MX;
  const BODY = 10.5, LEAD = 17.5, PARA = 9;
  const firstPage = doc.getPageCount();
  let page = doc.addPage(A4); let y = TOP;
  let atTop = true;
  const newPage = () => { page = doc.addPage(A4); y = TOP; atTop = true; };
  blocks = normalizeBlocks(blocks);
  // Consecutive table rows become one table block (rows separated by newline, cells by "  |  ").
  blocks = blocks.reduce<DocxBlock[]>((acc, b) => {
    const last = acc[acc.length - 1];
    if (b.kind === "row" && last && last.kind === "row") last.text += `\n${b.text}`; else acc.push(b.kind === "row" ? { ...b } : b);
    return acc;
  }, []);
  const need = (h: number) => { if (y - h < BOT) { if (doc.getPageCount() > 450) return false; newPage(); } return true; };

  /** Lay out wrapped lines with widow/orphan control; `first` and `rest` are the column widths of the first and the following lines (hanging indents). */
  const flow = (lines: string[], x: number, size: number, w: W, lead: number, justify: boolean, xRest = x, color = INK): boolean => {
    let i = 0;
    while (i < lines.length) {
      let avail = Math.floor((y - BOT) / lead);
      const left = lines.length - i;
      if (avail < Math.min(left, 2) || (left <= 3 && avail < left && avail < 2)) { if (doc.getPageCount() > 450) return false; newPage(); avail = Math.floor((y - BOT) / lead); }
      let take = Math.min(left, avail);
      if (left > take && left - take === 1 && take > 2) take--; // never leave one line alone on the next page
      for (let k = 0; k < take; k++) {
        const ln = lines[i + k]!; const lx = i + k === 0 ? x : xRest;
        const last = i + k === lines.length - 1;
        drawLine(page, f, ln, lx, y - size, size, w, TW - (lx - MX), justify && !last, color);
        y -= lead;
      }
      atTop = false; i += take;
      if (i < lines.length) newPage();
    }
    return true;
  };
  const hang = (text: string, size: number, w: W, firstW: number, restW: number) => {
    const first = wrap(f, text, size, w, firstW);
    if (first.length < 2) return first;
    const rest = wrap(f, first.slice(1).join(" "), size, w, restW);
    return [first[0]!, ...rest];
  };

  let inRefs = false;
  // Figure and table captions: smaller grey type under a figure and above a table, kept on the page with what they describe.
  const CS = 9, CL = 12.5;
  const isCaption = (x: DocxBlock | undefined) => !!x && x.kind === "p" && x.level !== -1 && x.text.length <= 600 && CAPTION_RE.test(x.text);
  const CI = 9; // caption inset: text sits beside a gold bar
  const captionLines = (x: DocxBlock) => wrap(f, x.text, CS, "regular", TW - CI - 6);
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi]!; const nxt = blocks[bi + 1];
    if (b.kind === "p" && b.level === -1) { // Keywords: a tinted panel with a gold edge, like the website reader's keyword box
      const label = "Keywords:", lw = width(f, label, BODY, "bold") + 5, IN = 10;
      const kl = wrap(f, b.text, BODY, "regular", TW - lw - 2 * IN);
      const bh = kl.length * LEAD + 10;
      if (!need(bh + 4)) break;
      page.drawRectangle({ x: MX, y: y - bh, width: TW, height: bh, color: WASH });
      page.drawRectangle({ x: MX, y: y - bh, width: 2, height: bh, color: GOLD });
      put(page, f, label, MX + IN, y - 5 - BODY, BODY, "bold");
      kl.forEach((ln, i) => put(page, f, ln, MX + IN + lw, y - 5 - BODY - i * LEAD, BODY));
      y -= bh + PARA + 2; atTop = false; continue;
    }
    if (b.kind === "img") { // A picture from the Word file (PNG or JPEG), scaled to the text width; other formats are skipped.
      try {
        const m = /^data:image\/([a-z+]+);base64,(.+)$/.exec(b.src ?? "");
        if (m && (m[1] === "png" || m[1] === "jpeg" || m[1] === "jpg")) {
          const raw = bytes(m[2]!);
          const img = m[1] === "png" ? await doc.embedPng(raw) : await doc.embedJpg(raw);
          const sc = Math.min(1, TW / img.width, 340 / img.height);
          const w = img.width * sc, h = img.height * sc;
          const withCap = isCaption(nxt) && !/^table/i.test(nxt!.text) ? captionLines(nxt!).length * CL + 6 : 0;
          if (!need(h + 14 + withCap)) break;
          y -= 4;
          page.drawImage(img, { x: MX + (TW - w) / 2, y: y - h, width: w, height: h });
          y -= h + 14; atTop = false;
        }
      } catch { /* an unreadable picture is skipped; the text is unaffected */ }
      continue;
    }
    if (b.kind === "row") { // A real table: bordered cells, columns sized by content, first row as a header, rows kept whole across pages.
      const rowsT = b.text.split("\n").map((r) => r.split("  |  "));
      const n = Math.max(...rowsT.map((r) => r.length));
      const FS = n > 6 ? 7.5 : 9, PAD = 8, lead = FS * 1.55;
      const weights = Array.from({ length: n }, (_, c) => Math.max(6, Math.min(40, Math.max(...rowsT.map((r) => (r[c] ?? "").length)))));
      // Every column is at least as wide as its longest word (plus padding), so no word is broken; the rest is shared by content length.
      const minW = Array.from({ length: n }, (_, c) => Math.max(...rowsT.map((r, ri) => Math.max(0, ...(r[c] ?? "").split(/\s+/).map((wd) => width(f, wd, FS, ri === 0 && rowsT.length > 1 ? "bold" : "regular")))) ) + 2 * PAD + 2);
      const minSum = minW.reduce((a, x) => a + x, 0);
      const free = Math.max(0, TW - minSum), wsum = weights.reduce((a, x) => a + x, 0);
      const colW = minW.map((m, c) => (minSum > TW ? (TW * m) / minSum : m + (free * weights[c]!) / wsum));
      let stop = false;
      y -= 4;
      rowsT.forEach((r, ri) => {
        if (stop) return;
        const head = ri === 0 && rowsT.length > 1, rw: W = head ? "bold" : "regular";
        const cellLines = Array.from({ length: n }, (_, c) => wrap(f, r[c] ?? "", FS, rw, colW[c]! - 2 * PAD));
        const h = Math.max(...cellLines.map((l) => l.length)) * lead + 2 * PAD;
        if (!need(h)) { stop = true; return; }
        let x = MX;
        cellLines.forEach((lines, c) => {
          page.drawRectangle({ x, y: y - h, width: colW[c]!, height: h, borderColor: CELL, borderWidth: 0.5, ...(head ? { color: WASH } : ri % 2 === 0 ? { color: WASH2 } : {}) });
          lines.forEach((ln, i) => put(page, f, ln, x + PAD, y - PAD - FS - i * lead + 1.5, FS, rw));
          x += colW[c]!;
        });
        if (head) page.drawLine({ start: { x: MX, y: y - h }, end: { x: MX + TW, y: y - h }, thickness: 1.2, color: GOLD });
        y -= h;
      });
      y -= 14; atTop = false; if (stop) break; continue;
    }
    if (b.kind === "h") {
      const size = b.level <= 3 ? 14 : b.level === 4 ? 12 : 10.5;
      const before = b.level <= 3 ? 28 : b.level === 4 ? 13 : 9;
      const lead = size * 1.35;
      const lines = wrap(f, b.text, size, "bold", TW);
      inRefs = /^(references?|bibliography)\b/i.test(b.text.trim());
      // Keep the heading with at least two lines of what follows.
      if (!atTop && y - (before + lines.length * lead + 6 + LEAD * 2 + (nxt?.kind === "h" ? 48 : 0)) < BOT) newPage();
      if (!atTop) y -= before;
      // Section headings: a hairline across the column with a short gold segment at its start (the website reader's signature rule).
      if (b.level <= 3 && !atTop && blocks[bi - 1]?.kind !== "h") { const ry = y + 13; page.drawLine({ start: { x: MX, y: ry }, end: { x: MX + TW, y: ry }, thickness: 0.5, color: RULE }); page.drawLine({ start: { x: MX, y: ry }, end: { x: MX + 30, y: ry }, thickness: 1.8, color: GOLD }); }
      for (const ln of lines) { if (!need(lead)) break; put(page, f, ln, MX, y - size, size, "bold", b.level === 4 ? ACCENT : INK); y -= lead; }
      if (b.level <= 3) y -= 5; else y -= 4;
      atTop = false; continue;
    }
    if (b.kind === "li") {
      const ind = 16 + b.level * 16;
      const lines = wrap(f, b.text, BODY, "regular", TW - ind);
      if (!need(LEAD * Math.min(lines.length, 2))) break;
      const startY = y, startPage = page;
      if (!flow(lines, MX + ind, BODY, "regular", LEAD - 1, false)) break;
      if (page === startPage) { const mark = b.level % 2 ? "\u2013" : "\u2022"; page.drawText(mark, { x: MX + ind - 11, y: startY - BODY, size: BODY, font: pick(f, mark, "bold"), color: ACCENT }); }
      y -= 3; continue;
    }
    if (!inRefs && isCaption(b)) {
      const lines = captionLines(b);
      const isTable = /^table/i.test(b.text);
      // A table caption stays with the first rows of its table.
      if (!need(lines.length * CL + (isTable && nxt?.kind === "row" ? 64 : 4))) break;
      const m = CAPTION_RE.exec(b.text)!;
      const labelText = b.text.slice(0, b.text.length - m[3]!.length).trimEnd();
      page.drawRectangle({ x: MX, y: y - lines.length * CL + 2.5, width: 1.8, height: lines.length * CL - 2.5, color: GOLD });
      lines.forEach((ln, i) => {
        if (i === 0 && ln.startsWith(labelText)) {
          const lw = width(f, labelText, CS, "bold") + width(f, " ", CS, "regular") * 2.2;
          put(page, f, labelText, MX + CI, y - CS, CS, "bold");
          const rest = ln.slice(labelText.length).trimStart();
          if (rest) put(page, f, rest, MX + CI + lw, y - CS, CS, "regular", MUTED);
        } else put(page, f, ln, MX + CI, y - CS, CS, "regular", MUTED);
        y -= CL;
      });
      y -= isTable ? 4 : 10; atTop = false; continue;
    }
    // Paragraph (or a reference entry, set smaller with a hanging indent).
    if (inRefs) {
      const RS = 9.5, hangW = 18;
      if (!flow(hang(b.text, RS, "regular", TW, TW - hangW), MX, RS, "regular", RS * 1.48, false, MX + hangW)) break;
      y -= 4; continue;
    }
    if (!flow(wrapEven(f, b.text, BODY, "regular", TW), MX, BODY, "regular", LEAD, true)) break;
    y -= PARA;
  }
  // Running head on every page of the text: short title, with a hairline beneath.
  const pages = doc.getPages().slice(firstPage);
  let short = d.title; let sz = 7.5;
  while (short.length > 12 && width(f, short, sz, "regular") > TW) short = short.slice(0, -2).trimEnd();
  if (short !== d.title) short = short.replace(/[\s,;:.-]+$/, "") + "\u2026";
  for (const p of pages) {
    p.drawText(short, { x: PW / 2 - width(f, short, sz, "regular") / 2, y: PH - 46, size: sz, font: pick(f, short, "regular"), color: MUTED });
    p.drawLine({ start: { x: MX, y: PH - 52 }, end: { x: PW - MX, y: PH - 52 }, thickness: 0.4, color: RULE });
  }
}

/** A Word manuscript as a plain text-rendering PDF, for deposit (Zenodo takes a PDF). No Scholarly cover, record sheet or margin stamp is added,
 *  so the deposited file is just the manuscript text. Same input gives the same bytes (dates come from `d.generatedAt`). */
export async function renderDocxAsPdf(d: StampData, docxBlocks: DocxBlock[]): Promise<Uint8Array> {
  if (!docxBlocks.some((b) => b.text.trim())) throw new Error("The Word manuscript has no readable text to convert to PDF");
  const out = await PDFDocument.create();
  const f = await loadFonts(out);
  out.setTitle(d.title); out.setAuthor(d.authors.map((a) => a.name).join(", ")); out.setProducer(PLATFORM_NAME); out.setCreator(PLATFORM_NAME);
  const gen = new Date(d.generatedAt); if (Number.isFinite(gen.getTime())) { out.setCreationDate(gen); out.setModificationDate(gen); }
  await drawText(out, f, d, docxBlocks);
  const all = out.getPages();
  all.forEach((p, i) => {
    const t = `${i + 1} / ${all.length}`;
    const { x, y, width: cw } = p.getCropBox();
    p.drawText(t, { x: x + cw / 2 - f.regular.widthOfTextAtSize(t, 8.5) / 2, y: y + 30, size: 8.5, font: f.regular, color: rgb(0.25, 0.25, 0.28) });
  });
  return out.save({ useObjectStreams: false });
}

/** `reflow`: a PDF manuscript is set again from `docxBlocks` (its text, tables and pictures as found in the PDF) instead of its own pages being copied in. */
export async function renderStampedArticle(d: StampData, source: Uint8Array, docxBlocks?: DocxBlock[], opts: { reflow?: boolean } = {}): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const f = await loadFonts(out);
  out.setTitle(d.title); out.setAuthor(d.authors.map((a) => a.name).join(", ")); out.setSubject(`${PLATFORM_NAME} ${d.scholarpressId} v${d.version}`);
  out.setKeywords([d.scholarpressId, ...(d.doi ? [d.doi] : [])]); out.setProducer(PLATFORM_NAME); out.setCreator(PLATFORM_NAME);
  const gen = new Date(d.generatedAt); if (Number.isFinite(gen.getTime())) { out.setCreationDate(gen); out.setModificationDate(gen); }

  await drawFront(out, f, d); // one Scholarly page (cover and record sheet combined)
  const front = out.getPageCount();

  if (d.sourceKind === "pdf" && !(opts.reflow && docxBlocks)) {
    let src: PDFDocument;
    try { src = await PDFDocument.load(source); } catch { throw new Error("The PDF could not be read to add the record sheet. It may be encrypted or damaged."); }
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const p of copied) out.addPage(p);
  } else {
    await drawText(out, f, d, docxBlocks ?? []);
  }
  for (const p of out.getPages().slice(front)) stampMargin(p, f, d);
  // Page numbers, bottom right of every page.
  const all = out.getPages();
  all.forEach((p, i) => {
    if (p.getRotation().angle % 360 !== 0 || i < front) return; // the front page carries its own footer bar
    const t = `Page ${i + 1} of ${all.length}`;
    const { x, y, width: cw } = p.getCropBox();
    p.drawText(t, { x: x + cw - 36 - f.regular.widthOfTextAtSize(t, 8.5), y: y + 18, size: 8.5, font: f.regular, color: rgb(0.25, 0.25, 0.28) });
  });
  return out.save({ useObjectStreams: false });
}


/**
 * Affiliations written in the Word manuscript itself, e.g. "1. LECTURER, INTERNATIONAL MEDICAL FACULTY, ..." and "2,3,4, STUDENTS, ...", found in the
 * opening blocks before Abstract/Introduction. Returns author number (1-based) -> affiliation text. Used only to fill authors whose record has none.
 */
export function docxAffiliations(blocks: DocxBlock[], authorCount: number): Map<number, string> {
  const out = new Map<number, string>();
  const tidy = (t: string) => { const x = t.trim().replace(/[.\s]+$/, ""); return x === x.toUpperCase() ? x.toLowerCase().replace(/(^|[\s,(-])([a-z])/g, (_m, a: string, c: string) => a + c.toUpperCase()) : x; };
  for (const b of blocks.slice(0, 30)) {
    if (b.kind === "img") continue;
    const t = b.text.trim();
    if (/^(\d+\.?\s*)?(abstract|keywords?|introduction)\b/i.test(t)) break;
    const m = /^(\d+(?:\s*,\s*\d+)*)\s*[.,)]*\s*([A-Za-z].{8,})$/.exec(t);
    if (!m || !/,/.test(m[2]!) || looksLikeSection(t)) continue;
    for (const n of m[1]!.split(",").map((x) => Number(x.trim()))) if (n >= 1 && n <= authorCount && !out.has(n)) out.set(n, tidy(m[2]!));
  }
  return out;
}

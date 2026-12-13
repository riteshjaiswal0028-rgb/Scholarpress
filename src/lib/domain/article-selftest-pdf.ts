// The dummy manuscript as a real PDF (pdf-lib). Server and tests only: the admin screen never imports this file.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { AUTHORS, SELFTEST_TITLE_PREFIX, buildSubmissionMeta, manuscriptMarker } from "./article-selftest";

function paragraphs(runId: string): Array<[string, string[]]> {
  const m = manuscriptMarker(runId);
  return [
    ["1. Introduction", [
      `This document (${m}) is a synthetic manuscript produced by the Scholarly self-test. It stands in for a real submission so that every stage of the publishing workflow can be exercised without a person having to write, upload, pay for, review and publish a paper by hand.`,
      "A publishing system has many places where a small change can quietly break an author's experience: a migration that was not applied, a storage bucket that is missing, a certificate that cannot be generated, a status that cannot advance. Testing these by hand is slow and is usually skipped. Testing them automatically, from the first byte of the upload to the last notification, makes such problems visible while they are still cheap to fix.",
    ]],
    ["2. Method", [
      "The self-test creates a throwaway author account, submits this file with complete metadata, settles a test payment, lets automated screening run, invites reviewers who accept and submit reviews, records an editorial decision as an administrator who is not the author, publishes the record, and then inspects the result: the public article page, the downloadable PDF, every certificate, the notifications sent and the audit trail.",
      "Each stage reports what it checked and what it found. A failed check includes a plain explanation of the likely cause and what to do about it. When the run ends, the test article, its files and the throwaway accounts are removed.",
    ]],
    ["3. Results", [
      "There are no research results. The purpose of this section is to give the text extractor, the similarity check and the screening model a realistic amount of ordinary prose to read, so that any fault in reading a multi-page PDF shows up during the test rather than during a real submission.",
      "The manuscript has several pages, numbered headings, a reference list with one resolvable identifier, and plain paragraphs. It contains no instructions to any automated system and no personal data.",
    ]],
    ["4. Discussion", [
      "A passing self-test does not prove the platform is free of defects. It shows that the main path works today, in this environment, with these settings. Branches that depend on unusual input, such as clinical trials, third-party material or revisions after review, still need their own checks.",
      "A failing self-test is more useful than a passing one: it names the stage, the check, the probable cause and the next action.",
    ]],
    ["5. Conclusion", [
      "This synthetic article has served its purpose if the run completes, and equally if it points to a problem that can now be fixed before an author meets it.",
    ]],
  ];
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = []; let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** A real, text-bearing, multi-page PDF. `anonymous` leaves the author names and affiliations out (the copy given to reviewers). */
export async function buildManuscriptPdf(runId: string, opts: { anonymous?: boolean } = {}): Promise<Uint8Array> {
  // Deterministic bytes: the replay step rebuilds the file and must hash identically (pdf-lib otherwise stamps the current time).
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const FIXED = new Date("2026-01-01T00:00:00Z"); pdf.setCreationDate(FIXED); pdf.setModificationDate(FIXED);
  const body = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  pdf.setTitle(`${SELFTEST_TITLE_PREFIX}End-to-End Self-Test Article`); pdf.setProducer("Scholarly self-test"); pdf.setCreator("Scholarly self-test");
  const W = 595, H = 842, M = 64, width = W - M * 2;
  let page = pdf.addPage([W, H]); let y = H - M;
  const ensure = (need: number) => { if (y - need < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const put = (text: string, font: PDFFont, size: number, gap = 4) => {
    for (const l of wrap(text, font, size, width)) { ensure(size + gap); page.drawText(l, { x: M, y: y - size, size, font, color: rgb(0.1, 0.1, 0.1) }); y -= size + gap; }
  };
  const meta = buildSubmissionMeta(runId);
  put(meta.title, bold, 18, 6); y -= 6;
  if (!opts.anonymous) { put(AUTHORS.map((a) => a.full_name).join(", "), body, 11); put([...new Set(AUTHORS.map((a) => a.affiliation))].join("; "), body, 10); }
  else put("Authors omitted for anonymous review.", body, 10);
  y -= 8; put("Abstract", bold, 12, 4); put(meta.abstract, body, 11, 4); y -= 8;
  put(`Keywords: ${meta.keywords.join(", ")}`, body, 10); y -= 10;
  for (const [h, ps] of paragraphs(runId)) { ensure(40); put(h, bold, 13, 5); for (const p of ps) { put(p, body, 11, 4); y -= 4; } y -= 6; }
  // Pad to at least three pages so page handling (and the stamped front page) is exercised.
  while (pdf.getPageCount() < 3) { ensure(H); put("This page is intentionally short so that page handling is exercised.", body, 10); }
  ensure(60); put("References", bold, 13, 5);
  for (const r of meta.references.split("\n")) put(r, body, 10, 3);
  return pdf.save();
}

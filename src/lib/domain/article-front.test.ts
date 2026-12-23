import { describe, expect, it } from "vitest";
import { trimFrontMatter } from "./article-front";
import { structurePdf } from "./pdf-structure";
import { prepareReader } from "../reader";

const abstract = "Background: Anaemia is common in pregnancy. Methods: We reviewed 400 records from one clinic. Results: Prevalence was 41 percent. Conclusion: Screening should start early.";
const rec = { title: "Anaemia in Pregnancy in Osh", authors: ["Amina Karimova", "Ravi Patel"], abstract, keywords: ["anaemia", "pregnancy"] };
const front = "<p>Osh State University</p><h3>Anaemia in Pregnancy in Osh</h3><p>Amina Karimova1, Ravi Patel2</p><h4>1 Osh State University</h4>";
const abs = "<h4>Abstract</h4><p><strong>Background:</strong> Anaemia is common in pregnancy.</p><p><strong>Methods:</strong> We reviewed 400 records from one clinic.</p><p><strong>Results:</strong> Prevalence was 41 percent.</p><p><strong>Conclusion:</strong> Screening should start early.</p>";
const kw = '<p class="ft-kw"><strong>Keywords:</strong> anaemia, pregnancy</p>';
const rest = "<h4>1. Introduction</h4><p>Iron deficiency matters.</p><h5>1.1 Aim</h5><p>To measure it.</p>";
const out = "<h3>1. Introduction</h3><p>Iron deficiency matters.</p><h4>1.1 Aim</h4><p>To measure it.</p>";

describe("trimFrontMatter", () => {
  it("removes the repeated title block, abstract and keywords, and puts headings back on one scale", () => {
    expect(trimFrontMatter(front + abs + kw + rest, rec)).toBe(out);
    expect(trimFrontMatter(out, rec)).toBe(out);
  });
  it("keeps an abstract that differs from the record", () => {
    const other = abs.replace("41 percent", "57 percent");
    const r = trimFrontMatter(front + other + kw + rest, rec);
    expect(r).toContain("Abstract"); expect(r).toContain("57 percent"); expect(r).toContain("Keywords"); expect(r).not.toContain("Amina");
  });
  it("does not take the paper's own Methods for the abstract's", () => {
    const r = trimFrontMatter(abs + "<h4>Methods</h4><p>Records were read by two people independently.</p>", rec);
    expect(r).toBe("<h3>Methods</h3><p>Records were read by two people independently.</p>");
  });
  it("leaves the opening alone when it is not this record's title block, or holds real text", () => {
    const a = "<p>A note from the editor.</p>" + rest; expect(trimFrontMatter(a, { ...rec, title: "Something Else Entirely" })).toContain("A note from the editor");
    const long = `<p>${"Amina Karimova describes the clinic in detail here. ".repeat(20)}</p>` + rest; expect(trimFrontMatter(long, rec)).toContain("describes the clinic");
  });
  it("copes with no sections at all", () => { expect(trimFrontMatter("<p>Anaemia in Pregnancy in Osh</p><p>Only text.</p>", rec)).toBe("<p>Only text.</p>"); });
});

it("a PDF's Symbol-font bullets become a list", () => {
  const line = (str: string, y: number, x = 72) => ({ str, x, y, w: str.length * 5, size: 11 });
  const r = structurePdf([{ width: 600, height: 800, items: [line("Patients were included when they met these conditions at admission to the ward.", 700), line("\uF0B7", 684, 80), line("Aged 18 years or older", 684, 100), line("\uF0B7", 668, 80), line("Stay longer than 48 hours", 668, 100)] }]);
  expect(r.html).toContain("<ul><li>Aged 18 years or older</li><li>Stay longer than 48 hours</li></ul>");
});

it("prepareReader labels the cells of a plain table and leaves merged tables alone", () => {
  const t = (rows: string) => `<figure class="ft-fig ft-fig-table"><div class="ft-table"><table><tbody>${rows}</tbody></table></div></figure>`;
  const plain = prepareReader(t('<tr><th scope="col">Group</th><th scope="col">Mean &lt; "x"</th></tr><tr><td>A</td><td class="num">1</td></tr>')).html;
  expect(plain).toContain('<div class="ft-table ft-grid ft-grid-sm">'); expect(plain).toContain('<td class="num" data-label="Mean &lt; &quot;x&quot;">1</td>');
  const cells = (tag: string, w: string, n: number) => `<tr>${Array.from({ length: n }, () => `<${tag}>${w}</${tag}>`).join("")}</tr>`;
  expect(prepareReader(t(cells("th", "Interpretation", 9) + cells("td", "Significant", 9))).html).toContain("ft-grid-all");
  expect(prepareReader(t(cells("th", "Mean", 6) + cells("td", "4.2", 6))).html).toContain("ft-grid-lg");
  const merged = t('<tr><th scope="col" colspan="2">G</th></tr><tr><td>A</td><td>1</td></tr>'); expect(prepareReader(merged).html).toBe(merged);
});

it("keeps the hyphen of a compound split at a line end, and mends an ordinary word", () => {
  const line = (str: string, y: number) => ({ str, x: 72, y, w: 440, size: 11 });
  const r = structurePdf([{ width: 600, height: 800, items: [line("We recorded every broad-spectrum agent given on the ward and compared broad-", 700), line("spectrum use in the two periods of the study with the total antibiotic consump-", 686), line("tion of the hospital.", 672)] }]);
  expect(r.html).toContain("compared broad-spectrum use"); expect(r.html).toContain("antibiotic consumption of");
});

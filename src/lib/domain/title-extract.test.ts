import { describe, expect, it } from "vitest";
import { pdfLines, tidyTitle, titleFromLines, type TitleLine } from "./title-extract";

const l = (text: string, o: Partial<TitleLine> = {}): TitleLine => ({ text, size: 12, bold: false, center: false, ...o });
const body = "Hospital admissions rose in every district over the study period and the length of stay increased in older adults. ".repeat(4);

describe("titleFromLines", () => {
  it("takes the largest line, not the university above it or the authors below it", () => {
    expect(titleFromLines([
      l("Osh State University", { size: 14, bold: true, center: true }), l("International Medical Faculty", { size: 14, bold: true, center: true }),
      l("Prevalence of Anaemia Among Pregnant Women in Osh", { size: 18, bold: true, center: true }),
      l("Aradhya Chavan1, Aiganysh Abzhaparova2", { center: true }), l("Abstract", { bold: true }), l(body),
    ])).toBe("Prevalence of Anaemia Among Pregnant Women in Osh");
  });
  it("joins a title set over several lines", () => {
    expect(titleFromLines([l("Case Report", { size: 11 }), l("Acute Myocardial Infarction in a Young", { size: 20 }), l("Adult: Diagnosis and Manage-", { size: 20 }), l("ment", { size: 20 }), l("Ravi Patel and John Smith"), l("Abstract"), l(body)]))
      .toBe("Acute Myocardial Infarction in a Young Adult: Diagnosis and Management");
  });
  it("finds a bold title set at body size", () => {
    expect(titleFromLines([l("Original Research Article", { bold: true, center: true }), l("Knowledge of hand hygiene among medical students: a cross-sectional study", { bold: true, center: true }), l("Amina Karimova, Ravi Patel", { center: true }), l("Department of Public Health, Osh State University", { center: true }), l("Abstract", { bold: true }), l(body)]))
      .toBe("Knowledge of hand hygiene among medical students: a cross-sectional study");
  });
  it("does not run a bold label or bold authors into the title", () => {
    const o = { bold: true, center: true };
    expect(titleFromLines([l("REVIEW ARTICLE", o), l("Vitamin D and Bone Health in Adolescents", o), l("Amina Karimova, Ravi Patel", o), l("Osh State University", o), l("Introduction"), l(body)])).toBe("Vitamin D and Bone Health in Adolescents");
  });
  it("uses the Title style and a written-out label", () => {
    expect(titleFromLines([l("Journal of Clinical Medicine, Vol. 4", { size: 20, bold: true }), l("Dengue in Travellers", { titled: true, size: 14 }), l(body)])).toBe("Dengue in Travellers");
    expect(titleFromLines([l("Title: Diet and sleep in students."), l("Authors: A. Khan"), l(body)])).toBe("Diet and sleep in students");
  });
  it("keeps a title that names a hospital, and a list-like title", () => {
    expect(titleFromLines([l("Antibiotic Use in Three Teaching Hospitals of Kyrgyzstan: A Retrospective Study of Prescribing", { size: 18, bold: true }), l("Ravi Patel"), l("Abstract"), l(body)])).toMatch(/^Antibiotic Use/);
    expect(titleFromLines([l("Sleep, Stress and Diet in Medical Students", { size: 18, bold: true }), l("Ravi Patel"), l("Abstract"), l(body)])).toBe("Sleep, Stress and Diet in Medical Students");
  });
  it("offers nothing when nothing looks like a title", () => {
    expect(titleFromLines([l(body), l(body)])).toBeNull();
    expect(titleFromLines([])).toBeNull();
    expect(titleFromLines([l("Osh State University", { size: 16, bold: true, center: true }), l("Amina Karimova, Ravi Patel", { bold: true }), l(body)])).toBeNull();
  });
  it("tidies marks around a title", () => {
    expect(tidyTitle("  “Sleep  in\u00AD students”* ")).toBe("Sleep in students");
    expect(tidyTitle("Hepatitis B in Osh.")).toBe("Hepatitis B in Osh");
  });
});

it("pdfLines reports weight and centring from positions", () => {
  const items = [{ str: "A Centred Bold Title Line", x: 200, y: 700, w: 200, size: 12 }, { str: "Body text starts at the margin and runs on", x: 72, y: 660, w: 440, size: 12 }];
  const r = pdfLines({ width: 600, height: 800, items }, new Set([items[0]!]));
  expect(r[0]).toMatchObject({ text: "A Centred Bold Title Line", bold: true, center: true });
  expect(r[1]).toMatchObject({ bold: false, center: false });
});

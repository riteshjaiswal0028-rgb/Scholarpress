/**
 * Splits a structured abstract ("Background. ... Methods. ... Conclusion. ...") into labelled sections, the way PubMed and
 * journal sites show it. Plain abstracts, or ones whose labels do not look like a structure, come back as one unlabelled section,
 * so nothing is ever dropped or reordered. Pure text in, text out.
 */
export type AbstractSection = { label: string | null; text: string };

const LABELS = [
  "Background", "Introduction", "Context", "Objective", "Objectives", "Aim", "Aims", "Purpose", "Rationale", "Design", "Setting",
  "Methods", "Method", "Materials and methods", "Patients and methods", "Participants", "Methodology", "Approach",
  "Results", "Findings", "Main findings", "Main outcome measures", "Outcomes", "Interpretation", "Discussion",
  "Conclusion", "Conclusions", "Significance", "Limitations", "Implications", "Funding", "Registration",
];

const LABEL_RE = new RegExp(`(^|(?<=[.!?]\\s)|(?<=\\n))(${LABELS.map((l) => l.replace(/ /g, "\\s+")).join("|")})\\s*[.:]\\s+(?=\\S)`, "gi");

export function splitAbstract(raw: string): AbstractSection[] {
  const text = (raw ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const hits: { start: number; end: number; label: string }[] = [];
  for (const m of text.matchAll(LABEL_RE)) {
    const start = m.index! + (m[1]?.length ?? 0);
    const label = m[2]!.replace(/\s+/g, " ");
    hits.push({ start, end: m.index! + m[0].length, label: label.charAt(0).toUpperCase() + label.slice(1).toLowerCase() });
  }
  // A structure needs at least two labels, the first at the very start; otherwise a sentence that merely starts with "Results." is not one.
  if (hits.length < 2 || hits[0]!.start !== 0) return [{ label: null, text }];
  return hits.map((h, i) => ({ label: h.label, text: text.slice(h.end, hits[i + 1]?.start ?? text.length).trim() })).filter((s) => s.text);
}

import { describe, expect, it } from "vitest";
import { buildDepositXml, doiForArticle, interpretDepositResponse, nextCheckDelayMs, normaliseOrcid, parseSubmissionLog, redactPassword, resolveCrossrefConfig, splitName, validateArticle, xmlEscape } from "./crossref";

const env = { CROSSREF_ENVIRONMENT: "test", CROSSREF_USERNAME: "role", CROSSREF_PASSWORD: "s3cr&t", CROSSREF_DOI_PREFIX: "10.84199", CROSSREF_DEPOSITOR_EMAIL: "doi@example.org" };
const journal = { title: "International Journal of Medical Innovation", abbrev: null, eissn: null, pissn: null, journalDoi: null, journalUrl: null };
const article = {
  paperlyId: "PLY-2026-000071", doi: "10.84199/paperly.2026.000071", title: "Antibiotic <resistance> & stewardship", abstract: "First para.\n\nSecond para.",
  authors: [{ name: "Aradhya Chavan", affiliation: "Osh State University", orcid: "0000-0002-1825-0097" }, { name: "Plato" }],
  publishedAt: "2026-12-15T10:00:00Z", articleUrl: "https://www.paperly-publications.com/article/PLY-2026-000071", licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
  language: "en", relatedDoi: "10.5281/zenodo.1234567", references: [{ text: "Smith J. A study. 2020.", doi: "10.1000/xyz" }, { text: "No DOI ref", doi: null }],
};

describe("crossref config", () => {
  it("is off without variables and names what is missing", () => {
    const r = resolveCrossrefConfig({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing).toContain("CROSSREF_PASSWORD");
  });
  it("accepts a full test configuration", () => { const r = resolveCrossrefConfig(env); expect(r.ok).toBe(true); if (r.ok) expect(r.config.suffixNamespace).toBe("scholarly"); });
  it("rejects a bad prefix and an unknown environment", () => {
    expect(resolveCrossrefConfig({ ...env, CROSSREF_DOI_PREFIX: "84199" }).ok).toBe(false);
    expect(resolveCrossrefConfig({ ...env, CROSSREF_ENVIRONMENT: "live" }).ok).toBe(false);
  });
});

describe("DOI naming", () => {
  it("derives a stable lowercase DOI from the Paperly ID", () => {
    expect(doiForArticle("10.84199", "paperly", "PLY-2026-000071")).toBe("10.84199/paperly.2026.000071");
    expect(doiForArticle("10.84199", "paperly", "PLY-2026-000071")).toBe(doiForArticle("10.84199", "paperly", " ply-2026-000071 "));
  });
  it("keeps different titles apart by namespace", () => expect(doiForArticle("10.84199", "scholarly", "PLY-2026-000071")).not.toBe(doiForArticle("10.84199", "paperly", "PLY-2026-000071")));
});

describe("deposit XML", () => {
  const xml = buildDepositXml({ article, journal, depositorName: "Paperly", depositorEmail: "doi@example.org", registrant: "paperly", batchId: "b1", timestamp: "1797823679000" });
  it("uses schema 5.4.0 and escapes text", () => {
    expect(xml).toContain('xmlns="http://www.crossref.org/schema/5.4.0"');
    expect(xml).toContain("Antibiotic &lt;resistance&gt; &amp; stewardship");
  });
  it("has the DOI, landing page, authors, ORCID, licence, abstract and references", () => {
    expect(xml).toContain("<doi>10.84199/paperly.2026.000071</doi>");
    expect(xml).toContain("<resource>https://www.paperly-publications.com/article/PLY-2026-000071</resource>");
    expect(xml).toMatch(/<given_name>Aradhya<\/given_name>\s*<surname>Chavan<\/surname>/);
    expect(xml).toContain("<ORCID>https://orcid.org/0000-0002-1825-0097</ORCID>");
    expect(xml).toContain('sequence="first"'); expect(xml).toContain('sequence="additional"');
    expect(xml).toContain("<surname>Plato</surname>");
    expect(xml).toContain("license_ref"); expect(xml.match(/<jats:p>/g)?.length).toBe(2);
    expect(xml).toContain('<citation key="ref1">'); expect(xml).toContain("<doi>10.1000/xyz</doi>");
  });
  it("links the Zenodo DOI as the same work", () => expect(xml).toMatch(/relationship-type="isIdenticalTo" identifier-type="doi">10\.5281\/zenodo\.1234567</));
  it("puts doi_data after the relation program (schema order)", () => expect(xml.indexOf("<rel:program>")).toBeLessThan(xml.indexOf("<doi_data>")));
  it("validates required metadata", () => {
    expect(validateArticle(article, journal)).toEqual([]);
    expect(validateArticle({ ...article, title: " ", authors: [], articleUrl: "http://x" }, journal).length).toBe(3);
  });
});

describe("responses", () => {
  it("reads the deposit page", () => {
    expect(interpretDepositResponse(200, "<h2>SUCCESS</h2>").ok).toBe(true);
    const bad = interpretDepositResponse(401, "");
    expect(bad.ok).toBe(false); if (!bad.ok) expect(bad.code).toBe("CROSSREF_AUTH_FAILED");
    const busy = interpretDepositResponse(429, ""); if (!busy.ok) expect(busy.retryable).toBe(true);
  });
  it("reads submission logs", () => {
    expect(parseSubmissionLog('<doi_batch_diagnostic status="queued"></doi_batch_diagnostic>').state).toBe("queued");
    const ok = parseSubmissionLog('<doi_batch_diagnostic status="completed"><record_diagnostic status="Success"><doi>10.84199/paperly.2026.000071</doi><msg>Successfully added</msg></record_diagnostic><batch_data><success_count>1</success_count></batch_data></doi_batch_diagnostic>');
    expect(ok).toEqual({ state: "success", doi: "10.84199/paperly.2026.000071", message: "Successfully added" });
    expect(parseSubmissionLog('<doi_batch_diagnostic status="completed"><record_diagnostic status="Failure"><doi>x</doi><msg>Bad date</msg></record_diagnostic></doi_batch_diagnostic>').state).toBe("failure");
  });
  it("backs off between checks", () => expect(nextCheckDelayMs(0)).toBeLessThan(nextCheckDelayMs(10)));
});

describe("deposit answer", () => {
  it("does not read UNSUCCESSFUL as success", () => {
    expect(interpretDepositResponse(200, "<h2>Your submission was unsuccessful</h2>").ok).toBe(false);
    expect(interpretDepositResponse(200, "<h2>SUCCESS</h2>").ok).toBe(true);
  });
});

describe("helpers", () => {
  it("never leaks the password", () => expect(redactPassword("login s3cr&t and s3cr%26t", "s3cr&t")).toBe("login [redacted] and [redacted]"));
  it("splits names and normalises ORCID", () => {
    expect(splitName("  Abzhaparova  Aiganysh Ziyaydinovna ")).toEqual({ given: "Abzhaparova Aiganysh", surname: "Ziyaydinovna" });
    expect(normaliseOrcid("https://orcid.org/0000-0002-1825-009x")).toBe("https://orcid.org/0000-0002-1825-009X");
    expect(xmlEscape("a\u0001b")).toBe("ab");
  });
});

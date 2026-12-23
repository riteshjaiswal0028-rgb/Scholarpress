// Crossref DOI registration: pure functions only (configuration, DOI naming, deposit XML, submission-log parsing).
// No network, no database, no secrets in output. The server side (src/lib/server/crossref.server.ts) does the I/O.
//
// Crossref references used:
//   Deposit by HTTPS POST: https://www.crossref.org/documentation/register-maintain-records/direct-deposit-xml/https-post/
//   Submission log:        https://www.crossref.org/documentation/register-maintain-records/verify-your-registration/submission-queue-and-log/
//   Journals and articles: https://www.crossref.org/documentation/schema-library/markup-guide-record-types/journals-and-articles/
//   Relationships:         https://www.crossref.org/documentation/schema-library/markup-guide-metadata-segments/relationships/
//   Schema 5.4.0:          https://www.crossref.org/documentation/schema-library/metadata-deposit-schema-5-4-0/

export type CrossrefEnvironment = "test" | "production";
export type CrossrefStatus = "pending" | "submitted" | "registered" | "failed";

export const CROSSREF_HOSTS: Record<CrossrefEnvironment, string> = {
  production: "https://doi.crossref.org",
  test: "https://test.crossref.org",
};
export const CROSSREF_REST_API = "https://api.crossref.org";
/** Statuses of a paper whose record is public and therefore gets (and keeps) a Crossref DOI. */
export const DEPOSITABLE_STATUSES = ["PUBLISHED", "CORRECTED", "RETRACTED"] as const;

export interface CrossrefConfig {
  environment: CrossrefEnvironment;
  username: string;           // the role (for Paperly: the role name Crossref sent, e.g. "bdxp") or "email/role" for personal credentials
  password: string;
  prefix: string;             // e.g. 10.84199
  suffixNamespace: string;    // first part of every article suffix; keeps Scholarly DOIs apart from Paperly's under the same prefix
  depositorName: string;
  depositorEmail: string;     // Crossref e-mails deposit results here
  registrant: string;         // member name, e.g. "paperly"
  journalTitleOverride: string | null;
  journalAbbrev: string | null;
  journalDoi: string | null;  // optional journal-level DOI (recommended by Crossref when there is no ISSN)
  journalUrl: string | null;
}

export type ConfigResult = { ok: true; config: CrossrefConfig } | { ok: false; code: "CROSSREF_NOT_CONFIGURED" | "CROSSREF_CONFIG_INVALID"; message: string; missing: string[] };

const PREFIX_RE = /^10\.\d{4,9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Reads configuration from environment variables. Credentials only ever come from here (never from the database or the client). */
export function resolveCrossrefConfig(env: Record<string, string | undefined>): ConfigResult {
  const get = (k: string) => (env[k] ?? "").trim();
  const environment = get("CROSSREF_ENVIRONMENT").toLowerCase();
  const required = ["CROSSREF_ENVIRONMENT", "CROSSREF_USERNAME", "CROSSREF_PASSWORD", "CROSSREF_DOI_PREFIX", "CROSSREF_DEPOSITOR_EMAIL"];
  const missing = required.filter((k) => !get(k));
  if (missing.length) return { ok: false, code: "CROSSREF_NOT_CONFIGURED", message: `Crossref is not configured. Missing: ${missing.join(", ")}`, missing };
  if (environment !== "test" && environment !== "production") return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_ENVIRONMENT must be test or production", missing: [] };
  const prefix = get("CROSSREF_DOI_PREFIX");
  if (!PREFIX_RE.test(prefix)) return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_DOI_PREFIX must look like 10.12345", missing: [] };
  const depositorEmail = get("CROSSREF_DEPOSITOR_EMAIL");
  if (!EMAIL_RE.test(depositorEmail)) return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_DEPOSITOR_EMAIL is not a valid e-mail address", missing: [] };
  const suffixNamespace = (get("CROSSREF_DOI_SUFFIX_NAMESPACE") || "scholarly").toLowerCase();
  if (!/^[a-z0-9][a-z0-9.-]{0,30}$/.test(suffixNamespace)) return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_DOI_SUFFIX_NAMESPACE may use only a-z, 0-9, dot and hyphen", missing: [] };
  const journalDoi = get("CROSSREF_JOURNAL_DOI") || null;
  if (journalDoi && !journalDoi.toLowerCase().startsWith(`${prefix}/`)) return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_JOURNAL_DOI must start with your prefix", missing: [] };
  const journalUrl = get("CROSSREF_JOURNAL_URL") || null;
  if (journalDoi && !journalUrl) return { ok: false, code: "CROSSREF_CONFIG_INVALID", message: "CROSSREF_JOURNAL_URL is required with CROSSREF_JOURNAL_DOI", missing: [] };
  return {
    ok: true,
    config: {
      environment, username: get("CROSSREF_USERNAME"), password: get("CROSSREF_PASSWORD"), prefix, suffixNamespace,
      depositorName: get("CROSSREF_DEPOSITOR_NAME") || "Scholarly", depositorEmail, registrant: get("CROSSREF_REGISTRANT") || "Scholarly",
      journalTitleOverride: get("CROSSREF_JOURNAL_TITLE") || null, journalAbbrev: get("CROSSREF_JOURNAL_ABBREV") || null, journalDoi, journalUrl,
    },
  };
}

/** Public part of the configuration (no credentials) for admin screens. */
export function publicCrossrefConfig(r: ConfigResult) {
  if (!r.ok) return { configured: false, code: r.code, message: r.message, missing: r.missing };
  const c = r.config;
  return { configured: true, environment: c.environment, prefix: c.prefix, suffixNamespace: c.suffixNamespace, depositorEmail: c.depositorEmail, registrant: c.registrant, journalDoi: c.journalDoi };
}

/** Removes the password (and URL-encoded copies of it) from any text before it is stored, logged or shown. */
export function redactPassword(text: string, password: string | null | undefined): string {
  if (!password) return text;
  let out = text;
  for (const v of new Set([password, encodeURIComponent(password)])) if (v) out = out.split(v).join("[redacted]");
  return out;
}

/**
 * The DOI for an article. Deterministic, so a retry or a second server never invents a different DOI:
 *   VLN-2026-000017  ->  10.84199/scholarly.2026.000017
 * Crossref DOIs are case-insensitive; the suffix is kept lowercase and uses only safe characters.
 */
export function doiForArticle(prefix: string, namespace: string, paperlyId: string): string {
  const m = /^([A-Za-z]+)-(\d{4})-(\d{3,})$/.exec(paperlyId.trim());
  const tail = m ? `${m[2]}.${m[3]}` : paperlyId.trim().toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "");
  if (!tail) throw new Error("Cannot derive a DOI suffix from an empty article ID");
  return `${prefix}/${namespace}.${tail}`.toLowerCase();
}

export const isZenodoDoi = (doi: string | null | undefined) => !!doi && /^10\.5281\//i.test(doi);
export const isSandboxZenodoDoi = (doi: string | null | undefined) => !!doi && /^10\.5072\//i.test(doi);

// ---------------------------------------------------------------- deposit XML (schema 5.4.0)

export interface CrossrefAuthor { name: string; affiliation?: string | null; orcid?: string | null }
export interface CrossrefArticleInput {
  paperlyId: string;
  doi: string;
  title: string;
  abstract: string | null;
  authors: CrossrefAuthor[];
  publishedAt: string;          // ISO date or timestamp
  articleUrl: string;           // landing page the DOI resolves to
  licenseUrl: string | null;
  language: string | null;      // ISO 639-1, e.g. "en"
  relatedDoi: string | null;    // e.g. the Zenodo DOI of the same article
  references: Array<{ text: string; doi: string | null }>;
}
export interface CrossrefJournalInput { title: string; abbrev: string | null; eissn: string | null; pissn: string | null; journalDoi: string | null; journalUrl: string | null }

export function xmlEscape(s: string): string {
  // Also strips characters that are not allowed in XML 1.0.
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Splits "Aradhya Chavan" into given "Aradhya" and surname "Chavan". A single word is a surname (Crossref requires a surname). */
export function splitName(full: string): { given: string | null; surname: string } {
  const parts = full.trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  if (parts.length <= 1) return { given: null, surname: parts[0] ?? "Unknown" };
  return { given: parts.slice(0, -1).join(" "), surname: parts[parts.length - 1]! };
}

export function normaliseOrcid(orcid: string | null | undefined): string | null {
  if (!orcid) return null;
  const m = /(\d{4}-\d{4}-\d{4}-\d{3}[\dX])/i.exec(orcid);
  return m ? `https://orcid.org/${m[1]!.toUpperCase()}` : null;
}

const LANG_RE = /^[a-z]{2}$/;
const ISSN_RE = /^\d{4}-\d{3}[\dX]$/;

/** Crossref timestamp: must increase with every deposit of the same DOI. Milliseconds since epoch is accepted and always increases. */
export const crossrefTimestamp = (now: Date = new Date()) => String(now.getTime());

export function batchIdFor(paperlyId: string, now: Date = new Date()) {
  return `scholarly-${paperlyId.toLowerCase().replace(/[^a-z0-9-]/g, "")}-${now.getTime()}`;
}

/** Good practice for retracted work (NISO CREC): the registered title itself says so, because many services show nothing but the title. */
export function retractionTitle(title: string, kind: "RETRACTION" | "WITHDRAWAL" | null): string {
  if (!kind || /^(RETRACTED|WITHDRAWN)\s*:/i.test(title.trim())) return title;
  return `${kind === "WITHDRAWAL" ? "WITHDRAWN" : "RETRACTED"}: ${title.trim()}`;
}

/** Why an article must not get a (permanent) Crossref DOI right now, or null when it may. */
export function depositBlock(p: { status: string; doi_eligible?: boolean | null; is_test?: boolean | null; restricted?: boolean | null; deleted_at?: string | null } | null): { code: "NOT_DOI_ELIGIBLE" | "TEST_ARTICLE" | "NOT_PUBLIC_YET"; message: string; permanent: boolean } | null {
  if (p?.is_test) return { code: "TEST_ARTICLE", message: "This is a test article. Test articles never get a real DOI.", permanent: true };
  if (p?.doi_eligible === false) return { code: "NOT_DOI_ELIGIBLE", message: "This article is not eligible for a DOI (doi_eligible is off).", permanent: true };
  if (!p || p.deleted_at || p.restricted || !(DEPOSITABLE_STATUSES as readonly string[]).includes(p.status)) return { code: "NOT_PUBLIC_YET", message: "The article is not public; it will be sent once its page is public.", permanent: false };
  return null;
}

/** Validates what Crossref needs before anything is sent. Returns a list of plain problems (empty when ready). */
export function validateArticle(a: CrossrefArticleInput, j: CrossrefJournalInput): string[] {
  const p: string[] = [];
  if (!a.title.trim()) p.push("The article has no title");
  if (!a.authors.length) p.push("The article has no authors");
  if (!/^https:\/\//.test(a.articleUrl)) p.push("The article URL must start with https://");
  if (Number.isNaN(Date.parse(a.publishedAt))) p.push("The publication date is missing or invalid");
  if (!/^10\.\d{4,9}\/\S+$/.test(a.doi)) p.push("The DOI is not valid");
  if (!j.title.trim()) p.push("The journal title is missing");
  if (j.eissn && !ISSN_RE.test(j.eissn)) p.push("The online ISSN is not valid");
  if (j.pissn && !ISSN_RE.test(j.pissn)) p.push("The print ISSN is not valid");
  return p;
}

function abstractXml(abstract: string | null): string {
  const paras = (abstract ?? "").split(/\n\s*\n/).map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
  if (!paras.length) return "";
  return `      <jats:abstract>\n${paras.map((t) => `        <jats:p>${xmlEscape(t)}</jats:p>`).join("\n")}\n      </jats:abstract>\n`;
}

/** Builds a complete doi_batch for one journal article (Crossref schema 5.4.0). */
export function buildDepositXml(input: { article: CrossrefArticleInput; journal: CrossrefJournalInput; depositorName: string; depositorEmail: string; registrant: string; batchId: string; timestamp: string }): string {
  const { article: a, journal: j } = input;
  const lang = a.language && LANG_RE.test(a.language.toLowerCase()) ? a.language.toLowerCase() : "en";
  const d = new Date(a.publishedAt);
  const pad = (n: number) => String(n).padStart(2, "0");

  const contributors = a.authors.map((au, i) => {
    const n = splitName(au.name);
    const orcid = normaliseOrcid(au.orcid);
    return [
      `        <person_name sequence="${i === 0 ? "first" : "additional"}" contributor_role="author">`,
      n.given ? `          <given_name>${xmlEscape(n.given)}</given_name>` : null,
      `          <surname>${xmlEscape(n.surname)}</surname>`,
      au.affiliation?.trim() ? `          <affiliations><institution><institution_name>${xmlEscape(au.affiliation.trim())}</institution_name></institution></affiliations>` : null,
      orcid ? `          <ORCID>${orcid}</ORCID>` : null,
      `        </person_name>`,
    ].filter(Boolean).join("\n");
  }).join("\n");

  const issn = [j.pissn ? `      <issn media_type="print">${j.pissn}</issn>` : null, j.eissn ? `      <issn media_type="electronic">${j.eissn}</issn>` : null].filter(Boolean).join("\n");
  const journalDoi = j.journalDoi && j.journalUrl ? `      <doi_data>\n        <doi>${xmlEscape(j.journalDoi)}</doi>\n        <resource>${xmlEscape(j.journalUrl)}</resource>\n      </doi_data>` : "";

  const license = a.licenseUrl
    ? `      <ai:program name="AccessIndicators">\n        <ai:free_to_read/>\n        <ai:license_ref applies_to="vor" start_date="${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}">${xmlEscape(a.licenseUrl)}</ai:license_ref>\n      </ai:program>\n`
    : "";
  // The same article already has a DOI elsewhere (Zenodo): declare both records as the same work so the two are linked, not seen as unrelated duplicates.
  const relation = a.relatedDoi
    ? `      <rel:program>\n        <rel:related_item>\n          <rel:description>Copy of this article archived on Zenodo</rel:description>\n          <rel:intra_work_relation relationship-type="isIdenticalTo" identifier-type="doi">${xmlEscape(a.relatedDoi)}</rel:intra_work_relation>\n        </rel:related_item>\n      </rel:program>\n`
    : "";
  const refs = a.references.filter((r) => r.text.trim() || r.doi).slice(0, 1000);
  const citations = refs.length
    ? `      <citation_list>\n${refs.map((r, i) => [
      `        <citation key="ref${i + 1}">`,
      r.doi ? `          <doi>${xmlEscape(r.doi.trim())}</doi>` : null,
      r.text.trim() ? `          <unstructured_citation>${xmlEscape(r.text.trim().replace(/\s+/g, " "))}</unstructured_citation>` : null,
      `        </citation>`,
    ].filter(Boolean).join("\n")).join("\n")}\n      </citation_list>\n`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<doi_batch version="5.4.0" xmlns="http://www.crossref.org/schema/5.4.0" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:jats="http://www.ncbi.nlm.nih.gov/JATS1" xmlns:ai="http://www.crossref.org/AccessIndicators.xsd" xmlns:rel="http://www.crossref.org/relations.xsd" xsi:schemaLocation="http://www.crossref.org/schema/5.4.0 https://www.crossref.org/schemas/crossref5.4.0.xsd">
  <head>
    <doi_batch_id>${xmlEscape(input.batchId)}</doi_batch_id>
    <timestamp>${input.timestamp}</timestamp>
    <depositor>
      <depositor_name>${xmlEscape(input.depositorName)}</depositor_name>
      <email_address>${xmlEscape(input.depositorEmail)}</email_address>
    </depositor>
    <registrant>${xmlEscape(input.registrant)}</registrant>
  </head>
  <body>
    <journal>
      <journal_metadata language="${lang}">
      <full_title>${xmlEscape(j.title)}</full_title>
${j.abbrev ? `      <abbrev_title>${xmlEscape(j.abbrev)}</abbrev_title>\n` : ""}${issn ? `${issn}\n` : ""}${journalDoi ? `${journalDoi}\n` : ""}      </journal_metadata>
      <journal_article publication_type="full_text" language="${lang}">
      <titles>
        <title>${xmlEscape(a.title.trim())}</title>
      </titles>
      <contributors>
${contributors}
      </contributors>
${abstractXml(a.abstract)}      <publication_date media_type="online">
        <month>${pad(d.getUTCMonth() + 1)}</month>
        <day>${pad(d.getUTCDate())}</day>
        <year>${d.getUTCFullYear()}</year>
      </publication_date>
      <publisher_item>
        <item_number item_number_type="article_number">${xmlEscape(a.paperlyId)}</item_number>
      </publisher_item>
${license}${relation}      <doi_data>
        <doi>${xmlEscape(a.doi)}</doi>
        <resource>${xmlEscape(a.articleUrl)}</resource>
      </doi_data>
${citations}      </journal_article>
    </journal>
  </body>
</doi_batch>
`;
}

// ---------------------------------------------------------------- deposit response and submission log

/** The deposit servlet answers with an HTML page; "SUCCESS" means the file was received and queued (not yet registered). */
export function interpretDepositResponse(status: number, body: string): { ok: true } | { ok: false; code: string; message: string; retryable: boolean } {
  if (status === 401 || status === 403 || /incorrect.*(password|login)|unauthori[sz]ed|login failed/i.test(body)) return { ok: false, code: "CROSSREF_AUTH_FAILED", message: "Crossref refused the username or password", retryable: false };
  if (status === 429) return { ok: false, code: "CROSSREF_RATE_LIMITED", message: "Crossref has too many pending submissions; it will be retried", retryable: true };
  if (status >= 500) return { ok: false, code: "CROSSREF_UNAVAILABLE", message: `Crossref answered ${status}; it will be retried`, retryable: true };
  if (status === 200 && /\bSUCCESS\b/i.test(body) && !/\b(FAILURE|FAILED)\b/i.test(body)) return { ok: true };
  const text = body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  return { ok: false, code: "CROSSREF_DEPOSIT_REJECTED", message: text || `Crossref answered ${status}`, retryable: status !== 200 && status < 500 ? false : true };
}

export type LogOutcome =
  | { state: "queued" }
  | { state: "success"; doi: string | null; message: string }
  | { state: "failure"; doi: string | null; message: string }
  | { state: "unknown"; message: string };

const tag = (xml: string, name: string) => new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(xml)?.[1]?.trim() ?? null;

/** Reads a submission log (submissionDownload?type=result). Only a "Success" record diagnostic counts as registered. */
export function parseSubmissionLog(xml: string): LogOutcome {
  if (!xml.trim()) return { state: "unknown", message: "Empty answer" };
  const batchStatus = /<doi_batch_diagnostic[^>]*status="([^"]+)"/i.exec(xml)?.[1]?.toLowerCase() ?? null;
  if (batchStatus && batchStatus !== "completed") return { state: "queued" };
  if (/unknown_submission|not\s+found|no\s+submission/i.test(xml) && !/record_diagnostic/i.test(xml)) return { state: "queued" };
  const rec = /<record_diagnostic[^>]*status="([^"]+)"[^>]*>([\s\S]*?)<\/record_diagnostic>/i.exec(xml);
  if (!rec) {
    const failures = Number(tag(xml, "failure_count") ?? "0");
    if (batchStatus === "completed" && failures > 0) return { state: "failure", doi: null, message: (tag(xml, "msg") ?? "The deposit failed").slice(0, 500) };
    return batchStatus === "completed" ? { state: "unknown", message: "Completed without a record result" } : { state: "queued" };
  }
  const st = rec[1]!.toLowerCase();
  const doi = tag(rec[2]!, "doi");
  const msg = (tag(rec[2]!, "msg") ?? "").replace(/\s+/g, " ").slice(0, 500);
  if (st === "success") return { state: "success", doi, message: msg || "Successfully registered" };
  if (st === "warning") return { state: "success", doi, message: `Registered with a warning: ${msg}` };
  return { state: "failure", doi, message: msg || "Crossref rejected the deposit" };
}

/** Next time to read the submission log: quick at first, then every 15 minutes. */
export function nextCheckDelayMs(attempt: number): number {
  const steps = [60_000, 120_000, 300_000, 600_000, 900_000];
  return steps[Math.min(attempt, steps.length - 1)] ?? 900_000;
}

export const CROSSREF_STATUS_LABEL: Record<CrossrefStatus, string> = {
  pending: "Waiting to send", submitted: "Sent, waiting for Crossref", registered: "Registered", failed: "Failed",
};

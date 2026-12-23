// Crossref DOI registration: database store, credentials and network calls. Server-only.
// Credentials come from environment variables only (CROSSREF_USERNAME / CROSSREF_PASSWORD) and are never returned to a client,
// written to the database, put in an audit record or logged. Every stored error passes through redactPassword first.
//
// Flow
//   New article:  publishPaper -> assignAtPublication (DOI fixed, row "pending") -> depositOne (row "submitted")
//                 -> sweep reads the submission log -> "registered" -> the article page shows the Crossref DOI.
//   Old article:  Admin > Journal > DOI > "Queue all published articles" creates "pending" rows with the Zenodo DOI as related_doi;
//                 the sweep (cron) or "Send due deposits now" sends them one by one.
//   Correction:   markForRedeposit -> "pending" again -> same DOI re-deposited with the new metadata.
import { ADMINS, STAFF, audit, certificateSiteUrl, db, dbx, log, requireRole } from "./core.server";
import { LICENSES } from "@/lib/domain/constants";
import { licenseUrl as labelLicenseUrl } from "@/lib/domain/metadata";
import {
  CROSSREF_HOSTS, CROSSREF_REST_API, DEPOSITABLE_STATUSES, batchIdFor, buildDepositXml, crossrefTimestamp, depositBlock, doiForArticle, interpretDepositResponse,
  isZenodoDoi, nextCheckDelayMs, parseSubmissionLog, publicCrossrefConfig, redactPassword, resolveCrossrefConfig, retractionTitle, validateArticle,
  type CrossrefArticleInput, type CrossrefConfig, type CrossrefJournalInput,
} from "@/lib/domain/crossref";

type Row = Record<string, unknown>;
const TABLE = "crossref_deposits";
const LEASE_SECONDS = 120;
const FETCH_TIMEOUT_MS = 20_000;

const cfgResult = () => resolveCrossrefConfig(process.env);
/** Crossref is active only when all required environment variables are present and valid. Without them nothing here runs. */
export const crossrefEnabled = () => cfgResult().ok;
function requireConfig(): CrossrefConfig {
  const r = cfgResult();
  if (!r.ok) throw new Error(r.message);
  return r.config;
}
const clean = (text: string, cfg?: CrossrefConfig | null) => redactPassword(text, cfg?.password ?? process.env["CROSSREF_PASSWORD"]).slice(0, 1000);

async function timedFetch(url: string, init: RequestInit = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

function licenseUrlFor(license: string | null): string | null {
  if (!license) return null;
  const hit = LICENSES.find((l) => l.code === license || l.label === license);
  return hit?.url ?? labelLicenseUrl(license);
}

// ---------------------------------------------------------------- inputs

async function journalInput(cfg: CrossrefConfig): Promise<CrossrefJournalInput> {
  const { data } = await db.from("journal_identity").select("*").eq("id", true).maybeSingle();
  const d = (data ?? {}) as Row;
  const confirmed = !!d["issn_confirmed_at"]; // an ISSN is sent only after an administrator confirmed it was officially assigned
  return {
    title: cfg.journalTitleOverride ?? String(d["journal_title"] ?? "Scholarly"),
    abbrev: cfg.journalAbbrev,
    eissn: confirmed ? ((d["eissn"] as string) ?? null) : null,
    pissn: confirmed ? ((d["issn"] as string) ?? null) : null,
    journalDoi: cfg.journalDoi, journalUrl: cfg.journalUrl,
  };
}

async function articleInput(paperId: string, doi: string, relatedDoi: string | null, origin?: string): Promise<CrossrefArticleInput> {
  const { data: p } = await db.from("papers").select("*").eq("id", paperId).maybeSingle();
  if (!p) throw new Error("Paper not found");
  const [{ data: authors }, { data: refs }] = await Promise.all([
    db.from("paper_authors").select("full_name, affiliation, orcid, user_id").eq("paper_id", paperId).order("position"),
    db.from("paper_references").select("raw_text, doi").eq("paper_id", paperId).order("position"),
  ]);
  // Only ORCID iDs proved through ORCID sign-in are sent (same rule as the Zenodo deposit and the article page).
  const uids = (authors ?? []).map((a) => a.user_id).filter((u): u is string => !!u);
  const { data: vv } = uids.length ? await db.from("orcid_verifications").select("user_id, orcid").in("user_id", uids) : { data: [] as Array<{ user_id: string; orcid: string }> };
  const vmap = new Map((vv ?? []).map((v) => [v.user_id, v.orcid]));
  const site = certificateSiteUrl(origin);
  // The address goes into a permanent public record: never register a placeholder.
  if (site.endsWith(".example")) throw new Error("Set PUBLIC_SITE_URL before registering DOIs");
  const { data: gone } = p.status === "RETRACTED" ? await db.from("corrections").select("kind").eq("paper_id", paperId).in("kind", ["RETRACTION", "WITHDRAWAL"] as never).order("issued_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
  const retraction = p.status === "RETRACTED" ? (String(gone?.kind) === "WITHDRAWAL" ? "WITHDRAWAL" as const : "RETRACTION" as const) : null;
  return {
    paperlyId: p.scholarpress_id, doi, title: retractionTitle(p.title ?? "", retraction), abstract: p.abstract ?? null,
    authors: (authors ?? []).map((a) => ({ name: a.full_name, affiliation: a.affiliation ?? null, orcid: a.user_id && a.orcid && vmap.get(a.user_id) === a.orcid ? a.orcid : null })),
    publishedAt: p.published_at ?? new Date().toISOString(), articleUrl: `${site}/article/${p.scholarpress_id}`,
    licenseUrl: licenseUrlFor(p.license), language: (p as Row)["language"] as string | null, relatedDoi,
    references: (refs ?? []).map((r) => ({ text: r.raw_text ?? "", doi: r.doi ?? null })),
  };
}

/** The Zenodo DOI this article already has (if any), so the Crossref record can declare that both identify the same work. */
async function existingZenodoDoi(paperId: string): Promise<string | null> {
  const [{ data: rec }, { data: p }] = await Promise.all([
    dbx.from("doi_records").select("doi, status").eq("paper_id", paperId).maybeSingle(),
    db.from("papers").select("doi").eq("id", paperId).maybeSingle(),
  ]);
  const fromRec = rec?.status === "VERIFIED" ? (rec.doi as string | null) : null;
  return [fromRec, p?.doi ?? null].find((d) => isZenodoDoi(d)) ?? null;
}

async function buildXmlFor(paperId: string, row: Row, cfg: CrossrefConfig, origin?: string) {
  const [article, journal] = await Promise.all([articleInput(paperId, String(row["doi"]), (row["related_doi"] as string) ?? null, origin), journalInput(cfg)]);
  const problems = validateArticle(article, journal);
  const batchId = batchIdFor(article.paperlyId);
  const xml = buildDepositXml({ article, journal, depositorName: cfg.depositorName, depositorEmail: cfg.depositorEmail, registrant: cfg.registrant, batchId, timestamp: crossrefTimestamp() });
  return { xml, batchId, problems, article };
}

// ---------------------------------------------------------------- rows

/**
 * A DOI "registered" on Crossref's test system does not exist in the real world. When the site is switched from test to production, those rows
 * start again as production deposits; otherwise every article tried out in test mode would stay without a real DOI for ever. (Trigger: migration 0066.)
 */
async function promoteTestRows(cfg: CrossrefConfig, paperId?: string) {
  if (cfg.environment !== "production") return;
  let q = dbx.from(TABLE).select("id, paper_id, doi").eq("environment", "test");
  if (paperId) q = q.eq("paper_id", paperId);
  const { data } = await q.limit(50);
  for (const r of (data ?? []) as Array<{ id: string; paper_id: string; doi: string }>) {
    const { data: p } = await db.from("papers").select("scholarpress_id").eq("id", r.paper_id).maybeSingle();
    if (!p) continue;
    const { error } = await dbx.from(TABLE).update({
      environment: "production", doi: doiForArticle(cfg.prefix, cfg.suffixNamespace, p.scholarpress_id), status: "pending", registered_at: null, verified_at: null, submitted_at: null,
      batch_id: null, file_name: null, next_check_at: null, attempt_count: 0, check_count: 0, last_error_code: null, last_error: null, last_result: null, redeposit_reason: null, lease_owner: null, lease_expires_at: null,
    }).eq("id", r.id).eq("environment", "test");
    if (error) { log("crossref_promote_failed", { paper_id: r.paper_id, error: error.message.slice(0, 200) }); continue; }
    await audit({ actor_id: null, actor_type: "SYSTEM", action: "crossref_moved_to_production", resource_type: "paper", resource_id: r.paper_id, metadata: { test_doi: r.doi } });
  }
}

/** Creates the Crossref row for a paper if it has none. The DOI is fixed here and never changes afterwards. */
export async function ensureRow(paperId: string, actorId: string | null): Promise<Row> {
  const cfg = requireConfig();
  await promoteTestRows(cfg, paperId);
  const { data: existing } = await dbx.from(TABLE).select("*").eq("paper_id", paperId).maybeSingle();
  if (existing) return existing as Row;
  const { data: p } = await db.from("papers").select("scholarpress_id, status, deleted_at, is_test").eq("id", paperId).maybeSingle();
  if (!p || p.deleted_at) throw new Error("Paper not found");
  if (p.is_test) throw new Error("A test article never gets a real DOI");
  const doi = doiForArticle(cfg.prefix, cfg.suffixNamespace, p.scholarpress_id);
  const related = await existingZenodoDoi(paperId);
  const { data, error } = await dbx.from(TABLE).insert({ paper_id: paperId, doi, environment: cfg.environment, status: "pending", related_doi: related, created_by: actorId }).select("*").single();
  if (error) {
    const { data: again } = await dbx.from(TABLE).select("*").eq("paper_id", paperId).maybeSingle(); // a parallel caller won
    if (again) return again as Row;
    throw new Error(`Could not create the Crossref record: ${error.message}`);
  }
  await audit({ actor_id: actorId, actor_type: actorId ? "USER" : "SYSTEM", action: "crossref_doi_assigned", resource_type: "paper", resource_id: paperId, metadata: { doi, environment: cfg.environment, related_doi: related } });
  return data as Row;
}

/**
 * Called by publishPaper just before the paper becomes public. Returns the Crossref DOI (or null when Crossref is off).
 * showNow: when Zenodo is off, the Crossref DOI becomes the paper's DOI at once (production only), so the certificates issued at
 * publication carry it. It resolves as soon as Crossref has processed the deposit, usually within minutes.
 */
export async function assignAtPublication(paperId: string, opts: { showNow: boolean }): Promise<string | null> {
  if (!crossrefEnabled()) return null;
  const cfg = requireConfig();
  const { data: p } = await db.from("papers").select("is_test, doi_eligible").eq("id", paperId).maybeSingle();
  if (!p || p.is_test || (p as Row)["doi_eligible"] === false) return null;
  const row = await ensureRow(paperId, null);
  const doi = String(row["doi"]);
  if (opts.showNow && cfg.environment === "production") await db.from("papers").update({ doi }).eq("id", paperId);
  return doi;
}

// ---------------------------------------------------------------- deposit and check

async function release(id: string, patch: Row) {
  const { error } = await dbx.from(TABLE).update({ ...patch, lease_owner: null, lease_expires_at: null }).eq("id", id);
  if (error) throw new Error(`crossref_deposits update failed: ${error.message}`);
}

async function deposit(row: Row, cfg: CrossrefConfig, origin?: string): Promise<"submitted" | "failed" | "retry"> {
  const paperId = String(row["paper_id"]);
  const { data: p } = await db.from("papers").select("status, doi_eligible, is_test, restricted, deleted_at").eq("id", paperId).maybeSingle();
  const block = depositBlock(p as never);
  if (block) {
    await release(String(row["id"]), { last_error_code: block.code, last_error: block.message, ...(block.permanent ? { status: "failed" } : { next_check_at: new Date(Date.now() + 3600_000).toISOString() }) });
    return block.permanent ? "failed" : "retry";
  }
  // Cleared BEFORE the metadata is read: a correction made from here on sets it again, and the result check then sends the DOI once more.
  await dbx.from(TABLE).update({ redeposit_reason: null }).eq("id", String(row["id"]));
  const { xml, batchId, problems } = await buildXmlFor(paperId, row, cfg, origin);
  if (problems.length) {
    await release(String(row["id"]), { status: "failed", last_error_code: "CROSSREF_METADATA_INCOMPLETE", last_error: problems.join("; ") });
    return "failed";
  }
  const fileName = `${batchId}.xml`;
  const form = new FormData();
  form.append("operation", "doMDUpload");
  form.append("login_id", cfg.username);
  form.append("login_passwd", cfg.password);
  form.append("fname", new Blob([xml], { type: "application/xml" }), fileName);
  const attempts = Number(row["attempt_count"] ?? 0) + 1;
  let res: Response;
  try {
    res = await timedFetch(`${CROSSREF_HOSTS[cfg.environment]}/servlet/deposit`, { method: "POST", body: form });
  } catch (e) {
    // No answer: the file may or may not have arrived. Re-sending the same DOI is safe (it only replaces the metadata), so retry later.
    await release(String(row["id"]), { attempt_count: attempts, next_check_at: new Date(Date.now() + nextCheckDelayMs(attempts)).toISOString(), last_error_code: "CROSSREF_TIMEOUT", last_error: clean(e instanceof Error ? e.message : "No answer from Crossref", cfg) });
    return "retry";
  }
  const body = await res.text().catch(() => "");
  const r = interpretDepositResponse(res.status, body);
  const { sha256Hex } = await import("@/lib/domain/file-security");
  const xmlHash = await sha256Hex(new TextEncoder().encode(xml));
  if (r.ok) {
    await release(String(row["id"]), { status: "submitted", batch_id: batchId, file_name: fileName, xml_sha256: xmlHash, attempt_count: attempts, check_count: 0, submitted_at: new Date().toISOString(), next_check_at: new Date(Date.now() + 60_000).toISOString(), last_error_code: null, last_error: null });
    await audit({ actor_id: null, actor_type: "SYSTEM", action: "crossref_deposit_submitted", resource_type: "paper", resource_id: paperId, metadata: { doi: row["doi"], batch_id: batchId, environment: cfg.environment } });
    return "submitted";
  }
  const patch: Row = { attempt_count: attempts, last_error_code: r.code, last_error: clean(r.message, cfg) };
  if (r.retryable && attempts < 8) { patch["next_check_at"] = new Date(Date.now() + nextCheckDelayMs(attempts)).toISOString(); await release(String(row["id"]), patch); return "retry"; }
  await release(String(row["id"]), { ...patch, status: "failed" });
  await audit({ actor_id: null, actor_type: "SYSTEM", action: "crossref_deposit_failed", resource_type: "paper", resource_id: paperId, metadata: { doi: row["doi"], code: r.code } });
  return "failed";
}

async function checkLog(row: Row, cfg: CrossrefConfig): Promise<"registered" | "failed" | "waiting"> {
  const paperId = String(row["paper_id"]);
  const params = new URLSearchParams({ usr: cfg.username, pwd: cfg.password, file_name: String(row["file_name"] ?? ""), type: "result" });
  const checks = Number(row["check_count"] ?? 0) + 1;
  let text = "";
  try {
    const res = await timedFetch(`${CROSSREF_HOSTS[cfg.environment]}/servlet/submissionDownload?${params.toString()}`);
    text = await res.text();
    if (res.status === 401 || res.status === 403) {
      await release(String(row["id"]), { check_count: checks, next_check_at: new Date(Date.now() + 3600_000).toISOString(), last_error_code: "CROSSREF_AUTH_FAILED", last_error: "Crossref refused the username or password while reading the result" });
      return "waiting";
    }
  } catch (e) {
    await release(String(row["id"]), { check_count: checks, next_check_at: new Date(Date.now() + nextCheckDelayMs(checks)).toISOString(), last_error_code: "CROSSREF_TIMEOUT", last_error: clean(e instanceof Error ? e.message : "No answer", cfg) });
    return "waiting";
  }
  const out = parseSubmissionLog(text);
  if (out.state === "success") {
    const now = new Date().toISOString();
    // The record was corrected while this deposit was on its way: what Crossref now holds is already old, so the same DOI is sent again.
    const { data: fresh } = await dbx.from(TABLE).select("redeposit_reason").eq("id", String(row["id"])).maybeSingle();
    const again = !!fresh?.redeposit_reason;
    await release(String(row["id"]), { status: again ? "pending" : "registered", registered_at: (row["registered_at"] as string) ?? now, attempt_count: 0, check_count: again ? 0 : checks, next_check_at: null, last_result: clean(out.message, cfg), last_error_code: null, last_error: null });
    // Production only: the Crossref DOI becomes the DOI the site shows and cites. Test-system DOIs never appear publicly.
    if (cfg.environment === "production") await db.from("papers").update({ doi: String(row["doi"]) }).eq("id", paperId);
    await audit({ actor_id: null, actor_type: "SYSTEM", action: "crossref_doi_registered", resource_type: "paper", resource_id: paperId, metadata: { doi: row["doi"], environment: cfg.environment } });
    return "registered";
  }
  if (out.state === "failure") {
    await release(String(row["id"]), { status: "failed", check_count: checks, next_check_at: null, last_error_code: "CROSSREF_DEPOSIT_REJECTED", last_error: clean(out.message, cfg), last_result: clean(text.slice(0, 1000), cfg) });
    await audit({ actor_id: null, actor_type: "SYSTEM", action: "crossref_deposit_failed", resource_type: "paper", resource_id: paperId, metadata: { doi: row["doi"], code: "CROSSREF_DEPOSIT_REJECTED" } });
    return "failed";
  }
  // Still queued (or the log is not ready). Crossref can take from minutes to a few hours when busy.
  const gaveUp = checks >= 60; // about 12 hours of checks
  await release(String(row["id"]), { check_count: checks, next_check_at: new Date(Date.now() + nextCheckDelayMs(checks)).toISOString(), ...(gaveUp ? { status: "pending", last_error_code: "CROSSREF_NO_RESULT", last_error: "No result after many checks; it will be sent again." } : {}) });
  return "waiting";
}

/** Confirms registered DOIs in Crossref's public REST API (production only). Information only: the submission log already decided. */
async function verifyRegistered(limit: number) {
  const cfg = cfgResult();
  if (!cfg.ok || cfg.config.environment !== "production") return 0;
  const { data } = await dbx.from(TABLE).select("id, doi").eq("status", "registered").is("verified_at", null).limit(limit);
  let n = 0;
  for (const r of (data ?? []) as Array<{ id: string; doi: string }>) {
    try {
      const mailto = process.env["CROSSREF_MAILTO"] || cfg.config.depositorEmail;
      const res = await timedFetch(`${CROSSREF_REST_API}/works/${encodeURIComponent(r.doi)}`, { headers: { Accept: "application/json", "User-Agent": `Scholarly/1.0 (mailto:${mailto})` } });
      if (res.ok) { await dbx.from(TABLE).update({ verified_at: new Date().toISOString() }).eq("id", r.id); n++; }
    } catch { /* next run */ }
  }
  return n;
}

/** A production row is never touched while the site points at Crossref's test system: a "Success" there would say nothing about the real DOI. */
async function holdOtherEnvironment(row: Row, cfg: CrossrefConfig) {
  await release(String(row["id"]), { next_check_at: new Date(Date.now() + 3600_000).toISOString(), last_error_code: "OTHER_ENVIRONMENT", last_error: `This DOI belongs to Crossref ${String(row["environment"])}, but CROSSREF_ENVIRONMENT is ${cfg.environment}.` });
}

/** Sends due deposits and reads due results. Called by the cron (/api/public/publish/process), by publishPaper and by the admin button. */
export async function sweepCrossref(origin?: string, limit = 5, budgetMs = 20_000) {
  if (!crossrefEnabled()) return { enabled: false, submitted: 0, registered: 0, failed: 0, waiting: 0, verified: 0 };
  const cfg = requireConfig();
  await promoteTestRows(cfg);
  const { data, error } = await dbx.rpc("crossref_claim_due", { _owner: `sweep:${Date.now()}`, _limit: limit, _lease_seconds: LEASE_SECONDS });
  if (error) throw new Error(error.message);
  const out = { enabled: true, submitted: 0, registered: 0, failed: 0, waiting: 0, verified: 0 };
  const stop = Date.now() + budgetMs;
  for (const row of (data ?? []) as Row[]) {
    if (Date.now() > stop) { await release(String(row["id"]), {}); continue; }
    if (row["environment"] !== cfg.environment) { await holdOtherEnvironment(row, cfg); out.waiting++; continue; }
    try {
      if (row["status"] === "pending") { const r = await deposit(row, cfg, origin); if (r === "submitted") out.submitted++; else if (r === "failed") out.failed++; else out.waiting++; }
      else { const r = await checkLog(row, cfg); if (r === "registered") out.registered++; else if (r === "failed") out.failed++; else out.waiting++; }
    } catch (e) {
      log("crossref_sweep_error", { paper_id: row["paper_id"], error: clean(e instanceof Error ? e.message : "unknown", cfg) });
      await release(String(row["id"]), { next_check_at: new Date(Date.now() + 300_000).toISOString(), last_error_code: "INTERNAL", last_error: clean(e instanceof Error ? e.message : "unknown", cfg) }).catch(() => undefined);
    }
  }
  out.verified = await verifyRegistered(10).catch(() => 0);
  return out;
}

/** Sends one paper's deposit now (used right after publication). Never throws: a failure is recorded and the cron retries. */
export async function depositNow(paperId: string, origin?: string) {
  try {
    if (!crossrefEnabled()) return;
    const cfg = requireConfig();
    const { data } = await dbx.rpc("crossref_claim_one", { _paper_id: paperId, _owner: `publish:${Date.now()}`, _lease_seconds: LEASE_SECONDS });
    const row = data as Row | null;
    if (!row || !row["id"]) return;
    if (row["environment"] !== cfg.environment) { await holdOtherEnvironment(row, cfg); return; }
    if (row["status"] !== "pending") { await release(String(row["id"]), {}); return; }
    await deposit(row, cfg, origin);
  } catch (e) { log("crossref_deposit_now_failed", { paper_id: paperId, error: clean(e instanceof Error ? e.message : "unknown") }); }
}

/** After a correction changed the public metadata: send the same DOI again with the new metadata. Never throws. */
export async function markForRedeposit(paperId: string, reason: string) {
  try {
    if (!crossrefEnabled()) return;
    await dbx.from(TABLE).update({ status: "pending", next_check_at: null, attempt_count: 0, check_count: 0, redeposit_reason: reason.slice(0, 300) }).eq("paper_id", paperId).in("status", ["registered", "failed"]);
    // A deposit already on its way carries the old metadata: leave a note, and the result check sends the DOI again.
    await dbx.from(TABLE).update({ redeposit_reason: reason.slice(0, 300) }).eq("paper_id", paperId).in("status", ["pending", "submitted"]);
  } catch (e) { log("crossref_redeposit_mark_failed", { paper_id: paperId, error: e instanceof Error ? e.message : "unknown" }); }
}

// ---------------------------------------------------------------- public DOI shown on the site

/**
 * The DOI to show for a paper. A Crossref DOI wins once Crossref confirmed it (or, for a new article published with Crossref on and
 * Zenodo off, once it is the paper's own DOI). An earlier Zenodo DOI is returned separately so the page can still show it.
 */
export async function publicDoiFor(paperId: string, zenodoRec: { status?: string | null; doi?: string | null } | null, paperDoi?: string | null) {
  const zenodo = zenodoRec?.status === "VERIFIED" && zenodoRec.doi ? zenodoRec.doi : null;
  const { data } = await dbx.from(TABLE).select("doi, status, environment, registered_at").eq("paper_id", paperId).maybeSingle();
  const cr = data as { doi: string; status: string; environment: string; registered_at: string | null } | null;
  const crShown = cr && cr.environment === "production" && (cr.status === "registered" || !!cr.registered_at || (paperDoi && paperDoi.toLowerCase() === cr.doi.toLowerCase())) ? cr.doi : null;
  if (crShown) return { doi: crShown, agency: "crossref" as const, pending: cr!.status !== "registered" && !cr!.registered_at, earlierDoi: zenodo && zenodo.toLowerCase() !== crShown.toLowerCase() ? zenodo : null };
  return { doi: zenodo, agency: zenodo ? ("zenodo" as const) : null, pending: false, earlierDoi: null };
}

// ---------------------------------------------------------------- admin

interface CrossrefRowFields { paper_id: string; doi: string; status: string; environment: string; related_doi: string | null; submitted_at: string | null; registered_at: string | null; verified_at: string | null; last_error_code: string | null; last_error: string | null; redeposit_reason: string | null; updated_at: string }
export interface CrossrefListRow extends CrossrefRowFields { scholarpress_id: string | null; title: string | null }

export async function crossrefOverview(actorId: string) {
  await requireRole(actorId, STAFF);
  const pub = publicCrossrefConfig(cfgResult());
  const { data: rows } = await dbx.from(TABLE).select("paper_id, doi, status, environment, related_doi, submitted_at, registered_at, verified_at, last_error_code, last_error, redeposit_reason, updated_at").order("updated_at", { ascending: false }).limit(300);
  const list = (rows ?? []) as Row[];
  const ids = list.map((r) => String(r["paper_id"]));
  const { data: papers } = ids.length ? await db.from("papers").select("id, scholarpress_id, title").in("id", ids) : { data: [] as Array<{ id: string; scholarpress_id: string; title: string }> };
  const pmap = new Map((papers ?? []).map((p) => [p.id, p]));
  const { count: publicCount } = await db.from("papers").select("id", { count: "exact", head: true }).in("status", [...DEPOSITABLE_STATUSES]).is("deleted_at", null).eq("restricted", false).eq("is_test", false);
  // Counted in the database, not from the (limited) list below.
  const states = ["pending", "submitted", "registered", "failed"] as const;
  const n = await Promise.all(states.map(async (s) => ((await dbx.from(TABLE).select("id", { count: "exact", head: true }).eq("status", s)) as { count: number | null }).count ?? 0));
  const counts: Record<string, number> = Object.fromEntries(states.map((s, i) => [s, n[i] ?? 0]));
  const total = n.reduce((a, b) => a + b, 0);
  return {
    config: pub, publicArticles: publicCount ?? 0, notQueued: Math.max(0, (publicCount ?? 0) - total), counts,
    rows: list.map((r): CrossrefListRow => ({ ...(r as unknown as CrossrefRowFields), scholarpress_id: pmap.get(String(r["paper_id"]))?.scholarpress_id ?? null, title: pmap.get(String(r["paper_id"]))?.title ?? null })),
  };
}

/** Creates "pending" rows for every public article that has none yet (the backfill Crossref asked for). Sends nothing by itself. */
export async function queueBackfill(actorId: string) {
  await requireRole(actorId, ADMINS);
  requireConfig();
  const { data: papers } = await db.from("papers").select("id").in("status", [...DEPOSITABLE_STATUSES]).is("deleted_at", null).eq("restricted", false).eq("is_test", false).neq("doi_eligible", false).order("published_at", { ascending: true }).limit(2000);
  const { data: have } = await dbx.from(TABLE).select("paper_id");
  const done = new Set(((have ?? []) as Array<{ paper_id: string }>).map((r) => r.paper_id));
  let queued = 0;
  for (const p of papers ?? []) { if (done.has(p.id)) continue; await ensureRow(p.id, actorId); queued++; }
  await audit({ actor_id: actorId, action: "crossref_backfill_queued", resource_type: "settings", metadata: { queued } });
  return { queued };
}

/** Builds the deposit XML for one article without sending anything, so it can be checked first. */
export async function previewXml(actorId: string, paperId: string, origin?: string) {
  await requireRole(actorId, STAFF);
  const cfg = requireConfig();
  const { data: existing } = await dbx.from(TABLE).select("*").eq("paper_id", paperId).maybeSingle();
  let row = existing as Row | null;
  if (!row) {
    const { data: p } = await db.from("papers").select("scholarpress_id").eq("id", paperId).maybeSingle();
    if (!p) throw new Error("Paper not found");
    row = { doi: doiForArticle(cfg.prefix, cfg.suffixNamespace, p.scholarpress_id), related_doi: await existingZenodoDoi(paperId) };
  }
  const { xml, problems } = await buildXmlFor(paperId, row, cfg, origin);
  return { xml, problems, doi: String(row["doi"]) };
}

export async function retryDeposit(actorId: string, paperId: string) {
  await requireRole(actorId, ADMINS);
  const { error } = await dbx.from(TABLE).update({ status: "pending", next_check_at: null, attempt_count: 0, check_count: 0, last_error_code: null, last_error: null }).eq("paper_id", paperId).eq("status", "failed");
  if (error) throw new Error(error.message);
  await audit({ actor_id: actorId, action: "crossref_retry_requested", resource_type: "paper", resource_id: paperId, metadata: {} });
  return { ok: true };
}

export async function runSweepNow(actorId: string, origin?: string) {
  await requireRole(actorId, ADMINS);
  return sweepCrossref(origin, 10);
}

/** Checks the credentials against the submission-log endpoint without sending a deposit. */
export async function testCredentials(actorId: string) {
  await requireRole(actorId, ADMINS);
  const cfg = requireConfig();
  const params = new URLSearchParams({ usr: cfg.username, pwd: cfg.password, file_name: `scholarly-connection-test-${Date.now()}.xml`, type: "result" });
  try {
    const res = await timedFetch(`${CROSSREF_HOSTS[cfg.environment]}/servlet/submissionDownload?${params.toString()}`);
    const text = await res.text();
    if (res.status === 401 || res.status === 403 || /incorrect|unauthori[sz]ed|login failed|not authorized/i.test(text)) return { ok: false, message: "Crossref refused the username or password." };
    return { ok: true, message: `Crossref ${cfg.environment} answered and accepted the login.` };
  } catch (e) { return { ok: false, message: clean(e instanceof Error ? e.message : "No answer from Crossref", cfg) }; }
}

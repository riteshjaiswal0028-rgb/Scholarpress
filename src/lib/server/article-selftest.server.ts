// Article self-test (admin only). The screen calls runStep() once per step, so no single request has to outlive the hosting time limit
// and the admin sees progress live. Every step records what it checked; nothing here "fixes" anything except cleaning up after itself.
//
// Safety: all work is done on a synthetic author (e-mail @selftest.invalid) and a paper titled "[Test] ...". assertTestPaper() re-checks
// that on EVERY step, so a tampered request can never make the test (or its cleanup) touch a real paper. Mail to @selftest.invalid is
// never delivered (mail.server.ts), the paper and its payment are flagged is_test so they stay out of real statistics, and the paper is
// erased at the end unless "keep" was chosen.
import { PDFDocument } from "pdf-lib";
import { db, dbx, audit, getRoles, getStatus, certificateSiteUrl } from "./core.server";
import { SCHOLARPRESS_ID_RE } from "@/lib/domain/scholarly";
import { PUBLIC_STATUSES } from "@/lib/domain/constants";
import { isTransitionAllowed } from "@/lib/domain/state-machine";
import { validateRights } from "@/lib/domain/rights-policy";
import { parseReferences } from "@/lib/domain/references";
import { scanManuscript, sha256Hex } from "@/lib/domain/file-security";
import { scanAndSanitizeManuscript } from "@/lib/domain/pdf-sanitize";
import {
  AUTHORS, SELFTEST_DOI, buildSubmissionMeta, chainProblems, explainError, isSelfTestEmail, isSelfTestTitle, manuscriptMarker,
  selfTestEmail, statusFromChecks, summarizeChecks,
  type Check, type RunContext, type SelfTestOptions, type StepId, type StepResult,
} from "@/lib/domain/article-selftest";
import { buildManuscriptPdf } from "@/lib/domain/article-selftest-pdf";

export interface StepEnv { actorId: string; origin: string; options: SelfTestOptions; attempt: number }
type Out = { ctx?: Partial<RunContext>; retryAfterMs?: number; skipped?: string } | void;
type Handler = (ctx: RunContext, c: Collector, env: StepEnv) => Promise<Out>;

class Collector {
  checks: Check[] = [];
  pass(name: string, detail?: string) { this.checks.push({ name, level: "pass", detail }); }
  info(name: string, detail?: string) { this.checks.push({ name, level: "info", detail }); }
  warn(name: string, detail?: string, fix?: string) { this.checks.push({ name, level: "warn", detail, fix }); }
  fail(name: string, detail?: string, fix?: string) { this.checks.push({ name, level: "fail", detail, fix }); }
  /** Passes when `ok`; otherwise fails (or warns) with the explanation. */
  expect(ok: boolean, name: string, onFail: { detail?: string | undefined; fix?: string | undefined; warn?: boolean | undefined }, passDetail?: string | undefined) {
    if (ok) this.pass(name, passDetail); else if (onFail.warn) this.warn(name, onFail.detail, onFail.fix); else this.fail(name, onFail.detail, onFail.fix);
  }
}

const ago = (m: string, e: unknown) => `${m}: ${e instanceof Error ? e.message : String(e)}`;
const BUCKET = "manuscripts";

/** The paper (and its owner) must be this run's synthetic data. Throws otherwise: the step never runs. */
async function assertTestPaper(ctx: RunContext) {
  if (!ctx.paperId || !ctx.ownerId) throw new Error("No test paper yet");
  const { data: p } = await dbx.from("papers").select("id, owner_id, title, is_test").eq("id", ctx.paperId).maybeSingle();
  if (!p) return; // already erased: cleanup treats this as done
  if (p.owner_id !== ctx.ownerId || p.is_test !== true || !isSelfTestTitle(p.title as string)) throw new Error("Refusing to act on a paper that is not a self-test article");
  const u = await db.auth.admin.getUserById(ctx.ownerId);
  if (!isSelfTestEmail(u.data?.user?.email)) throw new Error("Refusing to act: the paper's owner is not a self-test account");
}

async function createUser(runId: string, kind: string, name: string, roles: string[]) {
  const email = selfTestEmail(runId, kind);
  const { data, error } = await db.auth.admin.createUser({ email, email_confirm: true, password: `${crypto.randomUUID()}Aa1!`, user_metadata: { full_name: name, selftest: true } });
  if (error || !data.user) throw new Error(`Could not create the test account ${email}: ${error?.message ?? "no user returned"}`);
  const id = data.user.id;
  const prof = await dbx.from("profiles").upsert({ id, email, display_name: name, details_completed: true }, { onConflict: "id" });
  if (prof.error) throw new Error(`Could not create the test profile: ${prof.error.message}`);
  for (const role of roles) {
    const r = await dbx.from("user_roles").insert({ user_id: id, role });
    if (r.error && r.error.code !== "23505") throw new Error(`Could not give the test account the ${role} role: ${r.error.message}`);
  }
  return { id, email };
}

async function http(url: string) {
  try { return await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "scholarly-selftest" } }); }
  catch { return null; }
}
const httpLevel = (c: Collector, name: string, r: Response | null, okDetail: string, fix: string) => {
  if (!r) c.warn(name, "The server could not reach its own public address (network or DNS).", "Check PUBLIC_SITE_URL, then open the page in a browser.");
  else if (r.status === 401 || r.status === 403) c.warn(name, `The address answered ${r.status}: probably deployment protection on a preview URL.`, "Run the test on the production address, or turn protection off for the check.");
  else if (r.status !== 200) c.fail(name, `The address answered ${r.status}.`, fix);
  else c.pass(name, okDetail);
};

// ---------------------------------------------------------------------------------------------------------------------------------
const TABLES = ["papers", "paper_versions", "paper_authors", "paper_references", "rights_declarations", "ethics_declarations", "ai_runs", "decisions", "payments", "certificates", "notifications", "email_outbox", "doi_records", "audit_logs", "submission_attempts", "review_assignments", "products", "product_prices", "profiles", "user_roles", "editorial_settings"];
const COLUMNS: Array<[string, string, string]> = [["profiles", "phone", "0055"], ["papers", "is_test", "0034"], ["papers", "review_waived", "0039"], ["papers", "deleted_at", "the article-removal migration"], ["payments", "recorded_by", "0054"], ["payments", "is_test", "0034"], ["certificates", "is_test", "0034"]];

const preflight: Handler = async (_ctx, c, env) => {
  for (const t of TABLES) {
    const r = await dbx.from(t).select("*", { count: "exact", head: true });
    c.expect(!r.error, `Table ${t} is reachable`, { detail: r.error?.message, fix: "Apply the migrations in drizzle/migrations to this Supabase project." });
  }
  for (const [t, col, mig] of COLUMNS) {
    const r = await dbx.from(t).select(col).limit(1);
    c.expect(!r.error, `Column ${t}.${col} exists`, { detail: r.error?.message, fix: `Apply migration ${mig}.` });
  }
  const b = await db.storage.listBuckets();
  const names = new Set((b.data ?? []).map((x) => x.name));
  if (b.error) c.warn("Storage buckets could not be listed", b.error.message, "Check the service-role key.");
  else for (const n of [BUCKET, "certificates"]) c.expect(names.has(n), `Storage bucket "${n}" exists`, { detail: "The bucket is missing, so uploads or certificates will fail.", fix: `Create a private bucket named "${n}" in Supabase Storage.` });
  try { const p = await import("./payments.server"); const price = await p.priceFor("INR"); c.pass("Publication fee is configured", `${(price.amountMinor / 100).toFixed(2)} INR`); } catch (e) { c.fail("Publication fee is configured", ago("Fee lookup failed", e), "Seed the PUBLICATION_PROCESSING product and an active INR price."); }
  const { getSettings } = await import("./review.server");
  const s = await getSettings();
  c.info("Review settings", `${s.reviews_required} review(s) required, default model ${s.default_review_model}, journal mode ${s.journal_mode_enabled ? "on" : "off"}`);
  const roles = await getRoles(env.actorId);
  c.expect(roles.some((r) => r === "admin" || r === "super_admin"), "You are an administrator", { detail: "The editorial decision step needs an admin or super_admin account.", fix: "Run the test from an administrator account." });
  const ai = ["GEMINI_API_KEY", "GROQ_API_KEY", "ANTHROPIC_API_KEY"].filter((k) => !!process.env[k]);
  if (ai.length) c.pass("AI screening provider key present", ai.map((k) => k.replace("_API_KEY", "").toLowerCase()).join(", ")); else c.warn("No AI provider key is set", "Screening still works: papers go straight to an editor for manual screening.", "Set GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY to enable AI screening.");
  const { mailConfigured } = await import("./mail.server");
  if (mailConfigured()) c.pass("Mail is configured"); else c.warn("Mail is not configured", "Authors get in-app notifications only.", "Set GMAIL_SENDER and the Gmail credentials (docs/MAIL_SETUP.md).");
  const z = (process.env["ZENODO_ENVIRONMENT"] ?? "").trim().toLowerCase();
  c.info("DOI mode", z === "sandbox" ? "Zenodo sandbox (the test registers a sandbox DOI)" : z === "production" ? "Zenodo production (the test will NOT create a real DOI and stops before publication)" : "Zenodo off (no DOI is created)");
  if (process.env["PUBLIC_SITE_URL"]?.trim()) c.pass("PUBLIC_SITE_URL is set", certificateSiteUrl(env.origin)); else c.warn("PUBLIC_SITE_URL is not set", `Certificate links would use ${certificateSiteUrl(env.origin)}.`, "Set PUBLIC_SITE_URL to the public address so printed QR links stay valid.");
};

const rules: Handler = async (_ctx, c) => {
  const fake = new TextEncoder().encode("MZ\u0090\u0000 this is not a pdf, it is a renamed program");
  const s1 = scanManuscript(fake, "paper.pdf", "application/pdf");
  c.expect(!s1.passed, "A renamed non-PDF file is refused", { detail: "A file that is not a PDF was accepted as one.", fix: "Check scanManuscript in file-security.ts." }, s1.reasons[0]);
  const s2 = scanManuscript(new Uint8Array(0), "paper.pdf", "application/pdf");
  c.expect(!s2.passed, "An empty file is refused", { detail: "An empty upload was accepted.", fix: "Check scanManuscript in file-security.ts." });
  const good = { is_author: true, coauthor_permission: true, has_upload_rights: true, previously_published: false, manuscript_version_type: "ORIGINAL_SUBMISSION" as const, third_party_content: false, ai_processing_consent: true };
  c.expect(validateRights(good, { authorCount: 3 }).length === 0, "A complete rights declaration is accepted", { detail: "Valid rights were rejected." });
  c.expect(validateRights({ ...good, ai_processing_consent: false }, { authorCount: 1 }).length > 0, "Missing AI-screening consent is refused", { detail: "A submission without AI consent would pass." });
  c.expect(validateRights({ ...good, is_author: false }, { authorCount: 1 }).length > 0, "Not being an author is refused", { detail: "A non-author could submit." });
  c.expect(validateRights({ ...good, coauthor_permission: false }, { authorCount: 3 }).length > 0, "Several authors without co-author agreement are refused", { detail: "Co-author permission is not enforced." });
  const refs = parseReferences(buildSubmissionMeta("rules-check").references);
  c.expect(refs.length === 5, "The reference list is split into 5 entries", { detail: `Found ${refs.length}.`, fix: "Check parseReferences in references.ts." });
  c.expect(refs.filter((r) => r.doi).length === 1, "Exactly one DOI is recognised in the references", { detail: "DOI detection is off." });
  c.expect(!isTransitionAllowed("SUBMITTED", "PUBLISHED"), "A paper cannot jump from Submitted to Published", { detail: "state-machine.ts allows an illegal jump." });
  c.expect(!isTransitionAllowed("REVIEW_REQUIRED", "PUBLISHED"), "A paper cannot be published straight from screening", { detail: "state-machine.ts allows an illegal jump." });
  c.expect(isTransitionAllowed("PUBLICATION_PENDING", "PUBLISHED"), "Publication is reachable from production", { detail: "The final step of the workflow is blocked." });
};

const manuscript: Handler = async (ctx, c) => {
  const bytes = await buildManuscriptPdf(ctx.runId); const anon = await buildManuscriptPdf(ctx.runId, { anonymous: true });
  const pages = (await PDFDocument.load(bytes)).getPageCount();
  c.expect(pages >= 3, "The dummy PDF has several pages", { detail: `${pages} page(s).` }, `${pages} pages, ${(bytes.length / 1024).toFixed(1)} KB`);
  const scanned = await scanAndSanitizeManuscript(bytes, "selftest-manuscript.pdf", "application/pdf");
  c.expect(scanned.scan.passed, "The file scan accepts it", { detail: scanned.scan.reasons.join("; "), fix: "The scanner rejects a plain generated PDF: check file-security.ts and pdf-sanitize.ts." });
  const { extractPdfText } = await import("./pipeline.server");
  const text = await extractPdfText(scanned.bytes);
  c.expect(text.includes(manuscriptMarker(ctx.runId)), "Its text can be read back", { detail: "Text extraction returned nothing recognisable. Screening would see an empty manuscript.", fix: "Check the PDF text extractor (unpdf) in this runtime." }, `${text.length} characters`);
  c.expect(text.includes(SELFTEST_DOI), "The DOI in the reference list is found in the text", { detail: "The DOI was not present in the extracted text.", warn: true });
  const anonText = await extractPdfText(anon);
  c.expect(!anonText.includes(AUTHORS[0]!.full_name), "The anonymized copy contains no author name", { detail: "The anonymized copy still names the author." });
};

const author: Handler = async (ctx, c) => {
  const a = await createUser(ctx.runId, "author", AUTHORS[0]!.full_name, ["researcher"]);
  c.pass("Test author account created", a.email);
  const roles = await getRoles(a.id);
  c.expect(!roles.some((r) => r === "admin" || r === "super_admin" || r === "editor"), "The test author has no staff role", { detail: `Roles: ${roles.join(", ")}` });
  return { ctx: { ownerId: a.id, ownerEmail: a.email } };
};

const submit: Handler = async (ctx, c) => {
  if (!ctx.ownerId) throw new Error("No test author");
  const { submitPaperServer } = await import("./submission.server");
  const meta = buildSubmissionMeta(ctx.runId);
  const file = new File([(await buildManuscriptPdf(ctx.runId)) as unknown as BlobPart], "selftest-manuscript.pdf", { type: "application/pdf" });
  const anon = new File([(await buildManuscriptPdf(ctx.runId, { anonymous: true })) as unknown as BlobPart], "selftest-anonymous.pdf", { type: "application/pdf" });
  const res = await submitPaperServer(ctx.ownerId, meta as never, file, anon, `selftest-${ctx.runId}`).catch((e: unknown) => {
    // Authors get a generic text; the admin self-test also gets the raw database/storage cause so the failure can be fixed.
    const detail = (e as { detail?: string } | null)?.detail;
    throw new Error(`${e instanceof Error ? e.message : String(e)}${detail ? ` | Cause: ${detail}` : ""}`);
  });
  c.pass("The submission was accepted", `paper ${res.id}`);
  // Flag it as a test at once, before any certificate or statistic can pick it up.
  const mark = await dbx.from("papers").update({ is_test: true }).eq("id", res.id);
  c.expect(!mark.error, "The paper is flagged as a test", { detail: mark.error?.message, fix: "Apply migration 0034 (papers.is_test)." });
  const { data: p } = await dbx.from("papers").select("id, status, public_id, scholarpress_id, title, keywords, owner_id, current_version_id, article_type").eq("id", res.id).single();
  c.expect(p?.status === "SUBMITTED", "The paper starts as Submitted", { detail: `Status is ${p?.status}.` });
  c.expect(!!p?.public_id, "A public reference was assigned", { detail: "public_id is empty.", fix: "Check the reference-number trigger." }, p?.public_id);
  c.expect(p?.title === meta.title, "The title was stored unchanged", { detail: `Stored: ${p?.title}`, warn: true });
  c.expect((p?.keywords ?? []).length === 3, "Keywords were stored", { detail: `${(p?.keywords ?? []).length} stored, 3 sent.` });
  const { data: authors } = await dbx.from("paper_authors").select("full_name, is_corresponding, user_id").eq("paper_id", res.id).order("position");
  c.expect((authors ?? []).length === 3, "All 3 authors were stored", { detail: `${(authors ?? []).length} stored.` });
  c.expect((authors ?? []).filter((x: { is_corresponding: boolean }) => x.is_corresponding).length === 1, "Exactly one corresponding author", { detail: "Zero or several corresponding authors." });
  const { data: refs } = await dbx.from("paper_references").select("id, doi").eq("paper_id", res.id);
  c.expect((refs ?? []).length === 5, "All 5 references were stored", { detail: `${(refs ?? []).length} stored.` });
  const { data: v } = await dbx.from("paper_versions").select("id, storage_path, file_hash, file_size, anonymized_storage_path, author_name_at_submission").eq("paper_id", res.id).limit(1).single();
  c.expect(!!v?.storage_path, "A manuscript version row exists", { detail: "No version row." });
  if (v?.storage_path) {
    const dl = await db.storage.from(BUCKET).download(v.storage_path);
    if (dl.error || !dl.data) c.fail("The uploaded file is in storage", dl.error?.message ?? "Download returned nothing.", "Check the manuscripts bucket and its policies.");
    else { const h = await sha256Hex(new Uint8Array(await dl.data.arrayBuffer())); c.expect(h === v.file_hash, "The stored file matches its recorded hash", { detail: "The stored bytes differ from the hash on record.", fix: "Check the upload path in submission.server.ts." }); }
  }
  c.expect(!!v?.anonymized_storage_path, "The anonymized copy was stored", { detail: "Double-anonymous review would not be possible." });
  c.expect(v?.author_name_at_submission === AUTHORS[0]!.full_name, "The certificate name is the corresponding author", { detail: `Recorded: ${v?.author_name_at_submission}` });
  const { data: rt } = await dbx.from("rights_declarations").select("ai_processing_consent").eq("paper_id", res.id).limit(1);
  c.expect(rt?.[0]?.ai_processing_consent === true, "The rights declaration was stored", { detail: "No rights declaration row." });
  const { data: n } = await dbx.from("notifications").select("kind").eq("user_id", ctx.ownerId).eq("kind", "submission_received");
  c.expect((n ?? []).length === 1, "The author was told the submission arrived", { detail: `${(n ?? []).length} notification(s).`, warn: true });
  return { ctx: { paperId: res.id, publicId: p?.public_id ?? undefined, scholarpressId: p?.scholarpress_id ?? undefined } };
};

const replay: Handler = async (ctx, c) => {
  const { submitPaperServer } = await import("./submission.server");
  const meta = buildSubmissionMeta(ctx.runId);
  const file = new File([(await buildManuscriptPdf(ctx.runId)) as unknown as BlobPart], "selftest-manuscript.pdf", { type: "application/pdf" });
  const anon = new File([(await buildManuscriptPdf(ctx.runId, { anonymous: true })) as unknown as BlobPart], "selftest-anonymous.pdf", { type: "application/pdf" });
  const again = await submitPaperServer(ctx.ownerId!, meta as never, file, anon, `selftest-${ctx.runId}`);
  c.expect(again.replayed === true, "The second submit is recognised as a replay", { detail: "It was treated as a new submission.", fix: "Check claim_submission_attempt and the idempotency key." });
  c.expect(again.id === ctx.paperId, "It returns the same paper", { detail: `Got ${again.id}.` });
  const { count } = await dbx.from("papers").select("id", { count: "exact", head: true }).eq("owner_id", ctx.ownerId);
  c.expect(count === 1, "Only one paper exists for the author", { detail: `${count} papers.`, fix: "Double clicking Submit creates duplicates." });
};

const paywall: Handler = async (ctx, c, env) => {
  const pay = await import("./payments.server");
  if (await pay.feeCleared(ctx.paperId!)) { c.warn("The paywall is paused", "The fee counts as settled (master pause or waiver), so this check cannot run.", "Switch the paywall back on to test it."); return; }
  const { runScreening } = await import("./pipeline.server");
  const r = (await runScreening(ctx.paperId!, null, env.origin)) as { skipped?: boolean; status?: string };
  c.expect(r.skipped === true && r.status === "PAYMENT_REQUIRED", "Screening refuses to start before payment", { detail: `Screening answered ${JSON.stringify(r)}.`, fix: "AI budget is spent on unpaid papers: check feeCleared in screenPaper." });
  const st = await getStatus(ctx.paperId!);
  c.expect(st === "SUBMITTED", "The paper stays Submitted", { detail: `Status is ${st}.` });
  const { count } = await dbx.from("ai_runs").select("id", { count: "exact", head: true }).eq("paper_id", ctx.paperId);
  c.expect((count ?? 0) === 0, "No AI run was started", { detail: `${count} run(s) exist.` });
};

const payment: Handler = async (ctx, c, env) => {
  const pay = await import("./payments.server");
  if (await pay.feeCleared(ctx.paperId!)) {
    c.warn("No payment was needed", "The paywall is paused for this account, so screening is started directly.");
    const { runScreening } = await import("./pipeline.server");
    await runScreening(ctx.paperId!, null, env.origin);
    return;
  }
  const r = await pay.adminRunTestPayment(env.actorId, ctx.paperId!, env.origin);
  c.pass("A test payment was created and settled", r.orderId);
  // adminRunTestPayment does not flag the row; do it here so test money never reaches the founder statistics.
  const flag = await dbx.from("payments").update({ is_test: true }).eq("order_id", r.orderId);
  c.expect(!flag.error, "The payment is flagged as a test", { detail: flag.error?.message });
  const { data: p } = await dbx.from("payments").select("status, provider, amount_minor, currency, paper_id").eq("order_id", r.orderId).single();
  c.expect(p?.status === "PAID", "The payment is PAID", { detail: `Status is ${p?.status}.`, fix: "Check finalizePayment and canPaymentTransition." }, `${((p?.amount_minor ?? 0) / 100).toFixed(2)} ${p?.currency}`);
  c.expect(p?.paper_id === ctx.paperId, "The payment belongs to the paper", { detail: "paper_id differs." });
  const { data: n } = await dbx.from("notifications").select("kind").eq("user_id", ctx.ownerId).eq("kind", "payment_paid");
  c.expect((n ?? []).length >= 1, "The author was told the payment succeeded", { detail: "No payment notification.", warn: true });
  return { ctx: { orderId: r.orderId } };
};

const SCREEN_DONE = new Set(["REVIEW_REQUIRED", "REVIEWER_ASSIGNMENT", "PEER_REVIEW", "EDITORIAL_DECISION", "ACCEPTED", "PUBLICATION_PENDING", "PUBLISHED"]);
const screening: Handler = async (ctx, c, env) => {
  let st = await getStatus(ctx.paperId!);
  const { data: running } = await dbx.from("ai_runs").select("id").eq("paper_id", ctx.paperId).in("status", ["QUEUED", "RUNNING"]).limit(1);
  if (!SCREEN_DONE.has(st) && (running?.length ?? 0) > 0 && env.attempt < 12) return { retryAfterMs: 3000 };
  if (!SCREEN_DONE.has(st)) {
    c.warn("Screening did not finish by itself", `Status is ${st}. Starting it manually.`, "After payment, finalizePayment should start screening. Check its log line screening_after_payment_failed.");
    const { runScreening } = await import("./pipeline.server");
    try { await runScreening(ctx.paperId!, null, env.origin, { bypassFee: true }); } catch (e) { c.fail("Manual screening failed", ago("runScreening", e)); }
    st = await getStatus(ctx.paperId!);
  }
  c.expect(st === "REVIEW_REQUIRED", "The paper reached the editor queue (Review required)", { detail: `Status is ${st}.`, fix: "Screening is stuck. Open the paper in Admin and check ai_runs for its error." });
  const { data: run } = await dbx.from("ai_runs").select("status, provider, model_name, error, latency_ms, deterministic_signals").eq("paper_id", ctx.paperId).order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (!run) { c.fail("A screening run was recorded", "No ai_runs row exists."); return undefined; }
  if (run.status === "COMPLETED") c.pass("AI screening completed", `${run.provider} ${run.model_name}, ${run.latency_ms ?? "?"} ms`);
  else c.warn("AI screening did not complete", `Run status ${run.status}: ${String(run.error ?? "no error recorded").slice(0, 240)}`, "The paper still reached an editor (safe fallback). Check the AI key, quota and AI_PROVIDER_TIMEOUT_MS.");
  const sig = (run.deterministic_signals ?? {}) as { security?: { passed?: boolean }; metadata?: { text_chars?: number }; similarity?: { duplicate_file?: boolean }; citations?: { checked?: number; invalid?: number } };
  c.expect(sig.security?.passed === true, "The file security check passed", { detail: "The security scan failed on the generated PDF." });
  c.expect((sig.metadata?.text_chars ?? 0) > 500, "The manuscript text was read", { detail: `${sig.metadata?.text_chars ?? 0} characters extracted.`, fix: "Text extraction failed at screening time." }, `${sig.metadata?.text_chars} characters`);
  c.expect(sig.similarity?.duplicate_file !== true, "No duplicate file was flagged", { detail: "A previous paper has the same file hash.", warn: true });
  if (sig.citations) c.info("Citation check", `${sig.citations.checked ?? 0} DOI(s) checked, ${sig.citations.invalid ?? 0} invalid`);
  const { data: d } = await dbx.from("decisions").select("outcome, source").eq("paper_id", ctx.paperId).eq("source", "MACHINE");
  c.expect((d ?? []).length >= 1 && d[0].outcome === "REVIEW_REQUIRED", "A machine recommendation was stored for the editor", { detail: "No MACHINE decision row (advisory)." , warn: true });
  const { data: n } = await dbx.from("notifications").select("kind").eq("user_id", ctx.ownerId).eq("kind", "screening_complete");
  c.expect((n ?? []).length >= 1, "The author was told screening finished", { detail: "No screening_complete notification.", warn: true });
  return undefined;
};

const authority: Handler = async (ctx, c, env) => {
  const { recordDecision } = await import("./review.server");
  let refused = false; let msg = "";
  try { await recordDecision(ctx.paperId!, ctx.ownerId!, "REJECT", "Self-test: the author tries to reject their own paper.", env.origin); } catch (e) { refused = true; msg = e instanceof Error ? e.message : String(e); }
  c.expect(refused, "The author is refused when deciding their own paper", { detail: "The uploader was able to record a decision on their own paper.", fix: "This is a serious hole: check requireHandlingEditor in review.server.ts." }, msg);
  const st = await getStatus(ctx.paperId!);
  c.expect(st === "REVIEW_REQUIRED", "The paper status did not change", { detail: `Status is ${st}.` });
};

const review: Handler = async (ctx, c, env) => {
  if (env.options.reviewPath === "fast_track") { c.info("Peer review skipped", "Fast-track was chosen: the administrator approves without review in the next step."); return; }
  const rv = await import("./review.server");
  const settings = await rv.getSettings();
  const need = Math.min(Math.max(settings.reviews_required, 1), 3);
  await rv.startPeerReview(ctx.paperId!, env.actorId);
  let st = await getStatus(ctx.paperId!);
  c.expect(st === "REVIEWER_ASSIGNMENT", "Peer review started (Reviewer assignment)", { detail: `Status is ${st}.` });
  const ids: string[] = []; const assignments: string[] = [];
  for (let i = 1; i <= need; i++) {
    const u = await createUser(ctx.runId, `reviewer${i}`, `Test Reviewer ${i}`, ["researcher", "reviewer"]); ids.push(u.id);
    const inv = await rv.inviteReviewer(ctx.paperId!, env.actorId, u.id, 7); assignments.push(inv.id);
  }
  c.pass(`${need} reviewer(s) invited`, "double-anonymous model needs the anonymized copy, which was supplied");
  for (let i = 0; i < need; i++) await rv.respondToInvitation(assignments[i]!, ids[i]!, true, "NONE");
  st = await getStatus(ctx.paperId!);
  c.expect(st === "PEER_REVIEW", "The paper is under peer review once a reviewer accepts", { detail: `Status is ${st}.` });
  const view = await rv.reviewerManuscript(assignments[0]!, ids[0]!);
  c.expect(!!view.url, "A reviewer can open the manuscript", { detail: "No signed link was produced.", fix: "Check the anonymized file path and the manuscripts bucket." });
  const authorsHidden = (view as { authors: unknown }).authors === null;
  c.expect(authorsHidden || view.review_model !== "DOUBLE_ANONYMOUS", "Authors stay hidden under double-anonymous review", { detail: "The reviewer was shown the author list." });
  for (let i = 0; i < need; i++) await rv.submitReview(assignments[i]!, ids[i]!, { recommendation: "ACCEPT", comments_to_author: "Self-test review: the synthetic manuscript is suitable for publication.", confidential_to_editor: "Self-test review." });
  st = await getStatus(ctx.paperId!);
  c.expect(st === "EDITORIAL_DECISION", "Enough reviews moved it to Editorial decision", { detail: `Status is ${st}.`, fix: "Check reviews_required in editorial settings and submitReview." });
  const { data: certs } = await dbx.from("certificates").select("id").eq("paper_id", ctx.paperId).eq("certificate_type", "PEER_REVIEW");
  c.expect((certs ?? []).length === need, "Each reviewer received a review certificate", { detail: `${(certs ?? []).length} of ${need}.`, warn: true, fix: "Reviewer certificates are retried by the daily sweep." });
  return { ctx: { reviewerIds: ids, assignmentIds: assignments } };
};

const decision: Handler = async (ctx, c, env) => {
  const { recordDecision } = await import("./review.server");
  const fast = env.options.reviewPath === "fast_track";
  await recordDecision(ctx.paperId!, env.actorId, "ACCEPT", "Self-test approval of a synthetic article.", env.origin, fast);
  const st = await getStatus(ctx.paperId!);
  c.expect(st === "PUBLICATION_PENDING" || st === "PUBLISHED", "Approval moved the paper into production", { detail: `Status is ${st}.`, fix: "ACCEPTED with a paid fee must go to PUBLICATION_PENDING; check feeCleared and the decision code." }, st);
  const { data: d } = await dbx.from("decisions").select("outcome, source").eq("paper_id", ctx.paperId).eq("source", "HUMAN");
  c.expect((d ?? []).some((x: { outcome: string }) => x.outcome === "ACCEPT" || x.outcome === "ACCEPTED"), "The human decision was recorded", { detail: `Found: ${JSON.stringify(d)}` });
  const { data: p } = await dbx.from("papers").select("peer_reviewed, review_waived").eq("id", ctx.paperId).single();
  c.expect(p?.peer_reviewed === true, "The paper carries the peer-reviewed mark", { detail: "peer_reviewed is false after a completed review or approval." });
  if (fast) c.expect(p?.review_waived === true, "The review waiver was recorded", { detail: "review_waived is false." });
  const { data: n } = await dbx.from("notifications").select("kind").eq("user_id", ctx.ownerId).like("kind", "decision_%");
  c.expect((n ?? []).length >= 1, "The author was told about the decision", { detail: "No decision notification.", warn: true });
};

const publish: Handler = async (ctx, c, env) => {
  const { zenodoEnabled, approveAndRegister, continueRegistration } = await import("./zenodo.server");
  const pipe = await import("./pipeline.server");
  let st = await getStatus(ctx.paperId!);
  if (st === "PUBLICATION_PENDING") {
    if (zenodoEnabled()) {
      if ((process.env["ZENODO_ENVIRONMENT"] ?? "").trim().toLowerCase() === "production") return { skipped: "Zenodo is in production mode. The test does not create a real DOI, so it stops here; the article is cleaned up afterwards." };
      const out = (env.attempt === 0 ? await approveAndRegister(ctx.paperId!, env.actorId, env.origin) : await continueRegistration(ctx.paperId!, env.actorId, env.origin)) as { outcome: string; code?: string; message?: string; retryable?: boolean };
      if (out.outcome === "registered") c.pass("A sandbox DOI was registered");
      else if (out.outcome !== "failed" || out.retryable) { if (env.attempt < 20) return { retryAfterMs: 4000 }; c.fail("DOI registration did not finish", `Still ${out.outcome} after about 80 seconds.`, "Open Admin > Journal > DOI and retry."); }
      else c.fail("DOI registration failed", `${out.code ?? ""} ${out.message ?? ""}`, "Open Admin > Journal > DOI, test the connection and retry.");
      st = await getStatus(ctx.paperId!);
    }
    if (st === "PUBLICATION_PENDING") {
      const { data: failed } = await dbx.from("audit_logs").select("metadata").eq("resource_id", ctx.paperId).eq("action", "auto_publish_failed").order("created_at", { ascending: false }).limit(1);
      if (failed?.[0]) c.warn("Automatic publication failed once", String((failed[0].metadata as { error?: string }).error ?? "no message"), "Production should publish by itself after approval; the cause is named here.");
      try { await pipe.publishPaper(ctx.paperId!, env.actorId, certificateSiteUrl(env.origin)); } catch (e) { c.fail("Publishing the paper failed", ago("publishPaper", e), "Fix the cause named above; the paper stays in production until it is fixed."); }
      st = await getStatus(ctx.paperId!);
    }
  }
  c.expect(st === "PUBLISHED", "The paper is Published", { detail: `Status is ${st}.` });
  if (st !== "PUBLISHED") return undefined;
  const { data: p } = await dbx.from("papers").select("published_at, scholarpress_id, public_id, doi, peer_reviewed").eq("id", ctx.paperId).single();
  c.expect(!!p?.published_at, "A publication date was set", { detail: "published_at is empty." });
  c.expect(SCHOLARPRESS_ID_RE.test(p?.scholarpress_id ?? ""), "A public reference (VLN-YYYY-NNNNNN) exists", { detail: `Found: ${p?.scholarpress_id ?? "nothing"}`, fix: "Check the scholarpress_id generator." }, p?.scholarpress_id);
  if (p?.doi) c.pass("A DOI is recorded", p.doi); else c.info("No DOI recorded", "DOI registration is switched off or not configured; the record is published without one.");
  const { data: chainRows } = await dbx.from("audit_logs").select("old_value, new_value, created_at").eq("resource_id", ctx.paperId).eq("action", "status_changed").order("created_at", { ascending: true });
  const chain: string[] = []; for (const r of (chainRows ?? []) as Array<{ old_value: { status: string }; new_value: { status: string } }>) { if (chain.length === 0) chain.push(r.old_value.status); chain.push(r.new_value.status); }
  const bad = chainProblems(chain, (a, b) => isTransitionAllowed(a as never, b as never, true));
  c.expect(bad.length === 0 && chain[chain.length - 1] === "PUBLISHED", "The status history is a legal chain ending in Published", { detail: `Chain: ${chain.join(" > ")}${bad.length ? `; illegal: ${bad.join(", ")}` : ""}` }, chain.join(" > "));
  return { ctx: { scholarpressId: p?.scholarpress_id ?? undefined } };
};

const certificates: Handler = async (ctx, c, env) => {
  type Cert = { certificate_id: string; certificate_type: string; is_test: boolean; storage_path: string | null; document_hash: string | null; verification_token: string | null; recipient_author_id: string | null; recipient_user_id: string | null };
  const load = async (): Promise<Cert[]> => ((await dbx.from("certificates").select("certificate_id, certificate_type, is_test, storage_path, document_hash, verification_token, recipient_author_id, recipient_user_id").eq("paper_id", ctx.paperId).neq("certificate_type", "PEER_REVIEW")).data ?? []) as Cert[];
  const { data: authors } = await dbx.from("paper_authors").select("id, user_id").eq("paper_id", ctx.paperId);
  const ownerListed = (authors ?? []).some((a: { user_id: string | null }) => a.user_id === ctx.ownerId);
  const expected = (authors ?? []).length + (ownerListed ? 0 : 1);
  let certs = await load();
  if (certs.length < expected) {
    c.warn("Some certificates were missing right after publication", `${certs.length} of ${expected}. Retrying issue once.`, "Certificates are issued after publication and retried daily; a repeat here points to the certificate generator or the certificates bucket.");
    try { await (await import("./pipeline.server")).issueAuthorCertificates(ctx.paperId!, certificateSiteUrl(env.origin)); } catch (e) { c.fail("Issuing the missing certificates failed", ago("issueAuthorCertificates", e)); }
    certs = await load();
  }
  c.expect(certs.length === expected, `One certificate per author (${expected} expected)`, { detail: `${certs.length} found.`, fix: "Compare with issueOwnerPublicationCertificate and issueAuthorCertificates." }, `${certs.length} issued`);
  c.expect(certs.every((x) => x.certificate_type !== "SUBMISSION"), "No Submission certificate exists", { detail: "Scholarly no longer issues Submission certificates." });
  const keys = certs.map((x) => String(x.recipient_author_id ?? x.recipient_user_id));
  c.expect(new Set(keys).size === keys.length, "No recipient has two certificates", { detail: "Duplicate certificates." });
  c.expect(certs.every((x) => x.is_test === true), "Every certificate is flagged Test", { detail: "A certificate for a test paper is not flagged is_test.", fix: "Check issueCertificate in pipeline.server.ts." });
  c.expect(certs.every((x) => !!x.verification_token), "Every certificate has a verification token", { detail: "A token is missing, so the QR link cannot verify." });
  for (const x of certs) {
    const id = String(x.certificate_id);
    if (!x.storage_path) { c.fail(`Certificate ${id} has a file`, "storage_path is empty."); continue; }
    const dl = await db.storage.from("certificates").download(String(x.storage_path));
    if (dl.error || !dl.data) { c.fail(`Certificate ${id} file can be downloaded`, dl.error?.message ?? "Empty download.", "Check the certificates bucket."); continue; }
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    c.expect(bytes.length > 3000 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-", `Certificate ${id} is a real PDF`, { detail: `${bytes.length} bytes, header ${String.fromCharCode(...bytes.slice(0, 5))}.`, fix: "Check certificate-pdf.ts and the embedded font." }, `${(bytes.length / 1024).toFixed(0)} KB`);
    if (x.document_hash) c.expect((await sha256Hex(bytes)) === x.document_hash, `Certificate ${id} matches its recorded hash`, { detail: "The file differs from the hash on record (issued files must be immutable)." });
  }
};

const publicChecks: Handler = async (ctx, c, env) => {
  const sid = ctx.scholarpressId; if (!sid) throw new Error("The paper has no public reference");
  const site = certificateSiteUrl(env.origin);
  const { data: vis } = await dbx.from("papers").select("id").eq("id", ctx.paperId).in("status", [...PUBLIC_STATUSES]).eq("restricted", false).is("deleted_at", null);
  c.expect((vis ?? []).length === 1, "The paper qualifies for the public listing", { detail: "Status, restricted flag or deletion hides it.", fix: "Check the public filters (explore, sitemap)." });
  const page = await http(`${site}/article/${sid}`);
  httpLevel(c, "The public article page loads", page, `${site}/article/${sid}`, "The page does not render for a published record: open it and check the browser and server logs.");
  if (page?.status === 200) c.expect((await page.text()).includes("End-to-End Self-Test Article"), "The page shows the title", { detail: "The page loaded without the title." });
  const pdf = await http(`${site}/article/${sid}/pdf`);
  httpLevel(c, "The article PDF route answers", pdf, "OK", "The PDF route fails: check article_.$scholarpressId.pdf.ts (route /article/<id>/pdf) and article-download.server.ts.");
  if (pdf?.status === 200) { const b = new Uint8Array(await pdf.arrayBuffer()); c.expect(String.fromCharCode(...b.slice(0, 5)) === "%PDF-", "It returns a PDF", { detail: `Content type ${pdf.headers.get("content-type")}.` }); }
  try {
    const { stampedArticleUrl } = await import("./article-download.server");
    const s = await stampedArticleUrl(null, sid, env.origin);
    const f = await http(s.url);
    if (f?.status === 200) { const b = new Uint8Array(await f.arrayBuffer()); c.expect(String.fromCharCode(...b.slice(0, 5)) === "%PDF-" && b.length > 3000, "The stamped download (front page added) is a PDF", { detail: `${b.length} bytes.` }, `${(b.length / 1024).toFixed(0)} KB`); }
    else c.fail("The stamped download can be fetched", `The signed link answered ${f?.status ?? "nothing"}.`, "Check the stamped/ folder in the manuscripts bucket.");
  } catch (e) { c.fail("The stamped download can be prepared", ago("stampedArticleUrl", e), "Check article-stamp.ts (fonts, layout) and the manuscripts bucket."); }
  const { data: cert } = await dbx.from("certificates").select("certificate_id").eq("paper_id", ctx.paperId).neq("certificate_type", "PEER_REVIEW").limit(1);
  if (cert?.[0]) { const v = await http(`${site}/verify/${cert[0].certificate_id}`); httpLevel(c, "The certificate verification page loads", v, String(cert[0].certificate_id), "Check verify_.$certId.tsx and verifyCertificate."); }
  const sm = await http(`${site}/sitemap.xml`);
  if (sm?.status === 200) c.expect((await sm.text()).includes(sid), "The sitemap lists the article", { detail: "Not in the sitemap (it may be cached).", warn: true });
};

const records: Handler = async (ctx, c) => {
  const { data: notes } = await dbx.from("notifications").select("kind, email_status").eq("user_id", ctx.ownerId);
  const kinds = new Set<string>((notes ?? []).map((n: { kind: string }) => n.kind));
  for (const k of ["submission_received", "payment_paid", "screening_complete", "status_update", "published"]) c.expect(kinds.has(k), `The author received a "${k}" notification`, { detail: "Missing.", warn: true, fix: "Check the notify() call for this stage." });
  c.expect([...kinds].some((k) => k.startsWith("decision_")), "The author received a decision notification", { detail: "Missing.", warn: true });
  const { data: acts } = await dbx.from("audit_logs").select("action").eq("resource_id", ctx.paperId);
  const have = new Set((acts ?? []).map((a: { action: string }) => a.action));
  for (const a of ["status_changed", "ai_started", "screening_completed", "editorial_decision", "publication_created"]) c.expect(have.has(a), `The audit trail records "${a}"`, { detail: "Missing from audit_logs.", warn: true });
  const { data: pay } = await dbx.from("audit_logs").select("action").eq("action", "payment_completed").limit(1);
  c.expect((pay ?? []).length >= 1, "The audit trail records the payment", { detail: "No payment_completed entry.", warn: true });
  const { data: out } = await dbx.from("email_outbox").select("status").eq("user_id", ctx.ownerId);
  const dead = (out ?? []).filter((r: { status: string }) => r.status === "DEAD").length;
  c.expect(dead === 0, "No e-mail to the test author is stuck", { detail: `${dead} dead message(s). Synthetic addresses are skipped, so this points to a mail-queue fault.` });
  c.info("E-mail", (out ?? []).length ? `${(out ?? []).length} message(s) queued; mail to @selftest.invalid is never delivered.` : "No outbox rows (mail not configured, or nothing was queued).");
};

// ---------- cleanup ----------
async function deleteUser(id: string): Promise<string | null> {
  await dbx.from("notifications").delete().eq("user_id", id); await dbx.from("email_outbox").delete().eq("user_id", id);
  await dbx.from("user_roles").delete().eq("user_id", id); await dbx.from("profiles").delete().eq("id", id);
  const r = await db.auth.admin.deleteUser(id);
  return r.error ? r.error.message : null;
}
const cleanup: Handler = async (ctx, c, env) => {
  if (!ctx.paperId && !ctx.ownerId) { c.info("Nothing to clean up", "No test data was created."); return; }
  if (env.options.keep) { c.info("The test article was kept", `${ctx.publicId ?? ctx.paperId}, owner ${ctx.ownerEmail}. Remove it later in Admin > Research > Remove article (reference ${ctx.publicId}), then delete the test accounts.`); return; }
  const { removeArticle, eraseArticle } = await import("./article-removal.server");
  if (ctx.paperId) {
    const { data: p } = await dbx.from("papers").select("id, public_id, deleted_at").eq("id", ctx.paperId).maybeSingle();
    if (p) {
      const ref = String(p.public_id); const why = "Self-test cleanup of a synthetic article.";
      const st = await db.storage.from(BUCKET).list(`stamped/${ctx.paperId}`);
      if (st.data?.length) await db.storage.from(BUCKET).remove(st.data.map((f) => `stamped/${ctx.paperId}/${f.name}`));
      try { if (!p.deleted_at) await removeArticle(env.actorId, ctx.paperId, why, ref); await eraseArticle(env.actorId, ctx.paperId, why, ref); c.pass("The test article was erased with its files"); }
      catch (e) { c.fail("The test article could not be erased", ago("erase", e), `Remove it by hand: Admin > Research > Remove article, reference ${ref}.`); }
      const { data: gone } = await dbx.from("papers").select("id").eq("id", ctx.paperId).maybeSingle();
      c.expect(!gone, "No paper row is left behind", { detail: "The paper row still exists.", warn: true });
      const left = await db.storage.from(BUCKET).list(`${ctx.ownerId}/${ctx.paperId}`);
      c.expect(!left.data?.length, "No manuscript files are left in storage", { detail: `${left.data?.length} file(s) remain.`, warn: true });
    } else c.pass("The test article is already gone");
  }
  const users = [ctx.ownerId, ...(ctx.reviewerIds ?? [])].filter((x): x is string => !!x);
  for (const id of users) {
    const u = await db.auth.admin.getUserById(id);
    if (!isSelfTestEmail(u.data?.user?.email)) { c.warn("A test account was left alone", `${id} is not a self-test address.`); continue; }
    const err = await deleteUser(id);
    c.expect(!err, `Test account ${u.data?.user?.email} was deleted`, { detail: err ?? undefined, warn: true, fix: "Delete it in Supabase Auth > Users (the address ends in @selftest.invalid)." });
  }
};

const HANDLERS: Record<StepId, Handler> = { preflight, rules, manuscript, author, submit, replay, paywall, payment, screening, authority, review, decision, publish, certificates, public: publicChecks, records, cleanup };
const NEEDS_PAPER = new Set<StepId>(["replay", "paywall", "payment", "screening", "authority", "review", "decision", "publish", "certificates", "public", "records", "cleanup"]);

export async function runStep(id: StepId, ctx: RunContext, env: StepEnv): Promise<StepResult> {
  const t0 = Date.now(); const c = new Collector(); let out: Out = undefined;
  try {
    if (NEEDS_PAPER.has(id) && ctx.paperId) await assertTestPaper(ctx);
    out = await HANDLERS[id](ctx, c, env);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e); const ex = explainError(msg);
    c.fail("The step stopped with an error", `${ex.cause} Raw message: ${msg.slice(0, 400)}`, ex.fix);
  }
  const ms = Date.now() - t0;
  if (out && out.retryAfterMs) return { id, status: "passed", ms, summary: "Still working…", checks: c.checks, retryAfterMs: out.retryAfterMs, ctx: out.ctx };
  if (out && out.skipped) return { id, status: "skipped", ms, summary: out.skipped, checks: c.checks, ctx: out.ctx };
  const status = statusFromChecks(c.checks);
  return { id, status, ms, summary: summarizeChecks(c.checks), checks: c.checks, ctx: out?.ctx };
}

/** Records the finished run in the audit log (history for the admin screen; no manuscript content, only counts and check names). */
export async function recordRun(actorId: string, run: { runId: string; verdict: string; counts: Record<string, number>; reviewPath: string; steps: Array<{ id: string; status: string; ms: number; summary: string }>; findings: Array<{ step: string; level: string; name: string }> }) {
  await audit({ actor_id: actorId, action: "article_selftest_run", resource_type: "selftest", resource_id: null, metadata: { ...run, findings: run.findings.slice(0, 40) } });
}
export async function listRuns() {
  const { data } = await dbx.from("audit_logs").select("id, created_at, metadata").eq("action", "article_selftest_run").order("created_at", { ascending: false }).limit(10);
  return (data ?? []) as Array<{ id: string; created_at: string; metadata: { runId?: string; verdict?: string; counts?: Record<string, number>; reviewPath?: string; findings?: Array<{ step: string; level: string; name: string }> } }>;
}

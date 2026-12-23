// Article self-test: the pure part. Step catalogue, result types, plain-language explanations of errors, the dummy manuscript
// and the copyable report. (The PDF builder is in article-selftest-pdf.ts so the admin screen does not bundle pdf-lib.) Nothing here touches the database, the network or the clock, so it is unit tested (article-selftest.test.ts).
// The steps themselves live in server/article-selftest.server.ts; the screen is components/article-selftest-admin.tsx.

export const SELFTEST_VERSION = "selftest-1.0";
/** Every synthetic account uses this reserved domain (RFC 2606): mail to it is never delivered (see mail.server.ts) and cleanup recognises it. */
export const SELFTEST_EMAIL_DOMAIN = "selftest.invalid";
export const SELFTEST_TITLE_PREFIX = "[Test] ";

export type StepId =
  | "preflight" | "rules" | "manuscript" | "author" | "submit" | "replay" | "paywall" | "payment" | "screening"
  | "authority" | "review" | "decision" | "publish" | "certificates" | "public" | "records" | "cleanup";

export type StepStatus = "pending" | "running" | "passed" | "warning" | "failed" | "skipped";
export type CheckLevel = "pass" | "warn" | "fail" | "info";

export interface Check { name: string; level: CheckLevel; detail?: string | undefined; fix?: string | undefined }
export interface StepDef { id: StepId; title: string; blurb: string; needs: StepId[]; alwaysRun?: boolean }

/** Options chosen on the screen. `reviewPath`: the real peer-review path (reviewers invited, reviews submitted) or the administrator's approval without review. */
export interface SelfTestOptions { reviewPath: "peer_review" | "fast_track"; keep: boolean }
export const DEFAULT_OPTIONS: SelfTestOptions = { reviewPath: "peer_review", keep: false };

/** What the screen carries from one step to the next (the server re-checks every id: see assertTestPaper). */
export interface RunContext {
  runId: string;
  ownerId?: string | undefined; ownerEmail?: string | undefined; reviewerIds?: string[] | undefined;
  paperId?: string | undefined; publicId?: string | undefined; scholarpressId?: string | undefined;
  assignmentIds?: string[] | undefined; orderId?: string | undefined;
}

export interface StepResult {
  id: StepId; status: Exclude<StepStatus, "pending" | "running">; ms: number; summary: string; checks: Check[];
  /** Context to merge into the run (ids created by this step). */
  ctx?: Partial<RunContext> | undefined;
  /** Ask the screen to call this step again after a pause (for example screening still running). */
  retryAfterMs?: number | undefined;
}

export const STEPS: StepDef[] = [
  { id: "preflight", title: "Environment and database", blurb: "Migrations applied, storage buckets, fee, AI, mail, DOI and site address configured.", needs: [] },
  { id: "rules", title: "Safety rules", blurb: "Bad files, missing consents and illegal status jumps are refused.", needs: [] },
  { id: "manuscript", title: "Dummy manuscript", blurb: "Builds a real PDF (and an anonymized copy), scans it and reads its text back.", needs: [] },
  { id: "author", title: "Test author account", blurb: "Creates a synthetic author so the editor is never conflicted with the paper.", needs: ["preflight"] },
  { id: "submit", title: "Submission", blurb: "Submits the article exactly as the form does: file, authors, references, rights, ethics.", needs: ["author", "manuscript"] },
  { id: "replay", title: "Double submit", blurb: "Submitting the same form twice must not create a second paper.", needs: ["submit"] },
  { id: "paywall", title: "Paywall before screening", blurb: "Nothing is screened until the fee is paid.", needs: ["submit"] },
  { id: "payment", title: "Fee payment", blurb: "A test payment settles and releases screening.", needs: ["submit"] },
  { id: "screening", title: "Automated screening", blurb: "File checks, AI screening (or its safe fallback) and routing to an editor.", needs: ["payment"] },
  { id: "authority", title: "Author cannot approve own paper", blurb: "The uploader is refused when trying to decide their own paper.", needs: ["screening"] },
  { id: "review", title: "Peer review", blurb: "Reviewers invited, accept, read the manuscript and submit reviews.", needs: ["screening"] },
  { id: "decision", title: "Editorial decision", blurb: "An administrator approves; production starts automatically.", needs: ["review"] },
  { id: "publish", title: "Publication and DOI", blurb: "The paper reaches Published with a public reference.", needs: ["decision"] },
  { id: "certificates", title: "Certificates", blurb: "One genuine PDF per author, flagged Test, hash matches the file.", needs: ["publish"] },
  { id: "public", title: "Public pages and downloads", blurb: "Article page, PDF, stamped download, certificate verification and sitemap.", needs: ["publish", "certificates"] },
  { id: "records", title: "Notifications, audit and e-mail", blurb: "The author was told at each stage; the audit trail and status chain are complete.", needs: ["publish"] },
  { id: "cleanup", title: "Clean up", blurb: "Removes the test article, its files and the synthetic accounts.", needs: [], alwaysRun: true },
];

export const stepDef = (id: StepId): StepDef => STEPS.find((s) => s.id === id) as StepDef;

/** Steps that must have passed (a warning counts) before `id` makes sense. Returns their titles; empty means it may run. */
export function blockedBy(id: StepId, status: Partial<Record<StepId, StepStatus>>): string[] {
  return stepDef(id).needs.filter((n) => status[n] !== "passed" && status[n] !== "warning").map((n) => stepDef(n).title);
}

/** One step's overall status from its checks. A failed check fails the step, a warning only flags it. */
export function statusFromChecks(checks: Check[]): "passed" | "warning" | "failed" {
  if (checks.some((c) => c.level === "fail")) return "failed";
  if (checks.some((c) => c.level === "warn")) return "warning";
  return "passed";
}

export function summarizeChecks(checks: Check[]): string {
  const n = (l: CheckLevel) => checks.filter((c) => c.level === l).length;
  const bad = n("fail"), warn = n("warn"), ok = n("pass");
  if (bad) return `${bad} check${bad === 1 ? "" : "s"} failed${warn ? `, ${warn} warning${warn === 1 ? "" : "s"}` : ""}, ${ok} passed`;
  if (warn) return `${ok} passed, ${warn} warning${warn === 1 ? "" : "s"}`;
  return `${ok} check${ok === 1 ? "" : "s"} passed`;
}

// ---------- plain-language explanation of an unexpected error ----------
export interface Explained { cause: string; fix: string }
const RULES: Array<[RegExp, Explained]> = [
  [/relation .* does not exist|could not find the table|schema cache|column .* does not exist|could not find the .* column/i, { cause: "A database migration has not been applied to the connected Supabase project.", fix: "Apply the missing files from drizzle/migrations (in order) to the project, then run the test again." }],
  [/bucket not found|the resource was not found.*bucket/i, { cause: "A storage bucket does not exist.", fix: "Create the buckets \"manuscripts\" and \"certificates\" (private) in Supabase Storage." }],
  [/row-level security|permission denied|not allowed|violates row/i, { cause: "The database refused the write (row security or privileges).", fix: "Check the service-role key in the environment and the grants in the privileges migration (0008)." }],
  [/illegal paper transition/i, { cause: "The paper tried to move to a status the workflow does not allow.", fix: "Compare the paper's status history with state-machine.ts and the transition_paper() function." }],
  [/conflict of interest/i, { cause: "The workflow refused a person who submitted or authored the paper.", fix: "This is the intended rule. If the test expected it to pass, check who owns the paper." }],
  [/forbidden|insufficient role|permission/i, { cause: "The signed-in account lacks the role or permission this step needs.", fix: "Sign in with a super_admin account (or grant SYSTEM_ADMIN) and run again." }],
  [/test tools are switched off/i, { cause: "ADMIN_TEST_TOOLS is set to off in the environment.", fix: "Remove ADMIN_TEST_TOOLS=off (or set it to on) and redeploy." }],
  [/publication product missing|fee.*not (set|configured)|product_prices/i, { cause: "The publication fee is not configured.", fix: "Seed the PUBLICATION_PROCESSING product and an active INR price (Admin > Money > Fees)." }],
  [/doi registration is not complete|zenodo/i, { cause: "Publication waits for a Zenodo DOI and it was not confirmed.", fix: "Open Admin > Journal > DOI, test the connection, and retry the registration." }],
  [/gmail|oauth|invalid_grant/i, { cause: "The mail account could not authorise.", fix: "Re-create the Gmail refresh token or app password (docs/MAIL_SETUP.md)." }],
  [/fetch failed|econn|enotfound|timed? ?out|aborterror|network/i, { cause: "A network call failed or timed out.", fix: "Check that the service is reachable from the server and the timeout is long enough; run again." }],
  [/request failed|504|gateway|function_invocation_timeout/i, { cause: "The request was cut off (hosting time limit).", fix: "Run again. If it repeats on the same step, that step is too slow for the hosting time limit." }],
  [/auth|jwt|token|api key/i, { cause: "An authentication or key problem.", fix: "Check the environment keys for the service named in the message." }],
];
export function explainError(message: string): Explained {
  for (const [re, ex] of RULES) if (re.test(message)) return ex;
  return { cause: "An unexpected error occurred in this step.", fix: "Read the raw message below; it names the code or table involved." };
}

/** The status chain a paper must follow: every consecutive pair has to be a move the workflow allows. */
export function chainProblems(chain: string[], allowed: (from: string, to: string) => boolean): string[] {
  const out: string[] = [];
  for (let i = 1; i < chain.length; i++) if (!allowed(chain[i - 1] as string, chain[i] as string)) out.push(`${chain[i - 1]} -> ${chain[i]}`);
  return out;
}

// ---------- run summary and report ----------
export interface FinishedStep { id: StepId; title: string; status: StepStatus; ms: number; summary: string; checks: Check[] }
export interface Finding { step: string; level: "fail" | "warn"; name: string; detail?: string | undefined; fix?: string | undefined }

export function findingsOf(steps: FinishedStep[]): Finding[] {
  const out: Finding[] = [];
  for (const s of steps) for (const c of s.checks) if (c.level === "fail" || c.level === "warn") out.push({ step: s.title, level: c.level, name: c.name, detail: c.detail, fix: c.fix });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "fail" ? -1 : 1));
}
export function tally(steps: FinishedStep[]) {
  const n = (s: StepStatus) => steps.filter((x) => x.status === s).length;
  return { passed: n("passed"), warning: n("warning"), failed: n("failed"), skipped: n("skipped"), total: steps.length, ms: steps.reduce((a, s) => a + s.ms, 0) };
}
export function verdict(steps: FinishedStep[]): "ALL_CLEAR" | "WARNINGS" | "ISSUES_FOUND" {
  const t = tally(steps);
  return t.failed ? "ISSUES_FOUND" : t.warning || t.skipped ? "WARNINGS" : "ALL_CLEAR";
}

/** Plain text for "Copy report": what ran, what failed, why, and what to do about it. Contains no secrets (only ids created by the test). */
export function formatReport(args: { runId: string; startedAt: string; options: SelfTestOptions; steps: FinishedStep[] }): string {
  const t = tally(args.steps), f = findingsOf(args.steps);
  const L: string[] = [];
  L.push(`Scholarly article self-test (${SELFTEST_VERSION})`, `Run ${args.runId} at ${args.startedAt}`, `Peer review path: ${args.options.reviewPath === "peer_review" ? "full peer review" : "administrator approval"}; test article kept: ${args.options.keep ? "yes" : "no"}`);
  L.push(`Result: ${verdict(args.steps)} - ${t.passed} passed, ${t.warning} warnings, ${t.failed} failed, ${t.skipped} skipped, ${(t.ms / 1000).toFixed(1)}s`, "");
  if (f.length) {
    L.push("ISSUES");
    f.forEach((x, i) => { L.push(`${i + 1}. [${x.level === "fail" ? "FAILED" : "WARNING"}] ${x.step}: ${x.name}`); if (x.detail) L.push(`   What happened: ${x.detail}`); if (x.fix) L.push(`   What to do: ${x.fix}`); });
    L.push("");
  }
  L.push("STEPS");
  for (const s of args.steps) L.push(`- ${s.status.toUpperCase()} ${s.title} (${s.ms} ms): ${s.summary}`);
  return L.join("\n");
}

// ---------- the dummy article ----------
const shortId = (runId: string) => runId.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase();
export const selfTestEmail = (runId: string, kind = "author") => `selftest-${kind}-${shortId(runId)}@${SELFTEST_EMAIL_DOMAIN}`;
export const isSelfTestEmail = (e: string | null | undefined) => !!e && new RegExp(`@${SELFTEST_EMAIL_DOMAIN.replace(".", "\\.")}$`, "i").test(e.trim());
export const isSelfTestTitle = (t: string | null | undefined) => !!t && t.startsWith(SELFTEST_TITLE_PREFIX);
export const SELFTEST_DOI = "10.1038/nature14539";

export const AUTHORS = [
  { full_name: "Self-Test Author", affiliation: "Scholarly Test Laboratory", is_corresponding: true },
  { full_name: "Second Test Author", affiliation: "Institute of Synthetic Data", is_corresponding: false },
  { full_name: "Third Test Author", affiliation: "Department of Quality Assurance", is_corresponding: false },
];

export function referenceList(): string {
  return [
    `1. LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521:436-444. doi:${SELFTEST_DOI}`,
    "2. Parnas DL. On the criteria to be used in decomposing systems into modules. Communications of the ACM. 1972;15(12):1053-1058.",
    "3. Beck K. Test-Driven Development: By Example. Addison-Wesley; 2002.",
    "4. Fowler M. Refactoring: Improving the Design of Existing Code. Addison-Wesley; 1999.",
    "5. Hunt A, Thomas D. The Pragmatic Programmer. Addison-Wesley; 1999.",
  ].join("\n");
}

/** Submission metadata in the shape submitPaperServer takes (the same fields the submit form sends). */
export function buildSubmissionMeta(runId: string) {
  const id = shortId(runId);
  return {
    title: `${SELFTEST_TITLE_PREFIX}End-to-End Self-Test Article ${id}`,
    abstract: "This article was generated automatically by the Scholarly administrator self-test. It exists only to exercise submission, payment, screening, review, publication and certificates, and it is removed when the test finishes. It contains no research findings.",
    keywords: ["selftest", "workflow", "verification"],
    article_type: "Technical Report", field: "Software Engineering", license: "CC-BY" as const, copyright_holder: "Scholarly self-test", language: "en",
    references: referenceList(),
    authors: AUTHORS.map((a) => ({ ...a, email: "", orcid: "", roles: [] as string[] })),
    funders: [] as Array<{ funder_name: string; grant_number?: string | undefined }>,
    ai_disclosures: [] as Array<Record<string, unknown>>,
    rights: { is_author: true, coauthor_permission: true, has_upload_rights: true, previously_published: false, manuscript_version_type: "ORIGINAL_SUBMISSION" as const, third_party_content: false, ai_processing_consent: true },
    ethics: { human_participants: false, animal_subjects: false, clinical_trial: false, ethics_approval: false, ethics_exempt: false, informed_consent: false, conflict_of_interest: "None declared.", funding: "No funding was received.", data_availability: "No data: this is a synthetic test article.", ai_none_used: true },
  };
}

export const manuscriptMarker = (runId: string) => `SELFTEST-${shortId(runId).toUpperCase()}`;


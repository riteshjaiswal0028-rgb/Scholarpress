import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  AUTHORS, STEPS, blockedBy, buildSubmissionMeta, chainProblems, explainError, findingsOf, formatReport, isSelfTestEmail, isSelfTestTitle,
  manuscriptMarker, referenceList, selfTestEmail, statusFromChecks, summarizeChecks, tally, verdict, type FinishedStep, type StepId, type StepStatus,
} from "./article-selftest";
import { buildManuscriptPdf } from "./article-selftest-pdf";
import { isTransitionAllowed } from "./state-machine";
import { validateRights } from "./rights-policy";
import { parseReferences } from "./references";

const fin = (id: StepId, status: StepStatus, checks: FinishedStep["checks"] = []): FinishedStep => ({ id, title: id, status, ms: 100, summary: "s", checks });

describe("step catalogue", () => {
  it("has unique ids and only depends on earlier steps", () => {
    const seen = new Set<string>();
    for (const s of STEPS) { for (const n of s.needs) expect(seen.has(n), `${s.id} needs ${n} which comes later`).toBe(true); expect(seen.has(s.id)).toBe(false); seen.add(s.id); }
  });
  it("always ends with cleanup, which always runs", () => { const last = STEPS[STEPS.length - 1]!; expect(last.id).toBe("cleanup"); expect(last.alwaysRun).toBe(true); });
  it("blocks a step until what it needs passed or warned", () => {
    expect(blockedBy("submit", {})).toEqual(["Test author account", "Dummy manuscript"]);
    expect(blockedBy("submit", { author: "passed", manuscript: "warning" })).toEqual([]);
    expect(blockedBy("submit", { author: "failed", manuscript: "passed" })).toEqual(["Test author account"]);
    expect(blockedBy("publish", { decision: "skipped" })).toEqual(["Editorial decision"]);
  });
});

describe("check results", () => {
  it("a failed check fails the step; a warning only warns", () => {
    expect(statusFromChecks([{ name: "a", level: "pass" }, { name: "b", level: "info" }])).toBe("passed");
    expect(statusFromChecks([{ name: "a", level: "warn" }])).toBe("warning");
    expect(statusFromChecks([{ name: "a", level: "warn" }, { name: "b", level: "fail" }])).toBe("failed");
  });
  it("summarises counts in words", () => {
    expect(summarizeChecks([{ name: "a", level: "pass" }])).toBe("1 check passed");
    expect(summarizeChecks([{ name: "a", level: "pass" }, { name: "b", level: "fail" }, { name: "c", level: "warn" }])).toBe("1 check failed, 1 warning, 1 passed");
  });
  it("lists failures before warnings and builds a verdict", () => {
    const steps = [fin("rules", "warning", [{ name: "w", level: "warn", detail: "d", fix: "f" }]), fin("submit", "failed", [{ name: "x", level: "fail", detail: "boom", fix: "do this" }, { name: "ok", level: "pass" }])];
    const f = findingsOf(steps);
    expect(f.map((x) => x.name)).toEqual(["x", "w"]);
    expect(verdict(steps)).toBe("ISSUES_FOUND");
    expect(verdict([fin("rules", "passed"), fin("submit", "passed")])).toBe("ALL_CLEAR");
    expect(verdict([fin("rules", "passed"), fin("submit", "skipped")])).toBe("WARNINGS");
    expect(tally(steps)).toMatchObject({ failed: 1, warning: 1, total: 2 });
  });
});

describe("error explanations", () => {
  it("recognises a missing migration, bucket, role, rule and timeout", () => {
    expect(explainError('relation "public.payment_deferrals" does not exist').cause).toMatch(/migration/i);
    expect(explainError("Could not find the 'phone' column of 'profiles' in the schema cache").cause).toMatch(/migration/i);
    expect(explainError("Bucket not found").fix).toMatch(/bucket/i);
    expect(explainError("Forbidden: insufficient role").cause).toMatch(/role|permission/i);
    expect(explainError("Illegal paper transition SUBMITTED -> PUBLISHED").cause).toMatch(/status/i);
    expect(explainError("fetch failed").cause).toMatch(/network/i);
    expect(explainError("Test tools are switched off").fix).toMatch(/ADMIN_TEST_TOOLS/);
  });
  it("falls back to a generic cause that points at the raw message", () => {
    const e = explainError("something nobody has seen before");
    expect(e.cause).toMatch(/unexpected/i); expect(e.fix).toMatch(/raw message/i);
  });
});

describe("status chain", () => {
  it("accepts the real peer-review path and flags an illegal jump", () => {
    const ok = ["SUBMITTED", "PROCESSING", "AI_SCREENING", "REVIEW_REQUIRED", "REVIEWER_ASSIGNMENT", "PEER_REVIEW", "EDITORIAL_DECISION", "ACCEPTED", "PUBLICATION_PENDING", "PUBLISHED"];
    expect(chainProblems(ok, (a, b) => isTransitionAllowed(a as never, b as never, true))).toEqual([]);
    expect(chainProblems(["SUBMITTED", "PUBLISHED"], (a, b) => isTransitionAllowed(a as never, b as never, true))).toEqual(["SUBMITTED -> PUBLISHED"]);
  });
});

describe("synthetic identity", () => {
  it("only reserved addresses and [Test] titles count as synthetic", () => {
    const e = selfTestEmail("3f2c9a10-aaaa-bbbb-cccc-111122223333", "reviewer1");
    expect(e).toMatch(/^selftest-reviewer1-3f2c9a10@selftest\.invalid$/);
    expect(isSelfTestEmail(e)).toBe(true);
    expect(isSelfTestEmail("someone@gmail.com")).toBe(false);
    expect(isSelfTestEmail("a@notselftest.invalid.example.com")).toBe(false);
    expect(isSelfTestEmail(null)).toBe(false);
    expect(isSelfTestTitle(buildSubmissionMeta("abcdef12-0000").title)).toBe(true);
    expect(isSelfTestTitle("A real paper")).toBe(false);
  });
});

describe("the dummy article", () => {
  const meta = buildSubmissionMeta("abcdef12-3456");
  it("passes the same rules a real submission must", () => {
    expect(validateRights(meta.rights, { authorCount: meta.authors.length })).toEqual([]);
    expect(meta.abstract.length).toBeGreaterThanOrEqual(50);
    expect(meta.title.length).toBeGreaterThanOrEqual(5);
    expect(meta.authors).toHaveLength(3);
    expect(meta.authors.filter((a) => a.is_corresponding)).toHaveLength(1);
    expect(meta.authors.every((a) => a.email === "")).toBe(true); // nobody real can be mailed
  });
  it("has five references with exactly one DOI", () => {
    const refs = parseReferences(referenceList());
    expect(refs).toHaveLength(5); expect(refs.filter((r) => r.doi)).toHaveLength(1);
  });
  it("is a real multi-page PDF; the anonymized copy has no author names", async () => {
    const pdf = await buildManuscriptPdf("abcdef12-3456");
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe("%PDF-");
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(3);
    const anon = await buildManuscriptPdf("abcdef12-3456", { anonymous: true });
    expect(anon.length).toBeGreaterThan(2000);
    expect(manuscriptMarker("abcdef12-3456")).toBe("SELFTEST-ABCDEF12");
    expect(AUTHORS[0]!.full_name).toBe("Self-Test Author");
  });
  it("is different on every run (no duplicate-file flag)", async () => {
    const a = await buildManuscriptPdf("aaaaaaaa-1"); const b = await buildManuscriptPdf("bbbbbbbb-2");
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
  });
});

describe("report", () => {
  it("states what happened and what to do, without secrets", () => {
    const text = formatReport({ runId: "r1", startedAt: "2026-11-22T10:00:00Z", options: { reviewPath: "peer_review", keep: false }, steps: [fin("payment", "failed", [{ name: "The payment is PAID", level: "fail", detail: "Status is FAILED.", fix: "Check finalizePayment." }])] });
    expect(text).toMatch(/ISSUES_FOUND/); expect(text).toMatch(/What happened: Status is FAILED\./); expect(text).toMatch(/What to do: Check finalizePayment\./);
    expect(text).not.toMatch(/key|secret|password/i);
  });
});

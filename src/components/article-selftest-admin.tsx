import { useRef, useState, type ReactElement } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Circle, Copy, Info, Loader2, MinusCircle, Play, Square, XCircle } from "lucide-react";
import { selfTestFinish, selfTestHistory, selfTestStep } from "@/lib/article-selftest.functions";
import {
  DEFAULT_OPTIONS, STEPS, blockedBy, explainError, findingsOf, formatReport, tally, verdict,
  type Check, type CheckLevel, type FinishedStep, type RunContext, type SelfTestOptions, type StepId, type StepResult, type StepStatus,
} from "@/lib/domain/article-selftest";
import { Button } from "@/components/ui/button";

type View = { status: StepStatus; ms: number; summary: string; checks: Check[] };
const blank = (): Record<StepId, View> => Object.fromEntries(STEPS.map((s) => [s.id, { status: "pending", ms: 0, summary: "", checks: [] }])) as unknown as Record<StepId, View>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const STATUS_ICON: Record<StepStatus, ReactElement> = {
  pending: <Circle className="h-5 w-5 text-muted-foreground" aria-hidden />,
  running: <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden />,
  passed: <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden />,
  warning: <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden />,
  failed: <XCircle className="h-5 w-5 text-destructive" aria-hidden />,
  skipped: <MinusCircle className="h-5 w-5 text-muted-foreground" aria-hidden />,
};
const STATUS_WORD: Record<StepStatus, string> = { pending: "Waiting", running: "Running", passed: "Passed", warning: "Warning", failed: "Failed", skipped: "Skipped" };
const CHECK_ICON: Record<CheckLevel, ReactElement> = {
  pass: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />,
  warn: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />,
  fail: <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />,
  info: <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />,
};
const wrapText = "min-w-0 [overflow-wrap:anywhere]";

/** Admin > Journal > Test tools: runs a dummy article through every stage and reports each problem with its likely cause and fix. */
export function ArticleSelfTest() {
  const qc = useQueryClient();
  const [opts, setOpts] = useState<SelfTestOptions>(DEFAULT_OPTIONS);
  const [view, setView] = useState<Record<StepId, View>>(blank);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<{ runId: string; startedAt: string; steps: FinishedStep[]; options: SelfTestOptions } | null>(null);
  const stop = useRef(false);
  const history = useQuery({ queryKey: ["selftest-history"], queryFn: () => selfTestHistory(), retry: false });

  async function run() {
    stop.current = false; setRunning(true); setDone(null);
    const runId = crypto.randomUUID(); const startedAt = new Date().toISOString(); const options = { ...opts };
    let ctx: RunContext = { runId };
    const v = blank(); setView({ ...v });
    const status: Partial<Record<StepId, StepStatus>> = {};
    const patch = (id: StepId, p: Partial<View>) => { v[id] = { ...v[id], ...p }; setView({ ...v }); };
    for (const def of STEPS) {
      if (stop.current && !def.alwaysRun) { status[def.id] = "skipped"; patch(def.id, { status: "skipped", summary: "Stopped by you" }); continue; }
      const blocked = def.alwaysRun ? [] : blockedBy(def.id, status);
      if (blocked.length) { status[def.id] = "skipped"; patch(def.id, { status: "skipped", summary: `Not run: needs ${blocked.join(", ")}` }); continue; }
      patch(def.id, { status: "running", summary: "Running…" });
      let attempt = 0; let result: StepResult;
      for (;;) {
        try { result = await selfTestStep({ data: { step: def.id, ctx, options, attempt } }); }
        catch (e) {
          const msg = e instanceof Error ? e.message : String(e); const ex = explainError(msg);
          result = { id: def.id, status: "failed", ms: 0, summary: "The request failed", checks: [{ name: "The request failed or timed out", level: "fail", detail: `${ex.cause} Raw message: ${msg.slice(0, 300)}`, fix: ex.fix }] };
        }
        if (result.ctx) ctx = { ...ctx, ...result.ctx };
        if (result.retryAfterMs && attempt < 40) { attempt++; patch(def.id, { summary: `Still working… (check ${attempt})`, checks: result.checks }); await sleep(result.retryAfterMs); continue; }
        break;
      }
      status[def.id] = result.status;
      patch(def.id, { status: result.status, ms: result.ms, summary: result.summary, checks: result.checks });
    }
    const steps: FinishedStep[] = STEPS.map((s) => ({ id: s.id, title: s.title, status: v[s.id].status, ms: v[s.id].ms, summary: v[s.id].summary, checks: v[s.id].checks }));
    setDone({ runId, startedAt, steps, options });
    const t = tally(steps), vd = verdict(steps), f = findingsOf(steps);
    try {
      await selfTestFinish({ data: { runId, verdict: vd, reviewPath: options.reviewPath, counts: { passed: t.passed, warning: t.warning, failed: t.failed, skipped: t.skipped, ms: t.ms }, steps: steps.map((s) => ({ id: s.id, status: s.status, ms: s.ms, summary: s.summary.slice(0, 300) })), findings: f.map((x) => ({ step: x.step, level: x.level, name: x.name.slice(0, 200) })) } });
      void qc.invalidateQueries({ queryKey: ["selftest-history"] });
    } catch { /* history is a convenience; the report on screen is complete */ }
    setRunning(false);
    if (vd === "ALL_CLEAR") toast.success("Every stage passed"); else if (vd === "WARNINGS") toast.message("Finished with warnings"); else toast.error("Problems found: see the list below");
  }

  async function copy() {
    if (!done) return;
    try { await navigator.clipboard.writeText(formatReport(done)); toast.success("Report copied"); } catch { toast.error("Could not copy. Select the text and copy it by hand."); }
  }

  const finished = done?.steps ?? null;
  const t = finished ? tally(finished) : null; const vd = finished ? verdict(finished) : null; const issues = finished ? findingsOf(finished) : [];
  const reached = STEPS.filter((s) => view[s.id].status !== "pending").length;

  return (
    <section aria-labelledby="st-h" className="min-w-0">
      <h2 id="st-h" className="text-[1.25rem] font-semibold">Article self-test</h2>
      <p className={`mt-2 max-w-[70ch] text-[15px] text-muted-foreground ${wrapText}`}>
        Creates a throwaway author, then sends a dummy article through every stage a real one meets: submission, payment, screening, peer review, approval, publication, certificates and public pages.
        Each problem is listed with what happened and what to do. The article, its files and the accounts are removed at the end. Nobody is e-mailed. One small AI screening call is made when an AI key is set.
      </p>

      <fieldset disabled={running} className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
        <legend className="sr-only">Test options</legend>
        <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
          <input type="radio" name="st-path" className="mt-1" checked={opts.reviewPath === "peer_review"} onChange={() => setOpts({ ...opts, reviewPath: "peer_review" })} />
          <span className={wrapText}><span className="block text-[15px] font-medium">Full peer review</span><span className="block text-sm text-muted-foreground">Reviewers are invited, accept, read the anonymized copy and submit reviews. The real path.</span></span>
        </label>
        <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
          <input type="radio" name="st-path" className="mt-1" checked={opts.reviewPath === "fast_track"} onChange={() => setOpts({ ...opts, reviewPath: "fast_track" })} />
          <span className={wrapText}><span className="block text-[15px] font-medium">Administrator approval</span><span className="block text-sm text-muted-foreground">Skips reviewers, as the Approve without review button does. Faster.</span></span>
        </label>
        <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border p-3 sm:col-span-2">
          <input type="checkbox" className="mt-1" checked={opts.keep} onChange={(e) => setOpts({ ...opts, keep: e.target.checked })} />
          <span className={wrapText}><span className="block text-[15px] font-medium">Keep the test article afterwards</span><span className="block text-sm text-muted-foreground">Use this to look at a problem by hand. It stays marked Test and can be removed later from Research.</span></span>
        </label>
      </fieldset>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!running ? <Button onClick={() => void run()}><Play className="mr-2 h-4 w-4" aria-hidden />{finished ? "Run again" : "Run full article test"}</Button>
          : <Button variant="outline" onClick={() => { stop.current = true; toast.message("Stopping after this stage; cleanup still runs"); }}><Square className="mr-2 h-4 w-4" aria-hidden />Stop</Button>}
        {finished && <Button variant="outline" onClick={() => void copy()}><Copy className="mr-2 h-4 w-4" aria-hidden />Copy report</Button>}
        {running && <span role="status" className="text-sm text-muted-foreground">Stage {Math.min(reached, STEPS.length)} of {STEPS.length}</span>}
      </div>

      {finished && t && vd && (
        <div role="status" className={`mt-5 min-w-0 rounded-xl border p-4 ${vd === "ISSUES_FOUND" ? "border-destructive/50 bg-destructive/5" : vd === "WARNINGS" ? "border-amber-500/50 bg-amber-500/5" : "border-emerald-500/50 bg-emerald-500/5"}`}>
          <p className="text-[17px] font-semibold">{vd === "ALL_CLEAR" ? "Every stage passed" : vd === "WARNINGS" ? "Finished with warnings" : `${issues.filter((i) => i.level === "fail").length} problem(s) found`}</p>
          <p className="mt-1 text-sm text-muted-foreground tabular-nums">{t.passed} passed · {t.warning} warnings · {t.failed} failed · {t.skipped} skipped · {(t.ms / 1000).toFixed(1)} s</p>
        </div>
      )}

      {issues.length > 0 && (
        <div className="mt-5 min-w-0">
          <h3 className="text-[1.0625rem] font-semibold">Issues and what to do</h3>
          <ol className="mt-2 space-y-3">
            {issues.map((x, i) => (
              <li key={i} className={`min-w-0 rounded-xl border p-3 ${x.level === "fail" ? "border-destructive/40" : "border-amber-500/40"}`}>
                <p className={`flex items-start gap-2 text-[15px] font-medium ${wrapText}`}>{CHECK_ICON[x.level]}<span><span className="text-muted-foreground">{x.step}: </span>{x.name}</span></p>
                {x.detail && <p className={`mt-1 pl-6 text-sm ${wrapText}`}><span className="font-medium">What happened: </span>{x.detail}</p>}
                {x.fix && <p className={`mt-1 pl-6 text-sm ${wrapText}`}><span className="font-medium">What to do: </span>{x.fix}</p>}
              </li>
            ))}
          </ol>
        </div>
      )}

      <ol className="mt-5 min-w-0 divide-y divide-border rounded-xl border border-border" aria-label="Stages">
        {STEPS.map((s, n) => {
          const r = view[s.id]; const open = r.status === "failed" || r.status === "warning";
          return (
            <li key={s.id} className="min-w-0 p-3">
              <div className="flex min-w-0 items-start gap-3">
                {STATUS_ICON[r.status]}
                <div className="min-w-0 flex-1">
                  <p className={`text-[15px] font-medium ${wrapText}`}>{n + 1}. {s.title} <span className="ml-1 text-xs font-normal uppercase tracking-wide text-muted-foreground">{STATUS_WORD[r.status]}{r.ms ? ` · ${(r.ms / 1000).toFixed(1)} s` : ""}</span></p>
                  <p className={`text-sm text-muted-foreground ${wrapText}`}>{r.summary || s.blurb}</p>
                  {r.checks.length > 0 && (
                    <details open={open} className="mt-2">
                      <summary className="cursor-pointer text-sm text-primary">{r.checks.length} check{r.checks.length === 1 ? "" : "s"}</summary>
                      <ul className="mt-2 space-y-1.5">
                        {r.checks.map((c, i) => (
                          <li key={i} className={`flex items-start gap-2 text-sm ${wrapText}`}>{CHECK_ICON[c.level]}<span><span>{c.name}</span>{c.detail && <span className="block text-muted-foreground">{c.detail}</span>}{c.fix && c.level !== "pass" && <span className="block">→ {c.fix}</span>}</span></li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>

      {history.data && history.data.length > 0 && (
        <div className="mt-6 min-w-0">
          <h3 className="text-[1.0625rem] font-semibold">Recent runs</h3>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border text-sm">
            {history.data.map((h) => (
              <li key={h.id} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 p-3">
                <span className="tabular-nums">{new Date(h.created_at).toLocaleString()}</span>
                <span className={`font-medium ${h.metadata.verdict === "ISSUES_FOUND" ? "text-destructive" : h.metadata.verdict === "WARNINGS" ? "text-amber-600 dark:text-amber-400" : "text-emerald-600 dark:text-emerald-400"}`}>{h.metadata.verdict === "ISSUES_FOUND" ? "Problems found" : h.metadata.verdict === "WARNINGS" ? "Warnings" : "All clear"}</span>
                <span className="text-muted-foreground tabular-nums">{h.metadata.counts?.["passed"] ?? 0} passed · {h.metadata.counts?.["warning"] ?? 0} warnings · {h.metadata.counts?.["failed"] ?? 0} failed</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

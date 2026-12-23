import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crossrefOverview, crossrefPreview, crossrefQueueBackfill, crossrefRetry, crossrefSendDue, crossrefTestCredentials } from "@/lib/crossref.functions";
import { CROSSREF_STATUS_LABEL, type CrossrefStatus } from "@/lib/domain/crossref";
import { Button } from "@/components/ui/button";
import { fmtDate } from "@/lib/ui";
import { displayTitle } from "@/lib/title-case";

const HINT: Record<string, string> = {
  CROSSREF_AUTH_FAILED: "Crossref refused the login. Check CROSSREF_USERNAME (the role) and CROSSREF_PASSWORD in Vercel, redeploy, then press Retry.",
  CROSSREF_METADATA_INCOMPLETE: "Fix the article record (title, authors, date) and press Retry.",
  CROSSREF_DEPOSIT_REJECTED: "Crossref rejected the metadata. Read the message, fix the record, press Preview XML to check, then Retry.",
  CROSSREF_RATE_LIMITED: "Crossref is busy. It retries automatically.",
  CROSSREF_TIMEOUT: "Crossref did not answer. It retries automatically; re-sending the same DOI is safe.",
  NOT_PUBLIC_YET: "It is sent once the article is published.",
  TEST_ARTICLE: "Nothing to do: test articles are never registered.",
  OTHER_ENVIRONMENT: "Set CROSSREF_ENVIRONMENT back to production in Vercel and redeploy.",
  NOT_DOI_ELIGIBLE: "Turn DOI eligibility on for this article, then press Retry.",
};

/** Admin > Journal > DOI: Crossref registration (prefix, backfill of existing articles, per-article status). Credentials are never shown. */
export function CrossrefAdmin() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["crossref-overview"], queryFn: () => crossrefOverview(), refetchInterval: 20000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ doi: string; xml: string; problems: string[] } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["crossref-overview"] });
  const run = async (key: string, fn: () => Promise<unknown>, ok: (r: unknown) => string) => {
    setBusy(key);
    try { const r = await fn(); toast.success(ok(r)); } catch (e) { toast.error(e instanceof Error ? e.message : "Request failed"); } finally { setBusy(null); void refresh(); }
  };

  if (isLoading) return <p className="text-muted-foreground">Loading…</p>;
  if (error || !data) return <p role="alert" className="rounded-lg border border-destructive bg-critical-soft px-4 py-3">You do not have access to Crossref registration.</p>;
  const c = data.config as { configured: boolean; environment?: string; prefix?: string; suffixNamespace?: string; depositorEmail?: string; message?: string; missing?: string[] };
  const count = (s: string) => data.counts[s] ?? 0;

  return (
    <div className="space-y-6">
      <section aria-labelledby="cr-conf" className="space-y-2 rounded border border-border p-4">
        <h3 id="cr-conf" className="font-semibold">Crossref connection</h3>
        {c.configured ? (
          <p className="text-sm">Environment: <b>{c.environment}</b> · Prefix: <b>{c.prefix}</b> · New DOIs look like <code className="break-words rounded bg-muted px-1">{c.prefix}/{c.suffixNamespace}.2026.000071</code> · Results e-mailed to {c.depositorEmail}. The password is never shown.</p>
        ) : (
          <p role="alert" className="text-sm text-destructive">{c.message}. Set these in Vercel → Settings → Environment Variables, then redeploy.</p>
        )}
        <p className="text-sm text-muted-foreground">Public articles: {data.publicArticles} · not yet queued: {data.notQueued} · waiting to send: {count("pending")} · sent: {count("submitted")} · registered: {count("registered")} · failed: {count("failed")}</p>
        {c.configured && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={busy === "test"} onClick={() => run("test", () => crossrefTestCredentials().then((r) => { if (!r.ok) throw new Error(r.message); return r; }), (r) => (r as { message: string }).message)}>Test login</Button>
            <Button variant="outline" disabled={busy === "queue" || data.notQueued === 0} onClick={() => { if (window.confirm(`Give Crossref DOIs to ${data.notQueued} published article(s)? Each gets a permanent DOI under ${c.prefix}. Their Zenodo DOIs stay and are linked as the same work. Nothing is sent until you press Send.`)) void run("queue", () => crossrefQueueBackfill(), (r) => `${(r as { queued: number }).queued} article(s) queued`); }}>Queue all published articles</Button>
            <Button disabled={busy === "send"} onClick={() => { if (c.environment !== "production" || window.confirm("Send due deposits to Crossref production? Registered DOIs are permanent.")) void run("send", () => crossrefSendDue(), (r) => { const o = r as { submitted: number; registered: number; failed: number }; return `Sent ${o.submitted}, registered ${o.registered}, failed ${o.failed}`; }); }}>Send due deposits now</Button>
          </div>
        )}
      </section>

      {preview && (
        <section aria-labelledby="cr-prev" className="space-y-2 rounded border border-border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="cr-prev" className="font-semibold">Deposit XML for {preview.doi} (not sent)</h3><Button variant="outline" onClick={() => setPreview(null)}>Close</Button></div>
          {preview.problems.length > 0 && <p role="alert" className="text-sm text-destructive">{preview.problems.join("; ")}</p>}
          <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">{preview.xml}</pre>
        </section>
      )}

      <section aria-labelledby="cr-rows" className="space-y-3">
        <h3 id="cr-rows" className="font-semibold">Crossref DOIs ({data.rows.length})</h3>
        {data.rows.length === 0 && <p className="text-sm text-muted-foreground">No article has a Crossref DOI yet.</p>}
        {data.rows.map((r) => {
          const id = String(r.paper_id); const st = String(r.status) as CrossrefStatus; const code = (r.last_error_code as string | null) ?? null;
          return (
            <article key={id} className="space-y-2 rounded border border-border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0"><b className="break-words">{r.title ? displayTitle(String(r.title)) : id}</b> <span className="text-sm text-muted-foreground">{r.scholarpress_id}</span></div>
                <span className={`rounded-full border px-3 py-0.5 text-sm ${st === "failed" ? "border-destructive text-destructive" : "border-border"}`}>{CROSSREF_STATUS_LABEL[st] ?? st} · {String(r.environment)}</span>
              </div>
              <p className="break-words text-sm">DOI: <a className="link" href={`https://doi.org/${String(r.doi)}`} rel="noopener">{String(r.doi)}</a>{r.related_doi ? <span className="text-muted-foreground"> · linked Zenodo DOI {String(r.related_doi)}</span> : null}{r.registered_at ? <span className="text-muted-foreground"> · registered {fmtDate(String(r.registered_at))}</span> : null}{r.redeposit_reason ? <span className="text-muted-foreground"> · re-sending: {String(r.redeposit_reason)}</span> : null}</p>
              {code && st !== "registered" && <div role="alert" className="rounded-lg border border-destructive bg-critical-soft px-3 py-2 text-sm"><p><b>{code}</b>: {String(r.last_error ?? "")}</p>{HINT[code] && <p className="mt-1">{HINT[code]}</p>}</div>}
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy === `p:${id}`} onClick={async () => { setBusy(`p:${id}`); try { setPreview(await crossrefPreview({ data: { paperId: id } })); } catch (e) { toast.error(e instanceof Error ? e.message : "Preview failed"); } finally { setBusy(null); } }}>Preview XML</Button>
                {st === "failed" && code !== "TEST_ARTICLE" && <Button variant="outline" disabled={busy === id} onClick={() => run(id, () => crossrefRetry({ data: { paperId: id } }), () => "Queued again")}>Retry</Button>}
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}

import { Download } from "lucide-react";
import { orderTeacherFirst, numberAffiliations, journalIssueLabel, JOURNAL_NAME } from "@/lib/domain/journal";
import { createFileRoute, notFound, Link } from "@tanstack/react-router";
import { RouteError } from "@/components/route-error";
import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { getPublicPaper } from "@/lib/app.functions";
import { Facts, StatusBadge, fmtDate } from "@/lib/ui";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { meQuery } from "@/lib/queries";
import { adminPaperIdForPublicId } from "@/lib/article-removal.functions";
import { AuthorCertificatesPanel } from "@/components/author-certificates-admin";
import { AI_USE_LABEL, CREDIT_LABEL, PUBLICATION_TYPE_LABEL, type PublicationType } from "@/lib/domain/scholarly";
import { CITATION_FORMATS, type CitablePaper } from "@/lib/domain/citation-formats";
import { buildJsonLd, buildMetaTags, googleScholarUrl, jsonLdScript, splitMetaTags, type MetaPaper } from "@/lib/domain/metadata";
import { DoiLink } from "@/components/doi-link";
import { Button } from "@/components/ui/button";
import { StampedDownload, StampedPdfButton } from "@/components/stamped-download";
import { CONTENTS_SLOT_ID, FullText } from "@/components/full-text";
import { REFERENCE_STATUS_LABEL, type ReferenceStatus } from "@/lib/domain/references";
import { displayTitle } from "@/lib/title-case";
import { splitAbstract } from "@/lib/domain/abstract-sections";

const q = (id: string) => queryOptions({ queryKey: ["paper", id], queryFn: () => getPublicPaper({ data: { publicId: id } }), staleTime: 0, refetchOnMount: "always" });

export const Route = createFileRoute("/article/$scholarpressId")({
  loader: async ({ context, params }) => {
    const p = await context.queryClient.ensureQueryData(q(params.scholarpressId));
    if (!p) throw notFound();
    return p;
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [{ title: "Not found" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" }] };
    const mp = toMeta(loaderData);
    return {
      meta: [
        { title: `${displayTitle(loaderData.title)} | Scholarly` }, { name: "description", content: loaderData.abstract.slice(0, 160) },
        { property: "og:title", content: displayTitle(loaderData.title) }, { property: "og:description", content: loaderData.abstract.slice(0, 160) },
        { property: "og:type", content: "article" }, { property: "og:url", content: mp.url },
        // A test article stays out of Google and Google Scholar.
        ...(loaderData.isTest ? [{ name: "robots", content: "noindex" }] : splitMetaTags(buildMetaTags(mp)).single),
      ],
      links: [{ rel: "canonical", href: mp.url }],
      scripts: [{ type: "application/ld+json", children: jsonLdScript(buildJsonLd(mp)) }],
    };
  },
  notFoundComponent: () => <div className="mx-auto max-w-3xl p-10">This record is not public.</div>,
  errorComponent: ({ error, reset }) => <RouteError error={error} reset={reset} compact />,
  component: ArticlePage,
});

type PublicPaper = NonNullable<Awaited<ReturnType<typeof getPublicPaper>>>;
function toCitable(p: PublicPaper): CitablePaper {
  return {
    title: displayTitle(p.title), authors: p.authors.map((a) => a.full_name), year: Number((p.published_at ?? "").slice(0, 4)) || new Date().getFullYear(),
    publicId: p.scholarpress_id, doi: p.doi, url: `${p.origin}/article/${p.scholarpress_id}`, version: p.currentVersion,
    publicationType: p.publication_type as PublicationType, publishedDate: p.published_at?.slice(0, 10) ?? null,
    abstract: p.abstract, keywords: p.keywords, language: p.language,
  };
}
function toMeta(p: PublicPaper): MetaPaper {
  return { ...toCitable(p), status: p.status, license: p.license, field: p.field, pdfUrl: p.fullTextPdf ? `${p.origin}/article/${p.scholarpress_id}/pdf` : null,
    authorsDetailed: p.authors.map((a) => ({ name: a.full_name, orcid: a.orcidVerified ? a.orcid : null, affiliations: a.affiliations.map((x) => x.organization) })) };
}

function CitePanel({ p }: { p: PublicPaper }) {
  const c = toCitable(p);
  const [fmt, setFmt] = useState<(typeof CITATION_FORMATS)[number][0]>("vancouver");
  const [copied, setCopied] = useState(false);
  const f = CITATION_FORMATS.find((x) => x[0] === fmt)!;
  const text = f[2](c);
  const download = () => {
    const blob = new Blob([text + "\n"], { type: `${f[3]};charset=utf-8` });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${p.scholarpress_id}.${f[4]}`; a.click(); URL.revokeObjectURL(a.href);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ } };
  return (
    <section className="mt-9 sm:mt-12" aria-labelledby="cite-h">
      <h2 id="cite-h" className="text-[1.375rem]">Cite this record</h2>
      <div role="tablist" aria-label="Citation format" className="mt-3 flex flex-wrap gap-2">
        {CITATION_FORMATS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={fmt === k} onClick={() => setFmt(k)} className={`min-h-10 rounded-lg border px-3.5 text-sm font-medium transition-colors duration-200 ease-premium ${fmt === k ? "border-primary bg-primary text-primary-foreground" : "border-border hover:border-foreground/40 hover:bg-wash"}`}>{label}</button>
        ))}
      </div>
      <pre className="mt-3 whitespace-pre-wrap break-words rounded-lg border border-border bg-wash p-4 text-[14px] leading-relaxed" tabIndex={0}>{text}</pre>
      <div className="mt-3 flex gap-3">
        <button onClick={copy} className="min-h-10 rounded-lg border border-foreground/80 px-4 text-sm font-semibold transition-colors duration-200 ease-premium hover:bg-foreground hover:text-background active:translate-y-px">{copied ? "Copied" : "Copy"}</button>
        {["bibtex", "ris", "endnote"].includes(fmt) && <button onClick={download} className="min-h-10 rounded-lg border border-border px-4 text-sm transition-colors duration-200 ease-premium hover:bg-wash">Download .{f[4]}</button>}
      </div>
      <p className="mt-3 text-sm"><a className="link" href={googleScholarUrl(displayTitle(p.title))} target="_blank" rel="noopener noreferrer">Search for this record on Google Scholar</a> <span className="text-muted-foreground">(a search link. Google decides what Scholar lists and when, so Scholarly cannot promise a listing.)</span></p>
      {!p.doi && <p className="mt-3 text-sm text-muted-foreground">This record has no DOI. The citation uses its permanent Scholarly address.</p>}
    </section>
  );
}

/** Copy-link and print, the two actions readers reach for first on a journal page. */
function ShareBar({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ } };
  return (
    <>
      <Button type="button" variant="outline" onClick={copy} className="max-sm:w-full max-sm:px-3" aria-live="polite">{copied ? "Link copied" : "Copy link"}</Button>
      <Button type="button" variant="outline" onClick={() => window.print()} className="max-sm:hidden">Print</Button>
    </>
  );
}

/** What the platform may truthfully say about review. "Peer reviewed" appears only when completed reviews are recorded for the record. */
function reviewStatement(type: PublicationType, peerReviewed: boolean) {
  if (peerReviewed) return "Peer reviewed";
  void type;
  return "Editorially checked · Not peer reviewed";
}

function ArticlePage() {
  const { scholarpressId } = Route.useParams();
  const { data: p } = useSuspenseQuery(q(scholarpressId));
  // Administrators see the same edit tools here as in the admin area (author names and e-mails, article name), so a correction can be made from the page being read.
  const { user } = useAuth();
  const qc = useQueryClient();
  const me = useQuery({ ...meQuery(), enabled: !!user, staleTime: 10_000 });
  const isAdmin = (me.data?.roles ?? []).some((r: string) => r === "admin" || r === "super_admin");
  const adminIds = useQuery({ queryKey: ["admin-paper-id", scholarpressId], queryFn: () => adminPaperIdForPublicId({ data: { publicId: scholarpressId } }), enabled: isAdmin, retry: false, staleTime: 300_000 });
  if (!p) return null;
  const type = p.publication_type as PublicationType;
  const affText = (a: (typeof p.authors)[number]) => a.affiliations.map((x) => x.organization).join(", ");
  const orderedAuthors = orderTeacherFirst(p.authors, affText);
  const affGroups = numberAffiliations(orderedAuthors, affText);
  const withRoles = p.authors.filter((a) => a.roles.length > 0);
  return (
    <article className="mx-auto w-full min-w-0 max-w-6xl px-5 pt-8 sm:pt-12">
      {/* One tag per author and keyword for Google Scholar; React moves them into <head>. */}
      {!p.isTest && splitMetaTags(buildMetaTags(toMeta(p))).repeated.map((t, i) => <meta key={i} name={t["name"]} content={t["content"]} />)}
      <div className="read-progress" aria-hidden="true" />
      {p.status === "RETRACTED" && <div role="alert" className="mb-8 rounded-lg border border-destructive bg-critical-soft px-4 py-3 font-semibold text-destructive">{p.corrections.some((c) => c.kind === "WITHDRAWAL") ? "This record has been withdrawn." : "This record has been retracted."} It stays public so that readers can see what was withdrawn and why. See the notices below.</div>}
      {p.status === "CORRECTED" && <div role="status" className="mb-8 rounded-lg border border-foreground bg-muted/40 px-4 py-3">This record has been corrected after publication. See the notices below.</div>}
      {p.corrections.some((c) => c.kind === "EXPRESSION_OF_CONCERN") && p.status !== "RETRACTED" && <div role="status" className="mb-8 rounded-lg border border-foreground bg-muted/40 px-4 py-3 font-semibold">An expression of concern has been issued for this record. See the notices below.</div>}
      <header className="relative border-b border-foreground pb-8 pt-2 sm:pb-10">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <Link to="/" className="hover:text-primary">Scholarly</Link><span aria-hidden="true">/</span>
          <Link to="/explore" className="hover:text-primary">Published research</Link><span aria-hidden="true">/</span>
          <span className="tabular-nums text-foreground/70">{p.scholarpress_id}</span>
        </nav>
        <p className="rule-label-muted mt-6">{JOURNAL_NAME}</p>
        <p className="mt-1.5 text-[14px] text-muted-foreground">{journalIssueLabel(p.published_at)}{p.published_at && <> <span aria-hidden="true">·</span> Published {fmtDate(p.published_at)}</>}</p>
        <p className="rule-label mt-5">{PUBLICATION_TYPE_LABEL[type]} · {p.article_type} · {p.field}</p>
        <h1 className="ed-title mt-4 max-w-[30ch] text-[clamp(1.95rem,1.2rem+2.9vw,3.25rem)] leading-[1.12] sm:max-w-[34ch]">{displayTitle(p.title)}</h1>
        {isAdmin && adminIds.data && <div className="mt-3"><AuthorCertificatesPanel paperId={adminIds.data.id} publicId={adminIds.data.publicId} onChanged={() => { void qc.invalidateQueries({ queryKey: ["paper", scholarpressId] }); }} /></div>}
        <p className="mt-6 max-w-[70ch] text-[1.0625rem] leading-relaxed sm:text-lg">
          {orderedAuthors.map((a, i) => (
            <span key={i} className="font-semibold">
              {i > 0 && ", "}{a.full_name}{a.isSupervisor && <span className="ml-1 text-sm font-normal text-muted-foreground">(Scientific Supervisor)</span>}
              <sup className="ml-0.5 text-xs font-medium text-primary">{i + 1}</sup>
              {a.orcid && (a.orcidVerified
                ? <a className="link ml-1 text-sm font-medium" href={`https://orcid.org/${a.orcid}`} rel="noopener" title="ORCID iD verified through ORCID sign-in" aria-label={`ORCID ${a.orcid}, verified`}>ORCID</a>
                : <span className="ml-1 text-sm font-normal text-muted-foreground" title="Provided by the submitter; not verified" aria-label={`ORCID ${a.orcid}, not verified`}>ORCID (unverified)</span>)}
            </span>
          ))}
        </p>
        {affGroups.length > 0 && <ol className="mt-3 max-w-[70ch] list-none space-y-0.5 text-[14.5px] leading-snug text-muted-foreground">{affGroups.map((g) => <li key={g.text}><sup className="mr-1 text-xs text-primary">{g.numbers.join(",")}</sup>{g.text}</li>)}</ol>}
        {orderedAuthors.some((a) => a.description) && (
          <section aria-label="About the authors" className="mt-6 max-w-[70ch] space-y-3 border-t border-border pt-5">
            <p className="rule-label">About the authors</p>
            {orderedAuthors.filter((a) => a.description).map((a, i) => (
              <div key={i}>
                <p className="text-[15px] font-semibold">{a.full_name}{a.isSupervisor ? " · Scientific Supervisor" : ""}</p>
                <p className="mt-0.5 whitespace-pre-line break-words font-reading text-[15px] leading-relaxed text-muted-foreground">{a.description}</p>
              </div>
            ))}
          </section>
        )}
        <div className="mt-8 grid grid-cols-2 gap-2.5 border-t border-border pt-6 sm:flex sm:flex-wrap sm:gap-3">
          <StampedPdfButton publicId={p.scholarpress_id} className="max-sm:w-full max-sm:px-3" />
          <Button variant="outline" asChild className="max-sm:w-full max-sm:px-3"><a href="#ft-h">Read full text</a></Button>
          <Button variant="outline" asChild className="max-sm:w-full max-sm:px-3"><a href="#cite-h">Cite</a></Button>
          <ShareBar url={`${p.origin}/article/${p.scholarpress_id}`} />
        </div>
      </header>

      <nav aria-label="On this page" className="article-tabs sticky top-[var(--header-h)] z-30 mt-4 border-b border-border bg-background text-muted-foreground">
        <a className="hover:text-primary" href="#abs-h">Abstract</a><a className="hover:text-primary" href="#ft-h">Full text</a>{p.references.length > 0 && <a className="hover:text-primary" href="#refs-h">References</a>}<a className="hover:text-primary" href="#cite-h">Cite</a><a className="hover:text-primary" href="#ver-h">Versions</a>
      </nav>
      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0">
          <section aria-labelledby="abs-h" className="max-w-[var(--reading-w)]">
            <h2 id="abs-h" className="text-[1.625rem] sm:text-[1.875rem]">Abstract</h2>
            <div className="prose-article mt-4 max-w-[var(--reading-w)] space-y-4 font-reading text-[1.125rem] leading-[1.75]">
              {splitAbstract(p.abstract).map((sec, i) => (
                <p key={i} className="whitespace-pre-line">{sec.label && <strong className="label-caps mb-0.5 block !text-primary">{sec.label}</strong>}{sec.text}</p>
              ))}
            </div>
            {p.keywords.length > 0 && (
              <ul aria-label="Keywords" className="mt-6 flex flex-wrap gap-2 border-y border-border py-4 before:block before:w-full before:text-[15px] before:font-semibold before:content-['Keywords']">
                {p.keywords.map((k) => <li key={k} className="rounded-md border border-border px-2.5 py-1 text-[13.5px] text-foreground">{k}</li>)}
              </ul>
            )}
          </section>
          <FullText scholarpressId={p.scholarpress_id} publicId={p.scholarpress_id} version={p.currentVersion} />
          <StampedDownload publicId={p.scholarpress_id} className="mt-8 border-t border-border pt-6" />

          {withRoles.length > 0 && (
            <section className="mt-9 sm:mt-12" aria-labelledby="contrib-h">
              <h2 id="contrib-h" className="text-[1.375rem]">Author contributions</h2>
              <ul className="mt-3 divide-y divide-border border-y border-border text-[15px]">
                {withRoles.map((a, i) => <li key={i} className="py-2.5"><span className="font-semibold">{a.full_name}:</span> {a.roles.map((r) => CREDIT_LABEL[r] ?? r).join("; ")}</li>)}
              </ul>
            </section>
          )}
          {p.funding.length > 0 && (
            <section className="mt-9 sm:mt-12" aria-labelledby="fund-h">
              <h2 id="fund-h" className="text-[1.375rem]">Funding</h2>
              <ul className="mt-3 list-disc pl-5 text-[15px]">{p.funding.map((f, i) => <li key={i}>{f.funder_name}{f.grant_number ? `, grant ${f.grant_number}` : ""}</li>)}</ul>
            </section>
          )}
          <section className="mt-9 sm:mt-12" aria-labelledby="ai-h">
            <h2 id="ai-h" className="text-[1.375rem]">AI disclosure</h2>
            {p.aiDisclosures.length === 0
              ? <p className="mt-3 text-[15px] text-muted-foreground">No structured AI disclosure is recorded for this record.</p>
              : <ul className="mt-3 divide-y divide-border border-y border-border text-[15px]">{p.aiDisclosures.map((d, i) => (
                  <li key={i} className="py-3"><span className="font-semibold">{d.tool_name}{d.tool_version ? ` ${d.tool_version}` : ""}</span>, {(AI_USE_LABEL[d.category] ?? d.category).toLowerCase()}. {d.purpose}. Extent: {d.extent}. <span className="text-muted-foreground">Author verification: {d.human_verification}</span></li>
                ))}</ul>}
          </section>

          <CitePanel p={p} />

          {p.references.length > 0 && (
            <section className="mt-9 sm:mt-12" aria-labelledby="refs-h">
              <h2 id="refs-h" className="text-[1.375rem]">References</h2>
              <p className="mt-2 text-sm text-muted-foreground">The status beside a reference describes an automated DOI lookup only. It is not an editorial or peer-review judgement.</p>
              <ol className="mt-3 divide-y divide-border border-y border-border text-[15px]">
                {p.references.map((r) => (
                  <li key={r.position} id={`ref-${r.position}`} className="scroll-mt-28 py-2.5">
                    <span className="mr-2 tabular-nums text-muted-foreground">{r.position}.</span>{r.text}
                    {r.doi && <> <a className="link" href={`https://doi.org/${r.doi}`} rel="noopener">doi.org/{r.doi}</a></>}
                    {r.status !== "NOT_CHECKED" && <span className="ml-2 border border-border px-1.5 py-0.5 text-xs text-muted-foreground">{REFERENCE_STATUS_LABEL[r.status as ReferenceStatus] ?? r.status}</span>}
                  </li>
                ))}
              </ol>
            </section>
          )}

          <section className="mt-9 sm:mt-12" aria-labelledby="ver-h">
            <h2 id="ver-h" className="text-[1.375rem]">Version history</h2>
            <ul className="mt-3 divide-y divide-border border-y border-border text-[15px]">
              {p.versions.map((v) => (
                <li key={v.version_number} className="py-2.5"><span className="font-semibold">Version {v.version_number}</span>{v.is_current ? " (current)" : ""}, {fmtDate(v.uploaded_at)}.{v.change_reason ? ` ${v.change_reason}` : ""} <span className="break-words text-xs text-muted-foreground">SHA-256 {v.file_hash.slice(0, 16)}{"\u2026"}</span></li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-muted-foreground">Earlier versions are never deleted or overwritten. Cite the version you read.</p>
          </section>

          {p.corrections.length > 0 && (
            <section className="mt-9 sm:mt-12" aria-labelledby="notices-h">
              <h2 id="notices-h" className="text-[1.375rem]">Notices</h2>
              <ul className="mt-3 divide-y divide-border border-y border-border">
                {p.corrections.map((c, i) => <li key={i} className="py-3 text-[15px]"><span className="font-semibold">{c.kind.replace(/_/g, " ").toLowerCase().replace(/^./, (m) => m.toUpperCase())}</span>, {fmtDate(c.issued_at)}. {c.notice}</li>)}
              </ul>
            </section>
          )}
        </div>
        <aside aria-label="Article information" className="min-w-0">
          <div className="border-t-2 border-primary bg-card p-5 sm:p-6">
          <h2 className="text-[1.125rem]">Article information</h2>
          <div className="mt-3"><Facts items={[
            ["Record type", PUBLICATION_TYPE_LABEL[type]],
            ["Review", reviewStatement(type, p.peer_reviewed)],
            ["Status", <StatusBadge key="s" status={p.status} />],
            ["Scholarly ID", <span key="i" className="whitespace-nowrap tabular-nums">{p.scholarpress_id}</span>],
            ["Previous ID", <span key="o" className="whitespace-nowrap tabular-nums">{p.public_id}</span>],
            ["Published", fmtDate(p.published_at)],
            ["DOI", p.doi ? <DoiLink key="d" doi={p.doi} agency={p.doiAgency} pending={p.doiPending} earlierDoi={p.earlierDoi} /> : "Not registered"],
            ["Licence", p.license ?? "\u2014"],
            ["Copyright", p.copyright_holder ?? "Not stated"],
            ["Language", p.language],
            ["Version", p.currentVersionIdentifier ? <span key="v" className="tabular-nums">{p.currentVersion} · {p.currentVersionIdentifier}</span> : p.currentVersion],
          ]} /></div>
          </div>
          <div id={CONTENTS_SLOT_ID} className="sticky top-[calc(var(--header-h)+4.5rem)] mt-10 hidden lg:block" />
        </aside>
      </div>
    </article>
  );
}

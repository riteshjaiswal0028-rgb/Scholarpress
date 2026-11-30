import { createFileRoute, Link } from "@tanstack/react-router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { explorePapers, getPublicStats } from "@/lib/app.functions";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { displayTitle } from "@/lib/title-case";
import { fmtDate } from "@/lib/ui";
import { JOURNAL_NAME } from "@/lib/domain/journal";
import { SearchField } from "@/components/search-field";

// Same key as the Explore page with no filters, so one request serves both.
const statsQuery = () => queryOptions({ queryKey: ["public-stats"], queryFn: () => getPublicStats(), staleTime: 5 * 60_000 });
const recent = () => queryOptions({ queryKey: ["explore", {}], queryFn: () => explorePapers({ data: {} }) });

export const Route = createFileRoute("/")({
  loader: ({ context }) => { void context.queryClient.prefetchQuery(recent()); void context.queryClient.prefetchQuery(statsQuery()); },
  head: () => ({
    meta: [
      { title: "Scholarly International Journal of Medical Innovation: open repository for screened research" }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
      { name: "description", content: "Scholarly International Journal of Medical Innovation publishes screened, peer-reviewed research with a transparent editorial record and verifiable author certificates." },
      { property: "og:title", content: "Scholarly International Journal of Medical Innovation: open repository for screened research" },
      { property: "og:description", content: "Screened, peer-reviewed medical research with a transparent editorial record and verifiable author certificates." },
    ],
  }),
  component: Home,
});

/** 12,450 -> "12K+", 8,000 -> "8K", 640 -> "640". The "+" shows only when the figure was rounded down, so it is never an overstatement. */
function compact(v: number | undefined) {
  if (v === undefined) return "\u2014";
  if (v < 1000) return String(v);
  const k = Math.floor(v / 100) / 10 >= 10 ? Math.floor(v / 1000) : Math.floor(v / 100) / 10;
  const text = `${Number.isInteger(k) ? k : k.toFixed(1)}K`;
  const exact = k * 1000 === v;
  return exact ? text : `${text}+`;
}
const STEPS = ["Submit your manuscript", "Pass peer review", "Get published"] as const;

function Home() {
  const nav = Route.useNavigate();
  const { data: st } = useQuery(statsQuery());
  const { data: list } = useQuery(recent());
  const latest = (list?.rows ?? []).slice(0, 5);
  // Live counts from the repository itself. Nothing here is typed by hand.
  const stats = [[compact(st?.articles), "articles"], [compact(st?.researchers), "researchers"], [compact(st?.countries), "countries"]] as const;
  return (
    <div>
      <section aria-labelledby="home-h" className="mx-auto max-w-6xl px-5 pb-8 pt-8 sm:pb-12 sm:pt-14">
        <p className="text-[13px] font-bold uppercase leading-snug tracking-[0.08em] text-primary sm:text-[15px]">{JOURNAL_NAME}</p>
        <h1 id="home-h" className="ed-title mt-4 max-w-[18ch] text-[length:var(--text-display)]">Open research, published with care.</h1>
        <p className="mt-5 max-w-[52ch] font-reading text-[1.125rem] leading-[1.65] text-muted-foreground">Screened, peer-reviewed research, with an open editorial record and certificates anyone can verify.</p>
        <SearchField id="home-search" large className="relative mt-8 max-w-2xl" onSearch={(q) => { void nav({ to: "/explore", search: q ? { q } : {} }); }} />
        <p className="mt-4 font-mono text-[12px] tabular-nums text-muted-foreground">{stats.map(([v, l], i) => <span key={l}>{i > 0 && "  \u00b7  "}{v} {l}</span>)}</p>
      </section>

      <div className="mx-auto max-w-6xl px-5 pb-10">
        <section aria-labelledby="latest-h" className="ed-rule">
          <div className="flex items-baseline justify-between pb-2 pt-4">
            <h2 id="latest-h" className="rule-label-muted !font-mono !text-[0.6875rem] !font-normal">Latest articles</h2>
            <Link to="/explore" className="inline-flex items-center gap-1 text-[13px] text-primary hover:underline">All published research <ArrowRight className="size-3.5" aria-hidden="true" /></Link>
          </div>
          <ol>
            {latest.map((p) => (
              <li key={p.public_id} className="relative border-t border-border py-5">
                {p.field && <p className="rule-label">{p.field}</p>}
                <Link to="/article/$scholarpressId" params={{ scholarpressId: p.scholarpress_id }} className="mt-1 block max-w-[46ch] font-serif text-[1.25rem] leading-[1.28] text-foreground hover:text-primary after:absolute after:inset-0 after:content-[''] sm:text-[1.5rem]">{displayTitle(p.title)}</Link>
                <p className="mt-2 text-[13px] text-muted-foreground">{fmtDate(p.published_at)}{p.peer_reviewed ? " \u00b7 Peer reviewed" : ""}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="proc-h" className="mt-10 sm:mt-14">
          <h2 id="proc-h" className="ed-title text-[length:var(--text-section)]">How publishing works</h2>
          <ol className="mt-4 grid border-y border-border sm:grid-cols-3 sm:divide-x sm:divide-border">
            {STEPS.map((t, i) => (
              <li key={t} className="flex items-baseline gap-3 border-border py-4 max-sm:border-t max-sm:first:border-t-0 sm:px-5 sm:first:pl-0">
                <span aria-hidden="true" className="font-mono text-[12px] text-primary">{String(i + 1).padStart(2, "0")}</span>
                <span className="sr-only">Step {i + 1}: </span><span className="font-serif text-[1.125rem]">{t}</span>
              </li>
            ))}
          </ol>
          <div className="pt-6"><Button asChild size="lg" className="rounded-sm px-6"><Link to="/submit">Submit your manuscript <ArrowRight /></Link></Button></div>
        </section>
      </div>
    </div>
  );
}

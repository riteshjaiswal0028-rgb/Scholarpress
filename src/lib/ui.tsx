import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { STATUS_LABEL } from "@/lib/domain/constants";
import { Badge } from "@/components/ui/badge";

export function StatusBadge({ status }: { status: string }) {
  const tone = ["PUBLISHED", "CORRECTED", "ACCEPTED", "PAID"].includes(status) ? "default"
    : ["REJECTED", "RETRACTED", "FAILED"].includes(status) ? "destructive"
    : ["REVIEW_REQUIRED", "PEER_REVIEW", "EDITORIAL_DECISION"].includes(status) ? "review"
    : ["REVISION_REQUIRED", "PAYMENT_PENDING", "PENDING", "REVIEWER_ASSIGNMENT"].includes(status) ? "caution" : "secondary";
  return <Badge variant={tone as "default"}>{STATUS_LABEL[status] ?? status}</Badge>;
}

export function money(minor: number, currency: string) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(minor / 100);
}

export function fmtDate(d: string | null | undefined) {
  return d ? new Date(d).toLocaleDateString("en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "\u2014";
}

export function PageTitle({ title, subtitle, eyebrow, action }: { title: string; subtitle?: string; eyebrow?: string; /** A button level with the title: beside it on wide screens, under it on phones. */ action?: ReactNode }) {
  return (
    <div className="pm-pagetitle mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-5 border-b border-foreground pb-6 sm:mb-10 sm:pb-8">
      <div className="min-w-0 max-sm:w-full">
      {eyebrow && <p className="rule-label">{eyebrow}</p>}
      <h1 className="ed-title mt-3 text-[length:var(--text-page)] text-foreground">{title}</h1>
      {subtitle && <p className="mt-4 max-w-[60ch] text-lg leading-[1.65] text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0 max-sm:w-full">{action}</div>}
    </div>
  );
}

/** Label and value pairs separated by rules, used instead of boxed cards. */
export function Facts({ items }: { items: Array<[string, React.ReactNode]> }) {
  return (
    <dl className="divide-y divide-border border-y border-border text-[15px]">
      {items.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[6.75rem_1fr] gap-3 py-2.5"><dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>
      ))}
    </dl>
  );
}

/** A calm placeholder while a whole page loads. */
export function PageLoading() {
  return (
    <div role="status" aria-label="Loading" className="mx-auto w-full min-w-0 max-w-5xl px-4 pt-10 sm:px-5">
      <Skeleton className="h-9 w-56" /><Skeleton className="mt-3 h-5 w-80 max-w-full" />
      <div className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-4"><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-24 rounded-xl" /><Skeleton className="h-24 rounded-xl" /></div><div className="mt-6 space-y-3"><Skeleton className="h-16 rounded-xl" /><Skeleton className="h-16 rounded-xl" /><Skeleton className="h-16 rounded-xl" /></div>
    </div>
  );
}

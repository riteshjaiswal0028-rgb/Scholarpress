import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { displayTitle } from "@/lib/title-case";
import { Skeleton } from "@/components/ui/skeleton";

/** One published record in a list: a ruled row, no card. The whole row is the link target; the title is the accessible link. */
export function ArticleRow({ scholarpressId, title, abstract, authors, children }: { scholarpressId: string; title: string; abstract: string; authors?: string[]; children: ReactNode }) {
  const byline = authors && authors.length > 0 ? (authors.length > 4 ? `${authors.slice(0, 3).join(", ")} … ${authors[authors.length - 1]}` : authors.join(", ")) : null;
  return (
    <li className="article-row group relative min-w-0 border-t border-border py-5 first:border-t-0 sm:py-6">
      <Link to="/article/$scholarpressId" params={{ scholarpressId }} className="title-link inline-block max-w-[52ch] break-words font-serif text-[1.25rem] font-normal leading-[1.28] text-foreground [text-wrap:pretty] hover:text-primary after:absolute after:inset-0 after:content-[''] sm:text-[1.5rem]">{displayTitle(title)}</Link>
      {byline && <p className="mt-1.5 max-w-[68ch] text-[14.5px] font-medium leading-snug text-foreground/80">{byline}</p>}
      <p className="mt-2 line-clamp-2 max-w-[68ch] font-reading text-[15px] leading-[1.6] text-muted-foreground">{abstract}</p>
      <div className="mt-3 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 break-words font-mono text-[11.5px] uppercase tracking-[0.06em] text-muted-foreground">{children}</div>
    </li>
  );
}

/** Placeholder with the same shape as ArticleRow, shown while a list loads. */
export function ArticleRowSkeleton() {
  return (
    <li aria-hidden="true" className="min-w-0 space-y-2.5 border-t border-border py-5 first:border-t-0">
      <Skeleton className="h-6 w-4/5" />
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-2/3" />
      <Skeleton className="h-3 w-1/3" />
    </li>
  );
}

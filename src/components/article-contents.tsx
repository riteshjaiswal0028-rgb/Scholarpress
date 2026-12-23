import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ReaderToc } from "@/lib/reader";

const MAX = 60;

/** The section now being read: the last heading above the top third of the window. */
function useActive(toc: ReaderToc[], on: boolean): string | null {
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      let cur: string | null = null;
      for (const t of toc) { const el = document.getElementById(t.id); if (!el) continue; if (el.getBoundingClientRect().top <= window.innerHeight * 0.3) cur = t.id; else break; }
      setActive(cur);
    };
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(read); };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); if (raf) window.cancelAnimationFrame(raf); };
  }, [toc, on]);
  return active;
}

function List({ toc, active, onPick }: { toc: ReaderToc[]; active?: string | null; onPick?: () => void }) {
  const top = Math.min(...toc.map((t) => t.level));
  return (
    <ol className="toc list-none">
      {toc.slice(0, MAX).map((t) => (
        <li key={t.id}><a href={`#${t.id}`} onClick={onPick} data-depth={Math.min(t.level - top, 2)} aria-current={active === t.id ? "true" : undefined}>{t.text}</a></li>
      ))}
    </ol>
  );
}

/** Desktop: a contents list that stays beside the text and marks where the reader is. */
export function ContentsRail({ toc }: { toc: ReaderToc[] }) {
  const active = useActive(toc, true);
  return (
    <nav aria-label="In this article">
      <h2 className="label-caps">In this article</h2>
      <div className="mt-3 max-h-[calc(100dvh-var(--header-h)-9rem)] overflow-y-auto overflow-x-hidden overscroll-contain"><List toc={toc} active={active} /></div>
    </nav>
  );
}

/** Phones and tablets: one line that opens into the same list, in reading order. */
export function ContentsFold({ toc }: { toc: ReaderToc[] }) {
  const [open, setOpen] = useState(false);
  return (
    <nav aria-label="In this article" className="mt-5 rounded-lg border border-border bg-card lg:hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center justify-between gap-3 px-4 text-left text-[15px] font-medium">
        <span>In this article <span className="font-normal text-muted-foreground">({toc.length} sections)</span></span>
        <ChevronDown aria-hidden="true" className={`size-5 shrink-0 text-muted-foreground transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="border-t border-border px-4 py-3"><List toc={toc} onPick={() => setOpen(false)} /></div>}
    </nav>
  );
}

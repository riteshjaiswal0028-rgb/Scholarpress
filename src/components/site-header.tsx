import { Link, useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Award, BadgeCheck, Bell, BookOpen, ChevronDown, ClipboardCheck, FileText, Info, LayoutDashboard, LogOut, Menu, Plus, ReceiptText, ScrollText, Search, ShieldCheck, User, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { meQuery, adminQuery } from "@/lib/queries";
import { getFounderSummary } from "@/lib/founder.functions";
import { useIsNative } from "@/lib/native";
import { Button } from "@/components/ui/button";
import { TrustStrip } from "@/components/trust-strip";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

// Signed-in pages. They live in the account menu (header) and in the footer, so nothing is lost from the top bar.
const ACCOUNT_LINKS = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/my-research", label: "My research", icon: FileText },
  { to: "/certificates", label: "My certificates", icon: Award },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/reviews", label: "My reviews", icon: ClipboardCheck, needs: ["reviewer"] },
  { to: "/founder", label: "Payments", icon: Wallet, needs: ["founder", "admin", "super_admin"] },
  { to: "/dues", label: "Pay dues", icon: Wallet, needsDues: true },
  { to: "/profile", label: "Profile", icon: User },
  { to: "/admin", label: "Editorial queue", icon: ClipboardCheck, needs: ["editor", "admin", "super_admin"], hideIfAdmin: true },
  { to: "/admin", label: "Admin panel", icon: ShieldCheck, needs: ["admin", "super_admin"] },
] as const;

/** Each link is shown only to people whose roles need it. The server still enforces permissions on every call. */
export function useVisibleLinks() {
  const { user } = useAuth();
  const { data } = useQuery({ ...meQuery(), enabled: !!user, staleTime: 10_000, refetchOnMount: "always" });
  const roles = data?.roles ?? [];
  const duesHold = data?.duesHold === true;
  const hasDues = (data?.dues?.items?.length ?? 0) > 0;
  const isAdmin = roles.some((r) => r === "admin" || r === "super_admin");
  // As soon as the roles are known (right after sign-in), fetch what the admin and founder pages need, so opening them shows content at once.
  const qc = useQueryClient();
  const staffRole = roles.some((r) => ["admin", "super_admin", "editor", "payment_admin"].includes(r));
  const founderRole = isAdmin || roles.includes("founder");
  useEffect(() => {
    if (staffRole) void qc.prefetchQuery(adminQuery());
    if (founderRole) void qc.prefetchQuery({ queryKey: ["founder-summary"], queryFn: () => getFounderSummary(), staleTime: 30_000 });
  }, [qc, staffRole, founderRole]);
  return ACCOUNT_LINKS.filter((l) => {
    if ("hideIfAdmin" in l && l.hideIfAdmin && isAdmin) return false;
    if ("needsDues" in l) return hasDues;
    // A founder with dues pending keeps only the Payments link, which opens the "clear your dues" screen.
    if (duesHold && l.to === "/founder") return true;
    return !("needs" in l) || l.needs.some((n) => roles.includes(n));
  });
}

// Pages that already put the matching action front and centre, so the header does not repeat it.
const OWN_SUBMIT_ACTION = ["/", "/submit", "/my-research"];
const OWN_SEARCH = ["/", "/explore"];

/** True once the page has scrolled a little, so the header can lift off the content. */
function useScrolled(threshold = 8) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > threshold);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [threshold]);
  return scrolled;
}

function useCleanPath() {
  const p = useRouterState({ select: (s) => s.location.pathname });
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

const JOURNAL_LINKS: ReadonlyArray<{ to: string; label: string; icon: LucideIcon }> = [
  { to: "/explore", label: "Research", icon: BookOpen },
  { to: "/verify", label: "Verify", icon: BadgeCheck },
  { to: "/about", label: "About", icon: Info },
  { to: "/editorial-board", label: "Editorial board", icon: Users },
  { to: "/fees", label: "Fees", icon: ReceiptText },
  { to: "/policies", label: "Policies", icon: ScrollText },
];
const STAFF_PAGES = ["/founder", "/admin"];

type MenuLink = { to: string; label: string; icon: LucideIcon };
const isHere = (path: string, to: string) => path === to || path.startsWith(`${to}/`);

/** The hamburger on phones and tablets: who is signed in, the main action, their own pages first, then the journal. Swipe right closes it. */
function MobileMenu({ email, name, links, onSignOut }: { email: string | null; name: string | null; links: ReadonlyArray<MenuLink>; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const path = useCleanPath();
  const panel = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const own = links.filter((l) => !STAFF_PAGES.includes(l.to));
  const staff = links.filter((l) => STAFF_PAGES.includes(l.to));
  const row = ({ to, label, icon: Icon }: MenuLink) => (
    <li key={label}><SheetClose asChild><Link to={to as "/"} className="menu-row" aria-current={isHere(path, to) ? "page" : undefined}><Icon aria-hidden="true" /><span className="min-w-0">{label}</span></Link></SheetClose></li>
  );
  const group = (title: string, items: ReadonlyArray<MenuLink>) => items.length > 0 && (
    <section aria-label={title} className="mt-5"><h2 className="label-caps mb-1 px-3">{title}</h2><ul>{items.map(row)}</ul></section>
  );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild><Button variant="ghost" size="icon" aria-label="Open menu" className="-mr-2.5 lg:hidden"><Menu className="size-6!" /></Button></SheetTrigger>
      <SheetContent ref={panel} side="right" closeButton={false} tabIndex={-1}
        onOpenAutoFocus={(e) => { e.preventDefault(); panel.current?.focus({ preventScroll: true }); }}
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null; }}
        onTouchEnd={(e) => { const s = touch.current; const t = e.changedTouches[0]; touch.current = null; if (s && t && t.clientX - s.x > 64 && Math.abs(t.clientY - s.y) < 48) setOpen(false); }}
        className="menu-panel flex w-[min(21.5rem,88vw)] flex-col gap-0 overflow-hidden p-0 outline-none sm:p-0">
        <div className="flex shrink-0 items-center gap-3 border-b border-border py-3 pl-5 pr-2 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
          {email
            ? <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-primary font-semibold text-primary-foreground">{(name ?? email).trim().charAt(0).toUpperCase()}</span>
            : <img src="/scholarpress-seal.png" alt="" width={512} height={512} decoding="async" className="size-10 shrink-0 rounded-full dark:bg-foreground" />}
          <div className="min-w-0 flex-1">
            <SheetTitle className={email ? "truncate font-sans text-[15.5px] font-semibold leading-snug tracking-normal" : "font-serif text-[1.25rem] leading-tight"}>{email ? name ?? "Your account" : "Scholarly"}</SheetTitle>
            <SheetDescription className="truncate text-[13px] leading-snug text-muted-foreground">{email ?? "Open medical research"}</SheetDescription>
          </div>
          <SheetClose asChild><Button type="button" variant="ghost" size="icon" aria-label="Close menu"><X className="size-5!" /></Button></SheetClose>
        </div>

        <nav aria-label="Menu" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-5 pt-4">
          <div className="grid gap-2 px-3">
            <SheetClose asChild><Button asChild className="w-full"><Link to="/submit"><Plus aria-hidden="true" />Submit research</Link></Button></SheetClose>
            {!email && <SheetClose asChild><Button asChild variant="outline" className="w-full"><Link to="/auth">Sign in</Link></Button></SheetClose>}
          </div>
          {email && group("Your work", own)}
          {email && group("Manage", staff)}
          {email ? (
            <section aria-label="Journal" className="mt-5">
              <h2 className="label-caps mb-1 px-3">Journal</h2>
              <ul className="grid grid-cols-2">
                {JOURNAL_LINKS.map(({ to, label }) => <li key={to} className="min-w-0"><SheetClose asChild><Link to={to as "/"} className="menu-row" aria-current={isHere(path, to) ? "page" : undefined}>{label}</Link></SheetClose></li>)}
              </ul>
            </section>
          ) : group("Journal", JOURNAL_LINKS)}
        </nav>

        <div className="flex shrink-0 flex-wrap items-center gap-x-5 border-t border-border px-5 pb-[calc(env(safe-area-inset-bottom,0px)+0.25rem)] pt-1 text-[13.5px] text-muted-foreground">
          <SheetClose asChild><Link to="/privacy" className="inline-flex min-h-11 items-center no-underline hover:text-foreground">Privacy</Link></SheetClose>
          <SheetClose asChild><Link to="/terms" className="inline-flex min-h-11 items-center no-underline hover:text-foreground">Terms</Link></SheetClose>
          {email && <SheetClose asChild><button type="button" onClick={onSignOut} className="ml-auto inline-flex min-h-11 items-center gap-2 font-medium text-foreground hover:text-primary"><LogOut aria-hidden="true" className="size-4" />Sign out</button></SheetClose>}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function SiteHeader() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = useCleanPath();
  const native = useIsNative();
  const showSubmit = !native && !OWN_SUBMIT_ACTION.includes(path);
  const showSearch = !native && !OWN_SEARCH.includes(path);
  const signOut = async () => { await supabase.auth.signOut(); router.navigate({ to: "/" }); };
  const scrolled = useScrolled();
  const allLinks = useVisibleLinks();
  const links = native ? allLinks.filter((l) => ["/admin", "/founder", "/dues", "/profile", "/my-research", "/notifications"].includes(l.to)) : allLinks;
  const meta = user?.user_metadata as Record<string, unknown> | undefined;
  const fullName = typeof meta?.["full_name"] === "string" && meta["full_name"].trim() ? meta["full_name"].trim() : null;
  const initial = (fullName ?? user?.email ?? "?").trim().charAt(0).toUpperCase();

  return (
    <header data-scrolled={scrolled} className="site-header sticky top-0 z-40 border-b border-border bg-background/95">
      <a href="#main" className="sr-only rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-3 focus:z-50">Skip to main content</a>
      <div className="mx-auto flex h-[var(--header-h)] max-w-6xl items-center justify-between gap-4 px-5">
        <Link to="/" className="site-logo flex min-w-0 items-center gap-2.5 no-underline" aria-label="Scholarly International Journal of Medical Innovation, home">
          <img src="/scholarpress-seal.png" alt="" width={512} height={512} decoding="async" fetchPriority="high" className="size-10 shrink-0 rounded-full dark:bg-foreground sm:size-11" />
          {/* The name sits beside the seal. On a phone it is shown where the header has room (no other buttons beside it). */}
          <span className={`min-w-0 flex-col justify-center flex`}>
            <span className="pm-wordmark text-[2rem] font-medium leading-none tracking-[0.005em] text-primary sm:text-[1.9rem]">Scholarly</span>
          </span>
        </Link>

        {!native && (
          <nav aria-label="Main" className="pm-nav hidden items-center gap-7 lg:flex">
            {([["/explore", "Research"], ["/about", "About"], ["/editorial-board", "Editorial board"], ["/fees", "Fees"], ["/verify", "Verify"]] as const).map(([to, label]) => (
              <Link key={to} to={to} activeProps={{ className: "active" }}>{label}</Link>
            ))}
          </nav>
        )}

        <MobileMenu email={user ? user.email ?? "Signed in" : null} name={fullName} links={allLinks} onSignOut={() => { void signOut(); }} />

        <div className="hidden items-center gap-1.5 lg:flex">
          {showSearch && (
            <Button asChild variant="ghost" size="icon" aria-label="Search published research">
              <Link to="/explore"><Search className="size-[18px]!" /></Link>
            </Button>
          )}
          {loading ? (
            <span aria-hidden="true" className="size-9 animate-pulse rounded-full bg-wash" />
          ) : user ? (
            <>
              {showSubmit && <Button asChild size="sm"><Link to="/submit">Submit research</Link></Button>}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label="Account menu" className="group ml-1 flex items-center gap-1.5 rounded-md border border-border bg-card py-1 pl-1 pr-2 transition-colors duration-150 ease-premium hover:border-foreground/30 data-[state=open]:border-primary/50">
                    <span className="flex size-7 items-center justify-center rounded-md bg-primary text-[13px] font-semibold text-primary-foreground">{initial}</span>
                    <ChevronDown className="size-4 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} className="w-64 rounded-lg p-1.5">
                  <DropdownMenuLabel className="px-2.5 py-2 font-normal">
                    {fullName && <span className="block truncate text-[14.5px] font-semibold">{fullName}</span>}
                    <span className="block truncate text-[13px] text-muted-foreground">{user.email}</span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {[links.filter((l) => !STAFF_PAGES.includes(l.to)), links.filter((l) => STAFF_PAGES.includes(l.to))].map((items, g) => items.length > 0 && (
                    <div key={g}>
                      {g === 1 && <DropdownMenuSeparator />}
                      {items.map(({ to, label, icon: Icon }) => (
                        <DropdownMenuItem key={label} asChild className="min-h-9 text-[14.5px]">
                          <Link to={to} aria-current={isHere(path, to) ? "page" : undefined} className="no-underline aria-[current=page]:font-semibold aria-[current=page]:text-primary"><Icon className={isHere(path, to) ? "text-primary" : "text-muted-foreground"} />{label}</Link>
                        </DropdownMenuItem>
                      ))}
                    </div>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="min-h-9 text-[14.5px]" onSelect={() => { void signOut(); }}><LogOut className="text-muted-foreground" />Sign out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <>
              <Button asChild size="sm" variant="ghost"><Link to="/auth">Sign in</Link></Button>
              {showSubmit && <Button asChild size="sm"><Link to="/submit">Submit research</Link></Button>}
            </>
          )}
        </div>
      </div>
    </header>
  );
}

/** Footer: the link columns (Research, Journal, Account) were removed on purpose. Those pages stay reachable from the header and the bottom tabs. */
export function SiteFooter() {
  return (
    <footer className="pm-footer mt-24">
      <div className="relative mx-auto max-w-6xl px-5 pb-10 pt-12">
        <div>
          <img src="/scholarpress-seal.png" alt="Scholarly International Journal of Medical Innovation" width={512} height={512} loading="lazy" decoding="async" className="size-14 rounded-full dark:bg-foreground" />
          <TrustStrip className="mt-4" hide={["Review", "DOI"]} />
        </div>
        <div className="mt-8 flex flex-col gap-4 border-t border-border pt-6 text-sm text-muted-foreground md:flex-row md:items-start md:justify-between md:gap-10">
          <p className="max-w-2xl leading-relaxed">
            Scholarly is a scholarly repository, not an accreditation authority. Every submission is peer reviewed by independent reviewers and decided by a human editor before publication; a record is labelled peer reviewed only when completed reviews are recorded. Automated screening is not peer review. Payment does not affect whether a manuscript is accepted.
          </p>
          <div className="flex shrink-0 flex-col gap-2 md:items-end">
            <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-1 font-medium"><Link to="/privacy" className="link">Privacy policy</Link><Link to="/terms" className="link">Terms of use</Link></nav>
            <p className="text-[15px] font-bold">© {new Date().getFullYear()} Scholarly International Journal of Medical Innovation</p>
            <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })} className="link w-fit font-medium">Back to top</button>
          </div>
        </div>
      </div>
    </footer>
  );
}

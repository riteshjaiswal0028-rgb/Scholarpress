import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check as CheckIcon, ChevronDown, ChevronRight, CircleAlert, FileText, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { submitPaper, suggestMetadata } from "@/lib/app.functions";
import { getSuggestAccess } from "@/lib/suggest-access.functions";
import { appendFile, forgetFile, stageFile } from "@/lib/stage-upload";
import { UploadRow, SubmitProgress } from "@/components/upload-progress";
import { meQuery } from "@/lib/queries";
import { canSuggestMetadata } from "@/lib/domain/permissions";
import { MANUSCRIPT_ACCEPT } from "@/lib/domain/file-security";
import { LICENSES, SCREENING_PROFILES } from "@/lib/domain/constants";
import { AI_USE_CATEGORIES, CREDIT_ROLES, looksLikeAiAuthor, type AiUseCategory } from "@/lib/domain/scholarly";
import { orcidChecksumOk } from "@/lib/domain/orcid";
import { KEYWORDS_MAX_COUNT, KEYWORD_MAX_LENGTH, keywordProblem, parseKeywords } from "@/lib/domain/keywords";
import { validatePublicationHistory, type ManuscriptVersionType } from "@/lib/domain/rights-policy";
import { formatBytes } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { formatTitle } from "@/lib/title-case";
import { extractTitle } from "@/lib/domain/title-extract";

export const Route = createFileRoute("/_authenticated/submit")({
  head: () => ({ meta: [{ title: "Submit research | Scholarly" }, { name: "description", content: "Scholarly research records, submissions and verification." }, { property: "og:title", content: "Submit research | Scholarly" }, { property: "og:description", content: "Scholarly research records, submissions and verification." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" }] }),
  component: Submit,
});

const MAX_BYTES = 50 * 1024 * 1024;
const ARTICLE_TYPES = ["Original Research", ...Object.keys(SCREENING_PROFILES).filter((k) => k !== "default")];
/** Turns a raw server validation error (a JSON list of issues) into a sentence the author can act on. */
function friendlyError(err: unknown): string {
  const fallback = "Submission failed. Nothing was lost; please try again.";
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message) as unknown;
    if (Array.isArray(parsed)) {
      const msgs = parsed.map((i: { path?: (string | number)[]; message?: string }) => {
        const where = i.path?.[0] === "keywords" ? "Keywords" : i.path?.length ? String(i.path[0]).replace(/_/g, " ") : "A field";
        return `${where}: ${i.message ?? "invalid"}`;
      });
      if (msgs.length) return msgs.slice(0, 3).join(" · ");
    }
  } catch { /* not JSON: use the message as written */ }
  return err.message || fallback;
}
interface Author { full_name: string; email: string; affiliation: string; orcid: string; is_corresponding: boolean; roles: string[]; is_supervisor?: boolean; description?: string }
const blankAuthor = (c = false): Author => ({ full_name: "", email: "", affiliation: "", orcid: "", is_corresponding: c, roles: [] });
interface AiItem { category: AiUseCategory; tool_name: string; tool_version: string; purpose: string; extent: string; human_verification: string }
const blankAi = (): AiItem => ({ category: "LANGUAGE_EDITING", tool_name: "", tool_version: "", purpose: "", extent: "", human_verification: "" });

type FieldProps = { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined };
/** The control inside a field tile: no box of its own, the tile draws it. */
const bare = "h-auto min-h-0 w-full rounded-none border-0 bg-transparent p-0 text-base shadow-none hover:border-0 focus-visible:border-0 focus-visible:ring-0";
/** A select that looks like the other fields (the tile supplies the box, this supplies the arrow). */
function Sel({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <span className="relative block">
      <select {...props} style={{ backgroundImage: "none", paddingRight: "1.75rem", boxShadow: "none", ...props.style }} className={cn("block w-full cursor-pointer appearance-none bg-transparent py-0.5 text-base focus-visible:outline-none", className)}>{children}</select>
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-0 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </span>
  );
}
function Field({ label, hint, error, plain, children }: { label: string; hint?: string; error?: string | undefined; plain?: boolean; children: React.ReactNode | ((p: FieldProps) => React.ReactNode) }) {
  // Unique id per field instance: label -> control, and hint/error -> control via aria-describedby.
  const id = useId();
  const hintId = `${id}-hint`; const errId = `${id}-err`;
  const describedBy = [error ? errId : hint ? hintId : ""].filter(Boolean).join(" ") || undefined;
  const props: FieldProps = { id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined };
  const note = <>{hint && !error && <p id={hintId} className="mt-1.5 px-1 text-[14px] leading-snug text-muted-foreground">{hint}</p>}{error && <p id={errId} role="alert" className="mt-1.5 px-1 text-[14px] font-medium text-destructive">{error}</p>}</>;
  if (plain) {
    const control = typeof children === "function" ? children(props) : children;
    return <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label>{control}{note}</div>;
  }
  const control = typeof children === "function" ? children(props) : isValidElement(children)
    ? cloneElement(children as React.ReactElement<Record<string, unknown>>, { ...props, className: cn((children.props as { className?: string }).className, bare) })
    : children;
  return (
    <div>
      <div className={cn("group/field rounded-xl px-4 pb-2.5 pt-2.5 transition-[background-color,box-shadow] duration-150 ease-premium focus-within:bg-card",
        error ? "bg-critical-soft shadow-[inset_0_-2px_0_0_var(--destructive)]" : "bg-wash shadow-[inset_0_-2px_0_0_var(--input)] hover:shadow-[inset_0_-2px_0_0_var(--foreground)] focus-within:shadow-[inset_0_-2px_0_0_var(--primary),0_0_0_3px_color-mix(in_oklab,var(--primary)_16%,transparent)]")}>
        <Label htmlFor={id} className="mb-0.5 block text-[13px] font-medium text-muted-foreground transition-colors group-focus-within/field:text-primary">{label}</Label>
        {control}
      </div>
      {note}
    </div>
  );
}
/** A confirmation as a tappable card. `plain` keeps it as a simple inline checkbox (used for long option lists). */
function Check({ checked, onChange, plain, children }: { checked: boolean; onChange: (v: boolean) => void; plain?: boolean; children: React.ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 text-base leading-snug",
      plain ? "" : "rounded-xl border border-border bg-card px-4 py-3.5 transition-colors duration-150 hover:border-input has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent")}>
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" /><span>{children}</span>
    </label>
  );
}
function StepIntro({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="space-y-1.5"><h2 className="font-serif text-[1.75rem] font-semibold leading-tight tracking-normal">{title}</h2><p className="max-w-prose text-base text-muted-foreground">{children}</p></div>;
}
/** A page with a folded corner: the picture for "drop your manuscript here". */
function PageGlyph({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 80" fill="none" className={className}>
      <path d="M8 6a4 4 0 0 1 4-4h28l16 16v56a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4V6Z" className="fill-card stroke-primary" strokeWidth="2" strokeLinejoin="round" />
      <path d="M40 2v12a4 4 0 0 0 4 4h12" className="fill-accent stroke-primary" strokeWidth="2" strokeLinejoin="round" />
      <path d="M18 34h28M18 44h28M18 54h18" className="stroke-gold" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

type SectionKey = "file" | "title" | "keywords" | "about" | "authors" | "rights" | "ai";
type View = "hub" | "review" | SectionKey;
const SECTIONS: { key: SectionKey; label: string; intro: string }[] = [
  { key: "file", label: "Manuscript file", intro: "Upload the file you want screened. It starts uploading as soon as you choose it." },
  { key: "title", label: "Title and abstract", intro: "This is what readers see first on the published record." },
  { key: "keywords", label: "Keywords and references", intro: "Keywords help readers find the work. A reference list lets the platform check your citations." },
  { key: "about", label: "Type, field and licence", intro: "Say what kind of work this is, who owns the copyright and how others may reuse it." },
  { key: "authors", label: "Authors", intro: "Each author gets a certificate with their name on it." },
  { key: "rights", label: "Rights and permissions", intro: "Confirm you may publish this work and whether it appeared elsewhere first." },
  { key: "ai", label: "AI use and screening", intro: "Tell us how AI was used in the work, and agree to automated screening." },
];
/** The draft lives only on this device. Rights confirmations and the file are never stored: they are re-confirmed each time. */
const DRAFT_KEY = "scholarly:submit-draft:v1";

function Submit() {
  const nav = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);
  const anonRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [view, setView] = useState<View>("hub");
  const alertRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [file, setFile] = useState<File | null>(null);
  const [anonFile, setAnonFile] = useState<File | null>(null);
  const [upPct, setUpPct] = useState<{ file: number; anon: number }>({ file: 0, anon: 0 });
  const [saving, setSaving] = useState(false);
  const [upErr, setUpErr] = useState<{ file?: string; anon?: string }>({});
  /** Starts uploading the moment a file is chosen, so by the time the form is filled in the file is usually already there. */
  /** The title read from the chosen file, on this device. It fills an empty Title field (or one still holding the last file's title) and never replaces what the author typed. */
  const [fileTitle, setFileTitle] = useState<{ state: "reading" | "found" | "none"; text: string } | null>(null);
  const autoTitle = useRef(""); const readTurn = useRef(0);
  const readTitle = async (f: File | null) => {
    const turn = ++readTurn.current;
    if (!f || f.size > MAX_BYTES) { setFileTitle(null); return; }
    setFileTitle({ state: "reading", text: "" });
    const found = await extractTitle(f);
    if (turn !== readTurn.current) return; // another file was chosen meanwhile
    if (!found) { setFileTitle({ state: "none", text: "" }); return; }
    const text = formatTitle(found);
    setFileTitle({ state: "found", text });
    const last = autoTitle.current; autoTitle.current = text;
    setM((cur) => (!cur.title.trim() || cur.title.trim() === last ? { ...cur, title: text } : cur));
  };
  const applyFileTitle = () => { if (fileTitle?.state === "found") setM((cur) => ({ ...cur, title: fileTitle.text })); };
  const pick = (which: "file" | "anon", f: File | null) => {
    if (which === "file") void readTitle(f);
    (which === "file" ? setFile : setAnonFile)(f);
    setUpPct((p) => ({ ...p, [which]: 0 })); setUpErr((e) => ({ ...e, [which]: undefined }));
    if (f) stageFile(f, (v) => setUpPct((p) => ({ ...p, [which]: v }))).catch((err) => setUpErr((e) => ({ ...e, [which]: err instanceof Error ? err.message : "Upload failed" })));
  };
  const { data: me } = useQuery(meQuery());
  const { data: access } = useQuery({ queryKey: ["suggest-access"], queryFn: () => getSuggestAccess(), staleTime: 30_000 });
  const staffSuggest = canSuggestMetadata(me?.roles ?? []);
  const canSuggest = canSuggestMetadata(me?.roles ?? [], access?.users === true);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestNotes, setSuggestNotes] = useState<string[]>([]);
  const [m, setM] = useState({ title: "", abstract: "", keywords: "", references: "", article_type: "Original Research", field: "", license: "CC-BY" as (typeof LICENSES)[number]["code"], copyright_holder: "" });
  const [authors, setAuthors] = useState<Author[]>([blankAuthor(true)]);
  const [r, setR] = useState({ is_author: false, coauthor_permission: false, has_upload_rights: false, previously_published: false, previous_doi: "", manuscript_version_type: "ORIGINAL_SUBMISSION", third_party_content: false, third_party_permission: false, ai_processing_consent: false });
  const [ai, setAi] = useState<{ none: boolean; items: AiItem[] }>({ none: false, items: [] });
  const [idemKey] = useState(() => crypto.randomUUID()); // one key per form: a repeated click can never create a second paper
  const [prevRef, setPrevRef] = useState("");
  const [draftRestored, setDraftRestored] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const draftReady = useRef(false);

  const keywords = parseKeywords(m.keywords);
  const kwLive = m.keywords.trim() ? keywordProblem(m.keywords) : null;
  // Publication-history rules, evaluated live so the author sees them beside the fields, not after pressing Submit.
  const pubIssues = validatePublicationHistory({ previously_published: r.previously_published, previous_doi: r.previous_doi, previous_publication_reference: prevRef, manuscript_version_type: r.manuscript_version_type as ManuscriptVersionType });

  /** Pure: the problems in one section. A section is complete when this is empty. */
  function check(s: SectionKey): Record<string, string> {
    const x: Record<string, string> = {};
    if (s === "file") {
      if (!file) x["file"] = "Attach your manuscript as a PDF or Word (.docx) file.";
      else if (file.size > MAX_BYTES) x["file"] = "The file is larger than 50 MB.";
      else if (!/\.(pdf|docx)$/i.test(file.name)) x["file"] = "Only PDF or Word (.docx) files are accepted.";
    }
    if (s === "title") {
      if (m.title.trim().length < 5) x["title"] = "Enter the full title (at least 5 characters).";
      if (m.abstract.trim().length < 50) x["abstract"] = "The abstract needs at least 50 characters.";
    }
    if (s === "keywords") {
      const kwErr = keywordProblem(m.keywords); if (kwErr) x["keywords"] = kwErr;
    }
    if (s === "about") {
      if (m.field.trim().length < 2) x["field"] = "Name the research field.";
      if (m.copyright_holder.trim().length < 2) x["copyright"] = "State the copyright holder (the authors, their institution, or another named owner).";
    }
    if (s === "authors") {
      authors.forEach((a, i) => {
        if (a.full_name.trim().length < 2) x[`a${i}name`] = "Name required.";
        if (a.email && !/^\S+@\S+\.\S+$/.test(a.email)) x[`a${i}email`] = "Enter a valid email.";
        if (a.orcid && !orcidChecksumOk(a.orcid.trim())) x[`a${i}orcid`] = "Not a valid ORCID iD. Format 0000-0000-0000-0000; the last digit is a check digit.";
        if (looksLikeAiAuthor(a.full_name)) x[`a${i}name`] = "An AI system cannot be listed as an author. Describe AI use in the AI disclosure instead.";
      });
      const seenEmail = new Map<string, number>();
      authors.forEach((a, i) => { const e = a.email.trim().toLowerCase(); if (!e) return; if (seenEmail.has(e)) x[`a${i}email`] = `Author ${(seenEmail.get(e) ?? 0) + 1} already uses this email. Each author needs their own address.`; else seenEmail.set(e, i); });
      if (!authors.some((a) => a.is_corresponding)) x["corr"] = "Mark one corresponding author.";
    }
    if (s === "rights") {
      if (!(r.is_author || r.coauthor_permission)) x["rights1"] = "Confirm you are an author or have every author's permission.";
      if (!r.has_upload_rights) x["rights2"] = "Confirm you have the right to upload this work.";
      if (pubIssues.length > 0) x["pub"] = pubIssues.join(" ");
      else if (r.previously_published && r.manuscript_version_type === "PUBLISHER_VERSION") x["pub"] = "Publisher versions can only be hosted with permission; choose the accepted manuscript or preprint, or contact us.";
    }
    if (s === "ai") {
      if (!r.ai_processing_consent) x["consent"] = "AI-assisted screening consent is required to submit.";
      if (!ai.none && ai.items.length === 0) x["ai"] = "Declare the AI tools you used, or confirm that none were used.";
      if (!ai.none && ai.items.some((t) => t.tool_name.trim().length < 2 || t.purpose.trim().length < 3 || t.extent.trim().length < 3 || t.human_verification.trim().length < 10)) x["ai2"] = "For each AI tool give its name, purpose, extent of use, and a statement of how the authors verified the output (at least 10 characters).";
    }
    return x;
  }
  const isDone = (k: SectionKey) => Object.keys(check(k)).length === 0;
  const doneCount = SECTIONS.filter((s) => isDone(s.key)).length;
  const allDone = doneCount === SECTIONS.length;
  const firstTodo = SECTIONS.find((s) => !isDone(s.key));
  const authorNames = authors.map((a) => a.full_name.trim()).filter(Boolean);
  const refLines = m.references.split("\n").filter((l) => l.trim()).length;
  const summary = (k: SectionKey): string => {
    switch (k) {
      case "file": return file ? `${file.name} (${formatBytes(file.size)})` : "Not added yet";
      case "title": return m.title.trim() ? formatTitle(m.title) : "Not started";
      case "keywords": return keywords.length ? `${keywords.length} keyword${keywords.length === 1 ? "" : "s"}${refLines ? `, ${refLines} reference line${refLines === 1 ? "" : "s"}` : ""}` : "Not started";
      case "about": return m.field.trim() ? `${m.article_type}, ${m.field.trim()}` : "Not started";
      case "authors": return authorNames.length ? authorNames.join(", ") : "Not started";
      case "rights": return isDone("rights") ? "Confirmed" : "Not confirmed yet";
      case "ai": return !r.ai_processing_consent ? "Not confirmed yet" : ai.none ? "No AI use declared" : ai.items.length ? `${ai.items.length} AI tool${ai.items.length === 1 ? "" : "s"} declared` : "Not started";
    }
  };
  const hasContent = !!(m.title || m.abstract || m.keywords || m.references || m.field || m.copyright_holder || authors.some((a) => a.full_name || a.email || a.affiliation || a.orcid) || ai.items.length || ai.none);

  // Draft: restored once on arrival, then saved on this device as the author types.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      const d = raw ? JSON.parse(raw) : null;
      if (d && d.v === 1) {
        if (d.m) setM((cur) => ({ ...cur, ...d.m }));
        if (Array.isArray(d.authors) && d.authors.length) setAuthors(d.authors);
        if (d.ai) setAi(d.ai);
        if (d.pub?.r) setR((cur) => ({ ...cur, ...d.pub.r }));
        if (typeof d.pub?.prevRef === "string") setPrevRef(d.pub.prevRef);
        setDraftRestored(true);
      }
    } catch { /* unreadable draft: start fresh */ }
    draftReady.current = true;
  }, []);
  useEffect(() => {
    if (!draftReady.current) return;
    const t = window.setTimeout(() => {
      try {
        if (!hasContent) { window.localStorage.removeItem(DRAFT_KEY); setSavedAt(null); return; }
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, m, authors, ai, pub: { r: { previously_published: r.previously_published, previous_doi: r.previous_doi, manuscript_version_type: r.manuscript_version_type, third_party_content: r.third_party_content }, prevRef } }));
        setSavedAt(Date.now());
      } catch { /* storage full or blocked: the form still works */ }
    }, 700);
    return () => window.clearTimeout(t);
  }, [m, authors, ai, r.previously_published, r.previous_doi, r.manuscript_version_type, r.third_party_content, prevRef, hasContent]);
  const clearDraft = () => {
    if (!window.confirm("Clear everything you entered on this device and start again?")) return;
    try { window.localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    window.location.reload();
  };

  // After a failed save, keep the messages in step with what the author is fixing (without moving focus while they type).
  useEffect(() => { setErrors((prev) => (Object.keys(prev).length && view !== "hub" && view !== "review" ? check(view) : prev)); }, [m, authors, ai, r, file, prevRef, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const showErrors = (x: Record<string, string>) => {
    setErrors(x);
    window.requestAnimationFrame(() => { alertRef.current?.focus(); alertRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); });
  };
  const go = (v: View) => { setErrors({}); setView(v); window.scrollTo({ top: 0 }); };
  const save = () => {
    if (view === "hub" || view === "review") return;
    const x = check(view);
    if (Object.keys(x).length) { showErrors(x); return; }
    const idx = SECTIONS.findIndex((s) => s.key === view);
    const after = SECTIONS.slice(idx + 1).find((s) => !isDone(s.key));
    go(allDone ? "review" : after ? after.key : (firstTodo?.key ?? "hub"));
  };

  /** Reads the chosen file on the server and fills Abstract, Keywords and References. Nothing is overwritten without asking, and everything stays editable. */
  async function suggest() {
    if (!canSuggest || !file || !r.ai_processing_consent) return;
    setSuggesting(true); setSuggestNotes([]);
    try {
      const fd = new FormData();
      await appendFile(fd, "file", file); fd.append("ai_consent", "true");
      const res = await suggestMetadata({ data: fd });
      const hasTyped = !!(m.title.trim() || m.abstract.trim() || m.keywords.trim() || m.references.trim());
      if (hasTyped && (res.title || res.abstract || res.keywords.length || res.referenceCount) && !window.confirm("Replace the title, abstract, keywords and references you already typed with the suggestions?")) { toast.message("Kept what you typed."); return; }
      setM((cur) => ({ ...cur, title: res.title ? formatTitle(res.title) : cur.title, abstract: res.abstract || cur.abstract, keywords: res.keywords.length ? res.keywords.join(", ") : cur.keywords, references: res.referenceCount ? res.references : cur.references }));
      setErrors((x) => { const { keywords: _k, abstract: _a, title: _t, ...rest } = x; void _k; void _a; void _t; return rest; });
      setSuggestNotes(res.notes);
      toast.success(`${res.title ? "Title, " : ""}${res.abstract ? "abstract, " : ""}${res.keywords.length} keyword${res.keywords.length === 1 ? "" : "s"} and ${res.referenceCount} reference${res.referenceCount === 1 ? "" : "s"} suggested. Please check them.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message.slice(0, 240) : "Suggestions could not be made. Type your abstract, keywords and references instead.");
    } finally { setSuggesting(false); }
  }

  async function submit() {
    for (const s of SECTIONS) { const x = check(s.key); if (Object.keys(x).length) { setView(s.key); showErrors(x); window.scrollTo({ top: 0 }); toast.error(`Please finish “${s.label}” first.`); return; } }
    if (!file) return;
    setBusy(true);
    try {
      const meta = {
        title: formatTitle(m.title), abstract: m.abstract.trim(), keywords, article_type: m.article_type, field: m.field.trim(), license: m.license, copyright_holder: m.copyright_holder.trim(), language: "en", references: m.references,
        authors: authors.map((a) => ({ full_name: a.full_name.trim(), email: a.email.trim(), affiliation: a.affiliation.trim(), orcid: a.orcid.trim(), is_supervisor: !!a.is_supervisor, description: (a.description ?? "").trim(), is_corresponding: a.is_corresponding, roles: a.roles })),
        ai_disclosures: ai.none ? [] : ai.items.map((t) => ({ category: t.category, tool_name: t.tool_name.trim(), tool_version: t.tool_version.trim() || undefined, purpose: t.purpose.trim(), extent: t.extent.trim(), human_verification: t.human_verification.trim() })),
        rights: { ...r, previous_doi: r.previous_doi.trim() || undefined, previous_publication_reference: prevRef.trim() || undefined, third_party_permission: r.third_party_content ? r.third_party_permission : undefined, ai_processing_consent: true as const },
        // Research ethics is switched off: the server still stores a neutral record, nothing here is asked of the author.
        ethics: { human_participants: false, animal_subjects: false, clinical_trial: false, ethics_approval: false, ethics_exempt: false, informed_consent: false, conflict_of_interest: "", funding: "", data_availability: "",
          subject: { human_participants: false, identifiable_info_present: false, deidentification_status: "NOT_APPLICABLE", informed_consent_status: "NOT_APPLICABLE", publication_consent_status: "NOT_APPLICABLE", waiver_status: "NOT_APPLICABLE", committee_approval_status: "NOT_APPLICABLE", privacy_sensitive_media: false },
          trial: { registration_status: "NOT_APPLICABLE" },
          ai_none_used: ai.none, ai_tools_used: ai.none ? undefined : ai.items.map((t) => `${t.tool_name.trim()} (${t.purpose.trim()})`).join("; ").slice(0, 1000) },
      };
      const fd = new FormData();
      fd.append("meta", JSON.stringify(meta));
      await appendFile(fd, "file", file, (v) => setUpPct((p) => ({ ...p, file: v })));
      fd.append("idempotency_key", idemKey);
      if (anonFile) await appendFile(fd, "anonymized_file", anonFile, (v) => setUpPct((p) => ({ ...p, anon: v })));
      setSaving(true);
      const res = await submitPaper({ data: fd });
      try { window.localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
      toast.success("Uploaded. Pay the submission fee on the next page to start screening.");
      nav({ to: "/my-research/$id", params: { id: res.id } });
    } catch (err) {
      forgetFile(file); forgetFile(anonFile); setUpPct({ file: 0, anon: 0 }); setSaving(false);
      toast.error(friendlyError(err));
    } finally { setBusy(false); setSaving(false); }
  }

  const section = SECTIONS.find((s) => s.key === view);
  const ctaLabel = allDone ? "Check and submit" : `Continue: ${firstTodo?.label ?? ""}`;
  const ctaGo = () => go(allDone ? "review" : (firstTodo?.key ?? "hub"));

  const list = (
    <nav aria-label="Submission sections">
      <ul className="divide-y divide-border overflow-hidden rounded-3xl border border-border bg-card">
        {SECTIONS.map((s) => {
          const ok = isDone(s.key); const cur = view === s.key;
          return (
            <li key={s.key}>
              <button type="button" disabled={busy} onClick={() => go(s.key)} aria-current={cur ? "page" : undefined}
                className={cn("flex w-full items-center gap-3.5 px-4 py-4 text-left transition-colors duration-150 hover:bg-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60", cur && "bg-accent hover:bg-accent")}>
                <span aria-hidden="true" className={cn("grid size-7 shrink-0 place-items-center rounded-full", ok ? "bg-positive text-white" : "bg-card shadow-[inset_0_0_0_2px_var(--input)]")}>{ok && <CheckIcon className="size-4" strokeWidth={3} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{s.label}<span className="sr-only">{ok ? ": complete" : ": not complete"}</span></span>
                  <span className="mt-0.5 block truncate text-[14px] text-muted-foreground">{summary(s.key)}</span>
                </span>
                <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              </button>
            </li>
          );
        })}
        <li>
          <button type="button" disabled={!allDone || busy} onClick={() => go("review")} aria-current={view === "review" ? "page" : undefined}
            className={cn("flex w-full items-center gap-3.5 px-4 py-4 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", allDone ? "hover:bg-wash" : "cursor-not-allowed opacity-60", view === "review" && "bg-accent hover:bg-accent")}>
            <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"><ArrowRight className="size-4" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Check and submit</span>
              <span className="mt-0.5 block text-[14px] text-muted-foreground">{allDone ? "Everything is ready to check" : `${SECTIONS.length - doneCount} section${SECTIONS.length - doneCount === 1 ? "" : "s"} still to finish`}</span>
            </span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          </button>
        </li>
      </ul>
    </nav>
  );

  const overview = (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <h2 className="font-serif text-[1.75rem] font-semibold leading-tight tracking-normal">{allDone ? "Ready to check" : "Your submission"}</h2>
        <p className="max-w-prose text-base text-muted-foreground">{allDone ? "Every section is complete. Check your answers, then upload." : "Do the sections in any order and come back whenever you like. What you type is kept on this device."}</p>
      </div>
      <div>
        <div aria-hidden="true" className="flex gap-1.5">{SECTIONS.map((s) => <span key={s.key} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-300", isDone(s.key) ? "bg-primary" : "bg-border")} />)}</div>
        <p className="mt-2.5 text-[15px] text-muted-foreground" role="status">{doneCount} of {SECTIONS.length} sections complete</p>
      </div>
      {draftRestored && (
        <div className="rounded-2xl bg-accent px-4 py-3.5 text-[15px]">
          <p className="font-semibold">We restored your draft from this device.</p>
          <p className="mt-0.5 text-muted-foreground">Add your manuscript file again and re-confirm the rights and AI statements. They are never saved.</p>
        </div>
      )}
      <Button type="button" size="lg" className="hidden w-full rounded-full text-base lg:inline-flex" onClick={ctaGo}>{ctaLabel} <ArrowRight /></Button>
    </div>
  );

  const reviewRows: [string, string, SectionKey][] = [
    ["Manuscript", file ? `${file.name} (${formatBytes(file.size)})${anonFile ? `; anonymized copy: ${anonFile.name}` : ""}` : "—", "file"],
    ["Title", formatTitle(m.title), "title"],
    ["Abstract", m.abstract.trim(), "title"],
    ["Keywords", keywords.join(", "), "keywords"],
    ["References", refLines ? `${refLines} line${refLines === 1 ? "" : "s"} pasted` : "None added", "keywords"],
    ["Type and field", `${m.article_type}, ${m.field.trim()}`, "about"],
    ["Licence", LICENSES.find((l) => l.code === m.license)?.label ?? m.license, "about"],
    ["Copyright holder", m.copyright_holder.trim(), "about"],
    ["Authors", authors.map((a) => a.full_name.trim() + (a.is_corresponding ? " (corresponding)" : "")).join("; "), "authors"],
    ["Rights", `${r.is_author ? "Author of the work" : "Has every author's permission"}; right to upload confirmed${r.previously_published ? "; published or posted elsewhere before" : ""}`, "rights"],
    ["AI use", ai.none ? "None declared" : ai.items.map((t) => `${t.tool_name.trim()} (${t.purpose.trim()})`).join("; "), "ai"],
  ];

  return (
    <div className="mx-auto max-w-5xl px-5 pt-8">
      <header className="mb-8 flex items-start gap-3">
        <button type="button" aria-label={view === "hub" ? "Go back" : "Back to your submission"} disabled={busy} onClick={() => { if (view === "hub") window.history.back(); else go("hub"); }} className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full text-foreground hover:bg-wash focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><ArrowLeft aria-hidden="true" className="size-6" /></button>
        <div className="min-w-0 pt-0.5">
          <h1 className="font-serif text-[1.625rem] font-semibold leading-tight tracking-normal">Submit Manuscript</h1>
          <p className="mt-0.5 text-[15px] text-muted-foreground" aria-live="polite">{view === "hub" ? "Choose a section to fill in" : view === "review" ? "Check your answers" : section?.label}{savedAt ? <span className="text-muted-foreground/80"> · Draft saved on this device</span> : null}</p>
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <aside className={cn("min-w-0 space-y-4", view === "hub" ? "block" : "hidden lg:block")}>
          <div className="lg:hidden">{overview}</div>
          <div className="lg:sticky lg:top-24">
            {list}
            {hasContent && <div className="mt-3 flex justify-center"><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={clearDraft}>Clear saved draft</Button></div>}
          </div>
        </aside>

        <main className={cn("min-w-0", view === "hub" ? "hidden lg:block" : "block")}>
          {Object.keys(errors).length > 0 && (
            <div ref={alertRef} role="alert" tabIndex={-1} className="mb-8 flex gap-3 rounded-2xl border border-destructive/30 bg-critical-soft px-4 py-3.5 outline-none animate-in fade-in-0 slide-in-from-top-1 duration-300">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
              <div className="min-w-0">
                <p className="font-semibold text-destructive">There is a problem</p>
                <ul className="mt-1 list-disc pl-5 text-[15px]">{Object.values(errors).map((msg, i) => <li key={i}>{msg}</li>)}</ul>
              </div>
            </div>
          )}

          <div key={view} className="animate-in fade-in-0 slide-in-from-bottom-2 space-y-6 duration-300">
            {view === "hub" && <div className="hidden lg:block">{overview}</div>}
            {section && <div className="space-y-1.5"><h2 className="font-serif text-[1.75rem] font-semibold leading-tight tracking-normal">{section.label}</h2><p className="max-w-prose text-base text-muted-foreground">{section.intro}</p></div>}

            {view === "file" && (<>
              <Field plain label="Manuscript" error={errors["file"]}>
                {(p) => <>
                <input {...p} ref={fileRef} type="file" accept={MANUSCRIPT_ACCEPT} className="sr-only" onChange={(ev) => pick("file", ev.target.files?.[0] ?? null)} />
                <div onDragOver={(ev) => { ev.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(ev) => { ev.preventDefault(); setDragOver(false); const f = ev.dataTransfer.files?.[0]; if (f) pick("file", f); }}
                  className={cn("flex w-full min-w-0 flex-col items-center gap-5 rounded-3xl border-2 border-dashed px-6 py-8 text-center transition-colors duration-200 sm:flex-row sm:px-8 sm:text-left", dragOver ? "border-primary bg-accent" : file ? "border-primary/40 bg-card" : "border-input/70 bg-card")}>
                  <PageGlyph className="h-24 w-[4.75rem] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="font-serif text-[1.5rem] font-semibold leading-tight">{dragOver ? "Release to add it" : "Drop your manuscript here"}</p>
                    <p id={`${p.id}-supports`} className="mt-1.5 text-[15px] text-muted-foreground">or choose it from your device. PDF or DOCX, up to 50 MB.</p>
                  </div>
                  <Button type="button" size="lg" variant={file ? "outline" : "default"} className="shrink-0 rounded-full px-5 sm:px-6" aria-describedby={p["aria-describedby"] ?? `${p.id}-supports`} onClick={() => fileRef.current?.click()}>{file ? "Replace file" : "Choose file"}</Button>
                </div>
                {file && (
                  <div className="mt-3 flex min-w-0 items-center gap-3 rounded-2xl bg-wash px-4 py-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-card text-primary shadow-[inset_0_0_0_1px_var(--border)]"><FileText aria-hidden="true" className="size-5" /></span>
                    <span className="min-w-0 flex-1"><span className="block font-medium leading-snug [overflow-wrap:anywhere]">{file.name}</span><span className="block text-[13px] text-muted-foreground">{formatBytes(file.size)}</span></span>
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-positive text-white"><CheckIcon aria-hidden="true" className="size-4" strokeWidth={3} /></span>
                    <button type="button" disabled={busy} aria-label={`Remove ${file.name}`} onClick={() => { pick("file", null); if (fileRef.current) fileRef.current.value = ""; }} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"><X aria-hidden="true" className="size-5" /></button>
                  </div>
                )}
                {file && fileTitle && (
                  <div role="status" className="mt-3 border-l-2 border-gold pl-4">
                    {fileTitle.state === "reading" && <p className="text-[15px] text-muted-foreground">Reading the title from your file…</p>}
                    {fileTitle.state === "none" && <p className="text-[15px] text-muted-foreground">No title could be read from this file. Type it in the next section.</p>}
                    {fileTitle.state === "found" && <>
                      <p className="text-[13.5px] text-muted-foreground">{m.title.trim() === fileTitle.text ? "Title read from your file and added to the form" : "Title in your file"}</p>
                      <p className="mt-0.5 font-serif text-[1.1875rem] font-semibold leading-snug">{fileTitle.text}</p>
                      {m.title.trim() !== fileTitle.text && <Button type="button" variant="outline" size="sm" className="mt-2" onClick={applyFileTitle}>Use this title</Button>}
                    </>}
                  </div>
                )}
                {file && (file.size > 1024 * 1024 || upErr.file) && <div className="mt-3"><UploadRow name={file.name} size={file.size} pct={upPct.file} error={upErr.file} state={upErr.file ? "error" : upPct.file >= 1 ? "done" : "uploading"} /></div>}
                </>}
              </Field>
              <ul aria-label="File requirements" className="flex flex-wrap gap-x-6 gap-y-2 px-1 text-[15px] text-muted-foreground">
                {["PDF or Word .docx format", "Maximum size: 50 MB", "Text-based files (scanned images cannot be read)"].map((t) => (
                  <li key={t} className="flex items-center gap-2"><span className="grid size-5 shrink-0 place-items-center rounded-full bg-positive text-white"><CheckIcon aria-hidden="true" className="size-3.5" strokeWidth={3} /></span><span>{t}</span></li>
                ))}
              </ul>
              <Field plain label="Anonymized copy (optional PDF or Word)" hint="Needed only if this work may enter double-anonymous peer review. Remove author names, affiliations, acknowledgements and identifying self-citations. If you skip it now you can add one later from the submission page; an editor cannot start double-anonymous review without it.">
                <input ref={anonRef} type="file" accept={MANUSCRIPT_ACCEPT} aria-label="Anonymized copy" className="sr-only" onChange={(ev) => pick("anon", ev.target.files?.[0] ?? null)} />
                <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl bg-wash px-4 py-3">
                  <Button type="button" variant="outline" className="rounded-full bg-card" onClick={() => anonRef.current?.click()}>{anonFile ? "Replace anonymized copy" : "Choose anonymized copy"}</Button>
                  {anonFile ? <><span className="min-w-0 flex-1 truncate text-[15px] [overflow-wrap:anywhere]" title={anonFile.name}>{anonFile.name} <span className="text-[13px] text-muted-foreground">({formatBytes(anonFile.size)})</span></span><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { pick("anon", null); if (anonRef.current) anonRef.current.value = ""; }}>Remove</Button></> : <span className="text-sm text-muted-foreground">No file chosen</span>}
                </div>
                {anonFile && (anonFile.size > 1024 * 1024 || upErr.anon) && <div className="mt-3"><UploadRow name={anonFile.name} size={anonFile.size} pct={upPct.anon} error={upErr.anon} state={upErr.anon ? "error" : upPct.anon >= 1 ? "done" : "uploading"} /></div>}
              </Field>
            </>)}

            {view === "title" && (<>
              {canSuggest && <div className="space-y-3 rounded-2xl border border-primary/25 bg-accent p-5">
                <p className="flex flex-wrap items-center gap-2 font-semibold">Fill title, abstract, keywords and references from the file{staffSuggest && <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-primary-foreground">Founder / admin</span>}</p>
                <p className="text-[15px] text-muted-foreground">An AI service reads your uploaded manuscript, copies your title and abstract (or writes an abstract if your file has none), suggests keywords and copies out your reference list. A title or reference is only kept if it appears in your file, so none is invented. These are suggestions: check all of them before you continue.</p>
                <Check checked={r.ai_processing_consent} onChange={(v) => setR({ ...r, ai_processing_consent: v })}>I consent to the manuscript text being sent to an external AI service. The service handles it under its own terms (see the privacy policy).</Check>
                <Button type="button" variant="outline" className="rounded-full bg-card" onClick={suggest} disabled={!file || !r.ai_processing_consent || suggesting}>{suggesting ? "Reading your file…" : "Suggest title, abstract, keywords and references"}</Button>
                {!file && <p className="text-sm text-muted-foreground">Add your manuscript file first (Manuscript file section).</p>}
                {suggestNotes.length > 0 && <ul role="status" className="list-disc space-y-1 pl-5 text-sm">{suggestNotes.map((n) => <li key={n}>{n}</li>)}</ul>}
              </div>}
              {file && fileTitle?.state === "found" && m.title.trim() !== fileTitle.text && (
                <div className="border-l-2 border-gold pl-4">
                  <p className="text-[13.5px] text-muted-foreground">Title in your file</p>
                  <p className="mt-0.5 font-serif text-[1.1875rem] font-semibold leading-snug">{fileTitle.text}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-2" onClick={applyFileTitle}>Use this title</Button>
                </div>
              )}
              <Field label="Title" error={errors["title"]} {...(file && fileTitle?.state === "found" && m.title.trim() === fileTitle.text ? { hint: "Read from your file. Check it and change it if needed." } : {})}><Textarea rows={2} className="min-h-[4.5rem] resize-none [field-sizing:content]" value={m.title} onChange={(ev) => setM({ ...m, title: ev.target.value.replace(/\s*\n\s*/g, " ") })} onBlur={() => setM((cur) => ({ ...cur, title: formatTitle(cur.title) }))} maxLength={400} autoCapitalize="words" /></Field>
              <Field label="Abstract" error={errors["abstract"]} hint={`${m.abstract.trim().length} / 5000 characters`}><Textarea rows={9} className="resize-y" value={m.abstract} onChange={(ev) => setM({ ...m, abstract: ev.target.value })} maxLength={5000} /></Field>
            </>)}

            {view === "keywords" && (<>
              <Field label="Keywords" error={errors["keywords"] ?? kwLive ?? undefined} hint={`Separate keywords with commas, up to ${KEYWORDS_MAX_COUNT}, each at most ${KEYWORD_MAX_LENGTH} characters.`}><Input value={m.keywords} onChange={(ev) => setM({ ...m, keywords: ev.target.value })} /></Field>
              {keywords.length > 0 && <ul aria-label="Keywords so far" className="flex flex-wrap gap-2 px-1">{keywords.map((k) => <li key={k} className="rounded-full bg-accent px-3 py-1 text-[14px] text-accent-foreground">{k}</li>)}</ul>}
              <Field label="References" hint="Paste your reference list, one per line or numbered. Include DOIs where you have them; they let the platform check references. Optional, but recommended."><Textarea rows={10} className="resize-y" value={m.references} onChange={(ev) => setM({ ...m, references: ev.target.value })} maxLength={60000} /></Field>
            </>)}

            {view === "about" && (<>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Article type"><Sel value={m.article_type} onChange={(ev) => setM({ ...m, article_type: ev.target.value })}>{ARTICLE_TYPES.map((t) => <option key={t}>{t}</option>)}</Sel></Field>
                <Field label="Research field" error={errors["field"]}><Input value={m.field} onChange={(ev) => setM({ ...m, field: ev.target.value })} placeholder="e.g. Materials science" /></Field>
              </div>
              <Field label="Copyright holder" error={errors["copyright"]} hint="Who owns the copyright: the authors, their institution, or another named owner. Scholarly does not assume one."><Input value={m.copyright_holder} onChange={(ev) => setM({ ...m, copyright_holder: ev.target.value })} maxLength={300} /></Field>
              <Field label="Licence" hint="Applies to the published version."><Sel value={m.license} onChange={(ev) => setM({ ...m, license: ev.target.value as typeof m.license })}>{LICENSES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</Sel></Field>
            </>)}

            {view === "authors" && (<>
              {errors["corr"] && <p role="alert" className="text-sm text-destructive">{errors["corr"]}</p>}
              {authors.map((a, i) => {
                const upd = (patch: Partial<Author>) => setAuthors(authors.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                const hasMore = !!(a.affiliation || a.orcid || a.roles.length);
                return (
                <section key={i} aria-labelledby={`author-${i}`} className="w-full min-w-0 space-y-4 rounded-3xl border border-border bg-card p-4 sm:p-6">
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-full bg-accent font-serif text-lg font-semibold text-accent-foreground">{(a.full_name.trim()[0] ?? String(i + 1)).toUpperCase()}</span>
                    <h3 id={`author-${i}`} className="min-w-0 flex-1 font-serif text-[1.25rem] font-semibold">Author {i + 1}{a.is_corresponding && <span className="ml-2 align-middle rounded-full bg-accent px-2.5 py-0.5 font-sans text-xs font-semibold text-accent-foreground">Corresponding</span>}</h3>
                    {authors.length > 1 && <Button type="button" variant="ghost" size="sm" onClick={() => setAuthors(authors.filter((_, j) => j !== i).map((x, j, arr) => (arr.some((y) => y.is_corresponding) ? x : { ...x, is_corresponding: j === 0 })))}>Remove</Button>}
                  </div>
                  <div className="grid w-full items-start gap-4 sm:grid-cols-2">
                    <Field label="Full name" error={errors[`a${i}name`]}><Input value={a.full_name} onChange={(ev) => upd({ full_name: ev.target.value })} autoComplete="name" /></Field>
                    <Field label="Email (optional)" error={errors[`a${i}email`]} hint="Each author gets their own certificate with their name on it when the work is published. Every author with an email address receives one e-mail with all the authors' certificates attached."><Input type="email" value={a.email} onChange={(ev) => upd({ email: ev.target.value })} autoComplete="off" /></Field>
                  </div>
                  <Check checked={!!a.is_supervisor} onChange={(v) => upd({ is_supervisor: v })}>Scientific supervisor / teacher (gets a Scientific Supervisor certificate instead of the author certificate)</Check>
                  <details className="group/more rounded-2xl bg-wash text-[15px] open:pb-4" open={hasMore ? true : undefined}>
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                      <span>More details (optional): affiliation, ORCID iD, contributions</span>
                      <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open/more:rotate-180" />
                    </summary>
                    <div className="mt-1 space-y-4 px-4">
                      <div className="grid w-full items-start gap-4 sm:grid-cols-2">
                        <Field label="Affiliation (optional)"><Input value={a.affiliation} onChange={(ev) => upd({ affiliation: ev.target.value })} /></Field>
                        <Field label="ORCID iD (optional)" error={errors[`a${i}orcid`]} hint="Shown as unverified unless the author links their iD by ORCID sign-in from their Scholarly profile."><Input placeholder="0000-0000-0000-0000" value={a.orcid} onChange={(ev) => upd({ orcid: ev.target.value })} /></Field>
                      </div>
                      <div className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
                        {CREDIT_ROLES.map(([code, label]) => <Check plain key={code} checked={a.roles.includes(code)} onChange={(v) => upd({ roles: v ? [...a.roles, code] : a.roles.filter((c) => c !== code) })}>{label}</Check>)}
                      </div>
                    </div>
                  </details>
                  <Field label="Description (optional)" hint="A short line about this person, shown on the article and in its PDF."><Textarea rows={3} maxLength={600} value={a.description ?? ""} onChange={(ev) => upd({ description: ev.target.value })} /></Field>
                  <Check checked={a.is_corresponding} onChange={(v) => setAuthors(authors.map((x, j) => ({ ...x, is_corresponding: j === i ? v : false })))}>Corresponding author</Check>
                </section>
                );
              })}
              {authors.length < 30 && <Button type="button" variant="outline" className="w-full rounded-full border-dashed text-sm sm:w-auto sm:px-6" onClick={() => setAuthors([...authors, blankAuthor()])}><Plus aria-hidden="true" className="size-4" />Add another author</Button>}
              <p className="text-sm text-muted-foreground">Every author you add gets their own certificate with their name on it. Each email address receives all the certificates for this article, so give every author a different email.</p>
              <p className="text-sm text-muted-foreground">AI tools cannot be listed as authors: they cannot take responsibility for the work.</p>
            </>)}

            {view === "rights" && (
              <section className="space-y-3">
                <Check checked={r.is_author} onChange={(v) => setR({ ...r, is_author: v })}>I am an author of this work.</Check>
                <Check checked={r.coauthor_permission} onChange={(v) => setR({ ...r, coauthor_permission: v })}>All co-authors have agreed to this submission.</Check>
                {errors["rights1"] && <p role="alert" className="px-1 text-sm font-medium text-destructive">{errors["rights1"]}</p>}
                <Check checked={r.has_upload_rights} onChange={(v) => setR({ ...r, has_upload_rights: v })}>I have the right to upload and distribute this work under the chosen licence.</Check>
                {errors["rights2"] && <p role="alert" className="px-1 text-sm font-medium text-destructive">{errors["rights2"]}</p>}
                <Check checked={r.third_party_content} onChange={(v) => setR({ ...r, third_party_content: v })}>The work contains third-party material (figures, tables, long quotations).</Check>
                {r.third_party_content && <div className="ml-4 border-l-2 border-primary/30 pl-4"><Check checked={r.third_party_permission} onChange={(v) => setR({ ...r, third_party_permission: v })}>I hold permission to reuse that material.</Check></div>}
                <Check checked={r.previously_published} onChange={(v) => { setR({ ...r, previously_published: v, manuscript_version_type: v ? "PREPRINT" : "ORIGINAL_SUBMISSION", previous_doi: v ? r.previous_doi : "" }); if (!v) setPrevRef(""); setErrors((x) => { const { pub: _p, ...rest } = x; return rest; }); }}>This work has been published or posted elsewhere.</Check>
                {r.previously_published && (
                  <div className="ml-4 grid gap-4 border-l-2 border-primary/30 pl-4 sm:grid-cols-2">
                    <Field label="Version"><Sel value={r.manuscript_version_type} onChange={(ev) => setR({ ...r, manuscript_version_type: ev.target.value })}><option value="PREPRINT">Preprint</option><option value="ACCEPTED_MANUSCRIPT">Accepted manuscript</option><option value="PUBLISHER_VERSION">Publisher’s version</option></Sel></Field>
                    <Field label="Earlier DOI"><Input value={r.previous_doi} onChange={(ev) => setR({ ...r, previous_doi: ev.target.value })} placeholder="10.xxxx/…" /></Field><Field label="Where it was published or accepted" hint="Needed for previously published work and accepted manuscripts."><Input value={prevRef} onChange={(ev) => setPrevRef(ev.target.value)} /></Field>
                  </div>)}
                {r.previously_published ? pubIssues.map((msg) => <p key={msg} role="alert" className="ml-4 text-[15px] font-medium text-destructive">{msg}</p>) : null}
                {errors["pub"] && !(r.previously_published && pubIssues.length > 0) && <p role="alert" className="ml-4 text-[15px] font-medium text-destructive">{errors["pub"]}</p>}
              </section>
            )}

            {view === "ai" && (<>
              <section className="space-y-3"><h3 className="font-serif text-[1.25rem] font-semibold">Use of AI in preparing this work</h3>
                <p className="text-sm text-muted-foreground">Disclosure carries no penalty. Spelling and grammar checkers need not be listed. Authors remain responsible for everything in the manuscript, and an AI system cannot be an author.</p>
                <Check checked={ai.none} onChange={(v) => setAi({ none: v, items: v ? [] : ai.items })}>No generative AI was used to search literature, write, translate, analyse data, write code, or create images or figures for this work.</Check>
                {!ai.none && (<div className="space-y-4">
                  {errors["ai"] && <p role="alert" className="text-sm font-medium text-destructive">{errors["ai"]}</p>}
                  {errors["ai2"] && <p role="alert" className="text-sm font-medium text-destructive">{errors["ai2"]}</p>}
                  {ai.items.map((t, i) => {
                    const set = (patch: Partial<AiItem>) => setAi({ ...ai, items: ai.items.map((x, j) => j === i ? { ...x, ...patch } : x) });
                    return (
                      <fieldset key={i} className="space-y-4 rounded-3xl border border-border bg-card p-4 sm:p-5">
                        <legend className="sr-only">AI tool {i + 1}</legend>
                        <div className="flex items-center justify-between gap-3"><p aria-hidden="true" className="font-serif text-[1.125rem] font-semibold">AI tool {i + 1}</p><Button type="button" variant="ghost" size="sm" onClick={() => setAi({ ...ai, items: ai.items.filter((_, j) => j !== i) })}>Remove this tool</Button></div>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Kind of use"><Sel value={t.category} onChange={(ev) => set({ category: ev.target.value as AiUseCategory })}>{AI_USE_CATEGORIES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</Sel></Field>
                          <Field label="Tool name"><Input value={t.tool_name} onChange={(ev) => set({ tool_name: ev.target.value })} maxLength={120} /></Field>
                          <Field label="Version, if known"><Input value={t.tool_version} onChange={(ev) => set({ tool_version: ev.target.value })} maxLength={60} /></Field>
                          <Field label="Purpose"><Input value={t.purpose} onChange={(ev) => set({ purpose: ev.target.value })} maxLength={500} placeholder="e.g. Language editing" /></Field>
                        </div>
                        <Field label="Extent of use"><Input value={t.extent} onChange={(ev) => set({ extent: ev.target.value })} maxLength={500} placeholder="e.g. Introduction and Discussion only" /></Field>
                        <Field label="Human verification statement"><Textarea rows={2} className="resize-y" value={t.human_verification} onChange={(ev) => set({ human_verification: ev.target.value })} maxLength={1000} placeholder="e.g. The authors reviewed, edited and approved all output." /></Field>
                      </fieldset>
                    );
                  })}
                  {ai.items.length < 12 && <Button type="button" variant="outline" className="w-full rounded-full border-dashed text-sm sm:w-auto sm:px-6" onClick={() => setAi({ ...ai, items: [...ai.items, blankAi()] })}><Plus aria-hidden="true" className="size-4" />Add an AI tool</Button>}
                </div>)}
              </section>
              <section className="space-y-3 border-t border-border pt-7"><h3 className="font-serif text-[1.25rem] font-semibold">Automated screening</h3>
                <Check checked={r.ai_processing_consent} onChange={(v) => setR({ ...r, ai_processing_consent: v })}>I consent to the manuscript text being sent to an external AI service for screening. It produces findings only. It is not peer review, and a human editor makes every decision. The service handles it under its own terms (see the privacy policy).</Check>
                {errors["consent"] && <p role="alert" className="px-1 text-sm font-medium text-destructive">{errors["consent"]}</p>}
              </section>
            </>)}

            {view === "review" && (<>
              <p className="max-w-prose text-base text-muted-foreground">Look the record over before you upload. You pay the submission fee on the next page.</p>
              <article aria-label="Your answers" className="overflow-hidden rounded-3xl border border-border bg-card">
                <dl className="divide-y divide-border px-5 sm:px-8">
                  {reviewRows.map(([k, v, to]) => (
                    <div key={k} className="grid gap-1 py-4 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-baseline sm:gap-6">
                      <dt className="text-[15px] text-muted-foreground">{k}</dt>
                      <dd className={cn("min-w-0 break-words", k === "Title" && "font-serif text-[1.25rem] font-semibold leading-snug", k === "Abstract" && "line-clamp-4")}>{v || "—"}</dd>
                      <dd className="sm:justify-self-end"><Button type="button" variant="ghost" size="sm" disabled={busy} aria-label={`Change ${k}`} onClick={() => go(to)}>Change</Button></dd>
                    </div>
                  ))}
                </dl>
              </article>
              {busy && file && (
                <SubmitProgress saving={saving} rows={[
                  { key: "file", label: "Manuscript", name: file.name, size: file.size, pct: file.size > 1024 * 1024 ? upPct.file : 1, error: upErr.file },
                  ...(anonFile ? [{ key: "anon", label: "Anonymized copy", name: anonFile.name, size: anonFile.size, pct: anonFile.size > 1024 * 1024 ? upPct.anon : 1, error: upErr.anon }] : []),
                ]} />
              )}
            </>)}

            {view !== "hub" && (
              <div className="sticky bottom-0 z-10 -mx-5 flex items-center gap-3 border-t border-border bg-background/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur supports-[backdrop-filter]:bg-background/85 lg:mx-0 lg:px-0">
                {view === "review"
                  ? <>
                      <Button type="button" variant="outline" size="lg" className="shrink-0 rounded-full px-6" disabled={busy} onClick={() => go("hub")}>Back</Button>
                      <Button type="button" size="lg" className="flex-1 rounded-full text-base" onClick={submit} disabled={busy}>{busy ? (saving ? "Saving…" : `Uploading ${Math.round(((file ? file.size * (file.size > 1048576 ? upPct.file : 1) : 0) + (anonFile ? anonFile.size * (anonFile.size > 1048576 ? upPct.anon : 1) : 0)) / ((file?.size ?? 0) + (anonFile?.size ?? 0) || 1) * 100)}%`) : <>Upload and continue to payment <ArrowRight /></>}</Button>
                    </>
                  : <Button type="button" size="lg" className="flex-1 rounded-full text-base" onClick={save}>Save and continue <ArrowRight /></Button>}
              </div>
            )}
          </div>
        </main>
      </div>

      {view === "hub" && (
        <div className="sticky bottom-0 z-10 -mx-5 border-t border-border bg-background/95 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur supports-[backdrop-filter]:bg-background/85 lg:hidden">
          <Button type="button" size="lg" className="w-full rounded-full text-base" onClick={ctaGo}>{ctaLabel} <ArrowRight /></Button>
        </div>
      )}
    </div>
  );
}

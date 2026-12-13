import { useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { downloadStampedArticle } from "@/lib/app.functions";
import { saveFileFromUrl } from "@/lib/certificate-download";
import { Button } from "@/components/ui/button";

/** The plain "Download PDF" button: always the Scholarly version (front page + ID stamp), named Scholarly-<id>-v<version>.pdf. */
export function StampedPdfButton({ publicId, className, variant = "default", size = "default" }: { publicId: string; className?: string; variant?: "default" | "outline"; size?: "default" | "sm" }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try { const r = await downloadStampedArticle({ data: { publicId } }); await saveFileFromUrl(r.url, r.filename); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not prepare the download"); }
    finally { setBusy(false); }
  }
  return <Button type="button" onClick={go} loading={busy} variant={variant} size={size} className={className}><Download aria-hidden="true" />{busy ? "Preparing…" : "Download PDF"}</Button>;
}

/** Open to everyone: the article as a PDF with the single Scholarly front page in front and the ID stamped up the margin of every page. */
export function StampedDownload({ publicId, className, compact = false }: { publicId: string; className?: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      const r = await downloadStampedArticle({ data: { publicId } });
      await saveFileFromUrl(r.url, r.filename);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not prepare the download"); }
    finally { setBusy(false); }
  }
  return (
    <div className={className}>
      <Button onClick={go} disabled={busy} variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal text-left"><Download className="mr-2 size-4 shrink-0" aria-hidden />{busy ? "Preparing…" : compact ? "Download this article (PDF)" : "Download with Scholarly page (PDF)"}</Button>
      {!compact && <p className="mt-2 max-w-[60ch] text-sm text-muted-foreground">The full article with one Scholarly front page listing its Scholarly ID, DOI, version, file hash and certificate numbers beside the title and authors, and the ID stamped up the margin of every page.</p>}
    </div>
  );
}

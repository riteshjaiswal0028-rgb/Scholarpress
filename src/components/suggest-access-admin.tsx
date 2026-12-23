import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { adminSetSuggestAccess, getSuggestAccess } from "@/lib/suggest-access.functions";

/** Administrators only (the server refuses anyone else): lets every author use "fill title, abstract, keywords and references from the file". Founders and administrators always have it. */
export function SuggestAccessAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["suggest-access"], queryFn: () => getSuggestAccess(), staleTime: 5_000 });
  const [busy, setBusy] = useState(false);
  const on = q.data?.users === true;
  async function set(enabled: boolean) {
    setBusy(true);
    try { const r = await adminSetSuggestAccess({ data: { enabled } }); qc.setQueryData(["suggest-access"], r); toast.success(enabled ? "Authors can now fill their paper details from the file." : "Only founders and administrators can use it now."); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not change this setting"); }
    finally { setBusy(false); }
  }
  if (q.isLoading) return null;
  return (
    <section aria-label="AI fill from file" className="rounded-lg border border-border bg-background px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 font-semibold">AI: fill title, abstract, keywords and references from the file</p>
          <p className="m-0 text-sm text-muted-foreground">{on ? "On for all authors. Each use sends the manuscript text to the external AI service and costs a model call." : "Off for authors. Founders and administrators can always use it. Turn it on to let every author use it too."}</p>
        </div>
        <Button type="button" size="sm" variant={on ? "outline" : "default"} disabled={busy} onClick={() => void set(!on)}>{on ? "Turn off for authors" : "Allow authors"}</Button>
      </div>
    </section>
  );
}

import qrcode from "qrcode-generator";
import { doiHref, isSandboxDoi } from "@/lib/domain/zenodo";

/** The confirmed DOI as a clickable https://doi.org/<DOI> link with a QR code that resolves to the same address.
 *  Rendered only when a DOI is passed; callers pass the DOI only after Zenodo confirmed it. A Sandbox DOI is labelled as a test DOI. */
export function DoiLink({ doi, qr = true, agency, pending = false, earlierDoi = null }: { doi: string; qr?: boolean; agency?: "crossref" | "zenodo" | null; pending?: boolean; earlierDoi?: string | null }) {
  const href = doiHref(doi);
  const sandbox = isSandboxDoi(doi);
  const isCrossref = agency ? agency === "crossref" : !/^10\.5281\//.test(doi);
  let modules: boolean[][] = [];
  if (qr) { const q = qrcode(0, "M"); q.addData(href); q.make(); const n = q.getModuleCount(); modules = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => q.isDark(r, c))); }
  const n = modules.length;
  return (
    <span className="flex flex-wrap items-start gap-3">
      <span className="min-w-0">
        <a className="link break-words" href={href} rel="noopener">{href}</a>
        {sandbox
          ? <span className="mt-1 block text-sm text-muted-foreground">Test DOI: it does not resolve at doi.org.</span>
          : <span className="mt-1 block text-sm text-muted-foreground">{isCrossref ? (pending ? "Registration with Crossref is being completed." : "Registered with Crossref.") : "Registered DOI."}</span>}
        {earlierDoi && <span className="mt-1 block break-words text-sm text-muted-foreground">Also archived on Zenodo: <a className="link" href={doiHref(earlierDoi)} rel="noopener">{doiHref(earlierDoi)}</a></span>}
      </span>
      {qr && n > 0 && (
        <svg role="img" aria-label={`QR code for ${href}`} viewBox={`-2 -2 ${n + 4} ${n + 4}`} width={88} height={88} shapeRendering="crispEdges" className="shrink-0 bg-white">
          {modules.flatMap((row, r) => row.map((on, c) => (on ? <rect key={`${r}-${c}`} x={c} y={r} width={1} height={1} fill="#000" /> : null)))}
        </svg>
      )}
    </span>
  );
}

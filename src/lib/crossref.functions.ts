import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Crossref DOI administration. Every handler re-checks the caller's role on the server (crossref.server.ts); the UI only hides controls.
const origin = () => { try { return new URL(getRequest().url).origin; } catch { return process.env["PUBLIC_SITE_URL"] ?? ""; } };
const cr = () => import("@/lib/server/crossref.server");
const paperInput = (d: unknown) => z.object({ paperId: z.string().uuid() }).parse(d);

export const crossrefOverview = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await cr()).crossrefOverview(context.userId));

export const crossrefQueueBackfill = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await cr()).queueBackfill(context.userId));

export const crossrefSendDue = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await cr()).runSweepNow(context.userId, origin()));

export const crossrefRetry = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(paperInput)
  .handler(async ({ data, context }) => (await cr()).retryDeposit(context.userId, data.paperId));

export const crossrefPreview = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).inputValidator(paperInput)
  .handler(async ({ data, context }) => (await cr()).previewXml(context.userId, data.paperId, origin()));

export const crossrefTestCredentials = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => (await cr()).testCredentials(context.userId));

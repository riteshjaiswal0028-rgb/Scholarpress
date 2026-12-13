import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Admin article self-test. Every handler re-checks SYSTEM_ADMIN and ADMIN_TEST_TOOLS on the server; the screen only hides the controls.
const origin = () => { try { return new URL(getRequest().url).origin; } catch { return process.env["PUBLIC_SITE_URL"] ?? ""; } };
const st = () => import("@/lib/server/article-selftest.server");
async function guard(userId: string) {
  const { requirePermission } = await import("@/lib/server/core.server");
  await requirePermission(userId, "SYSTEM_ADMIN");
  if (!(await import("@/lib/server/payments.server")).adminTestToolsEnabled()) throw new Error("Test tools are switched off");
}

const uuid = z.string().uuid();
const ctxSchema = z.object({
  runId: z.string().regex(/^[a-z0-9-]{8,60}$/),
  ownerId: uuid.optional(), ownerEmail: z.string().max(200).optional(), reviewerIds: z.array(uuid).max(5).optional(),
  paperId: uuid.optional(), publicId: z.string().max(40).optional(), scholarpressId: z.string().max(40).optional(),
  assignmentIds: z.array(uuid).max(5).optional(), orderId: z.string().max(80).optional(),
});
const stepIds = ["preflight", "rules", "manuscript", "author", "submit", "replay", "paywall", "payment", "screening", "authority", "review", "decision", "publish", "certificates", "public", "records", "cleanup"] as const;
const optionsSchema = z.object({ reviewPath: z.enum(["peer_review", "fast_track"]), keep: z.boolean() });

/** Runs ONE step of the self-test and returns what it checked. The screen calls this once per step (and again while a step asks to retry). */
export const selfTestStep = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ step: z.enum(stepIds), ctx: ctxSchema, options: optionsSchema, attempt: z.number().int().min(0).max(40) }).parse(d))
  .handler(async ({ data, context }) => {
    await guard(context.userId);
    const r = await (await st()).runStep(data.step, data.ctx, { actorId: context.userId, origin: origin(), options: data.options, attempt: data.attempt });
    return JSON.parse(JSON.stringify(r)) as typeof r; // plain data only (drops undefined)
  });

/** Stores the finished run in the audit log so the screen can show history. */
export const selfTestFinish = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    runId: z.string().max(60), verdict: z.enum(["ALL_CLEAR", "WARNINGS", "ISSUES_FOUND"]), reviewPath: z.string().max(20),
    counts: z.record(z.string(), z.number()),
    steps: z.array(z.object({ id: z.string().max(30), status: z.string().max(20), ms: z.number(), summary: z.string().max(300) })).max(30),
    findings: z.array(z.object({ step: z.string().max(80), level: z.string().max(10), name: z.string().max(200) })).max(80),
  }).parse(d))
  .handler(async ({ data, context }) => { await guard(context.userId); await (await st()).recordRun(context.userId, data); return { ok: true as const }; });

export const selfTestHistory = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .handler(async ({ context }) => { await guard(context.userId); return (await st()).listRuns(); });

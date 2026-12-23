// Regression tests for the v132 audit: captured payments are never lost, and only real, public articles reach Crossref production.
import { beforeEach, describe, expect, it, vi } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
const T: Record<string, Row[]> = {};
const audits: Row[] = [], moves: string[] = [], published: string[] = [], notes: Row[] = [];

class Q implements PromiseLike<Row> {
  private f: Array<(r: Row) => boolean> = []; private op = "select"; private payload: Row = null; private lim = Infinity;
  constructor(private t: string) {}
  select() { return this; } order() { return this; } or() { return this; }
  limit(n: number) { this.lim = n; return this; }
  eq(c: string, v: unknown) { this.f.push((r) => r[c] === v); return this; }
  neq(c: string, v: unknown) { this.f.push((r) => r[c] !== v); return this; }
  gte(c: string, v: string) { this.f.push((r) => r[c] >= v); return this; }
  in(c: string, v: unknown[]) { this.f.push((r) => v.includes(r[c])); return this; }
  is(c: string, v: unknown) { this.f.push((r) => (r[c] ?? null) === v); return this; }
  not(c: string) { this.f.push((r) => (r[c] ?? null) !== null); return this; }
  insert(p: Row) { this.op = "insert"; this.payload = p; return this; }
  update(p: Row) { this.op = "update"; this.payload = p; return this; }
  maybeSingle() { return this.run(true); } single() { return this.run(true); }
  then<A, B = never>(ok?: ((v: Row) => A | PromiseLike<A>) | null, no?: ((e: unknown) => B | PromiseLike<B>) | null) { return this.run(false).then(ok, no); }
  private async run(one: boolean) {
    const rows = (T[this.t] ??= []);
    if (this.op === "insert") { const p = { id: `${this.t}-${rows.length + 1}`, attempt_count: 0, check_count: 0, ...this.payload }; rows.push(p); return { data: { ...p }, error: null }; }
    const hit = rows.filter((r) => this.f.every((fn) => fn(r))).slice(0, this.lim);
    if (this.op === "update") hit.forEach((r) => Object.assign(r, this.payload));
    return { data: one ? (hit[0] ? { ...hit[0] } : null) : hit.map((r) => ({ ...r })), error: null, count: hit.length };
  }
}
vi.mock("./core.server", () => {
  const client = {
    from: (t: string) => new Q(t),
    rpc: async (_n: string, a: Row) => {
      const due = (T["crossref_deposits"] ?? []).filter((r) => ["pending", "submitted"].includes(r.status) && (!a._paper_id || r.paper_id === a._paper_id) && !(r.next_check_at && r.next_check_at > new Date().toISOString() && !a._paper_id));
      return { data: a._paper_id ? (due[0] ? { ...due[0] } : null) : due.map((r) => ({ ...r })), error: null };
    },
  };
  return {
    db: client, dbx: client, ADMINS: [], STAFF: [], log: () => {}, requireRole: async () => [],
    audit: async (e: Row) => { audits.push(e); }, notify: async (...a: Row[]) => { notes.push(a); },
    certificateSiteUrl: () => "https://scholarly-publications.com",
    getStatus: async (id: string) => T["papers"]!.find((p) => p.id === id).status,
    transition: async (id: string, to: string) => { T["papers"]!.find((p) => p.id === id).status = to; moves.push(to); },
  };
});
vi.mock("./pipeline.server", () => ({ autoPublish: async (id: string) => { published.push(id); }, runScreening: async () => { moves.push("SCREENING"); } }));

import { confirmRazorpayCheckout, reconcileRazorpayPending } from "./payments.server";
import { assignAtPublication, markForRedeposit, publicDoiFor, sweepCrossref } from "./crossref.server";
import { hmacSha256Hex } from "@/lib/domain/razorpay";

const now = () => new Date().toISOString();
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
beforeEach(() => {
  for (const k of Object.keys(T)) delete T[k];
  audits.length = moves.length = published.length = notes.length = 0;
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe("a captured Razorpay payment is always recorded", () => {
  const setup = (status: string, paperStatus: string) => {
    vi.stubEnv("RAZORPAY_KEY_ID", "k"); vi.stubEnv("RAZORPAY_KEY_SECRET", "s");
    T["papers"] = [{ id: "p1", public_id: "RP-1", title: "T", status: paperStatus }];
    T["payments"] = [{ id: "pay1", order_id: "O1", provider: "razorpay", provider_order_id: "order_1", status, user_id: "u1", paper_id: "p1", amount_minor: 60000, currency: "INR", method: "RAZORPAY", idempotency_key: "x", created_at: now() }];
    T["user_roles"] = [{ user_id: "adm", role: "admin" }];
    const paid = { id: "rzp_2", order_id: "order_1", amount: 60000, currency: "INR", status: "captured", method: "upi" };
    vi.stubGlobal("fetch", async (u: string) => json(u.includes("/orders/") ? { items: [{ ...paid, id: "rzp_1", status: "failed" }, paid] } : paid));
  };
  it("a retry that succeeds after a failed attempt in the same order starts screening", async () => {
    setup("FAILED", "SUBMITTED");
    await confirmRazorpayCheckout("u1", { orderId: "order_1", paymentId: "rzp_2", signature: await hmacSha256Hex("s", "order_1|rzp_2") }, "https://s");
    expect(T["payments"]![0].status).toBe("PAID"); expect(moves).toContain("SCREENING");
  });
  it("the sweep finds a success behind a failed order and moves an accepted paper to production", async () => {
    setup("FAILED", "ACCEPTED");
    expect((await reconcileRazorpayPending("https://s")).settled).toBe(1);
    expect(T["papers"]![0].status).toBe("PUBLICATION_PENDING"); expect(published).toEqual(["p1"]);
  });
  it("a cancelled order that was paid after all is recorded, and a second payment is reported to staff", async () => {
    setup("CANCELLED", "SUBMITTED");
    T["payments"]!.push({ ...T["payments"]![0], id: "pay2", provider_order_id: "order_2", status: "PAID" });
    await reconcileRazorpayPending("https://s");
    expect(T["payments"]![0].status).toBe("PAID"); expect(audits.map((a) => a.action)).toContain("payment_duplicate"); expect(notes.some((n) => n[2] === "A paper was paid twice")).toBe(true);
  });
});

describe("crossref deposits", () => {
  const env = (e: string) => { for (const [k, v] of Object.entries({ CROSSREF_ENVIRONMENT: e, CROSSREF_USERNAME: "r", CROSSREF_PASSWORD: "p", CROSSREF_DOI_PREFIX: "10.84199", CROSSREF_DEPOSITOR_EMAIL: "a@b.co" })) vi.stubEnv(k, v); };
  const paper = (o: Row = {}) => ({ id: "p1", scholarpress_id: "VLN-2026-000001", title: "Title", abstract: "A", status: "PUBLISHED", doi_eligible: true, is_test: false, restricted: false, deleted_at: null, published_at: "2026-12-01T00:00:00Z", license: "CC-BY", language: "en", doi: null, ...o });
  let sent: string[]; let onDeposit: () => Promise<void>;
  beforeEach(() => {
    sent = []; onDeposit = async () => {};
    T["paper_authors"] = [{ paper_id: "p1", full_name: "Ada Lovelace", user_id: null, orcid: null }];
    vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
      if (u.includes("/servlet/deposit")) { sent.push(await ((i!.body as FormData).get("fname") as Blob).text()); await onDeposit(); return new Response("<h2>SUCCESS</h2>"); }
      if (u.includes("submissionDownload")) return new Response('<doi_batch_diagnostic status="completed"><record_diagnostic status="Success"><doi>x</doi><msg>ok</msg></record_diagnostic></doi_batch_diagnostic>');
      return new Response("{}", { status: 404 });
    });
  });
  const due = () => { for (const r of T["crossref_deposits"]!) r.next_check_at = null; };

  it("never registers test, restricted or removed articles", async () => {
    env("production");
    T["papers"] = [paper({ is_test: true })];
    expect(await assignAtPublication("p1", { showNow: true })).toBeNull();
    for (const bad of [{ is_test: true }, { restricted: true }, { deleted_at: now() }]) {
      T["papers"] = [paper(bad)]; T["crossref_deposits"] = [{ id: "c", paper_id: "p1", doi: "d", environment: "production", status: "pending", attempt_count: 0 }];
      await sweepCrossref("https://s");
    }
    expect(sent).toHaveLength(0);
  });
  it("sends the DOI again when the record was corrected while the first deposit was on its way", async () => {
    env("production"); T["papers"] = [paper()];
    expect(await assignAtPublication("p1", { showNow: true })).toBe("10.84199/scholarly.2026.000001");
    onDeposit = async () => { onDeposit = async () => {}; T["papers"]![0].title = "Corrected"; await markForRedeposit("p1", "title corrected"); };
    await sweepCrossref("https://s"); due(); await sweepCrossref("https://s");
    expect(T["crossref_deposits"]![0]).toMatchObject({ status: "pending" }); expect(T["crossref_deposits"]![0].registered_at).toBeTruthy();
    expect(await publicDoiFor("p1", null, null)).toMatchObject({ pending: false, agency: "crossref" });
    due(); await sweepCrossref("https://s"); due(); await sweepCrossref("https://s");
    expect(sent).toHaveLength(2); expect(sent[1]).toContain("Corrected"); expect(T["crossref_deposits"]![0].status).toBe("registered");
  });
  it("starts a test registration again in production, and leaves production rows alone in test mode", async () => {
    T["papers"] = [paper()];
    T["crossref_deposits"] = [{ id: "c", paper_id: "p1", doi: "10.84199/scholarly.2026.000001", environment: "test", status: "registered", registered_at: now(), attempt_count: 1 }];
    env("production"); await sweepCrossref("https://s");
    expect(sent).toHaveLength(1); expect(T["crossref_deposits"]![0]).toMatchObject({ environment: "production", status: "submitted", registered_at: null });
    due(); env("test"); await sweepCrossref("https://s");
    expect(T["crossref_deposits"]![0]).toMatchObject({ status: "submitted", last_error_code: "OTHER_ENVIRONMENT" });
  });
  it("marks a retracted article in the registered title", async () => {
    env("production"); T["papers"] = [paper({ status: "RETRACTED" })]; T["corrections"] = [{ paper_id: "p1", kind: "RETRACTION" }];
    T["crossref_deposits"] = [{ id: "c", paper_id: "p1", doi: "10.84199/scholarly.2026.000001", environment: "production", status: "pending", attempt_count: 0 }];
    await sweepCrossref("https://s"); expect(sent[0]).toContain("<title>RETRACTED: Title</title>");
  });
});

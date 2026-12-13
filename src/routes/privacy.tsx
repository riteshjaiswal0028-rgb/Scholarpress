import { createFileRoute } from "@tanstack/react-router";
import { PageTitle } from "@/lib/ui";
import { policyBySlug } from "@/lib/domain/policies";
import { PRIVACY_URL } from "@/lib/legal";

const policy = policyBySlug("privacy")!;

/** Privacy policy at its own short address (/privacy), the one given to app stores and sign-in screens. Same text as /policies/privacy. */
export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [{ title: "Privacy policy | Scholarly" }, { property: "og:title", content: "Privacy policy | Scholarly" }, { property: "og:description", content: policy.summary }, { name: "description", content: policy.summary }],
    links: [{ rel: "canonical", href: PRIVACY_URL }],
  }),
  component: () => (
    <div className="mx-auto max-w-3xl px-5 pt-10">
      <PageTitle eyebrow="Legal" title={policy.title} subtitle={policy.summary} />
      <div className="space-y-4">{policy.body.map((t, i) => <p key={i} className="prose-article">{t}</p>)}</div>
      <p className="mt-10 border-t border-border pt-4 text-sm text-muted-foreground">Also read the <a className="link" href="/terms">Terms of use</a>.</p>
    </div>
  ),
});

import { createFileRoute } from "@tanstack/react-router";
import { PageTitle } from "@/lib/ui";
import { policyBySlug } from "@/lib/domain/policies";
import { TERMS_URL } from "@/lib/legal";

const policy = policyBySlug("terms")!;

/** Terms of use at its own short address (/terms), the one given to app stores and sign-in screens. Same text as /policies/terms. */
export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [{ title: "Terms of use | Scholarly" }, { property: "og:title", content: "Terms of use | Scholarly" }, { property: "og:description", content: policy.summary }, { name: "description", content: policy.summary }],
    links: [{ rel: "canonical", href: TERMS_URL }],
  }),
  component: () => (
    <div className="mx-auto max-w-3xl px-5 pt-10">
      <PageTitle eyebrow="Legal" title={policy.title} subtitle={policy.summary} />
      <div className="space-y-4">{policy.body.map((t, i) => <p key={i} className="prose-article">{t}</p>)}</div>
      <p className="mt-10 border-t border-border pt-4 text-sm text-muted-foreground">Also read the <a className="link" href="/privacy">Privacy policy</a>.</p>
    </div>
  ),
});

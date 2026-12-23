import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { db, certificateSiteUrl } = await import("@/lib/server/core.server");
        const { buildSitemap } = await import("@/lib/domain/metadata");
        const origin = certificateSiteUrl(new URL(request.url).origin);
        const { data } = await db.from("papers").select("scholarpress_id, updated_at").in("status", ["PUBLISHED", "CORRECTED", "RETRACTED"]).eq("restricted", false).eq("is_test", false).is("deleted_at", null).order("published_at", { ascending: false }).limit(5000);
        return new Response(buildSitemap(origin, data ?? []), { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
      },
    },
  },
});

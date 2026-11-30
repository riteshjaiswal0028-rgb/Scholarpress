import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const sa = () => import("@/lib/server/suggest-access.server");

/** Any signed-in person may read it (the submit form needs it to show or hide the box); only administrators may change it. */
export const getSuggestAccess = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .handler(async () => ({ users: await (await sa()).getSuggestForUsers().catch(() => false) }));

export const adminSetSuggestAccess = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => ({ users: await (await sa()).setSuggestForUsers(context.userId, data.enabled) }));

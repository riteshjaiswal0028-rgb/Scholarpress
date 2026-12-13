import { db, audit, requireRole, ADMINS } from "./core.server";

// Whether every signed-in author may use the AI "fill from file" helper (founders and administrators always may). Read on each form load, so it is cached briefly.
let cache: { at: number; value: boolean } | null = null;
const TTL = 5_000;

export async function getSuggestForUsers(): Promise<boolean> {
  if (cache && Date.now() - cache.at < TTL) return cache.value;
  const { data } = await db.from("editorial_settings").select("metadata_suggest_users").eq("id", true).maybeSingle();
  // If the column is not there yet (migration 0056 not applied) the helper stays admin and founder only.
  const value = (data as { metadata_suggest_users?: boolean | null } | null)?.metadata_suggest_users === true;
  cache = { at: Date.now(), value };
  return value;
}

export async function setSuggestForUsers(uid: string, enabled: boolean): Promise<boolean> {
  await requireRole(uid, ADMINS);
  const { error } = await db.from("editorial_settings").update({ metadata_suggest_users: enabled, updated_by: uid, updated_at: new Date().toISOString() } as never).eq("id", true);
  if (error) throw new Error("Could not change this setting. Apply migration 0056 first, then try again.");
  cache = null;
  await audit({ actor_id: uid, action: enabled ? "metadata_suggest_users_on" : "metadata_suggest_users_off", resource_type: "settings", resource_id: "metadata_suggest_users", new_value: { enabled } });
  return enabled;
}

-- 0066: fixes from the v132 audit. Safe to run on a live database: no row is changed. Needs 0065 first.

-- 1. A DOI registered on Crossref's TEST system is not real. Let a test row start again as a production deposit (0065 blocked that, so an article
--    tried out in test mode could never get its real DOI). A production row stays permanent in every respect.
create or replace function public.crossref_deposits_immutable() returns trigger language plpgsql set search_path = public as $$
begin
  if new.paper_id is distinct from old.paper_id then
    raise exception 'A Crossref DOI cannot be changed or moved to another paper';
  end if;
  if old.environment = 'test' and new.environment = 'production' then
    if new.registered_at is not null or new.status <> 'pending' then
      raise exception 'A test deposit must start again as a new production deposit';
    end if;
  else
    if new.doi is distinct from old.doi then raise exception 'A Crossref DOI cannot be changed or moved to another paper'; end if;
    if new.environment is distinct from old.environment then raise exception 'A % DOI cannot be moved to %', old.environment, new.environment; end if;
    if old.registered_at is not null and new.registered_at is null then raise exception 'The first registration time of a DOI is kept'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- 2. Supabase grants every new table to the browser roles by default. RLS already refused the rows, but the privileges themselves should not be there.
revoke all on public.crossref_deposits from public, anon, authenticated;
grant select on public.crossref_deposits to authenticated; -- rows still limited by the "crossref deposit access" policy
revoke all on public.user_access_blocks from public, anon, authenticated;
revoke all on public.editorial_board_members from public, anon, authenticated;
-- Root cause: tables created from now on start without write access for the browser roles.
alter default privileges in schema public revoke insert, update, delete, truncate, references, trigger on tables from anon, authenticated;

-- 3. Supabase security advisor: a trigger function needs no direct callers, and functions should not depend on the caller's search_path.
revoke execute on function public.guard_ethics_before_publication() from public, anon, authenticated;
alter function public.sha256_text(text) set search_path = public;
alter function public.ethics_transition_allowed(text, text) set search_path = public;
alter function public.versions_immutable() set search_path = public;
alter function public.enforce_max_two_admins() set search_path = public;
alter function public.doi_records_zenodo_immutable() set search_path = public;

-- 4. Lookups used at checkout that had no index.
create index if not exists payments_promo_code_id_idx on public.payments (promo_code_id) where promo_code_id is not null;
create index if not exists referral_discount_uses_paper_id_idx on public.referral_discount_uses (paper_id);
create index if not exists referral_discount_uses_link_id_idx on public.referral_discount_uses (link_id);

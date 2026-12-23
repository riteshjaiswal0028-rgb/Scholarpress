-- 0065: Crossref DOI registration for Scholarly (Crossref member "paperly", prefix in CROSSREF_DOI_PREFIX; DOIs 10.84199/scholarly.YYYY.NNNNNN).
-- One row per paper. The Crossref DOI of a paper never changes once assigned; re-deposits (e.g. after a correction) update metadata only.
-- Zenodo rows in doi_records are left untouched: an article that already had a Zenodo DOI keeps it as related_doi (declared "isIdenticalTo").
-- No credential is ever stored here: CROSSREF_USERNAME / CROSSREF_PASSWORD live in server-side environment variables only.

create table if not exists public.crossref_deposits (
  id uuid primary key default gen_random_uuid(),
  paper_id uuid not null unique references public.papers(id) on delete restrict,
  doi text not null unique check (doi ~ '^10\.[0-9]{4,9}/[a-z0-9._;()/-]+$'),
  environment text not null check (environment in ('test','production')),
  status text not null default 'pending' check (status in ('pending','submitted','registered','failed')),
  related_doi text,
  batch_id text,
  file_name text,
  xml_sha256 text,
  attempt_count int not null default 0,
  check_count int not null default 0,
  next_check_at timestamptz,
  lease_owner text,
  lease_expires_at timestamptz,
  submitted_at timestamptz,
  registered_at timestamptz,
  verified_at timestamptz,
  last_error_code text,
  last_error text,
  last_result text,
  redeposit_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crossref_registered_complete check (status <> 'registered' or registered_at is not null)
);
create index if not exists crossref_deposits_due_idx on public.crossref_deposits (status, next_check_at);

-- The DOI, paper and environment of a row are permanent. A registered DOI can go back to "pending" only to re-deposit metadata.
create or replace function public.crossref_deposits_immutable() returns trigger language plpgsql as $$
begin
  if new.doi is distinct from old.doi or new.paper_id is distinct from old.paper_id then
    raise exception 'A Crossref DOI cannot be changed or moved to another paper';
  end if;
  if new.environment is distinct from old.environment and old.registered_at is not null then
    raise exception 'A DOI registered in % cannot be moved to %', old.environment, new.environment;
  end if;
  if old.registered_at is not null and new.registered_at is null then
    raise exception 'The first registration time of a DOI is kept';
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists crossref_deposits_immutable on public.crossref_deposits;
create trigger crossref_deposits_immutable before update on public.crossref_deposits for each row execute function public.crossref_deposits_immutable();

-- Atomic claim of due work, so the cron, the admin button and the publish step never send the same deposit twice at once.
create or replace function public.crossref_claim_due(_owner text, _limit int default 5, _lease_seconds int default 120)
returns setof public.crossref_deposits language plpgsql security definer set search_path = public as $$
begin
  return query
  update public.crossref_deposits d set lease_owner = _owner, lease_expires_at = now() + make_interval(secs => _lease_seconds)
   where d.id in (
     select id from public.crossref_deposits
      where status in ('pending','submitted')
        and (next_check_at is null or next_check_at <= now())
        and (lease_expires_at is null or lease_expires_at < now())
      order by coalesce(next_check_at, created_at)
      limit greatest(1, least(_limit, 50))
      for update skip locked)
  returning d.*;
end $$;

create or replace function public.crossref_claim_one(_paper_id uuid, _owner text, _lease_seconds int default 120)
returns public.crossref_deposits language plpgsql security definer set search_path = public as $$
declare _rec public.crossref_deposits;
begin
  update public.crossref_deposits set lease_owner = _owner, lease_expires_at = now() + make_interval(secs => _lease_seconds)
   where paper_id = _paper_id and status in ('pending','submitted') and (lease_expires_at is null or lease_expires_at < now())
  returning * into _rec;
  return _rec;
end $$;

revoke execute on function public.crossref_claim_due(text, int, int) from public, anon, authenticated;
revoke execute on function public.crossref_claim_one(uuid, text, int) from public, anon, authenticated;
grant execute on function public.crossref_claim_due(text, int, int) to service_role;
grant execute on function public.crossref_claim_one(uuid, text, int) to service_role;

grant all on public.crossref_deposits to service_role;
grant select on public.crossref_deposits to authenticated;
alter table public.crossref_deposits enable row level security;
drop policy if exists "crossref deposit access" on public.crossref_deposits;
create policy "crossref deposit access" on public.crossref_deposits for select to authenticated using (public.can_access_paper(paper_id, auth.uid()));

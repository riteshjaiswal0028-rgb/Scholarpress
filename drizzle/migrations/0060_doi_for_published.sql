-- 0060: every article gets a DOI, including ones already published without one.
alter table public.papers alter column doi_eligible set default true;
update public.papers set doi_eligible = true where doi_eligible = false;

create or replace function public.zenodo_approve_publication(_paper_id uuid, _actor uuid, _env text) returns public.doi_records
language plpgsql security definer set search_path = public as $$
declare _rec public.doi_records; _status public.paper_status;
begin
  if _env not in ('sandbox','production') then raise exception 'ZENODO_ENVIRONMENT must be sandbox or production'; end if;
  select status into _status from public.papers where id = _paper_id and deleted_at is null for update;
  if _status is null then raise exception 'Paper not found'; end if;
  if _status not in ('PUBLICATION_PENDING','PUBLISHED','CORRECTED') then raise exception 'A DOI needs a record that is in production or published'; end if;
  insert into public.doi_records(paper_id, provider, status, workflow_status, zenodo_environment, approved_by, approved_at)
    values (_paper_id, 'zenodo', 'PENDING', 'pending', _env, _actor, now())
    on conflict (paper_id) do nothing;
  update public.doi_records set approved_by = coalesce(approved_by, _actor), approved_at = coalesce(approved_at, now()),
      provider = 'zenodo', zenodo_environment = coalesce(zenodo_environment, _env),
      workflow_status = case when workflow_status = 'not_started' then 'pending' else workflow_status end, updated_at = now()
    where paper_id = _paper_id and workflow_status <> 'registered' returning * into _rec;
  if _rec.id is null then select * into _rec from public.doi_records where paper_id = _paper_id; end if;
  if _rec.zenodo_environment <> _env and _rec.zenodo_deposit_id is not null then
    raise exception 'This paper already has a deposit in the % environment; it cannot be moved to %', _rec.zenodo_environment, _env;
  end if;
  return _rec;
end $$;
revoke execute on function public.zenodo_approve_publication(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.zenodo_approve_publication(uuid, uuid, text) to service_role;

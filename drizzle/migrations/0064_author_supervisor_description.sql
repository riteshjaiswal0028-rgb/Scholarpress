alter table public.paper_authors add column if not exists is_supervisor boolean not null default false;
alter table public.paper_authors add column if not exists description text check (description is null or char_length(description) <= 600);

create or replace function public.admin_set_author_details(_author_id uuid, _is_supervisor boolean, _description text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('scholarpress.via_correction', '1', true);
  update public.paper_authors set is_supervisor = _is_supervisor, description = nullif(trim(_description), '') where id = _author_id;
  perform set_config('scholarpress.via_correction', '0', true);
end $$;
revoke execute on function public.admin_set_author_details(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_set_author_details(uuid, boolean, text) to service_role;

-- New submissions store both fields.
do $mig$
declare d text := pg_get_functiondef('public.commit_submission'::regproc);
begin
  if position('is_supervisor' in d) > 0 then return; end if;
  d := replace(d, 'is_corresponding, user_id)', 'is_corresponding, user_id, is_supervisor, description)');
  d := replace(d, '_uid else null end)', '_uid else null end, coalesce((_au.v->>''is_supervisor'')::boolean, false), nullif(trim(coalesce(_au.v->>''description'', '''')), ''''))');
  if position('''is_supervisor''' in d) = 0 then raise exception 'commit_submission has an unexpected shape'; end if;
  execute d;
end $mig$;

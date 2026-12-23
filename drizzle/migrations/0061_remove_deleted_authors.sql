-- A deleted author is detached from the article (kept, so it can be restored) and every certificate of theirs is held.
alter table public.paper_authors alter column paper_id drop not null;
alter table public.paper_authors add column if not exists removed_paper_id uuid references public.papers(id) on delete cascade;

create or replace function public.remove_deleted_author() returns trigger language plpgsql security definer set search_path = public as $$
declare _a public.paper_authors;
begin
  if new.reason is null or new.reason not like 'Deleted:%' then return new; end if;
  select * into _a from public.paper_authors where id = new.author_id and paper_id is not null;
  if _a.id is null then return new; end if;
  update public.certificates set on_hold = true
    where paper_id = _a.paper_id and certificate_type <> 'PEER_REVIEW'
      and (recipient_author_id = _a.id or (recipient_author_id is null and _a.user_id is not null and recipient_user_id = _a.user_id));
  perform set_config('scholarpress.via_correction', '1', true);
  update public.paper_authors set removed_paper_id = paper_id, paper_id = null where id = _a.id;
  perform set_config('scholarpress.via_correction', '0', true);
  return new;
end $$;
revoke execute on function public.remove_deleted_author() from public, anon, authenticated;
drop trigger if exists remove_deleted_author on public.author_certificate_holds;
create trigger remove_deleted_author after insert or update on public.author_certificate_holds
  for each row execute function public.remove_deleted_author();

update public.author_certificate_holds set reason = reason where reason like 'Deleted:%';

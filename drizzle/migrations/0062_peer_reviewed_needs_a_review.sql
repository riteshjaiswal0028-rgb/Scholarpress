-- "Peer reviewed" is true only when a completed review exists; an administrator approval alone no longer sets it.
create or replace function public.guard_peer_reviewed() returns trigger language plpgsql set search_path = public as $$
begin
  if new.peer_reviewed and not exists (
    select 1 from public.review_assignments r where r.paper_id = new.id and r.status = 'COMPLETED'
  ) then
    new.peer_reviewed := false;
  end if;
  return new;
end $$;
update public.papers set peer_reviewed = peer_reviewed where peer_reviewed;

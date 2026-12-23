-- Crossref rows: a test registration may restart in production, a production DOI is permanent. Rolls back.
begin;
do $$
declare u uuid := gen_random_uuid(); p uuid := gen_random_uuid(); r uuid; ok boolean;
begin
  insert into auth.users(id, email) values (u, 'cr@test.invalid');
  insert into public.profiles(id, email, display_name) values (u, 'cr@test.invalid', 'Crossref Test');
  insert into public.papers(id, owner_id, title, abstract, article_type, field) values (p, u, 'T', 'A', 'Review', 'Medicine');
  insert into public.crossref_deposits(paper_id, doi, environment, status, registered_at) values (p, '10.5555/test.1', 'test', 'registered', now()) returning id into r;
  begin update public.crossref_deposits set doi = '10.5555/other' where id = r; ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'FAIL a DOI changed inside one environment'; end if;
  update public.crossref_deposits set environment = 'production', doi = '10.84199/scholarly.2026.000001', status = 'pending', registered_at = null where id = r;
  update public.crossref_deposits set status = 'registered', registered_at = now() where id = r;
  begin update public.crossref_deposits set environment = 'test', status = 'pending', registered_at = null where id = r; ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'FAIL a production DOI moved to test'; end if;
  begin update public.crossref_deposits set registered_at = null, status = 'pending' where id = r; ok := false; exception when others then ok := true; end;
  if not ok then raise exception 'FAIL a production registration was erased'; end if;
  update public.crossref_deposits set status = 'pending' where id = r; -- a re-deposit
  raise notice 'PASS crossref environment rules';
end $$;
rollback;

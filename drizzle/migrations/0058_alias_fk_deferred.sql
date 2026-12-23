-- 0058: fix "identifier_aliases_identifier_type_resource_id_fkey" violation when a paper is submitted.
-- Cause: papers has two AFTER INSERT triggers that fire in name order:
--   zz_register_public_id_alias   (inserts the RP- alias, which references identifier_registry)
--   zz_register_scholarpress_id   (inserts the PAPER row into identifier_registry)
-- The alias trigger sorts first, so its foreign key is checked before the registry row exists.
-- Fix: check the alias foreign key at commit, when both rows exist. Nothing else changes.
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'identifier_aliases_identifier_type_resource_id_fkey'
             and conrelid = 'public.identifier_aliases'::regclass) then
    alter table public.identifier_aliases
      alter constraint identifier_aliases_identifier_type_resource_id_fkey deferrable initially deferred;
  end if;
end $$;
